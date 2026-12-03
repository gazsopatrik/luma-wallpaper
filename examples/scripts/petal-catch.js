// Catch falling petals. Move the basket with the pointer or arrow keys.
const basket = luma.add('rect', {x:50, y:88, width:13, height:1.6, color:'#ffe0ae'});
const scoreLabel = luma.add('text', {x:50, y:12, font_size:52, color:'#fff2dd'});
const hint = luma.add('text', {x:50, y:19, font_size:26, color:'#f7bfcd'});
const petals = [];
let score, lives, nextPetal;

function placeBasket(x) {
  luma.set(basket, {x:Math.min(93.5, Math.max(6.5,x))});
}

function updateScore() {
  luma.set(scoreLabel, {text:'Petal Catch   ·   ' + score + ' caught   ·   ' + lives + ' lives'});
}

function reset() {
  while (petals.length) luma.remove(petals.pop());
  score = 0;
  lives = 3;
  nextPetal = .2;
  placeBasket(50);
  luma.set(hint, {text:'Move with the pointer or ← →'});
  updateScore();
}

luma.on('start', reset);
luma.on('pointermove', ({x}) => { if (lives) placeBasket(x*100); });
luma.on('keydown', ({key}) => {
  if (!lives && key.toLowerCase() === 'r') reset();
  else if (lives && key === 'ArrowLeft') placeBasket(luma.get(basket,'x') - 5);
  else if (lives && key === 'ArrowRight') placeBasket(luma.get(basket,'x') + 5);
});
luma.on('pointerdown', () => { if (!lives) reset(); });
luma.on('tick', ({delta}) => {
  if (!lives) return;
  const dt = Math.min(delta,.12);
  nextPetal -= dt;
  if (nextPetal <= 0) {
    const petal = luma.add('ellipse', {x:5 + Math.random()*90, y:23, width:1.6, height:2.5,
      rotation:25, color:Math.random() < .5 ? '#ffadc9' : '#f687ab'});
    petals.push(petal);
    nextPetal = Math.max(.55,1.3 - score*.025);
  }
  for (let i = petals.length - 1; i >= 0; i--) {
    const petal = petals[i];
    luma.move(petal, 0, dt*Math.min(32,18 + score*.5));
    const caught = luma.overlaps(petal,basket);
    if (!caught && luma.get(petal,'y') < 96) continue;
    if (caught) score++; else lives--;
    luma.remove(petal);
    petals.splice(i,1);
    updateScore();
    if (!lives) {
      luma.set(hint, {text:'Game over   ·   Press R to play again'});
      break;
    }
  }
});
