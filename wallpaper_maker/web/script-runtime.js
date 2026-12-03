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
  start(scene) {
    this.stop();
    const targets = [
      ...scene.layers.map(layer => ({id:'2d/' + layer.id, name:layer.name, kind:'2d'})),
      ...(scene.world?.objects || []).map(obj => ({id:'3d/' + obj.id, name:obj.name, kind:'3d'})),
    ];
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
        for (const [id,key,value] of data.writes) {
          const patch = this.overrides.get(id) || Object.create(null);
          if (value === null) delete patch[key]; else patch[key] = value;
          this.overrides.set(id,patch);
        }
        for (const line of data.logs) this.report(line);
      };
      this.send({init:true, source:scene.script.source, targets, events:[{type:'start'}]}, 3000);
    } catch (error) { this.fail(error.message); }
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
    if (this.overrides.size) {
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
    if (this.worker && this.renderer.playing && this.queue.length < 16) this.queue.push(event);
  }
  tick(delta) {
    if (!this.worker) return;
    this.elapsed += delta;
    this.time += delta;
    if (this.busy || this.elapsed < .05) return;
    const events = this.queue.splice(0);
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
