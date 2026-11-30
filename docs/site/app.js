const views = {
  layers: {
    src: 'images/editor-transform.png', width: 1571, height: 1125,
    alt: 'Luma Editor with transform handles around Nezuko’s character layer',
    caption: 'Move, scale, or rotate the character on the canvas while the forest stays in place.'
  },
  keyframes: {
    src: 'images/editor-keyframes.png', width: 1571, height: 1125,
    alt: 'Crimson Sakura in Luma with a foreground petal selected and pink keyframe markers across the timeline',
    caption: 'Select a petal to see its keyframes and jump to a moment in the animation.'
  },
  palette: {
    src: 'images/wallpaper-palette.png', width: 1571, height: 1125,
    alt: 'Luma Appearance preferences showing Wallpaper based, Stock, and Custom modes and a per-wallpaper palette control',
    caption: 'Use colors sampled from the active wallpaper, choose the original Luma colors, or save your own palette.'
  },
  three: {
    src: 'studio-3d.png', width: 1440, height: 960,
    alt: 'Orbital garden in the 3D editor, with a floating sculpture, lights, shadows, and editable objects',
    caption: 'Build with real geometry, editable lighting, shadows, materials, and camera motion.'
  },
  desktop: {
    src: 'images/crimson-sakura-desktop.png', width: 2558, height: 1439,
    alt: 'Crimson Sakura live wallpaper on a Zorin Linux desktop with Luma open',
    caption: 'An animated scene on a real desktop. Close the editor and let the atmosphere stay.'
  }
};
const tabs = [...document.querySelectorAll('[data-view]')];
const galleryImage = document.querySelector('#gallery-image');
const panel = document.querySelector('#gallery-panel');
function selectView(tab) {
  const view=views[tab.dataset.view];
  for(const item of tabs){const selected=item===tab;item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;}
  galleryImage.width = view.width;
  galleryImage.height = view.height;
  galleryImage.alt = view.alt;
  galleryImage.src = view.src;
  document.querySelector('#gallery-caption').textContent=view.caption;
  panel.setAttribute('aria-labelledby',tab.id);
}
for(const tab of tabs){
  tab.addEventListener('click',()=>selectView(tab));
  tab.addEventListener('keydown',event=>{
    let index=tabs.indexOf(tab);
    if(event.key==='ArrowRight')index=(index+1)%tabs.length;
    else if(event.key==='ArrowLeft')index=(index+tabs.length-1)%tabs.length;
    else if(event.key==='Home')index=0;
    else if(event.key==='End')index=tabs.length-1;
    else return;
    event.preventDefault();selectView(tabs[index]);tabs[index].focus();
  });
}
const dialog=document.querySelector('#image-dialog');
document.querySelector('#expand-image').addEventListener('click',()=>{
  const expanded=document.querySelector('#expanded-image');expanded.src=galleryImage.src;expanded.alt=galleryImage.alt;dialog.showModal();
});
document.querySelector('#close-image').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
let statusTimer;
for(const button of document.querySelectorAll('[data-copy]'))button.addEventListener('click',async()=>{
  const source=document.getElementById(button.dataset.copy);const status=document.querySelector('#copy-status');
  try{await navigator.clipboard.writeText(source.textContent.trim());status.textContent='Copied to clipboard.';}
  catch{const range=document.createRange();range.selectNodeContents(source);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);status.textContent='Text selected. Press Ctrl+C (or Command+C) to copy.';}
  clearTimeout(statusTimer);statusTimer=setTimeout(()=>{status.textContent='';},4000);
});

// Decorative motion is independent of the cursor and never receives input.
const petalField=document.querySelector('#petal-field');
const petalToggle=document.querySelector('#petal-toggle');
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
let petalsPaused=false;
try{petalsPaused=localStorage.getItem('luma-petals-paused')==='true';}catch{}
let seed=291126;
const petalRandom=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
for(let i=0;i<24;i++){
  const petal=document.createElement('span');petal.className='sakura-petal';
  const values={'--left':`${petalRandom()*100}%`,'--size':`${21+petalRandom()*25}px`,'--duration':`${20+petalRandom()*18}s`,'--delay':`${-petalRandom()*40}s`,'--turn':`${petalRandom()*360}deg`,'--opacity':`${.22+petalRandom()*.3}`,'--sway':`${-50+petalRandom()*100}px`,'--drift':`${-110+petalRandom()*220}px`};
  for(const [key,value] of Object.entries(values))petal.style.setProperty(key,value);
  petalField.append(petal);
}
function updatePetals(){
  const reduced=reducedMotion.matches;
  petalField.classList.toggle('is-paused',petalsPaused||reduced);
  petalField.classList.toggle('is-suspended',document.hidden);
  petalToggle.hidden=false;petalToggle.disabled=reduced;
  petalToggle.setAttribute('aria-pressed',String(petalsPaused||reduced));
  petalToggle.textContent=reduced?'Motion reduced':petalsPaused?'Resume petals':'Pause petals';
  petalToggle.title=reduced?'Follows your device’s reduced-motion preference':'Pause or resume the falling cherry-blossom petals';
}
petalToggle.addEventListener('click',()=>{petalsPaused=!petalsPaused;try{localStorage.setItem('luma-petals-paused',String(petalsPaused));}catch{}updatePetals();});
reducedMotion.addEventListener('change',updatePetals);
document.addEventListener('visibilitychange',updatePetals);
updatePetals();
