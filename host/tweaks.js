// The Tweaks panel: the manifest's tweaks as live controls, editable while the app runs.
import { h } from './util.js';

const optValue = (o) => (o && typeof o === 'object' ? o.value : o);
const optLabel = (o) => (o && typeof o === 'object' ? o.label ?? String(o.value) : String(o));

export function tweaksPanel(ctx, onClose) {
  const el = h('div', { class: 'tw' });
  let body;

  function control(t) {
    const v = ctx.prefs.tweaks[t.key];
    const set = (val) => ctx.setTweak(t.key, val, { quiet: true });
    switch (t.type) {
      case 'button':
        return h('button', { class: 'btn block', onclick: () => ctx.runCommand(t.cmd || t.key, t.args || {}, { on: t.on, everywhere: t.everywhere }) }, t.label || t.cmd);
      case 'toggle': {
        const sw = h('button', { class: 'switch' + (v ? ' on' : ''), role: 'switch', 'aria-checked': String(!!v), onclick: () => { sw.classList.toggle('on'); set(sw.classList.contains('on')); } });
        return sw;
      }
      case 'text':
        return h('input', { class: 'fs-input', value: v ?? '', placeholder: t.placeholder || '', onchange: (e) => set(e.target.value) });
      case 'number':
        return h('input', { class: 'fs-input', type: 'number', value: v ?? 0, min: t.min, max: t.max, step: t.step, onchange: (e) => set(Number(e.target.value)) });
      case 'range': {
        const out = h('span', { class: 'rv' }, String(v));
        return h('div', { class: 'range' },
          h('input', { type: 'range', value: v ?? 0, min: t.min ?? 0, max: t.max ?? 100, step: t.step ?? 1, oninput: (e) => { out.textContent = e.target.value; }, onchange: (e) => set(Number(e.target.value)) }), out);
      }
      case 'color':
        return h('input', { type: 'color', value: v || '#000000', onchange: (e) => set(e.target.value) });
      default: {
        const opts = t.options || [];
        const short = opts.every((o) => optLabel(o).length <= 10);
        if (t.type === 'segmented' || (t.type !== 'select' && opts.length <= 4 && short)) {
          const seg = h('div', { class: 'seg full' });
          opts.forEach((o) => seg.append(h('button', {
            class: optValue(o) === v ? 'on' : '',
            onclick: (e) => { seg.querySelectorAll('button').forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); set(optValue(o)); },
          }, optLabel(o))));
          return seg;
        }
        return h('select', { class: 'fs-select', onchange: (e) => set(parseLike(e.target.value, opts)) },
          ...opts.map((o) => h('option', { value: String(optValue(o)), selected: optValue(o) === v }, optLabel(o))));
      }
    }
  }
  const parseLike = (s, opts) => { const o = opts.find((x) => String(optValue(x)) === s); return o === undefined ? s : optValue(o); };

  function rebuild() {
    // Rebuilding closes an open <select> menu: wait until it's done.
    const a = document.activeElement;
    if (a && a.tagName === 'SELECT' && el.contains(a)) { a.addEventListener('blur', rebuild, { once: true }); return; }
    el.innerHTML = '';
    const list = ctx.manifest.tweaks || [];
    const groups = new Map();
    for (const t of list) {
      const g = t.group || 'Tweaks';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(t);
    }
    body = h('div', { class: 'tw-body' });
    for (const [g, items] of groups) {
      const sec = h('section', null, h('h4', null, g));
      for (const t of items) {
        const row = h('div', { class: 'tw-row' + (t.type === 'button' ? ' btnrow' : '') });
        if (t.type !== 'button') row.append(h('label', null, t.label || t.key));
        row.append(control(t));
        if (t.help) row.append(h('p', { class: 'help' }, t.help));
        sec.append(row);
      }
      body.append(sec);
    }
    el.append(
      h('header', null, h('b', null, 'Tweaks'), h('div', { class: 'grow' }), h('button', { class: 'btn icon ghost', onclick: onClose, html: '&times;', title: 'Close (T)' })),
      body,
      h('footer', null,
        h('button', { class: 'btn ghost', title: 'Put every tweak back to its default from flowstage.json', onclick: resetAll }, 'Reset'),
        h('div', { class: 'grow' }),
        ctx.static || ctx.guest ? null : h('button', { class: 'btn', title: 'Write the current values into flowstage.json as the defaults', onclick: saveDefaults }, 'Save as defaults')),
    );
  }

  async function resetAll() {
    for (const t of ctx.manifest.tweaks || []) {
      if (!t.key || t.type === 'button') continue;
      const d = t.default ?? (t.type === 'toggle' ? false : t.options ? optValue(t.options[0]) : '');
      ctx.prefs.tweaks[t.key] = d;
    }
    ctx.savePrefs();
    rebuild();
    await ctx.view?.reload?.();
  }

  async function saveDefaults() {
    const r = await fetch('__fs/tweak-defaults', { method: 'POST', body: JSON.stringify({ values: ctx.prefs.tweaks }) });
    ctx.toast(r.ok ? 'Saved to flowstage.json' : 'Could not save', r.ok ? 'info' : 'error');
  }

  rebuild();
  return { el, rebuild, refresh: rebuild };
}
