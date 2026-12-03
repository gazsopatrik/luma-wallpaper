import './three-renderer.js';
import './renderer.js';
import {wallpaperControls} from './wallpaper-controls.js';
import {scriptPanel} from './script-panel.js';
import {WorldEditor} from './editor-3d.js';
import {applyAppPalette} from './theme.js';
import {openPreferences} from './preferences.js';
import {SceneViewport, animatedProperties, setLayerValue} from './scene-viewport.js';
import {editKeyframes, renderTimeline} from './layer-timeline.js';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const icons = {gradient:'◒',aurora:'≋',particles:'✦',landscape:'△',text:'T',clock:'◷',image:'▧',video:'▷'};
let bridge, state, scene, selected, dirty=false, undo=[], redo=[], thumbs=[], lastSignature='', polling=false, saving=false, manipulating=false;
const renderer = new SceneRenderer($('#preview'));
renderer.setPlaying(false);
renderer.onError = message => toast(message);
const worldEditor=new WorldEditor({scene:()=>scene,renderer,call:(...args)=>call(...args),toast,modal,
  checkpoint: (label = 'Edit 3D world') => checkpoint(label), changed, markDirty,
  setBusy:value=>{manipulating=value;}, matchesLayer: name => matchesLayer(name), renderPanels: refreshPanels});
const viewport = new SceneViewport({
  scene: () => scene, renderer, layer: selectedLayer, inWorld, time: playhead, select: selectLayer,
  parallax: () => state?.settings.mouse_parallax !== false,
  setBusy: value => { manipulating = value; }, toast,
  copy: text => call('clipboard', {text}).then(() => toast(`${text} copied`)).catch(e => toast(e.message)),
  commit: (layer, after, label) => { checkpoint(label); Object.assign(layer, after); changed(); refreshPanels(); },
});
let thumbnailQueue=Promise.resolve();
const pageButtons = [...document.querySelectorAll('[data-page]')];
let currentPage = 'library';
let libraryNeedsRender = true;
let previewPlaying = true;
const call = (action,payload={}) => new Promise((resolve,reject)=>bridge.request(action,JSON.stringify(payload),raw=>{
  const result=JSON.parse(raw); result.ok ? resolve(result.data) : reject(new Error(result.error));
}));
const scripts = scriptPanel({renderer, getControls:item => state.settings.wallpaper_controls?.[item.id] || {}, getScene:() => scene, call, checkpoint, markDirty, setPreviewPlaying,modal});
$('#wallpaper-controls').onclick = () => wallpaperControls(state,modal,async (id,values)=>{
  state.settings = await call('wallpaper_controls',{scene_id:id,values});
  if (scene?.id === id) renderer.scripting.setControls(values);
});
function toast(message) {$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.remove('show'),5000);}
function modal(title,html) {$('#modal-title').textContent=title;$('#modal-body').innerHTML=html;if(!$('#modal').open)$('#modal').showModal();}
$('#modal-close').onclick=()=>$('#modal').close();
function markDirty(){dirty=true;$('#save-state').textContent='Unsaved changes';refreshHistory();}
function changed(){markDirty();renderer.setScene(scene);worldEditor.refresh();viewport.refresh();}
let historyTrimmed = false;
function checkpoint(label = 'Edit scene') {
  scripts.stop();
  undo.push({scene: clone(scene), selected, label});
  if (undo.length > 60) { undo.shift(); historyTrimmed = true; }
  redo = [];
}

function refreshHistory() {
  $('#undo').disabled = !undo.length;
  $('#redo').disabled = !redo.length;
  if ($('#history-dock').hidden) return;
  const list = $('#history-list');
  const actions = [historyTrimmed ? 'Earlier edits' : 'Opened scene', ...undo.map(entry => entry.label), ...redo.map(entry => entry.label).reverse()];
  list.replaceChildren(...actions.map((label, index) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (index === undo.length) button.setAttribute('aria-current', 'step');
    if (index > undo.length) button.classList.add('future');
    button.onclick = () => { jumpHistory(index); list.querySelector('[aria-current]')?.focus({preventScroll: true}); };
    row.append(button);
    return row;
  }));
}

function jumpHistory(index) {
  if (index === undo.length || saving || manipulating) return;
  scripts.stop();
  const revision = scene.revision;
  const from = index < undo.length ? undo : redo;
  const to = from === undo ? redo : undo;
  while (undo.length !== index) {
    const entry = from.pop();
    to.push({scene, selected, label: entry.label});
    scene = entry.scene;
    selected = entry.selected;
  }
  scene.revision = revision;
  const saved = state.scenes.find(item => item.id === scene.id);
  dirty = !saved || JSON.stringify(scene) !== JSON.stringify(saved);
  $('#save-state').textContent = dirty ? 'Unsaved changes' : 'All changes saved';
  renderScene();
}
function renderScene(){
  scripts.refresh();
  $('#scene-name').value=scene.name;
  $('#dimensions').textContent=`${scene.width} × ${scene.height}`;$('#scrub').max=scene.duration;
  $('#timeline-ticks').replaceChildren(...[0, .25, .5, .75, 1].map(frac => {
    const tick = document.createElement('span');
    tick.textContent = Number((scene.duration * frac).toFixed(2)) + ' s';
    return tick;
  }));
  $('#duration-label').textContent=formatTime(scene.duration);$('#preview').width=Math.min(scene.width,1600);$('#preview').height=Math.round($('#preview').width*scene.height/scene.width);
  renderer.setScene(scene);worldEditor.refresh();viewport.layout();refreshPanels();refreshHistory();
}
function showPage(page, {focus = true} = {}) {
  if (page === currentPage) return;
  viewport.finish(true);
  viewport.holdHand(false);
  scripts.stop();
  currentPage = page;
  for (const button of pageButtons) {
    const isCurrent = button.dataset.page === page;
    button.classList.toggle('active', isCurrent);
    if (isCurrent) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    document.getElementById(button.getAttribute('aria-controls')).hidden = !isCurrent;
  }
  if (page === 'editor') {
    renderScenePicker();
    renderScene();
  }
  renderer.setPlaying(page === 'editor' && previewPlaying);
  if (page === 'library' && libraryNeedsRender) renderCards();
  window.scrollTo(0, 0);
  if (focus) $(`#page-${page} h1`).focus({preventScroll: true});
}

function renderScenePicker() {
  const picker = $('#editor-scene');
  picker.replaceChildren(...state.scenes.map(item => new Option(item.name, item.id)));
  picker.value = scene?.id ?? '';
}

async function selectScene(id, {reload = false} = {}) {
  if (id === scene?.id && !reload) return true;
  if (dirty && !await call('confirm', {message: 'Discard unsaved changes to this scene?'})) return false;
  const item = state.scenes.find(item => item.id === id);
  if (!item) return false;
  scripts.stop();
  scene = clone(item);
  selected = scene.layers.at(-1)?.id;
  dirty = false;
  undo = [];
  redo = [];
  historyTrimmed = false;
  $('#layer-search').value = '';
  viewport.resetView();
  renderer.seek(0);
  $('#scrub').value = 0;
  $('#time').textContent = '00:00.00';
  $('#sampled-color').hidden = true;
  $('#save-state').textContent = 'All changes saved';
  if (currentPage === 'editor') {
    renderScenePicker();
    renderScene();
  }
  return true;
}

async function openScene(id) {
  if (await selectScene(id)) showPage('editor');
}
function renderCards(){
  if (currentPage !== 'library') {
    libraryNeedsRender = true;
    return;
  }
  libraryNeedsRender = false;
  $('#wallpaper-controls').hidden = !state.scenes.some(s => Object.keys(s.script?.controls || {}).length);
  thumbs.forEach(r=>r.dispose());thumbs=[];const query=$('#search').value.toLowerCase();
  const scenes=state.scenes.filter(s=>s.name.toLowerCase().includes(query));$('#cards').replaceChildren();
  $('#collection-count').textContent=state.scenes.length;
  for(const item of scenes){
    const button = document.createElement('button');
    button.dataset.sceneId = item.id;
    button.type = 'button';
    button.className = 'card';
    const scale = Math.min(480 / item.width, 270 / item.height);
    button.innerHTML = `<canvas width="${Math.max(1, Math.round(item.width * scale))}" height="${Math.max(1, Math.round(item.height * scale))}" aria-hidden="true"></canvas>
      <span class="card-badge">${item.world ? '3D' : item.layers.some(layer => layer.type === 'video') ? 'Video' : '2D'}</span>
      <span class="card-desktop-badge" hidden>On desktop</span>
      <div class="card-info"><div><strong>${esc(item.name)}</strong><small>${item.world ? item.world.objects.length + ' objects' : item.layers.length + ' layers'} · ${item.width} × ${item.height}</small></div><span class="card-check">Edit</span></div>`;
    button.onclick = () => openScene(item.id).catch(e => toast(e.message));
    $('#cards').append(button);
    const r=new SceneRenderer(button.querySelector('canvas'),state.assets);r.setPlaying(false);thumbs.push(r);
    if(item.world){
      thumbnailQueue=thumbnailQueue.then(async()=>{if(r.disposed)return;try{r.setScene(item);await r.ready();if(!r.disposed){await r.seekAndWait(5);r.dispose();}}catch(error){button.querySelector('.card-badge').textContent='3D · LOAD ERROR';r.dispose();}});
    }else{r.setScene(item);r.seek(5);}
    // Images load asynchronously; refresh still thumbnails once loaded.
    for(const media of r.media.values()) media.addEventListener(media.tagName==='VIDEO'?'loadeddata':'load',()=>r.draw(),{once:true});
  }
  if(!scenes.length)$('#cards').innerHTML='<div class="empty">No matching scenes. Create a new one to get started.</div>';
  syncDesktopSummary();
}

function syncDesktopSummary() {
  const assignments = state.settings.assignments;
  const active = state.wallpaper_theme?.scene_id;
  const attached = state.monitors.map(monitor => assignments[monitor.name]).filter(Boolean);
  const activeIds = new Set(active ? (assignments.__span__ ? [assignments.__span__] : attached) : []);
  for (const card of $('#cards').children) {
    if (!card.dataset.sceneId) continue;
    const applied = activeIds.has(card.dataset.sceneId);
    card.classList.toggle('active', applied);
    card.querySelector('.card-desktop-badge').hidden = !applied;
  }
  const button = $('#edit-live-wallpaper');
  const name = state.scenes.find(item => item.id === active)?.name;
  $('#desktop-wallpaper').textContent = activeIds.size > 1 ? `${activeIds.size} wallpapers on ${attached.length} displays` : name ?? 'No wallpaper applied';
  button.hidden = !name;
  button.textContent = activeIds.size > 1 ? 'Edit primary wallpaper' : 'Edit wallpaper';
}
function selectedLayer() { return scene?.layers.find(layer => layer.id === selected); }
function inWorld() { return Boolean(scene?.world && worldEditor.active); }
function matchesLayer(name) { return name.toLowerCase().includes($('#layer-search').value.trim().toLowerCase()); }
function playhead() {
  return scene ? Math.min(scene.duration, Number(renderer.loopTime.toFixed(4))) : 0;
}
function selectLayer(id) {
  selected = id;
  refreshPanels();
}
function refreshPanels() {
  renderLayers();
  renderProperties();
  renderTimeline(inWorld() ? null : selectedLayer(), scene.duration, seekPreview);
  viewport.refresh();
}
let draggedLayer = null;
function renderLayers() {
  const layer = selectedLayer();
  const editable = layer && !layer.locked && !inWorld();
  const index = scene.layers.indexOf(layer);
  $('.layer-dock-actions').hidden = inWorld();
  $('#panel-layer-up').disabled = !editable || index >= scene.layers.length - 1;
  $('#panel-layer-down').disabled = !editable || index <= 0;
  $('#panel-layer-copy').disabled = !editable || scene.layers.length >= 64;
  $('#panel-layer-delete').disabled = !editable;
  if (inWorld()) { worldEditor.renderList(); return; }
  const list = $('#layers');
  const scroll = list.scrollTop;
  list.replaceChildren();
  for (const layer of [...scene.layers].reverse().filter(layer => matchesLayer(layer.name))) {
    const row = document.createElement('div');
    row.className = `layer ${layer.id === selected ? 'selected' : ''} ${layer.visible ? '' : 'hidden'}`;
    row.dataset.layerId = layer.id;
    row.innerHTML = `
      <span class="layer-grip" draggable="${!layer.locked}" aria-hidden="true">⠿</span>
      <span class="layer-icon" aria-hidden="true">${icons[layer.type]}</span>
      <button type="button" class="layer-name" aria-pressed="${layer.id === selected}">${esc(layer.name)}</button>
      <button type="button" class="lock" aria-label="${layer.locked ? 'Unlock' : 'Lock'} layer" title="${layer.locked ? 'Unlock' : 'Lock'} layer">${layer.locked ? '▣' : '▫'}</button>
      <button type="button" class="eye" aria-label="Layer visibility" aria-pressed="${layer.visible}" title="${layer.visible ? 'Hide' : 'Show'} layer">${layer.visible ? '◉' : '○'}</button>`;
    row.title = layer.name;
    row.querySelector('.layer-name').onclick = () => {
      selectLayer(layer.id);
      list.querySelector('.layer.selected .layer-name')?.focus({preventScroll: true});
    };
    row.querySelector('.eye').onclick = () => {
      checkpoint(layer.visible ? 'Hide layer' : 'Show layer');
      layer.visible = !layer.visible;
      changed();
      refreshPanels();
      list.querySelector(`[data-layer-id="${layer.id}"] .eye`)?.focus({preventScroll: true});
    };
    row.querySelector('.lock').onclick = () => {
      checkpoint(layer.locked ? 'Unlock layer' : 'Lock layer');
      layer.locked = !layer.locked;
      changed();
      refreshPanels();
      list.querySelector(`[data-layer-id="${layer.id}"] .lock`)?.focus({preventScroll: true});
    };
    const grip = row.querySelector('.layer-grip');
    grip.ondragstart = event => {
      if (layer.locked) { event.preventDefault(); return; }
      draggedLayer = layer.id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', layer.id);
    };
    grip.ondragend = () => {
      draggedLayer = null;
      list.querySelectorAll('.drop-before, .drop-after').forEach(item => item.classList.remove('drop-before', 'drop-after'));
    };
    const before = event => event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2;
    row.ondragover = event => {
      if (!draggedLayer || draggedLayer === layer.id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      row.classList.toggle('drop-before', before(event));
      row.classList.toggle('drop-after', !before(event));
    };
    row.ondragleave = event => {
      if (!row.contains(event.relatedTarget)) row.classList.remove('drop-before', 'drop-after');
    };
    row.ondrop = event => {
      if (!draggedLayer) return;
      event.preventDefault();
      const source = scene.layers.find(item => item.id === draggedLayer);
      draggedLayer = null;
      if (!source || source.locked || source === layer) return;
      const ordered = scene.layers.filter(item => item !== source);
      ordered.splice(ordered.indexOf(layer) + (before(event) ? 1 : 0), 0, source);
      if (ordered.every((item, i) => item === scene.layers[i])) return;
      checkpoint('Reorder layers');
      scene.layers = ordered;
      selected = source.id;
      changed();
      refreshPanels();
    };
    list.append(row);
  }
  if (!list.childElementCount) list.innerHTML = '<p class="empty">No matching layers.</p>';
  list.scrollTop = scroll;
}
function renderProperties(){
  if(scene.world&&worldEditor.active){worldEditor.renderProperties();return;}
  const l=scene.layers.find(l=>l.id===selected);$('#layer-kind').textContent=l?.type.toUpperCase()||'';
  if(!l){$('#properties').innerHTML='<p class="muted">Add a layer to start creating.</p>';return;}
  const number = (key, label, min, max, step = 'any') => {
    const animated = Boolean(l.keyframes[key]?.length);
    const value = Number((animated ? renderer.value(l, key, playhead()) : l[key]).toFixed(4));
    return `<label class="prop"><span>${label}${animated ? ' ◆' : ''}</span><input data-prop="${key}" type="number" min="${min}" max="${max}" step="${step}" value="${value}" required></label>`;
  };
  const group = (label, body) => `<section class="property-group"><h3>${label}</h3>${body}</section>`;
  const name = `<label class="prop"><span>Name</span><input data-prop="name" value="${esc(l.name)}" maxlength="100" required></label>`;
  const transform = number('x', 'Position X (%)', -200, 300) + number('y', 'Position Y (%)', -200, 300)
    + number('scale', 'Scale', .01, 10) + number('rotation', 'Rotation (°)', -360, 360)
    + `<div class="property-actions">
        <button id="center-layer" type="button" title="Align the layer’s center to the canvas center">Center</button>
        <button id="reset-transform" type="button">Reset transform</button>
      </div>`;
  const blends = {'source-over': 'Normal', screen: 'Screen', multiply: 'Multiply', lighter: 'Add', overlay: 'Overlay'};
  const blend = `<label class="prop"><span>Blend</span><select data-prop="blend">${Object.entries(blends).map(([value,label]) => `<option value="${value}" ${value === l.blend ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
  const usesColors = !['image', 'video'].includes(l.type);
  const colors = usesColors ? `<label class="prop"><span>Colors</span><span class="color-pair"><input aria-label="Primary color" data-prop="color" type="color" value="${l.color}"><input aria-label="Secondary color" data-prop="color2" type="color" value="${l.color2}"></span></label>` : '';
  let content = '';
  if (l.type === 'particles') content += number('count', 'Particles', 1, 1000, 1) + number('size', 'Size', .1, 200);
  if (l.type === 'landscape') content += number('size', 'Ridge height', .1, 200);
  if (['text', 'clock'].includes(l.type)) content += number('font_size', 'Font size', 8, 500, 1);
  if (l.type === 'text') content += `<label class="prop prop-stack"><span>Text</span><textarea data-prop="text" maxlength="1000">${esc(l.text)}</textarea></label>`;
  if (['image', 'video'].includes(l.type)) {
    content += `<label class="prop"><span>Fit</span><select data-prop="fit">${['cover', 'contain', 'stretch'].map(value => `<option ${value === l.fit ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <button id="choose-asset" type="button">${l.asset ? 'Replace media…' : 'Choose media…'}</button>`;
  }
  const html = name + group('Transform', transform)
    + group('Appearance', number('opacity', 'Opacity', 0, 1) + blend + number('blur', 'Blur', 0, 50) + colors)
    + (content ? group('Content', content) : '')
    + group('Motion', number('speed', 'Speed', 0, 10) + number('parallax', 'Parallax', 0, 100));
  $('#properties').innerHTML = html;
  for (const input of $('#properties').querySelectorAll('input, select, textarea, button')) input.disabled = l.locked;
  for (const input of $('#properties').querySelectorAll('[data-prop]')) {
    const key = input.dataset.prop;
    input.onfocus = () => {
      if (input.type === 'number' && l.keyframes[key]?.length) {
        setPreviewPlaying(false);
        input.value = Number(renderer.value(l, key, playhead()).toFixed(4));
      }
    };
    input.onchange = () => {
      if (!input.checkValidity() || (key === 'name' && !input.value.trim())) { input.reportValidity(); return; }
      const value = input.type === 'number' ? Number(input.value) : input.value;
      const label = input.closest('label')?.querySelector('span')?.textContent?.replace(' ◆', '') || 'properties';
      if (l.keyframes[key]?.length >= 200 && !l.keyframes[key].some(key => Math.abs(key.time - playhead()) < .005)) {
        toast('This track already has 200 keys. Remove one or edit at an existing key.');
        return;
      }
      checkpoint(`Change ${label.toLowerCase()}`);
      setLayerValue(l, key, value, playhead());
      changed();
      renderLayers();
      renderTimeline(l, scene.duration, seekPreview);
    };
  }
  $('#center-layer').onclick = () => updateTransform(l, {x: 50, y: 50}, 'Center layer');
  $('#reset-transform').onclick = () => updateTransform(l, {x: 50, y: 50, scale: 1, rotation: 0}, 'Reset transform');
  if ($('#choose-asset')) $('#choose-asset').onclick = async () => {
    try {
      const asset = await call('import_asset');
      if (!asset) return;
      if (asset.type !== l.type) { toast(`Choose a ${l.type} file for this layer.`); return; }
      checkpoint('Attach media');
      l.asset = asset.asset;
      changed();
      refreshPanels();
    } catch (e) { toast(e.message); }
  };
}

function updateTransform(layer, values, label) {
  setPreviewPlaying(false);
  const time = playhead();
  const updated = clone(layer);
  for (const [key, value] of Object.entries(values)) {
    if (!setLayerValue(updated, key, value, time)) {
      toast('This track already has 200 keys. Remove one or edit at an existing key.');
      return;
    }
  }
  if (JSON.stringify(updated) === JSON.stringify(layer)) return;
  checkpoint(label);
  Object.assign(layer, updated);
  changed();
  refreshPanels();
}
function moveLayer(delta) {
  const layer = selectedLayer();
  if (!layer || layer.locked || inWorld()) return;
  const index = scene.layers.indexOf(layer);
  const target = index + delta;
  if (target < 0 || target >= scene.layers.length) return;
  checkpoint('Reorder layers');
  [scene.layers[index], scene.layers[target]] = [scene.layers[target], scene.layers[index]];
  changed();
  refreshPanels();
}

function duplicateLayer() {
  const layer = selectedLayer();
  if (!layer || layer.locked || inWorld() || scene.layers.length >= 64) return;
  checkpoint('Duplicate layer');
  const copy = clone(layer);
  copy.id = crypto.randomUUID().replaceAll('-', '');
  copy.name = layer.name.slice(0, 95) + ' copy';
  scene.layers.splice(scene.layers.indexOf(layer) + 1, 0, copy);
  selected = copy.id;
  $('#layer-search').value = '';
  changed();
  refreshPanels();
}

function deleteLayer() {
  const layer = selectedLayer();
  if (!layer || layer.locked || inWorld()) return;
  checkpoint('Delete layer');
  const index = scene.layers.indexOf(layer);
  scene.layers.splice(index, 1);
  selected = scene.layers[Math.min(index, scene.layers.length - 1)]?.id;
  changed();
  refreshPanels();
}

$('#layer-search').oninput = () => renderLayers();
$('#panel-layer-up').onclick = () => moveLayer(1);
$('#panel-layer-down').onclick = () => moveLayer(-1);
$('#panel-layer-copy').onclick = duplicateLayer;
$('#panel-layer-delete').onclick = deleteLayer;
$('#tool-add').onclick = () => $('#add-layer').click();
for (const button of document.querySelectorAll('[data-dock]')) {
  button.onclick = () => {
    for (const tab of document.querySelectorAll('[data-dock]')) {
      const active = tab === button;
      tab.setAttribute('aria-pressed', String(active));
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
    }
    if (button.dataset.dock !== 'scripts') scripts.stop();
    refreshHistory();
  };
}
$('#timeline-keyframes').onclick = () => {
  const layer = selectedLayer();
  if (!layer || layer.locked || inWorld()) return;
  setPreviewPlaying(false);
  editKeyframes({layer, duration: scene.duration, playhead: playhead(),
    valueAt: (key, time, tracks) => renderer.value({...layer, keyframes: tracks}, key, time), modal,
    close: () => $('#modal').close(),
    save: async frames => {
      const candidate = clone(scene);
      candidate.layers.find(item => item.id === layer.id).keyframes = frames;
      await call('validate', {scene: candidate});
      checkpoint('Edit keyframes');
      layer.keyframes = frames;
      changed();
      refreshPanels();
    }});
};
async function save(){
  if(saving)return false;saving=true;
  try{scene=await call('save',{scene});state.scenes=state.scenes.map(s=>s.id===scene.id?clone(scene):s);dirty=false;$('#save-state').textContent='All changes saved';renderScenePicker();renderCards();toast('Scene saved');return true;}
  catch(e){toast(e.message);return false;}finally{saving=false;}
}
function formatTime(t){return `${String(Math.floor(t/60)).padStart(2,'0')}:${String(Math.floor(t%60)).padStart(2,'0')}`;}
function formatPlayhead(time) { return formatTime(time) + '.' + String(Math.floor((time % 1) * 100 + 1e-6)).padStart(2, '0'); }
function setPreviewPlaying(playing) {
  previewPlaying = playing;
  renderer.setPlaying(currentPage === 'editor' && playing);
  const button = $('#play');
  button.textContent = playing ? 'Ⅱ' : '▷';
  button.title = playing ? 'Pause preview' : 'Play preview';
  button.setAttribute('aria-label', button.title);
}
function seekPreview(time) {
  setPreviewPlaying(false);
  renderer.seek(time, true);
  $('#scrub').value = time;
  $('#time').textContent = formatPlayhead(time);
  renderProperties();
  viewport.refresh();
}
renderer.onTime = time => {
  $('#scrub').value = time;
  $('#time').textContent = formatPlayhead(time);
  viewport.refresh();
};
$('#play').onclick = () => setPreviewPlaying(!previewPlaying);
$('#timeline-start').onclick = () => seekPreview(0);
$('#scrub').oninput = event => seekPreview(Number(event.target.value));
$('#search').oninput=renderCards;
$('#scene-name').onchange=e=>{if(!e.target.value.trim()){e.target.value=scene.name;return;}checkpoint('Rename scene');scene.name=e.target.value;changed();};
$('#save-scene').onclick=save;
$('#undo').onclick = () => { if (undo.length) jumpHistory(undo.length - 1); };
$('#redo').onclick = () => { if (redo.length) jumpHistory(undo.length + 1); };
async function createScene(action, message) {
  if (!state) return;
  try {
    if (dirty && !await call('confirm', {message: 'Discard unsaved changes and create a new scene?'})) return;
    const created = await call(action);
    state.scenes.push(created);
    dirty = false;
    libraryNeedsRender = true;
    await openScene(created.id);
    toast(message);
  } catch (e) { toast(e.message); }
}
async function importScene() {
  if (!state) return;
  try {
    const imported = await call('import_scene');
    if (!imported) return;
    state.scenes.push(imported);
    renderCards();
    await openScene(imported.id);
    toast('Scene imported');
  } catch (e) { toast(e.message); }
}
$('#new-scene').onclick = () => createScene('create', 'New scene ready');
$('#new-3d-scene').onclick = () => createScene('create_3d', 'New 3D scene ready');
$('#import-scene').onclick = importScene;
$('#community-import').onclick = importScene;
$('#community-editor').onclick = () => { if (scene) showPage('editor'); };
$('#edit-live-wallpaper').onclick = () => openScene(state.wallpaper_theme?.scene_id).catch(e => toast(e.message));
$('#editor-scene').onchange = async event => {
  try { await selectScene(event.target.value); }
  catch (e) { toast(e.message); }
  finally { event.target.value = scene.id; }
};
$('#add-layer').onclick=()=>{
  if(inWorld()){worldEditor.add();return;}
  if(scene.layers.length >= 64){toast('This scene already has 64 layers.');return;}
  modal('Add a layer',`<p>Build your scene from procedural motion, typography, and local media.</p><div class="button-grid">${Object.keys(icons).map(type=>`<button data-type="${type}">${icons[type]} &nbsp; ${type[0].toUpperCase()+type.slice(1)}</button>`).join('')}</div>`);
  $('#modal-body').querySelectorAll('[data-type]').forEach(button=>button.onclick=async()=>{try{const l=await call('new_layer',{type:button.dataset.type});checkpoint('Add layer');scene.layers.push(l);selected=l.id;$('#layer-search').value='';changed();refreshPanels();$('#modal').close();}catch(e){toast(e.message);}});
};
$('#apply').onclick=async()=>{try{if(dirty&&!await save())return;await call('apply',{scene_id:scene.id,monitor:$('#monitor').value});poll();toast('Wallpaper applied to '+($('#monitor').selectedOptions[0].textContent));}catch(e){toast(e.message);}};
$('#fullscreen-preview').onclick=()=>call('preview',{scene}).catch(e=>toast(e.message));
$('#scene-menu').onclick=()=>{
  modal('Scene options',`<div class="button-grid"><button id="duplicate-scene">Save an independent copy</button><button id="export-scene">Export .luma bundle</button><button id="snapshot-scene">Export PNG snapshot</button><button id="reload-scene">Reload saved version</button><button id="scene-dimensions">Canvas & duration</button><button id="delete-scene">Delete scene</button></div>`);
  $('#duplicate-scene').onclick=async()=>{try{const s=await call('duplicate',{scene});state.scenes.push(s);dirty=false;await selectScene(s.id);$('#modal').close();}catch(e){toast(e.message);}};
  $('#export-scene').onclick=async()=>{if(dirty&&!await save())return;try{const path=await call('export_scene',{scene_id:scene.id});if(path)toast('Exported '+path);$('#modal').close();}catch(e){toast(e.message);}};
  $('#snapshot-scene').onclick=async()=>{try{const canvas=document.createElement('canvas');canvas.width=scene.width;canvas.height=scene.height;const r=new SceneRenderer(canvas,state.assets);r.setPlaying(false);r.setScene(scene);await r.ready();await Promise.all([...r.media.values()].map(m=>new Promise(resolve=>{if(m.complete||m.readyState>=2)return resolve();m.addEventListener(m.tagName==='VIDEO'?'loadeddata':'load',resolve,{once:true});m.addEventListener('error',resolve,{once:true});setTimeout(resolve,5000);})));await r.seekAndWait(renderer.time, renderer.showLoopEnd);const data=canvas.toDataURL('image/png');r.dispose();const path=await call('snapshot',{data});if(path)toast('Snapshot saved');$('#modal').close();}catch(e){toast(e.message);}};
  $('#reload-scene').onclick=async()=>{try{const current=await call('get',{scene_id:scene.id});state.scenes=state.scenes.map(s=>s.id===current.id?current:s);if(await selectScene(current.id,{reload:true}))$('#modal').close();}catch(e){toast(e.message);}};
  $('#scene-dimensions').onclick=()=>{modal('Canvas & timing',`<label>Width <input id="canvas-width" type="number" value="${scene.width}" min="320" max="7680"></label><label>Height <input id="canvas-height" type="number" value="${scene.height}" min="240" max="4320"></label><label>Loop seconds <input id="canvas-duration" type="number" value="${scene.duration}" min="1" max="3600"></label><label>Background <input id="canvas-background" type="color" value="${scene.background}"></label><button class="primary" id="canvas-save">Apply</button>`);$('#canvas-save').onclick=async()=>{try{const candidate={...scene,width:Number($('#canvas-width').value),height:Number($('#canvas-height').value),duration:Number($('#canvas-duration').value),background:$('#canvas-background').value};await call('validate',{scene:candidate});checkpoint('Canvas and duration');scene=candidate;viewport.resetView();changed();renderScene();$('#modal').close();}catch(e){toast(e.message);}};};
  $('#delete-scene').onclick=async()=>{try{if(!await call('confirm',{message:`Delete “${scene.name}”? This also removes its monitor assignments.`}))return;await call('delete',{scene_id:scene.id});state.scenes=state.scenes.filter(s=>s.id!==scene.id);dirty=false;if(!state.scenes.length)state.scenes.push(await call('create'));await selectScene(state.scenes[0].id);$('#modal').close();}catch(e){toast(e.message);}};
};
let paletteDraft = null;
function syncPalette() {
  const settings = state.settings;
  const mode = paletteDraft?.mode ?? settings.palette_mode;
  const active = state.wallpaper_theme;
  let palette = null;
  let detail = 'The original Luma colors.';
  if (mode === 'wallpaper') {
    const id = active?.scene_id;
    const override = paletteDraft?.wallpapers.has(id) ? paletteDraft.wallpapers.get(id) : settings.wallpaper_palettes[id];
    palette = override || active?.palette;
    const name = state.scenes.find(item => item.id === id)?.name;
    if (override) detail = `Custom colors for ${name}.`;
    else if (palette) detail = `Colors sampled from ${name}.`;
    else detail = 'Stock colors are used when a wallpaper palette is unavailable.';
  } else if (mode === 'custom') {
    palette = paletteDraft?.custom ?? settings.custom_palette;
    detail = 'Your app-wide palette applies to every wallpaper.';
  }
  applyAppPalette(palette);
  const source = $('#palette-source');
  if (source && source.textContent !== detail) source.textContent = detail;
}
$('#nav-settings').onclick = () => state && openPreferences({
  state, sceneId: scene.id, modal, call, toast, escape: esc,
  onPreview: draft => { paletteDraft = draft; syncPalette(); },
  onSettings: settings => { state.settings = settings; syncPalette(); poll(); },
});
for (const button of pageButtons) button.onclick = () => {
  if (button.dataset.page !== 'editor' || scene) showPage(button.dataset.page);
};
const toolKeys = {v: 'move', t: 'transform', h: 'hand', z: 'zoom', i: 'sample'};
const directions = {arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1]};
let nudging = false;
document.addEventListener('keydown', event => {
  if (currentPage !== 'editor' || $('#modal').open) return;
  const key = event.key.toLowerCase();
  const target = event.target instanceof Element ? event.target : document.activeElement;
  const input = target?.closest('input, textarea, select, [contenteditable=true]');
  const command = event.ctrlKey || event.metaKey;
  if (key === 'escape' && viewport.finish(true)) { event.preventDefault(); return; }
  if (command && key === 's') {
    event.preventDefault();
    document.activeElement?.blur?.();
    if (!manipulating) save();
    return;
  }
  if (input || manipulating) return;
  if (command) {
    if (key === 'z' || key === 'y') {
      event.preventDefault();
      $(event.shiftKey || key === 'y' ? '#redo' : '#undo').click();
    } else if (key === 'j') { event.preventDefault(); duplicateLayer(); }
    return;
  }
  if (event.altKey) return;
  if (toolKeys[key]) { event.preventDefault(); viewport.selectTool(toolKeys[key]); }
  else if (key === ' ' && !target?.closest('button')) { event.preventDefault(); viewport.holdHand(true); }
  else if (key === '0') { event.preventDefault(); viewport.resetView(); }
  else if (key === '1') { event.preventDefault(); $('#zoom-actual').click(); }
  else if (key === '+' || key === '=') { event.preventDefault(); viewport.changeZoom(1.25); }
  else if (key === '-') { event.preventDefault(); viewport.changeZoom(.8); }
  else if (key === 'delete') { event.preventDefault(); deleteLayer(); }
  else if (directions[key] && !inWorld() && !target?.closest('button')) {
    const layer = selectedLayer();
    if (!layer?.visible || layer.locked) return;
    event.preventDefault();
    setPreviewPlaying(false);
    const time = playhead();
    const [dx, dy] = directions[key];
    const distance = event.shiftKey ? 10 : 1;
    if (!nudging) { checkpoint('Nudge layer'); nudging = true; }
    if (dx) setLayerValue(layer, 'x', Math.max(-200, Math.min(300, renderer.value(layer, 'x', time) + dx * distance / scene.width * 100)), time);
    if (dy) setLayerValue(layer, 'y', Math.max(-200, Math.min(300, renderer.value(layer, 'y', time) + dy * distance / scene.height * 100)), time);
    changed();
    renderProperties();
    renderTimeline(layer, scene.duration, seekPreview);
  }
});
document.addEventListener('keyup', event => {
  if (event.key === ' ') viewport.holdHand(false);
  if (event.key.startsWith('Arrow')) nudging = false;
});
window.addEventListener('blur', () => { viewport.holdHand(false); nudging = false; });
$('#editor-shortcuts').onclick = () => modal('Editor shortcuts', `
  <dl class="shortcut-list">
    <dt>V / T</dt><dd>Move / Transform</dd>
    <dt>H / Space</dt><dd>Hand tool / hold to pan</dd>
    <dt>Z / I</dt><dd>Zoom / sample a canvas color</dd>
    <dt>+ / −</dt><dd>Zoom in / out</dd>
    <dt>0 / 1</dt><dd>Fit the scene / view at 100%</dd>
    <dt>Arrow keys</dt><dd>Nudge the layer by 1 pixel. Hold Shift for 10 pixels.</dd>
    <dt>Ctrl or Cmd + J</dt><dd>Duplicate layer</dd>
    <dt>Ctrl or Cmd + Z</dt><dd>Undo. Add Shift to redo.</dd>
    <dt>Ctrl or Cmd + S</dt><dd>Save scene</dd>
    <dt>Esc</dt><dd>Cancel a canvas gesture</dd>
  </dl>`);
async function poll(){
  if(polling||saving||manipulating)return;polling=true;
  try{
    const fresh=await call('bootstrap');const signature=JSON.stringify(fresh.scenes.map(s=>[s.id,s.revision]));
    if (manipulating || saving) return;
    state=fresh;
    syncPalette();
    syncDesktopSummary();
    if(signature!==lastSignature){
      const incoming=state.scenes.find(s=>s.id===scene.id);
      if(!dirty&&incoming&&incoming.revision!==scene.revision){scripts.stop();scene=clone(incoming);if(!scene.layers.some(l=>l.id===selected))selected=scene.layers.at(-1)?.id;if(currentPage==='editor')renderScene();}
      else if(!dirty&&!incoming&&state.scenes.length){await selectScene(state.scenes[0].id);}
      else if(dirty&&(!incoming||incoming.revision!==scene.revision)){$('#save-state').textContent='External change · reload or save a copy';}
      if(currentPage==='editor')renderScenePicker();
      renderCards();lastSignature=signature;
    }
    renderer.fps=state.settings.fps;if(state.settings.mouse_parallax===false){renderer.pointer={x:0,y:0};if(currentPage==='editor'&&!renderer.playing)renderer.draw();}
    const monitors=JSON.stringify(state.monitors);
    if($('#monitor').dataset.monitors!==monitors){const previous=!$('#monitor').dataset.monitors&&state.settings.assignments.__span__?'span':$('#monitor').value;$('#monitor').innerHTML='<option value="all">Repeat on all displays</option><option value="span">Span all displays</option>'+state.monitors.map(m=>`<option value="${esc(m.name)}">${esc(m.name)} · ${m.width} × ${m.height}</option>`).join('');$('#monitor').value=[...$('#monitor').options].some(o=>o.value===previous)?previous:'all';$('#monitor').dataset.monitors=monitors;}
    const spanning = Boolean(state.settings.assignments.__span__);
    const count = spanning ? state.monitors.length : state.monitors.filter(m => state.settings.assignments[m.name]).length;
    const status = state.pause_reason ? `Wallpapers paused · ${state.pause_reason}` : count
      ? `${spanning ? 'Spanning' : 'Live on'} ${count} display${count === 1 ? '' : 's'} · ${state.settings.fps} fps`
      : 'No wallpaper applied';
    if ($('#footer-status').textContent !== status) $('#footer-status').textContent = status;
  }catch(e){console.error(e);}finally{polling=false;}
}
new QWebChannel(qt.webChannelTransport, async channel => {
  bridge = channel.objects.bridge;
  window.luma = {call, getScene: () => scene && clone(scene), renderer, worldEditor, viewport, selectScene: openScene};
  try {
    state = await call('bootstrap');
    syncPalette();
    renderer.assetBase = state.assets;
    $('#system-label').textContent = state.desktop + ' / ' + state.session.toUpperCase();
    if (!state.scenes.length) state.scenes.push(await call('create'));
    const requested = state.scenes.find(item => item.id === state.initial_scene);
    const applied = state.scenes.find(item => item.id === state.wallpaper_theme?.scene_id);
    await selectScene((requested || applied || state.scenes[0]).id);
    if (requested) showPage('editor', {focus: false});
    else renderCards();
    lastSignature = JSON.stringify(state.scenes.map(item => [item.id, item.revision]));
    await poll();
    setInterval(poll, 1500);
  } catch (e) { toast(e.message); }
});
