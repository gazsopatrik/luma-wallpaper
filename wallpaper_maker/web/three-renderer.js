import * as THREE from './vendor/three.module.js';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {OrbitControls} from './vendor/OrbitControls.js';
import {TransformControls} from './vendor/TransformControls.js';
import {EffectComposer} from './vendor/EffectComposer.js';
import {RenderPass} from './vendor/RenderPass.js';
import {UnrealBloomPass} from './vendor/UnrealBloomPass.js';
import {OutputPass} from './vendor/OutputPass.js';

const radians = THREE.MathUtils.degToRad;
const degrees = THREE.MathUtils.radToDeg;
const lightTypes = new Set(['point_light','directional_light','spot_light']);
function disposeTree(root) {
  const textures = new Set(), materials = new Set(), geometries = new Set(), skeletons = new Set();
  root.traverse(node => {
    if(node.geometry) geometries.add(node.geometry);
    if(node.skeleton) skeletons.add(node.skeleton);
    for(const material of (Array.isArray(node.material) ? node.material : [node.material])) if(material){
      materials.add(material);
      for(const value of Object.values(material)) if(value?.isTexture) textures.add(value);
    }
    node.shadow?.dispose();
  });
  textures.forEach(texture => {texture.image?.close?.();texture.dispose();});
  materials.forEach(material => material.dispose());geometries.forEach(geometry => geometry.dispose());
  skeletons.forEach(skeleton => skeleton.dispose());
}
function track(tracks, property, fallback, time) {
  const frames=tracks?.[property];if(!frames?.length)return fallback;
  if(time<=frames[0].time)return frames[0].value;
  for(let i=1;i<frames.length;i++)if(time<=frames[i].time){const a=frames[i-1],b=frames[i];return a.value+(b.value-a.value)*(time-a.time)/(b.time-a.time);}
  return frames.at(-1).value;
}

export class WorldRenderer {
  constructor(owner) {
    this.owner=owner;this.items=new Map();this.pending=new Set();this.errors=new Map();this.disposed=false;
    this.canvas=document.createElement('canvas');
    this.gpu=new THREE.WebGLRenderer({canvas:this.canvas,antialias:true,alpha:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
    this.gpu.setPixelRatio(1);this.gpu.shadowMap.type=THREE.PCFSoftShadowMap;
    this.gpu.toneMapping=THREE.ACESFilmicToneMapping;this.gpu.outputColorSpace=THREE.SRGBColorSpace;
    this.stage=new THREE.Scene();this.camera=new THREE.PerspectiveCamera(45,16/9,.05,2500);
    this.ambient=new THREE.HemisphereLight();this.stage.add(this.ambient);
    this.composer=new EffectComposer(this.gpu);this.composer.addPass(new RenderPass(this.stage,this.camera));
    this.bloom=new UnrealBloomPass(new THREE.Vector2(1,1),.3,.4,1);this.composer.addPass(this.bloom);
    this.output=new OutputPass();this.composer.addPass(this.output);
    this.gpu.domElement.addEventListener('webglcontextlost', e=>{e.preventDefault();if(!this.disposed)this.owner.onError?.('3D graphics context lost. Reopen the scene to recover.');});
    this.instances = new Map();
    this.target=new THREE.Vector3();this.raycaster=new THREE.Raycaster();
  }
  setScene(scene) {
    this.data=scene.world;this.scene=scene;
    const cameraStamp=JSON.stringify([scene.id,this.data.camera]);
    if(this.cameraStamp!==cameraStamp){this.cameraStamp=cameraStamp;this.inspecting=false;this.resetCamera();}
    this.stage.background=new THREE.Color(scene.background);
    this.stage.fog=this.data.fog_density>0?new THREE.FogExp2(this.data.fog_color,this.data.fog_density):null;
    this.ambient.color.set(this.data.ambient_color);this.ambient.groundColor.set(this.data.ground_color);this.ambient.intensity=this.data.ambient_intensity;
    this.gpu.toneMappingExposure=this.data.exposure;this.gpu.shadowMap.enabled=this.data.shadows;
    this.bloom.strength=this.data.bloom;
    const wanted=new Set(this.data.objects.map(object=>object.id));
    for(const [id,item] of this.items)if(!wanted.has(id)){this.remove(item);this.items.delete(id);}
    for(const object of this.data.objects){
      const signature=JSON.stringify([object.type,object.asset,object.texture,object.normalize_model,object.override_material]);
      let item=this.items.get(object.id);
      if(item?.signature!==signature){
        if(item)this.remove(item);
        this.errors.delete(object.id);
        item=this.create(object);item.signature=signature;this.items.set(object.id,item);this.stage.add(item.root);
      }
      item.data=object;this.materials(item);
    }
    this.select(this.selectedId);
  }
  create(data) {
    const root=new THREE.Group();root.userData.lumaId=data.id;
    const item={root,data,alive:true,materials:[],originalOpacity:new Map()};
    if(lightTypes.has(data.type)) {
      item.light=data.type==='point_light'?new THREE.PointLight():data.type==='spot_light'?new THREE.SpotLight():new THREE.DirectionalLight();
      root.add(item.light);
      if(item.light.target){item.light.target.position.set(0,0,-1);root.add(item.light.target);}
      item.light.shadow.mapSize.set(1024,1024);item.light.shadow.bias=-.0003;item.light.shadow.normalBias=.03;
      if(data.type==='directional_light')Object.assign(item.light.shadow.camera,{left:-15,right:15,top:15,bottom:-15,near:.1,far:100});
      return item;
    }
    const material=new THREE.MeshStandardMaterial({side:THREE.DoubleSide});
    item.material=material;
    if(data.type==='model'&&data.asset){
      const promise=new Promise((resolve,reject)=>{
        new GLTFLoader().load(this.owner.assetBase+data.asset, gltf=>{
          if(!item.alive||this.disposed){disposeTree(gltf.scene);resolve();return;}
          const model=gltf.scene;
          if(data.normalize_model){
            model.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(model);const center=bounds.getCenter(new THREE.Vector3());const size=bounds.getSize(new THREE.Vector3());
            const scale=2/Math.max(size.x,size.y,size.z,.001);
            // Normalize through a wrapper so GLB animation channels retain their local transforms.
            const normalizer=new THREE.Group();normalizer.scale.setScalar(scale);normalizer.position.copy(center).multiplyScalar(-scale);normalizer.add(model);root.add(normalizer);
          }else root.add(model);
          if(data.override_material){
            const original=new Set();model.traverse(mesh=>{if(mesh.isMesh){for(const m of(Array.isArray(mesh.material)?mesh.material:[mesh.material]))original.add(m);mesh.material=material;}});
            const textures=new Set();for(const m of original){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose();}textures.forEach(t=>{t.image?.close?.();t.dispose();});
          }
          item.clips=gltf.animations;item.mixer=new THREE.AnimationMixer(model);
          this.materials(item);this.owner.draw();resolve();
        },undefined,error=>reject(new Error(`Cannot load ${data.name}: ${error.message||'invalid or unsupported GLB'}`)));
      });
      this.watch(promise,item);
    }else{
      const geometries={box:()=>new THREE.BoxGeometry(2,2,2),sphere:()=>new THREE.SphereGeometry(1,40,24),torus:()=>new THREE.TorusGeometry(1,.27,20,80),knot:()=>new THREE.TorusKnotGeometry(.85,.26,120,20),plane:()=>new THREE.PlaneGeometry(2,2),cylinder:()=>new THREE.CylinderGeometry(1,1,2,48),cone:()=>new THREE.ConeGeometry(1,2,48),icosahedron:()=>new THREE.IcosahedronGeometry(1,0)};
      const mesh=new THREE.Mesh((geometries[data.type]||geometries.box)(),material);root.add(mesh);
      if(data.type==='model'){material.wireframe=true;material.color.set('#668877');}
    }
    if(data.texture&&!(data.type==='model'&&!data.override_material)){
      this.watch(new Promise((resolve,reject)=>{
        new THREE.TextureLoader().load(this.owner.assetBase+data.texture,texture=>{
          if(!item.alive||this.disposed){texture.dispose();resolve();return;}
          texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=Math.min(8,this.gpu.capabilities.getMaxAnisotropy());material.map=texture;material.needsUpdate=true;this.owner.draw();resolve();
        },undefined,()=>reject(new Error(`Cannot decode texture for ${data.name}`)));
      }),item);
    }
    return item;
  }
  watch(promise,item){
    const task=promise.catch(error=>{if(item.alive&&!this.disposed){this.errors.set(item.data.id,error.message);this.owner.onError?.(error.message);}}).finally(()=>{this.pending.delete(task);if(!this.disposed)this.owner.draw();});
    this.pending.add(task);
  }
  async ready(){await Promise.all([...this.pending]);if(this.errors.size)throw new Error([...this.errors.values()].join('\n'));}
  materials(item){
    const d=item.data;
    item.root.visible=d.visible;
    if(item.light){Object.assign(item.light,{intensity:d.intensity,castShadow:d.cast_shadow});item.light.color.set(d.color);if('distance'in item.light)item.light.distance=d.distance;if('angle'in item.light)item.light.angle=radians(d.angle);return;}
    const m=item.material;
    Object.assign(m,{metalness:d.metalness,roughness:d.roughness,emissiveIntensity:d.emissive_intensity,wireframe:d.wireframe||(d.type==='model'&&!d.asset)});
    m.color.set(d.color);m.emissive.set(d.emissive);
    item.root.traverse(node=>{if(node.isMesh){node.castShadow=d.cast_shadow;node.receiveShadow=d.receive_shadow;for(const material of(Array.isArray(node.material)?node.material:[node.material]))if(!item.originalOpacity.has(material))item.originalOpacity.set(material,{opacity:material.opacity,transparent:material.transparent,depthWrite:material.depthWrite});}});
    if(item.mixer&&item.clipIndex!==d.animation_clip){
      item.mixer.stopAllAction();item.clipIndex=d.animation_clip;
      if(d.animation_clip>=0&&item.clips[d.animation_clip])item.mixer.clipAction(item.clips[d.animation_clip]).play();
    }
  }
  remove(item){item.alive=false;if(this.transform?.object===item.root)this.transform.detach();item.mixer?.stopAllAction();item.mixer?.uncacheRoot(item.mixer.getRoot());this.stage.remove(item.root);disposeTree(item.root);item.material?.dispose();this.errors.delete(item.data.id);}
  resetCamera(){
    if(!this.data)return;const c=this.data.camera;this.inspecting=false;
    this.camera.position.fromArray(c.position);this.target.fromArray(c.target);this.camera.fov=c.fov;this.camera.lookAt(this.target);this.camera.updateProjectionMatrix();
    if(this.orbit){this.orbit.target.copy(this.target);this.orbit.update();}
  }
  cameraPose(){return {position:this.camera.position.toArray(),target:(this.orbit?.target||this.target).toArray(),fov:this.camera.fov};}
  spawnInstance(id, source) {
    const original = this.items.get(source);
    if (!original) return;
    const root = original.root.clone();
    root.userData.lumaId = id;
    const material = original.material.clone();
    root.traverse(node => { if (node.isMesh) node.material = material; });
    this.instances.set(id,{root,material,original,data:original.data});
    this.stage.add(root);
  }
  dropInstance(id) {
    const item = this.instances.get(id);
    if (!item) return;
    this.stage.remove(item.root);
    item.material.dispose();
    this.instances.delete(id);
  }
  pick(x,y) {
    const roots = [...this.items.values(),...this.instances.values()].filter(item=>item.root.visible).map(item=>item.root);
    this.raycaster.setFromCamera(new THREE.Vector2(x*2-1,1-y*2),this.camera);
    let mesh = this.raycaster.intersectObjects(roots,true)[0]?.object;
    while (mesh && !mesh.userData.lumaId) mesh = mesh.parent;
    return mesh?.userData.lumaId ?? null;
  }
  frame(time,loopTime,pointer,width,height){
    if(this.disposed)return this.canvas;
    const factor=Math.min(1,2560/Math.max(width,height));width=Math.max(1,Math.round(width*factor));height=Math.max(1,Math.round(height*factor));
    if(this.canvas.width!==width||this.canvas.height!==height){this.gpu.setSize(width,height,false);this.composer.setSize(width,height);}
    this.camera.aspect=width/height;
    if(!this.inspecting){
      const c=this.data.camera,p=c.position,target=c.target;
      this.target.set(...['target_x','target_y','target_z'].map((k,i)=>track(c.keyframes,k,target[i],loopTime)));
      this.camera.position.set(...['x','y','z'].map((k,i)=>track(c.keyframes,k,p[i],loopTime)));
      if(c.orbit_speed)this.camera.position.sub(this.target).applyAxisAngle(new THREE.Vector3(0,1,0),radians(c.orbit_speed*time)).add(this.target);
      if(!this.editing){this.camera.position.x+=pointer.x*c.parallax;this.camera.position.y-=pointer.y*c.parallax;}
      this.camera.fov=track(c.keyframes,'fov',c.fov,loopTime);this.camera.lookAt(this.target);
      if(this.orbit)this.orbit.target.copy(this.target);
    }
    this.camera.updateProjectionMatrix();
    for(const item of this.items.values()){
      const d=item.data;
      if(this.transform?.dragging&&this.transform.object===item.root)continue;
      const editingSelected=this.editing&&this.selectedId===d.id;
      item.root.position.set(...['x','y','z'].map((k,i)=>track(d.keyframes,k,d.position[i],loopTime)));
      item.root.rotation.set(...['rotation_x','rotation_y','rotation_z'].map((k,i)=>radians(track(d.keyframes,k,d.rotation[i],loopTime)+(editingSelected?0:d.spin[i]*time))));
      item.root.scale.set(...['scale_x','scale_y','scale_z'].map((k,i)=>track(d.keyframes,k,d.scale[i],loopTime)));
      if(!editingSelected)item.root.position.y+=Math.sin(time*2*Math.PI/d.float_period)*d.float_amplitude;
      // Selected objects show their base pose while editing so gizmo changes do not bake procedural motion into the document.
      if(editingSelected){item.root.position.fromArray(d.position);item.root.rotation.set(...d.rotation.map(radians));item.root.scale.fromArray(d.scale);}
      const patch = this.owner.scripting?.worker && this.owner.scripting.overrides.get('3d/' + d.id);
      item.root.visible = patch?.visible ?? d.visible;
      if (patch) for (const axis of ['x','y','z']) {
        if (patch[axis] !== undefined) item.root.position[axis] = patch[axis];
        if (patch['rotation_'+axis] !== undefined) item.root.rotation[axis] = radians(patch['rotation_'+axis]);
        if (patch['scale_'+axis] !== undefined) item.root.scale[axis] = patch['scale_'+axis];
      }
      const opacity=patch?.opacity ?? track(d.keyframes,'opacity',d.opacity,loopTime);
      // Fade on top of each material's own blending: alpha-blended GLB materials (foliage, glass, hair) stay transparent at full object opacity.
      for(const [material,base]of item.originalOpacity){const alpha=base.opacity*opacity,transparent=base.transparent||opacity<1;if(material.transparent!==transparent){material.transparent=transparent;material.needsUpdate=true;}material.opacity=alpha;material.depthWrite=opacity<1?false:base.depthWrite;}
      item.mixer?.setTime(time*d.animation_speed);
    }
    for (const [id,{root,data,material,original}] of this.instances) {
      const patch = this.owner.scripting?.overrides.get(id) || {};
      if (material.map !== original.material.map) {
        material.map = original.material.map;
        material.needsUpdate = true;
      }
      root.visible = patch.visible ?? data.visible;
      for (const [i,axis] of ['x','y','z'].entries()) {
        root.position[axis] = patch[axis] ?? data.position[i];
        root.rotation[axis] = radians(patch['rotation_'+axis] ?? data.rotation[i]);
        root.scale[axis] = patch['scale_'+axis] ?? data.scale[i];
      }
      material.opacity = patch.opacity ?? data.opacity;
      if (material.transparent !== (material.opacity < 1)) {
        material.transparent = material.opacity < 1;
        material.needsUpdate = true;
      }
      material.depthWrite = !material.transparent;
    }
    this.stage.updateMatrixWorld(true);
    if(this.data.bloom>0)this.composer.render();else this.gpu.render(this.stage,this.camera);
    return this.canvas;
  }
  enableEditor(element,callbacks){
    if(this.orbit)return;
    this.callbacks=callbacks;this.element=element;
    this.orbit=new OrbitControls(this.camera,element);this.orbit.target.copy(this.target);this.orbit.enableDamping=false;
    this.orbit.mouseButtons={LEFT:null,MIDDLE:THREE.MOUSE.PAN,RIGHT:THREE.MOUSE.ROTATE};this.orbit.minDistance=.1;this.orbit.maxDistance=1000;
    this.orbit.addEventListener('start',()=>{this.inspecting=true;});
    this.orbit.addEventListener('change',()=>{if(this.inspecting)this.owner.draw();});
    this.transform=new TransformControls(this.camera,element);this.transform.setSize(.8);this.stage.add(this.transform.getHelper());
    this.transform.addEventListener('dragging-changed',event=>{this.orbit.enabled=!event.value&&this.editing;if(event.value)callbacks.begin();else callbacks.end();});
    this.transform.addEventListener('objectChange',()=>{
      const object=this.transform.object;if(!object)return;
      callbacks.transform(object.userData.lumaId,{position:object.position.toArray(),rotation:[object.rotation.x,object.rotation.y,object.rotation.z].map(degrees),scale:object.scale.toArray()});this.owner.draw();
    });
    this.pointerDown=e=>{this.down={x:e.clientX,y:e.clientY};};
    this.pointerUp=e=>{
      if(!this.editing||e.button!==0||this.transform.axis||!this.down||Math.hypot(e.clientX-this.down.x,e.clientY-this.down.y)>4)return;
      const rect=element.getBoundingClientRect();
      const id=this.pick((e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);
      if (this.items.has(id)) callbacks.select(id);
    };
    element.addEventListener('pointerdown',this.pointerDown);element.addEventListener('pointerup',this.pointerUp);
  }
  setEditing(value){this.editing=value;if(this.orbit)this.orbit.enabled=value;this.select(this.selectedId);}
  select(id){this.selectedId=id;const item=this.items.get(id);if(this.transform){if(this.editing&&item&&!item.data.locked&&item.data.visible)this.transform.attach(item.root);else this.transform.detach();}}
  setMode(mode){this.transform?.setMode(mode);}
  dispose(){
    if(this.disposed)return;this.disposed=true;
    this.orbit?.dispose();this.transform?.dispose();
    this.element?.removeEventListener('pointerdown',this.pointerDown);this.element?.removeEventListener('pointerup',this.pointerUp);
    for(const id of this.instances.keys())this.dropInstance(id);
    for(const item of this.items.values())this.remove(item);this.items.clear();
    this.bloom.dispose();this.output.dispose();this.composer.dispose();this.gpu.dispose();this.gpu.forceContextLoss();
  }
}
window.WorldRenderer=WorldRenderer;
