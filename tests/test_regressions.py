import json
import struct

import pytest

from wallpaper_maker import desktop, mcp_server
from wallpaper_maker.gltf import validate_glb
from wallpaper_maker.store import Store


def supply(root, name, **files):
    folder = root / name
    folder.mkdir()
    for key, value in files.items():
        (folder / key).write_text(value + "\n")


def test_peripheral_battery_does_not_count_as_battery_power(tmp_path):
    supply(tmp_path, "AC", type="Mains", online="1")
    supply(tmp_path, "hidpp_battery_0", type="Battery", status="Discharging", scope="Device")
    assert not desktop.on_battery(tmp_path)
    supply(tmp_path, "BAT0", type="Battery", status="Discharging", scope="System")
    assert desktop.on_battery(tmp_path)


def test_laptop_battery_without_scope_file(tmp_path):
    supply(tmp_path, "BAT0", type="Battery", status="Discharging")
    assert desktop.on_battery(tmp_path)


def test_set_playback_keeps_frame_rate(tmp_path, monkeypatch):
    monkeypatch.setenv("LUMA_DATA_DIR", str(tmp_path))
    Store().update_settings({"fps": 60})
    assert mcp_server.set_playback(paused=True)["fps"] == 60
    assert mcp_server.set_playback(paused=False, fps=15)["fps"] == 15


def glb(document) -> bytes:
    body = json.dumps(document).encode()
    body += b" " * (-len(body) % 4)
    return struct.pack("<4sII", b"glTF", 2, 20 + len(body)) + struct.pack("<II", len(body), 0x4E4F534A) + body


@pytest.mark.parametrize("document", [
    {"asset": "2.0"},
    {"asset": {"version": "2.0"}, "buffers": {"uri": "x"}},
    {"asset": {"version": "2.0"}, "buffers": ["x"]},
    {"asset": {"version": "2.0"}, "accessors": [1]},
    {"asset": {"version": "2.0"}, "extensionsUsed": "KHR_draco_mesh_compression"},
])
def test_malformed_glb_json_is_a_validation_error(document):
    with pytest.raises(ValueError):
        validate_glb(glb(document))
