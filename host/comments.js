// Comments in the host: pins on screens (Canvas, Prototype, Flow), threads, and the Comments panel.
// Storage: the dev server writes comments.json next to flowstage.json; a shared (exported) copy shows the
// comments it was exported with and keeps the viewer's own in the browser, to download and send back.
import { h } from './util.js';
import { applyOps, emptyStore, hashOf, mentionOf, newId, opsFile, placeOf, readStore, scopeKey, TASK_LABEL } from './comments-core.js';

const SPARK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5l1.5 4.1 4.1 1.5-4.1 1.5L8 12.7 6.5 8.6 2.4 7.1l4.1-1.5zM12.8 10.6l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>';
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
  const m = () => ctx.manifest;
  const key = 'flowstage:comments:' + (ctx.manifest.name || 'project');
  const backend = ctx.static ? (ctx.liveComments ? liveStore(ctx, key) : staticStore(key)) : devStore(ctx);
  let store = emptyStore();
  let me = null;
  let open = false;     // the panel is open = comment mode (click a screen to drop a pin)
  let filter = 'open';  // open | resolved | all
  let pendingFocus = null; // a comment to open once its pin is on screen
  let pop = null;       // the floating composer / thread
  const layers = new Set();

  const author = () => localStorage.getItem('flowstage:author') || me || '';
  const setAuthor = (v) => { v = String(v || '').trim(); if (v) localStorage.setItem('flowstage:author', v); };
  const numberOf = (c) => store.comments.indexOf(c) + 1;
  const visible = (c) => filter === 'all' || (filter === 'resolved' ? c.resolved : filter === 'agent' ? !!c.task && !c.resolved : !c.resolved);

  async function load() {
    try { const r = await backend.load(); store = r.store; me = r.me; }
    catch (e) { ctx.toast(e.message, 'error'); }
    refresh();
  }

  async function send(ops) {
    try { store = await backend.send(ops); refresh(); return true; }
    catch (e) { ctx.toast(e.message, 'error', 5000); return false; }
  }

  function refresh() {
    paintAll(); paintPanel(); ctx.renderTopbar(); ctx.view?.onComments?.();
    if (pop && pop.kind === 'thread') {
      const c = store.comments.find((x) => x.id === pop.id);
      const pin = c && anchorEl(c);
      if (c && pin) showThread(c, pin); else closePop();
    }
  }

  // ---------- pin layers: one per screen on stage, sized in device px ----------
  /**
   * opts: { w, h, anchor: () => anchor|null (where a new pin would go), match: (comment) => bool, where?: 'why not here' }
   * Returns the layer element; the view puts it over the screen.
   */
  function layer(opts) {
    const el = h('div', { class: 'cm-layer', style: `width:${opts.w}px;height:${opts.h}px`, 'data-mp-key': opts.key || null });
    const L = { el, opts, cache: new Map() };
    el.addEventListener('click', (e) => {
      if (!open || e.target.closest('.cm-pin')) return;
      e.stopPropagation(); e.preventDefault();
      const a = opts.anchor();
      if (!a) return ctx.toast(opts.where || 'Pause first to comment on this step.');
      const b = el.getBoundingClientRect();
      const x = Math.round(((e.clientX - b.left) / b.width) * opts.w), y = Math.round(((e.clientY - b.top) / b.height) * opts.h);
      // Ask the app what is under the pin, so "make this orange" says what "this" is.
      const look = opts.inspect ? Promise.resolve(opts.inspect(x, y)).catch(() => null) : Promise.resolve(null);
      compose(L, { ...a, x, y }, look);
    });
    el.addEventListener('dblclick', (e) => { if (open) e.stopPropagation(); });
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
    el.classList.toggle('placing', open);
    el.style.setProperty('--pin-k', scaleOf(L));
    el.querySelectorAll('.cm-pin:not(.draft)').forEach((p) => p.remove());
    for (const c of store.comments) {
      if (!visible(c) || !opts.match(c)) continue;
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
    for (const L of [...layers]) { if (!L.el.isConnected) { layers.delete(L); continue; } L.el.style.setProperty('--pin-k', scaleOf(L)); }
    placePop();
  }

  /** What a comment's popover sits beside: its pin, or (a note on a flow step or a whole flow) its row in the Flows panel. */
  const scopeEl = (key) => key && document.querySelector(`[data-cm-scope="${CSS.escape(key)}"]`);
  function anchorEl(c) {
    const k = scopeKey(c.anchor);
    return k ? scopeEl(k) : document.querySelector(`.cm-pin[data-id="${CSS.escape(c.id)}"]`);
  }

  // ---------- popover: composer and thread ----------
  function closePop() {
    if (!pop) return;
    pop.el.remove();
    pop.draft?.remove();
    pop.mark?.remove();
    document.querySelectorAll('.cm-pin.on').forEach((p) => p.classList.remove('on'));
    pop = null;
  }

  function placePop() {
    if (!pop) return;
    let target = pop.draft || pop.pin;
    // Rows in the Flows panel are drawn again when anything changes: find the new one.
    if (target && !target.isConnected && pop.scope) target = pop.pin = scopeEl(pop.scope);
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
    closePop();
    pop = { kind, el, ...extra };
    document.body.append(el);
    placePop();
    requestAnimationFrame(placePop);
  }

  const nameField = () => (author() ? null : h('input', { class: 'fs-input cm-name', placeholder: 'Your name', value: '' }));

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

  /**
   * The composer. On a screen: L = the layer, anchor has x,y and look = what is under it.
   * On a flow step or a whole flow (no pin): L = null, opts = { at: row element, above: earlier comments, context, title }.
   */
  function compose(L, anchor, look, opts = {}) {
    const draft = L ? h('div', { class: 'cm-pin draft', style: `left:${anchor.x}px;top:${anchor.y}px` }, h('span', null, '+')) : null;
    if (L) L.el.append(draft);
    look = look || Promise.resolve(null);
    let info = null, forAgent = !!ctx.prefs.askAgent;
    const name = nameField();
    const text = h('textarea', { class: 'cm-text', rows: 3 });
    const post = h('button', { class: 'btn primary', disabled: true });
    const ask = h('button', { class: 'btn ghost cm-ask', type: 'button', title: 'Make this a task for your agent. Then tell it: "go through my comments". Or start with @agent.', html: SPARK + '<span>For agent</span>' });
    const what = h('div', { class: 'cm-what muted' });
    const title = h('b', { class: 'cm-title' });
    const paint = () => {
      const men = mentionOf(text.value, agentNames());
      const on = forAgent || !!men;
      const who = men && men.to !== 'agent' ? agentNames().find((n) => n.toLowerCase() === men.to) || men.to : null;
      title.innerHTML = on ? SPARK + `<span>Task for ${who ? who.replace(/[&<>"]/g, '') : 'your agent'}</span>` : `<span>${opts.title || 'New comment'}</span>`;
      ask.classList.toggle('on', on);
      el.classList.toggle('for-agent', on);
      text.placeholder = on ? 'Tell the agent what to change: "make this orange", "make this button larger"…' : 'Add a comment';
      post.textContent = on ? 'Ask agent' : 'Comment';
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
      const men = mentionOf(t, agentNames());
      if (men) t = men.text.trim();
      if (!t) return;
      post.disabled = true;
      const d = ctx.device();
      const c = { id: newId('c'), anchor: info?.target ? { ...anchor, target: info.target } : anchor, text: t, author: author() || 'Someone', created: new Date().toISOString(), theme: ctx.prefs.theme, device: L?.opts.device || d.id };
      if (info || opts.context) c.context = info || opts.context;
      if (ctx.prefs.tweaks && Object.keys(ctx.prefs.tweaks).length) c.tweaks = { ...ctx.prefs.tweaks };
      if (men || forAgent) c.task = { to: men ? men.to : 'agent', status: 'open' };
      closePop();
      await send([{ op: 'add', comment: c }]);
      if (c.task) ctx.toast(`Task #${store.comments.findIndex((x) => x.id === c.id) + 1} for your agent. Tell it: “go through my comments”.`);
    };
    text.addEventListener('input', paint);
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); if (e.key === 'Escape') { e.stopPropagation(); closePop(); } });
    ask.addEventListener('click', () => { forAgent = !forAgent; ctx.prefs.askAgent = forAgent; ctx.savePrefs?.(); paint(); text.focus(); });
    post.addEventListener('click', submit);
    const el = h('div', { class: 'cm-pop' + (L ? '' : ' scoped') },
      h('div', { class: 'cm-pop-head' }, title, h('span', { class: 'muted' }, placeOf(anchor, m())),
        L ? null : h('div', { class: 'grow' }), L ? null : h('button', { class: 'btn icon ghost', title: 'Close (Esc)', html: '&times;', onclick: closePop })),
      opts.above || null, what, name, text,
      h('div', { class: 'cm-pop-foot' }, ask, h('div', { class: 'grow' }),
        h('button', { class: 'btn ghost', onclick: closePop }, 'Cancel'), post));
    paint();
    openPop('compose', el, { draft, pin: opts.at || null, scope: scopeKey(anchor) });
    (name || text).focus();
  }

  /** The comment button on a flow step or a flow in the Flows panel: what's there already, and a composer. */
  function note(at, anchor, context) {
    const key = scopeKey(anchor);
    const mine = store.comments.filter((c) => c.anchor?.view === 'flow' && c.anchor.flow === anchor.flow && (anchor.scope === 'flow' ? c.anchor.scope === 'flow' : !c.anchor.scope || c.anchor.scope === 'step') && (anchor.scope === 'flow' || (c.anchor.step || 0) === anchor.step) && visible(c));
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
      if (c.task && c.task.status !== 'open' && c.task.status !== 'working') ops.push({ op: 'task', id: c.id, status: 'open', by: author() || null, at: new Date().toISOString() });
      if (c.task && c.resolved) ops.push({ op: 'resolve', id: c.id, resolved: false, by: author() || null, at: new Date().toISOString() });
      await send(ops);
    };
    reply.addEventListener('input', () => (send1.disabled = !reply.value.trim()));
    reply.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); if (e.key === 'Escape') { e.stopPropagation(); closePop(); } });
    send1.addEventListener('click', submit);
    const msg = (x, parent) => h('div', { class: 'cm-msg' },
      h('div', { class: 'cm-msg-head' }, h('b', null, x.author || 'Someone'), x.kind === 'agent' ? h('span', { class: 'chip info' }, 'agent') : null, h('span', { class: 'muted' }, ago(x.created)),
        h('div', { class: 'grow' }),
        backend.mine(x.id, x.author) ? h('button', { class: 'btn icon ghost cm-del', title: parent ? 'Delete reply' : 'Delete comment', html: '&#x2715;',
          onclick: () => { closePop(); send([parent ? { op: 'delete', id: x.id, parent: c.id, by: x.author } : { op: 'delete', id: c.id, by: x.author }]); } }) : null),
      h('p', null, x.text));
    const now = () => new Date().toISOString();
    const accept = c.task && c.task.status === 'done' && !c.resolved;
    const el = h('div', { class: 'cm-pop thread' + (c.resolved ? ' is-resolved' : '') + (c.task ? ' for-agent' : '') },
      h('div', { class: 'cm-pop-head' },
        h('span', { class: 'cm-num' }, String(numberOf(c))),
        c.task ? taskChip(c) : null,
        h('div', { class: 'grow' }),
        accept ? null : h('button', { class: 'btn ghost cm-resolve' + (c.resolved ? ' on' : ''), title: c.resolved ? 'Reopen' : c.task ? 'Close this task without the agent' : 'Resolve',
          onclick: () => send([{ op: 'resolve', id: c.id, resolved: !c.resolved, by: author() || null, at: now() }, ...(c.task && c.resolved ? [{ op: 'task', id: c.id, status: 'open', by: author() || null, at: now() }] : [])]) }, c.resolved ? 'Reopen' : '✓ Resolve'),
        h('button', { class: 'btn icon ghost', title: 'Close (Esc)', html: '&times;', onclick: closePop })),
      whereLine(c),
      h('div', { class: 'cm-msgs' }, msg(c, null), ...(c.replies || []).map((r) => msg(r, c))),
      accept ? h('div', { class: 'cm-review' }, h('span', null, 'The agent says it’s done.'), h('div', { class: 'grow' }),
        h('button', { class: 'btn primary', onclick: () => send([{ op: 'resolve', id: c.id, resolved: true, by: author() || null, at: now() }]) }, '✓ Looks good')) : null,
      name, reply,
      h('div', { class: 'cm-pop-foot' }, h('div', { class: 'grow' }), send1));
    document.querySelectorAll('.cm-pin.on').forEach((p) => p.classList.remove('on'));
    pin?.classList.add('on');
    openPop('thread', el, { id: c.id, pin, scope: scopeKey(c.anchor) });
  }

  function taskChip(c) {
    const st = c.resolved ? 'accepted' : c.task.status;
    return h('span', { class: 'chip task-chip st-' + st, html: SPARK + `<span>${c.resolved ? 'Accepted' : TASK_LABEL[st] || st}</span>` });
  }
  /** Under a thread's header: where it was left, and on what ("Prototype · Your order · on “place”"). */
  function whereLine(c) {
    const x = c.context && c.context.kind !== 'step' && c.context.kind !== 'flow' ? c.context : null;
    const label = x && (x.target ? `“${x.target}”` : x.source?.components?.[0] ? `<${x.source.components[0]}>` : x.text ? `${x.tag} “${x.text.slice(0, 30)}”` : x.tag);
    return h('div', { class: 'cm-what muted', title: x ? [x.selector, x.source?.file].filter(Boolean).join('\n') : null },
      ...[placeOf(c.anchor, m()), label ? ' · on ' : null, label ? h('b', null, label) : null, x?.source?.file ? ' · ' + x.source.file.split('/').slice(-2).join('/') : null].filter(Boolean));
  }

  // ---------- going to a comment ----------
  const hashFor = (c) => hashOf(c.anchor);
  function goTo(c) {
    closePop();
    if (!visible(c)) filter = 'all';
    const hash = hashFor(c);
    if (location.hash === hash) paintAll(); else ctx.go(hash);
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
  function paintPanel() {
    panel.innerHTML = '';
    const list = store.comments.filter(visible).slice().reverse();
    const nOpen = store.comments.filter((c) => !c.resolved).length;
    const tasks = store.comments.filter((c) => c.task && !c.resolved);
    const nTodo = tasks.filter((c) => c.task.status === 'open' || c.task.status === 'working').length;
    const seg = h('div', { class: 'seg full' }, ...[['open', `Open ${nOpen}`], ['agent', `Agent${tasks.length ? ' ' + tasks.length : ''}`], ['resolved', 'Resolved'], ['all', 'All']].map(([k, l]) =>
      h('button', { class: filter === k ? 'on' : '', onclick: () => { filter = k; paintPanel(); paintAll(); } }, l)));
    const items = list.map((c) => h('button', { class: 'cm-item' + (c.resolved ? ' resolved' : '') + (pop && pop.id === c.id ? ' on' : ''), onclick: () => goTo(c) },
      h('div', { class: 'cm-item-head' }, h('span', { class: 'cm-num' }, String(numberOf(c))), h('b', null, c.author || 'Someone'), c.kind === 'agent' ? h('span', { class: 'chip info' }, 'agent') : null, h('span', { class: 'muted' }, ago(c.created)),
        h('div', { class: 'grow' }),
        c.task ? taskChip(c) : c.resolved ? h('span', { class: 'chip ok' }, 'Resolved') : null),
      h('p', null, c.text),
      h('div', { class: 'cm-item-foot' }, h('span', { class: 'chip' }, placeOf(c.anchor, m())), c.replies?.length ? h('span', { class: 'muted' }, `${c.replies.length} ${c.replies.length === 1 ? 'reply' : 'replies'}`) : null)));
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
      h('header', null, h('b', null, 'Comments'), h('div', { class: 'grow' }), h('button', { class: 'btn icon ghost', onclick: () => setOpen(false), html: '&times;', title: 'Close (C)' })),
      h('p', { class: 'cm-hint' }, 'Click anywhere on a screen to leave a comment.', author() ? h('span', { class: 'muted' }, ` Commenting as ${author()}. `, h('a', { href: '#', onclick: (e) => { e.preventDefault(); renameMe(); } }, 'Change')) : null),
      h('div', { class: 'cm-filter' }, seg),
      !ctx.static && (filter === 'agent' || nTodo) ? h('div', { class: 'cm-agent-hint' }, h('i', { html: SPARK }),
        h('span', null, nTodo ? `${nTodo} task${nTodo === 1 ? '' : 's'} waiting. Tell your agent: ` : 'Pick “Ask agent” on a comment (or start with @agent), then tell your agent: ',
          h('b', null, '“go through my comments”'))) : null,
      h('div', { class: 'cm-list' }, ...(items.length ? items : [h('p', { class: 'muted cm-empty' }, filter === 'open' ? 'No open comments.' : filter === 'agent' ? 'No tasks for the agent.' : 'Nothing here.')])),
      foot].filter(Boolean));
  }

  function renameMe() {
    const el = h('input', { class: 'fs-input', value: author() });
    const hint = panel.querySelector('.cm-hint');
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

  function setOpen(v) {
    if (open === !!v) return;
    open = !!v;
    if (!open) closePop();
    document.documentElement.classList.toggle('commenting', open);
    paintPanel();
    paintAll();
    ctx.onCommentsOpen?.(open);
    ctx.view?.onCommentMode?.(open);
  }

  // Escape closes the popover first, then leaves comment mode; clicks outside close the popover.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pop) { closePop(); return; }
    if (open) setOpen(false);
  });
  window.addEventListener('pointerdown', (e) => {
    if (!pop || pop.el.contains(e.target) || e.target.closest?.('.cm-pin') || e.target.closest?.('.cm-layer.placing') || e.target.closest?.('.cm-item')) return;
    closePop();
  }, true);
  window.addEventListener('resize', placePop);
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
    load, layer, paint: paintAll, rescale, panel, goTo, closePop, note,
    /** Comments on a flow step or a whole flow that are not pins (for the Flows panel's buttons). */
    countScope: (key) => store.comments.filter((c) => !c.resolved && scopeKey(c.anchor) === key).length,
    tasksWhere: (fn) => store.comments.filter((c) => c.task && !c.resolved && fn(c.anchor || {})).length,
    author,
    /** Where a named element of a screen or app is now, for an agent's cursor: { el, x, y } in the layer's px, or null. */
    pointOn(name, a) { const L = findLayer(name); if (!L) return null; const pt = pointIn(L, a); return pt ? { el: L.el, ...pt } : null; },
    setAuthor(v) { setAuthor(v); paintPanel(); ctx.mp?.rename(); },
    reload: load,
    isOpen: () => open,
    setOpen,
    toggle: () => setOpen(!open),
    count: () => store.comments.filter((c) => !c.resolved).length,
    /** Open comments whose anchor passes a test (for the States and Flows lists). */
    countWhere: (fn) => store.comments.filter((c) => !c.resolved && fn(c.anchor || {})).length,
    badge(n) { return n ? h('span', { class: 'cm-badge', title: `${n} open comment${n === 1 ? '' : 's'}`, html: BUBBLE + `<b>${n}</b>` }) : null; },
    icon: BUBBLE,
    /** A new view is mounting: its old layers go. */
    reset() { closePop(); layers.clear(); },
  };
}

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
