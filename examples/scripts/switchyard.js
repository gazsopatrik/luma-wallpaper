// Switchyard 04 · tabletop sorting line. All distances are in world units.
const parts = new Map(luma.layers.map(layer => [layer.id.split('/')[1],layer]));
const cargo = Array.from({length:5}, (_,i) => ({
  box:parts.get('crate-'+i), band:parts.get('band-'+i),
  distance:i*2.35, side:false, crossed:false, delivered:false,
}));
let running = true, divert = luma.controls.route === 'Side bay', fast = false;
let pace = luma.controls.pace ?? 1;
const scanning = new Set();
for (const unit of cargo) {
  luma.trigger(unit.box,{x:[-3.45,-2.35],y:[1,2],z:[-.5,.5]},({type,layer}) => {
    if (type === 'enter') scanning.add(layer.id); else scanning.delete(layer.id);
  });
}
// A packed spare on the loading apron is a two-mesh prefab.
const kit = luma.prefab([parts.get('crate-0'),parts.get('band-0')]);
let spare;
function toggleSpare() {
  if (spare) { spare.remove(); spare = null; }
  else spare = kit.spawn(2,-.99,2.1);
  console.log(spare?'Staged spare crate':'Cleared staging area');
}
luma.on('control',({key,value}) => {
  if (key === 'pace') pace = value;
  if (key === 'route') divert = value === 'Side bay';
  if (key === 'ink') luma.set(parts.get('counter'),{color:value});
  dirty = true;
});
let phase = 0, shipped = 0, sorted = 0, dirty = true;

function command(index) {
  if (index === 0) running = !running;
  if (index === 1) divert = !divert;
  if (index === 2) fast = !fast;
  dirty = true;
}
luma.on('keydown', ({key,repeat}) => {
  if (repeat) return;
  if (key.toLowerCase() === 'b') toggleSpare();
  const index = ['p','d','s'].indexOf(key.toLowerCase());
  if (index >= 0) command(index);
});
luma.on('pointerdown', ({x,y,button,target}) => {
  if (button !== 0) return;
  if (y < .862 || y > .948) {
    if (target === '3d/vane' || target === '3d/side-hood') {
      command(1);
      console.log('Diverter → '+(divert?'side bay':'main bay'));
    }
    if (target === '3d/feed-hood') toggleSpare();
    return;
  }
  for (const [i,cx] of [.26,.5,.74].entries())
    if (Math.abs(x-cx) < .113) command(i);
});

function display() {
  const values = [running?'RUNNING':'STOPPED',divert?'SIDE BAY':'MAIN BAY',fast?'DOUBLE':'NORMAL'];
  for (const [i,label] of ['P   •   LINE','D   •   ROUTE','S   •   SPEED'].entries())
    luma.set(parts.get('key-'+i),{text:label+'   /   '+values[i]});
  luma.set(parts.get('counter'),{text:'MAIN   '+String(shipped).padStart(3,'0')+'      /      SIDE   '+String(sorted).padStart(3,'0')});
  luma.set(parts.get('vane'),{rotation_y:divert?45:0});
  luma.set(parts.get('lamp-run'),{visible:running});
  dirty = false;
}

function advance(dt) {
  const speed = pace*(fast ? 3.2 : 1.6);
  phase += dt*speed;
  for (const unit of cargo) {
    unit.distance += dt*speed;
    // The diverter latches per crate as it crosses the junction.
    if (!unit.crossed && unit.distance >= 6) {
      unit.side = divert;
      unit.crossed = true;
    }
    const length = unit.side ? 10 : 12;
    if (!unit.delivered && unit.distance >= length) {
      if (unit.side) sorted++; else shipped++;
      unit.delivered = true;
      dirty = true;
    }
    if (unit.distance >= 12) {
      unit.distance -= 12;
      unit.side = unit.crossed = unit.delivered = false;
    }
    const x = unit.side ? 0 : -6 + unit.distance;
    const z = unit.side ? -(unit.distance-6) : 0;
    for (const mesh of [unit.box,unit.band]) luma.set(mesh,{x,z,visible:!unit.delivered});
  }
  for (let i=0;i<12;i++)
    luma.set(parts.get('cleat-'+i),{x:-6 + (i + phase%1)});
  for (let i=0;i<4;i++)
    luma.set(parts.get('side-cleat-'+i),{z:-(i + phase%1)});
  const load = scanning.size > 0;
  luma.set(parts.get('scanner'),{y:load?1.98:2.27});
  luma.set(parts.get('scan-light'),{y:load?1.85:2.14});
}
luma.on('start', () => {
  for (const x of [26,50,74]) {
    const panel = luma.add('rect',{x,y:90.5,width:22.6,height:8.6,color:'#203d43'});
    luma.order(panel,0);
  }
  luma.set(parts.get('counter'),{color:luma.controls.ink ?? '#d7e8d9'});
  advance(0);
  display();
});
luma.on('tick', ({delta}) => {
  if (running) advance(Math.min(delta,.15));
  if (dirty) display();
});
