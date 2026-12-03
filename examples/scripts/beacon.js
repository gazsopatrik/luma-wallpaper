// Use a 3D mesh, or the frontmost overlay in a 2D scene.
const beacon = luma.layers.find(layer => layer.kind === '3d') || luma.layers.at(-1);
if (beacon) {
  let bright = false;
  luma.every(1.5, () => {
    bright = !bright;
    luma.set(beacon, {opacity: bright ? 1 : 0.35});
  });
  luma.on('keydown', ({key}) => {
    if (key === 'h') luma.set(beacon, {visible: false});
    if (key === 'v') luma.clear(beacon, 'visible');
  });
}
