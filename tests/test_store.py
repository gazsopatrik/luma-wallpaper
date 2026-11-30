import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import zipfile

import pytest
from pydantic import ValidationError

from wallpaper_maker.models import Layer, Scene, SPAN_MONITOR
from wallpaper_maker.store import ConflictError, Store


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path)


def test_initial_library_and_revision_conflicts(store):
    assert len(store.list()) == 6
    first = store.get("northern-lights")
    stale = first.model_copy(deep=True)
    first.name = "Updated"
    assert store.save(first).revision == 1
    with pytest.raises(ConflictError):
        store.save(stale)
    assert store.get(first.id).name == "Updated"


def test_concurrent_edits_have_one_winner(store):
    scene = store.get("northern-lights")
    def save(index):
        try:
            store.save(scene.model_copy(update={"name": str(index)}))
            return True
        except ConflictError:
            return False
    with ThreadPoolExecutor(max_workers=8) as executor:
        assert sum(executor.map(save, range(8))) == 1


def test_concurrent_monitor_assignments_are_merged(store):
    with ThreadPoolExecutor(max_workers=4) as executor:
        list(executor.map(lambda n: store.assign("northern-lights", [f"DP-{n}"]), range(4)))
    assert len(store.settings().assignments) == 4


def test_delete_cleans_assignments_and_playlist_and_does_not_reseed(store):
    store.assign("northern-lights", ["DP-4"])
    store.update_settings({"playlist": ["northern-lights", "solstice"]})
    store.delete("northern-lights")
    assert store.settings().assignments == {}
    assert store.settings().playlist == ["solstice"]
    assert len(Store(store.root).list()) == 5


def test_app_palettes_preserve_existing_wallpaper_settings(store):
    with store.connect() as db:
        db.execute("UPDATE settings SET data=? WHERE id=1", (json.dumps({
            "fps": 60, "mouse_parallax": False, "assignments": {SPAN_MONITOR: "solstice"},
        }),))
    assert store.settings().palette_mode == "wallpaper"
    palette = {"background": "#1c1118", "surface": "#25171f", "text": "#f9f0f5", "accent": "#ff9cb9"}
    store.update_settings({"palette_mode": "custom", "custom_palette": palette},
                          wallpaper_palette_changes={"solstice": palette})
    store.update_settings({"palette_mode": "stock"}, wallpaper_palette_changes={"northern-lights": palette})
    saved = Store(store.root).settings()
    assert saved.assignments == {SPAN_MONITOR: "solstice"}
    assert saved.fps == 60 and saved.mouse_parallax is False
    assert saved.custom_palette.model_dump() == palette
    assert set(saved.wallpaper_palettes) == {"solstice", "northern-lights"}
    with pytest.raises(ValueError, match="scene that does not exist"):
        store.update_settings({}, wallpaper_palette_changes={"missing": palette})
    store.update_settings({}, wallpaper_palette_changes={"solstice": None})
    assert set(store.settings().wallpaper_palettes) == {"northern-lights"}
    store.delete("northern-lights")
    assert store.settings().wallpaper_palettes == {}


@pytest.mark.parametrize("bad", [
    {"id": "../../escape"}, {"name": ""}, {"background": "red;script"},
    {"layers": [{"type": "html", "text": "<script>"}]},
    {"layers": [{"type": "image", "asset": "../../secret.png"}]},
    {"layers": [{"type": "particles", "count": 500000}]},
    {"layers": [{"type": "text", "x": float("nan")}]},
    {"layers": [{"type": "text", "keyframes": {"opacity": [{"time": 0, "value": 10}]}}]},
    {"layers": [{"type": "text", "keyframes": {"x": [{"time": 2, "value": 10}, {"time": 1, "value": 20}]}}]},
    {"duration": 2, "layers": [{"type": "text", "keyframes": {"x": [{"time": 3, "value": 10}]}}]},
    {"layers": [{"id": "same", "type": "text"}, {"id": "same", "type": "text"}]},
])
def test_scene_validation(bad):
    with pytest.raises(ValidationError):
        Scene.model_validate(bad)


def test_bundle_roundtrip_assets(store, tmp_path):
    source = tmp_path / "image.png"
    source.write_bytes(b"test image data")
    asset = store.import_asset(str(source))
    scene = store.save(Scene(name="Asset test", layers=[Layer(type="image", asset=asset["asset"])]), create=True)
    bundle = tmp_path / "export.luma"
    store.export_bundle(scene.id, str(bundle))
    other = Store(tmp_path / "other")
    imported = other.import_bundle(str(bundle))
    assert imported.id != scene.id
    assert imported.layers[0].asset == asset["asset"]
    assert (other.assets / asset["asset"]).read_bytes() == source.read_bytes()


def test_bundle_rejects_tampered_asset(store, tmp_path):
    asset = hashlib.sha256(b"original").hexdigest() + ".png"
    scene = Scene(layers=[Layer(type="image", asset=asset)])
    bundle = tmp_path / "bad.luma"
    with zipfile.ZipFile(bundle, "w") as archive:
        archive.writestr("scene.json", scene.model_dump_json())
        archive.writestr("assets/" + asset, b"tampered")
        archive.writestr("../../outside", "never extracted")
    with pytest.raises(ValueError, match="hash mismatch"):
        store.import_bundle(str(bundle))
    assert not (tmp_path.parent / "outside").exists()


def test_missing_assets_and_settings_are_rejected(store):
    with pytest.raises(ValueError, match="Missing imported"):
        store.save(Scene(layers=[Layer(type="image", asset="a"*64+".png")]), create=True)
    with pytest.raises(ValueError):
        store.update_settings({"assignments": {"DP-4": "missing"}})
    with pytest.raises(ValueError):
        store.update_settings({"fps": 120})
    assert store.settings().fps == 30


def test_stale_runtime_is_not_running(store):
    (store.root / "runtime.json").write_text(json.dumps({"heartbeat": 1}))
    assert store.status()["running"] is False
