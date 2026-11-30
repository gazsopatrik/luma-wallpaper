# Luma user guide

A native Linux and macOS wallpaper studio with 2D and real-time 3D scene editors and an MCP server for AI agents. Built and tested on **Zorin GNOME / X11**, including a 2560×1440 display beside a bottom-aligned 2560×1080 display.

![Luma 3D studio](studio-3d.png)

## Run

```bash
./scripts/install.sh
./run.sh
```

An application launcher is installed in your user account. The installer writes to the checkout and your user account. The installer uses a Python virtual environment and downloads a local copy of Ubuntu's `libxcb-cursor0` if necessary. Other distributions need their equivalent Qt/XCB runtime dependencies. Python 3.11+ is required; the tested interpreter is Python 3.12.

The app includes four editable 2D scenes and two 3D scenes: **Orbital garden** and **Violet monoliths**. Existing libraries receive the 3D presets once without overwriting edited scenes or resurrecting deleted presets. Choose a scene, select **Span all displays** for one continuous wallpaper, **Repeat on all displays** for one copy per monitor, or a particular monitor, then **Set as wallpaper**. Spanning uses the full virtual desktop rectangle, including different display heights and offsets, with one synchronized renderer. Image layers retain their configured cover/contain/stretch behavior within that combined canvas. Closing the studio keeps active wallpapers in the tray. **Quit Luma** removes its windows and reveals the original desktop wallpaper; GNOME background settings are never modified. Restore the editor from the tray or application launcher. Autostart is opt-in under Preferences.

## Implemented

- Native X11 desktop windows behind applications, hidden from the taskbar and present on every workspace. Wallpaper windows pass mouse input through to the desktop, preserving its context menu, icon dragging, and scrolling; editor and fullscreen previews remain interactive.
- Independent assignments per monitor or one continuous spanned canvas; hotplug handling and saved assignments across restarts.
- A global **Move wallpaper with the mouse (parallax)** preference. Disable it to stop pointer-driven movement in wallpapers and the editor; other animation continues.
- Perspective 3D rendering using bundled Three.js/WebGL2, with PBR materials, textured models, ambient and editable lights, shadows, fog, tone mapping, and bloom.
- 3D primitives, local GLB models, skeletal/morph animation, camera orbit/parallax, object spin/float, and object/camera keyframes.
- On-canvas translate/rotate/scale handles, click selection, camera navigation, and 2D overlays over 3D scenes.
- Scene library, search, duplication, imports, and portable `.luma` ZIP bundles containing the scene and its media.
- Layer builder with gradients, animated aurora ribbons, seeded particles, mountain silhouettes, text, live clocks, images, and looping muted videos.
- Layer ordering, visibility, locking, opacity, colors, transform, pointer parallax, blur, and blend modes.
- Linear keyframe tracks for position, opacity, rotation, and scale. Timeline seeking, playback controls, undo/redo, fullscreen preview, and full-resolution PNG snapshots.
- 15/30/60 fps, pause/resume, pause for fullscreen applications or GNOME screen lock, optional pause on battery, and timed playlists.
- An MCP stdio server backed by the same transactional SQLite library as the editor. Saved agent changes refresh the editor and active wallpapers within about two seconds.
- Optimistic revision checks reject stale writes. Imported media is content-addressed. Bundle import checks sizes and hashes, and never extracts arbitrary archive paths. Web content is local, with network requests and arbitrary scripts excluded from the scene format.

Video codec support depends on the Qt WebEngine build. **VP9/VP8 WebM is recommended**. MP4/H.264 may not decode in distributable Qt builds. The app reports media decoding errors in the editor. Animated GIFs may animate according to the browser's image decoder; use WebM for reliable animated media playback.

## Connect an AI agent

Open **Preferences → AI connection** in the app to copy the exact configuration for the current installation and library. Replace the example paths below with absolute paths to your installation and library:

```json
{
  "mcpServers": {
    "luma": {
      "command": "/absolute/path/to/luma-wallpaper/.venv/bin/python",
      "args": ["-m", "wallpaper_maker.mcp_server"],
      "env": {
        "LUMA_DATA_DIR": "/home/YOUR_USER/.local/share/luma-wallpaper"
      }
    }
  }
}
```

The MCP client launches this stdio process. No HTTP port, external service, or API key is required. The desktop app must be running to apply a wallpaper; scene authoring works independently. Your agent can use its own image-generation tools and then import the resulting local artwork.

Example request:

> Create a calm blue aurora scene with drifting stars, a distant mountain range, and subtle cursor parallax. Save it as “Blue hour” and apply it to both displays.

Tools: `list_scenes`, `get_scene`, `create_scene`, `update_scene`, `add_layer`, `duplicate_scene`, `import_asset`, `get_runtime_status`, `apply_wallpaper`, `set_playback`, `set_playlist`, `create_3d_scene`, `add_3d_object`, `set_mouse_parallax`. Pass `monitor="span"` to `apply_wallpaper` for one continuous canvas or `monitor="all"` for repetition.

Resources: `luma://schema` (complete JSON Schema), `luma://guide` (2D authoring), and `luma://3d-guide` (3D authoring). Prompt: `design_wallpaper`.

Read a scene before updating it and return its current `revision`. If a conflict occurs, read the latest scene and reconcile the edits rather than blindly retrying. Layers are ordered back to front; x/y positions are percentages of the design canvas. Asset paths must first be imported through `import_asset`; scenes contain asset IDs, never executable code or remote URLs.

## Create a 3D scene

Click **New 3D scene**, or scroll the collection to **Orbital garden** or **Violet monoliths**. A 3D scene contains a camera, objects, lights, and atmosphere settings. The **3D objects** and **2D overlays** tabs share the same scene, timeline, save/undo history, and wallpaper controls.

- **Add objects:** use the plus button in the 3D objects tab. Add a primitive, light, or GLB model. Select an object to edit position, rotation, scale, material, texture, animation, and shadow settings.
- **Edit in the viewport:** select an object or click **Edit 3D**, then choose move, rotate, or scale. Drag the colored handles. Click visible geometry to select it. Locked objects cannot be transformed. Lights are selectable in the object list.
- **Navigate:** in Edit 3D mode, right-drag to orbit, middle-drag to pan, and scroll to zoom. **Camera & world → Use current view → Save camera & world** saves that viewpoint. Navigation alone does not change the saved wallpaper camera.
- **Preview motion:** this hides the editing handles and animates every object. While editing, the selected object holds its base transform so procedural motion and keyframes do not get baked into drag edits. Other objects and embedded model animations continue to play. The desktop renderer and PNG snapshots never include editing handles.
- **Light the scene:** point lights radiate in all directions; directional and spot lights aim along their local −Z axis. Rotate them to aim. Ambient sky/ground colors, exposure, fog, shadows, and bloom are in Camera & world.
- **Add overlays:** switch to 2D overlays to place text, clocks, particles, or media over the rendered 3D scene. Full-frame opaque overlays can cover the 3D scene.

Coordinates use a right-handed **Y-up** world. Primitive boxes have 2-unit sides, spheres have radius 1, and planes start in XY. Rotate a plane `[-90, 0, 0]` to make a floor. Rotations are degrees; spin and camera orbit are degrees per second. Numeric keyframes interpolate linearly and loop at the scene duration. Object tracks are `x`, `y`, `z`, `rotation_x/y/z`, `scale_x/y/z`, and `opacity`; camera tracks are `x/y/z`, `target_x/y/z`, and `fov`.

### Import models

Use **Add 3D object → GLB model**. Export a **binary glTF 2.0 (.glb)** with embedded PNG/JPG/WebP textures and buffers. The model retains embedded PBR materials, skins, morph targets, and animation clips. **Fit to 2 units** normalizes its initial bounds without modifying animation channels. **Animation clip** selects a zero-based clip index; `-1` disables animation. The MCP import result reports clip names and indices.

Enable **Override materials** before applying the object's material controls or a replacement texture to an imported model. The override replaces all its mesh materials with one shared material. Opacity, shadows, transforms, and animation controls also work when preserving the original materials.

Models with external resource paths, Draco/Meshopt geometry compression, or KTX2 textures are rejected with an actionable message. Export uncompressed geometry and embedded standard image textures. Model size is capped at 256 MiB, 10,000 nodes, 128 textures, and 8 million accessor elements. Keep live desktop models much smaller for comfortable performance. `.luma` bundles include model and texture assets.

### Ask an agent to make 3D scenes

> Read luma://3d-guide and create a 3D wallpaper with a slowly rotating metallic sculpture, a stone pedestal, cyan rim lighting, soft shadows, and a gentle camera orbit. Save it as “Quiet orbit”.

The agent uses `create_3d_scene`, `add_3d_object`, `import_asset`, and the existing revision-checked `update_scene`. 3D documents use schema version 2; old version-1 2D scenes remain supported.

## Animation

Select a layer → **Keyframes**. A track such as this animates horizontal position and loops at the scene's duration:

```json
{
  "x": [
    {"time": 0, "value": 40},
    {"time": 10, "value": 60},
    {"time": 20, "value": 40}
  ]
}
```

Times are seconds and must increase without duplicates. Keyframes cannot exceed the scene duration. Procedural effects evolve continuously; keyframes loop at the chosen duration. Media layers loop according to their own video duration and are muted. **Ctrl+S** saves. **Ctrl+Z / Ctrl+Shift+Z** undo/redo outside text fields. Drag the selected unlocked layer in the preview to reposition it. **Escape** closes fullscreen preview.

## Storage and portability

The default library is `$XDG_DATA_HOME/luma-wallpaper`, or `~/.local/share/luma-wallpaper`. It contains `library.sqlite3`, imported `assets/`, and an ephemeral `runtime.json`. Use `--data-dir PATH` or `LUMA_DATA_DIR` for an isolated library. Desktop and MCP processes must use the same directory.

Use `.luma` bundles to move scenes between installations. Exporting PNG captures one rendered frame; it does not change the desktop. Preferences → **Stop wallpapers** clears assignments. Preferences → disable autostart removes `~/.config/autostart/luma-wallpaper.desktop`.

## Current limits

This is a functional first version inspired by Wallpaper Engine, **not complete feature or file-format parity**. It does not open Steam Workshop/Wallpaper Engine proprietary projects, run their scripts, or provide arbitrary shader authoring, audio-reactive effects, sound playback, a Workshop marketplace, or video export. There is no bundled generative model. Keyframes currently use a JSON editor rather than a graphical curve editor. 3D model import supports GLB, not FBX/OBJ or proprietary Wallpaper Engine models. General mesh modeling, physics, scripting, HDR environment-map import, and custom shader graphs are not implemented. The 3D renderer requires WebGL2, uses 1024px shadow maps, and caps its internal render resolution at 2560px on the longest edge; larger output canvases upscale that 3D image. PNG snapshot export can be memory intensive at 8K.

Live desktop embedding targets **X11**, especially the tested GNOME/Zorin desktop. Wayland allows the editor and fullscreen preview, but its compositors need separate wallpaper integrations; the app explicitly rejects unsupported desktop activation. Other X11 window managers have not been tested. On **macOS**, wallpaper windows are placed at the desktop window level: in front of the system wallpaper, behind Finder’s desktop icons and every application, on all Spaces, and transparent to mouse input. Fullscreen detection treats any other app window covering a whole display as fullscreen; screen lock is read from the login session, battery state from `pmset`. Run `scripts/check_macos.py` for the macOS integration check. The current fullscreen policy pauses all wallpapers when the active application is fullscreen. Per-monitor mode uses each saved scene’s design aspect ratio. Span mode projects one scene across the monitors’ bounding rectangle; areas outside the physical displays are naturally invisible. Cover-fit images crop to fill the wider desktop without distorting proportions. Author a matching-aspect scene when composition matters.

## Development and verification

```bash
.venv/bin/python -m pytest -q
.venv/bin/python scripts/check_desktop.py
.venv/bin/python scripts/check_3d.py
.venv/bin/python scripts/check_input.py
.venv/bin/python scripts/check_span.py
./run.sh --data-dir .test-data --smoke-test /tmp/luma-studio.png
```

The input regression check uses real X11/XTest events against an isolated receiver under a wallpaper window. It verifies right-click context-menu delivery, left clicks, dragging, scrolling, resize behavior, and interactive previews, and reproduces the previous mouse-interception bug with a negative control. The 3D integration check also verifies WebGL pixels and animation, inspector and gizmo edits, undo/redo, camera settings, a generated textured/skinned GLB, multi-monitor playback, and PNG export. The tests cover 3D schemas and GLB validation in addition to schema constraints, concurrent saves, atomic monitor assignments, deletion cleanup, bundle integrity, and an actual MCP client/server handshake and tool calls. The desktop integration check uses a disposable library, exercises editor controls, briefly applies wallpapers to connected displays, verifies X11 properties and geometry, checks live external edits and pause behavior, then removes its wallpaper windows.

Architecture: `models.py` defines the versioned scene schema; `store.py` owns persistence; `mcp_server.py` exposes the agent API; `app.py` hosts Qt WebEngine, the editor bridge, tray, and playback; `desktop.py` handles X11 and macOS integration; `web/renderer.js` composites the scene; `web/three-renderer.js` supplies the real-time 3D renderer shared by editor previews and desktop players; `web/editor-3d.js` implements the 3D authoring controls. `requirements.lock` records the tested Python package set. MCP uses the maintained SDK 1.x API for compatibility with existing stdio clients.

Primary API references: [Qt WebChannel](https://doc.qt.io/qtforpython-6/PySide6/QtWebChannel/QWebChannel.html), [Qt WebEngine](https://doc.qt.io/qtforpython-6/PySide6/QtWebEngineWidgets/QWebEngineView.html), [official MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk/tree/v1.x).

Three.js 0.181.2 and the required addons are bundled locally in `web/vendor/` under their MIT license. The manifest records upstream URLs and SHA-256 hashes. Rendering and model loading do not contact a CDN. API references: [Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) and [TransformControls](https://threejs.org/docs/pages/TransformControls).
