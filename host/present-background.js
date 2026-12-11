import { h } from './util.js';
import { backgroundCss, backgroundSample, parseBackground, PRESENT_BACKGROUNDS } from './present-background-core.js';

export function backgroundControl({ state, choose, save, wake }) {
  const current = h('span', { class: 'present-bg-current', 'aria-hidden': 'true' });
  const trigger = h('button', { type: 'button', class: 'btn ghost present-bg-trigger', 'aria-expanded': 'false',
    'aria-controls': 'present-bg-panel', 'aria-haspopup': 'dialog' }, current, 'Background');
  const panel = h('div', { id: 'present-bg-panel', class: 'present-bg-panel', role: 'dialog', 'aria-label': 'Present background', hidden: true });
  const wrapper = h('div', { class: 'present-bg-control' }, trigger, panel);
  const hex = h('input', { type: 'text', class: 'present-bg-hex', 'aria-label': 'Hex color', maxlength: '7', spellcheck: 'false', autocomplete: 'off' });
  const picker = h('input', { type: 'color', 'aria-label': 'Custom color' });
  const status = h('div', { class: 'present-bg-status', role: 'status', hidden: true });
  const swatches = new Map();
  const grid = h('div', { class: 'present-bg-grid' });

  for (const id of [...Object.keys(PRESENT_BACKGROUNDS), 'brand']) {
    const label = id[0].toUpperCase() + id.slice(1);
    const fill = h('span', { class: 'present-bg-fill', 'aria-hidden': 'true' });
    const button = h('button', { type: 'button', class: 'present-bg-preset', 'data-bg': id, onclick: () => pick(id) }, fill, label);
    swatches.set(id, { button, fill });
    grid.append(button);
  }

  function feedback(message, invalid = false) {
    status.textContent = message;
    status.hidden = !message;
    hex.setAttribute('aria-invalid', String(invalid));
  }

  function paint() {
    const { value, choice, brand } = state();
    current.style.setProperty('--swatch', backgroundCss(value));
    for (const [id, { button, fill }] of swatches) {
      button.hidden = id === 'brand' && !brand;
      button.setAttribute('aria-pressed', String(id === choice));
      fill.style.setProperty('--swatch', backgroundCss(id === 'brand' ? brand : id));
    }
    picker.value = backgroundSample(value);
    if (document.activeElement !== hex) hex.value = picker.value;
  }
  function pick(choice) {
    choose(choice);
    feedback('');
    paint();
  }
  function pickHex() {
    if (!hex.value.trim()) {
      hex.value = picker.value;
      feedback('');
      return;
    }
    const value = parseBackground(hex.value, { bareHex: true });
    if (!value?.startsWith('#')) {
      feedback('Enter a 3- or 6-digit hex color.', true);
      return;
    }
    pick(value);
    hex.value = value;
  }

  picker.addEventListener('input', () => pick(picker.value));
  hex.addEventListener('change', pickHex);
  hex.addEventListener('input', () => feedback(''));
  hex.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); pickHex(); }
  });
  const saveButton = save ? h('button', { type: 'button', class: 'btn ghost present-bg-save', onclick: async () => {
    if (hex.getAttribute('aria-invalid') === 'true') { hex.focus(); return; }
    saveButton.disabled = true;
    try { await save(state().value); feedback('Project default saved.'); }
    catch (err) { feedback(err.message || 'Could not save the project default.'); }
    finally { saveButton.disabled = false; }
  } }, 'Save as project default') : null;
  panel.append(grid, h('div', { class: 'present-bg-custom' }, h('span', null, 'Custom'), picker, hex), status);
  if (saveButton) panel.append(saveButton);

  function close(refocus = false) {
    panel.hidden = true;
    feedback('');
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', escape, true);
    if (refocus) trigger.focus();
  }
  function outside(e) { if (!wrapper.contains(e.target)) close(); }
  function escape(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(true); }
  }
  trigger.addEventListener('click', () => {
    if (!panel.hidden) { close(); return; }
    paint();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    (swatches.get(state().choice)?.button || hex).focus({ preventScroll: true });
    wake();
  });
  paint();
  return { el: wrapper, paint, close, isOpen: () => !panel.hidden };
}
