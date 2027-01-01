// Design mode: select any layer of a live screen (on the screen, or in the Layers panel) and change it in a
// Figma-style Design panel: auto layout, size, appearance, typography, fill, stroke and effects, with the app's own
// tokens (its CSS custom properties) or values typed by hand.
//
// Every change is a PREVIEW: the bridge lays it over the running app (a stylesheet, and text swaps). Nothing is
// written to the app's code. "Send to agent" turns the changes into one task, and the agent writes them into the
// code, in whatever language and framework the app is built with. When it says it's done, the preview turns off so
// the person reviews the real code; "Looks good" clears the changes.
//
// Panel layout after FigCraft's (github.com/storytold/figcraft, MIT/Apache-2.0): 40 px section headers, 24 px fields
// with a lead you drag to scrub, two equal columns and a 24 px button slot at each row's end.
//
// Storage: .flowstage/edits.json (dev server only). Change = {
//   id, selector, scope: 'all' | 'screen', variant, route, path, label, target, within, source, anchor, rect, device, theme,
//   author, created, updated, task?: comment id once sent,
//   props: { 'css-property' | 'text': { from, to } }   // to may be "var(--token)"
// }
import { canClip, clips, setClip } from './clip.js';
import { GLASS_DEFAULT, GLASS_FIELDS, glassCss, isGlass, parseGlass } from './glass-core.js';
import { h, debounce } from './util.js';
import { createDevPanel, devHash } from './dev-mode.js';
import { zoomControls } from './zoom-controls.js';
import { onAnyReady, onAnyEvent } from './frame.js';
import { newId, placeOf, hashOf } from './comments-core.js';
import { I } from './design-icons.js';
import { LAYER_PROPS } from './tweak-requests.js';
import { addPage, canvasPageHash } from './pages-core.js';
import { createTokenMatcher, matchTokenRow } from './token-lint-core.js';
import { cssFor, measure, measureLabel } from './handoff-core.js';

const varName = (v) => { const m = /^\s*var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)\s*$/.exec(String(v || '')); return m ? m[1] : null; };
const short = (name) => String(name).replace(/^--/, '');
const clear = (c) => !c || c === 'transparent' || /^rgba\([^)]*,\s*0\)$/.test(c.replace(/\s+/g, ' '));

// What each property takes: the kind of token that fits it, and how a bare number is read.
const KIND = {
  color: 'color', 'background-color': 'color', 'border-color': 'color',
  'font-size': 'length', 'letter-spacing': 'length', 'line-height': 'lineh', gap: 'length', 'border-width': 'length', 'border-radius': 'length',
  'padding-top': 'length', 'padding-right': 'length', 'padding-bottom': 'length', 'padding-left': 'length', width: 'length', height: 'length',
  'font-weight': 'number', opacity: 'number', 'font-family': 'font', 'box-shadow': 'shadow', '--glass': 'glass',
};
const TOKEN_KINDS = { color: ['color'], length: ['length'], lineh: ['number', 'length'], number: ['number'], font: ['font', 'other'], shadow: ['shadow', 'other'], glass: ['glass'] };
// Name hints: tokens whose name fits the property are listed first.
const HINT = {
  color: /text|fg|foreground|content|ink|on-|color/, 'background-color': /bg|background|surface|fill|canvas|layer|card|color/, 'border-color': /border|stroke|line|outline|divider|color/,
  'font-size': /font|text|size|type|heading|body|caption/, 'line-height': /line|leading|height/, 'letter-spacing': /letter|tracking|spacing/,
  'font-weight': /weight|font/, 'font-family': /font|family|type/, gap: /space|spacing|gap|size/, 'border-radius': /radius|round|corner|shape/, 'border-width': /border|stroke|width/,
  'box-shadow': /shadow|elev/, '--glass': /glass|material/, opacity: /opacity|alpha/, width: /size|width|space/, height: /size|height|space/,
};
['padding-top', 'padding-right', 'padding-bottom', 'padding-left'].forEach((p) => { HINT[p] = /space|spacing|pad|inset|gap|size/; });
const START = ['flex-start', 'start', 'normal', 'left', 'stretch', 'baseline', 'self-start'];
const END = ['flex-end', 'end', 'right', 'self-end'];
const pos3 = (v) => (END.includes(v) ? 2 : v === 'center' ? 1 : START.includes(v) || !v ? 0 : -1);
const FLEX3 = ['flex-start', 'center', 'flex-end'];

export function createDesign(ctx) {
  let open = false, dev = false, pending = null;
  const devPanel = createDevPanel(ctx);
  const link = () => devHash(sel && anchorFor(sel.L, sel.snap), sel?.snap.selector, ctx.prefs.theme, location.hash);
  async function restoreLayer(L) {
    if (!pending || !L?.f.bridge || (pending.surface && L.f.surfaceId !== pending.surface) || (L.opts.enabled && !L.opts.enabled()) || (pending.screen && L.opts.screen?.() !== pending.screen)) return;
    const request = pending;
    pending = null;
    const snap = await L.f.rpc('editSelect', { selector: request.selector, reveal: true }, 3000).catch(() => null);
    if (!dev || !L.el.isConnected || sel) return;
    if (snap) select(L, snap);
    else ctx.toast('Layer unavailable in this build. Select a layer on the screen.');
  }
  let edits = [];
  let sel = null;          // { L, snap }
  let past = [], future = [], lastKey = null, lastT = 0;
  let tokenCache = new Map(); // iframe -> { theme, list }
  let lintModel = null;
  let lintMatch = () => null;
  let tokPop = null;
  let note = '';
  let fourSides = false;   // padding: one field per side
  const overlays = new Set();
  const clientId = newId('ds');
  const enabled = () => !ctx.static && !ctx.guest;

  // ---------- storage ----------
  async function load() {
    if (!enabled()) return;
    try { edits = (await (await fetch('__fs/edits', { cache: 'no-store' })).json()).edits || []; }
    catch { edits = []; }
    tidy();
    push(); paint();
  }
  const save = debounce(async () => {
    if (!enabled()) return;
    try {
      const r = await fetch('__fs/edits', { method: 'POST', body: JSON.stringify({ edits, from: clientId }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not save the design changes. Restart flowstage dev if it was started before Design mode existed.');
    } catch (e) { ctx.toast(e.message, 'error', 6000); }
  }, 250);

  // ---------- where a change stands ----------
  // draft: a preview, not in code · sent: the agent has it (to do, working, or asking) · done: the agent says it's in the code
  function statusOf(e) {
    if (!e.task) return 'draft';
    const c = ctx.comments?.find(e.task);
    if (!c) return 'draft';
    if (c.resolved) return 'accepted';
    return c.task?.status === 'done' ? 'done' : c.task?.status === 'question' ? 'question' : c.task?.status === 'working' ? 'working' : 'sent';
  }
  /** Shown over the app: drafts and changes the agent hasn't finished. Once it's done, the person sees the code. */
  const shows = (e) => !['done', 'accepted'].includes(statusOf(e));
  const drafts = () => edits.filter((e) => statusOf(e) === 'draft');
  const nProps = (list) => list.reduce((a, e) => a + Object.keys(e.props).length, 0);

  /** Accepted ("Looks good"): the code has them, the changes go. A deleted task: its changes are drafts again. */
  function tidy() {
    if (!ctx.comments?.loaded()) return false;
    let changed = false;
    edits = edits.filter((e) => {
      if (!e.task) return true;
      const c = ctx.comments.find(e.task);
      if (!c) { delete e.task; changed = true; return true; }
      if (c.resolved) { changed = true; return false; }
      return true;
    });
    return changed;
  }

  // ---------- the preview in every app on stage ----------
  const variantOf = (f) => f?.env?.variant ?? null;
  const payload = () => edits.filter(shows).map((e) => ({
    id: e.id, selector: e.selector, scope: e.scope, variant: e.variant ?? null, route: e.route, props: e.props,
  }));
  function push() {
    const p = payload();
    return Promise.all([...ctx.live].filter((f) => f.bridge && f.iframe?.isConnected).map((f) => sendTo(f, p)));
  }
  /** Give one app the changes; its badge says how many show there. */
  function sendTo(f, p = payload()) {
    return f.rpc('editSet', { edits: p.filter((e) => e.variant === variantOf(f)), glass: new URL('./__fs/glass.js', document.baseURI).href }, 3000).then((r) => {
      const L = overlayOf(f);
      if (L && r) { L.applied = r.applied || 0; paintBadge(L); }
    }).catch(() => {});
  }
  onAnyReady((f) => {
    if (ctx.route?.name === 'capture' || (!enabled() && !dev)) return; // pictures show the code, not previews
    if (enabled()) sendTo(f);
    const L = overlayOf(f);
    if (open && L) { f.rpc('editMode', { on: true }).catch(() => {}); treeSoon(); checkBridge(L); }
    if (dev && sel && !sel.L.el.isConnected) select(null, null);
    if (sel && sel.L.f === f) reselect();
    else if (dev) restoreLayer(L);
  });
  onAnyEvent((f, m) => {
    const L = overlayOf(f);
    if (!L) return;
    if (m.event === 'editRects') paintRects(L, m);
    if (m.event === 'edits') { L.applied = m.applied || 0; paintBadge(L); }
    if (m.event === 'editTree') treeSoon();
  });
  // An app can load its own copy of the bridge (a file in its public folder). An old copy can't do Layers.
  const BRIDGE_DESIGN = 3;
  const stale = (L) => !!(L && L.f.bridge && !((L.f.info?.design || 0) >= BRIDGE_DESIGN));
  const warned = new Set();
  function checkBridge(L) {
    if (!open || !stale(L)) return;
    const k = L.f.device.id + ':' + (L.opts.name ? L.opts.name() : '');
    if (warned.has(k)) return;
    warned.add(k);
    ctx.toast(`${nameOf(L)} loads an older copy of the Flowstage bridge, so its layers can’t be selected. Copy bridge/flowstage-bridge.js from Flowstage into the app again (where its old copy is) and reload.`, 'error', 9000);
  }
  const overlayOf = (f) => [...overlays].find((L) => L.f === f && L.el.isConnected) || null;
  const live = () => [...overlays].filter((L) => L.el.isConnected);

  // ---------- overlays: one over each live screen ----------
  /**
   * opts: { anchor: () => where a change made here is (as a comment anchor), name?: () => what the Layers panel calls
   *         this screen, enabled?: () => bool, why?: string, wheel?: forward the wheel to the app (Prototype, Flow) }
   */
  function layer(f, opts = {}) {
    const d = f.device;
    const el = h('div', { class: 'ds-layer', style: `width:${d.w}px;height:${d.h}px` });
    const hov = h('div', { class: 'ds-box hov', hidden: true });
    const tag = h('span', { class: 'ds-tag' });
    const box = h('div', { class: 'ds-box sel', hidden: true }, tag);
    const meas = h('div', { class: 'ds-meas', hidden: true }); // ⌥ held: redlines from the selection to the hovered layer
    const badge = h('button', { class: 'ds-badge', hidden: true, title: 'This screen shows design changes that are not in your code yet. Click to see them.', onclick: (e) => { e.stopPropagation(); setOpen(true); } });
    el.append(hov, box, meas, badge);
    const L = { f, el, opts, hov, box, tag, meas, badge, applied: 0, open: new Set(), closed: new Set() };
    overlays.add(L);

    const pt = (e) => { const b = el.getBoundingClientRect(); return { x: Math.round(((e.clientX - b.left) / b.width) * d.w), y: Math.round(((e.clientY - b.top) / b.height) * d.h) }; };
    let next = null, busy = false;
    const hover = async () => {
      busy = true;
      while (next) { const p = next; next = null; await f.rpc('editHover', p, 1500).catch(() => {}); }
      busy = false;
    };
    el.addEventListener('pointermove', (e) => { if (!open || !f.bridge || (opts.enabled && !opts.enabled())) return; next = { ...pt(e), component: dev }; if (!busy) hover(); });
    el.addEventListener('pointerleave', () => { next = null; hov.hidden = true; if (open && f.bridge) f.rpc('editHover', {}).catch(() => {}); });
    el.addEventListener('pointerdown', (e) => { if (open) e.stopPropagation(); }); // not a canvas pan
    el.addEventListener('click', async (e) => {
      if (!open) return;
      e.stopPropagation(); e.preventDefault();
      if (opts.enabled && !opts.enabled()) return ctx.toast(opts.why || 'Pause first to design.');
      if (!f.bridge) return ctx.toast('This app has no Flowstage bridge, so there is nothing to select. Load the bridge in the app to design on it.', 'error', 6000);
      const snap = await f.rpc('editPick', { ...pt(e), component: dev && e.detail < 2 }, 3000).catch(() => null);
      if (snap && snap.canvas) return ctx.toast('This app draws on a canvas: there are no layers to select here.', 'info', 5000);
      L.closed.clear(); // the tree opens down to what was clicked
      select(L, snap);
    });
    el.addEventListener('dblclick', (e) => {
      if (!open) return;
      e.stopPropagation();
      // Double-click text: straight to its content.
      setTimeout(() => { const t = panel.querySelector('textarea[data-prop="text"]'); if (t) { t.focus(); t.select(); } }, 60);
    });
    el.addEventListener('wheel', (e) => {
      if (!open || !opts.wheel || !f.bridge || e.ctrlKey || e.metaKey) return; // a pinch zooms the stage
      e.preventDefault();
      f.rpc('editWheel', { ...pt(e), dx: e.deltaX, dy: e.deltaY }).catch(() => {});
    }, { passive: false });
    syncOverlay(L);
    if (open) treeSoon();
    return el;
  }

  function scaleOf(L) { const b = L.el.getBoundingClientRect(); return b.width ? L.f.device.w / b.width : 1; }
  function place(boxEl, r, k) {
    if (!r || (!r.w && !r.h)) { boxEl.hidden = true; return; }
    boxEl.hidden = false;
    boxEl.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;--k:${k}`;
  }
  function paintRects(L, m) {
    L.rects = m;
    if (!open) { L.hov.hidden = L.box.hidden = L.meas.hidden = true; return; }
    const k = scaleOf(L);
    place(L.hov, m.hov, k);
    if (dev && m.hov) {
      const label = h('span', { class: 'ds-tag' }, [m.hoverName?.slice(0, 32), Math.round(m.hov.w) + ' × ' + Math.round(m.hov.h)].filter(Boolean).join('  ·  '));
      const edge = Math.min(105 * k, L.f.device.w / 2);
      label.style.left = Math.max(edge - m.hov.x, Math.min(m.hov.w / 2, L.f.device.w - edge - m.hov.x)) + 'px';
      L.hov.replaceChildren(label);
      L.hov.style.setProperty('--k', Math.min(k, 3));
      L.hov.classList.toggle('above', m.hov.y > 32 * k);
    }
    if (sel && sel.L === L && m.sel) {
      place(L.box, m.sel, Math.min(k, 3));
      L.tag.textContent = `${Math.round(m.sel.w)} × ${Math.round(m.sel.h)}`;
    } else L.box.hidden = true;
    paintMeasure(L, k);
  }
  // Developer handoff (#33): hold ⌥/Alt with a layer selected and point at another to see the distances,
  // labelled with the spacing token when one matches exactly.
  let altDown = false;
  function paintMeasure(L, k = scaleOf(L)) {
    const m = L.rects;
    const lines = altDown && open && sel && sel.L === L && m?.sel && m.hov ? measure(m.sel, m.hov) : [];
    L.meas.hidden = !lines.length;
    L.box.classList.toggle('measuring', !!lines.length); // the size tag would sit under the labels
    if (!lines.length) { L.meas.replaceChildren(); return; }
    L.meas.style.setProperty('--k', Math.min(k, 3));
    L.meas.replaceChildren(...lines.map((ln) => {
      const hit = lintMatch('gap', ln.d + 'px');
      const token = hit && hit.confidence !== 'near' ? hit.tokens[0] : null;
      const x = Math.min(ln.x1, ln.x2), y = Math.min(ln.y1, ln.y2);
      const style = ln.axis === 'x' ? `left:${x}px;top:${ln.y1}px;width:${ln.d}px` : `left:${ln.x1}px;top:${y}px;height:${ln.d}px`;
      return h('div', { class: 'ds-ml ' + ln.axis, style }, h('span', { class: 'ds-ml-t' + (token ? ' tok' : '') }, measureLabel(ln.d, token)));
    }));
  }
  function setAlt(v) {
    if (altDown === v) return;
    altDown = v;
    for (const L of live()) paintMeasure(L);
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Alt') setAlt(true); });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') setAlt(false); });
  window.addEventListener('blur', () => setAlt(false));
  function paintBadge(L) {
    const n = L.applied || 0;
    L.badge.hidden = !n;
    if (!n) return;
    L.badge.style.setProperty('--k', Math.min(1.25, scaleOf(L))); // zoomed far out (Canvas), it shrinks with the screen
    L.badge.innerHTML = `${I.design}<span>${n} design ${n === 1 ? 'change' : 'changes'} · preview, not in code</span>`;
  }
  function syncOverlay(L) {
    L.el.classList.toggle('on', open);
    if (!dev) L.hov.replaceChildren();
    if (!open) L.hov.hidden = L.box.hidden = L.meas.hidden = true;
    paintBadge(L);
  }

  // ---------- selection ----------
  function select(L, snap) {
    closeTokens();
    if (sel && sel.L !== L && sel.L.f.bridge) sel.L.f.rpc('editClear').catch(() => {});
    for (const x of overlays) if (x !== L) x.box.hidden = true;
    sel = snap ? { L, snap } : null;
    if (!sel && L) L.box.hidden = true;
    paintPanel();
    treeSoon(true);
  }
  function deselect() { if (sel?.L.f.bridge) sel.L.f.rpc('editClear').catch(() => {}); select(null, null); }
  async function nav(to) {
    if (!sel) return;
    const snap = await sel.L.f.rpc('editNav', typeof to === 'number' ? { up: to } : { to }, 2000).catch(() => null);
    if (snap) { sel.snap = snap; paintPanel(); treeSoon(true); }
  }
  /** After a change, read the layer again (computed values, tokens), keeping the field the person is in. */
  async function refresh() {
    if (!sel) return paintPanel();
    const snap = await sel.L.f.rpc('editSnap', {}, 2000).catch(() => null);
    if (snap) sel.snap = snap;
    paintPanel();
  }
  /** The app reloaded under the selection: find the same layer again. */
  async function reselect() {
    if (!sel) return;
    const current = sel;
    const snap = await current.L.f.rpc('editSelect', { selector: current.snap.selector }, 2000).catch(() => null);
    if (current !== sel) return;
    if (snap) { sel.snap = snap; paintPanel(); treeSoon(true); } else select(null, null);
  }
  /** Select a change's layer: in an app on stage if it is there, else go to where it was made. */
  async function selectEdit(e) {
    const tryAll = async () => {
      for (const L of live()) {
        if (!L.f.bridge || variantOf(L.f) !== (e.variant ?? null)) continue;
        const snap = await L.f.rpc('editSelect', { selector: e.selector }, 1500).catch(() => null);
        if (snap) { select(L, snap); return true; }
      }
      return false;
    };
    if (await tryAll()) return;
    if (!e.anchor) return ctx.toast('That layer is not on stage.');
    ctx.go(hashOf(e.anchor));
    for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 400)); if (await tryAll()) return; }
    ctx.toast('Could not find that layer on this screen now.');
  }

  // ---------- changing things ----------
  function remember(key) {
    const now = Date.now();
    if (key && key === lastKey && now - lastT < 900) { lastT = now; return; }
    past.push(JSON.stringify(edits)); if (past.length > 200) past.shift();
    future = []; lastKey = key; lastT = now;
  }
  function undo() { if (!past.length) return; future.push(JSON.stringify(edits)); edits = JSON.parse(past.pop()); lastKey = null; changed(true); }
  function redo() { if (!future.length) return; past.push(JSON.stringify(edits)); edits = JSON.parse(future.pop()); lastKey = null; changed(true); }

  function draftFor(s) {
    const variant = variantOf(sel?.L.f);
    return edits.find((e) => e.selector === s.selector && (e.variant ?? null) === variant && statusOf(e) === 'draft') || null;
  }
  function anchorFor(L, s) {
    const a = (L.opts.anchor && L.opts.anchor()) || { view: ctx.route?.name || 'prototype' };
    return { ...a, x: Math.round(s.rect ? s.rect.x + s.rect.w / 2 : 0), y: Math.round(s.rect ? s.rect.y + s.rect.h / 2 : 0), ...(s.target ? { target: s.target } : {}) };
  }
  /** What a property was before any change: the token its stylesheet uses, else its computed value. */
  function original(s, prop) {
    if (prop === 'text') return s.textOriginal ?? s.text ?? '';
    const d = s.declared?.[prop];
    return d && varName(d) ? d : s.styles?.[prop] ?? '';
  }
  /** Set properties on the selection (value null = back to how the code has it). Several at once are one undo step. */
  function setProps(values, { live: isLive = false } = {}) {
    if (!sel) return;
    const s = sel.snap;
    remember(isLive ? Object.keys(values).join() : null);
    let e = draftFor(s);
    if (!e) {
      e = { id: newId('e'), selector: s.selector, scope: 'all', variant: variantOf(sel.L.f), route: s.route, path: s.path, label: { ...s.label, layer: s.name }, target: s.target, within: s.within, source: s.source,
        anchor: anchorFor(sel.L, s), rect: s.rect, device: sel.L.f.device.id, theme: ctx.prefs.theme, author: ctx.comments?.author() || null, created: new Date().toISOString(), props: {} };
      edits.push(e);
    }
    for (const [prop, value] of Object.entries(values)) {
      const from = e.props[prop] ? e.props[prop].from : original(s, prop);
      if (value == null || String(value).trim() === String(from).trim()) delete e.props[prop];
      else e.props[prop] = { from, to: String(value) };
    }
    e.updated = new Date().toISOString();
    if (!Object.keys(e.props).length) edits = edits.filter((x) => x !== e);
    changed(!isLive);
  }
  const set = (prop, value, o) => setProps({ [prop]: value }, o);

  async function changed(reread) {
    save();
    await push();
    ctx.renderTopbar();
    if (reread) { await refresh(); treeSoon(); } else paintFooter();
  }

  function revertEdit(e, prop) {
    remember(null);
    if (prop) { delete e.props[prop]; if (!Object.keys(e.props).length) edits = edits.filter((x) => x !== e); }
    else edits = edits.filter((x) => x !== e);
    changed(true);
  }
  function discardDrafts() {
    const n = nProps(drafts());
    if (!n) return;
    remember(null);
    edits = edits.filter((e) => statusOf(e) !== 'draft');
    changed(true);
    ctx.toast(`Discarded ${n} design ${n === 1 ? 'change' : 'changes'}. ⌘Z brings them back.`);
  }

  // ---------- send to agent ----------
  function describe(e) {
    return {
      element: labelText(e.label), layer: e.label?.layer || null, selector: e.selector, target: e.target || null, within: e.within || [], source: e.source || null,
      place: e.anchor ? placeOf(e.anchor, ctx.manifest) : null, path: e.path, scope: e.scope, device: e.device, theme: e.theme,
      ...(e.variant != null && { variant: e.variant, screen: e.anchor?.screen }),
      changes: Object.entries(e.props).map(([prop, v]) => ({ prop, from: v.from, to: v.to, token: varName(v.to),
        ...(prop === '--glass' && { note: 'Glass is drawn by flowstage-glass.js. Load it in the app (see references/design-systems.md, Glass).' }) })),
    };
  }
  async function sendToAgent() {
    const list = drafts();
    if (!list.length || !ctx.comments) return;
    const n = list.length, k = nProps(list);
    const listening = ctx.mp?.listening?.() || [];
    const c = {
      id: newId(), anchor: list[0].anchor || { view: 'prototype' },
      text: note.trim() || `Code ${k === 1 ? 'this design change' : `these ${k} design changes`} I made in Design mode${n > 1 ? ` (${n} layers)` : ''}.`,
      author: ctx.comments.author() || null, created: new Date().toISOString(), theme: list[0].theme, device: list[0].device,
      context: { kind: 'design', edits: list.map(describe) }, task: { to: 'agent' },
    };
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: c.author, at: c.created }]);
    if (!ok) return;
    remember(null);
    for (const e of list) e.task = c.id;
    note = '';
    changed(true);
    ctx.comments.sentToast(1, `${k} design ${k === 1 ? 'change' : 'changes'} sent`, listening);
  }

  /** Comments changed (a task moved on): accepted changes go, done ones stop showing, sent-back ones show again. */
  function onComments() {
    if (tidy()) save();
    push(); paint();
  }

  // ---------- tokens ----------
  function lintMatcher() {
    if (lintModel?.manifest !== ctx.manifest) {
      const data = fetch(ctx.static ? '__fs/tokens.json' : '__fs/tokens', { cache: 'no-store' })
        .then((r) => r.ok ? r.json() : null).catch(() => null);
      lintModel = { manifest: ctx.manifest, data, modes: new Map() };
    }
    const { data, modes } = lintModel;
    const mode = ctx.prefs.theme;
    if (!modes.has(mode)) modes.set(mode, data.then((model) => createTokenMatcher(model?.tokens || [], { mode })));
    return modes.get(mode);
  }
  function withTokenHint(field, prop, value) {
    if (varName(value)) return field;
    const match = matchTokenRow(lintMatch, prop, value, isEdited(prop) ? value : sel.snap.declared?.[prop]);
    if (!match) return field;
    const paths = match.tokens.join(', ');
    return h('div', { class: 'ds-field-with-match' }, field,
      h('div', { class: 'ds-token-match', title: match.otherUse ? `${paths}: same value, but named for another use` : paths },
        match.confidence === 'near' ? 'Nearly matches ' : 'Matches ', h('code', null, paths), match.otherUse ? ' (named for another use)' : null));
  }
  async function tokens() {
    if (!sel || !sel.L.f.bridge) return [];
    const k = sel.L.f.iframe;
    const hit = tokenCache.get(k);
    if (hit && hit.theme === ctx.prefs.theme) return hit.list;
    const list = await sel.L.f.rpc('editTokens', {}, 4000).catch(() => []);
    tokenCache.set(k, { theme: ctx.prefs.theme, list: list || [] });
    return list || [];
  }
  function closeTokens() { tokPop?.remove(); tokPop = null; }
  async function pickToken(prop, at, also = []) {
    closeTokens();
    const all = await tokens();
    const kinds = TOKEN_KINDS[KIND[prop]] || [];
    const hint = HINT[prop];
    const computed = sel.snap.styles?.[prop];
    const same = (t) => !!computed && (t.resolved || t.value) === computed;
    const fit = all.filter((t) => kinds.includes(t.kind)).sort((a, b) => same(b) - same(a) || (hint ? hint.test(b.name) - hint.test(a.name) : 0) || a.name.localeCompare(b.name));
    const cur = varName(currentValue(prop));
    const q = h('input', { class: 'ds-in ds-tok-q', placeholder: fit.length ? `Search ${fit.length} tokens` : 'No tokens of this kind' });
    const list = h('div', { class: 'ds-tok-list' });
    const paintList = () => {
      const s = q.value.trim().toLowerCase();
      const shownList = fit.filter((t) => !s || t.name.toLowerCase().includes(s) || t.value.toLowerCase().includes(s)).slice(0, 300);
      list.replaceChildren(...(shownList.length ? shownList.map((t) => h('button', { class: 'ds-tok' + (t.name === cur ? ' on' : ''), title: `${t.name}: ${t.value}`, onclick: () => { closeTokens(); setProps(Object.fromEntries([prop, ...also].map((p) => [p, `var(${t.name})`]))); } },
        t.kind === 'color' ? h('i', { class: 'sw', style: `background:${t.value}` }) : h('i', { class: 'sw none', html: I.token }),
        h('span', { class: 'n' }, short(t.name)), same(t) ? h('span', { class: 'same' }, 'same value') : null, h('span', { class: 'v' }, t.value))) : [h('p', { class: 'ds-tok-empty' },
        !all.length ? 'This app defines no CSS custom properties (--tokens), so there are no tokens to pick. Type a value instead.' : fit.length ? 'No token matches.' : 'The app has no tokens of this kind. Type a value instead.')]));
    };
    q.addEventListener('input', paintList);
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeTokens(); }
      if (e.key === 'Enter') list.querySelector('.ds-tok')?.click();
    });
    tokPop = h('div', { class: 'ds-tokpop' }, h('div', { class: 'ds-tok-head' }, h('b', null, 'Tokens'), h('span', null, 'from the app’s CSS variables')), q, list);
    panel.append(tokPop);
    const r = at.getBoundingClientRect(), pr = panel.getBoundingClientRect();
    tokPop.style.top = Math.max(8, Math.min(r.bottom - pr.top + 4, pr.height - 330)) + 'px';
    paintList();
    q.focus();
  }
  document.addEventListener('pointerdown', (e) => { if (tokPop && !tokPop.contains(e.target) && !e.target.closest('.ds-tokbtn')) closeTokens(); }, true);

  // ---------- Layers ----------
  // The one Layers panel (layers.js: Canvas, and the left dock of Prototype and Flow) shows a screen's tree. Design only
  // says when the selection or structure changed, so that panel re-reads the tree and highlights the selected layer.
  let treeT = 0;
  function treeSoon() {
    if (!open) return;
    clearTimeout(treeT);
    treeT = setTimeout(() => ctx.onDesignTree?.((sel && sel.L.f) || live().find((L) => L.f.bridge)?.f || null), 60);
  }
  const loadTree = treeSoon;
  const nameOf = (L) => (L?.opts.name && L.opts.name()) || L?.f.device.label || 'Screen';

  // ---------- the Design panel ----------
  const panel = h('div', { class: 'ds' });
  let footEl = null;

  function currentValue(prop) {
    const s = sel.snap;
    const e = draftFor(s);
    if (e && e.props[prop]) return e.props[prop].to;
    const sent = edits.find((x) => x.selector === s.selector && x.props[prop] && shows(x));
    if (sent) return sent.props[prop].to;
    if (prop === 'text') return s.text ?? '';
    return s.tokens?.[prop] ? `var(${s.tokens[prop]})` : s.styles?.[prop] ?? '';
  }
  const isEdited = (prop) => { const e = sel && draftFor(sel.snap); return !!(e && e.props[prop]); };
  const computed = (prop) => sel.snap.styles?.[prop] ?? '';

  /** A bare number gets px where the property needs a unit. */
  function toCss(prop, v) {
    v = String(v).trim();
    if (/^-?\d*\.?\d+$/.test(v) && KIND[prop] === 'length' && v !== '0') return v + 'px';
    return v;
  }
  const fmtPx = (v) => { const m = /^(-?\d*\.?\d+)px$/.exec(String(v).trim()); return m ? String(Math.round(parseFloat(m[1]) * 100) / 100) : String(v); };
  function nudge(v, by) {
    const m = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(String(v).trim());
    if (!m) return null;
    return Math.round((parseFloat(m[1]) + by) * 100) / 100 + m[2];
  }

  /**
   * A number or text field: lead (a letter or an icon: drag it to scrub, Alt-click to undo the change), value, and a
   * token button on hover. A token shows as its name; × keeps the value and drops the token.
   * o: { lead, icon, title, fmt, parse, step, wide, tokens: false, ph, also: [props set to the same value] }
   */
  function field(prop, o = {}) {
    const v = currentValue(prop);
    const tok = varName(v);
    const kind = KIND[prop];
    const fmt = o.fmt || fmtPx;
    const parse = o.parse || ((x) => toCss(prop, x));
    const props = [prop, ...(o.also || [])];
    const put = (val, x) => setProps(Object.fromEntries(props.map((p) => [p, val])), x);
    const edited = props.some(isEdited);
    const wrap = h('div', { class: 'ds-f' + (edited ? ' ch' : '') + (o.wide ? ' wide' : '') + (tok ? ' bound' : ''), 'data-prop': prop,
      title: `${o.title || prop}${edited ? ' · changed (Alt-click the label to undo)' : ''}` });
    const lead = o.lead || o.icon ? h('span', { class: 'ds-lead' + (o.icon ? ' icon' : ''), html: o.icon ? I[o.icon] : null }, o.icon ? null : o.lead) : null;
    if (lead) {
      lead.addEventListener('click', (e) => { if (e.altKey && edited) put(null); });
      if (!tok) scrub(lead, put, () => currentValue(prop), parse, fmt, o.step || 1);
    }
    let control;
    if (tok) {
      control = h('button', { class: 'ds-chip ds-tokbtn', title: `Token ${tok}. Click to pick another.`, onclick: (e) => pickToken(prop, e.currentTarget, o.also) },
        kind === 'color' ? h('i', { class: 'sw', style: `background:${computed(prop)}` }) : null, h('span', null, short(tok)));
    } else {
      const input = h('input', { class: 'ds-in', value: fmt(v), spellcheck: 'false', 'data-prop': prop, placeholder: o.ph || '' });
      const liveSet = debounce(() => put(input.value.trim() === '' ? null : parse(input.value), { live: true }), 140);
      input.addEventListener('input', liveSet);
      input.addEventListener('change', () => { liveSet.cancel(); put(input.value.trim() === '' ? null : parse(input.value)); });
      input.addEventListener('focus', () => input.select());
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { e.stopPropagation(); input.value = fmt(v); input.blur(); }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          const n = nudge(input.value, (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : e.altKey ? 0.1 : o.step || 1));
          if (n == null) return;
          e.preventDefault(); input.value = n; put(parse(n), { live: true });
        }
      });
      control = input;
    }
    const tokBtn = o.tokens !== false && TOKEN_KINDS[kind]
      ? h('button', { class: 'ds-ib ds-tokbtn ' + (tok ? 'detach' : 'f-tok'), title: tok ? 'Detach: keep the value, drop the token' : 'Use a token', html: tok ? I.detach : I.token,
        onclick: (e) => (tok ? put(computed(prop)) : pickToken(prop, e.currentTarget, o.also)) })
      : null;
    wrap.append(...[lead, control, tokBtn].filter(Boolean));
    return o.tokens === false ? wrap : withTokenHint(wrap, prop, v);
  }
  /** Drag a field's lead sideways to change its number, like Figma. */
  function scrub(lead, put, get, parse, fmt, step) {
    lead.classList.add('scrub');
    lead.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.altKey) return;
      const start = parseFloat(fmt(get()));
      if (!Number.isFinite(start)) return;
      e.preventDefault();
      lead.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const input = lead.parentElement.querySelector('input');
      let moved = false;
      const move = (ev) => {
        const n = Math.round((start + Math.round((ev.clientX - x0) / 2) * step * (ev.shiftKey ? 10 : 1)) * 100) / 100;
        if (!moved && Math.abs(ev.clientX - x0) < 2) return;
        moved = true;
        if (input) input.value = String(n);
        put(parse(String(n)), { live: true });
      };
      const up = () => { lead.removeEventListener('pointermove', move); lead.removeEventListener('pointerup', up); lead.removeEventListener('pointercancel', up); if (moved) refresh(); };
      lead.addEventListener('pointermove', move);
      lead.addEventListener('pointerup', up);
      lead.addEventListener('pointercancel', up);
    });
  }
  /** A dropdown field. options: [value, label] pairs. */
  function select1(prop, options, o = {}) {
    const v = o.value ?? currentValue(prop);
    const opts = options.some(([x]) => x === v) ? options : [[v, o.other ? o.other(v) : v], ...options];
    const edited = o.edited ?? isEdited(prop);
    return h('div', { class: 'ds-f sel' + (edited ? ' ch' : '') + (o.wide ? ' wide' : ''), title: o.title || prop },
      o.icon ? h('span', { class: 'ds-lead icon', html: I[o.icon] }) : null,
      h('select', { class: 'ds-sel', 'data-prop': prop, onchange: (e) => (o.onpick ? o.onpick(e.target.value) : set(prop, e.target.value)) },
        ...opts.map(([x, l]) => h('option', { value: x, selected: x === v }, l))));
  }
  /** Icon buttons in a row, one on. items: [value, icon, title]. */
  function segIcons(items, active, onpick, cls = '') {
    return h('div', { class: 'ds-seg ' + cls }, ...items.map(([val, icon, title]) => h('button', { class: val === active ? 'on' : '', title, html: I[icon], onclick: () => onpick(val) })));
  }
  /** A color: swatch (native picker), hex or token, token button. */
  function colorRow(prop, o = {}) {
    const v = currentValue(prop);
    const tok = varName(v);
    const c = computed(prop);
    const edited = isEdited(prop);
    const sw = h('label', { class: 'sw big', style: `--c:${c}`, title: 'Pick a color' },
      h('input', { type: 'color', class: 'ds-colorin', value: toHex(c) || '#000000', oninput: (e) => set(prop, e.target.value.toUpperCase(), { live: true }), onchange: () => refresh() }));
    let value;
    if (tok) value = h('button', { class: 'ds-chip ds-tokbtn', title: `Token ${tok}. Click to pick another.`, onclick: (e) => pickToken(prop, e.currentTarget) }, h('span', null, short(tok)));
    else {
      const input = h('input', { class: 'ds-in', value: hexOf(v), spellcheck: 'false', 'data-prop': prop });
      const parse = (x) => { x = x.trim(); return /^[0-9a-f]{3,8}$/i.test(x) ? '#' + x.toUpperCase() : x; };
      input.addEventListener('change', () => set(prop, input.value.trim() ? parse(input.value) : null));
      input.addEventListener('focus', () => input.select());
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } if (e.key === 'Escape') { e.stopPropagation(); input.value = hexOf(v); input.blur(); } });
      value = input;
    }
    const a = alphaOf(c);
    return h('div', { class: 'ds-line', title: o.title || prop },
      withTokenHint(h('div', { class: 'ds-f color' + (edited ? ' ch' : '') + (tok ? ' bound' : '') },
        sw, value, a < 1 && !tok ? h('span', { class: 'ds-alpha' }, Math.round(a * 100) + '%') : null), prop, v),
      h('div', { class: 'ds-end' },
        h('button', { class: 'ds-ib ds-tokbtn', title: tok ? 'Detach: keep the color, drop the token' : 'Use a color token', html: tok ? I.detach : I.token, onclick: (e) => (tok ? set(prop, hexOf(c)) : pickToken(prop, e.currentTarget)) }),
        o.remove ? h('button', { class: 'ds-ib', title: o.removeTitle || 'Remove', html: I.minus, onclick: o.remove }) : null));
  }

  /** A section: 40 px header (title, buttons on the right), then its rows. dim: empty, the header adds. */
  function section(title, rows, o = {}) {
    const btns = (o.buttons || []).map((b) => h('button', { class: 'ds-ib' + (b.on ? ' on' : ''), title: b.title, html: I[b.icon], onclick: (e) => { e.stopPropagation(); b.onclick(); } }));
    const head = h('div', { class: 'ds-sec-head' + (o.dim ? ' dim' : ''), onclick: o.dim && o.buttons?.[0] ? () => o.buttons[0].onclick() : null }, h('b', null, title), h('div', { class: 'grow' }), ...btns);
    return h('section', { class: 'ds-sec' }, head, ...(o.dim ? [] : rows.filter(Boolean)));
  }
  const row = (...kids) => h('div', { class: 'ds-row2' }, ...kids.filter(Boolean));
  const end = (...kids) => h('div', { class: 'ds-end' }, ...kids.filter(Boolean));
  const sub = (a, b) => h('div', { class: 'ds-sub' }, h('span', null, a || ''), h('span', null, b || ''));

  // ---------- sizing: Fixed / Hug / Fill, as Figma's auto layout reads them ----------
  function axisOf(prop) {
    const s = sel.snap, p = s.parent || {};
    const flexP = /flex/.test(p.display || '');
    const row = flexP && !/column/.test(p.flexDirection || '');
    return { flexP, main: flexP && ((prop === 'width') === row), block: !flexP };
  }
  function sizingOf(prop) {
    const s = sel.snap, a = axisOf(prop);
    const e = draftFor(s);
    const dv = e?.props[prop]?.to ?? s.declared?.[prop] ?? '';
    const px = /^-?\d*\.?\d+px$/.test(dv.trim());
    if (a.main) {
      const flex = e?.props.flex?.to;
      const grow = flex ? parseFloat(flex) : parseFloat(computed('flex-grow'));
      return grow > 0 ? 'fill' : px ? 'fixed' : 'hug';
    }
    if (a.flexP) {
      const self = e?.props['align-self']?.to || computed('align-self');
      const stretch = self === 'stretch' || ((self === 'auto' || self === 'normal') && ['stretch', 'normal'].includes(s.parent?.alignItems) && (!dv || dv === 'auto'));
      return px ? 'fixed' : stretch ? 'fill' : 'hug';
    }
    if (px) return 'fixed';
    if (/^100%$/.test(dv)) return 'fill';
    if (prop === 'width') return s.inline || /fit-content|max-content|min-content/.test(dv) ? 'hug' : 'fill';
    return 'hug';
  }
  function setSizing(prop, mode) {
    const a = axisOf(prop), r = sel.snap.rect || {};
    const size = Math.round(prop === 'width' ? r.w : r.h) + 'px';
    if (mode === 'fixed') return setProps({ [prop]: size, ...(a.main ? { flex: 'none' } : {}) });
    if (mode === 'hug') {
      if (a.main) return setProps({ flex: 'none', [prop]: 'auto' });
      return setProps({ [prop]: prop === 'width' ? 'fit-content' : 'auto', ...(a.flexP ? { 'align-self': null } : {}) });
    }
    if (a.main) return setProps({ flex: '1 1 0%', [prop]: 'auto' });
    if (a.flexP) return setProps({ 'align-self': 'stretch', [prop]: 'auto' });
    return setProps({ [prop]: '100%' });
  }
  function sizeSelect(prop) {
    const m = sizingOf(prop);
    const labels = { fixed: `Fixed ${prop === 'width' ? 'width' : 'height'}`, hug: 'Hug contents', fill: 'Fill container' };
    return select1(prop + ':sizing', [['fixed', labels.fixed], ['hug', labels.hug], ['fill', labels.fill]], { value: m, edited: false, icon: prop === 'width' ? 'gapH' : 'gapV', title: `${prop === 'width' ? 'Width' : 'Height'} sizing`, onpick: (v) => setSizing(prop, v) });
  }

  // ---------- the inspector ----------
  function modeSwitch() {
    if (!enabled()) return h('strong', null, 'Dev Mode');
    return h('div', { class: 'inspect-switch', role: 'group', 'aria-label': 'Inspector mode' },
      ...['Design', 'Dev'].map((label, index) => h('button', {
        'data-fs': 'inspect-' + label.toLowerCase(), 'aria-pressed': String(dev === !!index),
        onclick: () => setOpen(true, !!index),
      }, label)));
  }
  async function paintPanel() {
    const selection = sel, theme = ctx.prefs.theme, manifest = ctx.manifest;
    const [toks, match] = sel ? await Promise.all([dev ? [] : tokens(), lintMatcher()]) : [[], lintMatch];
    if (sel !== selection || ctx.prefs.theme !== theme || ctx.manifest !== manifest) return;
    lintMatch = match;
    if (dev) {
      if (!lintModel) lintMatcher();
      const model = await lintModel?.data;
      if (!dev || sel !== selection) return;
      return devPanel(panel, sel?.snap, {
        screen: sel?.L.opts.screen?.(), name: sel && nameOf(sel.L), modeSwitch, link, model, match, close: () => setOpen(false),
        source: () => jumpToSource(sel.snap), nav,
      });
    }
    const keep = focusOf();
    const scrollTop = panel.querySelector('.ds-body')?.scrollTop || 0;
    panel.replaceChildren();
    panel.append(
      ...[ctx.rightTabs?.('design')].filter(Boolean),
      h('header', null, modeSwitch(), h('div', { class: 'grow' }),
        h('button', { class: 'ds-ib', title: 'Undo (⌘Z)', disabled: !past.length, onclick: undo, html: I.undo }),
        h('button', { class: 'ds-ib', title: 'Redo (⇧⌘Z)', disabled: !future.length, onclick: redo, html: I.redo }),
        h('button', { class: 'ds-ib', onclick: () => setOpen(false), html: I.close, title: 'Close Design (D)' })),
      h('div', { class: 'ds-banner' }, h('i', { html: I.design }), h('div', null,
        h('b', null, 'Preview only. Your code hasn’t changed.'), ' Design changes sit on top of your app in Flowstage. ',
        h('b', null, 'Send them to your agent'), ' and it codes them in your language and framework, with your tokens.')),
    );
    const body = h('div', { class: 'ds-body' });
    if (!sel) {
      body.append(h('p', { class: 'ds-hint' }, 'Select a layer on a screen or in Layers.', h('br'), h('span', null, `Esc selects the parent · Enter the first child · ⌥ + point measures · ⌘Z undoes · pinch or + − zooms${ctx.route?.name === 'flow' ? ' · ← → steps the flow' : ''} · D leaves Design`)));
      body.append(section('Design changes', [changesList()]));
    } else body.append(...inspector(toks));
    panel.append(body);
    footEl = h('footer', { class: 'ds-foot' });
    panel.append(footEl);
    paintFooter();
    body.scrollTop = scrollTop;
    restoreFocus(keep);
  }

  async function jumpToSource(snapshot) {
    const source = snapshot.source;
    const components = source?.components || [];
    const componentFiles = components.flatMap((name) => ctx.whereUsed?.component(name)?.files || []);
    try {
      const response = await fetch('__fs/code/match', { method: 'POST', body: JSON.stringify({
        target: snapshot.target || snapshot.within?.[0], source: source?.explicit,
        react: source?.react || (source?.framework === 'react' ? source.file : null),
        components, componentFiles, text: snapshot.text || snapshot.label?.text || snapshot.name,
      }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (!data.candidates.length) { ctx.toast('No matching source found for this layer.'); return; }
      ctx.codeCandidates = data.candidates;
      const { file, line } = data.candidates[0];
      let page = ctx.board.value()?.pages.find((candidate) => candidate.kind === 'code' && !candidate.archived);
      // No Code page yet: add a saved one (owner, 2026-12-12), so the next jump and the Pages list find it.
      if (!dev && !page && ctx.manifest.canvas?.render !== 'app' && ctx.board.editable?.()) {
        const before = ctx.board.value();
        const next = addPage(before, 'code');
        ctx.board.commit(before, next.board);
        await ctx.board.flush();
        if (ctx.board.value()?.pages.some((candidate) => candidate.id === next.page.id)) page = next.page;
      }
      setOpen(false);
      ctx.go(page && ctx.manifest.canvas?.render !== 'app' ? canvasPageHash(page.id, { file, line }) :
        '#/canvas?' + new URLSearchParams({ code: '1', file, line }));
    } catch (error) { ctx.toast(error.message || 'Could not open source.', 'error'); }
  }

  function inspector() {
    const s = sel.snap;
    const st = { ...(s.styles || {}) };
    // Hidden here (display: none) still has the layout it had: show that.
    if (st.display === 'none' && draftFor(s)?.props.display?.from) st.display = draftFor(s).props.display.from;
    const flex = /flex/.test(st.display), grid = /grid/.test(st.display), al = flex || grid;
    const isText = s.text != null;
    const textish = isText || ['button', 'input'].includes(s.kind);
    const src = s.source;
    const dir = /column/.test(st['flex-direction']) ? 'column' : 'row';
    const out = [];

    // The layer: its icon and name, the component and file behind it.
    out.push(h('div', { class: 'ds-layerhead' },
      h('i', { class: 'ds-kind k-' + s.kind, html: I[s.kind] || I.frame }),
      h('div', { class: 'ds-lh-text' }, h('b', null, s.name || tagName(s.label)),
        h('span', null, [s.label.tag, src?.components?.[0] ? `<${src.components[0]}>` : null, src?.file ? src.file.split('/').slice(-2).join('/') : null].filter(Boolean).join(' · '))),
      h('button', { class: 'btn ghost small ds-copycss', type: 'button', title: 'Copy this layer’s CSS, with its tokens as var(--…). Hold ⌥ and point at another layer to measure.',
        onclick: async (e) => {
          e.stopPropagation();
          const css = cssFor({ ...s, styles: st, name: s.name || tagName(s.label) });
          try { await navigator.clipboard.writeText(css); ctx.toast('CSS copied'); }
          catch { ctx.toast('Copying needs a secure page (localhost or https).', 'error'); }
        } }, 'Copy CSS'),
));
    if (!ctx.static && !ctx.guest && !ctx.components.story(anchorFor(sel.L, s).screen)?.external) {
      out.push(h('button', { class: 'btn fs-jump-source', onclick: () => void jumpToSource(s) }, 'Jump to source'));
    }
    // The selected element's component, seen from the rest of the project.
    const used = src?.components?.[0] ? ctx.whereUsed?.componentUses(src.components[0], { excludeScreen: anchorFor(sel.L, s).screen }) : null;
    if (used) {
      const n = used.screens.length;
      out.push(h('div', { class: 'ds-uses' },
        h('b', null, `<${used.name}>`),
        h('span', null, n ? `used on ${n} other screen${n === 1 ? '' : 's'}` : 'not used on another screen'),
        ...used.screens.slice(0, 8).map((screen) => h('button', { type: 'button', class: 'ds-use', title: `Go to ${screen.title}`,
          onclick: (event) => { event.stopPropagation(); ctx.go('#/canvas?' + new URLSearchParams({ focus: screen.id })); } }, screen.title)),
        ...(n > 8 ? [h('span', null, `+${n - 8}`)] : [])));
    }
    out.push(tweakIt(s, isText));

    // Auto layout / Layout
    const layoutRows = [];
    if (al) {
      layoutRows.push(h('div', { class: 'ds-line' },
        segIcons([['column', 'stack-v', 'Vertical layout'], ['row', 'stack-h', 'Horizontal layout'], ['grid', 'grid', 'Grid']], grid ? 'grid' : dir,
          (v) => (v === 'grid' ? setProps({ display: 'grid' }) : setProps({ display: /inline/.test(st.display) ? 'inline-flex' : 'flex', 'flex-direction': v })), 'grow3'),
        end(flex ? h('button', { class: 'ds-ib' + (st['flex-wrap'] === 'wrap' ? ' on' : ''), title: 'Wrap', html: I.wrap, onclick: () => set('flex-wrap', st['flex-wrap'] === 'wrap' ? 'nowrap' : 'wrap') }) : null)));
    }
    layoutRows.push(sub('Dimensions'));
    const dim = (v) => (varName(v) ? v : /^-?\d*\.?\d+px$/.test(String(v).trim()) ? String(Math.round(parseFloat(v))) : String(v));
    layoutRows.push(h('div', { class: 'ds-line' }, row(field('width', { lead: 'W', title: 'Width', fmt: dim }), field('height', { lead: 'H', title: 'Height', fmt: dim })), end()));
    layoutRows.push(h('div', { class: 'ds-line' }, row(sizeSelect('width'), sizeSelect('height')), end()));
    if (flex) {
      const jc = st['justify-content'], ai = st['align-items'];
      const between = /space-/.test(jc);
      const [rr, cc] = dir === 'row' ? [pos3(ai), between ? -1 : pos3(jc)] : [between ? -1 : pos3(jc), pos3(ai)];
      const cells = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        const on = r === rr && (c === cc || between) && (between ? true : true) && (between ? true : c === cc);
        const btn = h('button', { class: 'ds-cell' + (on ? ' on' : '') + (between && r === rr ? ' between' : ''), title: `Align ${['top', 'middle', 'bottom'][r]} ${['left', 'center', 'right'][c]}`,
          onclick: () => {
            const [j, a] = dir === 'row' ? [FLEX3[c], FLEX3[r]] : [FLEX3[r], FLEX3[c]];
            setProps(between ? { 'align-items': a } : { 'justify-content': j, 'align-items': a });
          } }, h('i'));
        cells.push(btn);
      }
      layoutRows.push(sub('Alignment', 'Gap'));
      layoutRows.push(h('div', { class: 'ds-line tall' },
        row(h('div', { class: 'ds-align' + (isEdited('justify-content') || isEdited('align-items') ? ' ch' : '') }, ...cells),
          h('div', { class: 'ds-col' },
            field('gap', { icon: dir === 'row' ? 'gapH' : 'gapV', title: 'Gap between items' }),
            select1('justify-content', [['fixed', 'Fixed gap'], ['space-between', 'Auto (space between)']], { value: between ? 'space-between' : 'fixed', edited: isEdited('justify-content') && between,
              title: 'Gap mode', onpick: (v) => set('justify-content', v === 'space-between' ? 'space-between' : 'flex-start') }))),
        end()));
    } else if (grid) {
      layoutRows.push(h('div', { class: 'ds-line' }, row(field('gap', { icon: 'gapH', title: 'Gap' }), null), end()));
    }
    // Padding: horizontal and vertical, or each side.
    const pT = currentValue('padding-top'), pR = currentValue('padding-right'), pB = currentValue('padding-bottom'), pL = currentValue('padding-left');
    const four = fourSides || pL !== pR || pT !== pB;
    layoutRows.push(sub('Padding'));
    if (!four) {
      layoutRows.push(h('div', { class: 'ds-line' },
        row(field('padding-left', { also: ['padding-right'], icon: 'padH', title: 'Horizontal padding' }), field('padding-top', { also: ['padding-bottom'], icon: 'padV', title: 'Vertical padding' })),
        end(h('button', { class: 'ds-ib', title: 'Padding for each side', html: I.sides, onclick: () => { fourSides = true; paintPanel(); } }))));
    } else {
      layoutRows.push(h('div', { class: 'ds-line' }, row(field('padding-left', { icon: 'padL', title: 'Left padding' }), field('padding-top', { icon: 'padT', title: 'Top padding' })),
        end(h('button', { class: 'ds-ib on', title: 'One field per axis', html: I.sides, onclick: () => { fourSides = false; paintPanel(); } }))));
      layoutRows.push(h('div', { class: 'ds-line' }, row(field('padding-right', { icon: 'padR', title: 'Right padding' }), field('padding-bottom', { icon: 'padB', title: 'Bottom padding' })), end()));
    }
    const clip = /hidden|clip/.test(currentValue('overflow') || st.overflow || '');
    // The screen's own frame: the setting belongs to the screen, and applies at once.
    const screen = (s.crumbs || []).length <= 2 && ctx.manifest.screens?.find((x) => x.id === sel.L.opts.screen?.());
    if (canClip(ctx, screen)) layoutRows.push(h('label', { class: 'ds-check' }, h('input', { type: 'checkbox', 'data-fs': 'clip-screen', checked: clips(screen), onchange: (e) => setClip(ctx, screen, e.target.checked) }), h('span', null, 'Clip content')));
    else layoutRows.push(h('label', { class: 'ds-check' }, h('input', { type: 'checkbox', checked: clip, onchange: (e) => set('overflow', e.target.checked ? 'hidden' : 'visible') }), h('span', null, 'Clip content')));
    out.push(section(al ? 'Auto layout' : 'Layout', layoutRows, {
      buttons: al
        ? [{ icon: 'minus', title: 'Remove auto layout', onclick: () => setProps({ display: /inline/.test(st.display) ? 'inline-block' : 'block' }) }]
        : isText ? [] : [{ icon: 'plus', title: 'Add auto layout (vertical)', onclick: () => setProps({ display: 'flex', 'flex-direction': 'column' }) }],
    }));

    // Appearance
    const hidden = currentValue('display') === 'none';
    out.push(section('Appearance', [
      sub('Opacity', 'Corner radius'),
      h('div', { class: 'ds-line' }, row(
        field('opacity', { icon: 'opacity', title: 'Opacity', step: 1, fmt: (v) => (varName(v) ? v : Math.round(parseFloat(v || 1) * 100) + '%'), parse: (x) => { const n = parseFloat(x); return Number.isFinite(n) ? String(Math.max(0, Math.min(100, n)) / 100) : x; } }),
        field('border-radius', { icon: 'radius', title: 'Corner radius' })), end()),
    ], { buttons: [{ icon: hidden ? 'eyeOff' : 'eye', on: hidden, title: hidden ? 'Show this layer' : 'Hide this layer', onclick: () => set('display', hidden ? null : 'none') }] }));

    // Typography
    if (textish || isText) {
      const weights = [['100', 'Thin'], ['200', 'Extra Light'], ['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semi Bold'], ['700', 'Bold'], ['800', 'Extra Bold'], ['900', 'Black']];
      const align = currentValue('text-align');
      out.push(section('Typography', [
        isText ? textField() : null,
        h('div', { class: 'ds-line' }, field('font-family', { wide: true, title: 'Font family', fmt: (v) => String(v).split(',')[0].replace(/["']/g, '').trim() || v }), end()),
        h('div', { class: 'ds-line' }, row(select1('font-weight', weights, { title: 'Weight', other: (v) => v }), field('font-size', { icon: 'text', title: 'Font size' })), end()),
        sub('Line height', 'Letter spacing'),
        h('div', { class: 'ds-line' }, row(field('line-height', { icon: 'lineHeight', title: 'Line height', fmt: (v) => (v === 'normal' ? 'Auto' : fmtPx(v)), parse: (x) => (/^auto$/i.test(x.trim()) ? 'normal' : /^-?\d*\.?\d+$/.test(x.trim()) && parseFloat(x) > 4 ? x.trim() + 'px' : x.trim()) }),
          field('letter-spacing', { icon: 'letterSpacing', title: 'Letter spacing', fmt: (v) => (v === 'normal' ? '0' : fmtPx(v)) })), end()),
        h('div', { class: 'ds-line' }, segIcons([['left', 'alignL', 'Align left'], ['center', 'alignC', 'Align center'], ['right', 'alignR', 'Align right'], ['justify', 'alignJ', 'Justify']],
          align === 'start' ? 'left' : align === 'end' ? 'right' : align, (v) => set('text-align', v), isEdited('text-align') ? 'ch' : ''), end()),
        !isText ? h('div', null, sub('Text color'), colorRow('color', { title: 'Text color' })) : null,
      ]));
    }

    // Fill: a text layer's fill is its text color (as in Figma); anything else's is its background.
    const fillProp = isText ? 'color' : 'background-color';
    const fillEmpty = !isText && clear(computed('background-color')) && !varName(currentValue('background-color'));
    const fillRows = fillEmpty ? [] : [colorRow(fillProp, { remove: isText ? null : () => set('background-color', 'transparent'), removeTitle: 'Remove fill' })];
    if (isText && !clear(computed('background-color'))) fillRows.push(colorRow('background-color', { title: 'Background', remove: () => set('background-color', 'transparent'), removeTitle: 'Remove background' }));
    const bgImg = currentValue('background-image');
    if (bgImg && bgImg !== 'none') fillRows.push(h('div', { class: 'ds-line' }, field('background-image', { wide: true, icon: 'image', title: 'Image or gradient', tokens: false }), end()));
    out.push(section('Fill', fillRows, { dim: fillEmpty, buttons: fillEmpty ? [{ icon: 'plus', title: 'Add fill', onclick: () => set('background-color', '#FFFFFF') }] : [] }));

    // Stroke
    const bw = parseFloat(computed('border-width')) || 0, bs = currentValue('border-style');
    const stroked = bw > 0 && bs !== 'none';
    out.push(section('Stroke', stroked ? [
      colorRow('border-color', { title: 'Stroke color', remove: () => setProps({ 'border-style': 'none', 'border-width': '0px' }), removeTitle: 'Remove stroke' }),
      h('div', { class: 'ds-line' }, row(field('border-width', { icon: 'stroke', title: 'Stroke weight' }), select1('border-style', [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']], { title: 'Stroke style' })), end()),
    ] : [], { dim: !stroked, buttons: stroked ? [] : [{ icon: 'plus', title: 'Add stroke', onclick: async () => {
      // On the app's own border colour when it has one (a token named like border / line / stroke / divider).
      const t = (await tokens()).filter((x) => x.kind === 'color' && /border|line|stroke|divider|outline/i.test(x.name)).sort((a, b) => a.name.length - b.name.length)[0];
      setProps({ 'border-width': '1px', 'border-style': 'solid', 'border-color': t ? `var(${t.name})` : '#D9D9D9' });
    } }] }));

    // Effects
    const shadow = currentValue('box-shadow');
    const hasShadow = shadow && shadow !== 'none';
    const inset = /\binset\b/.test(shadow || '');
    const glass = currentValue('--glass'), hasGlass = isGlass(glass) || !!varName(glass);
    out.push(section('Effects', [...(hasShadow ? [
      h('div', { class: 'ds-line' },
        select1('box-shadow:type', [['drop', 'Drop shadow'], ['inner', 'Inner shadow']], { value: inset ? 'inner' : 'drop', edited: isEdited('box-shadow'), icon: 'shadow', wide: true, title: 'Shadow type',
          onpick: (v) => set('box-shadow', v === 'inner' ? (varName(shadow) ? computed('box-shadow') : shadow).replace(/^(?!inset)/, 'inset ') : (varName(shadow) ? computed('box-shadow') : shadow).replace(/\binset\s*/g, '')) }),
        end(h('button', { class: 'ds-ib', title: 'Remove shadow', html: I.minus, onclick: () => set('box-shadow', 'none') }))),
      h('div', { class: 'ds-line' }, field('box-shadow', { wide: true, title: 'Shadow (x y blur spread color)', fmt: (v) => v }), end()),
    ] : []), ...(hasGlass ? glassRows(glass) : [])], { dim: !hasShadow && !hasGlass, buttons: [
      ...(hasShadow ? [] : [{ icon: 'plus', title: 'Add drop shadow', onclick: () => set('box-shadow', '0px 4px 12px rgba(0, 0, 0, 0.15)') }]),
      ...(hasGlass ? [] : [{ icon: 'glass', title: 'Add glass', onclick: () => set('--glass', glassCss(GLASS_DEFAULT)) }]),
    ] }));

    const mine = edits.filter((e) => e.selector === s.selector);
    if (mine.length) out.push(section('Changes to this layer', [changesList(mine, true)]));
    return out;
  }

  // ---------- make this a tweak ----------
  /** One click asks the agent to put this layer's text, color or visibility in the Tweaks panel (a task, like Send). */
  function tweakIt(s, isText) {
    if (!ctx.requestTweak) return null;
    // A filled layer (a button) is its fill and its text; a text layer is its text color.
    const bg = s.styles?.['background-color'], fg = s.styles?.color;
    const color = clear(bg) ? `text ${fg}` : `fill ${bg} · text ${fg}`;
    const ask = async (prop) => {
      await ctx.requestTweak({
        request: 'layer', prop, type: LAYER_PROPS[prop].type, device: sel.L.f.device.id, anchor: anchorFor(sel.L, s),
        layer: { target: s.target, tag: s.label?.tag, text: s.text, selector: s.selector, within: s.within, source: s.source, rect: s.rect, path: s.path, color },
      });
    };
    const chip = (prop, label, title) => h('button', { class: 'ds-tw-chip', title, onclick: () => ask(prop) }, label);
    return h('div', { class: 'ds-tweakit', title: 'Ask your agent to add a tweak for this layer' },
      h('span', { class: 'ds-tw-lead', html: I.token }), h('span', { class: 'ds-tw-q' }, 'Make this a tweak'),
      h('div', { class: 'ds-tw-chips' },
        isText ? chip('text', 'Text', 'A text tweak for what this says (long text, other copy, another language)') : null,
        chip('color', 'Color', 'A color tweak for this layer’s color'),
        chip('visibility', 'Show / hide', 'A toggle that shows or hides this layer'),
        chip('auto', 'Agent picks', 'Let the agent decide what about this layer is worth a tweak')));
  }

  /** Glass has settings of its own, all kept in one value, or follows a glass token. */
  function glassRows(value) {
    const remove = end(h('button', { class: 'ds-ib', title: 'Remove glass', html: I.minus, onclick: () => set('--glass', 'none') }));
    const head = field('--glass', { icon: 'glass', wide: true, title: 'Glass', fmt: () => 'Glass' });
    head.querySelector('input')?.setAttribute('readonly', '');
    if (varName(value)) return [h('div', { class: 'ds-line' }, head, remove)];
    const one = ([key, title, , , , , about]) => h('label', { class: 'ds-glass', title: about }, h('span', null, title),
      field('--glass', { lead: title[0], title, tokens: false, fmt: (v) => String(parseGlass(v)?.[key] ?? 0), parse: (x) => glassCss({ ...parseGlass(currentValue('--glass')), [key]: parseFloat(x) || 0 }) }));
    const rows = [];
    for (let i = 0; i < GLASS_FIELDS.length; i += 2) rows.push(h('div', { class: 'ds-line' }, row(...GLASS_FIELDS.slice(i, i + 2).map(one)), end()));
    return [h('div', { class: 'ds-line' }, head, remove), ...rows];
  }

  function textField() {
    const v = currentValue('text');
    const edited = isEdited('text');
    const t = h('textarea', { class: 'ds-in ds-text', rows: Math.min(5, Math.max(1, Math.ceil(v.length / 36))), 'data-prop': 'text', spellcheck: 'true', placeholder: 'Text' });
    t.value = v;
    const liveSet = debounce(() => set('text', t.value, { live: true }), 140);
    t.addEventListener('input', liveSet);
    t.addEventListener('change', () => { liveSet.cancel(); set('text', t.value); });
    t.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); t.blur(); } });
    return h('div', { class: 'ds-line' }, h('div', { class: 'ds-f wide area' + (edited ? ' ch' : ''), title: edited ? 'Text changed (Alt-click the T to undo)' : 'Text' },
      h('span', { class: 'ds-lead icon', html: I.text, onclick: (e) => { if (e.altKey && edited) set('text', null); } }), t), end());
  }

  const STATUS = {
    draft: ['Preview · not in code', 'warn'], sent: ['Sent to agent', 'info'], working: ['Agent is coding it', 'info'],
    question: ['Agent has a question', 'warn'], done: ['Coded · preview off', 'ok'], accepted: ['Accepted', 'ok'],
  };
  function changesList(list = edits, compact = false) {
    if (!list.length) return h('p', { class: 'ds-empty' }, 'No design changes yet.');
    const order = ['draft', 'question', 'working', 'sent', 'done'];
    const sorted = list.slice().sort((a, b) => order.indexOf(statusOf(a)) - order.indexOf(statusOf(b)));
    return h('div', { class: 'ds-changes' + (compact ? ' compact' : '') }, ...sorted.map((e) => {
      const st = statusOf(e);
      const [label, tone] = STATUS[st] || [st, ''];
      const draft = st === 'draft';
      return h('div', { class: 'ds-change st-' + st },
        h('div', { class: 'ds-change-head' },
          compact ? null : h('button', { class: 'ds-change-el', title: e.selector, onclick: () => selectEdit(e) }, e.label?.layer || labelText(e.label)),
          h('span', { class: 'chip ' + tone, title: st === 'done' ? 'The agent says it is in your code. The preview is off, so you see the code. Accept it in the comment thread.' : null }, label),
          h('div', { class: 'grow' }),
          draft ? h('button', { class: 'ds-ib', title: 'Discard this layer’s changes', onclick: () => revertEdit(e), html: I.close }) : null,
          !draft && e.task ? h('button', { class: 'btn small ghost', title: 'Open the task', onclick: () => ctx.comments.goTo(ctx.comments.find(e.task)) }, 'Task') : null),
        compact || !e.anchor ? null : h('div', { class: 'ds-change-place' }, placeOf(e.anchor, ctx.manifest)),
        h('ul', null, ...Object.entries(e.props).map(([p, v]) => h('li', null,
          h('span', { class: 'p' }, p === 'data-fs-variant' ? 'Variant' : p),
          h('span', { class: 'from' }, show(v.from)), ' → ', h('span', { class: 'to' + (varName(v.to) ? ' tok' : '') }, show(v.to)),
          offToken(p, v.to) ? h('span', { class: 'chip warn off', title: 'Typed by hand, not a token. The agent will use your closest token or ask.' }, 'custom') : null,
          draft ? h('button', { class: 'ds-x', title: 'Undo this change', onclick: () => revertEdit(e, p) }, '×') : null))));
    }));
  }
  const offToken = (p, to) => !!TOKEN_KINDS[KIND[p]] && !varName(to) && !/^(none|auto|0|0px|normal|transparent|inherit|fit-content|100%)$/.test(String(to).trim());
  const show = (v) => { const t = varName(v); return t ? '◆ ' + short(t) : String(v ?? '').replace(/\s+/g, ' ').slice(0, 38); };

  function paintFooter() {
    if (!footEl) return;
    const list = drafts();
    const n = nProps(list);
    const off = list.reduce((a, e) => a + Object.entries(e.props).filter(([p, v]) => offToken(p, v.to)).length, 0);
    const listening = ctx.mp?.listening?.() || [];
    const ta = h('textarea', { class: 'ds-in ds-note', rows: 2, placeholder: 'Note for the agent (optional): “use the secondary button style”' });
    ta.value = note;
    ta.addEventListener('input', () => { note = ta.value; });
    footEl.replaceChildren(...(n ? [
      h('div', { class: 'ds-foot-sum' }, h('b', null, `${n} design ${n === 1 ? 'change' : 'changes'} not in your code yet`),
        off ? h('span', null, ` · ${off} not on a token`) : null),
      ta,
      h('div', { class: 'row' },
        h('button', { class: 'btn primary grow ds-send', title: listening.length ? `${listening[0]} is listening and starts right away` : ctx.chat?.ready() ? `${ctx.chat.agentName()} starts right away` : 'Makes a task for your agent (tell it “listen for my comments” or “go through my comments”)', html: I.send + '<span>Send to agent to code</span>', onclick: sendToAgent }),
        h('button', { class: 'btn ghost', title: 'Throw these changes away (⌘Z brings them back)', onclick: discardDrafts }, 'Discard')),
      h('p', { class: 'ds-foot-hint' }, listening.length ? `${listening[0]} is listening.` : ctx.chat?.ready() ? `${ctx.chat.agentName()} codes them in your stack.` : 'Your agent codes them in your stack. It picks them up when you say “go through my comments”, or right away if it’s listening.'),
    ] : [h('p', { class: 'ds-foot-hint' }, edits.length ? 'Nothing waiting to send. Sent changes show until the agent finishes.' : 'Design changes you make show here before you send them.')]));
  }

  // Keep the caret where it was when the panel is drawn again.
  function focusOf() {
    const a = document.activeElement;
    if (!a || !panel.contains(a) || !a.dataset?.prop) return null;
    return { prop: a.dataset.prop, tag: a.tagName, s: a.selectionStart, e: a.selectionEnd };
  }
  function restoreFocus(k) {
    if (!k) return;
    const t = panel.querySelector(`${k.tag.toLowerCase()}[data-prop="${CSS.escape(k.prop)}"]`);
    if (!t) return;
    t.focus({ preventScroll: true });
    try { t.setSelectionRange(k.s, k.e); } catch {}
  }

  // ---------- zoom (Prototype and Flow; Canvas has its own) ----------
  // Pinch or ⌘-scroll zooms at the pointer, − / + / Fit in the corner, - = 0 on the keyboard. Scrolling over a screen
  // still scrolls the app; scrolling beside it, or dragging the empty stage, pans. Always on, Design mode or not.
  const zm = { z: 1, tx: 0, ty: 0, row: null };
  // The same control as Canvas's zoom (zoom-controls.js, in a cv-tools bar), so it looks identical on every tab.
  const zc = zoomControls({ out: () => zoomBy(1 / 1.25), inn: () => zoomBy(1.25), fit: () => zoomReset(), fitKey: '0' });
  const zoomLabel = zc.label;
  const zoomEl = zc.el;
  zoomEl.classList.add('ds-zoom');
  const stageEl = () => (ctx.route?.name === 'canvas' ? null : document.querySelector('#view .stage') || document.querySelector('.stage'));
  function zoomRow() {
    const st = stageEl();
    const r = st?.querySelector('.stage-row') || null;
    if (r !== zm.row) { if (zm.row) zm.row.style.transform = ''; zm.row = r; zm.z = 1; zm.tx = zm.ty = 0; }
    return r;
  }
  function zoomApply() {
    const r = zoomRow();
    if (!r) return;
    r.style.transformOrigin = '0 0';
    r.style.transform = zm.z === 1 && !zm.tx && !zm.ty ? '' : `translate(${zm.tx}px, ${zm.ty}px) scale(${zm.z})`;
    zoomLabel.textContent = Math.round(zm.z * 100) + '%';
    ctx.comments?.rescale?.();
    for (const L of overlays) paintBadge(L);
  }
  /** Zoom by a factor, keeping the point under (cx, cy) (page px; default the stage's middle) where it is. */
  function zoomBy(k, cx, cy) {
    const r = zoomRow(), st = stageEl();
    if (!r || !st) return;
    if (cx == null) { const b = st.getBoundingClientRect(); cx = b.left + b.width / 2; cy = b.top + b.height / 2; }
    const b = r.getBoundingClientRect();
    const ox = b.left - zm.tx, oy = b.top - zm.ty; // where the row sits unzoomed
    const lx = (cx - b.left) / zm.z, ly = (cy - b.top) / zm.z;
    const nz = Math.min(8, Math.max(0.25, zm.z * k));
    zm.tx = cx - ox - lx * nz; zm.ty = cy - oy - ly * nz; zm.z = nz;
    zoomApply();
  }
  function zoomReset() { zm.z = 1; zm.tx = zm.ty = 0; zoomApply(); }
  function zoomShow() {
    const st = stageEl();
    zoomEl.hidden = !st;
    if (st && zoomEl.parentElement !== st.parentElement) st.parentElement?.append(zoomEl);
    zoomRow(); zoomLabel.textContent = Math.round(zm.z * 100) + '%';
  }
  document.addEventListener('wheel', (e) => {
    const st = stageEl();
    if (!st || !st.contains(e.target) || ctx.present) return; // present: the zoom is parked (CSS), the app scrolls
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); return; }
    if (e.target.closest('.ds-layer.on')) return; // over a screen: the app scrolls
    if (zm.z === 1 && !zm.tx && !zm.ty) return;
    e.preventDefault();
    zm.tx -= e.deltaX; zm.ty -= e.deltaY; zoomApply();
  }, { capture: true, passive: false });
  let pan = null;
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (!open && !ctx.hand && zm.z === 1 && !zm.tx && !zm.ty) return; // not designing: only pan once zoomed in (the hand pans always)
    if (ctx.present) return;
    const st = stageEl();
    if (!st || !st.contains(e.target) || e.target.closest('.ds-layer.on, .frame-label, button, select, input, .ds-zoom')) return;
    pan = { x: e.clientX, y: e.clientY, tx: zm.tx, ty: zm.ty, moved: false };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!pan) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!pan.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    pan.moved = true;
    document.documentElement.classList.add('ds-panning');
    zm.tx = pan.tx + dx; zm.ty = pan.ty + dy; zoomApply();
  }, true);
  document.addEventListener('pointerup', () => { if (pan) { pan = null; document.documentElement.classList.remove('ds-panning'); } }, true);

  // ---------- open / close ----------
  window.addEventListener('fs-flow', ({ detail }) => {
    if (dev && detail.ready && detail.busy < 0 && !detail.playing) {
      if (pending) live().forEach(restoreLayer);
      else if (sel) reselect();
    }
  });
  function setDev(v, params) {
    setOpen(v, v);
    if (!v) return;
    if (params?.get('layer')) {
      pending = { surface: params.get('surface'), screen: params.get('screen'), selector: params.get('layer') };
      live().forEach(restoreLayer);
    }
  }
  function setOpen(v, inspect = dev) {
    v = !!v && (inspect || enabled());
    const nextDev = v && inspect;
    if (open === v && dev === nextDev) return;
    if (dev !== nextDev) {
      dev = nextDev;
      pending = null;
      document.documentElement.classList.toggle('dev-mode', dev);
      const [path, query] = location.hash.split('?');
      const q = new URLSearchParams(query);
      q.delete('layer');
      if (dev) q.set('dev', '1'); else q.delete('dev');
      ctx.setHash((path || '#/prototype') + (q.size ? '?' + q : ''));
    }
    open = v;
    document.documentElement.classList.toggle('designing', open);
    if (dev) { closeTokens(); ctx.view?.closeProps?.(); }
    if (open) ctx.comments?.setOpen(false);
    if (!open) { closeTokens(); if (sel?.L.f.bridge) sel.L.f.rpc('editClear').catch(() => {}); sel = null; }
    for (const L of overlays) { syncOverlay(L); if (L.f.bridge) L.f.rpc('editMode', { on: open }).catch(() => {}); }
    paintPanel();
    if (open) { treeSoon(); live().forEach(checkBridge); void ctx.whereUsed?.ensure(); }
    zoomShow();
    ctx.onDesignOpen?.(open);
  }
  function paint() {
    for (const L of [...overlays]) { if (!L.el.isConnected) { overlays.delete(L); continue; } syncOverlay(L); }
    if (open) { paintPanel(); treeSoon(); } else paintFooter();
    ctx.renderTopbar();
  }

  window.addEventListener('keydown', (e) => {
    if (ctx.share?.isOpen() || document.querySelector('.build-dialog[open]')) return;
    if (!open) {
      // Zoom keys work without Design mode too (Prototype and Flow; Canvas has its own).
      const t = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if (t || e.metaKey || e.ctrlKey || e.altKey || !stageEl() || ctx.present) return; // present fills the window itself
      if (e.key === '=' || e.key === '+') { e.preventDefault(); e.stopImmediatePropagation(); zoomBy(1.25); }
      else if (e.key === '-') { e.preventDefault(); e.stopImmediatePropagation(); zoomBy(1 / 1.25); }
      else if (e.key === '0') { e.preventDefault(); e.stopImmediatePropagation(); zoomReset(); }
      return;
    }
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (!dev && (e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z') && !typing) { e.preventDefault(); e.stopImmediatePropagation(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.metaKey || e.ctrlKey) && stageEl() && ['=', '+', '-', '0'].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); if (e.key === '0') zoomReset(); else zoomBy(e.key === '-' ? 1 / 1.25 : 1.25); return; }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') {
      e.stopImmediatePropagation();
      if (tokPop) closeTokens();
      else if (sel && sel.snap.crumbs.length > 1) nav('parent');
      else if (sel) deselect();
      else setOpen(false);
    } else if (e.key === 'Enter' && sel) { e.preventDefault(); nav('child'); }
    else if (stageEl() && (e.key === '=' || e.key === '+')) { e.preventDefault(); e.stopImmediatePropagation(); zoomBy(1.25); }
    else if (stageEl() && e.key === '-') { e.preventDefault(); e.stopImmediatePropagation(); zoomBy(1 / 1.25); }
    else if (stageEl() && e.key === '0') { e.preventDefault(); e.stopImmediatePropagation(); zoomReset(); }
  }, true);
  window.addEventListener('resize', () => { for (const L of overlays) paintBadge(L); });

  // Another tab (or the agent) changed the changes.
  function onServer(data) { if (data && data.from === clientId) return; load(); }

  paintPanel();
  return {
    setDev, isDev: () => dev, devLink: link,
    sendPreview: f => sendTo(f),
    figmaDrafts: () => drafts().map(({target,path,props})=>({target,path,props})),
    async importFigma(rows) {
      remember(null);
      for (const { layer: s, screen, prop, from, to } of rows) {
        const variant = screen.variant ?? null;
        let edit = drafts().find(e => e.selector === s.selector && e.route === s.route && e.variant === variant && e.scope === 'screen' && (prop !== 'data-fs-variant' || e.path === s.path));
        if (!edit) {
          edit = { id: newId('e'), selector: s.selector, scope: 'screen', variant, route: s.route, path: s.path,
            label: s.label, target: s.target, anchor: { view: 'prototype', screen: screen.id }, rect: s.rect,
            device: ctx.device(screen.device).id, theme: ctx.prefs.theme, author: ctx.comments?.author() || null,
            created: new Date().toISOString(), props: {} };
          edits.push(edit);
        }
        edit.props[prop] = { from: edit.props[prop]?.from ?? from, to,
          ...(prop === 'data-fs-variant' && { component: s.component, path: s.path }) };
        edit.updated = new Date().toISOString();
      }
      await changed(true);
    },
    sourceHint: (frame) => frame && sel?.L.f === frame ? sel.snap.source : null,
    load, layer, removeLayer(el) {
      const overlay = [...overlays].find((entry) => entry.el === el);
      if (!overlays.delete(overlay)) return;
      if (sel?.L === overlay) deselect();
      if (open) treeSoon();
    }, setOpen, toggle: () => setOpen(!open), isOpen: () => open, panel,
    /** For the Canvas Layers panel: a live screen's layer tree (null when it can't be read), and its kind icons. */
    async screenTree(f, { open: openIds = [], closed = [] } = {}) {
      if (!f?.bridge || stale(overlayOf(f))) return null;
      return f.rpc('editTree', { open: openIds, closed }, 4000).catch(() => null);
    },
    icons: I,
    /** The live screen showing `screen` (null when none is on stage). */
    frameForScreen(screen) {
      const all = live().filter((L) => L.f.bridge);
      const hit = all.filter((L) => L.opts.screen?.() === screen);
      return (hit.find((L) => sel && sel.L === L) || hit[0] || (all.length === 1 && !all[0].opts.screen ? all[0] : null))?.f || null;
    },
    screenOfFrame(f) { return overlayOf(f)?.opts.screen?.() ?? null; },
    /** Open Design on one layer of a live screen (from the Canvas Layers panel). */
    async pickInScreen(f, node) {
      const L = overlayOf(f);
      if (!L || !f.bridge) return false;
      setOpen(true);
      if (!open) return false;
      const snap = await f.rpc('editPickId', { node }, 3000).catch(() => null);
      if (!snap) return false;
      L.closed.clear();
      select(L, snap);
      return true;
    },
    count: () => nProps(drafts()),
    icon: I.design, onComments, onServer, enabled,
    /** The where-used map learned more screens: the inspector's "used on" line keeps up. */
    onWhereUsed() { if (sel) paintPanel(); },
    /** A view is mounting: its old overlays go. */
    reset() { closeTokens(); sel = null; overlays.clear(); zm.row = null; zm.z = 1; zm.tx = zm.ty = 0; if (open) paintPanel(); setTimeout(zoomShow, 0); },
    /** Zoom changed: keep boxes and badges crisp. */
    rescale() { for (const L of overlays) paintBadge(L); },
    onTheme() { tokenCache = new Map(); if (sel) refresh(); },
    onTokens() { lintModel = null; if (sel) paintPanel(); },
  };
}

function tagName(l) {
  if (!l) return '';
  return l.name ? `${l.tag}[${l.name}]` : l.id ? `${l.tag}#${l.id}` : l.cls ? `${l.tag}.${l.cls}` : l.tag;
}
function labelText(l) {
  if (!l) return 'layer';
  return `${tagName(l)}${l.text ? ` “${l.text.slice(0, 28)}”` : ''}`;
}
/** rgb(…) → #rrggbb for the native color picker. */
function toHex(c) {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(c || '');
  if (!m) return /^#[0-9a-f]{6}$/i.test(c || '') ? c : null;
  return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('');
}
/** How a color reads in a field: hex without # like Figma ("F3F5F8"), anything else as written. */
function hexOf(v) {
  const hx = toHex(v);
  return hx ? hx.slice(1).toUpperCase() : String(v || '');
}
function alphaOf(c) {
  const m = /rgba\([^)]*,\s*([\d.]+)\s*\)/.exec(c || '');
  return m ? parseFloat(m[1]) : 1;
}
