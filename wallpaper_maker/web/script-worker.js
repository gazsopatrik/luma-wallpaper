// Trusted worker shell. Only QuickJS receives project source. No guest-to-host callbacks.
importScripts('vendor/quickjs.js');
let api;

// Installed in the guest. The caller treats all returned data as untrusted.
function installAPI(targets, events) {
  const handlers = new Map();
  let writes = [], logs = [], count = 0;
  const timers = [];
  let now = 0;
  globalThis.luma = Object.freeze({
    version: 1,
    layers: Object.freeze(targets.map(Object.freeze)),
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
      for (const [key,value] of Object.entries(properties)) {
        if (writes.length >= 128) throw Error('128 property writes per batch');
        if (value !== null && typeof value !== 'boolean' && !Number.isFinite(value))
          throw Error('Expected a finite number, boolean, or null');
        writes.push([layer.id, key, value]);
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
      if (type === 'tick') {
        now = data.time;
        for (const timer of timers) if (now >= timer.due) {
          timer.due = now + timer.seconds;
          timer.handler(data);
        }
      }
      for (const handler of handlers.get(type) || []) handler(data);
    }
    const result = JSON.stringify([writes,logs]);
    writes = []; logs = [];
    return result;
  };
}

let vm, dispatch, targets, deadline;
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
  if (!Array.isArray(writes) || writes.length > 128 || !Array.isArray(logs) || logs.length > 8)
    throw Error('Invalid script output');
  for (const [id, key, value] of writes) {
    const layer = targets.get(id);
    const bounds = api.properties[layer?.kind];
    if (!layer || typeof key !== 'string' || !Object.hasOwn(bounds,key))
      throw Error('Unknown layer or property: ' + String(key).slice(0,64));
    if (value === null) continue;
    if (key === 'visible' ? typeof value !== 'boolean' :
        !Number.isFinite(value) || value < bounds[key][0] || value > bounds[key][1])
      throw Error('Invalid value for ' + key);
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
      dispatch = unwrap(vm.evalCode('(' + installAPI.toString() + ')(' + JSON.stringify(data.targets) + ',' + JSON.stringify(Object.keys(api.events)) + ')'));
      unwrap(vm.evalCode(data.source, 'wallpaper.js', {type:'global'})).dispose();
    }
    deadline = performance.now() + 8;
    const events = vm.newString(JSON.stringify(data.events));
    try {
      const output = unwrap(vm.callFunction(dispatch,vm.undefined,events));
      try {
        if (vm.typeof(output) !== 'string') throw Error('Invalid result');
        self.postMessage(validate(vm.getString(output)));
      } finally { output.dispose(); }
    } finally { events.dispose(); }
  } catch (error) {
    self.postMessage({error:String(error.message || error).slice(0,1024)});
    self.close();
  }
};
