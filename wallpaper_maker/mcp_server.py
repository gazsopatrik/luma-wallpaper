"""MCP stdio service. No GUI imports; stdout is reserved for JSON-RPC."""
from importlib.resources import files

from mcp.server.fastmcp import FastMCP

from .models import Scene, Layer, World3D, Object3D, SPAN_MONITOR, uid
from .store import Store

server = FastMCP("Luma Wallpaper Studio", instructions="Create layered animated wallpapers for Linux and macOS desktops. Read luma://schema first. Coordinates are percentages, layer order is back-to-front. Import local media before referencing its asset ID. Read current revisions before updating scenes. Changes to assigned scenes appear live in the running desktop app. Applying wallpapers requires the desktop app to be running.")


@server.tool()
def list_scenes() -> list[dict]:
    """List scenes with IDs, descriptions, revisions, dimensions, and layer counts."""
    return [{k: scene[k] for k in ("id", "name", "description", "revision", "width", "height")} | {"layer_count": len(scene["layers"]), "mode": "3d" if scene.get("world") else "2d", "object_count": len(scene["world"]["objects"]) if scene.get("world") else 0} for scene in Store().list()]


@server.tool()
def get_scene(scene_id: str) -> dict:
    """Read the full editable scene including its current revision."""
    return Store().get(scene_id).model_dump()


@server.tool()
def create_scene(name: str, layers: list[dict], description: str = "", width: int = 1920, height: int = 1080, duration: float = 20, background: str = "#080e1b") -> dict:
    """Create a scene from native procedural, text, clock, image, or video layers."""
    scene = Scene(name=name, layers=layers, description=description, width=width, height=height, duration=duration, background=background)
    return Store().save(scene, create=True).model_dump()


@server.tool()
def update_scene(scene: dict) -> dict:
    """Replace a scene atomically. Supply the revision returned by get_scene; stale writes are rejected."""
    return Store().save(Scene.model_validate(scene)).model_dump()


@server.tool()
def create_3d_scene(name: str, objects: list[dict], camera: dict | None = None, environment: dict | None = None, layers: list[dict] | None = None, description: str = "", width: int = 1920, height: int = 1080, duration: float = 20, background: str = "#080e1b") -> dict:
    """Create a real 3D wallpaper: meshes, GLB models, PBR materials, lights, shadows, fog, bloom, camera animation, and optional 2D overlays. Read luma://3d-guide and luma://schema first. Coordinates use world units; rotations use degrees. Environment accepts World3D fields except objects/camera."""
    environment = environment or {}
    if "objects" in environment or "camera" in environment:
        raise ValueError("Pass objects and camera as their own arguments")
    world = World3D.model_validate({**environment, "objects": objects, "camera": camera or {}})
    scene = Scene(name=name, world=world, layers=layers or [], description=description, width=width, height=height, duration=duration, background=background)
    return Store().save(scene, create=True).model_dump()


@server.tool()
def add_3d_object(scene_id: str, object: dict, expected_revision: int) -> dict:
    """Add a primitive, local GLB model, or light to a 3D scene with revision conflict protection."""
    scene = Store().get(scene_id).model_dump()
    if not scene.get("world"):
        raise ValueError("This is a 2D scene; use create_3d_scene first")
    scene["revision"] = expected_revision
    scene["world"]["objects"].append(Object3D.model_validate(object).model_dump())
    return Store().save(Scene.model_validate(scene)).model_dump()


@server.tool()
def add_layer(scene_id: str, layer: dict, expected_revision: int) -> dict:
    """Append a foreground layer, preserving all existing content and checking the revision."""
    scene = Store().get(scene_id).model_dump()
    scene["revision"] = expected_revision
    scene["layers"].append(Layer.model_validate(layer).model_dump())
    return Store().save(Scene.model_validate(scene)).model_dump()


@server.tool()
def duplicate_scene(scene_id: str, name: str) -> dict:
    """Create an independent editable copy of a scene."""
    scene = Store().get(scene_id).model_dump() | {"id": uid(), "name": name, "revision": 0}
    return Store().save(Scene.model_validate(scene), create=True).model_dump()


@server.tool()
def import_asset(path: str) -> dict:
    """Import a local image, video, or self-contained GLB 2.0 model (up to 256 MiB). Returns its asset ID and model animation names. GLB must embed textures/buffers; export without Draco, Meshopt, or KTX2 compression."""
    return Store().import_asset(path)


@server.tool()
def get_runtime_status() -> dict:
    """Inspect app availability, detected desktop, monitors, playback state, and active scenes."""
    store = Store()
    return store.status() | {"settings": store.settings().model_dump()}


@server.tool()
def apply_wallpaper(scene_id: str, monitor: str = "all") -> dict:
    """Apply a scene to a monitor, 'all' to repeat it on each monitor, or 'span' for one continuous wallpaper across the virtual desktop."""
    store = Store()
    status = store.status()
    if not status.get("running") or status.get("session") not in {"x11", "macos"}:
        raise ValueError("Start luma-wallpaper in your X11 or macOS desktop session first")
    names = [item["name"] for item in status["monitors"]]
    if monitor == "span":
        if "span" not in status.get("capabilities", []):
            raise ValueError("Restart Luma to load the spanning update")
        if not names:
            raise ValueError("No displays are connected")
        return store.assign(scene_id, [SPAN_MONITOR]).model_dump()
    selected = names if monitor == "all" else [monitor]
    if not selected or any(name not in names for name in selected):
        raise ValueError(f"Unknown monitor. Available: {names}")
    return store.assign(scene_id, selected).model_dump()


@server.tool()
def set_playback(paused: bool, fps: int | None = None) -> dict:
    """Pause/resume desktop animation and optionally choose 15, 30, or 60 frames per second. Omit fps to keep the current frame rate."""
    patch = {"paused": paused} | ({"fps": fps} if fps is not None else {})
    return Store().update_settings(patch).model_dump()


@server.tool()
def set_mouse_parallax(enabled: bool) -> dict:
    """Enable/disable mouse-driven movement across all wallpapers and the editor preview. Other animations continue."""
    return Store().update_settings({"mouse_parallax": enabled}).model_dump()


@server.tool()
def set_playlist(scene_ids: list[str], interval_minutes: int = 15) -> dict:
    """Cycle assigned monitors through saved scenes. An empty list disables rotation."""
    return Store().update_settings({"playlist": scene_ids, "playlist_minutes": interval_minutes}).model_dump()


@server.resource("luma://scripting/v1")
def scripting_api() -> str:
    """Shared event and layer property contract for script authors and visual tools."""
    return files("wallpaper_maker").joinpath("web/script-api.json").read_text()


@server.resource("luma://schema")
def scene_schema() -> str:
    """JSON Schema for portable Luma scenes."""
    import json
    return json.dumps(Scene.model_json_schema(), indent=2)


@server.resource("luma://guide")
def guide() -> str:
    return """Luma scenes use a 1920×1080 design space by default. Layers render back to front.
Types: gradient (color→color2), aurora (animated ribbons), particles (seeded drifting lights), landscape (mountain silhouette; y is horizon; size controls height), text, clock, image, video.
x/y are percentages. speed controls procedural motion; parallax responds to desktop pointer movement. Media videos are muted and looped. Use imported content-addressed asset IDs, never URLs or code.
Keyframes: {\"x\":[{\"time\":0,\"value\":40},{\"time\":10,\"value\":60},{\"time\":20,\"value\":40}]}. Supported properties: x, y, opacity, scale, rotation. Linear interpolation, looping at scene duration. Include matching endpoint values for seamless loops.
Read get_scene before update_scene to retain fields and the current revision. A stale revision is a conflict, not permission to overwrite. get_runtime_status lists monitors. Use apply_wallpaper only when the user asks to change their desktop. Scenes update in the app within two seconds. No image generation model is bundled; an agent can generate artwork with its own tools and import the resulting local file."""


@server.prompt()
def design_wallpaper(brief: str) -> str:
    return f"Design a polished animated desktop wallpaper for this brief: {brief}. Read luma://schema and luma://guide, inspect existing scenes, then use create_scene. Use a restrained palette, layered depth, subtle motion, and readable negative space for desktop icons. Describe the created scene ID. Apply it only if the user requested desktop activation."


@server.resource("luma://3d-guide")
def guide_3d() -> str:
    return """Use create_3d_scene for a perspective 3D scene rendered with Three.js/WebGL2. The scene stores a world object with camera, objects, ambient_color, ground_color, ambient_intensity, fog_color, fog_density, exposure, shadows, bloom. Additional 2D layers render over the 3D scene.
Coordinate system: Y up; positions and scales in world units; all rotations, spin velocities, camera fov, orbit_speed, and light angle in degrees. Primitives have size/diameter 2 by default; plane lies in XY so rotate [-90,0,0] for a floor. Types: box, sphere, torus, knot, plane, cylinder, cone, icosahedron, model, point_light, directional_light, spot_light. Light direction is local -Z; rotate to aim. Directional intensity 2–5 and point intensity 20–100 are useful starting points. Use a floor with receive_shadow and a light with cast_shadow.
Objects have position [x,y,z], rotation [x,y,z], scale [x,y,z], PBR color/metalness/roughness, emissive/emissive_intensity, opacity, wireframe, cast_shadow/receive_shadow, spin [degrees/sec], float_amplitude/float_period. Models retain embedded PBR materials unless override_material=true. texture is an imported PNG/JPG/WebP asset ID. GLB models use type=model and asset from import_asset. normalize_model fits the whole model to a 2-unit bounding box by default. animation_clip selects a zero-based embedded animation (-1 disables it); animation_speed controls playback. GLB can include skeletal and morph animations. Models must embed all resources; compression decoders are not bundled.
Object keyframe tracks: x/y/z, rotation_x/y/z, scale_x/y/z, opacity. Camera tracks: x/y/z, target_x/y/z, fov. Each uses [{time:0,value:...},...] with unique increasing times up to scene.duration, then loops. Camera base fields: position [7,4,9], target [0,1,0], fov 45, parallax .25, orbit_speed 0. Use matching endpoint keyframes for seamless loops.
Read get_scene before update_scene or add_3d_object; preserve the current revision. 3D scenes use schema_version=2; 2D scenes remain compatible. At most 128 objects, 64 overlay layers. Prefer modest model sizes for live multi-monitor playback. get_runtime_status and apply_wallpaper work identically for 2D and 3D scenes. No Workshop/project format compatibility is implied."""


def main():
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
