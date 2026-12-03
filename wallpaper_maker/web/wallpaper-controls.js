export function resolvedControl(spec, value) {
  if (spec.type === 'slider' && Number.isFinite(value) && value >= spec.min && value <= spec.max) return value;
  if (spec.type === 'choice' && spec.options.includes(value)) return value;
  if (spec.type === 'color' && typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) return value;
  return spec.default;
}

export function wallpaperControls(state,modal,save) {
  const scenes = state.scenes.filter(s=>Object.keys(s.script?.controls || {}).length);
  if (!scenes.length) return;
  modal('Wallpaper controls','');
  const body = document.querySelector('#modal-body');
  function label(text,input) {
    const row = document.createElement('label');
    row.append(text,input);
    return row;
  }
  const picker = document.createElement('select');
  for (const s of scenes) picker.add(new Option(s.name,s.id));
  const active = scenes.find(s=>Object.values(state.settings.assignments).includes(s.id));
  if (active) picker.value = active.id;
  const form = document.createElement('form');
  body.append(label('Wallpaper',picker),form);
  function render() {
    const scene = scenes.find(s=>s.id === picker.value);
    const values = {};
    form.replaceChildren();
    for (const [id,spec] of Object.entries(scene.script.controls)) {
      const field = document.createElement(spec.type === 'choice' ? 'select' : 'input');
      if (spec.type === 'choice') {
        for (const option of spec.options) field.add(new Option(option,option));
      } else if (spec.type === 'slider') {
        field.type = 'range'; field.min = spec.min; field.max = spec.max; field.step = 'any';
      } else field.type = 'color';
      field.value = resolvedControl(spec,state.settings.wallpaper_controls?.[scene.id]?.[id]);
      const row = label(spec.label,field);
      const output = document.createElement('output');
      if (spec.type === 'slider') row.append(output);
      function read() {
        values[id] = spec.type === 'slider' ? Number(field.value) : field.value;
        output.textContent = Number(field.value).toLocaleString(undefined,{maximumFractionDigits:2});
      }
      field.oninput = read; read(); form.append(row);
    }
    const button = document.createElement('button'), status = document.createElement('p');
    button.className = 'primary'; button.textContent = 'Apply controls';
    status.setAttribute('role','status');
    form.append(button,status);
    form.onsubmit = async e => {
      e.preventDefault(); button.disabled = picker.disabled = true;
      try { await save(scene.id,values); status.textContent = 'Controls saved'; }
      catch (err) { status.textContent = err.message; }
      finally { button.disabled = picker.disabled = false; }
    };
  }
  picker.onchange = render;
  render();
}
