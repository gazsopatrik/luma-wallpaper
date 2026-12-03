<p align="center">
  <img src="wallpaper_maker/web/icon.svg" width="76" alt="Luma icon">
</p>

<h1 align="center">Luma Wallpaper Studio</h1>

<p align="center"><strong>Your space, in motion.</strong><br>
Animated wallpapers for Linux and macOS. An editable scene builder. An MCP connection for your AI agent.</p>

<p align="center">
  <img alt="Version 0.2.0" src="https://img.shields.io/badge/version-0.2.0-b8f4d0?style=flat-square&labelColor=17261f">
  <img alt="Linux X11" src="https://img.shields.io/badge/desktop-Linux%20%2F%20X11-b8f4d0?style=flat-square&labelColor=17261f">
  <img alt="macOS" src="https://img.shields.io/badge/desktop-macOS-b8f4d0?style=flat-square&labelColor=17261f">
  <img alt="Python 3.11 or newer" src="https://img.shields.io/badge/Python-3.11%2B-b8f4d0?style=flat-square&labelColor=17261f">
  <img alt="MCP enabled" src="https://img.shields.io/badge/AI-MCP-b8f4d0?style=flat-square&labelColor=17261f">
</p>

<p align="center">
  <a href="https://gazsopatrik.github.io/luma-wallpaper/">Website</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#connect-your-ai-agent">Connect an agent</a> ·
  <a href="docs/guide.md">User guide</a>
</p>

![Luma running on a Linux desktop with the Crimson Sakura animated wallpaper and scene builder open](docs/images/crimson-sakura-desktop.png)

<p align="center"><em>Crimson Sakura on a real Zorin desktop. Screenshot contributed by the project author.</em></p>

Luma turns layered artwork, animated effects, videos, and real-time 3D scenes into live desktop wallpapers. Build a scene by hand, ask an AI agent to create one through MCP, or combine both. Everything is saved in a local library you can edit and export.

**Desktop playback is built for X11 (tested on Zorin GNOME) and macOS.** On Wayland, the editor and fullscreen preview work, but desktop wallpaper integration is not implemented. Luma is an independent project inspired by Wallpaper Engine; it does not import Wallpaper Engine or Steam Workshop projects.

## Make the desktop yours

| Feature | What you can do |
| --- | --- |
| **Layered 2D scenes** | Combine images, video, particles, gradients, auroras, landscapes, text, and clocks. Move, scale, reorder, blend, and animate each layer. |
| **Real-time 3D** | Add primitives and GLB models, edit materials and lights, and use shadows, fog, bloom, camera motion, and object animations. |
| **Multiple displays** | Span one scene across your desktop, repeat it on each monitor, or assign different wallpapers per display. |
| **Scene scripting** | Build interactive scenes with clickable 3D objects, reusable groups of parts, trigger zones and wallpaper controls. Watch runtime values in the editor’s live inspector. [API and limits](docs/scripting.md) · [Switchyard 04 factory demo](examples/switchyard-04.luma) |
| **AI scene authoring** | Let an MCP-compatible agent create scenes, import assets, edit layers and 3D objects, and apply saved wallpapers. |
| **Control the motion** | Seek through a timeline, add looping keyframes, choose 15/30/60 fps, or turn mouse parallax off while keeping other animation. |
| **Everyday desktop use** | Keep desktop right-click and icon interactions, pause for fullscreen apps or screen lock, and optionally enable playlists and autostart. |
| **Portable projects** | Import and export `.luma` bundles containing the scene and its assets. No cloud account is required by Luma. |

## Screenshots

### Transform a layer on the canvas

Crimson Sakura keeps the forest, character, and falling petals on separate layers. In the Editor, use the transform handles to move, scale, or rotate the character independently.

![Luma Editor with transform handles around Nezuko’s character layer](docs/images/editor-transform.png)

| Animate a petal | Match the wallpaper’s colors |
| --- | --- |
| [![A selected cherry blossom petal with its keyframes along the Editor timeline](docs/images/editor-keyframes.png)](docs/images/editor-keyframes.png) | [![Luma Appearance preferences with Wallpaper based, Stock, and Custom modes](docs/images/wallpaper-palette.png)](docs/images/wallpaper-palette.png) |
| Inspect a petal’s motion and jump to a keyframe in the timeline. | Sample colors from the active wallpaper or create a palette for a specific scene. |

### Build in three dimensions

Create a scene from primitives or import a GLB model, then adjust lights, materials, camera, and atmosphere. The viewport includes move, rotate, and scale handles; 2D overlays can sit above the 3D scene.

![Orbital garden in Luma's 3D editor, with a floating sculpture, lights, shadows, and editable objects](docs/studio-3d.png)

## Get started

You need **Python 3.11+** and either **Linux with an X11 session** or **macOS 12+** for desktop playback. A GPU/driver with **WebGL2** support is required for 3D scenes. Python 3.12 is the tested interpreter.

```bash
git clone https://github.com/gazsopatrik/luma-wallpaper.git
cd luma-wallpaper
./scripts/install.sh
./run.sh
```

The installer creates a local Python environment and adds Luma to your application menu. On apt-based systems, it can download a local copy of `libxcb-cursor0` when missing. Other distributions need their equivalent Qt/XCB runtime dependencies. If Python's virtual environment or pip support is missing, install your distribution's `python3-venv` and `python3-pip` packages first.

1. Pick one of the four 2D or two 3D starter scenes, or create your own.
2. Select **Span all displays**, **Repeat on all displays**, or a specific monitor.
3. Click **Set as wallpaper**.

### macOS

The same commands work on macOS. If `python3` is older than 3.11 (for example Apple's bundled Python), install a newer one and point the installer at it:

```bash
brew install python@3.12
LUMA_PYTHON=python3.12 ./scripts/install.sh
./run.sh
```

The installer adds **Luma Wallpaper Studio** to `~/Applications`, so it appears in Launchpad and Spotlight. Wallpapers sit behind your Finder desktop icons on every Space, clicks pass through to Finder, and the system wallpaper underneath is left unchanged. The tray icon lives in the menu bar, and *Start in the tray when I sign in* installs a LaunchAgent in `~/Library/LaunchAgents`. Your library is stored in `~/Library/Application Support/luma-wallpaper`.

Closing the editor leaves wallpapers running in the tray. **Quit Luma** stops playback and reveals your original desktop wallpaper. Autostart is optional.

### Try the featured scene

Choose **Import** in Luma and open [`examples/crimson-sakura.luma`](examples/crimson-sakura.luma). The bundle includes the forest, transparent character, and animated petal assets. It was composed for a 5120 × 1440 combined desktop with a shorter, bottom-aligned right display; use the layer controls to adapt it to your monitors.

The example uses AI-generated fan art of Nezuko Kamado from *Demon Slayer*. Image generation happens outside Luma; the app imports the resulting assets. It does not include a generative model.

## Connect your AI agent

Open **Preferences → AI connection** in Luma and copy the configuration into your MCP client. It contains the correct Python executable and library path for your installation.

```json
{
  "mcpServers": {
    "luma": {
      "command": "/absolute/path/to/luma-wallpaper/.venv/bin/python",
      "args": ["-m", "wallpaper_maker.mcp_server"]
    }
  }
}
```

Replace the executable path with your own. If you use a custom library, copy the `LUMA_DATA_DIR` setting from the app as well. The client starts the local stdio server; Luma itself needs no API key or HTTP server. Your chosen AI service may have its own requirements.

Try asking:

> Create a dark crimson cherry-blossom forest scene with a separate character layer and drifting petals. Keep the background still, disable mouse parallax, and span the scene across my displays.

Or build in 3D:

> Read luma://3d-guide and create a slowly rotating metallic sculpture with cyan rim lighting, soft shadows, and a gentle camera orbit. Save it as “Quiet orbit”.

Agents can read the scene schema, import local artwork and models, author 2D and 3D scenes, and control playback. Saved edits refresh in the running app. Revision checks protect against overwriting newer edits. [See all tools and authoring details →](docs/guide.md#connect-an-ai-agent)

## Compatibility and current limits

| Area | Status |
| --- | --- |
| Zorin GNOME / X11 | Tested desktop integration, including mixed-size dual monitors |
| Other X11 desktops | Not yet tested; behavior depends on the window manager |
| Wayland | Editor and fullscreen preview; no desktop integration yet |
| macOS 12+ (Apple silicon and Intel) | Desktop integration behind Finder icons on all Spaces, multi-monitor, menu-bar tray, LaunchAgent autostart. Tested on Apple silicon |
| Images and video | PNG/JPG/WebP and muted looping video; VP8/VP9 WebM is recommended because codecs depend on Qt |
| 3D models | Self-contained, uncompressed GLB 2.0 with embedded standard image textures |
| Wallpaper Engine / Workshop | No project-format or Workshop compatibility |
| Audio, shaders, and modeling | No audio-reactive effects, sound playback, custom shader editor, or mesh modeling |

This is an early working release. Keyframes currently use a JSON editor. The 3D renderer caps its internal resolution at 2560 pixels on the longest edge. See the [full limitations and desktop behavior](docs/guide.md#current-limits) before choosing a setup.

## Development

Luma uses **Python · PySide6 / Qt WebEngine · Three.js · SQLite · MCP**. Web assets and Three.js are bundled locally; rendering does not load a CDN.

```bash
.venv/bin/python -m pytest -q
```

Desktop, input, spanning, and 3D integration checks are available in [`scripts/`](scripts/). They require a graphical session and briefly create test windows. [Development and verification →](docs/guide.md#development-and-verification)

Bug reports are welcome through [GitHub Issues](https://github.com/gazsopatrik/luma-wallpaper/issues). Include your OS (distribution and desktop environment, or macOS version), X11/Wayland session on Linux, GPU, and steps to reproduce.

Three.js and its bundled addons retain their [MIT license](wallpaper_maker/web/vendor/LICENSE). This project is not affiliated with Wallpaper Engine or the owners of the characters shown in the example artwork.
