// Pick the frontmost 2D layer (Nezuko in Crimson Sakura).
const subject = luma.layers.filter(layer => layer.kind === '2d').at(-1);
if (subject) {
  luma.on('keydown', ({key}) => {
    switch (key.toLowerCase()) {
      case 'h': luma.set(subject, {visible: false}); break;
      case 'v': luma.set(subject, {visible: true}); break;
    }
  });
}
