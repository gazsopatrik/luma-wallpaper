import asyncio
import json
import os
import sys
import time

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from glb_fixture import make_glb


def test_real_stdio_client_session(tmp_path):
    async def scenario():
        params = StdioServerParameters(command=sys.executable, args=["-m", "wallpaper_maker.mcp_server"], env={**os.environ, "LUMA_DATA_DIR": str(tmp_path)})
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                assert {"create_scene", "update_scene", "apply_wallpaper", "import_asset", "set_playlist"} <= {tool.name for tool in tools.tools}
                schema = await session.read_resource("luma://schema")
                assert "keyframes" in schema.contents[0].text
                result = await session.call_tool("create_scene", {"name": "Agent test", "layers": [{"type": "particles", "count": 20}]})
                assert not result.isError
                scene = json.loads(result.content[0].text)
                assert scene["revision"] == 1
                result = await session.call_tool("add_layer", {"scene_id": scene["id"], "expected_revision": 1, "layer": {"type": "text", "text": "Hello, Linux"}})
                assert not result.isError
                updated = json.loads(result.content[0].text)
                assert len(updated["layers"]) == 2
                stale = await session.call_tool("update_scene", {"scene": scene})
                assert stale.isError
                apply = await session.call_tool("apply_wallpaper", {"scene_id": scene["id"]})
                assert apply.isError  # no desktop app is running for this isolated library
                invalid = await session.call_tool("create_scene", {"name": "Invalid", "layers": [{"type": "exec", "command": "bad"}]})
                assert invalid.isError
                contract = await session.read_resource("luma://scripting/v1")
                assert json.loads(contract.contents[0].text)["properties"]["3d"]["opacity"] == [0, 1]
                updated["script"] = {"api_version": 1, "source": "console.log('agent')"}
                scripted = await session.call_tool("update_scene", {"scene": updated})
                assert not scripted.isError
                assert not any("approve" in tool.name for tool in tools.tools)
                guide = await session.read_resource("luma://3d-guide")
                assert "skeletal" in guide.contents[0].text
                model_path = tmp_path / "animated.glb"
                model_path.write_bytes(make_glb())
                imported = await session.call_tool("import_asset", {"path": str(model_path)})
                assert not imported.isError
                asset = json.loads(imported.content[0].text)
                result = await session.call_tool("create_3d_scene", {"name": "Agent 3D", "objects": [{"type": "model", "asset": asset["asset"]}], "camera": {"position": [4, 3, 7]}, "environment": {"bloom": .5}})
                assert not result.isError
                scene3d = json.loads(result.content[0].text)
                assert scene3d["schema_version"] == 2
                assert scene3d["world"]["objects"][0]["asset"] == asset["asset"]
                added = await session.call_tool("add_3d_object", {"scene_id": scene3d["id"], "object": {"type": "point_light", "intensity": 40}, "expected_revision": scene3d["revision"]})
                assert not added.isError
                assert len(json.loads(added.content[0].text)["world"]["objects"]) == 2
                stale3d = await session.call_tool("update_scene", {"scene": scene3d})
                assert stale3d.isError
                (tmp_path / "runtime.json").write_text(json.dumps({"heartbeat": time.time(), "session": "x11", "monitors": [{"name": "DP-4"}, {"name": "DP-2"}], "capabilities": ["span", "mouse_parallax_toggle"]}))
                spanned = await session.call_tool("apply_wallpaper", {"scene_id": scene3d["id"], "monitor": "span"})
                assert not spanned.isError
                assert json.loads(spanned.content[0].text)["assignments"] == {"__span__": scene3d["id"]}
                motion = await session.call_tool("set_mouse_parallax", {"enabled": False})
                assert not motion.isError
                assert json.loads(motion.content[0].text)["mouse_parallax"] is False
                repeated = await session.call_tool("apply_wallpaper", {"scene_id": scene3d["id"], "monitor": "all"})
                assert not repeated.isError
                assert set(json.loads(repeated.content[0].text)["assignments"]) == {"DP-4", "DP-2"}
    asyncio.run(scenario())
