// Trusted worker shell. Only QuickJS receives project source. No guest-to-host callbacks.
importScripts('vendor/quickjs.js');
let api;

// Installed in the guest. The caller treats all returned data as untrusted.
function installAPI(targets, events, defaults, controls) {
  const handlers = new Map();
  let writes = [], logs = [], count = 0;
  const timers = [];
  let now = 0;
  let serial = 0;
  const sensors = new Set();
  let layers = targets.map(({base,...descriptor}) => Object.freeze(descriptor));
  const bases = new Map(targets.map(t => [t.id,t.base]));
  const patches = new Map();
  function write(id, key, value) {
    if (writes.length >= 128) throw Error('128 commands per batch');
    writes.push([id,key,value]);
  }
  function live(layer) {
    if (!bases.has(layer?.id)) throw Error('Unknown or removed layer');
    return layer.id;
  }
  function spawn(type, props, source = null) {
    const id = 'runtime/' + (++serial);
    const handle = Object.freeze({id, name:type, kind:'2d', type});
    write(id,'@add',[type,source]);
    bases.set(id,defaults);
    const first3d = layers.findIndex(layer => layer.kind === '3d');
    layers.splice(first3d < 0 ? layers.length : first3d,0,handle);
    luma.set(handle,props);
    return handle;
  }
  globalThis.luma = Object.freeze({
    version: 1,
    get controls() { return Object.freeze({...controls}); },
    get layers() { return Object.freeze(layers.slice()); },
    prefab(parts) {
      if (!Array.isArray(parts) || !parts.length || parts.length > 8) throw Error('A prefab needs 1–8 primitive parts');
      const templates = parts.map(part => ({part,base:bases.get(live(part))}));
      return Object.freeze({spawn(dx=0,dy=0,dz=0) {
        const members = templates.map(({part,base}) => {
          const id = 'instance/'+(++serial);
          write(id,'@instance',live(part));
          const member = Object.freeze({...part,id});
          bases.set(id,base);
          layers.push(member);
          luma.move(member,dx,dy,dz);
          return member;
        });
        return Object.freeze({parts:Object.freeze(members),
          move(x,y,z=0) { for (const member of members) luma.move(member,x,y,z); },
          remove() { for (const member of members) luma.remove(member); }
        });
      }});
    },
    trigger(layer, zone, handler) {
      live(layer);
      const axes = layer.kind === '3d' ? ['x','y','z'] : ['x','y'];
      let contains;
      if (zone.radius !== undefined) {
        const {center,radius} = zone;
        if (!Array.isArray(center) || center.length !== axes.length || !center.every(Number.isFinite) ||
            !Number.isFinite(radius) || radius <= 0) throw Error('Expected center coordinates and a positive radius');
        contains = () => axes.reduce((sum,axis,i) => sum + (luma.get(layer,axis)-center[i])**2,0) <= radius**2;
      } else {
        const limits = axes.map(axis => zone[axis]);
        if (limits.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
            !pair.every(Number.isFinite) || pair[0] > pair[1])) throw Error('Invalid trigger bounds');
        contains = () => axes.every((axis,i) => {
          const v = luma.get(layer,axis);
          return v >= limits[i][0] && v <= limits[i][1];
        });
      }
      if (sensors.size >= 32 || typeof handler !== 'function') throw Error('Trigger limit or invalid handler');
      const sensor = {layer, inside:false, test() {
        const inside = contains();
        if (inside !== this.inside) {
          this.inside = inside;
          handler({type:inside?'enter':'exit',layer});
        }
      }};
      sensors.add(sensor);
      return () => sensors.delete(sensor);
    },
    add(type, properties = {}) { return spawn(type,properties); },
    sprite(image, properties = {}) { return spawn('sprite',properties,live(image)); },
    remove(layer) {
      const id = live(layer);
      write(id,'@remove',null);
      layers = layers.filter(item => item.id !== id);
      for (const sensor of sensors) if (sensor.layer.id === id) sensors.delete(sensor);
      bases.delete(id);
      patches.delete(id);
    },
    order(layer,index) {
      const id = live(layer);
      const count = layers.filter(item => item.kind === '2d').length;
      if (layer.kind !== '2d' || !Number.isInteger(index) || index < 0 || index >= count)
        throw Error('Expected a 2D draw index');
      write(id,'@order',index);
      const previous = layers.findIndex(item => item.id === id);
      layers.splice(index,0,layers.splice(previous,1)[0]);
    },
    get(layer,key) {
      const id = live(layer);
      const base = bases.get(id);
      return patches.get(id)?.get(key) ?? (Object.hasOwn(base,key) ? base[key] : undefined);
    },
    move(layer,dx,dy,dz = 0) {
      const position = {x:this.get(layer,'x') + dx,y:this.get(layer,'y') + dy};
      if (layer.kind === '3d') position.z = this.get(layer,'z') + dz;
      this.set(layer,position);
    },
    overlaps(a,b) {
      for (const layer of [a,b]) {
        live(layer);
        if (!layer.id.startsWith('runtime/') || layer.type === 'text') throw Error('Collision requires sized runtime shapes or sprites');
      }
      return [['x','width'],['y','height']].every(([axis,size]) =>
        2*Math.abs(this.get(a,axis)-this.get(b,axis)) <=
        this.get(a,size)*this.get(a,'scale') + this.get(b,size)*this.get(b,'scale'));
    },
    on(event, handler) {
      if (!events.includes(event) || typeof handler !== 'function' || ++count > 32)
        throw Error('Expected a supported event and at most 32 handlers');
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
    },
    every(seconds, handler) {
      if (!Number.isFinite(seconds) || seconds < .05 || seconds > 3600 || typeof handler !== 'function' || ++count > 32)
        throw Error('Expected an interval of 0.05–3600 seconds and at most 32 handlers');
      timers.push({seconds, handler, due:now + seconds});
    },
    set(layer, properties) {
      const id = live(layer);
      if (!patches.has(id)) patches.set(id,new Map());
      for (const [key,value] of Object.entries(properties)) {
        if (key.startsWith('@') || (value !== null && typeof value !== 'boolean' &&
            typeof value !== 'string' && !Number.isFinite(value))) throw Error('Invalid property value');
        write(id,key,value);
        patches.get(id).set(key,value);
      }
    },
    clear(layer, key) { this.set(layer, {[key]:null}); },
  });
  globalThis.console = Object.freeze({log(message) {
    if (logs.length < 8) logs.push(String(message).slice(0,256));
  }});
  const parse = JSON.parse;
  return batch => {
    for (const {type, ...data} of parse(batch)) {
      if (type === 'control') controls[data.key] = data.value;
      if (type === 'tick') {
        now = data.time;
        for (const timer of timers) if (now >= timer.due) {
          timer.due = now + timer.seconds;
          timer.handler(data);
        }
      }
      for (const handler of handlers.get(type) || []) handler(data);
      if (type === 'tick') for (const sensor of [...sensors]) if (sensors.has(sensor)) sensor.test();
    }
    const result = JSON.stringify([writes,logs]);
    writes = []; logs = [];
    return result;
  };
}

let vm, dispatch, targets, deadline, runtimeCount = 0, instanceCount = 0;
function unwrap(result) {
  if (!result.error) return result.value;
  const error = result.error;
  try {
    const details = ['message','stack'].map(prop => {
      const field = vm.getProp(error, prop);
      try { return vm.typeof(field) === 'string' ? vm.getString(field).slice(0,512) : ''; }
      finally { field.dispose(); }
    });
    throw Error(details.filter(Boolean).join('\n') || 'Script execution failed');
  } finally { error.dispose(); }
}

function validate(raw) {
  if (typeof raw !== 'string' || raw.length > 32768) throw Error('Script output limit exceeded');
  const [writes, logs] = JSON.parse(raw);
  let newParts = 0;
  if (!Array.isArray(writes) || writes.length > 128 || !Array.isArray(logs) || logs.length > 8)
    throw Error('Invalid script output');
  for (const command of writes) {
    if (!Array.isArray(command) || command.length !== 3) throw Error('Invalid layer command');
    const [id,key,value] = command;
    const layer = targets.get(id);
    if (key === '@instance') {
      const original = targets.get(value);
      if (++newParts > 16) throw Error('At most 16 new instance parts per batch');
      if (typeof id !== 'string' || !/^instance\/[1-9]\d{0,14}$/.test(id) || layer || instanceCount >= 24 ||
          !original || !value.startsWith('3d/') || !['box','sphere','plane','torus','cone','cylinder','knot','icosahedron'].includes(original.type))
        throw Error('Expected an authored 3D primitive and at most 24 live instance parts');
      targets.set(id,{kind:'3d',type:original.type});
      instanceCount++;
      continue;
    }
    if (key === '@add') {
      if (typeof id !== 'string' || !/^runtime\/[1-9]\d{0,14}$/.test(id) || layer || runtimeCount >= 48 ||
          !Array.isArray(value) || value.length !== 2) throw Error('Invalid spawn or 48 runtime layers exceeded');
      const [type, source] = value;
      if (!api.runtimeTypes.includes(type) || (type === 'sprite' ?
          targets.get(source)?.type !== 'image' : source !== null)) throw Error('Invalid runtime layer type or sprite source');
      targets.set(id,{kind:'2d',type});
      runtimeCount++;
      continue;
    }
    if (!layer || typeof key !== 'string') throw Error('Unknown layer');
    if (key === '@remove' && value === null) {
      targets.delete(id);
      if (id.startsWith('runtime/')) runtimeCount--;
      if (id.startsWith('instance/')) instanceCount--;
      continue;
    }
    if (key === '@order' && layer.kind === '2d' && Number.isInteger(value) && value >= 0 &&
        value < [...targets.values()].filter(item => item.kind === '2d').length) continue;
    const bounds = api.properties[layer.kind];
    const rule = Object.hasOwn(bounds,key) ? bounds[key] :
      id.startsWith('runtime/') && Object.hasOwn(api.shapeProperties,key) ? api.shapeProperties[key] : undefined;
    if (!rule) throw Error('Unknown property: ' + key.slice(0,64));
    if (value === null) continue;
    let valid;
    if (rule === 'boolean') valid = typeof value === 'boolean';
    else if (rule === 'hex') valid = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    else if (rule === 'string:160') valid = typeof value === 'string' && value.length <= 160;
    else valid = Number.isFinite(value) && value >= rule[0] && value <= rule[1];
    if (!valid) throw Error('Invalid value for ' + key);
  }
  if (logs.some(line => typeof line !== 'string' || line.length > 256)) throw Error('Invalid console output');
  return {writes,logs};
}

self.onmessage = async ({data}) => {
  try {
    if (data.init) {
      api = await (await fetch('script-api.json')).json();
      const engine = await self.createLumaVM();
      const runtime = engine.newRuntime();
      runtime.setMemoryLimit(4 * 1024 * 1024);
      runtime.setMaxStackSize(128 * 1024);
      runtime.setInterruptHandler(() => performance.now() >= deadline);
      vm = runtime.newContext();
      deadline = performance.now() + 40;
      targets = new Map(data.targets.map(layer => [layer.id,layer]));
      dispatch = unwrap(vm.evalCode('(' + installAPI.toString() + ')(' + JSON.stringify(data.targets) + ',' + JSON.stringify(Object.keys(api.events)) + ',' + JSON.stringify(api.runtimeDefaults) + ',' + JSON.stringify(data.controls || {}) + ')'));
      unwrap(vm.evalCode(data.source, 'wallpaper.js', {type:'global'})).dispose();
    }
    deadline = performance.now() + 8;
    const events = vm.newString(JSON.stringify(data.events));
    try {
      const output = unwrap(vm.callFunction(dispatch,vm.undefined,events));
      try {
        if (vm.typeof(output) !== 'string') throw Error('Invalid result');
        const result = validate(vm.getString(output));
        if (data.init) result.defaults = api.runtimeDefaults;
        self.postMessage(result);
      } finally { output.dispose(); }
    } finally { events.dispose(); }
  } catch (error) {
    self.postMessage({error:String(error.message || error).slice(0,1024)});
    self.close();
  }
};
