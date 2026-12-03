import {resolvedControl} from './wallpaper-controls.js';

// One session per interactive renderer. Thumbnails and exports never allocate a VM.
export class ScriptRuntime {
  constructor(renderer, report = () => {}) {
    this.renderer = renderer;
    this.report = report;
    renderer.scripting = this;
    this.overrides = new Map();
    this.queue = [];
    this.elapsed = 0;
  }
  start(scene, values = {}) {
    this.stop();
    this.controlSpecs = scene.script.controls || {};
    this.controlValues = Object.fromEntries(Object.entries(this.controlSpecs).map(([id,spec])=>[id,resolvedControl(spec,values[id])]));
    this.pendingControls = new Map();
    this.drawLayers = scene.layers.slice();
    const targets = scene.layers.map(layer => {
      const {x,y,rotation,scale,opacity,visible,color,color2,text,font_size} = layer;
      return {id:'2d/' + layer.id, name:layer.name, kind:'2d', type:layer.type,
        base:{x,y,rotation,scale,opacity,visible,color,color2,text,font_size}};
    });
    for (const obj of scene.world?.objects || []) {
      const base = {opacity:obj.opacity,visible:obj.visible};
      for (const [i,axis] of ['x','y','z'].entries()) {
        base[axis] = obj.position[i];
        base['rotation_'+axis] = obj.rotation[i];
        base['scale_'+axis] = obj.scale[i];
      }
      targets.push({id:'3d/' + obj.id,name:obj.name,kind:'3d',type:obj.type,base});
    }
    this.descriptors = new Map(targets.map(item=>[item.id,item]));
    try {
      const worker = new Worker(new URL('./script-worker.js', import.meta.url));
      this.worker = worker;
      this.time = 0;
      worker.onerror = event => {
        if (worker === this.worker) this.fail(event.message || 'Could not load scripting engine');
      };
      worker.onmessage = ({data}) => {
        if (worker !== this.worker) return;
        clearTimeout(this.watchdog);
        this.busy = false;
        if (data.error) return this.fail(data.error);
        if (data.defaults) this.defaults = data.defaults;
        for (const command of data.writes) this.apply(...command);
        for (const line of data.logs) this.report(line);
      };
      this.send({init:true, source:scene.script.source, targets, controls:this.controlValues, events:[{type:'start'}]}, 3000);
    } catch (error) { this.fail(error.message); }
  }
  apply(id,key,value) {
    if (key === '@instance') {
      const template = this.descriptors.get(value);
      this.renderer.world3d?.spawnInstance(id,value.slice(3));
      this.descriptors.set(id,{...template,id,name:template.name+' copy'});
      return;
    }
    if (key === '@add') {
      const [type,source] = value;
      const template = type === 'sprite' ? this.renderer.scene.layers.find(layer => '2d/' + layer.id === source) : null;
      this.descriptors.set(id,{id,name:type,type,kind:'2d',base:this.defaults});
      this.drawLayers.push({...this.defaults, id, type, runtimeId:id, asset:template?.asset,
        blend:'source-over', parallax:0, speed:1});
      return;
    }
    if (key === '@order' || key === '@remove') {
      if (key === '@remove') this.descriptors.delete(id);
      if (id.startsWith('instance/')) {
        this.renderer.world3d?.dropInstance(id);
        this.overrides.delete(id);
        return;
      }
      if (id.startsWith('3d/')) {
        this.overrides.set(id,{visible:false});
        return;
      }
      const index = this.drawLayers.findIndex(layer => (layer.runtimeId || '2d/' + layer.id) === id);
      const [layer] = this.drawLayers.splice(index,1);
      if (key === '@order') this.drawLayers.splice(value,0,layer);
      else this.overrides.delete(id);
      return;
    }
    const patch = this.overrides.get(id) || Object.create(null);
    if (value === null) delete patch[key]; else patch[key] = value;
    this.overrides.set(id,patch);
  }
  fail(message) {
    this.stop();
    this.report('Script stopped · ' + message, true);
  }
  send(batch, timeout = 250) {
    this.busy = true;
    this.watchdog = setTimeout(() => this.fail('Execution deadline exceeded'),timeout);
    this.worker.postMessage(batch);
  }
  stop() {
    clearTimeout(this.watchdog);
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    this.queue.length = 0;
    this.lastPointer = this.pendingPointer = null;
    this.elapsed = 0;
    if (this.drawLayers) {
      this.descriptors.clear();
      const world = this.renderer.world3d;
      if (world) for (const id of world.instances.keys()) world.dropInstance(id);
      this.drawLayers = null;
      this.overrides.clear();
      this.renderer.draw();
    }
  }
  pointer(x,y) {
    if (!this.worker || !this.renderer.playing) return;
    if (this.lastPointer?.x === x && this.lastPointer.y === y) return;
    this.lastPointer = this.pendingPointer = {type:'pointermove', x,y};
  }
  input(event) {
    if (!this.worker || !this.renderer.playing || this.queue.length >= 16) return;
    if (event.type === 'pointerdown' || event.type === 'pointerup') {
      const hit = this.renderer.world3d?.pick(event.x,event.y);
      event = {...event,target:hit ? (hit.startsWith('instance/') ? hit : '3d/'+hit) : null};
    }
    this.queue.push(event);
    this.onInput?.(event);
  }
  setControls(values) {
    if (!this.worker) return;
    for (const [key,override] of Object.entries(values)) {
      if (!Object.hasOwn(this.controlSpecs,key)) continue;
      const value = resolvedControl(this.controlSpecs[key],override);
      if (this.controlValues[key] === value) continue;
      this.controlValues[key] = value;
      this.pendingControls.set(key,{type:'control',key,value});
    }
  }
  tick(delta) {
    if (!this.worker) return;
    this.elapsed += delta;
    this.time += delta;
    if (this.busy || this.elapsed < .05) return;
    const events = [...this.pendingControls.values(), ...this.queue.splice(0)];
    this.pendingControls.clear();
    if (this.pendingPointer) events.push(this.pendingPointer);
    this.pendingPointer = null;
    events.push({type:'tick',time:this.time,delta:this.elapsed,loopTime:this.renderer.loopTime});
    this.elapsed = 0;
    this.send({events});
  }
}

export function previewInput(element, runtime) {
  function coordinates(event) {
    const rect = runtime.renderer.canvas.getBoundingClientRect();
    const axis = (value, start, size) => Math.min(1,Math.max(0,(value-start)/size));
    return {x:axis(event.clientX,rect.left,rect.width), y:axis(event.clientY,rect.top,rect.height)};
  }
  element.addEventListener('pointermove', event => {
    const {x,y} = coordinates(event);
    runtime.pointer(x,y);
  });
  for (const type of ['pointerdown','pointerup']) element.addEventListener(type,event => {
    if (type === 'pointerdown') element.focus();
    runtime.input({type,...coordinates(event),button:event.button});
  });
  for (const type of ['keydown','keyup']) element.addEventListener(type,event => {
    if (!runtime.worker || !runtime.renderer.playing) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.key === 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    runtime.input({type,key:event.key.slice(0,32),repeat:event.repeat});
  });
}
