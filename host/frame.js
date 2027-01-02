// A device frame around a live iframe of the app, with RPC to the bridge and a finger overlay.
import { h, sleep } from './util.js';
import { statusBar, cutout, navBar, deviceBody, keyboard } from './chrome.js';

let seq = 0;
const pending = new Map();
const frames = new Set();
const readyHooks = new Set();
const eventHooks = new Set();
/** Run fn(frame) whenever any frame's bridge says hello (the editor sends its preview edits). Not for a frame made with apart: an older version of the app. */
export function onAnyReady(fn) { readyHooks.add(fn); return () => readyHooks.delete(fn); }
/** Run fn(frame, msg) for every event from any frame's bridge. */
export function onAnyEvent(fn) { eventHooks.add(fn); return () => eventHooks.delete(fn); }

export function restoreFrameFocus(iframe) {
  const frame = [...frames].find((f) => f.iframe === iframe);
  if (frame?.bridge) frame.rpc('restorePaletteFocus', {}, 1000).catch(() => {});
}

window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (!m || m.__fs !== 1) return;
  if (m.re != null) {
    const p = pending.get(m.re);
    if (p) { pending.delete(m.re); clearTimeout(p.t); m.ok ? p.resolve(m.result) : p.reject(new Error(m.error)); }
    return;
  }
  for (const f of frames) if (ev.source && f.iframe.contentWindow === ev.source) f._event(m);
});

const CURSOR = `<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 1.5v21.2l5.4-5.2 3.6 8.4 3.6-1.6-3.6-8.2H18z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

/**
 * opts: { device, url, name, label, theme, env, chrome (bool), frozen, interactive, onEvent, lazy }
 * Returns an object with .el (sized at device px; scale it from outside), rpc(), navigate(), finger API.
 */
export function createFrame(opts) {
  const d = opts.device;
  const chrome = opts.chrome !== false;
  // bezel: false keeps the status bar and window bar but drops the phone/tablet body (canvas boards).
  const bezel = chrome && opts.bezel !== false;
  const f = {
    device: d, opts, bridge: false, info: null, state: '', ready: null, url: null, loaded: false,
  };

  const screen = h('div', { class: `fs-screen kind-${d.kind}`, style: `width:${d.w}px;height:${d.h}px;border-radius:${bezel ? d.radius || 0 : d.kind === 'desktop' ? 0 : Math.min(d.radius || 0, 36)}px` });
  const iframe = h('iframe', { class: 'fs-iframe', allow: 'clipboard-read; clipboard-write; geolocation; camera; microphone', width: d.w, height: d.h });
  const overlay = h('div', { class: 'fs-overlay' });
  if (!opts.defer) screen.append(iframe);
  screen.append(overlay);
  if (opts.interactive === false) screen.classList.add('no-input');

  // System UI the app does not draw: status bar, cutout, navigation (chrome.js).
  const mobile = d.kind !== 'desktop';
  if (chrome && mobile) {
    if (d.safeTop) overlay.append(f.statusEl = statusBar(d));
    const cut = cutout(d); if (cut) overlay.append(cut);
    const nav = navBar(d); if (nav) overlay.append(f.navEl = nav);
  }
  // Opt-in ("keyboard": true in defaults or on a device): a keyboard slides up when a text field has focus.
  if (chrome && mobile && (opts.keyboard === true || d.keyboard === true)) {
    f.kb = keyboard(d, (key) => { if (f.bridge) f.rpc('key', { key }).catch(() => {}); });
    overlay.append(f.kb.el);
  }

  let el, pad = { t: 0, r: 0, b: 0, l: 0 };
  // A device with chrome: false (a frame imported from Figma) has no window bar on boards.
  if (!chrome || (!bezel && (mobile || d.chrome === false))) el = h('div', { class: 'fs-device bare' }, screen);
  else if (d.kind === 'desktop') {
    const bar = h('div', { class: 'fs-winbar' },
      h('span', { class: 'dots' }, h('i'), h('i'), h('i')),
      f.urlEl = h('span', { class: 'url' }, ''));
    el = h('div', { class: 'fs-device desktop' }, bar, screen);
    pad = { t: 38, r: 0, b: 0, l: 0 };
  } else ({ body: el, pad } = deviceBody(d, screen));
  // Layers that reach past the frame show around it. The frame keeps its own size and place.
  if (d.over) {
    const [l, t, r, b] = d.over;
    pad = { t: -t, r: -r, b: -b, l: -l };
    el.classList.add('open');
    el.style.width = d.w - l - r + 'px'; el.style.height = d.h - t - b + 'px';
    screen.style.left = -l + 'px'; screen.style.top = -t + 'px';
  }
  f.over = d.over || [0, 0, 0, 0];
  f.el = el; f.screen = screen; f.iframe = iframe; f.overlay = overlay;

  // Outer size (frame included) in px, for layout.
  f.outerW = d.w + pad.l + pad.r;
  f.outerH = d.h + pad.t + pad.b;
  f.screenOffset = { x: pad.l, y: pad.t };
  // Its picture: the frame with everything around it.
  f.picW = f.outerW + f.over[0] + f.over[2];
  f.picH = f.outerH + f.over[1] + f.over[3];

  /** Status bar tone: "dark" content (black) or "light" content (white); null = follow the theme. */
  f.setStatusTone = (tone) => {
    f.statusTone = tone;
    const t = tone || (screen.dataset.theme === 'dark' ? 'light' : 'dark');
    screen.dataset.tone = t;
  };

  f.setTheme = (theme) => {
    el.dataset.theme = theme;
    screen.dataset.theme = theme;
    f.setStatusTone(f.statusTone || null);
  };
  f.setTheme(opts.theme || 'light');

  let readyResolve;
  const newReady = () => { f.ready = new Promise((r) => (readyResolve = r)); f.bridge = false; };
  newReady();

  let fallback;
  const onLoad = () => {
    f.loaded = true;
    // No bridge answer shortly after load = a URL-only app.
    clearTimeout(fallback);
    fallback = setTimeout(() => readyResolve(false), opts.readyTimeout || 1800);
  };
  iframe.addEventListener('load', onLoad);

  f._event = (m) => {
    if (m.event === 'ready') {
      f.bridge = true; f.info = m.info;
      clearTimeout(fallback);
      readyResolve(true);
      f.sendEnv(f.env || {});
      if (!opts.apart) for (const fn of readyHooks) { try { fn(f); } catch (e) { console.error(e); } }
      opts.onEvent && opts.onEvent(f, m);
    } else {
      if (!opts.apart) for (const fn of eventHooks) { try { fn(f, m); } catch (e) { console.error(e); } }
      if (m.event === 'keyboard' && f.kb) { if (m.open) f.kb.show(); else f.kb.hide(); }
      if (m.event === 'keypress' && f.kb) f.kb.hit(m.key);
      if (m.event === 'statusbar') f.setStatusTone(m.tone || null);
      if (m.event === 'painted') { f.painted = true; f.settled = m.settled === true; }
      // A shortcut pressed while the app had the keyboard: the host handles it as its own.
      if (m.event === 'hostmove') { window.dispatchEvent(new Event('fs-hostmove')); return; }
      if (m.event === 'hostkey' && (!(m.meta || m.ctrl) || document.activeElement === iframe)) window.dispatchEvent(new KeyboardEvent('keydown', {
        key: m.key, shiftKey: !!m.shift, metaKey: !!m.meta, ctrlKey: !!m.ctrl, bubbles: true,
      }));
      if (m.event === 'state') f.state = m.label;
      if (m.event === 'location') f.href = m.href; // where the app is now, from the bridge (cross-origin frames)
      opts.onEvent && opts.onEvent(f, m);
    }
  };

  f.rpc = (op, payload = {}, timeout = 8000) => {
    if (!f.bridge || !f.iframe.contentWindow) return Promise.reject(new Error('No bridge in this frame'));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(id); reject(new Error(`${op} timed out`)); }, timeout);
      pending.set(id, { resolve, reject, t });
      f.iframe.contentWindow.postMessage({ __fs: 1, id, op, hostTyping: hostTyping(), ...payload }, '*');
    });
  };

  f.sendEnv = (env) => {
    f.env = env;
    f.iframe.name = 'fs:' + JSON.stringify(env);
    if (f.bridge) f.rpc('env', { env }).catch(() => {});
  };

  /** Load a URL. Resolves when the bridge says hello (true) or the page loaded without one (false). */
  f.load = (url, env) => {
    if (env) f.env = env;
    f.iframe.name = 'fs:' + JSON.stringify(f.env || {});
    readyResolve(false);
    newReady();
    f.loaded = f.painted = f.settled = false;
    f.url = url; f.href = null;
    if (f.kb) f.kb.hide();
    if (f.urlEl) f.urlEl.textContent = prettyUrl(url);
    // A fresh iframe every time: a hash-only change would not reload the document otherwise.
    const fresh = h('iframe', { class: 'fs-iframe', allow: f.iframe.getAttribute('allow'), width: d.w, height: d.h, name: f.iframe.name });
    fresh.addEventListener('load', onLoad);
    fresh.src = url;
    clearTimeout(fallback);
    if (f.iframe.parentNode) f.iframe.replaceWith(fresh);
    else screen.prepend(fresh);
    f.iframe = fresh;
    return f.ready;
  };

  /** Go to a URL inside the running app when the bridge can, else reload the frame. */
  f.navigate = async (url) => {
    const next = new URL(url, location.href);
    const cur = f.url ? new URL(f.url, location.href) : null;
    if (f.bridge && cur && cur.origin === next.origin && cur.pathname === next.pathname && cur.search === next.search) {
      f.url = url; f.href = null; if (f.urlEl) f.urlEl.textContent = prettyUrl(url);
      await f.rpc('goto', { path: next.hash || '#' }).catch(() => {});
      return true;
    }
    return f.load(url);
  };

  // ---------- finger / cursor ----------
  const finger = h('div', { class: 'fs-finger ' + (d.kind === 'desktop' ? 'cursor' : 'touch') });
  if (d.kind === 'desktop') finger.innerHTML = CURSOR;
  overlay.append(finger);
  let fx = d.w / 2, fy = d.h * 0.72, hideT;
  finger.style.transform = `translate(${fx}px, ${fy}px)`;

  f.finger = {
    show() { clearTimeout(hideT); finger.classList.add('on'); },
    hide(after = 0) { clearTimeout(hideT); hideT = setTimeout(() => finger.classList.remove('on', 'down'), after); },
    async moveTo(x, y, ms = 650) {
      this.show();
      const first = !finger.classList.contains('was');
      finger.classList.add('was');
      finger.style.transition = first ? 'none' : `transform ${ms}ms cubic-bezier(.45,.05,.25,1)`;
      if (first) { fx = x; fy = y + 60; finger.style.transform = `translate(${fx}px, ${fy}px)`; finger.getBoundingClientRect(); finger.style.transition = `transform ${ms}ms cubic-bezier(.45,.05,.25,1)`; }
      fx = x; fy = y;
      finger.style.transform = `translate(${x}px, ${y}px)`;
      await sleep(ms);
    },
    async press(ms = 160) {
      finger.classList.add('down');
      const ring = h('div', { class: 'fs-ripple', style: `left:${fx}px;top:${fy}px` });
      overlay.append(ring); setTimeout(() => ring.remove(), 700);
      await sleep(ms);
    },
    release() { finger.classList.remove('down'); },
    down() { finger.classList.add('down'); },
    reset() { finger.classList.remove('on', 'down', 'was'); },
  };

  /** Highlight a rect (device px), e.g. while recording or pointing. */
  f.flash = (r) => {
    const b = h('div', { class: 'fs-flash', style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px` });
    overlay.append(b); setTimeout(() => b.remove(), 900);
  };

  f.unload = () => {
    clearTimeout(fallback);
    readyResolve(false);
    f.iframe.remove();
    f.url = null;
    f.bridge = f.loaded = f.painted = false;
  };
  f.destroy = () => { frames.delete(f); f.unload(); el.remove(); };
  frames.add(f);
  return f;
}

/** The person has the caret in one of the host's own text fields (a comment, a tweak, cursor chat). */
function hostTyping() {
  const a = document.activeElement;
  return !!a && (a.isContentEditable || a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|color|file)$/i.test(a.type)));
}

// Tell every app when the person starts or stops typing in the host, so the app leaves the caret where it is.
let lastTyping = false;
function syncHostTyping() {
  const now = hostTyping();
  if (now === lastTyping) return;
  lastTyping = now;
  for (const f of frames) if (f.bridge && f.iframe?.isConnected) f.rpc('hostFocus', {}, 2000).catch(() => {});
}
// Right away on focusin (before a focus trap in the app can take the caret back); after focusout, once focus has landed.
document.addEventListener('focusin', syncHostTyping);
document.addEventListener('focusout', () => setTimeout(syncHostTyping, 0));


function prettyUrl(u) {
  try { const x = new URL(u, location.href); return (x.host + x.pathname + x.search + x.hash).replace(/^localhost:\d+\/app\//, 'app/'); }
  catch { return u; }
}

/** Wrap a frame so it takes scaled space in normal layout. */
export function scaled(frame, scale, onScale) {
  const box = h('div', { class: 'fs-scaled', style: `width:${frame.outerW * scale}px;height:${frame.outerH * scale}px` });
  // Room for what reaches past the frame, so it stays clear of the label above it.
  const room = (s) => { if (frame.device.over) box.style.margin = frame.over.map((_, i) => frame.over[(i + 1) % 4] * s + 'px').join(' '); };
  room(scale);
  frame.el.style.transform = `scale(${scale})`;
  box.append(frame.el);
  box.setScale = (s) => {
    box.style.width = frame.outerW * s + 'px'; box.style.height = frame.outerH * s + 'px';
    frame.el.style.transform = `scale(${s})`;
    room(s);
    onScale && onScale(s);
  };
  return box;
}
