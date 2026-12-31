// Comments in the host: pins on screens (Canvas, Prototype, Flow), threads, and the Comments panel.
// Storage: the dev server writes comments.json next to flowstage.json; a shared (exported) copy shows the
// comments it was exported with and keeps the viewer's own in the browser, to download and send back.
import { h } from './util.js';
import { applyOps, emptyStore, hashOf, isSent, mentionOf, newId, opsFile, placeOf, readStore, scopeKey, TASK_LABEL } from './comments-core.js';
import { isSignoff } from './signoff-core.js';

const SPARK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5l1.5 4.1 4.1 1.5-4.1 1.5L8 12.7 6.5 8.6 2.4 7.1l4.1-1.5zM12.8 10.6l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>';
const EYE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const EYE_OFF = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 3.7A6.4 6.4 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.7 2.2M4.2 4.9A11.3 11.3 0 0 0 1.5 8S3.9 12.5 8 12.5a6.5 6.5 0 0 0 3.2-.8M6.6 6.6a2 2 0 0 0 2.8 2.8M2 2l12 12"/></svg>';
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
  let channel = 'people'; // which panel: 'people' = comments for people, 'agent' = tasks for the agent
  let filter = 'open';  // open | resolved | all
  let pendingFocus = null; // a comment to open once its pin is on screen
  let pop = null;       // the floating composer / thread
  let pinsHidden = !!ctx.prefs.hideComments; // Shift+C: no pins on the screens (the panel still lists everything)
  const layers = new Set();

  const author = () => localStorage.getItem('flowstage:author') || me || '';
  const setAuthor = (v) => { v = String(v || '').trim(); if (v) localStorage.setItem('flowstage:author', v); };
  const numberOf = (c) => store.comments.indexOf(c) + 1;
  const visible = (c) => filter === 'all' || (filter === 'resolved' ? c.resolved : !c.resolved);
  // Sign-off records are comments too (signoff-core.js): never pins or people's comments; a "changes requested" sent to the agent is a task.
  const inChannel = (c, ch) => (ch === 'agent' ? !!c.task : !c.task && !isSignoff(c));
  const isNote = (c) => !isSignoff(c); // the comments that belong on screens, rows and badges

  let loadedOnce = false;
  async function load() {
    try { const r = await backend.load(); store = r.store; me = r.me; loadedOnce = true; }
    catch (e) { ctx.toast(e.message, 'error'); }
    refresh();
  }

  async function send(ops) {
    try { store = await backend.send(ops); refresh(); return true; }
    catch (e) { ctx.toast(e.message, 'error', 5000); return false; }
  }

  function refresh() {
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

  // ---------- pin layers: one per screen on stage, sized in device px ----------
  /**
   * opts: { w, h, anchor: () => anchor|null (where a new pin would go), match: (comment) => bool, where?: 'why not here' }
   * Returns the layer element; the view puts it over the screen.
   */
  function layer(opts) {
    const el = h('div', { class: 'cm-layer', style: `width:${opts.w}px;height:${opts.h}px`, 'data-mp-key': opts.key || null });
    const L = { el, opts, cache: new Map() };
    el.addEventListener('click', (e) => {
      if (!open || !pinning || e.target.closest('.cm-pin')) return;
      e.stopPropagation(); e.preventDefault();
      const a = opts.anchor();
      if (!a) return ctx.toast(opts.where || 'Pause first to comment on this step.');
      const b = el.getBoundingClientRect();
      const x = Math.round(((e.clientX - b.left) / b.width) * opts.w), y = Math.round(((e.clientY - b.top) / b.height) * opts.h);
      // Ask the app what is under the pin, so "make this orange" says what "this" is.
      const look = opts.inspect ? Promise.resolve(opts.inspect(x, y)).catch(() => null) : Promise.resolve(null);
      compose(L, { ...a, x, y }, look);
    });
    el.addEventListener('dblclick', (e) => { if (open && pinning) e.stopPropagation(); });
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

  function paintLayer(L) {
    const { el, opts } = L;
    el.classList.toggle('placing', open && pinning);
    el.classList.toggle('placing-agent', open && pinning && channel === 'agent'); // its own cursor: a spark, not the comment bubble
    if (!el.firstElementChild && !store.comments.some((c) => isNote(c) && opts.match(c))) return; // most screens on a big board
    el.style.setProperty('--pin-k', scaleOf(L));
    el.querySelectorAll('.cm-pin:not(.draft)').forEach((p) => p.remove());
    for (const c of store.comments) {
      if (!visible(c) || !isNote(c) || !opts.match(c)) continue;
      // Hidden pins: only the one whose thread is open (or being gone to) shows.
      if (pinsHidden && !(pop && pop.id === c.id) && pendingFocus !== c.id) continue;
      const pt = pointIn(L, c.anchor);
      if (!pt) continue;
      const k = scaleOf(L), flip = (pt.y < 30 * k ? ' below' : '') + (pt.x > opts.w - 30 * k ? ' left' : '');
      const pin = h('button', { class: 'cm-pin' + flip + (pt.loose ? ' loose' : '') + (c.kind === 'agent' ? ' agent' : '') + (c.task ? ' task st-' + c.task.status : '') + (c.resolved ? ' resolved' : '') + (pop && pop.id === c.id ? ' on' : ''), style: `left:${pt.x}px;top:${pt.y}px`, 'data-id': c.id, title: `${c.author || 'Someone'}: ${c.text.slice(0, 80)}${pt.loose ? ` (“${c.anchor.target}” is not on this screen now)` : ''}` },
        c.task && !c.resolved ? h('i', { html: SPARK }) : null, h('span', null, String(numberOf(c))));
      pin.addEventListener('click', (e) => { e.stopPropagation(); showThread(c, pin); });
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
    pop.el.remove();
    pop.draft?.remove();
    pop.mark?.remove();
    document.querySelectorAll('.cm-pin.on').forEach((p) => p.classList.remove('on'));
    const hadThread = pop.kind === 'thread';
    pop = null;
    if (pinsHidden && hadThread && swap !== true) paintAll(); // its pin goes away with it
    if (afterPop && swap !== true) { const f = afterPop; afterPop = null; setTimeout(f, 0); }
  }

  function placePop() {
    if (!pop) return;
    let target = pop.draft || pop.pin;
    // Rows in the Flows panel are drawn again when anything changes: find the new one.
    if (target && !target.isConnected && pop.signoff) target = pop.pin = signoffEl(pop.signoff);
    if (target && !target.isConnected && pop.scope) target = pop.pin = scopeEl(pop.scope);
    if (target && !target.isConnected && pop.id) target = pop.pin = document.querySelector(`[data-cm-thread="${CSS.escape(pop.id)}"]`) || target;
    if (!target || !target.isConnected) return closePop();
    const r = target.getBoundingClientRect();
    const W = pop.el.offsetWidth || 300, H = pop.el.offsetHeight || 160;
    let x = r.right + 10, y = r.top - 6;
    if (x + W > innerWidth - 12) x = r.left - W - 10;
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

  const nameField = () => {
    if (author()) return null;
    const el = h('input', { class: 'fs-input cm-name', placeholder: 'Your name', value: '' });
    el.addEventListener('keydown', (e) => { if (sendKey(e)) { e.preventDefault(); el.parentElement?.querySelector('textarea')?.focus(); } });
    return el;
  };

  /** An outline around the element a pin sits on (layer px), so the person sees what "this" is. */
  function markEl(L, info) {
    const r = info && info.rect;
    if (!r || !r.w || !r.h) return null;
    const el = h('div', { class: 'cm-mark', style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;--pin-k:${scaleOf(L)}` },
      h('span', null, info.target || info.source?.components?.[0] || info.tag));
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
  function sentToast(n, label, on = listeners()) {
    const here = ctx.static ? [] : ctx.mp?.agents?.() || [];
    const what = label || (n === 1 ? 'Sent' : `${n} sent`);
    if (on.length) ctx.toast(`${what} to ${on[0]}. It's on its way.`);
    else if (here.length) ctx.toast(`${what}. ${here[0]} picks it up when it's free.`, 'info', 5000);
    else ctx.toast(`${what}. No agent is listening: tell yours “listen for my comments” (or “go through my comments”).`, 'info', 7000);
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
    const forAgent = open && channel === 'agent'; // the Agent panel makes tasks, the Comments panel never does
    let info = null;
    const name = nameField();
    const text = h('textarea', { class: 'cm-text', rows: 3 });
    if (opts.prefill) text.value = opts.prefill;
    const post = h('button', { class: 'btn primary', disabled: true });
    const what = h('div', { class: 'cm-what muted' });
    const title = h('b', { class: 'cm-title' });
    const paint = () => {
      const men = forAgent ? mentionOf(text.value, agentNames()) : null;
      const on = forAgent;
      const who = men && men.to !== 'agent' ? agentNames().find((n) => n.toLowerCase() === men.to) || men.to : null;
      title.innerHTML = on ? SPARK + `<span>Task for ${who ? who.replace(/[&<>"]/g, '') : 'your agent'}</span>` : `<span>${opts.title || 'New comment'}</span>`;
      el.classList.toggle('for-agent', on);
      text.placeholder = on ? 'Tell the agent what to change: "make this orange", "make this button larger"…' : 'Add a comment for people';
      post.textContent = on ? SEND_LABEL : 'Comment';
      post.disabled = !text.value.trim() || (men && !men.text.trim());
    };
    look.then((x) => {
      if (!pop || pop.el !== el) return;
      info = x;
      if (info && L) {
        pop.mark = markEl(L, info);
        const label = info.target ? `“${info.target}”` : info.source?.components?.[0] ? `<${info.source.components[0]}>` : info.text ? `${info.tag} “${info.text.slice(0, 30)}${info.text.length > 30 ? '…' : ''}”` : info.tag;
        what.replaceChildren(...['On ', h('b', null, label), info.source?.file ? h('span', null, ' · ' + info.source.file.split('/').slice(-2).join('/')) : null].filter(Boolean));
        placePop();
      }
    });
    const submit = async () => {
      let t = text.value.trim();
      if (!t) return;
      if (name) { if (!name.value.trim()) return name.focus(); setAuthor(name.value); }
      const men = forAgent ? mentionOf(t, agentNames()) : null;
      if (men) t = men.text.trim();
      if (!t) return;
      post.disabled = true;
      const d = ctx.device();
      const c = { id: newId('c'), anchor: info?.target ? { ...anchor, target: info.target } : anchor, text: t, author: author() || 'Someone', created: new Date().toISOString(), theme: ctx.prefs.theme, device: L?.opts.device || d.id };
      if (info || opts.context) c.context = info || opts.context;
      if (ctx.prefs.tweaks && Object.keys(ctx.prefs.tweaks).length) c.tweaks = { ...ctx.prefs.tweaks };
      if (men || forAgent) c.task = { to: men ? men.to : 'agent', status: 'open' };
      closePop();
      const on = listeners();
      const ok = await send(c.task ? [{ op: 'add', comment: c }, sendOp(c, c.task.to)] : [{ op: 'add', comment: c }]);
      if (ok && c.task) sentToast(1, `Task #${store.comments.findIndex((x) => x.id === c.id) + 1} sent`, on);
    };
    text.addEventListener('input', paint);
    text.addEventListener('keydown', (e) => { if (sendKey(e)) { e.preventDefault(); submit(); } if (e.key === 'Escape') { e.stopPropagation(); closePop(); } });
    post.addEventListener('click', submit);
    const el = h('div', { class: 'cm-pop' + (L ? '' : ' scoped') },
      h('div', { class: 'cm-pop-head' }, title, h('span', { class: 'muted' }, placeOf(anchor, m())),
        L ? null : h('div', { class: 'grow' }), L ? null : h('button', { class: 'btn icon ghost', title: 'Close (Esc)', html: '&times;', onclick: closePop })),
      opts.above || null, what, name, text,
      h('div', { class: 'cm-pop-foot' }, h('div', { class: 'grow' }),
        h('button', { class: 'btn ghost', onclick: closePop }, 'Cancel'), post));
    paint();
    openPop('compose', el, { draft, pin: opts.at || null, scope: scopeKey(anchor) });
    (opts.prefill ? text : name || text).focus();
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

  function showThread(c, pin) {
    const reply = h('textarea', { class: 'cm-text', rows: 2, placeholder: c.task?.status === 'question' ? 'Answer the agent' : c.task?.status === 'done' ? 'Not quite? Say what to change; it goes back to the agent' : 'Reply' });
    const name = nameField();
    const send1 = h('button', { class: 'btn primary', disabled: true }, 'Reply');
    const submit = async () => {
      const t = reply.value.trim();
      if (!t) return;
      if (name) { if (!name.value.trim()) return name.focus(); setAuthor(name.value); }
      send1.disabled = true;
      const ops = [{ op: 'reply', parent: c.id, reply: { id: newId('r'), text: t, author: author() || 'Someone', created: new Date().toISOString() } }];
      // Answering the agent's question, or saying "not quite": the task goes back on its list.
      if (c.task && c.resolved) ops.push({ op: 'resolve', id: c.id, resolved: false, by: author() || null, at: new Date().toISOString() });
      const back = c.task && c.task.status !== 'open' && c.task.status !== 'working';
      if (back) ops.push(sendOp(c)); // an answer, or "not quite": straight back to the agent
      // Empty the box first: the thread is drawn again with the reply in it, keeping only what is still being typed.
      reply.value = '';
      const on = listeners();
      if (!(await send(ops))) {
        const box = pop && pop.id === c.id ? pop.el.querySelector('textarea.cm-text') : null;
        if (box && !box.value) { box.value = t; box.dispatchEvent(new Event('input')); box.focus(); }
      } else if (back) sentToast(1, 'Sent back', on);
    };
    reply.addEventListener('input', () => (send1.disabled = !reply.value.trim()));
    reply.addEventListener('keydown', (e) => { if (sendKey(e)) { e.preventDefault(); submit(); } if (e.key === 'Escape') { e.stopPropagation(); closePop(); } });
    send1.addEventListener('click', submit);
    const variation = c.context?.kind === 'variations';
    const msg = (x, parent) => h('div', { class: 'cm-msg' },
      h('div', { class: 'cm-msg-head' }, h('b', null, x.author || 'Someone'), x.kind === 'agent' ? h('span', { class: 'chip info' }, 'agent') : null, h('span', { class: 'muted' }, ago(x.created)),
        h('div', { class: 'grow' }),
        backend.mine(x.id, x.author) && (parent || !variation) ? h('button', { class: 'btn icon ghost cm-del', title: parent ? 'Delete reply' : 'Delete comment', html: '&#x2715;',
          onclick: () => { closePop(); send([parent ? { op: 'delete', id: x.id, parent: c.id, by: x.author } : { op: 'delete', id: c.id, by: x.author }]); } }) : null),
      h('p', null, x.text));
    const now = () => new Date().toISOString();
    const accept = c.task && c.task.status === 'done' && !c.resolved;
    const el = h('div', { class: 'cm-pop thread' + (c.resolved ? ' is-resolved' : '') + (c.task ? ' for-agent' : '') },
      h('div', { class: 'cm-pop-head' },
        h('span', { class: 'cm-num' }, String(numberOf(c))),
        c.task ? taskChip(c) : null,
        h('div', { class: 'grow' }),
        sendable(c) && !accept && !(c.task && c.task.status === 'question') ? h('button', { class: 'btn ghost cm-send', title: c.task ? 'Send this task to your agent now' : 'Make this a task and send it to your agent now', html: SPARK + '<span>Send to agent</span>', onclick: () => sendToAgent([c]) }) : null,
        accept || (variation && !c.resolved) ? null : h('button', { class: 'btn ghost cm-resolve' + (c.resolved ? ' on' : ''), title: c.resolved ? 'Reopen' : c.task ? 'Close this task without the agent' : 'Resolve',
          onclick: () => send([{ op: 'resolve', id: c.id, resolved: !c.resolved, by: author() || null, at: now() }, ...(c.task && c.resolved ? [{ op: 'task', id: c.id, status: 'open', by: author() || null, at: now() }] : [])]) }, c.resolved ? 'Reopen' : '✓ Resolve'),
        h('button', { class: 'btn icon ghost', title: 'Close (Esc)', html: '&times;', onclick: closePop })),
      whereLine(c),
      ['design', 'edits'].includes(c.context?.kind) ? editsBlock(c.context.edits || []) : null,
      h('div', { class: 'cm-msgs' }, msg(c, null), ...(c.replies || []).map((r) => msg(r, c))),
      accept ? h('div', { class: 'cm-review' }, h('span', null, ['design', 'edits'].includes(c.context?.kind) ? 'The agent says it’s coded. The preview is off: this is your code now.' : 'The agent says it’s done.'), h('div', { class: 'grow' }),
        h('button', { class: 'btn primary', onclick: () => send([{ op: 'resolve', id: c.id, resolved: true, by: author() || null, at: now() }]) }, '✓ Looks good')) : null,
      name, reply,
      h('div', { class: 'cm-pop-foot' }, h('div', { class: 'grow' }), send1));
    document.querySelectorAll('.cm-pin.on').forEach((p) => p.classList.remove('on'));
    pin?.classList.add('on');
    openPop('thread', el, isSignoff(c) ? { id: c.id, pin, signoff: c } : { id: c.id, pin, scope: scopeKey(c.anchor) });
  }

  /** A task made from Design mode: the design changes it asks for. */
  function editsBlock(list) {
    const tok = (v) => { const t = /^\s*var\(\s*(--[\w-]+)/.exec(String(v || '')); return t ? '◆ ' + t[1].slice(2) : String(v ?? '').slice(0, 32); };
    return h('div', { class: 'cm-edits' }, ...list.map((e) => h('div', null,
      h('b', null, e.layer && e.layer !== e.element ? `${e.layer} · ${e.element}` : e.element), e.source?.file ? h('span', { class: 'muted' }, ' · ' + e.source.file.split('/').slice(-2).join('/')) : null,
      h('ul', null, ...(e.changes || []).map((x) => h('li', null, h('span', { class: 'muted' }, x.prop + ' '), tok(x.from), ' → ', h('b', null, tok(x.to))))))));
  }
  function taskChip(c) {
    const st = c.resolved ? 'accepted' : isSent(c) ? 'sent' : c.task.status;
    const label = c.resolved ? 'Accepted' : st === 'sent' ? 'Sent' : TASK_LABEL[st] || st;
    return h('span', { class: 'chip task-chip st-' + st, title: st === 'sent' ? `Sent ${ago(c.task.sent)}, waiting for the agent to pick it up` : null, html: SPARK + `<span>${label}</span>` });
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
  function goTo(c) {
    closePop();
    // A tweak request with no pin: its thread opens beside its row in the Tweaks panel.
    if (c.context?.kind === 'tweak' && c.anchor?.x == null && ctx.revealTweak) {
      const at = ctx.revealTweak(c);
      if (at) { setTimeout(() => { const cur = store.comments.find((x) => x.id === c.id); if (cur) showThread(cur, ctx.tweaksPanel?.rowFor(cur) || at); }, 340); return; } // after the panel slides in
    }
    if (!visible(c)) filter = 'all';
    const hash = hashFor(c);
    if (location.hash === hash) paintAll(); else ctx.go(hash);
    if (isSignoff(c) && c.signoff.of === 'flow') ctx.view?.reveal?.(c.anchor); // its pill is in the Flows panel
    paintPanel();
    // Open the thread once its pin is on stage: frames load, a flow replays its steps first.
    const id = pendingFocus = c.id, until = Date.now() + 20000;
    const look = () => {
      if (pendingFocus !== id) return;
      if (scopeKey(c.anchor)) ctx.view?.reveal?.(c.anchor); // open the Flows panel at that flow
      const pin = anchorEl(c);
      const b = pin && pin.getBoundingClientRect();
      if (b && b.width && b.right > 0 && b.left < innerWidth) {
        pendingFocus = null;
        if (pin.classList.contains('cm-pin')) pin.classList.add('pulse'); else pin.scrollIntoView({ block: 'nearest' });
        const cur = store.comments.find((x) => x.id === id);
        if (cur) showThread(cur, pin);
        return;
      }
      if (Date.now() < until) setTimeout(look, 250); else pendingFocus = null;
    };
    setTimeout(look, 300);
  }

  // ---------- panel ----------
  const panel = h('div', { class: 'cm-panel' });
  const agentPanel = h('div', { class: 'cm-panel cm-agent-panel' });
  function paintPanel() { paintChannel(panel, 'people'); paintChannel(agentPanel, 'agent'); }
  function paintChannel(panel, ch) {
    const isAgent = ch === 'agent';
    panel.innerHTML = '';
    const list = store.comments.filter((c) => visible(c) && inChannel(c, ch)).slice().reverse();
    const nOpen = store.comments.filter((c) => !c.resolved && inChannel(c, ch)).length;
    const tasks = store.comments.filter((c) => c.task && !c.resolved);
    const nTodo = tasks.filter((c) => c.task.status === 'open' || c.task.status === 'working').length;
    const unsent = tasks.filter((c) => c.task.status === 'open' && !c.task.sent);
    const on = ctx.mp?.listening?.() || [];
    const seg = h('div', { class: 'seg full' }, ...[['open', `Open ${nOpen}`], ['resolved', 'Resolved'], ['all', 'All']].map(([k, l]) =>
      h('button', { class: filter === k ? 'on' : '', onclick: () => { filter = k; paintPanel(); paintAll(); } }, l)));
    const items = list.map((c) => h('div', { class: 'cm-item' + (c.resolved ? ' resolved' : '') + (pop && pop.id === c.id ? ' on' : ''), role: 'button', tabindex: '0', onclick: () => goTo(c), onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); goTo(c); } } },
      h('div', { class: 'cm-item-head' }, h('span', { class: 'cm-num' }, String(numberOf(c))), h('b', null, c.author || 'Someone'), c.kind === 'agent' ? h('span', { class: 'chip info' }, 'agent') : null, h('span', { class: 'muted' }, ago(c.created)),
        h('div', { class: 'grow' }),
        c.task ? taskChip(c) : c.resolved ? h('span', { class: 'chip ok' }, 'Resolved') : null),
      h('p', null, c.text),
      h('div', { class: 'cm-item-foot' }, h('span', { class: 'chip' }, placeOf(c.anchor, m())), c.replies?.length ? h('span', { class: 'muted' }, `${c.replies.length} ${c.replies.length === 1 ? 'reply' : 'replies'}`) : null,
        h('div', { class: 'grow' }),
        !ctx.static && isAgent && sendable(c) && c.task?.status !== 'question' && !(c.task?.status === 'done') ? h('button', { class: 'btn ghost cm-send small', title: c.task ? 'Send this task to your agent now' : 'Make this a task and send it to your agent now', html: SPARK + '<span>Send</span>', onclick: (e) => { e.stopPropagation(); sendToAgent([c]); } }) : null)));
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
      h('header', null, h('b', null, isAgent ? 'Agent' : 'Comments'), h('div', { class: 'grow' }),
        h('button', { class: 'btn icon ghost cm-eye' + (pinsHidden ? ' off' : ''), onclick: () => setHidden(!pinsHidden), html: pinsHidden ? EYE_OFF : EYE, title: pinsHidden ? 'Show pins on the screens (Shift+C)' : 'Hide pins on the screens (Shift+C)', 'aria-pressed': String(pinsHidden) }),
        h('button', { class: 'btn icon ghost', onclick: () => setOpen(false), html: '&times;', title: isAgent ? 'Close (A)' : 'Close (C)' })),
      pinsHidden ? h('p', { class: 'cm-hidden-note' }, h('i', { html: EYE_OFF }), h('span', null, 'Comments are hidden on the screens. Pick one below to see it. '), h('a', { href: '#', onclick: (e) => { e.preventDefault(); setHidden(false); } }, 'Show')) : null,
      h('p', { class: 'cm-hint' }, isAgent ? 'Click anywhere on a screen and tell your agent what to change.' : 'Click anywhere on a screen to leave a comment for people.', author() ? h('span', { class: 'muted' }, ` Commenting as ${author()}. `, h('a', { href: '#', onclick: (e) => { e.preventDefault(); renameMe(); } }, 'Change')) : null),
      h('div', { class: 'cm-filter' }, seg),
      !ctx.static && isAgent ? h('div', { class: 'cm-agent-hint' + (on.length ? ' listening' : '') }, h('i', { html: SPARK }),
        on.length ? h('span', null, h('b', null, `${on[0]} is listening.`), ' “Send to agent” reaches it right away.')
          : h('span', null, 'No agent listening. To have “Send to agent” start it right away, tell your agent: ', h('b', null, '“listen for my comments”'), nTodo ? `. ${nTodo} task${nTodo === 1 ? '' : 's'} waiting.` : '.'),
        unsent.length ? h('button', { class: 'btn small cm-send', html: SPARK + `<span>Send ${unsent.length}</span>`, title: 'Tasks made before Send existed: send them now', onclick: () => sendToAgent(unsent) }) : null) : null,
      h('div', { class: 'cm-list' }, ...(items.length ? items : [h('p', { class: 'muted cm-empty' }, filter === 'open' ? (isAgent ? 'No open tasks for the agent.' : 'No open comments.') : 'Nothing here.')])),
      isAgent ? null : foot].filter(Boolean));
  }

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

  function setOpen(v, ch = 'people', pin = true) {
    v = !!v; pin = v && pin;
    if (open === v && (!v || channel === ch) && pinning === pin) return;
    open = v; pinning = pin;
    if (v) channel = ch;
    if (!open || (!pinning && pop && pop.kind === 'compose')) closePop();
    document.documentElement.classList.toggle('commenting', pinning);
    paintPanel();
    paintAll();
    ctx.onCommentsOpen?.(open, channel);
    ctx.view?.onCommentMode?.(pinning);
  }

  // Escape closes the popover first, then leaves comment mode; clicks outside close the popover.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pop) { closePop(); return; }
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
      try { const r = await backend.load(); if (JSON.stringify(r.store.comments) !== JSON.stringify(store.comments)) { store = r.store; refresh(); } } catch {}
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
    apply: send,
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
    isPinning: (ch) => open && pinning && (!ch || channel === ch),
    setPinning(v) { if (open) setOpen(true, channel, !!v); },
    hidden: () => pinsHidden,
    setHidden,
    toggleHidden: () => setHidden(!pinsHidden),
    eyeOff: EYE_OFF, eye: EYE,
    setOpen,
    // Closed: open with the comment cursor. Open with the normal cursor: switch to the comment cursor. Open with the comment cursor: close.
    toggle: (ch = 'people') => { if (open && channel === ch && pinning) setOpen(false); else setOpen(true, ch, true); },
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

function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
