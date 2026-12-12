// The Tweaks panel: the manifest's tweaks as live controls, editable while the app runs.
// It also asks the agent for new ones (+ Add tweak, Suggest tweaks, Design mode's "Make this a tweak"): each request is a
// task on the comments pipeline, like "Send to agent", and shows here greyed until its tweak lands in flowstage.json.
import { h } from './util.js';
import { menu } from './menu.js';
import { newId, placeOf, hashOf } from './comments-core.js';
import { TYPE_HINTS, suggestKey, tweakTaskText, pendingTweaks } from './tweak-requests.js';

const optValue = (o) => (o && typeof o === 'object' ? o.value : o);
const optLabel = (o) => (o && typeof o === 'object' ? o.label ?? String(o.value) : String(o));
const SPARK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5l1.5 4.1 4.1 1.5-4.1 1.5L8 12.7 6.5 8.6 2.4 7.1l4.1-1.5zM12.8 10.6l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>';
const STATUS = { sent: 'Waiting for agent', open: 'Not sent', working: 'Agent is adding it', question: 'Agent has a question', done: 'Done · review' };

/** Where the person is: the screen (or app path) on stage, as a comment anchor, its words, and the app path. */
export function whereNow(ctx) {
  const r = ctx.route || {};
  const p = r.params || new URLSearchParams();
  const m = ctx.manifest;
  const screens = m.screens || [];
  let screen = (r.name === 'canvas' ? ctx.view?.selected?.() : p.get('screen')) || null;
  let path = null, surface = null;
  if (r.name === 'prototype') {
    const st = ctx.view?.mpState?.();
    const first = st && Object.entries(st.paths || {})[0];
    if (first) [surface, path] = first;
    if (!screen && path) screen = screens.find((s) => s.path === path)?.id || null;
  }
  const sc = screens.find((s) => s.id === screen) || null;
  if (sc && !path) path = sc.path;
  const anchor = sc ? { view: r.name === 'canvas' ? 'canvas' : 'prototype', screen: sc.id }
    : surface ? { view: 'prototype', surface, path } : { view: 'prototype' };
  return { anchor, screen: sc ? sc.id : null, path, place: placeOf(anchor, m) };
}

/**
 * Send a tweak request to the agent. o: { request: 'add' | 'layer' | 'suggest', ask, type, group, prop, layer, anchor? }.
 * The same ops as Design mode's "Send to agent": add the comment, then send it (an agent waiting with flowstage wait wakes up).
 */
export async function requestTweak(ctx, o) {
  if (!ctx.comments) return false;
  const m = ctx.manifest;
  const keys = (m.tweaks || []).map((t) => t.key).filter(Boolean);
  const groups = [...new Set((m.tweaks || []).map((t) => t.group).filter(Boolean))];
  const w = whereNow(ctx);
  const anchor = o.anchor || w.anchor;
  const screen = anchor.screen || w.screen;
  const key = o.request === 'suggest' ? null : o.ask || o.request !== 'layer' ? suggestKey(o.ask, keys) : suggestKey(layerSeed(o), keys, { text: 'text', color: 'color', visibility: 'visible' }[o.prop] || '');
  const brief = { ...o, key, keys, groups, screen, path: o.layer?.path || w.path, place: placeOf(anchor, m), hash: hashOf(anchor) };
  const listening = ctx.mp?.listening?.() || [];
  const author = ctx.comments.author() || null;
  const at = new Date().toISOString();
  const c = {
    id: newId(), anchor, text: tweakTaskText(brief), author, created: at, theme: ctx.prefs.theme, device: o.device || ctx.device().id,
    tweaks: { ...ctx.prefs.tweaks },
    context: { kind: 'tweak', request: o.request, ask: o.ask || null, type: o.type || 'auto', group: o.group || null, key, keys, screen, path: brief.path,
      ...(o.request === 'layer' ? { prop: o.prop, ...pickLayer(o.layer) } : {}) },
    task: { to: 'agent' },
  };
  const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
  if (ok) ctx.comments.sentToast(1, o.request === 'suggest' ? 'Asked for suggestions' : 'Tweak request sent', listening);
  return ok ? c : false;
}
/** What a layer's tweak key starts from: its data-fs name, else its words, else its tag ("place" → "placeColor"). */
function layerSeed(o) {
  const L = o.layer || {};
  return String(L.target || L.text || L.tag || 'layer').replace(/[-_]+/g, ' ');
}
// What a Design-mode layer tells the agent: enough to find it in the code (the CLI prints it like a pin's element).
const pickLayer = (L = {}) => ({ target: L.target || null, tag: L.tag || null, text: L.text || null, selector: L.selector || null, within: L.within || [], source: L.source || null, rect: L.rect || null, color: L.color || null });

export function tweaksPanel(ctx, onClose) {
  const el = h('div', { class: 'tw' });
  let body, pendingEl;
  // The add form survives repaints (a manifest reload, a comment arriving) with what was typed.
  const form = { open: false, ask: '', type: 'auto', group: '', busy: false };
  const canAsk = () => !ctx.static && !ctx.guest && !!ctx.comments;

  function control(t, component) {
    const v = component ? component.values[t.key] ?? t.default : ctx.prefs.tweaks[t.key];
    const set = (val) => component ? component.set(t.key, val) : ctx.setTweak(t.key, val, { quiet: true });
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
        return menu({ items: opts.map((o) => ({ value: optValue(o), label: String(optLabel(o)) })), value: v, onPick: (x) => set(x) });
      }
    }
  }

  function rebuild() {
    el.innerHTML = '';
    const component = ctx.view?.componentTweaks?.();
    const list = component ? component.controls : ctx.manifest.tweaks || [];
    const groups = new Map();
    for (const t of list) {
      const g = t.group || 'Tweaks';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(t);
    }
    body = h('div', { class: 'tw-body' });
    pendingEl = h('div', { class: 'tw-pending-list' });
    body.append(pendingEl);
    if (!component) paintPending();
    for (const [g, items] of groups) {
      const sec = h('section', null, h('h4', null, g));
      for (const t of items) {
        const row = h('div', { class: 'tw-row' + (t.type === 'button' ? ' btnrow' : ''), 'data-key': t.key || null });
        if (t.type !== 'button') row.append(h('label', null, t.label || t.key));
        row.append(control(t, component));
        if (t.help) row.append(h('p', { class: 'help' }, t.help));
        sec.append(row);
      }
      body.append(sec);
    }
    if (component && !list.length) body.append(h('p', { class: 'tw-empty muted' }, 'This story has no editable URL args.'));
    if (!component && !list.length) body.append(h('p', { class: 'tw-empty muted' }, canAsk()
      ? 'No tweaks yet. A tweak is anything you want to flip while looking: empty or full, a role, a feature flag, long text, a color. Ask your agent for one.'
      : 'No tweaks in flowstage.json.'));
    if (!component && canAsk()) body.append(addBlock());
    el.append(
      h('header', null, h('b', null, 'Tweaks'), component ? h('span', { class: 'muted' }, component.title) : null, h('div', { class: 'grow' }),
        !component && canAsk() ? h('button', { class: 'btn ghost tw-suggest', title: 'Ask your agent which states of this app are worth a tweak (it replies with a list)', onclick: suggest, html: SPARK + '<span>Suggest</span>' }) : null,
        h('button', { class: 'btn icon ghost', onclick: onClose, html: '&times;', title: 'Close (T)' })),
      body,
      list.length ? h('footer', null,
        h('button', { class: 'btn ghost', title: 'Put every tweak back to its default from flowstage.json', onclick: component ? () => { component.reset(); rebuild(); } : resetAll }, 'Reset'),
        h('div', { class: 'grow' }),
        component || ctx.static || ctx.guest ? null : h('button', { class: 'btn', title: 'Write the current values into flowstage.json as the defaults', onclick: saveDefaults }, 'Save as defaults')) : null,
    );
  }

  // ---------- asking the agent ----------
  /** Requests the agent hasn't fulfilled: greyed rows at the top, each opening its thread. */
  function paintPending() {
    if (!pendingEl) return;
    const list = canAsk() && ctx.comments?.loaded() ? pendingTweaks(ctx.comments.all(), ctx.manifest) : [];
    pendingEl.replaceChildren(...(list.length ? [h('section', { class: 'tw-pending-sec' }, h('h4', null, 'Asked of the agent'),
      ...list.map(({ c, status, label }) => h('button', { class: 'tw-pending st-' + status, 'data-cm-thread': c.id, title: 'Open the task', onclick: (e) => ctx.comments.openThread(c.id, e.currentTarget) },
        h('i', { class: 'tw-pending-dot', html: status === 'done' ? '✓' : '' }),
        h('span', { class: 'tw-pending-text' }, h('b', null, `${c.context.request === 'suggest' && status === 'done' ? 'Suggestions ready' : STATUS[status] || status}`), ' — ', label),
        c.context.type && c.context.type !== 'auto' && c.context.request !== 'suggest' ? h('span', { class: 'chip' }, c.context.type) : null)))] : []));
  }

  function addBlock() {
    if (!form.open) {
      return h('div', { class: 'tw-add' }, h('button', { class: 'btn ghost tw-add-btn', title: 'Ask your agent to add a control here', onclick: () => { form.open = true; rebuild(); el.querySelector('.tw-ask')?.focus(); } }, '+ Add tweak'));
    }
    const ask = h('textarea', { class: 'fs-input tw-ask', rows: 2, placeholder: 'An empty cart · the user’s plan · a long product name · offline…' });
    ask.value = form.ask;
    const send = h('button', { class: 'btn primary', disabled: !form.ask.trim() || form.busy, html: SPARK + '<span>Send to agent</span>', onclick: submit });
    ask.addEventListener('input', () => { form.ask = ask.value; send.disabled = !ask.value.trim() || form.busy; });
    ask.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
    });
    const groupNames = [...new Set((ctx.manifest.tweaks || []).map((t) => t.group).filter(Boolean))];
    const listId = 'tw-groups-' + Math.random().toString(36).slice(2, 7);
    const group = h('input', { class: 'fs-input', placeholder: 'Optional', list: listId, value: form.group, oninput: (e) => { form.group = e.target.value; } });
    const listening = ctx.mp?.listening?.() || [];
    return h('div', { class: 'tw-add open' },
      h('label', { class: 'tw-add-q' }, 'What should this control?'),
      ask,
      h('div', { class: 'tw-row' }, h('label', null, 'Type'),
        menu({ items: TYPE_HINTS.map(([value, label]) => ({ value, label })), value: form.type, onPick: (v) => { form.type = v; } })),
      h('div', { class: 'tw-row' }, h('label', null, 'Group'), group, h('datalist', { id: listId }, ...groupNames.map((g) => h('option', { value: g })))),
      h('p', { class: 'tw-add-hint muted' }, listening.length ? `${listening[0]} is listening and starts right away.` : 'Your agent adds it to flowstage.json and wires it into the app. It picks it up when you say “go through my comments”, or right away if it’s listening.'),
      h('div', { class: 'row tw-add-foot' }, h('div', { class: 'grow' }), h('button', { class: 'btn ghost', onclick: cancel }, 'Cancel'), send));
  }
  function cancel() { form.open = false; form.ask = ''; form.group = ''; form.type = 'auto'; rebuild(); }
  async function submit() {
    if (!form.ask.trim() || form.busy) return;
    form.busy = true;
    const ok = await requestTweak(ctx, { request: 'add', ask: form.ask.trim(), type: form.type, group: form.group.trim() || null });
    form.busy = false;
    if (ok) cancel(); else rebuild();
  }
  async function suggest() {
    const ok = await requestTweak(ctx, { request: 'suggest' });
    if (ok) paintPending();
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

  /** The element a tweak request's thread opens beside: its pending row, the tweak it became, or the panel's header. */
  function rowFor(c) {
    const k = c.context || {};
    return el.querySelector(`[data-cm-thread="${CSS.escape(c.id)}"]`) || (k.key && el.querySelector(`.tw-row[data-key="${CSS.escape(k.key)}"]`)) || el.querySelector('header');
  }

  rebuild();
  return { el, rebuild, refresh: rebuild, onComments: paintPending, rowFor };
}
