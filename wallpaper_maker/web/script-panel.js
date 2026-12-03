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

export function scriptPanel({renderer,getScene,call,checkpoint,markDirty,setPreviewPlaying}) {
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
    getScene().script = input.value ? {api_version:1,source:input.value} : null;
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
      log('Running');
      setPreviewPlaying(true);
      runtime.start(scene);
      controls(Boolean(runtime.worker));
      if (runtime.worker) plane.focus();
    } catch (error) { log(error.message); }
  };
  $('script-stop').onclick = stop;
  $('script-revoke').onclick = async () => {
    stop();
    try { await call('revoke_script',{scene:getScene()}); log('Approval removed'); }
    catch (error) { log(error.message); }
  };
  return {refresh,stop};
}
