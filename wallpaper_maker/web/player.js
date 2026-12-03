import './three-renderer.js';
import './renderer.js';
import {ScriptRuntime,previewInput} from './script-runtime.js';
import {paletteFromFrame} from './theme.js';
const canvas=document.querySelector('canvas');
window.player=new SceneRenderer(canvas);
player.onError=message=>{console.error(message);document.querySelector('#error').textContent=message;};
function resize(){canvas.width=Math.round(innerWidth*devicePixelRatio);canvas.height=Math.round(innerHeight*devicePixelRatio);player.draw();}
window.addEventListener('resize',resize);resize();
const scripting = new ScriptRuntime(player,(line,error) => {
  if (error) player.onError(line);
});
canvas.tabIndex = 0;
previewInput(canvas,scripting);
let scriptKey = '', started = false;
window.configure = (scene,assets,fps,paused,approved = false,values = {}) => {
  const next = approved && scene.script ? JSON.stringify([scene.id,scene.revision,scene.script]) : '';
  if (next !== scriptKey || !next || player.scene?.revision !== scene.revision)
    document.querySelector('#error').textContent = '';
  if (next !== scriptKey) {
    scriptKey = next;
    scripting.stop();
    started = false;
  }
  player.assetBase = assets;
  player.fps = fps;
  player.setScene(scene);
  player.setPlaying(!paused);
  scripting.setControls(values);
  if (next && !paused && !started) {
    started = true;
    scripting.start(scene,values);
  }
};

window.sampleAppPalette = (sceneId, revision) => {
  if (player.scene?.id !== sceneId || player.scene.revision !== revision || !canvas.width || !canvas.height) return null;
  const loadingMedia = player.scene.layers.some(layer => {
    const media = layer.visible && player.media.get(layer.asset);
    if (!media) return false;
    if (media.tagName !== 'VIDEO') return !media.complete;
    // Some decoders report readiness before they can draw the first video frame.
    return !media.error && (media.readyState < 2 || (player.playing && media.currentTime === 0));
  });
  if (loadingMedia || player.world3d?.pending.size) return null;
  player.draw();
  return JSON.stringify(paletteFromFrame(canvas));
};
