// Multiplayer: who is here (avatars), their cursors, and Follow (go where they go).
// On the dev server everyone talks through POST __fs/presence, and the live-reload event stream fans it out.
// On a published Cloudflare link, through the link's live room (ctx.room: a WebSocket, see room.js).
//
// Cursors are sent relative to what is under them, so they land on the same spot of the same screen
// whatever the window size or zoom: elements with data-mp-key (a device screen, the canvas board, the stage)
// carry their own size in layout px (offsetWidth/Height), and a point is a fraction of that.
import { h } from './util.js';

const COLORS = ['#e5484d', '#f76b15', '#30a46c', '#0090ff', '#8e4ec6', '#d6409f', '#12a594', '#ad7f58'];
const ARROW = (c) => `<svg width="18" height="22" viewBox="0 0 18 22"><path d="M1.5 1.5v16.8l4.6-4.4 3 6.9 3-1.3-3-6.8h6.4z" fill="${c}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

export function createMultiplayer(ctx) {
  const id = sessionStorage.getItem('flowstage:session') || (crypto.randomUUID?.() || String(Math.random()).slice(2));
  sessionStorage.setItem('flowstage:session', id);
  const color = COLORS[[...id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % COLORS.length];
  const peers = new Map(); // id -> presence
  const layer = h('div', { class: 'mp-cursors' });
  document.body.append(layer);
  let joined = false;   // presence starts at the first real input (headless screenshots never join)
  let following = null; // the id being followed
  let lastApplied = '';
  let mine = {};        // the last presence sent

  const name = () => ctx.mpName?.() || ctx.comments.author() || 'Guest';
  const viewKey = () => (ctx.route ? `${ctx.route.name}/${ctx.route.arg || ''}` : '');

  // ---------- sending ----------
  let sendT = null, pending = null;
  function send(part) {
    if (!joined) return;
    pending = { ...(pending || {}), ...part };
    if (sendT) return;
    sendT = setTimeout(flush, 50);
  }
  function flush() {
    sendT = null;
    if (!pending) return;
    const body = { id, name: name(), color, ...pending };
    mine = { ...mine, ...body };
    pending = null;
    if (ctx.room) ctx.room.send({ t: 'presence', ...body });
    else fetch('__fs/presence', { method: 'POST', body: JSON.stringify(body), keepalive: true }).catch(() => {});
  }
  function join() {
    if (joined || document.visibilityState !== 'visible') return;
    joined = true;
    send(snapshot());
  }
  const snapshot = () => ({ hash: location.hash, view: viewKey(), state: ctx.view?.mpState?.() ?? null, following });
  ['pointermove', 'pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, join, { passive: true }));
  addEventListener('pagehide', () => {
    if (!joined) return;
    if (ctx.room) ctx.room.send({ t: 'leave' });
    else navigator.sendBeacon?.('__fs/presence', new Blob([JSON.stringify({ id, leave: true })], { type: 'application/json' }));
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') send(snapshot()); });

  // Where I am (hash, view state) every half second if it changed; a heartbeat every 5 s.
  let lastState = '';
  setInterval(() => {
    if (!joined) return;
    const s = snapshot();
    const k = JSON.stringify(s);
    if (k !== lastState) { lastState = k; send(s); }
  }, 500);
  setInterval(() => joined && send({}), 5000);

  // ---------- my cursor ----------
  function surfaceAt(x, y) {
    let best = null, area = Infinity;
    for (const el of document.querySelectorAll('[data-mp-key]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      if (r.width * r.height < area) { area = r.width * r.height; best = { el, r }; }
    }
    return best;
  }
  let lastMove = 0;
  let px = innerWidth / 2, py = innerHeight / 2; // where my pointer is
  let say = '';     // cursor chat: what I'm saying, shown on my cursor for everyone
  let lastCursor = null;
  const sendCursor = (cur) => { lastCursor = cur; send({ cursor: cur && (say ? { ...cur, say } : cur) }); };
  window.addEventListener('pointermove', (e) => {
    px = e.clientX; py = e.clientY;
    if (chat) placeChat();
    if (!joined || e.timeStamp - lastMove < 40) return;
    lastMove = e.timeStamp;
    // Over a panel or the header: hide the cursor for the others.
    if (e.target.closest?.('#topbar, #dock, #dock-left, .cm-pop, .sh-pop, .cv-tools')) return sendCursor(null);
    const s = surfaceAt(e.clientX, e.clientY);
    if (!s) return sendCursor(null);
    const { el, r } = s;
    sendCursor({ view: viewKey(), key: el.dataset.mpKey, x: ((e.clientX - r.left) / r.width) * el.offsetWidth, y: ((e.clientY - r.top) / r.height) * el.offsetHeight });
  }, { passive: true });
  document.addEventListener('pointerleave', () => sendCursor(null));

  // ---------- cursor chat: press / and type; the words ride on your cursor, live ----------
  let chat = null, chatT = null;
  function placeChat() { chat.style.transform = `translate(${px}px, ${py}px)`; }
  function setSay(v) { say = v; sendCursor(lastCursor); }
  function openChat() {
    if (!joined) join();
    clearTimeout(chatT);
    chat?.remove();
    const input = h('input', { class: 'mp-chat-in', maxlength: 140, placeholder: 'Say something', value: say });
    chat = h('div', { class: 'mp-chat', style: `--c:${color}` }, input);
    document.body.append(chat);
    placeChat();
    input.focus();
    input.addEventListener('input', () => setSay(input.value));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { closeChat(true); }
      if (e.key === 'Enter') { closeChat(!input.value.trim()); }
    });
    input.addEventListener('blur', () => setTimeout(() => chat?.contains(document.activeElement) || closeChat(false), 0));
  }
  /** Enter keeps the words up for a few seconds; Esc (or an empty message) clears them now. */
  function closeChat(clear) {
    if (!chat) return;
    const text = chat.querySelector('input').value.trim();
    chat.remove(); chat = null;
    if (clear || !text) return setSay('');
    setSay(text);
    // A bubble of my own while it is up, so I see what the others see.
    const mineEl = h('div', { class: 'mp-chat sent', style: `--c:${color}` }, h('span', null, text));
    document.body.append(mineEl);
    const follow = () => { mineEl.style.transform = `translate(${px}px, ${py}px)`; if (mineEl.isConnected) requestAnimationFrame(follow); };
    follow();
    chatT = setTimeout(() => { mineEl.remove(); if (say === text) setSay(''); }, 4000 + text.length * 60);
    closeChat.prev?.remove(); closeChat.prev = mineEl;
  }
  window.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || ctx.present) return;
    const a = document.activeElement;
    if (/INPUT|SELECT|TEXTAREA/.test(a?.tagName) || a?.isContentEditable || a?.tagName === 'IFRAME' || document.querySelector('.cm-pop')) return;
    e.preventDefault();
    closeChat.prev?.remove();
    openChat();
  });

  // ---------- their cursors ----------
  function cursorEl(p) {
    if (!p._el) {
      p._el = h('div', { class: 'mp-cursor' + (p.kind === 'agent' ? ' agent' : ''), html: ARROW(p.color || '#555') }, h('span', { class: 'mp-tag', style: `background:${p.color || '#555'}` }, p.kind === 'agent' ? '✦ ' + p.name : p.name));
      layer.append(p._el);
    }
    return p._el;
  }
  function placeCursors() {
    const vk = viewKey();
    for (const p of peers.values()) {
      const c = p.cursor;
      let el = null, cx = c?.x, cy = c?.y;
      if (c && c.view === vk) {
        if (c.at) {
          // An agent points at a screen or app by name, at an element or x,y: each browser finds it itself.
          const hit = ctx.comments.pointOn(c.at, c);
          if (hit) { el = hit.el; cx = hit.x; cy = hit.y; }
        } else {
          try { el = document.querySelector(`[data-mp-key="${CSS.escape(c.key)}"]`); } catch {}
        }
      }
      const ce = cursorEl(p);
      if (!el || !el.offsetWidth) { ce.classList.add('off'); continue; }
      const r = el.getBoundingClientRect();
      const x = r.left + (cx / el.offsetWidth) * r.width, y = r.top + (cy / el.offsetHeight) * r.height;
      const say = ce.querySelector('.mp-say');
      if ((c.say || '') !== (say?.textContent || '')) { say?.remove(); if (c.say) ce.append(h('div', { class: 'mp-say', style: `border-color:${p.color}` }, c.say)); }
      ce.classList.remove('off');
      ce.style.transform = `translate(${x}px, ${y}px)`;
    }
    requestAnimationFrame(placeCursors);
  }
  requestAnimationFrame(placeCursors);

  // ---------- presence from the server ----------
  function upsert(p) {
    if (!p || p.id === id) return;
    const cur = peers.get(p.id);
    if (cur) { Object.assign(cur, p); if (cur._el) { cur._el.querySelector('.mp-tag').textContent = (p.kind === 'agent' ? '✦ ' : '') + p.name; } }
    else peers.set(p.id, { ...p });
    if (following === p.id) apply(peers.get(p.id));
  }
  function remove(pid) {
    const p = peers.get(pid);
    p?._el?.remove();
    peers.delete(pid);
    if (following === pid) stopFollowing(`${p?.name || 'They'} left.`);
  }
  function onRoster(list) {
    for (const p of [...peers.values()]) p._el?.remove();
    peers.clear();
    (list || []).forEach(upsert);
    ctx.renderTopbar();
  }

  // ---------- follow ----------
  function follow(pid) {
    const p = peers.get(pid);
    if (!p) return;
    following = pid; lastApplied = '';
    document.documentElement.classList.add('following');
    document.documentElement.style.setProperty('--follow', p.color || 'var(--accent)');
    send({ following: pid });
    paintBanner();
    apply(p);
    ctx.renderTopbar();
  }
  function stopFollowing(msg) {
    if (!following) return;
    following = null;
    document.documentElement.classList.remove('following');
    banner.remove();
    send({ following: null });
    ctx.renderTopbar();
    if (msg) ctx.toast(msg);
  }
  /** Go where they are: the same tab and screen (hash), then the view's own state (canvas camera, app states). */
  function apply(p) {
    if (!p) return;
    if (p.hash && p.hash !== location.hash) location.hash = p.hash; // the route follows on hashchange
    const k = JSON.stringify([p.view, p.state]);
    if (!p.state || k === lastApplied) return;
    // The view may still be mounting after a route change: try again shortly.
    if (p.view !== viewKey()) { clearTimeout(apply.t); apply.t = setTimeout(() => following === p.id && apply(peers.get(p.id)), 300); return; }
    lastApplied = k;
    ctx.view?.mpApply?.(p.state);
  }
  // Taking the wheel yourself stops following.
  const own = (e) => { if (following && e.isTrusted && e.key !== '/' && !e.target.closest?.('.mp-banner, .mp-pill, .mp-chat')) stopFollowing(); }; // chatting is not taking the wheel
  ['pointerdown', 'wheel', 'keydown'].forEach((ev) => window.addEventListener(ev, own, { capture: true, passive: true }));

  const banner = h('div', { class: 'mp-banner' });
  function paintBanner() {
    const p = peers.get(following);
    banner.replaceChildren(h('span', { class: 'mp-dot', style: `background:${p?.color}` }), `Following ${p?.name || ''}`,
      h('button', { class: 'btn ghost', onclick: () => stopFollowing() }, 'Stop'));
    document.body.append(banner);
  }

  // ---------- the avatars in the header ----------
  const initials = (n) => String(n || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  const where = (p) => {
    const [v] = String(p.view || '').split('/');
    return { prototype: 'Prototype', canvas: 'Canvas', flow: 'Flow', device: 'On a device' }[v] || '';
  };
  function pill() {
    const list = [...peers.values()];
    if (!list.length) return null;
    const shown = list.slice(0, 5);
    return h('div', { class: 'float mp-pill' },
      ...shown.map((p) => h('button', { class: 'mp-av' + (p.kind === 'agent' ? ' agent' : '') + (following === p.id ? ' on' : ''), style: `--c:${p.color}`, 'data-tip': following === p.id ? `Following ${p.name} · click to stop` : `${p.name}${p.kind === 'agent' ? ' (agent)' : ''}${where(p) ? ' · ' + where(p) : ''} · click to follow`,
        onclick: () => (following === p.id ? stopFollowing() : follow(p.id)) }, p.kind === 'agent' ? '✦' : initials(p.name))),
      list.length > shown.length ? h('span', { class: 'mp-more' }, `+${list.length - shown.length}`) : null);
  }

  // A guest without a name gets asked once, so their cursor and comments say who they are.
  async function welcome() {
    let s = null;
    try { s = await (await fetch('__fs/session', { cache: 'no-store' })).json(); } catch {}
    ctx.guest = !!(s && !s.local);
    if (ctx.guest) ctx.onGuest?.();
    if (!ctx.guest || ctx.comments.author() || ctx.route?.name === 'device') return; // a phone on #/device goes by its model
    const input = h('input', { class: 'fs-input', placeholder: 'Your name (optional)', 'aria-label': 'Your name (optional)', autofocus: true });
    const go = () => { const v = input.value.trim(); ctx.comments.setAuthor(v); card.remove(); if (joined) send({ name: name() }); else join(); ctx.comments.reload(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    const card = h('div', { class: 'mp-welcome' },
      h('b', null, `Join ${ctx.manifest.name || 'this Flowstage'}`),
      h('p', { class: 'muted' }, 'Your name shows on your cursor and your comments.'),
      h('div', { class: 'row' }, input, h('button', { class: 'btn primary', onclick: go }, 'Join')));
    document.body.append(card);
    input.focus();
  }
  welcome();

  return {
    id,
    /** Everyone else here now. */
    list: () => [...peers.values()],
    /** Join without waiting for input (a phone on #/device, the Open on device sheet). */
    joinNow: () => join(),
    onRoster, upsert, remove, pill, follow, stopFollowing,
    following: () => following,
    /** Names of the agents in the room now (for @mentions). */
    agents: () => [...peers.values()].filter((p) => p.kind === 'agent').map((p) => p.name),
    /** Agents waiting for "Send to agent" right now (flowstage wait). */
    listening: () => [...peers.values()].filter((p) => p.kind === 'agent' && p.listening).map((p) => p.name),
    /** Changes when the header's list of people should repaint. */
    key: () => JSON.stringify([following, ...[...peers.values()].map((p) => [p.id, p.name, p.color, String(p.view || '').split('/')[0], !!p.listening])]),
    editing(ids) { if (!ctx.static) { join(); send({ editing: ids }); } },
    rename() { if (joined) send({ name: name() }); },
    /** The room connection came back: say who and where I am again. */
    resend() { if (joined) send({ ...snapshot(), cursor: mine.cursor ?? null }); },
  };
}
