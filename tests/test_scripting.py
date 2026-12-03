import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
from pydantic import ValidationError

from wallpaper_maker.models import Scene, SceneScript
from wallpaper_maker.store import Store


def test_script_trust_is_local_and_bound_to_code_and_identity(tmp_path):
    store = Store(tmp_path)
    scene = store.save(Scene(script=SceneScript(source="console.log('hello')")), create=True)
    assert not store.script_approved(scene)
    store.set_script_approval(scene, True)
    assert Store(tmp_path).script_approved(scene)
    bundle = tmp_path / "test.luma"
    store.export_bundle(scene.id, str(bundle))
    imported = store.import_bundle(str(bundle))
    assert imported.script == scene.script and not store.script_approved(imported)
    edited = scene.model_copy(update={"script": SceneScript(source="console.log('new')")})
    assert not store.script_approved(edited)
    store.set_script_approval(scene, False)
    assert not store.script_approved(scene)


def test_legacy_bundle_and_script_schema(tmp_path):
    store = Store(tmp_path)
    scene = store.save(Scene(), create=True)
    bundle = tmp_path / "legacy.luma"
    store.export_bundle(scene.id, str(bundle))
    with zipfile.ZipFile(bundle) as archive:
        assert 'script' not in json.loads(archive.read("scene.json"))
    assert store.import_bundle(str(bundle)).script is None
    for script in [dict(source="x"*16385), dict(source="",approved=True), dict(source="",api_version=2)]:
        with pytest.raises(ValidationError):
            Scene(script=script)


def test_qt_script_runtime(tmp_path):
    # Isolate Qt's application singleton and WebEngine lifecycle from the test runner.
    env = dict(os.environ, QT_QPA_PLATFORM="offscreen", QTWEBENGINE_CHROMIUM_FLAGS="--disable-gpu")
    result = subprocess.run([sys.executable, str(Path(__file__).with_name("scripting_qt_check.py")), str(tmp_path)],
                            capture_output=True, text=True, timeout=70, env=env)
    assert result.returncode == 0, result.stdout + result.stderr


def test_pointer_uses_window_coordinates_and_fullscreen_pause(monkeypatch):
    from types import SimpleNamespace
    from PySide6.QtCore import QPoint, QRect
    from wallpaper_maker.app import Controller, QCursor

    def window(rect, sends):
        return SimpleNamespace(geometry=lambda: rect, script_allowed=True, ready=True,
                               scene=Scene(), web=SimpleNamespace(page=lambda: SimpleNamespace(runJavaScript=sends.append)))
    messages = []
    ctrl = SimpleNamespace(pause_reason='', mouse_parallax=False, wallpapers={
        'left': window(QRect(-1000, 0, 1000, 600), messages),
        'right': window(QRect(0, 100, 1000, 500), messages),
    })
    monkeypatch.setattr(QCursor, 'pos', lambda: QPoint(500, 350))
    Controller.pointer(ctrl)
    assert messages == ["player.scripting.pointer(0.5,0.5)"]
    ctrl.wallpapers = {'__span__': window(QRect(-1000, 0, 2000, 600), messages)}
    Controller.pointer(ctrl)
    assert messages[-1].startswith("player.scripting.pointer(0.75,")
    ctrl.pause_reason = 'fullscreen application'
    Controller.pointer(ctrl)
    assert len(messages) == 2


def test_packaged_game_imports_with_reviewable_source(tmp_path):
    examples = Path(__file__).resolve().parents[1] / "examples"
    store = Store(tmp_path)
    game = store.import_bundle(str(examples / "petal-catch.luma"))
    assert game.name == "Petal Catch"
    assert game.script.source == (examples / "scripts/petal-catch.js").read_text()
    assert not store.script_approved(game)
