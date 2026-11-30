import {animatedProperties} from './scene-viewport.js';

const $ = selector => document.querySelector(selector);
const properties = Object.keys(animatedProperties);

export function renderTimeline(layer, duration, seek) {
  const marks = $('#timeline-marks');
  marks.replaceChildren();
  $('#timeline-target').textContent = layer?.name ?? '';
  $('#timeline-keyframes').disabled = !layer || layer.locked;
  if (!layer) return;
  const byTime = new Map();
  for (const [track, frames] of Object.entries(layer.keyframes)) {
    for (const {time} of frames) {
      if (!byTime.has(time)) byTime.set(time, []);
      byTime.get(time).push(animatedProperties[track].label);
    }
  }
  const occupied = new Map();
  for (const time of [...byTime.keys()].sort((a, b) => a - b)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = `${time.toFixed(2)} s · ${byTime.get(time).join(', ')}`;
    button.setAttribute('aria-label', `Seek to ${button.title}`);
    button.style.left = time / duration * 100 + '%';
    // Offset nearby markers across three rows so overlapping tracks remain usable.
    const slot = Math.round(time / duration * 120);
    const row = ((occupied.get(slot) ?? -1) + 1) % 3;
    occupied.set(slot, row);
    button.style.top = 3 + row * 6 + 'px';
    button.onclick = () => seek(time);
    marks.append(button);
  }
}

export function editKeyframes({layer, duration, playhead, valueAt, modal, close, save}) {
  const tracks = structuredClone(layer.keyframes);
  const initial = properties.find(key => tracks[key]?.length) ?? 'x';
  modal('Layer keyframes', `
    <p>Add keys for the selected property at the playhead, then set their time and value. Match the first and last values to make a seamless loop.</p>
    <div class="keyframe-controls">
      <label>Property <select id="keyframe-property">${properties.map(key => `<option value="${key}" ${key === initial ? 'selected' : ''}>${animatedProperties[key].label}</option>`).join('')}</select></label>
      <button type="button" id="keyframe-add">Add at playhead</button>
    </div>
    <div class="keyframe-list" id="keyframe-rows"></div>
    <p id="keyframe-error" role="alert" hidden></p>
    <button type="button" id="keyframe-save" class="primary">Apply keyframes</button>`);
  const select = $('#keyframe-property');
  const rows = $('#keyframe-rows');
  const saveButton = $('#keyframe-save');
  const showError = message => {
    const error = $('#keyframe-error');
    error.hidden = !message;
    error.textContent = message;
  };
  let current = initial;
  function remember() {
    const inputs = [...rows.querySelectorAll('input')];
    const invalid = inputs.find(input => !input.checkValidity());
    if (invalid) { invalid.reportValidity(); return false; }
    tracks[current] = [...rows.querySelectorAll('.keyframe-row')].map(row => ({
      time: Number(row.querySelector('[data-time]').value),
      value: Number(row.querySelector('[data-value]').value),
    })).sort((a, b) => a.time - b.time);
    if (tracks[current].some((frame, i, all) => i > 0 && frame.time === all[i - 1].time)) {
      showError('Each keyframe on this track needs a different time.');
      return false;
    }
    showError('');
    return true;
  }
  function render() {
    const frames = tracks[current] ?? [];
    const {min, max} = animatedProperties[current];
    rows.innerHTML = frames.length ? frames.map(({time, value}, index) => `<div class="keyframe-row">
      <label>Time (s)<input data-time type="number" step="any" required min="0" max="${duration}" value="${time}"></label>
      <label>Value<input data-value type="number" step="any" required min="${min}" max="${max}" value="${value}"></label>
      <button type="button" data-remove-key aria-label="Remove keyframe ${index + 1}">Remove</button></div>`).join('')
      : '<p class="muted">This property has no keyframes.</p>';
    for (const button of rows.querySelectorAll('[data-remove-key]')) button.onclick = () => {
      button.closest('.keyframe-row').remove();
      showError('');
    };
  }
  select.onchange = () => {
    if (!remember()) { select.value = current; return; }
    current = select.value;
    render();
  };
  $('#keyframe-add').onclick = () => {
    if (!remember()) return;
    const frames = tracks[current];
    if (frames.some(key => Math.abs(key.time - playhead) < .005)) {
      showError('There is already a keyframe at the playhead.');
      return;
    }
    if (frames.length >= 200) { showError('This track already has 200 keyframes.'); return; }
    frames.push({time: playhead, value: Number(valueAt(current, playhead, tracks).toFixed(4))});
    frames.sort((a, b) => a.time - b.time);
    render();
  };
  saveButton.onclick = async () => {
    if (!remember()) return;
    saveButton.disabled = true;
    try {
      await save(Object.fromEntries(Object.entries(tracks).filter(([, frames]) => frames.length)));
      close();
    } catch (error) { showError(error.message); }
    finally { saveButton.disabled = false; }
  };
  render();
}
