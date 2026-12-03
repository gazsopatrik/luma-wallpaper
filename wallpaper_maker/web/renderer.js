import {mediaSize} from './scene-geometry.js';
/* Shared deterministic canvas renderer for the studio and desktop windows. */
class SceneRenderer {
  constructor(canvas, assetBase = '') {
    this.canvas = canvas; this.ctx = canvas.getContext('2d', {alpha: false});
    this.assetBase = assetBase; this.media = new Map(); this.pointer = {x: 0, y: 0};
    this.time = 0; this.playing = true; this.fps = 30; this.last = 0; this.disposed = false;
    this.frame = this.frame.bind(this); this.raf = requestAnimationFrame(this.frame);
  }
  setScene(scene) {
    if(this.disposed)return;
    this.scene = scene;
    this.worldError=null;
    if(scene.world){
      try {if(!this.world3d)this.world3d=new window.WorldRenderer(this);this.world3d.setScene(scene);this.onWorldReady?.(this.world3d);}
      catch(error){this.onError?.('3D renderer: '+error.message);this.worldError=error.message;}
    } else if(this.world3d){this.world3d.dispose();this.world3d=null;}
    const used = new Set(scene.layers.map(l => l.asset).filter(Boolean));
    for (const [key, media] of this.media) if (!used.has(key)) {
      if (media.tagName === 'VIDEO') { media.pause(); media.removeAttribute('src'); media.load(); }
      this.media.delete(key);
    }
    for (const layer of scene.layers) if (layer.asset && !this.media.has(layer.asset)) {
      const media = document.createElement(layer.type === 'video' ? 'video' : 'img');
      media.onerror = () => { this.onError?.(`Could not decode ${layer.name}. Try PNG/JPG or VP9 WebM.`); };
      if (layer.type === 'video') {
        media.loop = true; media.muted = true; media.playsInline = true;
        media.onloadeddata = () => { this.draw(); if (this.playing) media.play().catch(() => {}); };
      } else media.onload = () => this.draw();
      media.src = this.assetBase + layer.asset; this.media.set(layer.asset, media);
    }
    this.draw();
  }
  setPlaying(playing) {
    this.playing = playing;
    if (playing) this.showLoopEnd = false;
    for (const media of this.media.values()) if (media.tagName === 'VIDEO') {
      if (playing) media.play().catch(() => {}); else media.pause();
    }
  }
  get loopTime() {
    const duration = this.scene?.duration || 20;
    return this.showLoopEnd && this.time === duration ? duration : this.time % duration;
  }
  seek(time, showLoopEnd = false) {
    this.time = time;
    this.showLoopEnd = showLoopEnd;
    for (const media of this.media.values()) if (media.tagName === 'VIDEO' && Number.isFinite(media.duration)) media.currentTime = time % media.duration;
    this.draw();
  }
  async seekAndWait(time, showLoopEnd = false) {
    this.showLoopEnd = showLoopEnd;
    await this.world3d?.ready();
    const pending = [];
    for (const media of this.media.values()) if (media.tagName === 'VIDEO' && Number.isFinite(media.duration)) {
      const target = time % media.duration;
      if (Math.abs(media.currentTime - target) > .01) pending.push(new Promise(resolve => {
        media.addEventListener('seeked', resolve, {once: true});
        setTimeout(resolve, 3000);
        media.currentTime = target;
      }));
    }
    this.time = time;
    await Promise.all(pending);
    this.draw();
  }
  async ready(){
    if(this.worldError)throw new Error(this.worldError);
    await this.world3d?.ready();
  }
  frame(now) {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    // rAF timestamps jitter around the display refresh; a strict comparison
    // drops alternate frames (60 fps ran at ~40). Allow a 2 ms tolerance and
    // keep the remainder so the average rate matches the setting.
    const interval = 1000 / this.fps, elapsed = now - this.last;
    if (this.last && elapsed < interval - 2) return;
    const dt = Math.min((this.last ? elapsed : 0) / 1000, .15);
    this.last = this.last && elapsed < interval * 2 ? now - Math.max(0, elapsed - interval) : now;
    if (this.playing) { this.time += dt; this.scripting?.tick(dt); this.draw(); this.onTime?.(this.time % (this.scene?.duration || 20)); }
  }
  dispose() {
    this.scripting?.stop();
    this.disposed = true; cancelAnimationFrame(this.raf);
    for (const media of this.media.values()) if (media.tagName === 'VIDEO') {media.pause();media.removeAttribute('src');media.load();}
    this.media.clear();
    this.world3d?.dispose();this.world3d=null;
  }
  value(layer, prop, t) {
    const frames = layer.keyframes?.[prop];
    if (!frames?.length) return layer[prop];
    if (t <= frames[0].time) return frames[0].value;
    for (let i = 1; i < frames.length; i++) if (t <= frames[i].time) {
      const a = frames[i - 1], b = frames[i], p = (t - a.time) / (b.time - a.time);
      return a.value + (b.value - a.value) * p;
    }
    return frames.at(-1).value;
  }
  draw() {
    if (!this.scene || this.disposed) return;
    const c = this.ctx, {width: w, height: h} = this.scene;
    c.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.filter = 'none';
    c.fillStyle = this.scene.background; c.fillRect(0, 0, w, h);
    const t = this.loopTime;
    if(this.world3d){
      const frame=this.world3d.frame(this.time,t,this.pointer,this.canvas.width,this.canvas.height);
      c.drawImage(frame,0,0,w,h);
    }
    for (const layer of this.scripting?.drawLayers ?? this.scene.layers) {
      const patch = this.scripting?.worker && this.scripting.overrides.get(layer.runtimeId || '2d/' + layer.id);
      if (!(patch?.visible ?? layer.visible)) continue;
      c.save();
      c.globalAlpha = patch?.opacity ?? this.value(layer, 'opacity', t); c.globalCompositeOperation = layer.blend;
      if (layer.blur) c.filter = `blur(${layer.blur}px)`;
      c.translate((patch?.x ?? this.value(layer, 'x', t)) / 100 * w + this.pointer.x * layer.parallax, (patch?.y ?? this.value(layer, 'y', t)) / 100 * h + this.pointer.y * layer.parallax);
      c.rotate((patch?.rotation ?? this.value(layer, 'rotation', t)) * Math.PI / 180);
      const scale = patch?.scale ?? this.value(layer, 'scale', t); c.scale(scale, scale);
      this.layer(c, patch ? {...layer,...patch} : layer, w, h, this.time * layer.speed); c.restore();
    }
  }
  layer(c, l, w, h, t) {
    if (l.type === 'rect' || l.type === 'ellipse' || l.type === 'sprite') {
      const width = w * l.width / 100, height = h * l.height / 100;
      c.fillStyle = l.color;
      if (l.type === 'rect') c.fillRect(-width/2,-height/2,width,height);
      else if (l.type === 'ellipse') {
        c.beginPath(); c.ellipse(0,0,width/2,height/2,0,0,2*Math.PI); c.fill();
      } else {
        const image = this.media.get(l.asset);
        if (image?.naturalWidth) c.drawImage(image,-width/2,-height/2,width,height);
      }
    } else if (l.type === 'gradient') {
      const g = c.createLinearGradient(0, -h/2, w*.15, h/2);
      g.addColorStop(0, l.color); g.addColorStop(1, l.color2); c.fillStyle = g; c.fillRect(-w/2, -h/2, w, h);
    } else if (l.type === 'aurora') {
      c.globalCompositeOperation = l.blend === 'source-over' ? 'screen' : l.blend;
      for (let ribbon = 0; ribbon < 4; ribbon++) {
        c.beginPath();
        for (let i = 0; i <= 100; i++) {
          const x = (i/100 - .5) * w * 1.4;
          const y = Math.sin(i*.037 + t*.16 + ribbon*.8)*h*.13 + Math.sin(i*.087-t*.22)*h*.05 - h*.13 + ribbon*h*.055;
          if (!i) c.moveTo(x,y); else c.lineTo(x,y);
        }
        for (let i = 100; i >= 0; i--) {
          const x = (i/100 - .5) * w * 1.4;
          const y = Math.sin(i*.037+t*.16+ribbon*.8)*h*.13 + Math.sin(i*.087-t*.22)*h*.05 - h*.13 + ribbon*h*.055 - h*(.12+.05*Math.sin(i*.05+t*.3));
          c.lineTo(x,y);
        }
        c.closePath();
        const g = c.createLinearGradient(0,-h*.4,0,h*.25);
        g.addColorStop(0,l.color2+'00');g.addColorStop(.4,l.color+'50');g.addColorStop(.65,l.color+'90');g.addColorStop(1,l.color2+'00');
        c.fillStyle=g;c.fill();
      }
    } else if (l.type === 'particles') {
      const opacity = c.globalAlpha;
      for (let i=0;i<l.count;i++) {
        const rand = n => {const x=Math.sin((i+1)*n)*43758.5453; return x-Math.floor(x);};
        const x=((rand(127.1)*w + Math.sin(t*.16+i)*30 + w*2) % w)-w/2;
        // Positive modulo: the old "+ h*1000" offset went negative after a day or two of uptime and particles vanished.
        const y=(((rand(311.7)*h - t*(2+rand(53.4)*8)) % h + h) % h)-h/2;
        const radius=l.size*(.3+rand(74.7)*.7);
        c.globalAlpha=opacity*(.35+.65*(.5+.5*Math.sin(t*.7+i)));
        c.fillStyle=l.color; c.beginPath();c.arc(x,y,radius,0,Math.PI*2);c.fill();
      }
    } else if (l.type === 'landscape') {
      const g=c.createLinearGradient(0,-h*.2,0,h*.4);g.addColorStop(0,l.color);g.addColorStop(1,l.color2);c.fillStyle=g;
      c.beginPath();c.moveTo(-w*.7,h);
      for(let i=0;i<=90;i++) {
        const x=(i/90-.5)*w*1.4;
        const y=-(Math.sin(i*.13+ l.size)*.45+Math.sin(i*.39)*.25+Math.cos(i*.77)*.1)*l.size*3;
        c.lineTo(x,y);
      }
      c.lineTo(w*.7,h);c.closePath();c.fill();
    } else if (l.type === 'text' || l.type === 'clock') {
      c.font=`${l.type === 'clock' ? 300 : 400} ${l.font_size}px 'DejaVu Sans', sans-serif`;
      c.textAlign='center';c.textBaseline='middle';c.fillStyle=l.color;
      const text=l.type==='clock' ? new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',hour12:false}) : l.text;
      const lines=text.split('\n');lines.forEach((line,i)=>c.fillText(line,0,(i-(lines.length-1)/2)*l.font_size*1.3));
    } else if (l.type==='image' || l.type==='video') {
      const media=this.media.get(l.asset);if(!media) return;
      const size = mediaSize(l, media, w, h);
      if (!size) return;
      const [dw, dh] = size;
      c.drawImage(media, -dw/2, -dh/2, dw, dh);
    }
  }
}
window.SceneRenderer = SceneRenderer;
