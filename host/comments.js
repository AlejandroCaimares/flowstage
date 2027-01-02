// Comments in the host: pins on screens (Canvas, Prototype, Flow), threads, and the Comments panel.
// Storage: the dev server writes comments.json next to flowstage.json; a shared (exported) copy shows the
// comments it was exported with and keeps the viewer's own in the browser, to download and send back.
import { ago, h } from './util.js';
import { partName, applyOps, emptyStore, hashOf, isSent, lastActivity, mentionOf, newId, opsFile, placeOf, readStore, scopeKey } from './comments-core.js';
import { BOTH, TASK_SAYS, activeTasks, lastStep, taskState } from './chat-core.js';
import { isSignoff } from './signoff-core.js';
import { AGENT_LOGOS } from './agent-logos.js';
import { beforeAfter, versions } from './before-after.js';
import { createVoice } from './voice.js';

const SPARK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5l1.5 4.1 4.1 1.5-4.1 1.5L8 12.7 6.5 8.6 2.4 7.1l4.1-1.5zM12.8 10.6l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>';
const EYE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const EYE_OFF = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 3.7A6.4 6.4 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.7 2.2M4.2 4.9A11.3 11.3 0 0 0 1.5 8S3.9 12.5 8 12.5a6.5 6.5 0 0 0 3.2-.8M6.6 6.6a2 2 0 0 0 2.8 2.8M2 2l12 12"/></svg>';
const AIM = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.500 5V3.500a1 1 0 0 1 1-1H5M11 2.500h1.500a1 1 0 0 1 1 1V5M5 13.500H3.500a1 1 0 0 1-1-1V11"/><path d="M7 7l6.500 2.400-2.800 1.300L9.400 13.500z" fill="currentColor"/></svg>';
const UP = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3.500M4 7.200L8 3.200l4 4"/></svg>';
const DOWN = UP.replace('<svg ', '<svg style="transform:rotate(180deg)" ');
const TO_SIDE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="2"/><path d="M10 3h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2z" fill="currentColor"/></svg>';
const TO_FLOAT = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 7V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><rect x="8" y="9" width="6.5" height="5" rx="1.2" fill="currentColor"/></svg>';
const SEND = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3.5M4 7.2L8 3.2l4 4"/></svg>';
const SPOT = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5V3h2.5M10.500 3H13v2.500M13 10.500V13h-2.500M5.500 13H3v-2.500"/></svg>';
const STOP = '<svg width="16" height="16" viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor"/></svg>';
const CLOSE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const BACK = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 4L5.5 8l4 4"/></svg>';
const BUBBLE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2.5 3.8c0-.7.6-1.3 1.3-1.3h8.4c.7 0 1.3.6 1.3 1.3v6c0 .7-.6 1.3-1.3 1.3H7l-3 2.4v-2.4h-.2c-.7 0-1.3-.6-1.3-1.3z"/></svg>';

// ---------- storage ----------
function devStore(ctx) {
  return {
    kind: 'dev',
    async load() {
      const r = await fetch('__fs/comments', { cache: 'no-store' });
      if (!r.ok) throw new Error('Could not load comments');
      const o = await r.json();
      return { store: readStore(o.store), me: o.me || null };
    },
    async send(ops) {
      const r = await fetch('__fs/comments', { method: 'POST', body: JSON.stringify({ ops }) });
      const o = await r.json().catch(() => ({}));
      if (!r.ok || !o.ok) throw new Error(o.error || 'Could not save the comment');
      return readStore(o.store);
    },
    // On a hosted dev server, guests delete only what they wrote (the server checks too).
    mine: (id, author) => !ctx.guest || author === (localStorage.getItem('flowstage:author') || ''),
  };
}

function staticStore(key) {
  let base = emptyStore();
  const readLocal = () => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
  const merged = () => { const s = structuredClone(base); applyOps(s, readLocal()); return s; };
  return {
    kind: 'static',
    async load() {
      try { const r = await fetch('__fs/comments.json', { cache: 'no-store' }); if (r.ok) base = readStore(await r.json()); } catch {}
      return { store: merged(), me: null };
    },
    async send(ops) {
      localStorage.setItem(key, JSON.stringify([...readLocal(), ...ops]));
      return merged();
    },
    ops: readLocal,
    clear() { localStorage.removeItem(key); return merged(); },
    // In a shared copy, people delete only what they wrote here.
    mine: (id) => readLocal().some((o) => o.op === 'add' && o.comment.id === id) || readLocal().some((o) => o.op === 'reply' && o.reply.id === id),
  };
}

// A published link whose host saves comments (flowstage publish --to cloudflare|netlify|vercel): the dev server's
// protocol, served by the host. Everyone is a guest there; if the host has no storage, comments stay in the browser.
function liveStore(ctx, key) {
  const dev = devStore({ ...ctx, guest: true });
  const local = staticStore(key);
  let on = true;
  return {
    get kind() { return on ? 'live' : 'static'; },
    async load() {
      if (on) { try { return await dev.load(); } catch { on = false; } }
      return local.load();
    },
    send: (ops) => (on ? dev.send(ops) : local.send(ops)),
    mine: (id, author) => (on ? author === (localStorage.getItem('flowstage:author') || '') : local.mine(id)),
    ops: () => local.ops(), clear: () => local.clear(),
  };
}

// ---------- the module ----------
export function createComments(ctx) {
  const m = () => ({ ...ctx.manifest, screens: [...(ctx.manifest.screens || []), ...(ctx.components.data?.stories || [])] });
  const key = 'flowstage:comments:' + (ctx.manifest.name || 'project') + (ctx.manifest.__handoff ? ':' + ctx.manifest.__exported : '');
  const backend = ctx.static ? (ctx.liveComments ? liveStore(ctx, key) : staticStore(key)) : devStore(ctx);
  let store = emptyStore();
  let me = null;
  let open = false;     // a panel is open = pin mode (click a screen to drop a pin)
  let pinning = false;  // …and clicking a screen drops a pin (the comment cursor). Off = the normal cursor, panel still open
  let asking = false;   // the ask box is open: clicking a screen asks the agent about that part, with no panel
  let channel = 'people'; // which panel: 'people' = comments for people, 'agent' = tasks for the agent
  let filter = 'open';  // open | resolved | all
  let pendingFocus = null; // a comment to open once its pin is on screen
  let pop = null;       // the floating composer / thread
  let side = null;      // the thread kept in the sidebar: { id, ch: which panel, el, key }
  const drafts = new Map(); // replies typed and not sent, by comment: they move with the thread
  /** Its thread is open, floating or in the sidebar. */
  const isShown = (id) => pop?.id === id || (open && !!side && side.id === id && side.ch === channel);
  const markOn = () => document.querySelectorAll('.cm-pin[data-id], .cm-item[data-id]').forEach((p) => p.classList.toggle('on', isShown(p.dataset.id)));
  let pinsHidden = !!ctx.prefs.hideComments; // Shift+C: no pins on the screens (the panel still lists everything)
  const layers = new Set();

  let aiming = false; // E: the next click picks a part for the agent
  const placing = () => asking || aiming || (open && pinning);
  const forAgents = () => asking || aiming || (open && channel === 'agent');

  const author = () => localStorage.getItem('flowstage:author') || me || '';
  const setAuthor = (v) => { v = String(v || '').trim(); if (v) localStorage.setItem('flowstage:author', v); };
  const numberOf = (c) => store.comments.indexOf(c) + 1;
  const visible = (c) => filter === 'all' || (filter === 'resolved' ? c.resolved : !c.resolved);
  // Sign-off records are comments too (signoff-core.js): never pins or people's comments; a "changes requested" sent to the agent is a task.
  const inChannel = (c, ch) => (ch === 'agent' ? !!c.task : !c.task && !isSignoff(c));
  const isNote = (c) => !isSignoff(c); // the comments that belong on screens, rows and badges

  let loadedOnce = false;
  // Answers can overtake each other: one that was asked for before the one shown now is old, and changes nothing.
  let asked = 0, shownAsk = 0;
  const isOld = (n) => { if (n < shownAsk) return true; shownAsk = n; return false; };
  async function load() {
    const n = ++asked;
    try { const r = await backend.load(); me = r.me; loadedOnce = true; if (isOld(n)) return; store = r.store; }
    catch (e) { ctx.toast(e.message, 'error'); }
    refresh();
  }

  async function send(ops) {
    const n = ++asked;
    try {
      const next = await backend.send(ops);
      if (isOld(n)) await load(); // what is shown may be from before this was saved
      else { store = next; refresh(); }
      return true;
    }
    catch (e) { ctx.toast(e.message, 'error', 5000); return false; }
  }

  function refresh() {
    // A comment for people that was sent to the agent: its thread goes on in the Agent panel.
    if (side?.ch === 'people' && !ctx.static && store.comments.find((c) => c.id === side.id)?.task) {
      const here = open && channel === 'people';
      side.ch = 'agent';
      if (here) setOpen(true, 'agent', false);
    }
    paintAll(); paintPanel(); ctx.renderTopbar(); ctx.view?.onComments?.(); ctx.design?.onComments(); ctx.tweaksPanel?.onComments?.(); ctx.signoff?.refresh();
    if (pop && pop.kind === 'thread') {
      const c = store.comments.find((x) => x.id === pop.id);
      const pin = c && anchorEl(c);
      // Drawn again with the new replies, keeping what the person is typing (and where) so nothing is lost mid-reply.
      const typing = fieldsOf(pop.el);
      if (c && pin) { showThread(c, pin); restoreFields(pop.el, typing); }
      else if (typing.some((f) => f.value.trim())) { /* deleted under them: keep the popover open so the text survives */ }
      else closePop();
    }
    if (afterPop && !busy()) { const f = afterPop; afterPop = null; setTimeout(f, 0); } // e.g. the reply just went
  }

  // What is typed in a popover's fields (name, text), and which one has the caret.
  function fieldsOf(el) {
    return [...el.querySelectorAll('textarea, input')].map((f) => ({ cls: f.className, value: f.value, focus: document.activeElement === f, s: f.selectionStart, e: f.selectionEnd }));
  }
  function restoreFields(el, saved) {
    const now = [...el.querySelectorAll('textarea, input')];
    for (const f of saved) {
      const t = now.find((x) => x.className === f.cls);
      if (!t) continue;
      if (f.value) { t.value = f.value; t.dispatchEvent(new Event('input')); }
      if (f.focus) { t.focus({ preventScroll: true }); try { t.setSelectionRange(f.s, f.e); } catch {} }
    }
  }
  /** Someone is writing in a popover (a new comment, or a reply with text): don't pull it out from under them. */
  const busy = () => !!pop && (pop.kind === 'compose' || fieldsOf(pop.el).some((f) => f.value.trim()));
  let afterPop = null; // something waiting for the popover to close (a manifest reload)

  const nothingHere = () => ctx.toast('Nothing there to pick. For the whole screen, click its name.');

  // ---------- pin layers: one per screen on stage, sized in device px ----------
  /**
   * opts: { w, h, anchor: () => anchor|null (where a new pin would go), match: (comment) => bool, where?: 'why not here' }
   * Returns the layer element; the view puts it over the screen.
   */
  function layer(opts) {
    const el = h('div', { class: 'cm-layer', style: `width:${opts.w}px;height:${opts.h}px`, 'data-mp-key': opts.key || null });
    const L = { el, opts, cache: new Map() };
    el.addEventListener('click', (e) => {
      if (!placing() || e.target.closest('.cm-pin')) return;
      e.stopPropagation(); e.preventDefault();
      const a = opts.anchor();
      if (!a) return ctx.toast(opts.where || 'Pause first to comment on this step.');
      const b = el.getBoundingClientRect();
      const x = Math.round(((e.clientX - b.left) / b.width) * opts.w), y = Math.round(((e.clientY - b.top) / b.height) * opts.h);
      // Ask the app what is under the pin, so "make this orange" says what "this" is.
      const look = opts.inspect ? Promise.resolve(opts.inspect(x, y, forAgents() ? how(L.up || 0) : {})).catch(() => null) : Promise.resolve(null);
      const go = () => compose(L, { ...a, x, y }, look);
      if (!forAgents() || !opts.inspect) return go();
      // Empty space is not a part. An app that is still starting: write meanwhile.
      const wait = new Promise((r) => setTimeout(r, 400));
      Promise.race([look, wait]).then((part) => {
        if (!placing()) return;
        if (part?.tag !== 'none') return go();
        nothingHere();
      });
    });
    el.addEventListener('dblclick', (e) => { if (placing()) e.stopPropagation(); });
    // Asking the agent: outline the part under the pointer, so a click is on what the person means.
    let at = null, looking = false;
    /** For the agent: one part, and a little beside it counts too, more so when the screen is small. */
    const how = (up) => ({ part: true, near: 10 * scaleOf(L), up });
    const unmark = () => { at = null; L.up = 0; L.of = null; L.hover?.remove(); L.hover = null; };
    L.unmark = unmark;
    const lookAt = async () => {
      if (looking) return;
      looking = true;
      while (at && !at.seen) {
        const now = at;
        now.seen = true;
        // A screen that shows its picture starts its app first: say so when that takes a moment.
        const slow = setTimeout(() => { if (at && placing()) { L.hover?.remove(); L.hover = markEl(L, { rect: { x: 0, y: 0, w: opts.w, h: opts.h } }, 'Getting this screen ready…'); } }, 250);
        const asked = L.up || 0;
        let info = await Promise.resolve(opts.inspect(now.x, now.y, how(asked))).catch(() => null);
        // Another part than before: back to the one a click most likely means.
        if (asked && info?.pick && info.pick.of !== L.of) { L.up = 0; info = await Promise.resolve(opts.inspect(now.x, now.y, how(0))).catch(() => null); }
        clearTimeout(slow);
        if (info?.pick) { L.of = info.pick.of; if (at?.seen !== false || at !== now) L.up = info.pick.up; } // pressed again meanwhile: that one counts
        if (!at || pop?.draft || !forAgents() || !placing()) { L.hover?.remove(); L.hover = null; continue; }
        const key = JSON.stringify([info?.selector, info?.rect]);
        if (L.hover?.dataset.at === key) continue;
        L.hover?.remove();
        L.hover = markEl(L, info);
        if (L.hover) { L.hover.dataset.at = key; L.hover.classList.add('hover'); }
      }
      looking = false;
    };
    /** The outlined part, one size larger (1) or smaller (-1). */
    L.resize = (by) => { if (!at || !L.hover) return false; L.up = (L.up || 0) + by; at.seen = false; lookAt(); return true; };
    if (opts.inspect) {
      el.addEventListener('pointermove', (e) => {
        if (!placing() || !forAgents() || pop?.draft || e.target.closest('.cm-pin')) return unmark();
        const b = el.getBoundingClientRect();
        at = { x: Math.round(((e.clientX - b.left) / b.width) * opts.w), y: Math.round(((e.clientY - b.top) / b.height) * opts.h) };
        lookAt();
      });
      el.addEventListener('pointerleave', unmark);
    }
    layers.add(L);
    paintLayer(L);
    return el;
  }

  function scaleOf(L) {
    const b = L.el.getBoundingClientRect();
    const s = b.width / L.opts.w || 1;
    return Math.min(8, Math.max(0.6, 1 / s)); // pins keep about the same size on screen at any zoom
  }

  /**
   * Where an anchor sits in a layer: its x,y, or (agents' comments and pointing) the centre of a named element,
   * found by the layer's own frame (so it follows the element as layouts change). Unknown yet: resolve, then repaint.
   */
  function pointIn(L, a) {
    if (a.x != null) return { x: a.x, y: a.y };
    if (!a.target) return null;
    const k = `${L.opts.epoch ? L.opts.epoch() : ''}|${a.target}`;
    if (L.cache.has(k)) return L.cache.get(k);
    L.cache.set(k, null);
    Promise.resolve(L.opts.resolve ? L.opts.resolve(a.target) : null).catch(() => null).then((pt) => {
      L.cache.set(k, pt && pt.x != null ? pt : { x: L.opts.w / 2, y: L.opts.h / 2, loose: true });
      paintLayer(L);
    });
    return null;
  }

  /** The layer for a screen or app by name, in the current view (agents point at "cart" or "phone"). */
  function findLayer(name) {
    const live = [...layers].filter((L) => L.el.isConnected);
    return live.find((L) => L.opts.key === name) || live.find((L) => [`card:${name}`, `app:${name}`, `flow:${name}`].includes(L.opts.key))
      || live.find((L) => L.opts.shows && L.opts.shows() === name) || null;
  }

  /** A ring around a screen an agent is changing, or that waits for the person. */
  function paintRing(L) {
    const jobs = ctx.static ? null : ctx.chat?.job;
    const top = pinsHidden || ctx.static ? null : activeTasks(store.comments.filter((c) => c.task && !c.resolved && !scopeKey(c.anchor) && L.opts.match(c)), jobs ? store.comments.map((c) => c.task && jobs(c.id)).filter(Boolean) : [])
      .find((x) => ['choose', 'question', 'stuck', 'done', 'working'].includes(x.state));
    if ((L.ring?.dataset.state || '') === (top?.state || '')) return;
    L.ring?.remove();
    L.ring = top ? h('div', { class: 'cm-ring', 'data-state': top.state, style: `border-radius:${L.opts.radius || '0'}` }) : null;
    if (L.ring) { L.el.style.setProperty('--pin-k', scaleOf(L)); L.el.prepend(L.ring); }
  }

  function paintLayer(L) {
    const { el, opts } = L;
    paintRing(L);
    el.classList.toggle('placing', placing());
    el.classList.toggle('placing-agent', placing() && forAgents());
    if (!placing()) L.unmark(); // its own cursor: a spark, not the comment bubble
    if (!el.firstElementChild && !store.comments.some((c) => isNote(c) && opts.match(c))) return; // most screens on a big board
    el.style.setProperty('--pin-k', scaleOf(L));
    el.querySelectorAll('.cm-pin:not(.draft)').forEach((p) => p.remove());
    for (const c of store.comments) {
      if (!(visible(c) || isShown(c.id) || pendingFocus === c.id) || !isNote(c) || !opts.match(c)) continue; // a thread just resolved keeps its pin until it is closed
      // Hidden pins: only the one whose thread is open (or being gone to) shows.
      if (pinsHidden && !isShown(c.id) && pendingFocus !== c.id) continue;
      const pt = pointIn(L, c.anchor);
      if (!pt) continue;
      const k = scaleOf(L), flip = (pt.y < 30 * k ? ' below' : '') + (pt.x > opts.w - 30 * k ? ' left' : '');
      const pin = h('button', { class: 'cm-pin' + flip + (pt.loose ? ' loose' : '') + (c.kind === 'agent' ? ' agent' : '') + (c.task ? ' task st-' + stateOf(c) : '') + (c.resolved ? ' resolved' : '') + (isShown(c.id) ? ' on' : ''), style: `left:${pt.x}px;top:${pt.y}px`, 'data-id': c.id, title: `${c.author || 'Someone'}: ${c.text.slice(0, 80)}${pt.loose ? ` (“${c.anchor.target}” is not on this screen now)` : ''}` },
        c.task && !c.resolved ? h('i', { html: SPARK }) : null, h('span', null, String(numberOf(c))));
      pin.addEventListener('click', (e) => { e.stopPropagation(); if (ctx.prefs.threadSide && dockable(c)) { dock(c); typeIn(side.el); } else showThread(c, pin); });
      pin.addEventListener('pointerdown', (e) => e.stopPropagation()); // not a canvas pan
      pin.addEventListener('dblclick', (e) => e.stopPropagation());
      el.append(pin);
    }
  }

  function paintAll() {
    for (const L of [...layers]) { if (!L.el.isConnected) { layers.delete(L); continue; } paintLayer(L); }
  }

  /** Zoom or fit changed: keep pins the same size and the popover beside its pin. */
  function rescale() {
    for (const L of [...layers]) if (!L.el.isConnected) layers.delete(L);
    // Read every scale, then write: in turns, each read would lay the whole board out again.
    const scales = [...layers].filter((L) => L.el.firstElementChild).map((L) => [L, scaleOf(L)]);
    for (const [L, k] of scales) L.el.style.setProperty('--pin-k', k);
    placePop();
  }

  /** What a comment's popover sits beside: its pin, or (a note on a flow step or a whole flow) its row in the Flows panel. */
  const scopeEl = (key) => key && document.querySelector(`[data-cm-scope="${CSS.escape(key)}"]`);
  /** A sign-off task's thread sits beside the status pill of its screen or flow. */
  const signoffEl = (c) => [...document.querySelectorAll(`.so-pill[data-so-key="${CSS.escape(c.signoff.of + ':' + (c.anchor.flow || c.anchor.screen))}"]`)].find((x) => x.offsetParent) || null;
  function anchorEl(c) {
    // A tweak request's row in the Tweaks panel (and anything else that shows a thread outside the screens).
    const row = document.querySelector(`[data-cm-thread="${CSS.escape(c.id)}"]`);
    if (row && row.offsetParent) return row;
    if (isSignoff(c)) return signoffEl(c);
    const k = scopeKey(c.anchor);
    return k ? scopeEl(k) : document.querySelector(`.cm-pin[data-id="${CSS.escape(c.id)}"]`);
  }

  // ---------- popover: composer and thread ----------
  function closePop(swap) {
    if (!pop) return;
    pop.el.stopVoice?.();
    pop.el.remove();
    pop.draft?.remove();
    pop.mark?.remove();
    const was = pop.kind === 'thread' && store.comments.find((c) => c.id === pop.id);
    pop = null;
    markOn();
    if (was && (pinsHidden || !visible(was)) && swap !== true) paintAll(); // its pin goes away with it
    if (afterPop && swap !== true) { const f = afterPop; afterPop = null; setTimeout(f, 0); }
  }

  function placePop() {
    if (!pop) return;
    // Beside the part it is about, so that stays in view.
    let target = pop.mark?.isConnected ? pop.mark : pop.draft || pop.pin;
    // Rows in the Flows panel are drawn again when anything changes: find the new one.
    if (target && !target.isConnected && pop.signoff) target = pop.pin = signoffEl(pop.signoff);
    if (target && !target.isConnected && pop.scope) target = pop.pin = scopeEl(pop.scope);
    if (target && !target.isConnected && pop.id) target = pop.pin = document.querySelector(`[data-cm-thread="${CSS.escape(pop.id)}"]`) || target;
    // Pins are drawn again too (the Canvas redraws, someone replies): stay with the new one.
    if (target && !target.isConnected && pop.id) target = pop.pin = document.querySelector(`.cm-pin[data-id="${CSS.escape(pop.id)}"]`) || target;
    if (!target || !target.isConnected) return closePop();
    const r = target.getBoundingClientRect();
    const W = pop.el.offsetWidth || 300, H = pop.el.offsetHeight || 160;
    const beside = pop.el.classList.contains('ask-part') ? 16 : 10;
    let x = r.right + beside, y = r.top - 6;
    if (x + W > innerWidth - 12) x = r.left - W - beside;
    // A task's conversation goes beside its screen, and leaves all of it in view.
    const on = pop.kind === 'thread' && pop.el.classList.contains('for-agent') && target.closest('.cm-layer')?.getBoundingClientRect();
    if (on) {
      const right = on.right + 20, left = on.left - W - 20;
      if (right + W < innerWidth - 12) { x = right; y = on.top; } else if (left > 12) { x = left; y = on.top; }
    }
    if (pop.at) { x = Math.min(pop.at[0], innerWidth - W - 8); y = pop.at[1]; }
    if (x < 12 && pop.mark === target) { x = Math.min(r.left, innerWidth - W - 12); y = r.bottom + 10 + H > innerHeight - 12 ? r.top - H - 28 : r.bottom + 10; }
    x = Math.max(12, x);
    y = Math.max(60, Math.min(y, innerHeight - H - 12));
    pop.el.style.left = x + 'px'; pop.el.style.top = y + 'px';
  }

  function openPop(kind, el, extra) {
    closePop(true); // one popover for another: anything waiting for it to close waits on
    // An app that focuses something on its own (a flow step, an autofocus after a reload) must not take the caret
    // from the popover. The person clicking into the app is different: then the pointer is over that app's frame.
    el.addEventListener('focusout', (e) => {
      const f = e.target;
      if (!/^(TEXTAREA|INPUT)$/.test(f.tagName)) return;
      const s = f.selectionStart, en = f.selectionEnd;
      setTimeout(() => {
        const a = document.activeElement;
        if (!pop || pop.el !== el || !f.isConnected || a?.tagName !== 'IFRAME' || pointerOver?.tagName === 'IFRAME') return;
        f.focus({ preventScroll: true });
        try { f.setSelectionRange(s, en); } catch {}
      }, 0);
    });
    pop = { kind, el, ...extra };
    document.body.append(el);
    placePop();
    requestAnimationFrame(placePop);
  }

  /** Only people's comments have it, and it can stay empty. */
  const nameField = () => {
    if (author()) return null;
    const el = h('input', { class: 'fs-input cm-name', placeholder: 'Your name (optional)', 'aria-label': 'Your name (optional)', value: '' });
    el.addEventListener('keydown', (e) => { if (sendKey(e)) { e.preventDefault(); el.parentElement?.querySelector('textarea')?.focus(); } });
    return el;
  };

  /** An outline around the element a pin sits on (layer px), so the person sees what "this" is. */
  function markEl(L, info, label = partName(info)) {
    const r = info && info.rect;
    if (!r || !r.w || !r.h) return null;
    const el = h('div', { class: 'cm-mark', style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;--pin-k:${scaleOf(L)};border-radius:${info.radius || info.styles?.borderRadius || '3px'}` },
      h('span', r.y < 24 * scaleOf(L) ? { class: 'inside' } : null, label));
    L.el.append(el);
    return el;
  }

  const agentNames = () => [...new Set([...(ctx.mp?.agents?.() || []), 'Claude'])];

  // ---------- send to agent ----------
  /** Can this comment be sent (again)? Not when it's already waiting, being worked on, or closed. */
  const sendable = (c) => !c.resolved && !isSent(c) && c.task?.status !== 'working';
  const sendOp = (c, to) => ({ op: 'send', id: c.id, to: to || c.task?.to || 'agent', by: author() || null, at: new Date().toISOString() });
  /** After sending: say whether an agent got it now, or how to get one listening. */
  // Who's listening is read before sending: a waiting agent stops listening the moment it gets the task.
  const listeners = () => (ctx.static ? [] : ctx.mp?.listening?.() || []);
  let told = false;
  function sentToast(n, label, on = listeners(), asked = null) {
    told = true;
    const here = ctx.static ? [] : ctx.mp?.agents?.() || [];
    const what = label || (n === 1 ? 'Sent' : `${n} sent`);
    if (on.length) ctx.toast(`${what} to ${on[0]}. It's on its way.`);
    else if (ctx.chat?.ready()) { // Flowstage runs an agent for each
      ctx.chat.runTasks().then((ok) => {
        if (!ok) return;
        const behind = n === 1 && ctx.chat.job(asked || store.comments.filter(isSent).at(-1)?.id)?.behind;
        if (asked && !behind) return; // it just appeared in the row of agents
        ctx.toast(behind ? `${what}. It starts when ${blockerName(behind)} is done.` : ctx.chat.both() ? `${what}. ${ctx.chat.agentName()} each make a version.` : `${what}. ${ctx.chat.agentName()} is on it.`);
      });
    }
    else if (here.length) ctx.toast(`${what}. ${here[0]} picks it up when it's free.`, 'info', 5000);
    else ctx.toast(`${what}. No agent is listening. Open Agent chat (A) to start one here.`, 'info', 7000);
  }
  /** What a waiting task waits for, in words. */
  const blockerName = (id) => { const c = store.comments.find((x) => x.id === id); return c ? `“${c.text.length > 40 ? c.text.slice(0, 39) + '…' : c.text}”` : id === 'chat' ? 'the chat’s answer' : 'another agent'; };
  /** A task about all of a screen: its pin in the corner, below the ones that are there. */
  const wholeAnchor = (L, a) => ({ ...a, whole: true, x: Math.round(L.opts.w - 14), y: 84 + (store.comments.filter((c) => c.anchor?.whole && !c.resolved && c.anchor.screen === a.screen).length % 8) * 36 });
  // Pointing for the agent, a screen's name is the whole screen.
  const namedLayer = (e) => {
    if (!placing() || !forAgents() || e.target.closest?.('button, a, input, select')) return null;
    const el = e.target.closest?.('.cv-title, .frame-label')?.closest('.cv-card, .surface')?.querySelector('.cm-layer');
    return (el && [...layers].find((L) => L.el === el)) || null;
  };
  const wholeOf = (L) => ({ tag: 'html', rect: { x: 0, y: 0, w: L.opts.w, h: L.opts.h }, radius: L.opts.radius });
  let named = null;
  document.addEventListener('pointerover', (e) => {
    const L = pop?.draft ? null : namedLayer(e);
    if (L === named) return;
    named?.unmark();
    named = L;
    if (L) { L.unmark(); L.hover = markEl(L, wholeOf(L)); L.hover.classList.add('hover'); }
  });
  document.addEventListener('click', (e) => {
    const L = namedLayer(e), a = L?.opts.anchor();
    if (!a?.screen) return;
    e.stopPropagation(); e.preventDefault();
    compose(L, wholeAnchor(L, a), Promise.resolve(wholeOf(L)));
  }, true);
  /** The ask box, about a whole screen: a task with its pin in the screen's corner. false = that screen is not on stage. */
  async function askScreen(text, screen) {
    const L = findLayer(screen), a = L?.opts.anchor();
    if (a?.screen !== screen) return false;
    const men = mentionOf(text, [...agentNames(), 'Codex']);
    const c = { id: newId('c'), anchor: wholeAnchor(L, a), text: men?.text.trim() || text, author: author() || 'Someone', created: new Date().toISOString(), theme: ctx.prefs.theme, device: L.opts.device, task: { to: men?.to || 'agent', status: 'open' } };
    if (ctx.prefs.tweaks && Object.keys(ctx.prefs.tweaks).length) c.tweaks = { ...ctx.prefs.tweaks };
    const on = listeners();
    if (!(await send([{ op: 'add', comment: c }, sendOp(c, c.task.to)]))) return false;
    setAsking(false);
    sentToast(1, null, on, c.id);
    return true;
  }
  async function sendToAgent(list) {
    list = list.filter(sendable);
    if (!list.length) return;
    const on = listeners();
    if (await send(list.map((c) => sendOp(c)))) sentToast(list.length, null, on);
  }
  const SEND_LABEL = 'Send to agent';

  /**
   * The composer. On a screen: L = the layer, anchor has x,y and look = what is under it.
   * On a flow step or a whole flow (no pin): L = null, opts = { at: row element, above: earlier comments, context, title }.
   */
  function compose(L, anchor, look, opts = {}) {
    const draft = L ? h('div', { class: 'cm-pin draft', style: `left:${anchor.x}px;top:${anchor.y}px` }, h('span', null, '+')) : null;
    if (L) { L.el.style.setProperty('--pin-k', scaleOf(L)); L.el.append(draft); }
    look = look || Promise.resolve(null);
    const forAgent = forAgents(); // the ask box and the Agent panel make tasks, the Comments panel never does
    // Another part was clicked while writing: what is written stays.
    const typed = pop?.kind === 'compose' ? pop.el.querySelector('textarea')?.value || '' : '';
    const fromBox = forAgent ? ctx.chat?.draft() || '' : ''; // typed in the ask box first, then clicked what it is about
    L?.unmark();
    let info = null;
    const name = forAgent ? null : nameField();
    const text = h('textarea', { class: 'cm-text', rows: forAgent ? 1 : 3, 'data-fs': forAgent ? 'ask-part-input' : null });
    if (opts.prefill || typed || fromBox) text.value = opts.prefill || typed || fromBox;
    const post = forAgent ? h('button', { class: 'btn icon primary cm-reply', html: SEND, title: 'Send (Enter)', 'aria-label': SEND_LABEL, 'data-fs': 'ask-part-send' }) : h('button', { class: 'btn primary' });
    const taker = h('span', { class: 'cm-taker' });
    const picker = forAgent && ctx.chat?.ready() ? ctx.chat.picker('part') : null, voice = forAgent ? createVoice(text, () => { paint(); placePop(); }, 'part-mic') : null;
    const what = h('div', { class: 'cm-what muted' }, forAgent && L?.opts.inspect ? 'Looking…' : null), sizes = h('div', { class: 'cm-sizes' });
    const title = h('b', { class: 'cm-title' });
    const paint = () => {
      const men = forAgent ? mentionOf(text.value, agentNames()) : null;
      if (forAgent) {
        const who = men && men.to !== 'agent' ? agentNames().find((n) => n.toLowerCase() === men.to) || men.to : ctx.chat?.ready() ? ctx.chat.agentName() : 'Your agent';
        taker.replaceChildren(faceOf({ kind: 'agent', author: who }), who);
        taker.hidden = !!picker && !men;
        if (picker) picker.pick.hidden = !taker.hidden;
        text.style.height = 'auto';
        if (text.scrollHeight) text.style.height = Math.min(text.scrollHeight, 180) + 'px';
      } else { title.textContent = opts.title || 'New comment'; post.textContent = 'Comment'; }
      text.placeholder = !forAgent ? 'Add a comment for people' : anchor.whole ? 'What should change on this screen?' : info ? `Change ${partName(info)}…` : 'What should change here?';
      post.disabled = !text.value.trim() || (men && !men.text.trim());
    };
    /** The same spot, one part larger or smaller. */
    const size = (by, label, icon) => h('button', { type: 'button', class: 'btn icon ghost cm-size', title: label, 'aria-label': label, 'data-fs': by > 0 ? 'part-up' : 'part-down', disabled: !(by > 0 ? info.pick.more : info.pick.less), html: icon,
      onclick: () => { look = Promise.resolve(L.opts.inspect(anchor.x, anchor.y, { part: true, near: 10 * scaleOf(L), up: info.pick.up + by })).catch(() => null).then((x) => x || info); look.then(found); text.focus(); } });
    const found = (x) => {
      if (!pop || pop.el !== el) return;
      if (x?.tag === 'none') { // the app took a while to say there is nothing here
        if (!text.value.trim()) { closePop(); nothingHere(); return; }
        x = null;
      }
      info = x;
      if (info && L) {
        pop.mark?.remove();
        pop.mark = markEl(L, info);
        draft.hidden = forAgent && !!pop.mark;
        sizes.replaceChildren(...(info.pick ? [size(1, 'Larger part', UP), size(-1, 'Smaller part', DOWN)] : []));
        what.replaceChildren(...[forAgent ? h('i', { html: SPOT }) : 'On ', h('b', null, partName(info)), info.source?.file ? h('span', null, ' · ' + info.source.file.split('/').slice(-2).join('/')) : null].filter(Boolean));
        paint();
        placePop();
      } else if (L && forAgent) what.textContent = 'This spot';
    };
    look.then(found);
    const submit = async () => {
      let t = text.value.trim();
      if (!t) return;
      voice?.stop();
      if (name) setAuthor(name.value);
      const men = forAgent ? mentionOf(t, agentNames()) : null;
      if (men) t = men.text.trim();
      if (!t) return;
      post.disabled = true;
      info = await Promise.race([look, new Promise((r) => setTimeout(r, 4000, info))]); // sent before the part was known
      if (info?.tag === 'none') info = null;
      if (info?.pick) { info = { ...info }; delete info.pick; }
      const r = forAgent && info?.rect;
      if (anchor.whole) info = null;
      else if (r?.w) anchor = { ...anchor, x: Math.round(Math.min(L.opts.w - 4, r.x + r.w)), y: Math.round(Math.max(4, r.y)) }; // its pin on the corner, not on the words
      const d = ctx.device();
      const c = { id: newId('c'), anchor: info?.target ? { ...anchor, target: info.target } : anchor, text: t, author: author() || 'Someone', created: new Date().toISOString(), theme: ctx.prefs.theme, device: L?.opts.device || d.id };
      if (info || opts.context) c.context = info || opts.context;
      if (ctx.prefs.tweaks && Object.keys(ctx.prefs.tweaks).length) c.tweaks = { ...ctx.prefs.tweaks };
      if (men || forAgent) c.task = { to: men ? men.to : 'agent', status: 'open' };
      closePop();
      const on = listeners();
      const ok = await send(c.task ? [{ op: 'add', comment: c }, sendOp(c, c.task.to)] : [{ op: 'add', comment: c }]);
      if (ok && fromBox) ctx.chat?.clearDraft();
      if (ok && asking) setAsking(false);
      if (ok) setAiming(false);
      if (ok && c.task) sentToast(1, `Task #${store.comments.findIndex((x) => x.id === c.id) + 1} sent`, on);
    };
    text.addEventListener('input', paint);
    text.addEventListener('keydown', (e) => { if (sendKey(e)) { e.preventDefault(); submit(); } if (e.key === 'Escape') { e.stopPropagation(); if (voice?.on()) voice.stop(); else closePop(); } });
    text.addEventListener('beforeinput', () => voice?.stop());
    post.addEventListener('click', submit);
    const el = forAgent ? h('div', { class: 'cm-pop for-agent ask-part' },
      picker?.menu || null, h('div', { class: 'cm-pop-head', title: placeOf(anchor, m()) }, what, h('div', { class: 'grow' }), sizes,
        h('button', { type: 'button', class: 'btn icon ghost cm-size', title: 'Close (Esc)', 'aria-label': 'Close', 'data-fs': 'part-close', html: CLOSE, onclick: closePop })),
      opts.above || null, text, voice.note, h('div', { class: 'cm-pop-foot' }, picker?.pick || null, taker, h('div', { class: 'grow' }), voice.wave, voice.button, post))
      : h('div', { class: 'cm-pop' + (L ? '' : ' scoped') },
      h('div', { class: 'cm-pop-head' }, title, h('span', { class: 'muted' }, placeOf(anchor, m())),
        L ? null : h('div', { class: 'grow' }), L ? null : h('button', { class: 'btn icon ghost', title: 'Close (Esc)', html: '&times;', onclick: closePop })),
      opts.above || null, what, name, text,
      h('div', { class: 'cm-pop-foot' }, h('div', { class: 'grow' }),
        h('button', { class: 'btn ghost', onclick: closePop }, 'Cancel'), post));
    el.stopVoice = voice?.stop;
    openPop('compose', el, { draft, pin: opts.at || null, scope: scopeKey(anchor) });
    paint(); // on the page now, so its height is known
    text.focus();
  }

  /** The comment button on a flow step or a flow in the Flows panel: what's there already, and a composer. */
  function note(at, anchor, context) {
    const key = scopeKey(anchor);
    const mine = store.comments.filter((c) => isNote(c) && c.anchor?.view === 'flow' && c.anchor.flow === anchor.flow && (anchor.scope === 'flow' ? c.anchor.scope === 'flow' : !c.anchor.scope || c.anchor.scope === 'step') && (anchor.scope === 'flow' || (c.anchor.step || 0) === anchor.step) && visible(c));
    const above = mine.length ? h('div', { class: 'cm-scope-list' }, ...mine.map((c) => h('button', { class: 'cm-item' + (c.resolved ? ' resolved' : ''), onclick: () => (scopeKey(c.anchor) ? showThread(c, scopeEl(key) || at) : goTo(c)) },
      h('div', { class: 'cm-item-head' }, h('span', { class: 'cm-num' }, String(numberOf(c))), h('b', null, c.author || 'Someone'), h('span', { class: 'muted' }, scopeKey(c.anchor) ? ago(c.created) : 'on the screen'), h('div', { class: 'grow' }), c.task ? taskChip(c) : null),
      h('p', null, c.text)))) : null;
    compose(null, anchor, null, { at, above, context, title: anchor.scope === 'flow' ? 'Comment on this flow' : `Comment on step ${anchor.step}` });
  }

  /** Who wrote it: the agent's mark, or a person's initial. */
  function faceOf(x) {
    const mark = x.kind === 'agent' && (x.author === 'both' || x.author === BOTH ? 'both' : /codex|gpt|openai/i.test(x.author) ? 'codex' : /claude/i.test(x.author) ? 'claude' : 'other');
    return h('i', { class: 'cm-face' + (mark === 'both' ? ' duo' : '') + (x.state ? ' st-' + x.state : ''), 'aria-hidden': 'true', html: mark ? AGENT_LOGOS[mark] || SPARK : null }, mark ? null : (x.author || 'S').trim().charAt(0).toUpperCase());
  }
  /** A task's mark: who has it, in a ring that says how it stands. */
  const taskFace = (c) => faceOf({ kind: 'agent', author: ctx.chat?.job(c.id)?.agent || c.task.by || (c.task.to !== 'agent' ? c.task.to : ctx.chat?.ready() ? ctx.chat.agentName() : ''), state: stateOf(c) });
  /** Sent, and nobody has it: no agent runs on it here, and none is here from a terminal. */
  const unstarted = (c) => isSent(c) && !ctx.static && !!ctx.chat?.available() && !ctx.chat.job(c.id) && !listeners().length && !ctx.mp?.agents?.().length;
  const stateOf = (c) => c.task && taskState(c, ctx.static ? null : ctx.chat?.job(c.id));
  /** What changed, in pictures: once the agent is done, for a task left on a screen. */
  const taskPictures = (c, onShow) => (!ctx.static && c.task?.status === 'done' && c.anchor.screen ? beforeAfter(c.id, c.task.at, { y: c.anchor.y, width: ctx.device(m().screens.find((s) => s.id === c.anchor.screen)?.device)?.w, onShow }) : null);
  /** A thread: floating beside its pin, or (docked) in the sidebar. The same conversation in both. */
  function threadEl(c, docked) {
    const status = c.task && !c.resolved ? c.task.status : null, who = c.task?.by || 'the agent';
    const reply = h('textarea', { class: 'cm-text', rows: 1, 'aria-label': 'Reply', placeholder: stateOf(c) === 'choose' ? 'Or say what both should change…' : status === 'question' ? `Answer ${who}…` : status === 'done' ? 'Not quite? Say what to change…' : c.task?.by || ctx.chat?.job(c.id) ? `Reply to ${c.task.by || ctx.chat.agentName(ctx.chat.job(c.id).agent)}…` : 'Reply…' });
    const grow = () => { if (!reply.isConnected) return; reply.style.height = 'auto'; reply.style.height = Math.min(reply.scrollHeight, 140) + 'px'; if (!docked) placePop(); };
    const name = c.task ? null : nameField();
    const send1 = h('button', { class: 'btn icon primary cm-reply', disabled: true, html: SEND, title: 'Reply (Enter)', 'aria-label': 'Reply' });
    const job0 = c.task && !ctx.static ? ctx.chat?.job(c.id) : null, running = job0 && stateOf(c) === 'working';
    const voice = c.task && !ctx.static ? createVoice(reply, () => reply.dispatchEvent(new Event('input')), 'thread-mic') : null;
    /** While the agent works, the button stops it, until there is something to send. */
    const paintSend = () => {
      const t = reply.value.trim(), halt = running && !t;
      send1.disabled = !t && !halt;
      if (!running) return;
      send1.innerHTML = halt ? STOP : SEND;
      send1.title = halt ? 'Stop' : 'Reply (Enter)'; send1.setAttribute('aria-label', halt ? 'Stop' : 'Reply');
      send1.dataset.fs = halt ? 'task-stop' : 'thread-reply';
    };
    const submit = async () => {
      const t = reply.value.trim();
      if (!t) return;
      voice?.stop();
      if (name) setAuthor(name.value);
      send1.disabled = true;
      const ops = [{ op: 'reply', parent: c.id, reply: { id: newId('r'), text: t, author: author() || 'Someone', created: new Date().toISOString() } }];
      // Answering the agent's question, or saying "not quite": the task goes back on its list.
      if (c.task && c.resolved) ops.push({ op: 'resolve', id: c.id, resolved: false, by: author() || null, at: new Date().toISOString() });
      const back = c.task && c.task.status !== 'open' && c.task.status !== 'working', again = ['stuck', 'stopped'].includes(stateOf(c)) || (unstarted(c) && ctx.chat.ready()), to = handTo;
      handTo = null;
      if (back) ops.push(sendOp(c)); // an answer, or "not quite": straight back to the agent
      // Empty the box first: the thread is drawn again with the reply in it, keeping only what is still being typed.
      reply.value = ''; drafts.delete(c.id);
      const on = listeners();
      if (!(await send(ops))) {
        drafts.set(c.id, t);
        const box = (pop?.id === c.id ? pop : side?.id === c.id ? side : null)?.el?.querySelector('textarea.cm-text');
        if (box && !box.value) { box.value = t; box.dispatchEvent(new Event('input')); box.focus(); }
      } else if (to) ctx.chat.handOver(c.id, to);
      else if (back) sentToast(1, 'Sent back', on);
      else if (again) ctx.chat.runTasks([c.id]);
    };
    let handTo = null;
    /** The other agent takes the task, with what is typed in the box. */
    const hand = (to) => { if (reply.value.trim()) { handTo = to; submit(); } else ctx.chat.handOver(c.id, to); };
    reply.value = drafts.get(c.id) || '';
    paintSend();
    reply.addEventListener('input', () => { paintSend(); if (reply.value) drafts.set(c.id, reply.value); else drafts.delete(c.id); grow(); });
    requestAnimationFrame(grow); // a draft that came along
    reply.addEventListener('keydown', (e) => { if (sendKey(e)) { e.preventDefault(); submit(); } if (e.key === 'Escape') { e.stopPropagation(); if (voice?.on()) voice.stop(); else if (docked) reply.blur(); else closePop(); } });
    reply.addEventListener('beforeinput', () => voice?.stop());
    send1.addEventListener('click', () => (running && !reply.value.trim() ? ctx.chat.stopTask(c.id) : submit()));
    const variation = c.context?.kind === 'variations';
    // The conversation: what you wrote on the right, everyone else on the left, and what the agent is waiting for.
    const all = [c, ...(c.replies || [])];
    const mine = (x) => x.kind !== 'agent' && (x.author || 'Someone') === (author() || 'Someone');
    const says = (x) => x.says || (x.kind === 'agent' && x !== c && ['question', 'done'].includes(c.task?.status) && x.created === c.task.at ? c.task.status : null);
    const asking = status === 'question' ? all.findLast((x) => says(x) === 'question') || all.findLast((x) => x.kind === 'agent') : null, choosing = stateOf(c) === 'choose';
    const msg = (x, i) => {
      const parent = i ? c : null, me = mine(x), said = says(x), before = all[i - 1];
      const joined = before && mine(before) === me && before.author === x.author && Date.parse(x.created) - Date.parse(before.created) < 5 * 60000;
      const del = backend.mine(x.id, x.author) && (parent || !variation) ? h('button', { class: 'btn icon ghost cm-del', title: parent ? 'Delete reply' : 'Delete comment', 'aria-label': parent ? 'Delete reply' : 'Delete comment', html: '&#x2715;',
        onclick: () => { closePop(); send([parent ? { op: 'delete', id: x.id, parent: c.id, by: x.author } : { op: 'delete', id: c.id, by: x.author }]); } }) : null;
      return h('div', { class: 'cm-msg' + (me ? ' mine' : '') + (joined ? ' joined' : '') + (said ? ' says-' + said : '') + (x.kind === 'agent' ? ' from-agent' : '') + (x === asking ? ' asking' : '') },
        joined || (c.task && (me || x.kind === 'agent')) ? null : h('div', { class: 'cm-msg-head' }, me ? null : faceOf(x), me ? null : h('b', null, x.author || 'Someone'), h('span', { class: 'muted' }, ago(x.created))),
        h('div', { class: 'cm-line' }, h('div', { class: 'cm-bubble' }, said && !(c.task && said === 'done') ? h('b', { class: 'cm-says' }, said === 'done' ? 'Done' : x === asking ? choosing ? 'Pick one' : 'Needs your answer' : x.author === BOTH ? 'Two versions' : 'Asked') : null, h('p', null, x.text)), del));
    };
    const now = () => new Date().toISOString();
    const accept = c.task && c.task.status === 'done' && !c.resolved;
    /** The end of the conversation: where the task stands, and what you can do about it. */
    const where = (accept) => {
      const job = ctx.static ? null : ctx.chat?.job(c.id);
      const act = (label, fs, onclick) => h('button', { class: 'btn small', 'data-fs': fs, onclick }, label);
      const other = job && ctx.chat.otherAgent(job.agent);
      const handBtn = () => (other ? h('button', { class: 'btn small ghost cm-hand', 'data-fs': 'task-hand', title: `${ctx.chat.agentName(other)} goes on from here`, onclick: () => hand(other) }, `Hand over to ${ctx.chat.agentName(other)}`) : null);
      if (c.resolved) {
        const by = (c.resolvedBy || '') === author() ? 'You' : c.resolvedBy || 'Someone';
        return h('p', { class: 'cm-event ok' }, `✓ ${by} ${c.task?.status === 'done' ? 'said it looks good' : 'resolved this'}${c.resolvedAt ? ' · ' + ago(c.resolvedAt) : ''}`);
      }
      if (accept) {
        const coded = ['design', 'edits'].includes(c.context?.kind);
        return h('div', { class: 'cm-review' }, coded ? h('span', null, 'It’s in your code now, and the preview is off.') : null,
          h('div', { class: 'row' }, h('button', { class: 'btn primary', 'data-fs': 'thread-good', onclick: () => send([{ op: 'resolve', id: c.id, resolved: true, by: author() || null, at: now() }]) }, 'Looks good'),
            h('button', { class: 'btn', 'data-fs': 'thread-not-quite', onclick: () => typeIn(el) }, 'Not quite'), handBtn()));
      }
      const st = stateOf(c);
      if (st === 'choose') return versions(c.id, job.versions, { pick: (agent) => ctx.chat.pick(c.id, agent), onShow: () => { if (!docked) placePop(); } });
      if (job?.versions && st === 'working') {
        return h('div', { class: 'cm-job' }, h('div', { class: 'vs-now' }, ...job.versions.map((v) => h('p', { class: 'vs-line' }, h('i', { class: 'ch-logo', html: AGENT_LOGOS[v.agent] }),
          v.status === 'done' ? h('span', null, 'Ready') : v.status === 'error' ? h('span', null, 'Could not finish') : h('span', { class: 'vs-step' }, (v.parts || []).findLast((p) => p.type === 'step')?.label || 'Getting started…')))));
      }
      if (job && st === 'working') {
        const steps = (job.parts || []).filter((p) => p.type === 'step').map((p) => p.label);
        return h('div', { class: 'cm-job' }, steps.length ? ctx.chat.steps(steps, true) : h('p', { class: 'ch-working', role: 'status' }, h('span', null, 'Getting started…')));
      }
      if (st === 'waiting') {
        const first = store.comments.find((x) => x.id === job.behind);
        return h('div', { class: 'cm-hold' }, h('b', null, 'Waiting its turn'), h('span', null, job.behind === 'busy' ? 'Three agents are already at work. This starts when one of them is done.' : `${blockerName(job.behind)} is changing this screen. This starts on its own when that’s done.`),
          h('div', { class: 'row' }, first ? act('See what it’s doing', 'task-blocker', () => goTo(first)) : null, act('Don’t start', 'task-stop', () => ctx.chat.stopTask(c.id))));
      }
      if (st === 'stuck' || st === 'stopped') return h('div', { class: 'cm-hold' + (st === 'stuck' ? ' warn' : '') }, h('b', null, st === 'stuck' ? `${ctx.chat.agentName(job.agent)} got stuck` : 'Stopped'),
        h('span', null, st === 'stuck' ? job.error : job.versions ? 'Nothing in the project was changed.' : 'What it had changed is kept.'), h('div', { class: 'row' }, act(st === 'stuck' ? 'Try again' : 'Go on', 'task-again', () => ctx.chat.runTasks([c.id])), handBtn()));
      if (status === 'working') return h('p', { class: 'ch-working', role: 'status' }, h('span', null, `${c.task.by || 'Your agent'} is working on it…`));
      if (unstarted(c)) {
        const ready = ctx.chat.ready();
        return h('div', { class: 'cm-hold' }, h('b', null, 'Not started yet'), h('span', null, ready ? 'This is saved, but no agent has picked it up.' : 'This is saved, but no agent is connected.'),
          h('div', { class: 'row' }, ready ? act(`Start ${ctx.chat.agentName()}`, 'task-start', () => ctx.chat.runTasks([c.id])) : act('Connect an agent', 'task-connect', () => { closePop(); side = null; setOpen(true, 'agent', false); })));
      }
      if (isSent(c)) return h('p', { class: 'cm-event' }, `Sent to your agent · ${ago(c.task.sent)}`);
      return null;
    };
    let stand = where(accept);
    // What it read and changed, folded into one line above what it says.
    const labels = !running && !job0?.versions ? (job0?.parts || []).filter((p) => p.type === 'step').map((p) => p.label) : [];
    const did = labels.length ? ctx.chat.steps(labels) : null, lastSaid = did && all.findLast((x) => x.kind === 'agent');
    const el = h('div', { class: (docked ? 'cm-side' : 'cm-pop') + ' thread' + (c.resolved ? ' is-resolved' : '') + (c.task ? ' for-agent' : '') },
      h('div', { class: 'cm-pop-head' },
        docked ? h('button', { class: 'btn icon ghost', title: side.ch === 'people' ? 'All comments' : ctx.chat?.available() ? 'Back to the chat' : 'All tasks', 'aria-label': 'Back', 'data-fs': 'thread-back', html: BACK, onclick: () => { side = null; paintPanel(); paintAll(); } }) : null,
        ...(c.task ? [taskFace(c), h('div', { class: 'cm-who', title: `Task #${numberOf(c)}` }, h('b', null, c.text), h('small', { title: placeOf(c.anchor, m()) }, [...(docked ? [] : ['Task', screenName(c)]), isSent(c) && !unstarted(c) && stateOf(c) === 'open' ? 'Sent' : TASK_SAYS[stateOf(c)]].filter(Boolean).join(' · ')))] : [h('span', { class: 'cm-num' }, String(numberOf(c))), h('div', { class: 'grow' })]),
        sendable(c) && !accept && !(c.task && c.task.status === 'question') ? h('button', { class: 'btn ghost cm-send', title: c.task ? 'Send this task to your agent now' : 'Make this a task and send it to your agent now', html: SPARK + '<span>Send to agent</span>', onclick: () => sendToAgent([c]) }) : null,
        accept || running || (variation && !c.resolved) ? null : h('button', { class: 'btn ghost cm-resolve' + (c.resolved ? ' on' : ''), title: c.resolved ? 'Reopen' : c.task ? 'Close this task without the agent' : 'Resolve', 'aria-label': c.resolved ? 'Reopen' : c.task ? 'Close this task' : 'Resolve',
          onclick: () => send([{ op: 'resolve', id: c.id, resolved: !c.resolved, by: author() || null, at: now() }, ...(c.task && c.resolved ? [{ op: 'task', id: c.id, status: 'open', by: author() || null, at: now() }] : [])]) }, c.resolved ? 'Reopen' : c.task ? '✓' : '✓ Resolve'),
        docked ? h('button', { class: 'btn icon ghost', title: 'Float beside the design', 'aria-label': 'Float beside the design', 'data-fs': 'thread-float', html: TO_FLOAT, onclick: () => undock(c) })
          : dockable(c) ? h('button', { class: 'btn icon ghost', title: 'Keep in the sidebar', 'aria-label': 'Keep in the sidebar', 'data-fs': 'thread-dock', html: TO_SIDE, onclick: () => { setSide(true); dock(c); typeIn(side.el); } }) : null,
        docked ? null : h('button', { class: 'btn icon ghost', title: 'Close (Esc)', 'aria-label': 'Close', html: CLOSE, onclick: closePop })),
      docked ? h('button', { class: 'cm-goto', title: 'Show this spot on the design', 'data-fs': 'thread-goto', onclick: () => goTo(c) }, whereLine(c), h('span', null, 'Show')) : c.task ? null : whereLine(c),
      ['design', 'edits'].includes(c.context?.kind) ? editsBlock(c.context.edits || []) : null,
      h('div', { class: 'cm-msgs', role: 'log', 'aria-label': 'Conversation' }, ...all.flatMap((x, i) => [x === lastSaid ? did : null, msg(x, i)]), taskPictures(c, () => { const box = el.querySelector('.cm-msgs'); box.scrollTop = box.scrollHeight; if (!docked) placePop(); }), stand),
      name,
      h('div', { class: 'cm-compose' + (voice ? ' full' : '') }, reply, voice?.note || null, voice ? h('div', { class: 'ch-row' }, job0 ? h('span', { class: 'cm-with' }, h('i', { class: 'ch-logo', html: AGENT_LOGOS[job0.versions ? 'both' : job0.agent] || SPARK }), job0.versions ? 'Both' : ctx.chat.modelName(job0.agent)) : null, h('div', { class: 'grow' }), voice.wave, voice.button, send1) : send1));
    if (!docked && c.task) draggable(el);
    el.stopVoice = voice?.stop;
    /** New steps: only the end of the conversation is drawn again. */
    el.onJob = () => {
      if (!stand?.classList.contains('cm-job')) return;
      const box = el.querySelector('.cm-msgs'), down = box.scrollHeight - box.scrollTop - box.clientHeight < 40, wasOpen = stand.querySelector('details')?.open;
      const next = where(accept);
      if (!next) return;
      stand.replaceWith(next); stand = next;
      if (wasOpen) next.querySelector('details').open = true;
      if (down) box.scrollTop = box.scrollHeight;
      if (!docked) placePop();
    };
    return el;
  }
  const screenName = (c) => { const s = m().screens.find((x) => x.id === c.anchor?.screen); return s ? s.title || s.id : placeOf(c.anchor, m()); };
  /** Held by its header, a conversation can be moved off what it covers. */
  function draggable(el) {
    const bar = el.querySelector('.cm-pop-head');
    bar.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('button')) return;
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (n) => { if (pop?.el === el) { pop.at = [n.clientX - dx, n.clientY - dy]; placePop(); } };
      const end = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', end); bar.removeEventListener('pointercancel', end); };
      bar.setPointerCapture(e.pointerId); // the apps underneath would take the pointer otherwise
      bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
      e.preventDefault();
    });
  }
  /** A long thread opens at its newest reply. Drawn again while someone reads further up, it stays there. */
  function readingAt(was) {
    const old = was?.querySelector('.cm-msgs');
    const at = old && old.scrollHeight - old.scrollTop - old.clientHeight > 40 ? old.scrollTop : null;
    return (el) => { const msgs = el.querySelector('.cm-msgs'); msgs.scrollTop = at ?? msgs.scrollHeight; };
  }

  function showThread(c, pin) {
    if (side?.id === c.id) { side = null; paintPanel(); } // one place at a time
    const el = threadEl(c, false), scroll = readingAt(pop?.id === c.id ? pop.el : null), at = pop?.id === c.id ? pop.at : null;
    if (pop?.id !== c.id) el.classList.add('fresh');
    openPop('thread', el, isSignoff(c) ? { id: c.id, pin, at, signoff: c } : { id: c.id, pin, at, scope: scopeKey(c.anchor) });
    markOn();
    scroll(el);
  }

  // ---------- a thread in the sidebar ----------
  // It stays open there while the person uses the app, moves the Canvas or changes view.
  const dockable = (c) => !isSignoff(c) || !!c.task;
  /** Where threads open from now on (remembered). */
  function setSide(v) { ctx.prefs.threadSide = !!v; ctx.savePrefs?.(); }
  /** The caret at the end of a thread's reply box. */
  function typeIn(el) {
    const t = el?.querySelector('textarea.cm-text');
    if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); }
  }
  function dock(c) {
    closePop();
    if (side?.id !== c.id) side = { id: c.id, ch: c.task && !ctx.static ? 'agent' : 'people', el: null, key: '' };
    setOpen(true, side.ch, false); // the normal cursor: clicks use the app
    paintPanel(); paintAll();
  }
  function undock(c) {
    setSide(false);
    const at = anchorEl(c);
    if (at && inView(at)) { showThread(c, at); typeIn(pop?.el); return; }
    side = null;
    paintPanel(); paintAll();
    goTo(c);
  }
  /** Draws the thread in its panel. Left alone when nothing in it changed, so typing is never interrupted. */
  function paintSide(panel, c, head) {
    const job = ctx.static ? null : ctx.chat?.job(c.id), key = JSON.stringify([c, numberOf(c), author(), job?.status, job?.behind, job?.error]);
    if (side.key === key && side.el?.parentElement === panel) { panel.firstElementChild.replaceWith(head); return; }
    const typing = side.el ? fieldsOf(side.el) : [], scroll = readingAt(side.el);
    side.key = key;
    side.el?.stopVoice?.();
    side.el = threadEl(c, true);
    panel.replaceChildren(head, side.el);
    restoreFields(side.el, typing);
    scroll(side.el);
  }

  /** A task made from Design mode: the design changes it asks for. */
  function editsBlock(list) {
    const tok = (v) => { const t = /^\s*var\(\s*(--[\w-]+)/.exec(String(v || '')); return t ? '◆ ' + t[1].slice(2) : String(v ?? '').slice(0, 32); };
    return h('div', { class: 'cm-edits' }, ...list.map((e) => h('div', null,
      h('b', null, e.layer && e.layer !== e.element ? `${e.layer} · ${e.element}` : e.element), e.source?.file ? h('span', { class: 'muted' }, ' · ' + e.source.file.split('/').slice(-2).join('/')) : null,
      h('ul', null, ...(e.changes || []).map((x) => h('li', null, h('span', { class: 'muted' }, x.prop + ' '), tok(x.from), ' → ', h('b', null, tok(x.to))))))));
  }
  /** Under a thread's header: where it was left, and on what ("Prototype · Your order · on “place”"). */
  function whereLine(c) {
    const x = c.context && !['step', 'flow', 'edits', 'design', 'signoff'].includes(c.context.kind) ? c.context : null;
    const label = x && (x.target ? `“${x.target}”` : x.source?.components?.[0] ? `<${x.source.components[0]}>` : x.text ? `${x.tag} “${x.text.slice(0, 30)}”` : x.tag);
    return h('div', { class: 'cm-what muted', title: x ? [x.selector, x.source?.file].filter(Boolean).join('\n') : null },
      ...[placeOf(c.anchor, m()), label ? ' · on ' : null, label ? h('b', null, label) : null, x?.source?.file ? ' · ' + x.source.file.split('/').slice(-2).join('/') : null].filter(Boolean));
  }

  // ---------- going to a comment ----------
  const hashFor = (c) => hashOf(c.anchor);
  /** Inside the part of the window that shows the screens (the Canvas may have been moved away from it). */
  function inView(el) {
    const b = el?.getBoundingClientRect(), v = document.querySelector('#view')?.getBoundingClientRect();
    return !!(b && v && b.width && b.right > v.left && b.left < v.right && b.bottom > v.top && b.top < v.bottom);
  }
  function goTo(c) {
    closePop();
    // A tweak request with no pin: its thread opens beside its row in the Tweaks panel.
    if (c.context?.kind === 'tweak' && c.anchor?.x == null && ctx.revealTweak) {
      const at = ctx.revealTweak(c);
      if (at) { setTimeout(() => { const cur = store.comments.find((x) => x.id === c.id); if (cur) showThread(cur, ctx.tweaksPanel?.rowFor(cur) || at); }, 340); return; } // after the panel slides in
    }
    if (ctx.prefs.threadSide && dockable(c)) dock(c);
    if (!visible(c) && !(c.task && ctx.chat?.available())) filter = 'all';
    const hash = hashFor(c);
    const id = pendingFocus = c.id, until = Date.now() + 20000; // set first: with pins hidden, this one still shows
    if (location.hash !== hash) ctx.go(hash);
    else {
      paintAll();
      // Already at its address, but moved away from it: go there again.
      const pinned = !scopeKey(c.anchor) && !(isSignoff(c) && c.signoff.of === 'flow');
      if (pinned && !inView(anchorEl(c))) ctx.go(hash, true);
    }
    if (isSignoff(c) && c.signoff.of === 'flow') ctx.view?.reveal?.(c.anchor); // its pill is in the Flows panel
    paintPanel();
    // Open the thread once its pin is on stage: frames load, a flow replays its steps first.
    const look = () => {
      if (pendingFocus !== id) return;
      if (scopeKey(c.anchor)) ctx.view?.reveal?.(c.anchor); // open the Flows panel at that flow
      const pin = anchorEl(c);
      const b = pin && pin.getBoundingClientRect();
      if (b && b.width && b.right > 0 && b.left < innerWidth) {
        pendingFocus = null;
        if (pin.classList.contains('cm-pin')) pin.classList.add('pulse'); else pin.scrollIntoView({ block: 'nearest' });
        const cur = store.comments.find((x) => x.id === id);
        const docked = side?.id === id;
        if (cur && !docked) showThread(cur, pin);
        // Ready to carry on the thread, unless they started typing somewhere else meanwhile.
        if (cur && !document.activeElement?.matches('input, textarea, select, iframe, [contenteditable]')) typeIn(docked ? side.el : pop?.el);
        return;
      }
      if (Date.now() < until) setTimeout(look, 250); else pendingFocus = null;
    };
    setTimeout(look, 300);
  }

  // ---------- panel ----------
  const panel = h('div', { class: 'cm-panel' });
  const agentPanel = h('div', { class: 'cm-panel cm-agent-panel' });
  function paintPanel() { paintChannel(panel, 'people'); paintChannel(agentPanel, 'agent'); ctx.chat?.onTasks(); }
  function paintChannel(panel, ch) {
    const isAgent = ch === 'agent';
    const head = h('header', null, h('b', null, isAgent ? 'Agent' : 'Comments'), h('div', { class: 'grow' }),
      h('button', { class: 'btn icon ghost cm-eye' + (pinsHidden ? ' off' : ''), onclick: () => setHidden(!pinsHidden), html: pinsHidden ? EYE_OFF : EYE, title: pinsHidden ? 'Show pins on the screens (Shift+C)' : 'Hide pins on the screens (Shift+C)', 'aria-pressed': String(pinsHidden) }),
      h('button', { class: 'btn icon ghost', onclick: () => setOpen(false), html: '&times;', title: isAgent ? 'Close (A)' : 'Close (C)' }));
    if (side?.ch === ch) {
      const c = store.comments.find((x) => x.id === side.id);
      if (c) { if (c.task) head.querySelector('b').textContent = `Task #${numberOf(c)}`; return paintSide(panel, c, head); }
      side = null; // deleted
    }
    if (isAgent && ctx.chat?.available()) { panel.replaceChildren(); return; } // the chat shows the tasks (chat.js)
    const scrolled = panel.querySelector('.cm-list')?.scrollTop || 0;
    panel.innerHTML = '';
    // The thread written in last comes first.
    const list = store.comments.filter((c) => visible(c) && inChannel(c, ch)).reverse().sort((a, b) => lastActivity(b) - lastActivity(a));
    const nOpen = store.comments.filter((c) => !c.resolved && inChannel(c, ch)).length;
    const tasks = store.comments.filter((c) => c.task && !c.resolved);
    const nTodo = tasks.filter((c) => c.task.status === 'open' || c.task.status === 'working').length;
    const unsent = tasks.filter((c) => c.task.status === 'open' && !c.task.sent);
    const on = ctx.mp?.listening?.() || [];
    const seg = h('div', { class: 'seg full' }, ...[['open', `Open ${nOpen}`], ['resolved', 'Resolved'], ['all', 'All']].map(([k, l]) =>
      h('button', { class: filter === k ? 'on' : '', onclick: () => { filter = k; paintPanel(); paintAll(); } }, l)));
    const items = list.map((c) => (isAgent ? taskRow(c) : itemEl(c)));
    let foot;
    if (backend.kind === 'live') {
      foot = h('footer', { class: 'cm-foot' }, h('p', { class: 'muted' }, 'Comments here are shared with everyone who has this link, and reach the owner on their own.'));
    } else if (backend.kind === 'static') {
      const n = backend.ops().length;
      foot = h('footer', { class: 'cm-foot' },
        h('p', { class: 'muted' }, n ? `${n} change${n === 1 ? '' : 's'} of yours, saved in this browser only. Download them and send the file back.` : 'Your comments are saved in this browser. Download them to send them back.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn', disabled: !n, onclick: download }, 'Download my comments'),
          n ? h('button', { class: 'btn ghost', title: 'Forget the comments you made here', onclick: () => { store = backend.clear(); refresh(); } }, 'Clear') : null));
    } else {
      foot = h('footer', { class: 'cm-foot' }, h('p', { class: 'muted' }, 'Saved to comments.json next to flowstage.json.'));
    }
    panel.append(...[
      head,
      pinsHidden ? h('p', { class: 'cm-hidden-note' }, h('i', { html: EYE_OFF }), h('span', null, 'Comments are hidden on the screens. Pick one below to see it. '), h('a', { href: '#', onclick: (e) => { e.preventDefault(); setHidden(false); } }, 'Show')) : null,
      h('p', { class: 'cm-hint' }, isAgent ? 'Click anywhere on a screen and tell your agent what to change.' : `Click anywhere on a screen to leave a comment for people.${ctx.static ? '' : ' To have one changed, send it to your agent.'}`, author() ? h('span', { class: 'muted' }, ` Commenting as ${author()}. `, h('a', { href: '#', onclick: (e) => { e.preventDefault(); renameMe(); } }, 'Change')) : null),
      h('div', { class: 'cm-filter' }, seg),
      !ctx.static && isAgent ? h('div', { class: 'cm-agent-hint' + (on.length ? ' listening' : '') }, h('i', { html: SPARK }),
        on.length ? h('span', null, h('b', null, `${on[0]} is listening.`), ' “Send to agent” reaches it right away.')
          : h('span', null, 'No agent listening. To have “Send to agent” start it right away, tell your agent: ', h('b', null, '“listen for my comments”'), nTodo ? `. ${nTodo} task${nTodo === 1 ? '' : 's'} waiting.` : '.'),
        unsent.length ? h('button', { class: 'btn small cm-send', html: SPARK + `<span>Send ${unsent.length}</span>`, title: 'Tasks made before Send existed: send them now', onclick: () => sendToAgent(unsent) }) : null) : null,
      h('div', { class: 'cm-list' }, ...(items.length ? items : [h('p', { class: 'muted cm-empty' }, filter === 'open' ? (isAgent ? 'No open tasks for the agent.' : 'No open comments.') : 'Nothing here.')])),
      isAgent ? null : foot].filter(Boolean));
    panel.querySelector('.cm-list').scrollTop = scrolled;
  }
  /** A thread in a list: what was said, the newest reply, and where it is. */
  const itemEl = (c) => h('div', { class: 'cm-item' + (c.resolved ? ' resolved' : '') + (c.task ? ' st-' + (c.resolved ? 'accepted' : c.task.status) : '') + (isShown(c.id) ? ' on' : ''), 'data-id': c.id, role: 'button', tabindex: '0', onclick: () => goTo(c), onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); goTo(c); } } },
      h('div', { class: 'cm-item-head' }, h('span', { class: 'cm-num' }, String(numberOf(c))), h('b', null, c.author || 'Someone'), c.kind === 'agent' ? h('span', { class: 'chip info' }, 'agent') : null, h('span', { class: 'muted' }, ago(c.created)),
        h('div', { class: 'grow' }),
        c.resolved ? h('span', { class: 'chip ok' }, 'Resolved') : null),
      h('p', null, c.text),
      c.replies?.length ? lastReply(c.replies.at(-1)) : null,
      h('div', { class: 'cm-item-foot' }, h('span', { class: 'chip', title: 'Click to go there' }, placeOf(c.anchor, m())), c.replies?.length ? h('span', { class: 'muted' }, `${c.replies.length} ${c.replies.length === 1 ? 'reply' : 'replies'}`) : null));
  const CALLS = { choose: 'Pick one', question: 'Answer', done: 'Review', stuck: 'Stuck' };
  /** A task in a list: one line for what was asked, one for where it stands. */
  function taskRow(c) {
    const st = stateOf(c), job = ctx.static ? null : ctx.chat?.job(c.id), last = (c.replies || []).findLast((r) => r.kind === 'agent')?.text, place = placeOf(c.anchor, m());
    const line = st === 'accepted' ? 'Approved' : st === 'working' ? lastStep(job) || 'Working…' : st === 'waiting' ? `Waits for ${job.behind === 'busy' ? 'a free agent' : blockerName(job.behind)}` : st === 'stuck' ? job.error : st === 'stopped' ? 'Stopped' : st === 'open' ? (isSent(c) ? 'Sent' : 'Not sent yet') : last || place;
    const can = !ctx.static && sendable(c) && st === 'open';
    return h('div', { class: 'cm-item task-row st-' + st + (isShown(c.id) ? ' on' : ''), 'data-id': c.id, role: 'button', tabindex: '0', title: `Task #${numberOf(c)} · ${place}`, onclick: () => goTo(c),
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); goTo(c); } } },
      taskFace(c), h('div', { class: 'cm-who' }, h('b', null, c.text), h('small', { class: 'cm-line-now' }, line)),
      can ? h('button', { class: 'btn ghost cm-send small', title: 'Send this task to your agent now', onclick: (e) => { e.stopPropagation(); sendToAgent([c]); } }, 'Send') : CALLS[st] ? h('span', { class: 'cm-call' }, CALLS[st]) : null);
  }
  /** The newest reply, under a thread in the panel. */
  const lastReply = (r) => h('div', { class: 'cm-item-reply' }, h('div', null, h('b', null, r.author || 'Someone'), h('span', { class: 'muted' }, ` ${ago(r.created)}`)), h('p', null, r.text));

  function renameMe() {
    const el = h('input', { class: 'fs-input', value: author() });
    const hint = (open && channel === 'agent' ? agentPanel : panel).querySelector('.cm-hint');
    hint.replaceChildren(el, h('button', { class: 'btn', onclick: () => { setAuthor(el.value); paintPanel(); ctx.mp?.rename(); } }, 'Save'));
    el.focus();
  }

  function download() {
    const ops = backend.ops();
    const file = opsFile(ops, { project: m().name || null, author: author() || null });
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' })), download: `${slug(m().name || 'flowstage')}-comments-${slug(author() || 'me')}.json` });
    document.body.append(a); a.click(); a.remove();
    ctx.toast('Downloaded. Send the file back; the owner merges it with flowstage comments import.');
  }

  /** Show or hide the pins on every screen (remembered). */
  function setHidden(v) {
    pinsHidden = !!v;
    ctx.prefs.hideComments = pinsHidden;
    ctx.savePrefs?.();
    paintAll(); paintPanel(); ctx.renderTopbar();
    ctx.toast(pinsHidden ? 'Comments hidden on the screens. Shift+C shows them.' : 'Comments shown.');
  }

  /** The cursor changed between the normal one and the one that picks a spot. */
  function onPlacing() {
    document.documentElement.classList.toggle('commenting', placing());
    document.documentElement.classList.toggle('pointing', placing() && forAgents());
    paintAll();
    ctx.chat?.onPinning();
    ctx.view?.onCommentMode?.(placing());
  }
  /** E: point at a part of a screen, click it, and write what should change there. */
  const aimHint = h('div', { id: 'aim-hint', role: 'status', hidden: true }, h('i', { html: AIM }), h('b', null, 'Click what you want to change'),
    h('span', null, h('kbd', null, '↑'), h('kbd', null, '↓'), 'larger or smaller'), h('span', null, 'Whole screen: click its name'), h('span', null, h('kbd', null, 'Esc'), 'stop'));
  document.body.append(aimHint);
  function setAiming(v) {
    v = !!v;
    if (v === aiming) return;
    if (v && asking) setAsking(false);
    if (v && open && pinning) { pinning = false; paintPanel(); }
    if (pop?.kind === 'compose') closePop();
    aiming = v;
    aimHint.hidden = !v;
    onPlacing();
    ctx.onAiming?.(v);
    // The part already under the pointer, without moving it.
    const el = v && lastAt && document.elementFromPoint(lastAt.clientX, lastAt.clientY)?.closest('.cm-layer.placing');
    if (el) el.dispatchEvent(new PointerEvent('pointermove', { ...lastAt, bubbles: true }));
  }
  let lastAt = null;
  window.addEventListener('pointermove', (e) => { lastAt = { clientX: e.clientX, clientY: e.clientY }; }, { passive: true });
  window.addEventListener('keydown', (e) => {
    const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!by || e.metaKey || e.ctrlKey || e.altKey || !placing() || !forAgents() || (e.target.closest?.('input, textarea, select, [contenteditable]') && e.target.value !== '')) return;
    if ([...layers].some((L) => L.hover && L.el.isConnected && L.resize(by))) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  /** The ask box (chat.js draws it): write, or click the part of a screen you mean. */
  function setAsking(v) {
    v = !!v;
    if (v === asking) return;
    setAiming(false);
    if (v && open) setOpen(false);
    asking = v;
    if (!v && pop?.kind === 'compose') closePop();
    onPlacing();
    ctx.onAsking?.(v);
  }

  function setOpen(v, ch = 'people', pin = true) {
    if (asking) setAsking(false);
    setAiming(false);
    v = !!v; pin = v && pin;
    if (open === v && (!v || channel === ch) && pinning === pin) return;
    open = v; pinning = pin;
    if (v) channel = ch;
    if (!open || (!pinning && pop && pop.kind === 'compose')) closePop();
    paintPanel();
    ctx.onCommentsOpen?.(open, channel);
    onPlacing();
  }

  // Escape closes the popover first, then leaves comment mode; clicks outside close the popover.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pop) { closePop(); return; }
    if (asking) return setAsking(false);
    if (aiming) return setAiming(false);
    if (pinning) setOpen(true, channel, false); // back to the normal cursor, panel stays
    else if (open) setOpen(false);
  });
  window.addEventListener('pointerdown', (e) => {
    if (!pop || pop.el.contains(e.target) || e.target.closest?.('.cm-pin') || e.target.closest?.('.cm-layer.placing') || e.target.closest?.('.cm-item')) return;
    closePop();
  }, true);
  window.addEventListener('resize', placePop);
  // What the pointer is over in this document (an app's frame shows up as its IFRAME element).
  let pointerOver = null;
  document.addEventListener('pointerover', (e) => { pointerOver = e.target; }, true);
  document.addEventListener('pointerleave', () => { pointerOver = null; });
  // On a published link, other people's comments come in every 30 s while the tab is open (no live events there).
  if (ctx.liveComments) {
    const poll = async () => {
      if (document.hidden || backend.kind !== 'live' || (pop && pop.kind === 'compose')) return;
      const n = ++asked;
      try { const r = await backend.load(); if (!isOld(n) && JSON.stringify(r.store.comments) !== JSON.stringify(store.comments)) { store = r.store; refresh(); } } catch {}
    };
    setInterval(poll, 30000);
    document.addEventListener('visibilitychange', poll);
  }

  paintPanel();

  return {
    load, layer, paint: paintAll, rescale, panel, agentPanel, goTo, closePop, note,
    composeForAgent(text, anchor) {
      if (!ctx.static && open && channel === 'agent') compose(null, anchor, null, { at: agentPanel.closest('#agent'), prefill: text });
    },
    /** For Design mode: a comment by id, whether comments have loaded, send ops, and say where a task went. */
    find: (id) => store.comments.find((c) => c.id === id) || null,
    /** Every comment (the Tweaks panel reads its pending requests from here). */
    all: () => store.comments,
    /** Open a comment's thread beside an element that is not a pin (a row in the Tweaks panel). */
    openThread(id, at) { const c = store.comments.find((x) => x.id === id); if (c && at) showThread(c, at); },
    loaded: () => loadedOnce,
    /** Ops from elsewhere (Components, Tokens, Figma…). A task among them gets its agent here, unless the caller says so itself with sentToast. */
    async apply(ops) {
      const sent = ops.filter((o) => o.op === 'send').length, on = listeners();
      told = false;
      const ok = await send(ops);
      if (ok && sent) setTimeout(() => { if (!told) sentToast(sent, sent === 1 ? 'Task sent' : `${sent} tasks sent`, on); }, 60);
      return ok;
    },
    stateOf,
    sentToast,
    /** Comments on a flow step or a whole flow that are not pins (for the Flows panel's buttons). */
    countScope: (key) => store.comments.filter((c) => isNote(c) && !c.resolved && scopeKey(c.anchor) === key).length,
    tasksWhere: (fn) => store.comments.filter((c) => isNote(c) && c.task && !c.resolved && fn(c.anchor || {})).length,
    author,
    /** Where a named element of a screen or app is now, for an agent's cursor: { el, x, y } in the layer's px, or null. */
    pointOn(name, a) { const L = findLayer(name); if (!L) return null; const pt = pointIn(L, a); return pt ? { el: L.el, ...pt } : null; },
    setAuthor(v) { setAuthor(v); paintPanel(); ctx.mp?.rename(); },
    reload: load,
    isOpen: (ch) => open && (!ch || channel === ch),
    /** The comment cursor is on: clicking a screen drops a pin. */
    /** A thread is kept in this panel. */
    hasThread: (ch) => side?.ch === ch,
    /** Out of the thread in the Agent panel, back to the chat. */
    leaveThread() { if (side?.ch === 'agent') { side = null; paintPanel(); paintAll(); } },
    /** A task as a card in the chat; clicking it goes to its spot and opens the thread. */
    taskCard: taskRow,
    tasks: () => store.comments.filter((c) => c.task),
    isPinning: (ch) => placing() && (!ch || (asking || aiming ? 'agent' : channel) === ch),
    aimIcon: AIM,
    isAsking: () => asking,
    isAiming: () => aiming,
    setAiming,
    askScreen, taskFace,
    /** What agents are doing changed: pins, rings, rows and open threads say so. */
    onJobs() { if (loadedOnce) refresh(); },
    /** One agent did another step. */
    onJob(job) {
      for (const el of [pop?.id === job.id ? pop.el : null, side?.id === job.id ? side.el : null]) el?.onJob?.();
      const row = document.querySelector(`.ch-team .task-row[data-id="${CSS.escape(job.id)}"] .cm-line-now`);
      if (row && job.status === 'running') row.textContent = lastStep(job) || 'Working…';
    },
    setAsking,
    setPinning(v) { if (asking && !v) setAsking(false); else if (aiming && !v) setAiming(false); else if (open) setOpen(true, channel, !!v); },
    hidden: () => pinsHidden,
    setHidden,
    toggleHidden: () => setHidden(!pinsHidden),
    eyeOff: EYE_OFF, eye: EYE,
    setOpen,
    // Closed: open with the comment cursor. Open with the normal cursor: switch to the comment cursor. Open with the comment cursor: close.
    // pin = false (the Agent chat): opened before an agent was chosen: just open and close. A thread kept there comes back with the normal cursor first.
    toggle: (ch = 'people', pin = true) => { if (open && channel === ch && (pinning || !pin)) setOpen(false); else setOpen(true, ch, pin && !(!open && side?.ch === ch)); },
    count: (ch) => store.comments.filter((c) => !c.resolved && (ch ? inChannel(c, ch) : isNote(c) || c.task)).length,
    /** Open comments whose anchor passes a test (for the States and Flows lists). */
    countWhere: (fn) => store.comments.filter((c) => isNote(c) && !c.resolved && fn(c.anchor || {})).length,
    /** "Send to agent" on a comment by id (a "changes requested" note from the sign-off menu). */
    sendToAgent: (id) => { const c = store.comments.find((x) => x.id === id); if (c) sendToAgent([c]); },
    badge(n) { return n ? h('span', { class: 'cm-badge', title: `${n} open comment${n === 1 ? '' : 's'}`, html: BUBBLE + `<b>${n}</b>` }) : null; },
    icon: BUBBLE, agentIcon: SPARK,
    busy,
    /** Run fn once the person has finished with the popover (now, if none is open). */
    afterPop(fn) { if (busy()) afterPop = fn; else fn(); },
    /** A new view is mounting: its old layers go. */
    reset() { closePop(); layers.clear(); },
    /** Someone arrived, left, or started or stopped listening: the panel says who's listening. */
    onPeople: () => paintPanel(),
  };
}

/** Enter sends, Shift+Enter is a new line (and Enter while an IME is composing a character is the IME's). */
const sendKey = (e) => e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
