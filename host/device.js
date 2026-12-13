// Open on device: the prototype on a real phone or tablet, full screen at the device's own size, mirrored with the desktop.
//
// Desktop: a button in the top-right controls opens a sheet with a QR code of the device link (it switches the server
// onto the Wi-Fi first if needed), the phones that are connected, and who drives.
// Phone: #/device shows the app alone (no Flowstage chrome, no device frame). It mounts Prototype or Flow inside itself,
// at the phone's real size, and follows the desktop viewer (desktop drives) or reports where it is so the desktop's
// frame follows it (phone drives). Both ride on the presence the dev server already fans out.
import { h, copyText } from './util.js';
import { qrSvg } from './qr.js';
import { mountPrototype } from './prototype.js';
import { mountFlow } from './flow.js';

export const DEVICE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="4.2" y="1.5" width="7.6" height="13" rx="1.8"/><path d="M7 12.4h2" stroke-linecap="round"/></svg>';
const MIRRORED = { prototype: mountPrototype, flow: mountFlow };

/** A phone on #/device (its presence carries state.device). */
export const isPhone = (p) => !!(p && p.state && p.state.device && String(p.view || '').startsWith('device'));
/** A person at this machine's desktop host (not a guest, an agent or a phone). */
const isDesk = (p) => p && !p.guest && p.kind !== 'agent' && !isPhone(p);

/** The address a phone is most likely to reach: home and office ranges first; link-local and Tailscale's last. */
export function rankAddresses(list) {
  const score = (ip) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : /^169\.254\./.test(ip) ? 9 : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) ? 5 : 4);
  return [...list].sort((a, b) => score(a) - score(b));
}

/** "Sam's iPhone", "iPad", "Android phone": what the desktop calls a connected device. */
function deviceName(author) {
  const ua = navigator.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const model = /iPhone/.test(ua) ? 'iPhone' : ipad ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : Math.min(screen.width, screen.height) >= 600 ? 'Tablet' : 'Phone';
  return author ? `${author}’s ${model}` : model;
}

// ---------- desktop: the sheet ----------
export function createDeviceSheet(ctx) {
  let el = null, net = null, busy = false, error = null, ip = null, copied = false;
  let mirror = { drive: 'desktop', by: null };
  const isOpen = () => !!el;

  async function load() {
    try { net = await (await fetch('__fs/network', { cache: 'no-store' })).json(); } catch { net = null; }
    if (net?.mirror) mirror = net.mirror;
  }
  async function open(btn) {
    el = h('div', { class: 'sh-pop dv-pop', role: 'dialog', 'aria-label': 'Open on device' });
    document.body.append(el);
    place(btn);
    paint();
    ctx.mp?.joinNow?.();
    await load();
    // Phones follow the tab that opened this sheet.
    if (ctx.mp) setMirror({ by: ctx.mp.id });
    paint();
  }
  function close() { el?.remove(); el = null; ctx.renderTopbar(); }
  function toggle(btn) { if (el) close(); else open(btn); }
  function place(btn) {
    const a = document.querySelector('.dv-btn') || btn;
    if (!el || !a) return;
    const r = a.getBoundingClientRect();
    el.style.top = r.bottom + 10 + 'px';
    el.style.right = Math.max(12, innerWidth - r.right) + 'px';
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && el) close(); });
  addEventListener('pointerdown', (e) => { if (el && !el.contains(e.target) && !e.target.closest?.('.dv-btn')) close(); }, true);

  async function switchOn() {
    busy = true; error = null; paint();
    try {
      const r = await fetch('__fs/network', { method: 'POST' });
      const o = await r.json();
      if (!o.ok) error = o.error || 'Could not go on the network.';
      else net = o;
    } catch (e) { error = e.message; }
    busy = false; paint();
  }
  const rotateBoardAccess = () => setBoardAccess(null, true);
  async function setBoardAccess(enabled, rotate = false) {
    try {
      const result = await fetch('__fs/network/edit-access', { method: 'POST', body: JSON.stringify(rotate ? { rotate: true } : { enabled }) });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error);
      net = data;
      paint();
    } catch (error) { ctx.toast(error.message, 'error'); }
  }
  async function setMirror(part) {
    mirror = { ...mirror, ...part };
    paint();
    try { mirror = await (await fetch('__fs/mirror', { method: 'POST', body: JSON.stringify(part) })).json(); } catch {}
    follow.check();
    paint();
  }

  const link = () => {
    const addrs = rankAddresses(net?.lan || []);
    const at = addrs.includes(ip) ? ip : addrs[0];
    if (!at) return null;
    return `http://${at.includes(':') ? `[${at}]` : at}:${net.port}/${net.key ? `?key=${encodeURIComponent(net.key)}` : ''}#/device`;
  };

  function paint() {
    if (!el) return;
    el.innerHTML = '';
    const add = (...kids) => el.append(...kids.filter(Boolean));
    add(h('div', { class: 'sh-head' }, h('b', null, 'Open on device'), h('div', { class: 'grow' }),
      h('button', { class: 'btn icon ghost', title: 'Close (Esc)', 'aria-label': 'Close', html: '&times;', onclick: close })));
    if (!net) { add(h('p', { class: 'muted' }, 'Loading…')); return; }
    if (!net.hosting) {
      add(
        h('p', { class: 'muted' }, 'See the app full screen on a phone or tablet at its real size, following what you show here. Your phone needs to be on the same Wi-Fi as this computer.'),
        h('p', { class: 'dv-warn' }, 'This puts Flowstage on your Wi-Fi: anyone on it who has the access code can open it.'),
        error ? h('p', { class: 'sh-error' }, error) : null,
        h('button', { class: 'btn primary block', disabled: busy, onclick: switchOn }, busy ? 'Starting…' : 'Put it on the Wi-Fi with a code'));
      return;
    }
    const url = link();
    if (!url) { add(h('p', { class: 'sh-error' }, 'This computer has no network address. Join a Wi-Fi network and try again.')); return; }
    const addrs = rankAddresses(net.lan || []);
    add(
      h('div', { class: 'dv-qr', html: qrSvg(url, { title: 'QR code of the device link' }) }),
      h('p', { class: 'muted dv-scan' }, 'Scan with the phone’s camera.'),
      h('div', { class: 'dv-link' },
        h('code', { title: url }, url),
        h('button', { class: 'btn', onclick: async () => { copied = await copyText(url); paint(); setTimeout(() => { copied = false; paint(); }, 1600); } }, copied ? 'Copied' : 'Copy')),
      addrs.length > 1 ? h('div', { class: 'dv-addrs' }, h('span', { class: 'muted' }, 'Address'),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Network address' }, ...addrs.map((a) => h('button', { class: a === (addrs.includes(ip) ? ip : addrs[0]) ? 'on' : '', onclick: () => { ip = a; paint(); } }, a))))
        : h('p', { class: 'muted dv-small' }, `On ${addrs[0]} · code ${net.key || 'none'}`),
      net.needsProxy && !net.appProxy ? h('p', { class: 'dv-warn' }, 'The app’s dev server could not be proxied: start it on the network (e.g. vite --host) for the phone to load it.') : null,
    );
    const editLink = net.editCode ? new URL('/?edit=' + encodeURIComponent(net.editCode) + '#/canvas', url).href : null;
    add(h('div', { class: 'dv-phones' },
      h('label', null, h('input', { type: 'checkbox', checked: !!editLink, 'data-fs': 'allow-board-editing',
        onchange: (e) => setBoardAccess(e.target.checked) }), ' Let guests edit the board'),
      editLink ? h('div', { class: 'dv-link' }, h('code', { title: editLink }, editLink),
        h('button', { class: 'btn', 'data-fs': 'copy-board-edit-link', onclick: async () => {
          if (await copyText(editLink)) ctx.toast('Board edit link copied.');
        } }, 'Copy edit link'),
        h('button', { class: 'btn ghost', 'data-fs': 'new-board-edit-code', title: 'Make a new edit link. The old one stops working right away.', onclick: () => rotateBoardAccess() }, 'New code')) : null,
      editLink ? h('p', { class: 'dv-hint' }, 'This edit link is saved with the project and works every time you share it, until you turn editing off or make a new code.') : null));
    const phones = (ctx.mp?.list() || []).filter(isPhone);
    add(h('div', { class: 'dv-phones' },
      h('b', null, 'Connected'),
      phones.length ? h('ul', null, ...phones.map((p) => h('li', null, h('span', { class: 'mp-dot', style: `background:${p.color}` }), describe(p))))
        : h('p', { class: 'muted' }, 'No device yet. Open the link on the phone.')));
    const drive = mirror.drive;
    add(h('div', { class: 'dv-drive' },
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Who drives' },
        h('button', { class: drive === 'desktop' ? 'on' : '', 'aria-pressed': String(drive === 'desktop'), onclick: () => setMirror({ drive: 'desktop', by: ctx.mp?.id }) }, 'This screen drives'),
        h('button', { class: drive === 'phone' ? 'on' : '', 'aria-pressed': String(drive === 'phone'), onclick: () => setMirror({ drive: 'phone', by: ctx.mp?.id }) }, 'Phone drives')),
      h('small', { class: 'muted' }, drive === 'desktop' ? 'The phone shows the screen or flow step you show here.' : 'This window follows the phone as it is tapped, at its size.')));
    add(h('div', { class: 'dv-notes muted' },
      h('p', null, 'Phone not on this Wi-Fi? Use a tunnel (see Sharing in the docs).'),
      h('p', null, 'Camera, location and clipboard need HTTPS: a tunnel or tailscale serve.')));
  }
  const describe = (p) => { const d = p.state.device; return `${d.label} · ${d.w}×${d.h}`; };

  // ---------- phone drives: this window follows the phone ----------
  const follow = (() => {
    let lastKey = '', sizeKey = '', banner = null;
    function stop() {
      if (ctx.peerDevice) { delete ctx.devices.__phone; ctx.peerDevice = null; sizeKey = ''; if (ctx.route?.name === 'prototype') ctx.remount(); }
      banner?.remove(); banner = null; lastKey = '';
    }
    function check() {
      const me = ctx.mp?.id;
      const on = mirror.drive === 'phone' && (!mirror.by || mirror.by === me);
      const phone = on ? (ctx.mp?.list() || []).filter(isPhone).sort((a, b) => (b.seen || 0) - (a.seen || 0))[0] : null;
      if (!phone) return stop();
      const st = phone.state;
      if (!banner) {
        banner = h('div', { class: 'mp-banner dv-banner' });
        document.body.append(banner);
      }
      banner.replaceChildren(h('span', { class: 'mp-dot', style: `background:${phone.color}` }), `Following ${describe(phone)}`,
        h('button', { class: 'btn ghost', onclick: () => setMirror({ drive: 'desktop' }) }, 'Stop'));
      // The frame takes the phone's size (and its safe areas), in the app the phone shows.
      const d = st.device, surface = st.mp?.shown?.[0] || null;
      const sk = JSON.stringify([d.w, d.h, d.insets, surface]);
      let resized = false;
      if (sk !== sizeKey) {
        sizeKey = sk; resized = true;
        const base = ctx.devices[d.os === 'android' ? 'pixel-9' : d.kind === 'tablet' ? 'ipad-11' : 'iphone-16'] || {};
        ctx.peerDevice = ctx.devices.__phone = { ...base, id: '__phone', label: d.label, w: d.w, h: d.h, kind: d.kind, safeTop: d.insets?.t || 0, safeBottom: d.insets?.b || 0, buttons: [], surface };
      }
      const key = JSON.stringify([st.inner, st.mp]);
      if (key === lastKey && !resized) return;
      lastKey = key;
      // Go where the phone is (its route), rebuilt at its size when that changed; then the app's own state.
      if (resized) { if (st.inner && st.inner !== location.hash) history.replaceState(null, '', st.inner); ctx.remount(); }
      else if (st.inner && st.inner !== location.hash) location.hash = st.inner; // the view follows on hashchange
      if (st.mp) setTimeout(() => ctx.route?.name === 'prototype' && ctx.view?.mpApply?.(st.mp), resized ? 700 : 300);
    }
    return { check, stop };
  })();

  return {
    isOpen, toggle, close,
    onPresence() { follow.check(); if (el) paint(); },
    onMirror(m) { mirror = m; follow.check(); if (el) paint(); },
    async init() { try { mirror = await (await fetch('__fs/mirror', { cache: 'no-store' })).json(); } catch {} },
  };
}

// ---------- the phone: #/device ----------
export function mountDevice(root, ctx, route) {
  const html = document.documentElement;
  html.classList.add('device-mode');
  // The page edge to edge (under the notch and home indicator), and "Add to Home Screen" without the browser bar.
  const added = [];
  const vp = document.querySelector('meta[name=viewport]');
  const vpWas = vp?.getAttribute('content');
  vp?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no');
  for (const [tag, attrs] of [['meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }], ['meta', { name: 'mobile-web-app-capable', content: 'yes' }],
    ['meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' }], ['meta', { name: 'theme-color', content: '#000000' }],
    ['link', { rel: 'manifest', href: '__fs/device.webmanifest', crossorigin: 'use-credentials' }]]) { const e = h(tag, attrs); document.head.append(e); added.push(e); }

  const probe = h('div', { class: 'dv-probe' });
  document.body.append(probe);
  /** This screen as a Flowstage device: its viewport, and the safe areas the app should keep clear of. */
  function realDevice() {
    const cs = getComputedStyle(probe);
    const px = (k) => Math.round(parseFloat(cs[k]) || 0);
    const insets = { t: px('paddingTop'), r: px('paddingRight'), b: px('paddingBottom'), l: px('paddingLeft') };
    const w = innerWidth, hh = innerHeight;
    const ua = navigator.userAgent;
    const os = /Android/.test(ua) ? 'android' : /iPhone/.test(ua) ? 'ios' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ipados' : 'other';
    const kind = Math.min(screen.width || w, screen.height || hh) >= 600 ? 'tablet' : 'phone';
    return { id: '__real', real: true, label: deviceName(ctx.comments.author()), w, h: hh, kind, os, chrome: false, radius: 0, safeTop: insets.t, safeBottom: insets.b, insets };
  }
  ctx.deviceMode = true;
  ctx.realDevice = ctx.devices.__real = realDevice();
  ctx.mpName = () => ctx.realDevice?.label;

  // The inner view writes its route here instead of the address bar (which stays #/device).
  const was = { setHash: ctx.setHash, go: ctx.go };
  let innerHash = '';
  ctx.setHash = (hash) => { innerHash = hash; };
  ctx.go = (hash) => { const r = parse(hash); if (r) show(r); };

  const inner = h('div', { class: 'dv-inner' });
  root.append(inner);
  let cur = null; // { name, arg, q, view }
  let mirror = { drive: 'desktop', by: null };
  let mirrorKnown = false; // nothing is followed until the server says who drives
  let lastKey = '';

  function parse(hash) {
    const raw = String(hash || '').replace(/^#\/?/, '');
    const [p, q] = raw.split('?');
    const parts = p.split('/').filter(Boolean);
    if (!MIRRORED[parts[0]]) return null;
    return { name: parts[0], arg: parts.slice(1).join('/'), q: q || '' };
  }
  /** Mount Prototype or Flow inside the device view, or hand it new params when it is the same one. */
  function show(r) {
    const params = new URLSearchParams(r.q);
    if (r.name === 'prototype') {
      // One app on a phone: the one the screen belongs to (several surfaces sit side by side only on a desktop).
      if (params.get('screen')) { params.delete('apps'); params.set('solo', 'auto'); }
    }
    if (cur && cur.name === r.name && cur.arg === r.arg && cur.view?.onParams) {
      if (cur.q !== params.toString()) { cur.q = params.toString(); cur.view.onParams(params); }
      return;
    }
    cur?.view?.unmount?.();
    inner.innerHTML = '';
    ctx.live.clear();
    ctx.comments?.reset?.(); ctx.design?.reset?.();
    cur = { name: r.name, arg: r.arg, q: params.toString(), view: null };
    cur.view = MIRRORED[r.name](inner, ctx, { name: r.name, arg: r.arg, params });
  }

  /** The desktop to follow: the one that opened the sheet, else the most recent person at this machine. */
  function driver() {
    const list = ctx.mp?.list() || [];
    return list.find((p) => p.id === mirror.by && isDesk(p)) || list.filter(isDesk).sort((a, b) => (b.seen || 0) - (a.seen || 0))[0] || null;
  }
  const keyOf = (p) => JSON.stringify([p.hash, p.hash?.startsWith('#/prototype') ? p.state : null]);
  function followDesk() {
    if (!mirrorKnown || mirror.drive !== 'desktop') return;
    const p = driver();
    if (!p || !p.hash) return;
    const r = parse(p.hash);
    if (!r) return; // Canvas or a grid on the desktop: the phone stays where it is
    const key = keyOf(p);
    if (key === lastKey) return;
    lastKey = key;
    const fresh = !cur || cur.name !== r.name || cur.arg !== r.arg;
    show(r);
    // Where the desktop's app is now (people click around in it): after a fresh mount, once the frame is up.
    if (r.name === 'prototype' && p.state) setTimeout(() => cur?.name === 'prototype' && cur.view?.mpApply?.(p.state), fresh ? 600 : 0);
  }

  // Start: ?screen=<id> opens that screen; otherwise the desktop's place (or the first screen until it shows up).
  const start = route.params.get('screen');
  if (start) show({ name: 'prototype', arg: '', q: `screen=${encodeURIComponent(start)}` });
  const ready = (m) => {
    mirror = m || mirror; mirrorKnown = true; paintHandle();
    // A link to one screen stays on it until the desktop moves.
    const p = start && driver();
    if (p) lastKey = keyOf(p);
    followDesk();
  };
  fetch('__fs/mirror', { cache: 'no-store' }).then((r) => r.json()).then(ready).catch(() => ready(null));
  setTimeout(() => { if (!cur) show({ name: 'prototype', arg: '', q: '' }); followDesk(); }, start ? 0 : 900);
  ctx.mp?.joinNow?.();

  // Rotation and the browser bar coming and going change the size: rebuild at the new one.
  let rt = 0;
  const onResize = () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      const d = realDevice();
      if (d.w === ctx.realDevice.w && d.h === ctx.realDevice.h && JSON.stringify(d.insets) === JSON.stringify(ctx.realDevice.insets)) return;
      ctx.realDevice = ctx.devices.__real = d;
      if (cur) { const r = { name: cur.name, arg: cur.arg, q: innerHash ? (innerHash.split('?')[1] || '') : cur.q }; cur.view?.unmount?.(); cur = null; show(r); lastKey = ''; }
    }, 250);
  };
  addEventListener('resize', onResize);

  // ---------- the handle: a small tab on the right edge; tap it for the menu ----------
  const handle = h('button', { class: 'dv-handle', 'aria-label': 'Flowstage menu', 'aria-haspopup': 'menu' }, h('i'));
  let menuEl = null;
  function closeMenu() { menuEl?.remove(); menuEl = null; }
  function setDrive(drive) {
    mirror = { ...mirror, drive };
    fetch('__fs/mirror', { method: 'POST', body: JSON.stringify({ drive }) }).then((r) => r.json()).then((m) => { mirror = m; paintHandle(); }).catch(() => {});
    paintHandle(); closeMenu();
    if (drive === 'desktop') { lastKey = ''; followDesk(); }
  }
  function openMenu() {
    closeMenu();
    const desk = mirror.drive === 'desktop';
    menuEl = h('div', { class: 'dv-menu', role: 'menu' },
      h('div', { class: 'dv-menu-head' }, h('b', null, ctx.manifest.name || 'Flowstage'), h('small', null, `${ctx.realDevice.label} · ${ctx.realDevice.w}×${ctx.realDevice.h}`)),
      h('button', { role: 'menuitemradio', 'aria-checked': String(desk), class: desk ? 'on' : '', onclick: () => setDrive('desktop') }, 'Follow the desktop'),
      h('button', { role: 'menuitemradio', 'aria-checked': String(!desk), class: !desk ? 'on' : '', onclick: () => setDrive('phone') }, 'This phone drives'),
      h('button', { role: 'menuitem', onclick: () => { closeMenu(); cur?.view?.reload?.(); } }, 'Reload the app'),
      h('button', { role: 'menuitem', onclick: () => { closeMenu(); location.hash = '#/prototype'; } }, 'Leave device view'),
      h('button', { role: 'menuitem', class: 'dv-menu-close', onclick: closeMenu }, 'Close'));
    document.body.append(menuEl);
  }
  function paintHandle() { handle.classList.toggle('phone', mirror.drive === 'phone'); }
  handle.addEventListener('click', () => (menuEl ? closeMenu() : openMenu()));
  document.body.append(handle);

  // Flow captions: a small overlay at the bottom (the flow's own caption element, restyled in device mode).
  return {
    unmount() {
      cur?.view?.unmount?.(); cur = null;
      removeEventListener('resize', onResize);
      handle.remove(); closeMenu(); probe.remove();
      added.forEach((e) => e.remove());
      if (vp && vpWas != null) vp.setAttribute('content', vpWas);
      html.classList.remove('device-mode');
      ctx.setHash = was.setHash; ctx.go = was.go;
      ctx.deviceMode = false; ctx.realDevice = null; ctx.mpName = null;
    },
    reload() { cur?.view?.reload?.(); },
    onTheme(t) { cur?.view?.onTheme?.(t); },
    onTweak(k, v, t) { return cur?.view?.onTweak?.(k, v, t); },
    onParams(p) { const s = p.get('screen'); if (s) show({ name: 'prototype', arg: '', q: `screen=${encodeURIComponent(s)}` }); },
    // Presence: what this phone shows, its size and safe areas (the desktop's sheet lists it; phone drives sizes the frame).
    mpState: () => ({ device: { label: ctx.realDevice.label, w: ctx.realDevice.w, h: ctx.realDevice.h, kind: ctx.realDevice.kind, os: ctx.realDevice.os, insets: ctx.realDevice.insets },
      drive: mirror.drive, inner: innerHash || null, mp: cur?.view?.mpState?.() ?? null }),
    mpApply() {}, // nobody follows a phone through the follow menu; phone drives goes through the sheet
    onPresence() { followDesk(); },
    onMirror(m) { mirror = m; mirrorKnown = true; paintHandle(); if (m.drive === 'desktop') { lastKey = ''; followDesk(); } },
  };
}
