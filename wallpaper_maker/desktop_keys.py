"""Receive ordinary XI2 keyboard events on the shell's desktop-icon windows."""
import ctypes
from Xlib import X, XK, Xatom, display, error
from Xlib.ext import xinput


NAMED_KEYS = {
    "BackSpace": "Backspace", "Return": "Enter", "KP_Enter": "Enter",
    "Left": "ArrowLeft", "Right": "ArrowRight", "Up": "ArrowUp", "Down": "ArrowDown",
    "Prior": "PageUp", "Next": "PageDown", "Tab": "Tab", "Home": "Home", "End": "End",
    "Delete": "Delete", "Insert": "Insert", **{f"F{i}": f"F{i}" for i in range(1, 25)},
}
KEY_NAMES = {XK.string_to_keysym(symbol): name for symbol, name in NAMED_KEYS.items()}


class DesktopKeys:
    def __init__(self):
        self.text = ctypes.CDLL("libxkbcommon.so.0").xkb_keysym_to_utf32
        self.text.argtypes = [ctypes.c_uint32]
        self.text.restype = ctypes.c_uint32
        self.display = display.Display()
        self.windows = set()
        self.core_windows = set()
        self.held = {}
        self.button_down = None
        self.desktop_press = False
        try:
            if not self.display.has_extension("XInputExtension"):
                raise RuntimeError("The X server has no XInput extension")
            self.display.xinput_query_version()
            self.opcode = self.display.display.get_extension_major("XInputExtension")
            self.root = self.display.screen().root
            self.clients = self.display.intern_atom("_NET_CLIENT_LIST")
            self.window_type = self.display.intern_atom("_NET_WM_WINDOW_TYPE")
            self.desktop_type = self.display.intern_atom("_NET_WM_WINDOW_TYPE_DESKTOP")
        except Exception:
            self.close()
            raise

    def close(self):
        self.display.close()

    def refresh(self, excluded):
        listing = self.root.get_full_property(self.clients, Xatom.WINDOW)
        desktop_ids = set()
        for wid in listing.value if listing else ():
            if wid in excluded or wid == self.root.id:
                continue
            window = self.display.create_resource_object("window", wid)
            try:
                types = window.get_full_property(self.window_type, Xatom.ATOM)
                if types and self.desktop_type in types.value:
                    desktop_ids.add(wid)
                    # GTK sends desktop keys to an offscreen input-only focus
                    # proxy. XI2 stops propagation when GTK selects it there.
                    for child in window.query_tree().children:
                        geometry = child.get_geometry()
                        if (geometry.x, geometry.y, geometry.width, geometry.height, geometry.depth) == (-1, -1, 1, 1, 0):
                            desktop_ids.add(child.id)
            except error.BadWindow:
                continue  # Window closed after the WM published the list.
        for wid in self.windows ^ desktop_ids:
            window = self.display.create_resource_object("window", wid)
            try:
                if wid in desktop_ids and window.get_attributes().all_event_masks & X.KeyPressMask:
                    # Selecting XI2 on a core-only shell suppresses core delivery.
                    self.core_windows.add(wid)
                    window.change_attributes(event_mask=X.KeyPressMask | X.KeyReleaseMask | X.FocusChangeMask)
                elif wid in self.core_windows:
                    self.core_windows.remove(wid)
                    window.change_attributes(event_mask=0)
                else:
                    mask = xinput.KeyPressMask | xinput.KeyReleaseMask if wid in desktop_ids else 0
                    window.change_attributes(event_mask=X.FocusChangeMask if mask else 0)
                    window.xinput_select_events([(xinput.AllMasterDevices, mask)])
            except error.BadWindow:
                desktop_ids.discard(wid)
        self.held = {slot: key for slot, key in self.held.items() if slot[0] in desktop_ids}
        self.windows = desktop_ids
        self.display.flush()

    def primary_button(self):
        # Polling does not grab the pointer or alter button delivery to icons.
        pointer = self.root.query_pointer()
        down = bool(pointer.mask & X.Button1Mask)
        previous, self.button_down = self.button_down, down
        if previous is None or previous == down:
            return None
        on_desktop = getattr(pointer.child, "id", None) in self.windows
        if down:
            self.desktop_press = on_desktop
            return "pointerdown" if on_desktop else None
        notify = self.desktop_press and on_desktop
        self.desktop_press = False
        return "pointerup" if notify else None

    def read(self):
        # No root event selection, passive grabs, or raw device events. Another
        # application's focused window is outside the subscription.
        remaining = min(64, self.display.pending_events())
        for _ in range(remaining):
            event = self.display.next_event()
            if event.type == X.MappingNotify:
                self.display.refresh_keyboard_mapping(event)
                continue
            if event.type == X.FocusOut and event.detail != X.NotifyInferior:
                for slot in list(self.held):
                    if slot[0] == event.window.id:
                        yield {"type": "keyup", "key": self.held.pop(slot), "repeat": False}
                continue
            if event.send_event:
                continue
            if event.type in (X.KeyPress, X.KeyRelease) and event.window.id in self.core_windows:
                mods = event.state
                group = (mods >> 13) & 3
                wid = event.window.id
                keycode = event.detail
                down = event.type == X.KeyPress
                repeat = False
            elif (getattr(event, "extension", None) == self.opcode and
                  event.evtype in (xinput.KeyPress, xinput.KeyRelease) and event.data.event.id in self.windows):
                mods = event.data.mods.effective_mods
                group = event.data.groups.effective_group
                wid = event.data.event.id
                keycode = event.data.detail
                down = event.evtype == xinput.KeyPress
                repeat = bool(event.data.flags & (1 << 16))
            else:
                continue
            slot = (wid, keycode)
            if not down:
                key = self.held.pop(slot, None)
                if key is not None:
                    yield {"type": "keyup", "key": key, "repeat": False}
                continue
            if mods & (X.ControlMask | X.Mod1Mask | X.Mod4Mask):
                continue
            shift = bool(mods & X.ShiftMask)
            base = self.display.keycode_to_keysym(keycode, group * 2)
            shifted = self.display.keycode_to_keysym(keycode, group * 2 + 1)
            symbol = shifted if shift and shifted else base
            key = KEY_NAMES.get(symbol)
            if key is None:
                codepoint = self.text(symbol)
                if not codepoint or not chr(codepoint).isprintable():
                    continue
                key = chr(codepoint)
                if mods & X.LockMask and key.isalpha():
                    key = key.swapcase()
            repeat = repeat or slot in self.held
            self.held[slot] = key
            yield {"type": "keydown", "key": key, "repeat": repeat}
