import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import time

from PySide6.QtCore import QObject, Slot, QTimer, Qt, QUrl, QLockFile, QRect, SLOT
from PySide6.QtGui import QIcon, QAction, QCursor, QShortcut, QKeySequence
from PySide6.QtNetwork import QLocalServer, QLocalSocket
from PySide6.QtWidgets import QApplication, QMainWindow, QSystemTrayIcon, QMenu, QFileDialog, QMessageBox
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineSettings, QWebEngineUrlRequestInterceptor
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWebChannel import QWebChannel
from PySide6.QtDBus import QDBusConnection

from .models import AppPalette, Scene, Layer, Object3D, SPAN_MONITOR, uid
from .presets import presets_3d
from .store import Store
from . import desktop

WEB = Path(__file__).parent / "web"


def display_bounds(screens):
    """Virtual desktop bounds, including negative origins and vertical offsets."""
    bounds = QRect()
    for screen in screens:
        bounds = bounds.united(screen.geometry())
    return bounds


class LocalOnly(QWebEngineUrlRequestInterceptor):
    def __init__(self, store, parent=None):
        super().__init__(parent)
        self.allowed = [WEB.resolve(), store.assets.resolve()]

    def interceptRequest(self, info):
        url = info.requestUrl()
        if url.scheme() == "file":
            path = Path(url.toLocalFile()).resolve()
            info.block(not any(path.is_relative_to(root) for root in self.allowed))
        elif url.scheme() not in {"qrc", "data", "about", "blob"}:
            info.block(True)


class Page(QWebEnginePage):
    def acceptNavigationRequest(self, url, nav_type, is_main_frame):
        return url.isLocalFile() and Path(url.toLocalFile()).resolve().is_relative_to(WEB.resolve())

    def javaScriptConsoleMessage(self, level, message, line, source):
        if level == QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
            print(f"UI: {message} ({Path(source).name}:{line})", file=sys.stderr)


def view(parent=None):
    widget = QWebEngineView(parent)
    page = Page(widget)
    widget.setPage(page)
    settings = page.settings()
    settings.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessFileUrls, True)
    settings.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessRemoteUrls, False)
    settings.setAttribute(QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture, False)
    settings.setAttribute(QWebEngineSettings.WebAttribute.JavascriptCanOpenWindows, False)
    widget.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)
    return widget


class Wallpaper(QMainWindow):
    def __init__(self, store: Store, screen, scene: Scene, fps: int, paused: bool, preview=False, span_geometry=None):
        super().__init__()
        self.preview = preview
        self.store = store
        self.scene = scene
        self.fps = fps
        self.paused = paused
        self.ready = False
        self.control_values = {}
        self.script_allowed = False
        self._palette_sample = None
        self.monitor = screen
        self.spanning = span_geometry is not None
        self.setWindowTitle("Luma · " + ("Preview" if preview else "Spanned desktop" if self.spanning else screen.name()))
        if preview:
            self.setWindowFlags(Qt.WindowType.Window)
        else:
            # The desktop shell underneath owns clicks, icon dragging, and its
            # context menu. Focus suppression alone does not pass mouse input.
            # Parallax continues to use the controller's global cursor polling.
            self.setWindowFlags(Qt.WindowType.Window | Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowDoesNotAcceptFocus | Qt.WindowType.WindowStaysOnBottomHint | Qt.WindowType.WindowTransparentForInput)
            self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
            self.setAttribute(Qt.WidgetAttribute.WA_X11NetWmWindowTypeDesktop)
        self.web = view(self)
        self.setCentralWidget(self.web)
        self.setGeometry(span_geometry if self.spanning else screen.geometry())
        if not preview and not desktop.IS_MAC:
            # X11 window type must be set before mapping. On macOS, creating
            # the native window this early makes Qt replace it when the web
            # view's surface initialises, leaving a duplicate NSWindow behind.
            desktop.set_desktop_window(int(self.winId()))
        self.web.loadFinished.connect(self.loaded)
        self.web.load(QUrl.fromLocalFile(str(WEB / "player.html")))
        if preview:
            self.showFullScreen()
            self.escape = QShortcut(QKeySequence("Escape"), self)
            self.escape.activated.connect(self.close)
        else:
            self.show()
            desktop.set_desktop_window(int(self.winId()))
            desktop.request_desktop_state(int(self.winId()))
            self.lower()

    def loaded(self, ok):
        self.ready = ok
        if ok:
            self.configure(self.scene, self.fps, self.paused)

    def configure(self, scene, fps, paused):
        self.scene, self.fps, self.paused = scene, fps, paused
        if self.ready:
            # A spanning scene is one projection over the complete virtual desktop.
            # It has one clock and one pointer, so there is no seam between displays.
            document = scene.model_dump()
            if self.spanning:
                document["width"], document["height"] = self.width(), self.height()
            self.script_allowed = self.store.script_approved(scene)
            self.control_values = scene.script.control_values(self.store.settings().wallpaper_controls.get(scene.id, {})) if scene.script else {}
            args = [document, self.store.assets.as_uri() + "/", fps, paused, self.script_allowed, self.control_values]
            self.web.page().runJavaScript("configure(" + ",".join(json.dumps(a) for a in args) + ")")

    def keyPressEvent(self, event):
        if event.key() == Qt.Key.Key_Escape and self.preview:
            self.close()
        else:
            super().keyPressEvent(event)

    def app_palette(self):
        """Sample one rendered frame per scene revision and display size."""
        video_paused = self.paused and any(layer.visible and layer.type == "video" and layer.asset for layer in self.scene.layers)
        key = (self.scene.id, self.scene.revision, self.width(), self.height(), video_paused)
        if self._palette_sample is None or self._palette_sample["key"] != key:
            self._palette_sample = {"key": key, "palette": None, "retry_at": 0, "pending": False}
        sample = self._palette_sample
        now = time.monotonic()
        if not self.ready or sample["palette"] or sample["pending"] or now < sample["retry_at"]:
            return sample["palette"]

        def received(raw):
            sample["pending"] = False
            if raw:
                try:
                    sample["palette"] = AppPalette.model_validate_json(raw).model_dump()
                except ValueError:
                    pass

        sample["pending"] = True
        sample["retry_at"] = now + 1
        args = json.dumps([self.scene.id, self.scene.revision])
        self.web.page().runJavaScript(f"window.sampleAppPalette?.(...{args})", received)
        return None

    def closeEvent(self, event):
        self.web.page().runJavaScript("window.player?.dispose()")
        super().closeEvent(event)


class Bridge(QObject):
    def __init__(self, controller):
        super().__init__(controller)
        self.controller = controller
        self.store = controller.store

    @Slot(str, str, result=str)
    def request(self, action, raw):
        try:
            payload = json.loads(raw)
            data = self.dispatch(action, payload)
            return json.dumps({"ok": True, "data": data})
        except Exception as exc:
            return json.dumps({"ok": False, "error": str(exc)})

    def dispatch(self, action, p):
        c, store = self.controller, self.store
        if action in {"approve_script", "revoke_script"}:
            scene = Scene.model_validate(p["scene"])
            allowed = action == "approve_script"
            if allowed:
                if not scene.script or not scene.script.source.strip():
                    raise ValueError("Enter a script first")
                if store.script_approved(scene):
                    return True
                dialog = QMessageBox(c.editor)
                dialog.setWindowTitle("Approve wallpaper script")
                dialog.setTextFormat(Qt.TextFormat.PlainText)
                dialog.setText(f"Allow this script in {scene.name}?")
                dialog.setInformativeText("It can animate this scene and react to desktop or preview input. Review the source under Details.")
                dialog.setDetailedText(scene.script.source)
                dialog.setStandardButtons(QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.Cancel)
                dialog.setDefaultButton(QMessageBox.StandardButton.Cancel)
                if dialog.exec() != QMessageBox.StandardButton.Yes:
                    return False
            store.set_script_approval(scene, allowed)
            for window in [*c.wallpapers.values(), *c.previews]:
                if window.scene.id == scene.id:
                    window.configure(window.scene, window.fps, window.paused)
            return True
        if action == "bootstrap":
            return {"initial_scene": c.initial_scene, "scenes": store.list(), "settings": store.settings().model_dump(), "assets": store.assets.as_uri()+"/", "monitors": c.monitors(), "desktop": desktop.desktop_name(), "session": desktop.session_type(), "pause_reason": c.pause_reason, "autostart": desktop.autostart_path().exists(), "wallpaper_theme": c.wallpaper_theme(), "mcp": {"command": sys.executable, "args": ["-m", "wallpaper_maker.mcp_server"], "env": {"LUMA_DATA_DIR": str(store.root)}}}
        if action == "save":
            return store.save(Scene.model_validate(p["scene"])).model_dump()
        if action == "validate":
            return Scene.model_validate(p["scene"]).model_dump()
        if action == "get":
            return store.get(p["scene_id"]).model_dump()
        if action == "create":
            return store.save(Scene(name="Untitled scene", layers=[Layer(type="gradient", name="Background", color="#071824", color2="#194443")]), create=True).model_dump()
        if action == "create_3d":
            scene = presets_3d()[0].model_copy(deep=True)
            scene.id = uid(); scene.name = "Untitled 3D scene"
            return store.save(scene, create=True).model_dump()
        if action == "new_object":
            return Object3D(type=p["type"], name=p["type"].replace("_", " ").title()).model_dump()
        if action in {"import_model", "import_texture"}:
            model = action == "import_model"
            path, _ = QFileDialog.getOpenFileName(c.editor, "Import GLB model" if model else "Import texture", str(Path.home()), "Binary glTF (*.glb)" if model else "Textures (*.png *.jpg *.jpeg *.webp)")
            return store.import_asset(path) if path else None
        if action == "new_layer":
            return Layer(type=p["type"], name=p["type"].capitalize()).model_dump()
        if action == "duplicate":
            scene = Scene.model_validate(p["scene"])
            scene.id = uid(); scene.name = scene.name[:94] + " copy"; scene.revision = 0
            return store.save(scene, create=True).model_dump()
        if action == "delete":
            store.delete(p["scene_id"])
            return True
        if action == "import_asset":
            path, _ = QFileDialog.getOpenFileName(c.editor, "Import image or video", str(Path.home()), "Media (*.png *.jpg *.jpeg *.webp *.gif *.webm *.mp4 *.mkv *.ogv)")
            return store.import_asset(path) if path else None
        if action == "import_scene":
            path, _ = QFileDialog.getOpenFileName(c.editor, "Import scene", str(Path.home()), "Luma scenes (*.luma *.zip *.json)")
            return store.import_bundle(path).model_dump() if path else None
        if action == "export_scene":
            path, _ = QFileDialog.getSaveFileName(c.editor, "Export portable scene", str(Path.home() / "wallpaper.luma"), "Luma bundle (*.luma)")
            if path:
                store.export_bundle(p["scene_id"], path)
            return path
        if action == "snapshot":
            data = p["data"]
            if not data.startswith("data:image/png;base64,") or len(data) > 200 * 1024 * 1024:
                raise ValueError("Invalid PNG snapshot")
            path, _ = QFileDialog.getSaveFileName(c.editor, "Export snapshot", str(Path.home() / "wallpaper.png"), "PNG (*.png)")
            if path:
                Path(path).write_bytes(base64.b64decode(data.split(",", 1)[1], validate=True))
            return path
        if action == "apply":
            if not desktop.live_supported():
                raise ValueError(desktop.unsupported_message())
            names = [m["name"] for m in c.monitors()]
            monitors = [SPAN_MONITOR] if p["monitor"] == "span" else names if p["monitor"] == "all" else [p["monitor"]]
            if not names or (monitors != [SPAN_MONITOR] and any(m not in names for m in monitors)):
                raise ValueError("Monitor is no longer connected")
            store.assign(p["scene_id"], monitors)
            c.sync()
            if c.last_error:
                raise ValueError(c.last_error)
            return True
        if action == "wallpaper_controls":
            settings = store.save_controls(p["scene_id"], p["values"])
            c.sync()
            for preview in c.previews:
                if preview.scene.id == p["scene_id"] and preview.scene.script:
                    values = preview.scene.script.control_values(settings.wallpaper_controls.get(preview.scene.id, {}))
                    preview.web.page().runJavaScript("player.scripting.setControls(" + json.dumps(values) + ")")
            return settings.model_dump()
        if action == "settings":
            result = store.update_settings(p["patch"], wallpaper_palette_changes=p.get("wallpaper_palette_changes"))
            if "autostart" in p:
                desktop.set_autostart(p["autostart"], sys.executable, str(store.root))
            c.sync()
            return result.model_dump()
        if action == "clipboard":
            QApplication.clipboard().setText(p["text"])
            return True
        if action == "confirm":
            return QMessageBox.question(c.editor, "Luma Wallpaper Studio", p["message"]) == QMessageBox.StandardButton.Yes
        if action == "preview":
            preview = Wallpaper(store, QApplication.primaryScreen(), Scene.model_validate(p["scene"]), store.settings().fps, False, preview=True)
            preview.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
            c.previews.append(preview)
            preview.destroyed.connect(lambda: c.previews.remove(preview) if preview in c.previews else None)
            return True
        raise ValueError("Unknown action")


class Editor(QMainWindow):
    def __init__(self, controller):
        super().__init__()
        self.controller = controller
        self.setWindowTitle("Luma · Wallpaper Studio")
        self.setWindowIcon(controller.icon)
        self.resize(1440, 960)
        self.setMinimumSize(1000, 700)
        self.web = view(self)
        self.setCentralWidget(self.web)
        self.channel = QWebChannel(self.web.page())
        self.bridge = Bridge(controller)
        self.channel.registerObject("bridge", self.bridge)
        self.web.page().setWebChannel(self.channel)
        self.web.load(QUrl.fromLocalFile(str(WEB / "index.html")))

    def closeEvent(self, event):
        if self.controller.quitting:
            event.accept()
            return
        # Keep the document in memory while wallpapers run in the tray.
        if self.controller.wallpapers and QSystemTrayIcon.isSystemTrayAvailable():
            self.hide(); event.ignore()
        else:
            # Ask JS about unsaved work before terminating the process.
            event.ignore()
            self.web.page().runJavaScript("document.querySelector('#save-state').textContent", self.confirm_exit)

    def confirm_exit(self, state):
        if state != "All changes saved" and QMessageBox.question(self, "Unsaved scene", "Quit and discard unsaved scene changes?") != QMessageBox.StandardButton.Yes:
            return
        self.controller.quit()


class Controller(QObject):
    def __init__(self, app, store, initial_scene=None):
        super().__init__()
        self.app, self.store = app, store
        self.initial_scene = initial_scene
        self.desktop_clicks = False
        self.desktop_keys = None
        self.keyboard_error = ""
        self.mouse_parallax = True
        self.wallpapers = {}; self.previews = []; self.pause_reason = ""; self.last_error = ""
        self.quitting = False
        self.locked = False; self.playlist_time = time.monotonic(); self.playlist_index = -1; self.playlist_signature = None
        self.icon = QIcon(str(WEB / "icon.svg"))
        app.setWindowIcon(self.icon)
        from PySide6.QtWebEngineCore import QWebEngineProfile
        self.interceptor = LocalOnly(store, self)
        QWebEngineProfile.defaultProfile().setUrlRequestInterceptor(self.interceptor)
        self.editor = Editor(self)
        self.tray = QSystemTrayIcon(self.icon, self)
        self.tray.setToolTip("Luma Wallpaper Studio")
        menu = QMenu()
        for label, callback in [("Open studio", self.show_editor), ("Pause / resume", self.toggle_pause), ("Stop wallpapers", self.stop), ("Quit Luma", self.request_quit)]:
            action = QAction(label, menu); action.triggered.connect(callback); menu.addAction(action)
        self.tray.setContextMenu(menu); self.menu = menu
        self.tray.activated.connect(lambda reason: self.show_editor() if reason == QSystemTrayIcon.ActivationReason.Trigger else None)
        self.tray.show()
        self.timer = QTimer(self); self.timer.timeout.connect(self.sync); self.timer.start(1500)
        self.pointer_timer = QTimer(self); self.pointer_timer.timeout.connect(self.pointer); self.pointer_timer.timeout.connect(self.route_desktop_keys); self.pointer_timer.start(50)
        if not desktop.IS_MAC:
            QDBusConnection.sessionBus().connect("org.gnome.ScreenSaver", "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver", "ActiveChanged", self, SLOT("screen_locked(bool)"))
        app.screenRemoved.connect(lambda screen: self.sync())
        app.screenAdded.connect(lambda screen: self.sync())
        app.aboutToQuit.connect(self.cleanup)
        self.sync()

    @Slot(bool)
    def screen_locked(self, active):
        self.locked = active
        self.sync()

    def monitors(self):
        return [{"name": screen.name(), "width": screen.geometry().width(), "height": screen.geometry().height(), "x": screen.geometry().x(), "y": screen.geometry().y()} for screen in self.app.screens()]

    def wallpaper_theme(self):
        primary = self.app.primaryScreen()
        window = self.wallpapers.get(SPAN_MONITOR) or self.wallpapers.get(primary.name() if primary else "")
        if window is None:
            window = next(iter(self.wallpapers.values()), None)
        if window is None:
            return None
        return {"scene_id": window.scene.id, "palette": window.app_palette()}

    def show_editor(self):
        self.editor.show(); self.editor.raise_(); self.editor.activateWindow()

    def toggle_pause(self):
        self.store.update_settings({"paused": not self.store.settings().paused}); self.sync()

    def stop(self):
        self.store.update_settings({"assignments": {}}); self.sync()

    def request_quit(self):
        self.editor.web.page().runJavaScript("document.querySelector('#save-state').textContent", self.editor.confirm_exit)

    def quit(self):
        self.quitting = True
        self.app.quit()

    def cleanup(self):
        self.timer.stop(); self.pointer_timer.stop()
        self.close_desktop_keys()
        for wallpaper in self.wallpapers.values():
            wallpaper.close()
        self.wallpapers.clear()
        (self.store.root / "runtime.json").unlink(missing_ok=True)

    def close_desktop_keys(self):
        if self.desktop_keys:
            self.desktop_keys.close()
            self.desktop_keys = None

    def keyboard_failure(self, exc):
        self.close_desktop_keys()
        if self.keyboard_error != str(exc):
            self.keyboard_error = str(exc)
            print(f"Desktop keyboard input unavailable: {exc}", file=sys.stderr)

    def sync_desktop_keys(self):
        if (desktop.session_type() != "x11" or self.pause_reason or
                not any(w.ready and w.script_allowed for w in self.wallpapers.values())):
            self.close_desktop_keys()
            return
        try:
            from .desktop_keys import DesktopKeys
            if self.desktop_keys is None:
                self.desktop_keys = DesktopKeys()
            self.desktop_keys.refresh({int(w.winId()) for w in self.wallpapers.values()})
            self.keyboard_error = ""
        except Exception as exc:
            self.keyboard_failure(exc)

    def route_desktop_keys(self):
        if not self.desktop_keys or self.pause_reason:
            return
        try:
            button = self.desktop_keys.primary_button() if self.desktop_clicks else None
            if button:
                pos = QCursor.pos()
                for window in self.wallpapers.values():
                    rect = window.geometry()
                    if window.ready and window.script_allowed and not window.paused and rect.contains(pos):
                        event = {"type":button, "button":0, "x":(pos.x()-rect.x())/rect.width(),
                                 "y":(pos.y()-rect.y())/rect.height()}
                        window.web.page().runJavaScript("player.scripting.input(" + json.dumps(event) + ")")
            events = list(self.desktop_keys.read())
        except Exception as exc:
            self.keyboard_failure(exc)
            return
        if not events:
            return
        dispatch = f"{json.dumps(events)}.forEach(event => player.scripting.input(event))"
        for wallpaper in self.wallpapers.values():
            if wallpaper.ready and wallpaper.script_allowed and not wallpaper.paused:
                wallpaper.web.page().runJavaScript(dispatch)

    def pointer(self):
        if self.pause_reason or not (self.mouse_parallax or any(w.script_allowed for w in self.wallpapers.values())):
            return
        pos = QCursor.pos()
        for wallpaper in self.wallpapers.values():
            parallax = self.mouse_parallax and (any(layer.parallax for layer in wallpaper.scene.layers) or (wallpaper.scene.world and wallpaper.scene.world.camera.parallax))
            if not wallpaper.ready or not (parallax or wallpaper.script_allowed):
                continue
            rect = wallpaper.geometry()
            x = max(-1, min(1, (pos.x() - rect.x()) / rect.width() * 2 - 1))
            y = max(-1, min(1, (pos.y() - rect.y()) / rect.height() * 2 - 1))
            if wallpaper.script_allowed and rect.contains(pos):
                wallpaper.web.page().runJavaScript(f"player.scripting.pointer({(x+1)/2},{(y+1)/2})")
            if parallax:
                wallpaper.web.page().runJavaScript(f"player.pointer={{x:{x},y:{y}}}")

    def sync(self):
        try:
            self.last_error = ""
            settings = self.store.settings()
            if self.mouse_parallax and not settings.mouse_parallax:
                for window in self.wallpapers.values():
                    if window.ready:
                        window.web.page().runJavaScript("player.pointer={x:0,y:0};player.draw()")
            self.mouse_parallax = settings.mouse_parallax
            if self.desktop_clicks != settings.desktop_clicks:
                self.desktop_clicks = settings.desktop_clicks
                if self.desktop_keys:
                    self.desktop_keys.button_down = None
                    self.desktop_keys.desktop_press = False
                self.pointer_timer.setInterval(20 if self.desktop_clicks else 50)
            polled_lock = desktop.screen_locked()
            if polled_lock is not None:
                self.locked = polled_lock
            signature = (tuple(settings.playlist), settings.playlist_minutes)
            if signature != self.playlist_signature:
                self.playlist_signature = signature; self.playlist_time = time.monotonic(); self.playlist_index = -1
            if settings.playlist and settings.assignments and time.monotonic() - self.playlist_time >= settings.playlist_minutes * 60:
                self.playlist_index = (self.playlist_index + 1) % len(settings.playlist)
                settings = self.store.assign(settings.playlist[self.playlist_index], list(settings.assignments))
                self.playlist_time = time.monotonic()
            self.pause_reason = "manual" if settings.paused else "screen locked" if self.locked else "battery power" if settings.pause_battery and desktop.on_battery() else "fullscreen application" if settings.pause_fullscreen and self.wallpapers and desktop.fullscreen_active() else ""
            screens = {screen.name(): screen for screen in self.app.screens()}
            spanning = SPAN_MONITOR in settings.assignments
            desired = ({SPAN_MONITOR: settings.assignments[SPAN_MONITOR]} if spanning and screens else {name: sid for name, sid in settings.assignments.items() if name in screens}) if desktop.live_supported() else {}
            bounds = display_bounds(screens.values())
            for name in list(self.wallpapers):
                if name not in desired:
                    window = self.wallpapers.pop(name); window.close(); window.deleteLater()
            for name, sid in desired.items():
                scene = self.store.get(sid)
                paused = bool(self.pause_reason)
                screen = self.app.primaryScreen() if spanning else screens[name]
                geometry = bounds if spanning else screen.geometry()
                if name not in self.wallpapers:
                    self.wallpapers[name] = Wallpaper(self.store, screen, scene, settings.fps, paused, span_geometry=geometry if spanning else None)
                else:
                    window = self.wallpapers[name]
                    geometry_changed = window.geometry() != geometry
                    if geometry_changed:
                        window.setGeometry(geometry)
                    if geometry_changed or (window.scene.id, window.scene.revision, window.fps, window.paused) != (scene.id, scene.revision, settings.fps, paused):
                        window.configure(scene, settings.fps, paused)
                    elif scene.script and window.ready:
                        values = scene.script.control_values(settings.wallpaper_controls.get(scene.id, {}))
                        if values != window.control_values:
                            window.control_values = values
                            window.web.page().runJavaScript("player.scripting.setControls(" + json.dumps(values) + ")")
            self.sync_desktop_keys()
            status = {"heartbeat": time.time(), "pid": os.getpid(), "desktop": desktop.desktop_name(), "session": desktop.session_type(), "monitors": self.monitors(), "active_windows": {name: int(w.winId()) for name, w in self.wallpapers.items()}, "pause_reason": self.pause_reason, "layout": "span" if spanning else "individual", "desktop_bounds": {"x": bounds.x(), "y": bounds.y(), "width": bounds.width(), "height": bounds.height()}, "mouse_parallax": self.mouse_parallax, "capabilities": ["span", "mouse_parallax_toggle"]}
            temporary = self.store.root / "runtime.tmp"
            temporary.write_text(json.dumps(status)); temporary.replace(self.store.root / "runtime.json")
        except Exception as exc:
            self.last_error = str(exc)
            print(f"Wallpaper sync: {exc}", file=sys.stderr)


def main():
    # Optional unprivileged Ubuntu dependency installed by scripts/install.sh.
    # Preloading its SONAME also supports launches from the Python entry point.
    import ctypes
    for library in (Path(__file__).resolve().parent.parent / ".runtime/usr/lib").glob("*/libxcb-cursor.so.0"):
        ctypes.CDLL(str(library), mode=ctypes.RTLD_GLOBAL)
    parser = argparse.ArgumentParser(description="Luma Wallpaper Studio — live wallpapers and scene editor for Linux and macOS")
    parser.add_argument("--tray", action="store_true", help="Start minimized; restore saved wallpapers")
    parser.add_argument("--data-dir", help="Override scene library location")
    parser.add_argument("--scene", help="Open a saved scene ID in the studio")
    parser.add_argument("--smoke-test", metavar="PNG", help="Run the editor, save a screenshot, then exit (development)")
    args = parser.parse_args()
    if args.data_dir:
        os.environ["LUMA_DATA_DIR"] = str(Path(args.data_dir).resolve())
    if desktop.IS_MAC:
        # Run from a venv the process belongs to Python.app; name the menu bar
        # and Dock entry after Luma instead. Must happen before QApplication.
        try:
            from Foundation import NSBundle
            bundle = NSBundle.mainBundle()
            info = bundle.localizedInfoDictionary() or bundle.infoDictionary()
            info["CFBundleName"] = "Luma Wallpaper Studio"
        except Exception:
            pass
    app = QApplication(sys.argv[:1])
    app.setApplicationName("Luma Wallpaper Studio")
    app.setDesktopFileName("luma-wallpaper")
    app.setQuitOnLastWindowClosed(False)
    store = Store()
    lock = QLockFile(str(store.root / "app.lock"))
    socket_name = "luma-" + hashlib.sha256(str(store.root).encode()).hexdigest()[:20]
    if not lock.tryLock(100):
        socket = QLocalSocket(); socket.connectToServer(socket_name)
        if socket.waitForConnected(1000):
            socket.write(b"show"); socket.waitForBytesWritten(1000)
        return
    controller = Controller(app, store, args.scene)
    server = QLocalServer(controller)
    QLocalServer.removeServer(socket_name)
    server.listen(socket_name)
    def incoming():
        connection = server.nextPendingConnection()
        if connection:
            controller.show_editor(); connection.disconnectFromServer(); connection.deleteLater()
    server.newConnection.connect(incoming)
    if not args.tray or not QSystemTrayIcon.isSystemTrayAvailable():
        controller.show_editor()
    if args.smoke_test:
        def capture():
            controller.editor.grab().save(args.smoke_test)
            controller.quit()
        QTimer.singleShot(6000, capture)
    exit_code = app.exec()
    lock.unlock()
    raise SystemExit(exit_code)


if __name__ == "__main__":
    main()
