# Scene scripting

Open a scene in **Editor → Script**, paste a JavaScript example, and choose **Run**. Review the source in the native approval dialog. Click the preview canvas to try mouse buttons or keys. **Stop** ends the editor session and restores the authored pose. **Save** stores the source with the scene. When you apply an approved scene, the wallpaper player starts its own session. **Revoke approval** stops that scene’s scripts in the desktop windows and previews.

Try [a breathing animation](../examples/scripts/breathe.js), [pointer interaction](../examples/scripts/pointer.js), or [a timed beacon with keyboard controls](../examples/scripts/beacon.js). The beacon timer intentionally pulses opacity. For a steady layer, use [keyboard visibility](../examples/scripts/keyboard-visibility.js). H hides the frontmost 2D layer and V shows it.

## API version 1

A scene has one optional program. Top-level JavaScript runs once. Variables captured by handlers last for the session. The frozen array `luma.layers` lists overlays in back-to-front order, followed by 3D objects. Each entry has a display `name`, a `kind` of `2d` or `3d`, and an `id` such as `2d/title`. Use IDs to target scenes where several layers share a name.

| Call | Behavior |
| --- | --- |
| `luma.on(event, handler)` | Subscribe a synchronous handler. Handlers for the same event run in registration order. |
| `luma.every(seconds, handler)` | Run on the first tick after each interval of 0.05 to 3600 seconds. A delayed tick fires the timer once. The callback receives the tick fields. |
| `luma.set(layer, properties)` | Override the listed properties until cleared. Later writes to the same property win. Invalid output stops the script and clears the overrides. |
| `luma.clear(layer, property)` | Release one property to the renderer. Its authored animation resumes at the current playhead. |
| `console.log(message)` | Write one value to the editor console. Errors include a source line when the engine supplies one. |

| Event | Fields |
| --- | --- |
| `start` | Empty object, after top-level setup |
| `tick` | `time` in active session seconds, `delta` in seconds since the previous dispatch, and `loopTime` from the renderer in scene seconds |
| `pointermove` | `x` and `y` in the range 0–1, measured from the top left of the scene |
| `pointerdown`, `pointerup` | Same coordinates plus numeric `button` (0 for primary) and `target`, the ID of the nearest visible 3D mesh under the pointer, or `null` on a miss |
| `control` | `key` and the new `value` when someone applies wallpaper controls |
| `keydown`, `keyup` | `key` and boolean `repeat` from the focused preview or a supported X11 desktop |

| Target | Writable properties |
| --- | --- |
| 2D overlay | `x`, `y` in canvas percent (−200 to 300), `rotation` in degrees (−360 to 360), uniform `scale` (0.01 to 10) |
| 3D object | `x`, `y`, `z` in world units and `rotation_x/y/z` in degrees (−1000 to 1000), `scale_x/y/z` (0.001 to 100) |
| Both | `visible` as a boolean and `opacity` from 0 to 1. Mesh opacity multiplies the material alpha. Lights support visibility and transforms. |

The renderer applies overrides after keyframes and procedural transforms. Source edits participate in undo and redo. Runtime values never enter the scene document or history. Seeking changes the playhead. Restart the script to reset its variables. Thumbnails and PNG exports use the authored scene.

## Building a wallpaper game

Import [Petal Catch](../examples/petal-catch.luma), open it in **Editor → Script**, and choose **Run**. Move the basket with the pointer or arrow keys. Catch petals to score. Three misses end the round, and R restarts it. **Set as wallpaper** runs the approved game on your desktop. The [game source](../examples/scripts/petal-catch.js) demonstrates spawning, movement, collision checks, score text, and cleanup.

| Command | Behavior |
| --- | --- |
| `luma.add(type, properties = {})` | Create a rectangle (`rect`), `ellipse`, or `text` overlay at the front. Returns a handle immediately. |
| `luma.sprite(imageLayer, properties = {})` | Create a sized sprite using an existing 2D image layer’s project asset. Its position and appearance are independent of the source layer. |
| `luma.get(layer, property)` | Read the last scripted value, falling back to the authored value at session start or the creation default. Keyframe interpolation stays in the renderer. |
| `luma.move(layer, dx, dy, dz = 0)` | Add to the current scripted position. Use canvas percentages for 2D and world units for 3D. For absolute positioning use `set(layer, {x, y})`. |
| `luma.order(layer, index)` | Move a 2D layer to a zero-based draw index. Index 0 is the back, above the 3D world. |
| `luma.remove(layer)` | Remove an authored or generated layer from the running session and invalidate its handle. Stopping the script restores authored layers. |
| `luma.overlaps(a, b)` | Check two runtime shapes or sprites for contact using centered, axis-aligned rectangular bounds, including scale. Rotation, ellipse contours, visibility, and transparent pixels do not affect collision. |

Runtime shapes and sprites default to the center of the canvas at 5% width and height. Set `width` and `height` between 0.01 and 100 percent. Sprites stretch to this rectangle. Text uses `font_size` in scene pixels (8–160) and up to 160 characters per scripted value. Six-digit hex `color` and `color2` update layer types that use those colors. The descriptors in `luma.layers` include `type`, so a sprite source can be found with `luma.layers.find(layer => layer.type === 'image')`.

```js
const token = luma.add('ellipse', {x: 25, y: 40, width: 3, height: 5, color: '#ffd7a3'});
luma.on('pointermove', ({x, y}) => luma.set(token, {x: x * 100, y: y * 100}));
```

Each session can have 48 generated overlays alive at once. Removing one frees its slot. Creation, removal, ordering, and each individual property write share the 128-command batch budget. A rejected batch ends the session and restores the authored view. Runtime 3D parts use a separate budget.

## Interactive 3D scenes

Import [Switchyard 04](../examples/switchyard-04.luma) and run its script. Click the side loading hood to switch the route, or click the feed hood to stage a spare crate. In **Editor → Script → Live inspector**, select a crate to see its authored coordinates and the values the simulation writes. Clicking a 3D object selects it in the inspector. The recent input list helps diagnose which object or key received an event.

| API | Behavior |
| --- | --- |
| `luma.prefab([part, ...]).spawn(dx, dy, dz)` | Create copies of 1–8 authored primitive meshes, offset from their authored positions in world units. The returned group exposes `parts`, relative `move(dx, dy, dz)` and `remove()`. Parts share template geometry and have independent transforms and opacity. |
| `luma.trigger(layer, zone, handler)` | Sample the layer center after each simulation tick. The handler receives `{type, layer}` once on entry and once on exit. The return value unsubscribes. Removing the layer also removes its triggers. |
| `luma.controls` | Read a snapshot of the current values of the scene’s declared controls. Listen for `control` to update a running simulation. |

A rectangular zone uses inclusive bounds such as `{x:[-3,-2], y:[1,2], z:[-0.5,0.5]}`. A round zone uses `{center:[0,1,0], radius:2}`. Omit the third dimension for a 2D layer. Coordinates follow `luma.get`, including script overrides. A layer starting inside emits an entry on its first tick. A fast object can cross a small zone between samples. These tests use the object's center. For contact between two sized 2D game shapes use `luma.overlaps`.

```js
const crate = luma.layers.find(layer => layer.id === '3d/crate-0');
const band = luma.layers.find(layer => layer.id === '3d/band-0');
const kit = luma.prefab([crate, band]);
let spare;
luma.on('pointerdown', ({button, target}) => {
  if (button !== 0 || target !== '3d/feed-hood') return;
  if (spare) { spare.remove(); spare = null; }
  else spare = kit.spawn(2, -0.99, 2.1);
});
```

A session supports 24 live instance parts, up to 16 new parts per batch and 32 active triggers. Prefabs support the built-in geometric primitives. GLB hierarchies, lights, rigid-body physics and keyframe playback on runtime copies are outside this version. Use `3d/<id>` for authored objects and the returned `part.id` for a copy. 2D overlays can handle the normalized coordinates directly.

## Creator-defined wallpaper controls

In **Editor → Script → Edit wallpaper controls**, enter definitions, apply them and save the scene. The definitions and defaults travel in the project. Anyone using the scene can open **My wallpapers → Wallpaper controls**, select the wallpaper and apply personal values. These choices stay in the local library. A running script receives changes on its next active tick and keeps its variables.

```json
{
  "pace": {"type":"slider","label":"Belt speed","min":0.4,"max":2,"default":1},
  "route": {"type":"choice","label":"Output bay","options":["Main bay","Side bay"],"default":"Main bay"},
  "ink": {"type":"color","label":"Counter color","default":"#d7e8d9"}
}
```

```js
let speed = luma.controls.pace;
luma.on('control', ({key, value}) => {
  if (key === 'pace') speed = value;
});
```

Declare up to 16 controls in `scene.script.controls`. IDs start with a lowercase letter and may contain lowercase letters, digits and underscores, up to 32 characters. Each control needs a label and valid default. Colors use six-digit hex. Choices support up to 24 options.

## Desktop behavior

A spanned wallpaper has one session and one coordinate space covering the virtual desktop. Repeated wallpapers have independent sessions. Cursor movement is sampled inside each window and coalesced to the latest position. Mouse-driven scripts explicitly request that interaction, independently of the camera parallax preference.

On Zorin GNOME/X11, click an empty part of the desktop to focus it, then press a key. Each approved, playing wallpaper receives the desktop-icon window’s key events, including both monitors in repeat mode. The shell still receives the keys. Typing in other applications and Ctrl, Alt, or Super shortcuts are excluded. This path requires an X11 shell with desktop-icon windows. On macOS, use the focused preview for keyboard interaction. The editor canvas and fullscreen preview support mouse buttons. On X11, enable **Preferences → Playback → Send desktop clicks to approved wallpaper scripts** to forward primary clicks over the shell’s desktop windows. The shell still handles icon clicks and its right-click menu. Luma samples the primary button every 20 ms while enabled, so very short taps can be missed. Native macOS desktop clicks are currently unsupported. Playback pauses, including fullscreen, screen lock and battery pauses, suspend desktop ticks, timers, and input. Elapsed script time excludes the pause. Replacing the scene or its revision starts a fresh desktop session.

## Project format and tools

The optional field in the bundle’s `scene.json` is `"script": {"api_version": 1, "source": "…"}`. Script-free bundles keep the existing format. Earlier releases with strict scene validation can open script-free exports. Clear both the source and any control definitions and save before exporting for those releases.

The [machine-readable API contract](../wallpaper_maker/web/script-api.json) is also served by MCP at `luma://scripting/v1`. The worker uses its event names and property bounds. An agent can read `luma://schema`, fetch a scene, set its script, and call `update_scene` with the current revision. Visual programming tools can generate the same event registrations and property writes. Approval is available only through the local editor.

## Isolation and limits

Luma loads a bundled QuickJS WebAssembly engine in a dedicated worker for each running script. Guest code receives layer descriptors and event data. It has no host callbacks, module loader, DOM, Qt channel, filesystem, network or process APIs. The worker validates the guest’s output against the target list and property contract before forwarding a batch to the renderer. Local approval matches both the scene ID and the SHA-256 digest of the source. Imported and duplicated scenes receive new IDs. Approval never travels in a bundle.

| Per-session limit | Budget |
| --- | --- |
| Program source | 16,384 characters |
| QuickJS heap and stack | 4 MiB heap and 128 KiB stack, plus the worker and WebAssembly engine overhead |
| Guest execution | 40 ms for setup, 8 ms per event batch, checked at VM interrupt points |
| Outer worker watchdog | 3 seconds for worker startup, 250 ms for an event batch |
| Dispatch | Up to 20 batches per second at normal playback speed, one outstanding at a time |
| Handlers and output | 32 subscriptions including timers, 128 property writes and 8 console messages per batch, 256 characters per message |
| Backpressure | 16 queued button/key events plus the latest movement. Excess input is dropped. Console retains 50 messages. |

A deadline, memory error, invalid command, or uncaught exception terminates that session. Scripts are synchronous. Promise jobs, external packages, persistent script storage, camera control and loading new mesh assets at runtime are outside API v1. The memory budget covers guest allocations. The renderer, worker and WebAssembly runtime consume additional memory per active window. Native macOS desktop behavior requires verification on macOS.

## Verification and dependency provenance

Run `.venv/bin/pytest -q`. The suite exercises the packaged worker in Qt WebEngine, including approval, host API isolation, errors, pause/resume and resource exhaustion. For the WebGL transform/material checks, run `LUMA_TEST_WEBGL=1 .venv/bin/python tests/scripting_qt_check.py "$(mktemp -d)"` in a graphical session with working WebGL2.

The offline engine bundle uses quickjs-emscripten-core, @jitl/quickjs-ffi-types and @jitl/quickjs-singlefile-browser-release-sync at 0.32.0. Its [license notices](../wallpaper_maker/web/vendor/quickjs.LICENSE) accompany the bundle. [Upstream implementation](https://github.com/justjake/quickjs-emscripten)

To reproduce the vendor bundle, create a temporary npm project and install the three packages above at their exact versions and esbuild at 0.25.12. Bundle this entry with `esbuild vendor-entry.js --bundle --platform=browser --target=chrome110 --minify --outfile=quickjs.js` and copy the singlefile package's LICENSE alongside it.

```js
import {newQuickJSWASMModuleFromVariant} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-browser-release-sync';
self.createLumaVM = () => newQuickJSWASMModuleFromVariant(variant);
```
