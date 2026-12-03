import {readablePalette, stockPalette} from './theme.js';

const paletteFields = [
  ['background', 'Background'],
  ['surface', 'Panels'],
  ['text', 'Text'],
  ['accent', 'Accent'],
];
const modes = [
  ['wallpaper', 'Wallpaper based'],
  ['stock', 'Stock'],
  ['custom', 'Custom'],
];

function colorFields(id) {
  return `<div class="palette-fields" id="${id}">
    ${paletteFields.map(([key, label]) => `<label class="palette-field">
      <span>${label}</span><input type="color" data-color="${key}"><code aria-hidden="true"></code>
    </label>`).join('')}
  </div>`;
}

function showColors(container, palette) {
  for (const field of container.querySelectorAll('input')) {
    const value = palette[field.dataset.color].toLowerCase();
    if (field.value !== value) field.value = value;
    field.nextElementSibling.textContent = field.value.toUpperCase();
  }
}

function readColors(container) {
  return Object.fromEntries([...container.querySelectorAll('input')].map(field => [field.dataset.color, field.value]));
}

export function openPreferences({state, sceneId, modal, call, toast, escape, onPreview, onSettings}) {
  const settings = state.settings;
  const list = state.scenes;
  const mcpConfiguration = JSON.stringify({mcpServers: {luma: state.mcp}}, null, 2);
  const initialWallpaper = state.wallpaper_theme?.scene_id || sceneId;
  const draft = {
    mode: settings.palette_mode,
    custom: {...settings.custom_palette},
    wallpapers: new Map(),
  };
  modal('Preferences', `
    <div class="preferences-nav" role="group" aria-label="Preferences sections">
      <button type="button" data-section="appearance" aria-pressed="true">Appearance</button>
      <button type="button" data-section="playback" aria-pressed="false">Playback</button>
      <button type="button" data-section="agent" aria-pressed="false">AI connection</button>
    </div>
    <section id="appearance-preferences" class="preferences-section" aria-label="Appearance">
      <fieldset class="palette-modes">
        <legend>App color palette</legend>
        <div class="palette-mode-options">
          ${modes.map(([value, label]) => `<label><input type="radio" name="palette-mode" value="${value}" ${value === draft.mode ? 'checked' : ''}><span>${label}</span></label>`).join('')}
        </div>
        <p id="palette-source" aria-live="polite"></p>
      </fieldset>
      <div id="custom-palette-panel" class="palette-panel" hidden>
        <h3>App-wide colors</h3>
        ${colorFields('global-palette')}
      </div>
      <div class="palette-panel">
        <h3>Wallpaper palettes</h3>
        <p>Assign app colors to a wallpaper. They take effect when it’s active in Wallpaper based mode.</p>
        <label class="wallpaper-picker">Wallpaper
          <select id="palette-wallpaper">
            ${list.map(item => `<option value="${escape(item.id)}" ${item.id === initialWallpaper ? 'selected' : ''}>${escape(item.name)}</option>`).join('')}
          </select>
        </label>
        <label class="palette-check"><input type="checkbox" id="wallpaper-palette-enabled"> Use a custom palette for this wallpaper</label>
        ${colorFields('wallpaper-palette')}
      </div>
    </section>
    <section id="playback-preferences" class="preferences-section" aria-label="Playback" hidden>
      <p>${escape(state.desktop)} · ${escape(state.session.toUpperCase())} · ${state.monitors.length} displays</p>
      <label>Frame rate <select id="settings-fps">${[15, 30, 60].map(value => `<option ${value === settings.fps ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <label><input type="checkbox" id="settings-fullscreen" ${settings.pause_fullscreen ? 'checked' : ''}> Pause wallpapers while a fullscreen application is active</label>
      <label><input type="checkbox" id="settings-battery" ${settings.pause_battery ? 'checked' : ''}> Pause on battery power</label>
      <label><input type="checkbox" id="settings-autostart" ${state.autostart ? 'checked' : ''}> Start in the tray when I sign in</label>
      ${state.session === 'x11' ? `<label><input type="checkbox" id="settings-desktop-clicks" ${settings.desktop_clicks ? 'checked' : ''}> Send desktop clicks to approved wallpaper scripts</label>` : ''}
      <label><input type="checkbox" id="settings-parallax" ${settings.mouse_parallax !== false ? 'checked' : ''}> Move wallpaper with the mouse (parallax)</label>
      <h3>Playlist</h3>
      <p>Selected scenes rotate on all assigned monitors.</p>
      <div id="playlist-scenes">${list.map(item => `<label><input type="checkbox" value="${escape(item.id)}" ${settings.playlist.includes(item.id) ? 'checked' : ''}> ${escape(item.name)}</label>`).join('')}</div>
      <label>Rotate every <input type="number" id="playlist-minutes" value="${settings.playlist_minutes}" min="1" max="1440" required> minutes</label>
      <div class="row"><button id="pause-desktop">${settings.paused ? 'Resume' : 'Pause'} wallpapers</button><button id="stop-desktop">Stop wallpapers</button></div>
    </section>
    <section id="agent-preferences" class="preferences-section" aria-label="AI connection" hidden>
      <h3>Connect an MCP client</h3>
      <p>Add this configuration to your AI client to let it create scenes, import artwork, and apply wallpapers in Luma. Your client starts the local MCP server when it connects.</p>
      <pre><code>${escape(mcpConfiguration)}</code></pre>
      <div class="row"><button type="button" id="copy-mcp">Copy configuration</button><span id="mcp-copy-status" role="status"></span></div>
    </section>
    <p id="palette-error" class="palette-error" role="alert" hidden></p>
    <div class="preferences-actions"><button class="primary" id="settings-save">Save preferences</button></div>
  `);

  const dialog = document.querySelector('#modal');
  const $ = selector => dialog.querySelector(selector);
  const choice = $('#palette-wallpaper');
  const override = $('#wallpaper-palette-enabled');
  const globalFields = $('#global-palette');
  const wallpaperFields = $('#wallpaper-palette');
  const savedButton = $('#settings-save');
  const error = $('#palette-error');
  const buttons = [...dialog.querySelectorAll('.preferences-nav button')];
  const pickerDrafts = new Map();
  const showSection = section => {
    for (const button of buttons) {
      const active = button.dataset.section === section;
      button.setAttribute('aria-pressed', String(active));
      $(`#${button.dataset.section}-preferences`).hidden = !active;
    }
    $('.preferences-actions').hidden = section === 'agent';
    if (section === 'agent') error.hidden = true;
  };
  for (const button of buttons) button.onclick = () => showSection(button.dataset.section);
  $('#copy-mcp').onclick = async () => {
    const status = $('#mcp-copy-status');
    try {
      await call('clipboard', {text: mcpConfiguration});
      status.textContent = 'Configuration copied.';
    } catch (e) {
      status.textContent = e.message;
    }
  };

  function wallpaperPalette(id) {
    return draft.wallpapers.has(id) ? draft.wallpapers.get(id) : settings.wallpaper_palettes[id];
  }

  function startingColors(id) {
    return id === state.wallpaper_theme?.scene_id ? state.wallpaper_theme.palette || stockPalette : stockPalette;
  }

  function showWallpaper() {
    const palette = wallpaperPalette(choice.value);
    override.disabled = !choice.value;
    override.checked = Boolean(palette);
    wallpaperFields.hidden = !override.checked;
    showColors(wallpaperFields, palette || pickerDrafts.get(choice.value) || startingColors(choice.value));
  }

  function preview() {
    $('#custom-palette-panel').hidden = draft.mode !== 'custom';
    showWallpaper();
    error.hidden = true;
    onPreview(draft);
  }

  dialog.addEventListener('close', () => onPreview(null), {once: true});
  showColors(globalFields, draft.custom);
  for (const radio of dialog.querySelectorAll('[name="palette-mode"]')) {
    radio.onchange = () => {
      draft.mode = radio.value;
      preview();
    };
  }
  choice.onchange = preview;
  override.onchange = () => {
    const colors = readColors(wallpaperFields);
    pickerDrafts.set(choice.value, colors);
    draft.wallpapers.set(choice.value, override.checked ? colors : null);
    preview();
  };
  globalFields.oninput = () => {
    draft.custom = readColors(globalFields);
    showColors(globalFields, draft.custom);
    preview();
  };
  wallpaperFields.oninput = () => {
    const colors = readColors(wallpaperFields);
    pickerDrafts.set(choice.value, colors);
    draft.wallpapers.set(choice.value, colors);
    preview();
  };
  preview();

  const showError = message => {
    error.textContent = message;
    error.hidden = false;
  };
  savedButton.onclick = async () => {
    if (draft.mode === 'custom' && !readablePalette(draft.custom)) {
      showSection('appearance');
      showError('Choose a text color with stronger contrast against both the background and panels.');
      return;
    }
    for (const [id, palette] of draft.wallpapers) {
      if (palette && !readablePalette(palette)) {
        choice.value = id;
        showWallpaper();
        showSection('appearance');
        showError('Choose a text color with stronger contrast for this wallpaper palette.');
        return;
      }
    }
    const minutes = $('#playlist-minutes');
    if (!minutes.checkValidity()) {
      showSection('playback');
      minutes.reportValidity();
      return;
    }
    const playback = {
      fps: Number($('#settings-fps').value),
      pause_fullscreen: $('#settings-fullscreen').checked,
      pause_battery: $('#settings-battery').checked,
      mouse_parallax: $('#settings-parallax').checked,
      desktop_clicks: $('#settings-desktop-clicks')?.checked ?? settings.desktop_clicks,
      playlist: [...dialog.querySelectorAll('#playlist-scenes input:checked')].map(input => input.value),
      playlist_minutes: Number(minutes.value),
    };
    const patch = Object.fromEntries(Object.entries(playback).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(settings[key])));
    if (draft.mode !== settings.palette_mode) patch.palette_mode = draft.mode;
    if (readablePalette(draft.custom) && paletteFields.some(([key]) => draft.custom[key] !== settings.custom_palette[key])) {
      patch.custom_palette = draft.custom;
    }
    const autostart = $('#settings-autostart').checked;
    savedButton.disabled = true;
    try {
      onSettings(await call('settings', {
        patch,
        ...(autostart !== state.autostart ? {autostart} : {}),
        wallpaper_palette_changes: Object.fromEntries(draft.wallpapers),
      }));
      dialog.close();
      toast('Preferences saved');
    } catch (e) {
      showError(e.message);
    } finally {
      savedButton.disabled = false;
    }
  };
  async function wallpaperAction(patch, message) {
    try {
      onSettings(await call('settings', {patch}));
      dialog.close();
      toast(message);
    } catch (e) {
      showError(e.message);
    }
  }
  $('#pause-desktop').onclick = () => wallpaperAction({paused: !settings.paused}, settings.paused ? 'Wallpapers resumed' : 'Wallpapers paused');
  $('#stop-desktop').onclick = () => wallpaperAction({assignments: {}}, 'Live wallpapers stopped');
}
