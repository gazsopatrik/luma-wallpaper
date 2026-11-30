const shapes={box:'Box',sphere:'Sphere',torus:'Ring',knot:'Torus knot',plane:'Plane',cylinder:'Cylinder',cone:'Cone',icosahedron:'Crystal',model:'GLB model',point_light:'Point light',directional_light:'Sun light',spot_light:'Spot light'};
const clone=value=>JSON.parse(JSON.stringify(value));
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=selector=>document.querySelector(selector);
export class WorldEditor {
  constructor(context){
    this.c=context;this.active=false;this.editing=false;
    this.input=document.createElement('div');this.input.id='world-input';$('#scene-surface').append(this.input);
    this.input.oncontextmenu=e=>e.preventDefault();
    $('#tab-world').onclick=()=>{this.active=true;this.refresh();context.renderPanels();};
    $('#tab-overlays').onclick=()=>{this.active=false;this.refresh();context.renderPanels();};
    $('#world-camera').onclick=()=>this.cameraDialog();
    for(const button of document.querySelectorAll('[data-mode]'))button.onclick=()=>{this.editing=true;this.mode=button.dataset.mode;this.refresh();};
    const preview=document.createElement('button');preview.id='world-motion';preview.textContent='Edit 3D';preview.title='Toggle transform handles and camera navigation';$('#world-toolbar').prepend(preview);
    preview.onclick=()=>{this.editing=!this.editing;this.refresh();};
    this.mode='translate';
    context.renderer.onWorldReady=world=>this.bind(world);
  }
  get world(){return this.c.scene()?.world;}
  get renderer(){return this.c.renderer.world3d;}
  bind(renderer){
    renderer.enableEditor(this.input,{
      begin:()=>{this.c.checkpoint();this.c.setBusy(true);},
      transform:(id,pose)=>{
        const object=this.world?.objects.find(o=>o.id===id);if(!object)return;
        for(const key of ['position','rotation','scale'])object[key]=pose[key].map(v=>Math.max(key==='scale'?.001:-1000,Math.min(key==='scale'?100:1000,v)));
        this.c.markDirty();
      },
      end:()=>{this.c.setBusy(false);this.c.changed();this.renderProperties();},
      select:id=>{this.selected=id;this.editing=true;this.refresh();this.c.renderPanels();},
    });
  }
  refresh(){
    const scene=this.c.scene();const has=Boolean(scene?.world);
    if(this.sceneId!==scene?.id){this.sceneId=scene?.id;this.active=has;this.selected=null;this.editing=false;}
    if(this.selected&&!this.world?.objects.some(o=>o.id===this.selected))this.selected=null;
    $('#world-tabs').hidden=!has;$('#world-toolbar').hidden=!has;
    $('#inspector-heading').textContent=has&&this.active?'3D objects':has?'2D overlays':'Layers';
    $('#tab-world').classList.toggle('chosen',this.active);$('#tab-overlays').classList.toggle('chosen',!this.active);
    $('#world-motion').textContent=this.editing?'Preview motion':'Edit 3D';
    this.input.hidden=!(has&&this.active&&this.editing);
    this.renderer?.setEditing(has&&this.active&&this.editing);this.renderer?.select(this.selected);this.renderer?.setMode(this.mode);
    document.querySelectorAll('[data-mode]').forEach(button=>button.classList.toggle('chosen',this.editing&&button.dataset.mode===this.mode));
    this.c.renderer.draw();
  }
  renderList(){
    $('#layers').replaceChildren();
    for(const object of this.world.objects.filter(object=>this.c.matchesLayer(object.name))){
      const row=document.createElement('div');row.className=`layer ${object.id===this.selected?'selected':''} ${object.visible?'':'hidden'}`;
      row.innerHTML=`<span class="layer-icon">${object.type.includes('light')?'☼':'◇'}</span><span class="layer-name">${esc(object.name)}</span><button class="lock" title="Lock transform">${object.locked?'▣':'▫'}</button><button class="eye" title="Toggle visibility">${object.visible?'◉':'○'}</button>`;
      row.onclick=()=>{this.selected=object.id;this.editing=true;this.refresh();this.renderList();this.renderProperties();};
      for(const [selector,key]of [['.lock','locked'],['.eye','visible']])row.querySelector(selector).onclick=e=>{e.stopPropagation();this.c.checkpoint();object[key]=!object[key];this.c.changed();this.refresh();this.renderList();this.renderProperties();};
      $('#layers').append(row);
    }
    if(!this.world.objects.length)$('#layers').innerHTML='<p class="empty">Add a shape, a model, or a light.</p>';
  }
  renderProperties(){
    const object=this.world.objects.find(o=>o.id===this.selected);
    $('#layer-kind').textContent=object?.type.toUpperCase().replaceAll('_',' ')||'3D WORLD';
    if(!object){$('#properties').innerHTML='<p class="muted world-help">Select an object to edit its material and transform. In Edit 3D mode, right-drag to orbit, middle-drag to pan, and scroll to zoom. Use Camera & world to save a viewpoint.</p>';return;}
    const field=(key,label,type='number',min=-1000,max=1000,step=.1)=>{
      const value=key.split('.').reduce((value,key)=>value[key],object);
      return `<label class="prop"><span>${label}</span><input data-3d="${key}" type="${type}" ${type==='checkbox'?(value?'checked':''):`value="${esc(value)}"`} ${type==='number'?`min="${min}" max="${max}" step="${step}"`:''}></label>`;
    };
    const vector=(key,label,min=-1000,max=1000)=>`<div class="vector-label">${label}</div><div class="vector-fields">${['X','Y','Z'].map((axis,i)=>`<label>${axis}<input aria-label="${label} ${axis}" data-3d="${key}.${i}" type="number" min="${min}" max="${max}" step="any" value="${Number(object[key][i].toFixed(4))}"></label>`).join('')}</div>`;
    let html=field('name','Name','text')+vector('position','Position')+vector('rotation','Rotation · degrees')+vector('scale','Scale',.001,100)+field('color','Color','color');
    if(object.type.includes('light'))html+=field('intensity','Intensity','number',0,1000)+field('distance','Range','number',0,1000)+field('angle','Spot angle','number',1,89);
    else{
      if(object.type==='model')html+=`<button id="world-import-model">${object.asset?'Replace':'Import'} GLB…</button><p class="muted">${object.asset?'Embedded model attached':'No model attached'}</p>`+field('normalize_model','Fit to 2 units','checkbox')+field('override_material','Override materials','checkbox')+field('animation_clip','Animation clip (−1 off)','number',-1,1000,1)+field('animation_speed','Clip speed','number',0,5);
      html+=field('metalness','Metalness','number',0,1,.05)+field('roughness','Roughness','number',0,1,.05)+field('emissive','Emissive','color')+field('emissive_intensity','Emission','number',0,20,.1)+field('opacity','Opacity','number',0,1,.05)+field('wireframe','Wireframe','checkbox');
      html+=`<div class="layer-tools"><button id="world-texture">${object.texture?'Replace':'Add'} texture</button>${object.texture?'<button id="world-clear-texture">Clear texture</button>':''}</div>`;
    }
    html+=field('cast_shadow','Cast shadows','checkbox')+field('receive_shadow','Receive shadows','checkbox')+vector('spin','Spin · degrees / second')+field('float_amplitude','Float height','number',0,20)+field('float_period','Float period (s)','number',.1,300)+`<div class="layer-tools"><button id="world-keyframes">Keyframes</button><button id="world-duplicate">Duplicate</button><button id="world-delete">Delete</button></div>`;
    $('#properties').innerHTML=html;
    $('#properties').querySelectorAll('input,button').forEach(input=>input.disabled=object.locked);
    $('#properties').querySelectorAll('[data-3d]').forEach(input=>input.onchange=async()=>{
      if(!input.checkValidity()){input.reportValidity();return;}
      const candidate=clone(this.c.scene()),target=candidate.world.objects.find(o=>o.id===object.id),parts=input.dataset['3d'].split('.'),key=parts.pop();
      const parent=parts.reduce((value,key)=>value[key],target);parent[key]=input.type==='checkbox'?input.checked:input.type==='number'?Number(input.value):input.value;
      try{await this.c.call('validate',{scene:candidate});this.c.checkpoint();Object.assign(object,target);this.c.changed();this.refresh();this.renderList();}catch(error){this.c.toast(error.message);this.renderProperties();}
    });
    const imported=async action=>{try{const asset=await this.c.call(action);if(!asset)return;this.c.checkpoint();object[action==='import_model'?'asset':'texture']=asset.asset;this.c.changed();this.refresh();this.renderProperties();if(asset.animations?.length)this.c.toast('Animations: '+asset.animations.map((name,i)=>`${i}: ${name}`).join(', '));}catch(error){this.c.toast(error.message);}};
    if($('#world-import-model'))$('#world-import-model').onclick=()=>imported('import_model');
    if($('#world-texture'))$('#world-texture').onclick=()=>imported('import_texture');
    if($('#world-clear-texture'))$('#world-clear-texture').onclick=()=>{this.c.checkpoint();object.texture=null;this.c.changed();this.renderProperties();};
    $('#world-duplicate').onclick=()=>{if(this.world.objects.length>=128){this.c.toast('A scene supports up to 128 objects.');return;}this.c.checkpoint();const copy=clone(object);copy.id=crypto.randomUUID().replaceAll('-','');copy.name=copy.name.slice(0,94)+' copy';copy.position[0]=Math.min(1000,copy.position[0]+1);this.world.objects.push(copy);this.selected=copy.id;this.c.changed();this.refresh();this.c.renderPanels();};
    $('#world-delete').onclick=()=>{this.c.checkpoint();this.world.objects=this.world.objects.filter(o=>o.id!==object.id);this.selected=null;this.c.changed();this.refresh();this.c.renderPanels();};
    $('#world-keyframes').onclick=()=>this.keyframes(object);
  }
  add(){
    this.c.modal('Add a 3D object',`<p>Shapes use world units. GLB models can include textures, skeletal animation, and morph animation. Lights illuminate the whole scene.</p><div class="button-grid">${Object.entries(shapes).map(([type,name])=>`<button data-object-type="${type}">${type.includes('light')?'☼':'◇'} &nbsp; ${name}</button>`).join('')}</div>`);
    document.querySelectorAll('[data-object-type]').forEach(button=>button.onclick=async()=>{
      try{
        if(this.world.objects.length>=128)throw new Error('A scene supports up to 128 objects.');
        const object=await this.c.call('new_object',{type:button.dataset.objectType});
        if(object.type==='model'){const imported=await this.c.call('import_model');if(!imported)return;object.asset=imported.asset;object.name=imported.original_name.slice(0,100);}
        this.c.checkpoint();this.world.objects.push(object);this.selected=object.id;this.editing=true;this.c.changed();this.refresh();this.c.renderPanels();$('#modal').close();
      }catch(error){this.c.toast(error.message);}
    });
  }
  keyframes(object){
    this.c.modal('Animate in 3D',`<p>Tracks: x, y, z, rotation_x/y/z (degrees), scale_x/y/z, opacity. Times run from 0 to ${this.c.scene().duration} seconds. Switch to Preview motion to see the selected object animate.</p><textarea id="world-frames" spellcheck="false">${esc(JSON.stringify(object.keyframes,null,2))}</textarea><p>Example: {"y":[{"time":0,"value":1},{"time":10,"value":3},{"time":20,"value":1}]}</p><button class="primary" id="world-frames-save">Apply keyframes</button>`);
    $('#world-frames-save').onclick=async()=>{try{const frames=JSON.parse($('#world-frames').value),candidate=clone(this.c.scene());candidate.world.objects.find(o=>o.id===object.id).keyframes=frames;await this.c.call('validate',{scene:candidate});this.c.checkpoint();object.keyframes=frames;this.c.changed();$('#modal').close();}catch(error){this.c.toast(error.message);}};
  }
  cameraDialog(){
    const world=this.world;if(!world)return;
    const candidate=clone(world);
    const field=(path,label,min,max,step=.1,type='number')=>{const value=path.split('.').reduce((o,k)=>o[k],candidate);return `<label class="prop"><span>${label}</span><input data-world="${path}" type="${type}" ${type==='checkbox'?(value?'checked':''):`value="${esc(value)}"`} min="${min}" max="${max}" step="any"></label>`;};
    const vector=(path,label)=>`<div class="vector-label">${label}</div><div class="vector-fields">${['X','Y','Z'].map((axis,i)=>field(path+'.'+i,axis,-1000,1000)).join('')}</div>`;
    this.c.modal('Camera, light & atmosphere',`<p>Right-drag to orbit, middle-drag to pan, scroll to zoom in Edit 3D mode. Navigation changes the preview until you save the viewpoint.</p><div class="row"><button id="world-use-view">Use current view</button><button id="world-reset-view">Reset preview view</button></div><div class="world-settings-grid"><section>${vector('camera.position','Camera position')}${vector('camera.target','Look at')}${field('camera.fov','Field of view',10,120,1)}${field('camera.parallax','Mouse parallax',0,5)}${field('camera.orbit_speed','Orbit ° / second',-30,30)}</section><section>${field('ambient_color','Ambient sky',0,0,1,'color')}${field('ground_color','Ambient ground',0,0,1,'color')}${field('ambient_intensity','Ambient intensity',0,10)}${field('fog_color','Fog color',0,0,1,'color')}${field('fog_density','Fog density',0,.3,.005)}${field('exposure','Exposure',.1,4)}${field('bloom','Bloom',0,2)}${field('shadows','Shadows',0,0,1,'checkbox')}</section></div><p>Camera keyframes: x, y, z, target_x/y/z, fov. Timeline values override base fields.</p><textarea id="camera-frames" spellcheck="false">${esc(JSON.stringify(candidate.camera.keyframes,null,2))}</textarea><div class="row"><button class="primary" id="world-settings-save">Save camera & world</button></div>`);
    $('#world-use-view').onclick=()=>{const pose=this.renderer.cameraPose();for(const key of ['position','target'])pose[key].forEach((v,i)=>{$(`[data-world="camera.${key}.${i}"]`).value=v.toFixed(4);});$('[data-world="camera.fov"]').value=pose.fov;};
    $('#world-reset-view').onclick=()=>{this.renderer.resetCamera();this.c.renderer.draw();};
    $('#world-settings-save').onclick=async()=>{try{
      for(const input of document.querySelectorAll('[data-world]')){if(!input.checkValidity()){input.reportValidity();return;}const path=input.dataset.world.split('.'),key=path.pop();path.reduce((o,k)=>o[k],candidate)[key]=input.type==='checkbox'?input.checked:input.type==='color'?input.value:Number(input.value);}
      candidate.camera.keyframes=JSON.parse($('#camera-frames').value);
      await this.c.call('validate',{scene:{...this.c.scene(),world:candidate}});this.c.checkpoint();this.c.scene().world=candidate;this.c.changed();this.refresh();$('#modal').close();
    }catch(error){this.c.toast(error.message);}};
  }
}
