export const stockPalette = Object.freeze({
  background: '#111516',
  surface: '#181d1e',
  text: '#edf3ef',
  accent: '#b8f4d0',
});

const rgb = hex => hex.slice(1).match(/../g).map(channel => parseInt(channel, 16));
const hex = channels => '#' + channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
const mix = (a, b, amount) => hex(rgb(a).map((channel, i) => channel * (1 - amount) + rgb(b)[i] * amount));

function luminance(color) {
  const channels = rgb(color).map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
}

function contrast(a, b) {
  const levels = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (levels[0] + .05) / (levels[1] + .05);
}

export function readablePalette({background, surface, text}) {
  return [background, surface].every(color => contrast(color, text) >= 4.5);
}

function hsl(hue, saturation, lightness) {
  const channel = offset => {
    const k = (offset + hue / 30) % 12;
    const chroma = saturation * Math.min(lightness, 1 - lightness);
    return 255 * (lightness - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return hex([channel(0), channel(8), channel(4)]);
}

export function paletteFromFrame(frame) {
  const sample = document.createElement('canvas');
  sample.width = 64;
  sample.height = 40;
  const ctx = sample.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(frame, 0, 0, sample.width, sample.height);
  const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
  const buckets = Array(24).fill(0);
  let totalWeight = 0;
  let totalLight = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]].map(value => value / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const light = (max + min) / 2;
    totalLight += light;
    if (chroma < .035 || light < .035 || light > .97) continue;
    let sector;
    if (max === r) sector = (g - b) / chroma;
    else if (max === g) sector = 2 + (b - r) / chroma;
    else sector = 4 + (r - g) / chroma;
    const position = ((sector + 6) % 6) * 4;
    const index = Math.floor(position);
    const weight = Math.sqrt(chroma) * (.35 + light * .65);
    buckets[index] += weight * (1 - (position - index));
    buckets[(index + 1) % buckets.length] += weight * (position - index);
    totalWeight += weight;
  }
  const brightness = totalLight / (sample.width * sample.height);
  if (totalWeight < 12) {
    return {background: '#151618', surface: '#202124', text: '#f4f4f5', accent: brightness > .45 ? '#e0e1e4' : '#c1c3c8'};
  }
  const smoothed = buckets.map((weight, i) => weight + .65 * (buckets[(i + 23) % 24] + buckets[(i + 1) % 24]));
  const peak = smoothed.indexOf(Math.max(...smoothed));
  const adjacentWeight = buckets[(peak + 23) % 24] + buckets[peak] + buckets[(peak + 1) % 24];
  const offset = (buckets[(peak + 1) % 24] - buckets[(peak + 23) % 24]) / adjacentWeight;
  const hue = (360 + (peak + offset) * 15) % 360;
  return {
    background: hsl(hue, .23, .071 + brightness * .025),
    surface: hsl(hue, .23, .113 + brightness * .03),
    text: hsl(hue, .38, .951),
    accent: hsl(hue, .79, .77),
  };
}

function themeTokens(palette) {
  const {background, surface, text, accent} = palette;
  const chrome = [background, surface];
  const readable = (color, surfaces, target) => {
    for (let i = 0; i < 20; i++) {
      const tone = mix(color, text, i / 20);
      if (surfaces.every(surface => contrast(tone, surface) >= target)) return tone;
    }
    return text;
  };
  const hover = contrast(mix(surface, text, .13), text) >= 4.5 ? mix(surface, text, .13) : surface;
  const selected = contrast(mix(surface, accent, .18), text) >= 4.5 ? mix(surface, accent, .18) : surface;
  const button = contrast(mix(surface, text, .06), text) >= 4.5 ? mix(surface, text, .06) : surface;
  const accentText = readable(accent, [...chrome, hover, selected], 4.5);
  const accentInk = contrast(accent, '#fffefe') > contrast(accent, '#010101') ? '#fffefe' : '#010101';
  return {
    '--bg': background, '--panel': surface, '--text': text,
    '--muted': readable(mix(surface, text, .59), [...chrome, button, hover, selected], 4.5),
    '--secondary-ink': readable(mix(surface, text, .67), [...chrome, button, hover, selected], 4.5),
    '--accent': accentText, '--accent-fill': accent, '--on-accent': accentInk,
    '--line': mix(surface, text, .2), '--button': button, '--hover': hover,
    '--accent-hover': mix(accent, accentInk === '#010101' ? '#ffffff' : '#000000', .12),
    '--field': background, '--focus': accentText, '--rail': mix(background, surface, .44),
    '--nav-text': text, '--selected': selected, '--layer-selected': selected,
    '--muted-strong': readable(mix(surface, text, .76), chrome, 4.5), '--low-ink': readable(mix(surface, text, .5), chrome, 4.5),
    '--state-dot': accentText, '--dot-glow': accentText + '25', '--active-line': accentText,
    '--active-glow': accentText + '44', '--card': surface, '--studio': surface,
    '--canvas-border': mix(surface, text, .25), '--canvas-bg': background,
    '--selected-line': mix(surface, accentText, .45), '--toast-bg': accent, '--toast-ink': accentInk,
    '--dialog': surface, '--dialog-line': mix(surface, text, .31), '--dialog-code': background,
    '--scrollbar': mix(surface, text, .38), '--tool-selected': selected,
    'color-scheme': luminance(background) > .35 ? 'light' : 'dark',
  };
}

let lastPaletteKey;
let appliedTokens = [];
export function applyAppPalette(palette) {
  const safePalette = palette && readablePalette(palette) ? palette : null;
  const key = safePalette ? JSON.stringify(safePalette) : 'stock';
  if (key === lastPaletteKey) return;
  lastPaletteKey = key;
  const root = document.documentElement;
  for (const token of appliedTokens) root.style.removeProperty(token);
  const tokens = safePalette ? themeTokens(safePalette) : {};
  for (const [token, value] of Object.entries(tokens)) root.style.setProperty(token, value);
  appliedTokens = Object.keys(tokens);
}
