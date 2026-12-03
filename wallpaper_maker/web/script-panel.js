import {ScriptRuntime,previewInput} from './script-runtime.js';

function highlight(source, pre) {
  const tokens = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:const|let|function|return|if|else|for|true|false|null|luma|console|Math)\b|\b\d+(?:\.\d+)?\b)/g;
  const fragment = document.createDocumentFragment();
  let end = 0;
  for (const match of source.matchAll(tokens)) {
    fragment.append(source.slice(end,match.index));
    const token = document.createElement('span');
    token.className = match[0].startsWith('/') ? 'comment' : 'token';
    token.textContent = match[0];
    fragment.append(token);
    end = match.index + match[0].length;
  }
  fragment.append(source.slice(end) + '\n');
  pre.replaceChildren(fragment);
}

export function scriptPanel({renderer,getScene,call,checkpoint,markDirty,setPreviewPlaying,getControls,modal}) {
  const $ = id => document.getElementById(id);
  const input = $('script-source'), pre = $('script-highlight'), plane = $('script-input');
  const output = $('script-console');
  let lines = [], generation = 0, groupEdit = false, displayedId;
  function log(message) {
    lines.push(message);
    lines = lines.slice(-50);
    output.textContent = lines.join('\n');
    output.scrollTop = output.scrollHeight;
  }
  function controls(running) {
    plane.hidden = !running;
    $('script-stop').disabled = !running;
    $('script-run').disabled = running || !input.value.trim();
  }
  const runtime = new ScriptRuntime(renderer,(message,error) => {
    log(message);
    if (error) controls(false);
  });
  const inspector = $('live-inspector'), picker = $('inspect-target');
  let recent = [], targetList = '', inspectorTimer;
  function paintInspector() {
    const descriptors = runtime.descriptors || new Map();
    const signature = JSON.stringify([...descriptors.keys()]);
    if (signature !== targetList) {
      const current = picker.value;
      targetList = signature;
      picker.replaceChildren(...Array.from(descriptors, ([id,item])=>new Option(item.name,id)));
      if (descriptors.has(current)) picker.value = current;
    }
    const item = descriptors.get(picker.value);
    const patch = runtime.overrides.get(picker.value) || {};
    $('inspect-values').textContent = item ? [item.id,...Object.keys({...item.base,...patch}).map(key=>
      Object.hasOwn(patch,key) ? key+'   '+(item.base[key] ?? '—')+' → '+patch[key] : key+'   '+item.base[key])
    ].join('\n') : 'Run a script to inspect its objects.';
    $('inspect-events').textContent = recent.join('\n') || 'No input received';
  }
  inspector.ontoggle = () => {
    clearInterval(inspectorTimer);
    if (inspector.open) { paintInspector(); inspectorTimer = setInterval(()=>{
      if (!inspector.closest('[hidden]')) paintInspector();
    },250); }
  };
  picker.onchange = paintInspector;
  runtime.onInput = event => {
    recent.push([event.type,event.key ?? event.target ?? ''].join(' '));
    recent = recent.slice(-6);
    if (inspector.open && event.target) { paintInspector(); picker.value = event.target; }
  };
  function stop() {
    generation++;
    if (runtime.worker) log('Stopped');
    runtime.stop();
    controls(false);
  }
  previewInput(plane,runtime);
  for (const event of ['pointerdown','pointermove','pointerup','wheel'])
    plane.addEventListener(event, e => e.stopPropagation());
  function refresh() {
    const scene = getScene();
    if (displayedId !== scene.id) {
      displayedId = scene.id;
      recent = [];
      lines = [];
      output.textContent = '';
    }
    input.value = scene.script?.source || '';
    highlight(input.value,pre);
    groupEdit = false;
    controls(Boolean(runtime.worker));
  }
  input.addEventListener('blur', () => { groupEdit = false; });
  input.addEventListener('input', () => {
    if (!groupEdit) checkpoint('Edit scene script');
    groupEdit = true;
    stop();
    const scene = getScene();
    scene.script = input.value || Object.keys(scene.script?.controls || {}).length
      ? {...scene.script,api_version:1,source:input.value} : null;
    highlight(input.value,pre);
    markDirty();
  });
  input.onscroll = () => { pre.scrollTop = input.scrollTop; pre.scrollLeft = input.scrollLeft; };
  $('script-run').onclick = async () => {
    stop();
    const ticket = generation, scene = getScene(), source = input.value;
    try {
      if (!await call('approve_script',{scene})) { log('Approval cancelled'); return; }
      if (ticket !== generation || getScene().id !== scene.id || source !== input.value) return;
      lines = [];
      recent = []; targetList = '';
      log('Running');
      setPreviewPlaying(true);
      runtime.start(scene,getControls(scene));
      controls(Boolean(runtime.worker));
      if (runtime.worker) plane.focus();
    } catch (error) { log(error.message); }
  };
  $('script-stop').onclick = stop;
  $('script-definitions').onclick = () => {
    const scene = getScene();
    modal('Wallpaper control definitions',
      '<p>Define sliders, choices and colors for My wallpapers. Each key is available in luma.controls.</p><label for="control-json">Controls (JSON)</label><textarea id="control-json" rows="12" spellcheck="false"></textarea><p id="control-error" role="status"></p><button id="control-apply" class="primary">Apply definitions</button>');
    const field = $('control-json');
    field.value = JSON.stringify(scene.script?.controls || {},null,2);
    const example = '{"pace":{"type":"slider","label":"Speed","min":0.5,"max":2,"default":1}}';
    if (!Object.keys(scene.script?.controls || {}).length) {
      field.value = '';
      field.placeholder = example;
    }
    $('control-apply').onclick = async () => {
      try {
        const script = {...scene.script,api_version:1,source:input.value,controls:JSON.parse(field.value.trim() || '{}')};
        const validated = await call('validate',{scene:{...scene,script}});
        if (getScene() !== scene || !$('modal').open) return;
        checkpoint('Edit wallpaper controls');
        stop();
        scene.script = script.source || Object.keys(script.controls).length ? validated.script : null;
        markDirty();
        $('modal').close();
      } catch (error) { $('control-error').textContent = error.message; }
    };
  };
  $('script-revoke').onclick = async () => {
    stop();
    try { await call('revoke_script',{scene:getScene()}); log('Approval removed'); }
    catch (error) { log(error.message); }
  };
  return {refresh,stop};
}
