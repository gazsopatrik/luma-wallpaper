import {mediaSize} from './scene-geometry.js';

const $ = selector => document.querySelector(selector);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const radians = angle => angle * Math.PI / 180;
const degrees = angle => angle * 180 / Math.PI;
const toolLabels = {move: 'Move', transform: 'Transform', hand: 'Hand', zoom: 'Zoom', sample: 'Sample color'};

export const animatedProperties = {
  x: {label: 'Position X (%)', min: -200, max: 300},
  y: {label: 'Position Y (%)', min: -200, max: 300},
  scale: {label: 'Scale', min: .01, max: 10},
  rotation: {label: 'Rotation (°)', min: -360, max: 360},
  opacity: {label: 'Opacity', min: 0, max: 1},
};

export function setLayerValue(layer, key, value, time) {
  const frames = layer.keyframes[key];
  // A transform on an animated property edits the pose at the playhead.
  if (frames?.length) {
    const index = frames.findIndex(frame => Math.abs(frame.time - time) < .005);
    if (index >= 0) frames[index].value = value;
    else if (frames.length < 200) {
      frames.push({time, value});
      frames.sort((a, b) => a.time - b.time);
    } else return false;
  } else layer[key] = value;
  return true;
}

export class SceneViewport {
  constructor(context) {
    this.context = context;
    this.viewport = $('#editor-viewport');
    this.surface = $('#scene-surface');
    this.frame = $('#selection-frame');
    this.zoom = null;
    this.pan = {x: 0, y: 0};
    this.buttons = [...document.querySelectorAll('[data-tool]')];
    this.alphaSamples = new WeakMap();
    this.tool = 'move';
    new ResizeObserver(() => this.layout()).observe(this.viewport);
    this.buttons.forEach(button => button.onclick = () => this.selectTool(button.dataset.tool));
    $('#show-grid').onchange = event => { $('#canvas-grid').hidden = !event.target.checked; };
    $('#zoom-in').onclick = () => this.changeZoom(1.25);
    $('#zoom-out').onclick = () => this.changeZoom(.8);
    $('#zoom-fit').onclick = () => this.resetView();
    $('#zoom-actual').onclick = () => { this.zoom = 1; this.pan = {x: 0, y: 0}; this.layout(); };
    this.viewport.addEventListener('wheel', event => {
      if (event.target.closest('#world-input') && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      this.changeZoom(event.deltaY < 0 ? 1.14 : 1 / 1.14, event);
    }, {passive: false, capture: true});
    this.viewport.addEventListener('pointerdown', event => this.start(event));
    this.viewport.addEventListener('pointermove', event => this.move(event));
    this.viewport.addEventListener('pointerup', event => {
      if (this.drag?.pointer === event.pointerId) this.finish();
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      this.viewport.addEventListener(type, event => {
        if (this.drag?.pointer === event.pointerId) this.finish(true);
      });
    }
    this.viewport.addEventListener('pointerleave', () => {
      $('#canvas-coordinates').textContent = '';
      if (!this.drag) this.updateParallax(null);
    });
    this.syncTool();
  }

  get scene() { return this.context.scene(); }
  get renderer() { return this.context.renderer; }
  get activeTool() { return this.space ? 'hand' : this.tool; }

  syncTool() {
    const tool = this.activeTool;
    this.viewport.dataset.tool = tool;
    this.viewport.dataset.navigation = String(['hand', 'zoom', 'sample'].includes(tool));
    $('#tool-name').textContent = toolLabels[tool];
    $('#auto-select-option').hidden = tool !== 'move';
    $('#snap-option').hidden = !['move', 'transform'].includes(tool);
    for (const button of this.buttons) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    this.refresh();
  }

  selectTool(tool) { this.tool = tool; this.syncTool(); }
  holdHand(on) { if (this.space !== on) { this.space = on; this.syncTool(); } }

  resetView() {
    this.zoom = null;
    this.pan = {x: 0, y: 0};
    this.layout();
  }

  layout() {
    const scene = this.scene;
    const {clientWidth: width, clientHeight: height} = this.viewport;
    if (!scene || !width || !height) return;
    const fit = Math.min((width - 44) / scene.width, (height - 42) / scene.height, 1);
    this.scale = this.zoom ?? fit;
    Object.assign(this.surface.style, {
      width: scene.width * this.scale + 'px',
      height: scene.height * this.scale + 'px',
      left: width / 2 + this.pan.x - scene.width * this.scale / 2 + 'px',
      top: height / 2 + this.pan.y - scene.height * this.scale / 2 + 'px',
    });
    $('#zoom-level').textContent = Math.round(this.scale * 100) + '%';
    this.refresh();
  }

  changeZoom(factor, event) {
    if (!this.scale || this.drag) return;
    const bounds = this.viewport.getBoundingClientRect();
    const x = event ? event.clientX - bounds.left - bounds.width / 2 : 0;
    const y = event ? event.clientY - bounds.top - bounds.height / 2 : 0;
    this.zoom = clamp(this.scale * factor, Math.min(this.scale, .025), 4);
    const ratio = this.zoom / this.scale;
    this.pan = {x: x + (this.pan.x - x) * ratio, y: y + (this.pan.y - y) * ratio};
    this.layout();
  }

  point(event) {
    const box = this.surface.getBoundingClientRect();
    return {x: (event.clientX - box.left) / this.scale, y: (event.clientY - box.top) / this.scale};
  }

  geometry(layer, time) {
    const {width, height} = this.scene;
    const media = this.renderer.media.get(layer.asset);
    const scale = this.renderer.value(layer, 'scale', time);
    const rotation = this.renderer.value(layer, 'rotation', time);
    const x = this.renderer.value(layer, 'x', time);
    const y = this.renderer.value(layer, 'y', time);
    let size = mediaSize(layer, media, width, height) ?? [width, height];
    if (layer.type === 'text' || layer.type === 'clock') {
      const lines = (layer.type === 'text' ? layer.text : '00:00').split('\n');
      const ctx = this.renderer.ctx;
      ctx.save();
      ctx.font = `${layer.type === 'clock' ? 300 : 400} ${layer.font_size}px 'DejaVu Sans', sans-serif`;
      size = [Math.max(layer.font_size / 2, ...lines.map(line => ctx.measureText(line).width)), layer.font_size * Math.max(1, lines.length * 1.3)];
      ctx.restore();
    }
    return {x, y, cx: x * width / 100 + this.renderer.pointer.x * layer.parallax,
      cy: y * height / 100 + this.renderer.pointer.y * layer.parallax,
      width: size[0] * scale, height: size[1] * scale, scale, rotation, media};
  }

  refresh() {
    const layer = this.context.layer();
    this.frame.hidden = !this.scale || this.context.inWorld() || !layer?.visible || layer.locked
      || !['move', 'transform'].includes(this.activeTool);
    if (this.frame.hidden) return;
    const pose = this.geometry(layer, this.context.time());
    Object.assign(this.frame.style, {
      left: pose.cx * this.scale + 'px', top: pose.cy * this.scale + 'px',
      width: pose.width * this.scale + 'px', height: pose.height * this.scale + 'px',
    });
    this.frame.style.setProperty('--selection-angle', pose.rotation + 'deg');
  }

  containsOpaquePixel(media, x, y) {
    if (media?.tagName !== 'IMG' || !media.naturalWidth) return true;
    if (!this.alphaSamples.has(media)) {
      try {
        const sample = document.createElement('canvas');
        sample.width = sample.height = 128;
        const context = sample.getContext('2d', {willReadFrequently: true});
        context.drawImage(media, 0, 0, 128, 128);
        this.alphaSamples.set(media, context.getImageData(0, 0, 128, 128).data);
      } catch { this.alphaSamples.set(media, null); }
    }
    const pixels = this.alphaSamples.get(media);
    const index = (clamp(Math.floor(y * 128), 0, 127) * 128 + clamp(Math.floor(x * 128), 0, 127)) * 4;
    return !pixels || pixels[index + 3] > 32;
  }

  hitLayer(point) {
    const time = this.context.time();
    return this.scene.layers.findLast(layer => {
      if (layer.locked || !layer.visible || !['image', 'video', 'text', 'clock'].includes(layer.type)
          || this.renderer.value(layer, 'opacity', time) < .05) return false;
      const pose = this.geometry(layer, time);
      const angle = radians(-pose.rotation);
      const dx = point.x - pose.cx;
      const dy = point.y - pose.cy;
      const x = (dx * Math.cos(angle) - dy * Math.sin(angle)) / pose.width + .5;
      const y = (dx * Math.sin(angle) + dy * Math.cos(angle)) / pose.height + .5;
      return x >= 0 && x <= 1 && y >= 0 && y <= 1 && this.containsOpaquePixel(pose.media, x, y);
    });
  }

  start(event) {
    if (!this.scene || !this.scale || this.drag || event.target.closest('#world-input')) return;
    if (![0, 1].includes(event.button)) return;
    const tool = event.button === 1 ? 'hand' : this.activeTool;
    if (tool === 'zoom') { this.changeZoom(event.altKey ? .8 : 1.25, event); return; }
    const point = this.point(event);
    const inside = point.x >= 0 && point.y >= 0 && point.x <= this.scene.width && point.y <= this.scene.height;
    if (tool === 'sample') { if (inside) this.sample(point); return; }
    const drag = {tool, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY};
    if (tool === 'hand') drag.pan = {...this.pan};
    else {
      if (this.context.inWorld()) return;
      const handle = event.target.closest('[data-handle]')?.dataset.handle;
      if (!inside && !handle) return;
      const hit = $('#auto-select').checked && tool === 'move' ? this.hitLayer(point) : null;
      if (hit) this.context.select(hit.id);
      const layer = this.context.layer();
      if (!layer?.visible || layer.locked) return;
      const time = this.context.time();
      Object.assign(drag, {layer, handle, time, point, pose: this.geometry(layer, time), original: structuredClone(layer)});
    }
    event.preventDefault();
    this.viewport.focus({preventScroll: true});
    this.viewport.setPointerCapture(event.pointerId);
    this.viewport.dataset.dragging = 'true';
    this.drag = drag;
  }

  move(event) {
    if (!this.scene || !this.scale) return;
    const point = this.point(event);
    $('#canvas-coordinates').textContent = point.x >= 0 && point.y >= 0 && point.x <= this.scene.width && point.y <= this.scene.height
      ? `X ${Math.round(point.x)} · Y ${Math.round(point.y)}` : '';
    const drag = this.drag;
    if (!drag) { this.updateParallax(point); return; }
    if (drag.pointer !== event.pointerId) return;
    const dx = event.clientX - drag.clientX;
    const dy = event.clientY - drag.clientY;
    if (!drag.moved && Math.hypot(dx, dy) < 2) return;
    if (drag.tool === 'hand') {
      drag.moved = true;
      this.pan = {x: drag.pan.x + dx, y: drag.pan.y + dy};
      this.layout();
      return;
    }
    if (!drag.moved) {
      this.context.setBusy(true);
      drag.wasPlaying = this.renderer.playing;
      this.renderer.setPlaying(false);
      drag.moved = true;
    }
    const pose = drag.pose;
    let values;
    if (drag.handle === 'rotate') {
      const angle = p => Math.atan2(p.y - pose.cy, p.x - pose.cx);
      const delta = degrees(angle(point) - angle(drag.point));
      let rotation = pose.rotation + ((delta + 540) % 360) - 180;
      if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
      values = {rotation: clamp(rotation, -360, 360)};
    } else if (drag.handle) {
      const radius = p => Math.hypot(p.x - pose.cx, p.y - pose.cy);
      values = {scale: clamp(pose.scale * radius(point) / Math.max(radius(drag.point), 1), .01, 10)};
    } else {
      const shiftX = event.shiftKey && Math.abs(dy) > Math.abs(dx) ? 0 : dx;
      const shiftY = event.shiftKey && Math.abs(dx) >= Math.abs(dy) ? 0 : dy;
      const x = pose.x + shiftX / this.scale / this.scene.width * 100;
      const y = pose.y + shiftY / this.scale / this.scene.height * 100;
      values = {x: this.snap('x', x, this.scene.width, !event.shiftKey || shiftX !== 0),
        y: this.snap('y', y, this.scene.height, !event.shiftKey || shiftY !== 0)};
    }
    for (const [key, value] of Object.entries(values)) {
      setLayerValue(drag.layer, key, Number(value.toFixed(4)), drag.time);
    }
    this.renderer.draw();
    this.refresh();
  }

  updateParallax(point) {
    const allowed = point && this.context.parallax() && ['move', 'transform'].includes(this.activeTool);
    const pointer = allowed ? {x: clamp(point.x / this.scene.width * 2 - 1, -1, 1),
      y: clamp(point.y / this.scene.height * 2 - 1, -1, 1)} : {x: 0, y: 0};
    if (pointer.x === this.renderer.pointer.x && pointer.y === this.renderer.pointer.y) return;
    this.renderer.pointer = pointer;
    if (!this.renderer.playing) this.renderer.draw();
    this.refresh();
  }

  snap(axis, position, dimension, enabled) {
    const guide = $(`#guide-${axis}`);
    const stops = [0, 25, 50, 75, 100];
    const target = enabled && $('#snap-layer').checked
      ? stops.find(value => Math.abs(value - position) / 100 * dimension * this.scale < 6)
      : undefined;
    guide.hidden = target === undefined;
    if (target !== undefined) guide.style[axis === 'x' ? 'left' : 'top'] = target + '%';
    return clamp(target ?? position, -200, 300);
  }

  finish(cancel = false) {
    const drag = this.drag;
    if (!drag) return false;
    this.drag = null;
    delete this.viewport.dataset.dragging;
    if (this.viewport.hasPointerCapture(drag.pointer)) this.viewport.releasePointerCapture(drag.pointer);
    $('#guide-x').hidden = $('#guide-y').hidden = true;
    if (drag.tool === 'hand') {
      if (cancel) { this.pan = drag.pan; this.layout(); }
    } else if (drag.moved) {
      const after = structuredClone(drag.layer);
      Object.assign(drag.layer, drag.original);
      const label = drag.handle === 'rotate' ? 'Rotate layer' : drag.handle ? 'Scale layer' : 'Move layer';
      if (!cancel && JSON.stringify(after) !== JSON.stringify(drag.original)) this.context.commit(drag.layer, after, label);
      this.context.setBusy(false);
      this.renderer.setPlaying(drag.wasPlaying);
      this.renderer.draw();
      this.refresh();
    }
    return true;
  }

  sample(point) {
    try {
      const {canvas, ctx} = this.renderer;
      const x = clamp(Math.floor(point.x / this.scene.width * canvas.width), 0, canvas.width - 1);
      const y = clamp(Math.floor(point.y / this.scene.height * canvas.height), 0, canvas.height - 1);
      const color = '#' + [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
      $('#sampled-color').hidden = false;
      $('#sampled-color i').style.backgroundColor = color;
      $('#sampled-color code').textContent = color;
      this.context.copy(color);
    } catch { this.context.toast('The current frame could not be sampled.'); }
  }
}
