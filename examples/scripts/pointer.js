const subject = luma.layers.filter(layer => layer.kind === '2d').at(-1);
if (subject) {
  luma.on('pointermove', ({x, y}) => {
    luma.set(subject, {x: 50 + (x - 0.5) * 8, y: 50 + (y - 0.5) * 5});
  });
  luma.on('pointerdown', () => luma.set(subject, {opacity: 0.5}));
  luma.on('pointerup', () => luma.clear(subject, 'opacity'));
}
