import './three-renderer.js';
import './renderer.js';
import {WorldEditor} from './editor-3d.js';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const icons = {gradient:'◒',aurora:'≋',particles:'✦',landscape:'△',text:'T',clock:'◷',image:'▧',video:'▷'};
let bridge, state, scene, selected, dirty=false, undo=[], redo=[], thumbs=[], lastSignature='', polling=false, saving=false, manipulating=false;
const renderer = new SceneRenderer($('#preview'));
renderer.onError = message => toast(message);
const worldEditor=new WorldEditor({scene:()=>scene,renderer,call:(...args)=>call(...args),toast,modal,checkpoint,changed,markDirty,setBusy:value=>{manipulating=value;},renderPanels:()=>{renderLayers();renderProperties();}});
let thumbnailQueue=Promise.resolve();
const call = (action,payload={}) => new Promise((resolve,reject)=>bridge.request(action,JSON.stringify(payload),raw=>{
  const result=JSON.parse(raw); result.ok ? resolve(result.data) : reject(new Error(result.error));
}));
function toast(message) {$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.remove('show'),5000);}
function modal(title,html) {$('#modal-title').textContent=title;$('#modal-body').innerHTML=html;if(!$('#modal').open)$('#modal').showModal();}
$('#modal-close').onclick=()=>$('#modal').close();
function markDirty(){dirty=true;$('#save-state').textContent='Unsaved changes';refreshHistory();}
function changed(){markDirty();renderer.setScene(scene);worldEditor.refresh();$('#preview-name').textContent=scene.name;}
function checkpoint(){undo.push(clone(scene));if(undo.length>60)undo.shift();redo=[];}
function refreshHistory(){ $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length; }
function renderScene(){
  $('#scene-name').value=scene.name;$('#preview-name').textContent=scene.name;
  $('#dimensions').textContent=`${scene.width} × ${scene.height}`;$('#scrub').max=scene.duration;
  $('#duration-label').textContent=formatTime(scene.duration);$('#preview').width=Math.min(scene.width,1600);$('#preview').height=Math.round($('#preview').width*scene.height/scene.width);
  $('.canvas-wrap').style.aspectRatio=`${scene.width}/${scene.height}`;
  renderer.setScene(scene);worldEditor.refresh();renderLayers();renderProperties();refreshHistory();
}
async function selectScene(id){
  if(dirty && !(await call('confirm',{message:'Discard unsaved changes to this scene?'})))return;
  scene=clone(state.scenes.find(s=>s.id===id));selected=scene.layers.at(-1)?.id;dirty=false;undo=[];redo=[];renderer.seek(0);
  $('#save-state').textContent='All changes saved';renderScene();renderCards();
}
function renderCards(){
  thumbs.forEach(r=>r.dispose());thumbs=[];const query=$('#search').value.toLowerCase();
  const scenes=state.scenes.filter(s=>s.name.toLowerCase().includes(query));$('#cards').replaceChildren();
  $('#scene-count').textContent=state.scenes.length;$('#collection-count').textContent=String(state.scenes.length).padStart(2,'0');
  for(const item of scenes){
    const button=document.createElement('button');button.dataset.sceneId=item.id;button.className='card'+(item.id===scene?.id?' active':'');
    button.innerHTML=`<canvas width="480" height="260"></canvas><span class="card-badge">${item.world?'3D SCENE':item.layers.some(l=>l.type==='video')?'VIDEO':'SCENE'}</span><div class="card-info"><div><strong>${esc(item.name)}</strong><small>${item.world?item.world.objects.length+' objects':item.layers.length+' layers'} · ${item.width} × ${item.height}</small></div><span class="card-check">${item.id===scene?.id?'◉':'↗'}</span></div>`;
    button.onclick=()=>selectScene(item.id).catch(e=>toast(e.message));$('#cards').append(button);
    const r=new SceneRenderer(button.querySelector('canvas'),state.assets);r.setPlaying(false);thumbs.push(r);
    if(item.world){
      thumbnailQueue=thumbnailQueue.then(async()=>{if(r.disposed)return;try{r.setScene(item);await r.ready();if(!r.disposed){await r.seekAndWait(5);r.dispose();}}catch(error){button.querySelector('.card-badge').textContent='3D · LOAD ERROR';r.dispose();}});
    }else{r.setScene(item);r.seek(5);}
    // Images load asynchronously; refresh still thumbnails once loaded.
    for(const media of r.media.values()) media.addEventListener(media.tagName==='VIDEO'?'loadeddata':'load',()=>r.draw(),{once:true});
  }
  if(!scenes.length)$('#cards').innerHTML='<div class="empty">No matching scenes. Create a new one to get started.</div>';
}
function renderLayers(){
  if(scene.world&&worldEditor.active){worldEditor.renderList();return;}
  $('#layers').replaceChildren();
  [...scene.layers].reverse().forEach(layer=>{
    const row=document.createElement('div');row.className=`layer ${layer.id===selected?'selected':''} ${layer.visible?'':'hidden'}`;
    row.innerHTML=`<span class="layer-icon">${icons[layer.type]}</span><span class="layer-name">${esc(layer.name)}</span><button title="${layer.locked?'Unlock':'Lock'} layer" class="lock">${layer.locked?'▣':'▫'}</button><button title="Toggle visibility" class="eye">${layer.visible?'◉':'○'}</button>`;
    row.onclick=()=>{selected=layer.id;renderLayers();renderProperties();};
    row.querySelector('.eye').onclick=e=>{e.stopPropagation();checkpoint();layer.visible=!layer.visible;changed();renderLayers();refreshHistory();};
    row.querySelector('.lock').onclick=e=>{e.stopPropagation();checkpoint();layer.locked=!layer.locked;changed();renderLayers();renderProperties();refreshHistory();};
    $('#layers').append(row);
  });
}
function renderProperties(){
  if(scene.world&&worldEditor.active){worldEditor.renderProperties();return;}
  const l=scene.layers.find(l=>l.id===selected);$('#layer-kind').textContent=l?.type.toUpperCase()||'';
  if(!l){$('#properties').innerHTML='<p class="muted">Add a layer to start creating.</p>';return;}
  const number=(key,label,min,max,step=1)=>`<label class="prop"><span>${label}</span><input data-prop="${key}" type="number" min="${min}" max="${max}" step="${step}" value="${l[key]}"></label>`;
  let html=`<label class="prop"><span>Name</span><input data-prop="name" value="${esc(l.name)}" maxlength="100"></label><label class="prop"><span>Colors</span><span class="color-pair"><input aria-label="Primary color" data-prop="color" type="color" value="${l.color}"><input aria-label="Secondary color" data-prop="color2" type="color" value="${l.color2}"></span></label>`;
  html+=number('opacity','Opacity',0,1,.05)+number('x','Position X (%)',-200,300,.5)+number('y','Position Y (%)',-200,300,.5)+number('scale','Scale',.01,10,.05)+number('rotation','Rotation (°)',-360,360)+number('speed','Motion speed',0,10,.1)+number('parallax','Parallax',0,100)+number('blur','Blur',0,50);
  if(l.type==='particles')html+=number('count','Particles',1,1000)+number('size','Size',.1,200,.1);
  if(l.type==='landscape')html+=number('size','Ridge height',.1,200,.1);
  if(['text','clock'].includes(l.type))html+=number('font_size','Font size',8,500);
  if(l.type==='text')html+=`<label class="prop prop-stack"><span>Text</span><textarea data-prop="text" maxlength="1000">${esc(l.text)}</textarea></label>`;
  if(['image','video'].includes(l.type))html+=`<label class="prop"><span>Fit</span><select data-prop="fit">${['cover','contain','stretch'].map(v=>`<option ${v===l.fit?'selected':''}>${v}</option>`).join('')}</select></label><button id="choose-asset">${l.asset?'Replace':'Choose'} media…</button><p class="muted">${l.asset?'Local media attached':'No media attached'}</p>`;
  html+=`<label class="prop"><span>Blend</span><select data-prop="blend">${['source-over','screen','multiply','lighter','overlay'].map(v=>`<option ${v===l.blend?'selected':''}>${v}</option>`).join('')}</select></label><div class="layer-tools"><button id="layer-up" title="Move toward foreground">↑</button><button id="layer-down" title="Move toward background">↓</button><button id="layer-copy">Duplicate</button><button id="layer-keyframes">Keyframes</button><button id="layer-delete">Delete</button></div>`;
  $('#properties').innerHTML=html;
  $('#properties').querySelectorAll('input,select,textarea,button').forEach(el=>el.disabled=l.locked);
  $('#properties').querySelectorAll('[data-prop]').forEach(input=>input.onchange=()=>{
    if(!input.checkValidity()){input.reportValidity();return;}
    checkpoint();l[input.dataset.prop]=input.type==='number'?Number(input.value):input.value;changed();renderLayers();refreshHistory();
  });
  if($('#choose-asset'))$('#choose-asset').onclick=async()=>{try{const asset=await call('import_asset');if(asset){if(asset.type!==l.type){toast(`Choose a ${l.type} file for this layer.`);return;}checkpoint();l.asset=asset.asset;changed();renderProperties();}}catch(e){toast(e.message);}};
  $('#layer-up').onclick=()=>moveLayer(1);$('#layer-down').onclick=()=>moveLayer(-1);
  $('#layer-copy').onclick=()=>{checkpoint();const copy=clone(l);copy.id=crypto.randomUUID().replaceAll('-','');copy.name+=' copy';scene.layers.push(copy);selected=copy.id;changed();renderScene();};
  $('#layer-delete').onclick=()=>{checkpoint();scene.layers=scene.layers.filter(x=>x.id!==l.id);selected=scene.layers.at(-1)?.id;changed();renderScene();};
  $('#layer-keyframes').onclick=()=>{
    modal('Animate this layer',`<p>Linear keyframes loop every ${scene.duration} seconds. Properties: x, y, opacity, rotation, scale. Times must be unique and increasing. Use matching first and last values for a seamless loop.</p><textarea id="keyframe-json" spellcheck="false">${esc(JSON.stringify(l.keyframes,null,2))}</textarea><p>Example: {"opacity":[{"time":0,"value":0.4},{"time":10,"value":1},{"time":20,"value":0.4}]}</p><button id="keyframe-save" class="primary">Apply keyframes</button>`);
    $('#keyframe-save').onclick=async()=>{try{const frames=JSON.parse($('#keyframe-json').value);const candidate=clone(scene);candidate.layers.find(x=>x.id===l.id).keyframes=frames;await call('validate',{scene:candidate});checkpoint();l.keyframes=frames;changed();refreshHistory();$('#modal').close();}catch(e){toast(e.message);}};
  };
}
function moveLayer(delta){const index=scene.layers.findIndex(l=>l.id===selected),target=index+delta;if(target<0||target>=scene.layers.length)return;checkpoint();[scene.layers[index],scene.layers[target]]=[scene.layers[target],scene.layers[index]];changed();renderLayers();refreshHistory();}
async function save(){
  if(saving)return false;saving=true;
  try{scene=await call('save',{scene});state.scenes=state.scenes.map(s=>s.id===scene.id?clone(scene):s);dirty=false;$('#save-state').textContent='All changes saved';renderCards();toast('Scene saved');return true;}
  catch(e){toast(e.message);return false;}finally{saving=false;}
}
function formatTime(t){return `${String(Math.floor(t/60)).padStart(2,'0')}:${String(Math.floor(t%60)).padStart(2,'0')}`;}
renderer.onTime=t=>{$('#scrub').value=t;$('#time').textContent=formatTime(t);};
$('#play').onclick=()=>{renderer.setPlaying(!renderer.playing);$('#play').textContent=renderer.playing?'Ⅱ':'▷';};
$('#scrub').oninput=e=>{renderer.seek(Number(e.target.value));$('#time').textContent=formatTime(renderer.time);};
$('#search').oninput=renderCards;
$('#scene-name').onchange=e=>{if(!e.target.value.trim()){e.target.value=scene.name;return;}checkpoint();scene.name=e.target.value;changed();refreshHistory();};
$('#save-scene').onclick=save;
$('#undo').onclick=()=>{if(!undo.length)return;redo.push(clone(scene));const rev=scene.revision;scene=undo.pop();scene.revision=rev;changed();renderScene();};
$('#redo').onclick=()=>{if(!redo.length)return;undo.push(clone(scene));const rev=scene.revision;scene=redo.pop();scene.revision=rev;changed();renderScene();};
$('#new-scene').onclick=async()=>{try{if(dirty&&!await call('confirm',{message:'Discard unsaved changes and create a new scene?'}))return;const created=await call('create');dirty=false;state.scenes.push(created);await selectScene(created.id);toast('New scene ready');}catch(e){toast(e.message);}};
$('#new-3d-scene').onclick=async()=>{try{if(dirty&&!await call('confirm',{message:'Discard unsaved changes and create a 3D scene?'}))return;const created=await call('create_3d');dirty=false;state.scenes.push(created);await selectScene(created.id);toast('3D scene ready · use Edit 3D to manipulate objects');}catch(e){toast(e.message);}};
$('#import-scene').onclick=async()=>{try{const imported=await call('import_scene');if(imported){state.scenes.push(imported);await selectScene(imported.id);toast('Scene imported');}}catch(e){toast(e.message);}};
$('#add-layer').onclick=()=>{
  if(scene.world&&worldEditor.active){worldEditor.add();return;}
  modal('Add a layer',`<p>Build your scene from procedural motion, typography, and local media.</p><div class="button-grid">${Object.keys(icons).map(type=>`<button data-type="${type}">${icons[type]} &nbsp; ${type[0].toUpperCase()+type.slice(1)}</button>`).join('')}</div>`);
  $('#modal-body').querySelectorAll('[data-type]').forEach(button=>button.onclick=async()=>{try{const l=await call('new_layer',{type:button.dataset.type});checkpoint();scene.layers.push(l);selected=l.id;changed();renderScene();$('#modal').close();}catch(e){toast(e.message);}});
};
$('#apply').onclick=async()=>{try{if(dirty&&!await save())return;await call('apply',{scene_id:scene.id,monitor:$('#monitor').value});toast('Wallpaper applied to '+($('#monitor').selectedOptions[0].textContent));}catch(e){toast(e.message);}};
$('#fullscreen-preview').onclick=()=>call('preview',{scene}).catch(e=>toast(e.message));
$('#scene-menu').onclick=()=>{
  modal('Scene options',`<div class="button-grid"><button id="duplicate-scene">Save an independent copy</button><button id="export-scene">Export .luma bundle</button><button id="snapshot-scene">Export PNG snapshot</button><button id="reload-scene">Reload saved version</button><button id="scene-dimensions">Canvas & duration</button><button id="delete-scene">Delete scene</button></div>`);
  $('#duplicate-scene').onclick=async()=>{try{const s=await call('duplicate',{scene});state.scenes.push(s);dirty=false;await selectScene(s.id);$('#modal').close();}catch(e){toast(e.message);}};
  $('#export-scene').onclick=async()=>{if(dirty&&!await save())return;try{const path=await call('export_scene',{scene_id:scene.id});if(path)toast('Exported '+path);$('#modal').close();}catch(e){toast(e.message);}};
  $('#snapshot-scene').onclick=async()=>{try{const canvas=document.createElement('canvas');canvas.width=scene.width;canvas.height=scene.height;const r=new SceneRenderer(canvas,state.assets);r.setPlaying(false);r.setScene(scene);await r.ready();await Promise.all([...r.media.values()].map(m=>new Promise(resolve=>{if(m.complete||m.readyState>=2)return resolve();m.addEventListener(m.tagName==='VIDEO'?'loadeddata':'load',resolve,{once:true});m.addEventListener('error',resolve,{once:true});setTimeout(resolve,5000);})));await r.seekAndWait(renderer.time);const data=canvas.toDataURL('image/png');r.dispose();const path=await call('snapshot',{data});if(path)toast('Snapshot saved');$('#modal').close();}catch(e){toast(e.message);}};
  $('#reload-scene').onclick=async()=>{try{const current=await call('get',{scene_id:scene.id});state.scenes=state.scenes.map(s=>s.id===current.id?current:s);await selectScene(current.id);$('#modal').close();}catch(e){toast(e.message);}};
  $('#scene-dimensions').onclick=()=>{modal('Canvas & timing',`<label>Width <input id="canvas-width" type="number" value="${scene.width}" min="320" max="7680"></label><label>Height <input id="canvas-height" type="number" value="${scene.height}" min="240" max="4320"></label><label>Loop seconds <input id="canvas-duration" type="number" value="${scene.duration}" min="1" max="3600"></label><label>Background <input id="canvas-background" type="color" value="${scene.background}"></label><button class="primary" id="canvas-save">Apply</button>`);$('#canvas-save').onclick=async()=>{try{const candidate={...scene,width:Number($('#canvas-width').value),height:Number($('#canvas-height').value),duration:Number($('#canvas-duration').value),background:$('#canvas-background').value};await call('validate',{scene:candidate});checkpoint();scene=candidate;changed();renderScene();$('#modal').close();}catch(e){toast(e.message);}};};
  $('#delete-scene').onclick=async()=>{try{if(!await call('confirm',{message:`Delete “${scene.name}”? This also removes its monitor assignments.`}))return;await call('delete',{scene_id:scene.id});state.scenes=state.scenes.filter(s=>s.id!==scene.id);dirty=false;if(!state.scenes.length)state.scenes.push(await call('create'));await selectScene(state.scenes[0].id);$('#modal').close();}catch(e){toast(e.message);}};
};
$('#nav-agent').onclick=()=>{
  modal('An AI agent, in your studio',`<p>Connect any MCP-compatible agent to Luma using the local stdio server. Your agent can create scenes, import artwork, animate layers, and apply wallpapers. Saved changes appear live.</p><div class="eyebrow">MCP CLIENT CONFIGURATION</div><pre>${esc(JSON.stringify({mcpServers:{luma:{command:state.mcp.command,args:state.mcp.args,env:state.mcp.env}}},null,2))}</pre><button id="copy-mcp">Copy configuration</button><p>Start with: <strong>“Create a calm blue aurora wallpaper with drifting stars, and apply it to all my displays.”</strong></p><p>The MCP server runs when your client launches it. Image generation uses your agent’s own image tools; Luma provides the scene builder and renderer.</p>`);
  $('#copy-mcp').onclick=()=>call('clipboard',{text:JSON.stringify({mcpServers:{luma:state.mcp}},null,2)}).then(()=>toast('Configuration copied'));
};
$('#nav-settings').onclick=()=>{
  const s=state.settings;
  modal('Make yourself at home',`<p>${esc(state.desktop)} · ${esc(state.session.toUpperCase())} · ${state.monitors.length} displays</p><label>Frame rate <select id="settings-fps">${[15,30,60].map(n=>`<option ${n===s.fps?'selected':''}>${n}</option>`).join('')}</select></label><label><input type="checkbox" id="settings-fullscreen" ${s.pause_fullscreen?'checked':''}> Pause wallpapers while a fullscreen application is active</label><label><input type="checkbox" id="settings-battery" ${s.pause_battery?'checked':''}> Pause on battery power</label><label><input type="checkbox" id="settings-autostart" ${state.autostart?'checked':''}> Start in the tray when I sign in</label><label><input type="checkbox" id="settings-parallax" ${s.mouse_parallax!==false?'checked':''}> Move wallpaper with the mouse (parallax)</label><p>Playlist: selected scenes rotate on all assigned monitors.</p><div id="playlist-scenes">${state.scenes.map(scene=>`<label><input type="checkbox" value="${scene.id}" ${s.playlist.includes(scene.id)?'checked':''}> ${esc(scene.name)}</label>`).join('')}</div><label>Rotate every <input type="number" id="playlist-minutes" value="${s.playlist_minutes}" min="1" max="1440"> minutes</label><div class="row"><button class="primary" id="settings-save">Save preferences</button><button id="pause-desktop">${s.paused?'Resume':'Pause'} wallpapers</button><button id="stop-desktop">Stop wallpapers</button></div>`);
  $('#settings-save').onclick=async()=>{try{await call('settings',{patch:{fps:Number($('#settings-fps').value),pause_fullscreen:$('#settings-fullscreen').checked,pause_battery:$('#settings-battery').checked,mouse_parallax:$('#settings-parallax').checked,playlist:[...document.querySelectorAll('#playlist-scenes input:checked')].map(e=>e.value),playlist_minutes:Number($('#playlist-minutes').value)},autostart:$('#settings-autostart').checked});$('#modal').close();toast('Preferences saved');}catch(e){toast(e.message);}};
  $('#pause-desktop').onclick=async()=>{await call('settings',{patch:{paused:!s.paused}});$('#modal').close();};
  $('#stop-desktop').onclick=async()=>{await call('settings',{patch:{assignments:{}}});$('#modal').close();toast('Live wallpapers stopped');};
};
$('#nav-library').onclick=()=>{$('#modal').close();window.scrollTo({top:0,behavior:'smooth'});};
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();/* commit a field still being typed: its change event only fires on blur */document.activeElement?.blur?.();save();}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)){e.preventDefault();$(e.shiftKey?'#redo':'#undo').click();}});
let drag=null;
function previewRect(){
  const rect=$('#preview').getBoundingClientRect(), ratio=scene.width/scene.height;
  const width=Math.min(rect.width,rect.height*ratio), height=width/ratio;
  return {left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-height)/2,width,height};
}
$('#preview').addEventListener('pointerdown',e=>{const l=scene.layers.find(l=>l.id===selected);if((scene.world&&worldEditor.active)||!l||l.locked)return;const rect=previewRect();if(e.clientX<rect.left||e.clientX>rect.left+rect.width||e.clientY<rect.top||e.clientY>rect.top+rect.height)return;drag={id:l.id,px:e.clientX,py:e.clientY,x:l.x,y:l.y,moved:false};$('#preview').setPointerCapture(e.pointerId);});
$('#preview').addEventListener('pointermove',e=>{const rect=previewRect();renderer.pointer=state.settings.mouse_parallax===false?{x:0,y:0}:{x:(e.clientX-rect.left)/rect.width*2-1,y:(e.clientY-rect.top)/rect.height*2-1};if(drag){/* checkpoint on the first movement, so a plain click keeps the redo history */if(!drag.moved){checkpoint();drag.moved=true;}const l=scene.layers.find(l=>l.id===drag.id);l.x=Math.max(-200,Math.min(300,drag.x+(e.clientX-drag.px)/rect.width*100));l.y=Math.max(-200,Math.min(300,drag.y+(e.clientY-drag.py)/rect.height*100));changed();}else if(!renderer.playing)renderer.draw();});
$('#preview').addEventListener('pointerup',()=>{if(drag){drag=null;renderProperties();refreshHistory();}});
$('#preview').addEventListener('pointercancel',()=>{drag=null;});
async function poll(){
  if(polling||saving||manipulating)return;polling=true;
  try{
    const fresh=await call('bootstrap');const signature=JSON.stringify(fresh.scenes.map(s=>[s.id,s.revision]));
    state=fresh;
    if(signature!==lastSignature){
      const incoming=state.scenes.find(s=>s.id===scene.id);
      if(!dirty&&incoming){scene=clone(incoming);if(!scene.layers.some(l=>l.id===selected))selected=scene.layers.at(-1)?.id;renderScene();}
      else if(!dirty&&!incoming&&state.scenes.length){await selectScene(state.scenes[0].id);}
      else if(dirty&&(!incoming||incoming.revision!==scene.revision)){$('#save-state').textContent='External change · reload or save a copy';}
      renderCards();lastSignature=signature;
    }
    renderer.fps=state.settings.fps;if(state.settings.mouse_parallax===false){renderer.pointer={x:0,y:0};if(!renderer.playing)renderer.draw();}
    const monitors=JSON.stringify(state.monitors);
    if($('#monitor').dataset.monitors!==monitors){const previous=!$('#monitor').dataset.monitors&&state.settings.assignments.__span__?'span':$('#monitor').value;$('#monitor').innerHTML='<option value="all">Repeat on all displays</option><option value="span">Span all displays</option>'+state.monitors.map(m=>`<option value="${esc(m.name)}">${esc(m.name)} · ${m.width} × ${m.height}</option>`).join('');$('#monitor').value=[...$('#monitor').options].some(o=>o.value===previous)?previous:'all';$('#monitor').dataset.monitors=monitors;}
    const spanning=Boolean(state.settings.assignments.__span__);const count=spanning?state.monitors.length:Object.keys(state.settings.assignments).length;$('#footer-status').textContent=state.pause_reason?`Wallpapers paused · ${state.pause_reason}`:count?`${spanning?'Spanning':'Live on'} ${count} display${count===1?'':'s'} · ${state.settings.fps} fps`:'Ready to create · no wallpaper applied';
  }catch(e){console.error(e);}finally{polling=false;}
}
new QWebChannel(qt.webChannelTransport,async channel=>{
  bridge=channel.objects.bridge;window.luma={call,getScene:()=>clone(scene),renderer,worldEditor,selectScene};
  try{state=await call('bootstrap');renderer.assetBase=state.assets;$('#system-label').textContent=state.desktop+' / '+state.session.toUpperCase();if(!state.scenes.length)state.scenes.push(await call('create'));await selectScene(state.scenes.find(s=>s.id===state.initial_scene)?.id||state.scenes[0].id);await poll();setInterval(poll,1500);}catch(e){toast(e.message);}
});
