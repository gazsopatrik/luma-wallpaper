// Pick a 2D layer near the front of the scene.
const subject = luma.layers.filter(layer => layer.kind === '2d').at(-1);
if (subject) luma.on('tick', ({loopTime}) => {
  luma.set(subject, {scale: 1 + 0.03 * Math.sin(loopTime * Math.PI / 2)});
});
