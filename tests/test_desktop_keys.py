"""Exercise desktop-only keyboard delivery on an isolated X server."""
import os
import select
import shutil
import subprocess
import sys

import pytest


@pytest.mark.skipif(sys.platform != "linux" or not os.getenv("DISPLAY") or not shutil.which("Xephyr"),
                    reason="requires X11 and Xephyr")
@pytest.mark.parametrize("use_xi2,proxy", [(False, False), (True, False), (True, True)])
def test_keys_reach_only_the_focused_desktop(monkeypatch, use_xi2, proxy):
    from Xlib import X, XK, Xatom, display
    from Xlib.ext import xtest, xinput
    from wallpaper_maker.desktop_keys import DesktopKeys

    # Synthetic keys are sent only inside this dedicated nested server.
    with subprocess.Popen(["Xephyr", "-displayfd", "1", "-nolisten", "tcp", "-screen", "240x160"],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as server:
        try:
            assert select.select([server.stdout], [], [], 5)[0]
            number = server.stdout.readline().strip().decode()
            assert number.isdecimal()
            monkeypatch.setenv("DISPLAY", ":" + number)
            shell = display.Display()
            root = shell.screen().root
            def window(kind):
                w = root.create_window(0, 0, 200, 120, 0, X.CopyFromParent, X.InputOutput,
                                       X.CopyFromParent, event_mask=X.KeyPressMask | X.KeyReleaseMask)
                w.change_property(shell.intern_atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM, 32,
                                  [shell.intern_atom("_NET_WM_WINDOW_TYPE_" + kind)])
                w.map()
                return w
            desk, app, wallpaper = window("DESKTOP"), window("NORMAL"), window("DESKTOP")
            receiver = desk
            if proxy:
                receiver = desk.create_window(-1, -1, 1, 1, 0, 0, X.InputOnly, X.CopyFromParent)
                receiver.map()
            if use_xi2:
                desk.change_attributes(event_mask=0)
                shell.xinput_query_version()
                receiver.xinput_select_events([(xinput.AllMasterDevices, xinput.KeyPressMask | xinput.KeyReleaseMask)])
            root.change_property(shell.intern_atom("_NET_CLIENT_LIST"), Xatom.WINDOW, 32,
                                 [desk.id, app.id, wallpaper.id])
            shell.sync()
            listener = DesktopKeys()
            try:
                listener.refresh({wallpaper.id})
                listener.display.sync()
                assert listener.windows == {desk.id, receiver.id}
                def press(target):
                    target.set_input_focus(X.RevertToParent, X.CurrentTime)
                    code = shell.keysym_to_keycode(XK.string_to_keysym("h"))
                    xtest.fake_input(shell, X.KeyPress, code)
                    xtest.fake_input(shell, X.KeyRelease, code)
                    shell.sync()
                    listener.display.sync()
                    return list(listener.read())
                assert press(app) == []
                assert press(wallpaper) == []
                assert press(receiver) == [{"type":"keydown","key":"h","repeat":False},
                                       {"type":"keyup","key":"h","repeat":False}]
                # The shell still receives the keys.
                received = [shell.next_event() for _ in range(shell.pending_events())]
                if use_xi2:
                    assert any(getattr(e, "evtype", None) == xinput.KeyPress and e.data.event.id == receiver.id for e in received)
                else:
                    assert any(e.type == X.KeyPress and e.window.id == desk.id for e in received)
                desk.configure(stack_mode=X.Above)
                desk.warp_pointer(50, 50)
                shell.sync()
                assert listener.primary_button() is None

                def button(kind, code=1):
                    xtest.fake_input(shell, kind, code)
                    shell.sync()
                    return listener.primary_button()

                assert button(X.ButtonPress) == "pointerdown"
                assert listener.primary_button() is None
                assert button(X.ButtonRelease) == "pointerup"
                assert button(X.ButtonPress, 3) is None
                assert button(X.ButtonRelease, 3) is None
                app.configure(stack_mode=X.Above)
                shell.sync()
                assert button(X.ButtonPress) is None
                desk.configure(stack_mode=X.Above)
                shell.sync()
                assert button(X.ButtonRelease) is None
            finally:
                listener.close()
                shell.close()
        finally:
            server.terminate()
