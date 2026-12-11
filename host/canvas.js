// Canvas: every screen as a frozen live frame on a pan/zoom board, notes under each, arrows from touch points.
import { h, md, debounce } from './util.js';
import { createFrame } from './frame.js';
import { mountAppBoard, CV_ICONS } from './canvas-app.js';
import { gridHash } from './grid-core.js';

export function mountCanvas(root, ctx, route) {
  const m = ctx.manifest;
  const cfg = m.canvas || {};
  if (cfg.render === 'app' && cfg.path) return mountAppBoard(root, ctx, route);
  const screens = m.screens || [];
  const byId = new Map(screens.map((s) => [s.id, s]));

  const viewport = h('div', { class: 'cv-viewport' });
  const board = h('div', { class: 'cv-board', 'data-mp-key': 'board' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cv-arrows');
  board.append(svg);
  viewport.append(board);
  root.append(viewport);

  const showArrows = () => ctx.prefs.canvasArrows !== false;
  // "render": "image": pictures taken once by the server instead of a live app per screen (smooth with heavy apps).
  const pictures = cfg.render === 'image';
  let picEpoch = 0;
  const showNotes = () => ctx.prefs.canvasNotes !== false;

  // ---------- layout: sections are rows of screens ----------
  let sections = cfg.sections && cfg.sections.length ? cfg.sections : [{ title: '', screens: screens.map((s) => s.id) }];
  const listed = new Set(sections.flatMap((s) => s.screens || []));
  const rest = screens.filter((s) => !listed.has(s.id));
  if (rest.length && cfg.sections && cfg.sections.length) sections = [...sections, { title: 'Other', screens: rest.map((s) => s.id) }];

  const cards = new Map(); // id -> { el, frame, screen, mounted, holeEl }
  let n = 0;
  for (const sec of sections) {
    const secEl = h('section', { class: 'cv-section' });
    if (sec.title) secEl.append(h('h2', null, sec.title, sec.note ? h('span', { class: 'sub', html: md(sec.note) }) : null));
    const row = h('div', { class: 'cv-row', style: `gap:${cfg.gap ?? 120}px` });
    for (const id of sec.screens || []) {
      const sc = byId.get(id);
      if (!sc) continue;
      n++;
      const d = ctx.device(sc.device);
      const f = createFrame({ device: d, theme: ctx.prefs.theme, bezel: false, interactive: false, readyTimeout: m.app.readyTimeout, onEvent: (fr, msg) => { if (msg.event === 'ready') { resolveArrows(); ctx.comments.paint(); } } });
      f.envExtra = { frozen: cfg.frozen !== false };
      const pic = pictures ? h('div', { class: 'cv-frame cv-pic loading', style: `width:${f.outerW}px;height:${f.outerH}px` }, h('span', { class: 'cv-pic-msg' }, ctx.static ? 'Loading…' : 'Taking a picture…')) : null;
      const frameBox = pic || h('div', { class: 'cv-frame', style: `width:${f.outerW}px;height:${f.outerH}px` }, f.el);
      // Comment pins sit on the screen itself (device px), live or picture.
      const pins = h('div', { class: 'cv-pins', style: `left:${f.screenOffset.x}px;top:${f.screenOffset.y}px;width:${d.w}px;height:${d.h}px` },
        ctx.comments.layer({ w: d.w, h: d.h, device: d.id, key: 'card:' + id, shows: () => id,
          // Named elements: asked of the live frame, or read from the picture's saved rects.
          resolve: (t) => (pictures ? cards.get(id)?.rects?.[t] || null : f.bridge ? f.rpc('rect', { target: t, timeout: 1500 }).then((r) => r && { x: r.x + r.w / 2, y: r.y + r.h / 2 }) : null),
          // What is under a new pin (live frames only; a picture keeps just x,y).
          inspect: (x, y) => (!pictures && f.bridge ? f.rpc('inspect', { x, y }, 1500) : null),
          epoch: () => `${picEpoch}:${pictures ? (cards.get(id)?.rects ? 1 : 0) : f.bridge ? 1 : 0}`,
          anchor: () => ({ view: 'canvas', screen: id }), match: (c) => c.anchor.view !== 'flow' && c.anchor.screen === id }));
      if (!pictures) pins.append(ctx.design.layer(f, { anchor: () => ({ view: 'canvas', screen: id }), name: () => sc.title || sc.id })); // live frames only: a picture has nothing to select
      frameBox.append(pins);
      const card = h('div', { class: 'cv-card', 'data-id': id, style: `width:${f.outerW}px` },
        h('div', { class: 'cv-title' }, h('span', { class: 'n' }, sc.number ?? String(n)), h('b', null, sc.title || sc.id),
          sc.tag ? h('span', { class: 'chip ' + (sc.tagTone || '') }, sc.tag) : null,
          h('span', { class: 'so-slot' }), // its review status (paintSignoff)
          // This screen across tweak values, side by side.
          h('button', { class: 'cv-cover cv-grid', title: 'See this screen across tweak values (state grid)', onclick: (e) => { e.stopPropagation(); ctx.go(gridHash({ screen: id })); } }, 'Grid'),
          // The picture on this project's card in the projects home.
          !ctx.static && !ctx.guest ? (m.cover === id ? h('span', { class: 'cv-cover on', title: "This screen is the project's picture in the projects home" }, 'Cover')
            : h('button', { class: 'cv-cover', title: 'Use this screen as the project\'s picture in the projects home', onclick: async (e) => {
              e.stopPropagation();
              const r = await fetch('__fs/cover', { method: 'POST', body: JSON.stringify({ screen: id }) }).then((x) => x.json()).catch(() => ({}));
              ctx.toast(r.ok ? `“${sc.title || id}” is the cover now` : r.error || 'Could not set the cover', r.ok ? 'info' : 'error');
            } }, 'Set as cover')) : null),
        frameBox,
        sc.notes ? h('div', { class: 'cv-notes', html: md(sc.notes) }) : null);
      // Designing, a click selects layers (on the screen) and never leaves the Canvas.
      card.addEventListener('dblclick', () => ctx.hand || ctx.comments.isPinning() || ctx.design?.isOpen() || ctx.go('#/prototype?screen=' + encodeURIComponent(id) + '&solo=auto'));
      card.addEventListener('click', () => {
        select(id);
        if (ctx.design?.isOpen() && pictures) ctx.toast('This Canvas shows pictures ("render": "image"), so there are no layers to select. Design on the Prototype or Flow tab.', 'info', 6000);
      });
      row.append(card);
      cards.set(id, { el: card, frame: f, screen: sc, mounted: false, pic });
      if (!pictures) ctx.live.add(f);
    }
    secEl.append(row);
    board.append(secEl);
  }
  if (!cards.size) board.append(h('div', { class: 'cv-empty' }, h('b', null, 'No screens yet'), h('p', null, 'Add "screens" to flowstage.json. Each one is a URL that opens the app in one state; the canvas lays them out in rows ("canvas.sections").')));
  board.classList.toggle('no-notes', !showNotes());

  // ---------- pan / zoom ----------
  let z = 1, tx = 40, ty = 40;
  const saved = ctx.prefs.zoom.canvas;
  const p = route.params;
  if (p.has('z')) { z = +p.get('z'); tx = +(p.get('x') || 0); ty = +(p.get('y') || 0); }
  else if (saved) ({ z, tx, ty } = saved);

  function apply() {
    board.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
    zoomLabel.textContent = Math.round(z * 100) + '%';
    ctx.prefs.zoom.canvas = { z, tx, ty }; ctx.savePrefs();
    mountVisible();
    ctx.comments.rescale(); ctx.design.rescale();
  }
  function zoomAt(nz, cx, cy) {
    nz = Math.min(2, Math.max(0.05, nz));
    tx = cx - (cx - tx) * (nz / z); ty = cy - (cy - ty) * (nz / z); z = nz; apply();
  }
  function fit() {
    const W = viewport.clientWidth, H = viewport.clientHeight;
    const bw = board.scrollWidth, bh = board.scrollHeight;
    z = Math.min(1, (W - 80) / bw, (H - 80) / bh);
    tx = (W - bw * z) / 2; ty = Math.max(40, (H - bh * z) / 2); apply();
  }
  function focus(id) {
    const c = cards.get(id); if (!c) return;
    const W = viewport.clientWidth, H = viewport.clientHeight;
    const r = rel(c.el);
    z = Math.min(1, (H - 120) / r.h, (W - 120) / r.w);
    tx = W / 2 - (r.x + r.w / 2) * z; ty = H / 2 - (r.y + r.h / 2) * z; apply();
    select(id);
  }
  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomAt(z * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    else { tx -= e.deltaX; ty -= e.deltaY; apply(); }
  }, { passive: false });
  let drag = null;
  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false, id: e.pointerId };
  });
  viewport.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 3) { drag.moved = true; viewport.classList.add('panning'); viewport.setPointerCapture(drag.id); }
    if (!drag.moved) return;
    tx = drag.tx + dx; ty = drag.ty + dy; apply();
  });
  viewport.addEventListener('pointerup', () => { viewport.classList.remove('panning'); setTimeout(() => (drag = null), 0); });
  viewport.addEventListener('click', (e) => { if (drag && drag.moved) e.stopPropagation(); }, true);

  // ---------- lazy frames ----------
  const mountVisible = debounce(() => {
    const vr = viewport.getBoundingClientRect();
    for (const c of cards.values()) {
      if (c.mounted) continue;
      const r = c.el.getBoundingClientRect();
      if (r.right > vr.left - 200 && r.left < vr.right + 200 && r.bottom > vr.top - 200 && r.top < vr.bottom + 200) {
        c.mounted = true;
        if (pictures) { loadPicture(c); continue; }
        c.frame.load(ctx.url(c.screen.path, c.frame.device, c.screen.tweaks), ctx.env(c.frame.device, { ...c.frame.envExtra, tweaks: { ...ctx.prefs.tweaks, ...(c.screen.tweaks || {}) } }));
      }
    }
  }, 60);

  // ---------- pictures ----------
  // A shared copy has one picture per screen and theme, taken with the default tweaks when it was exported.
  const shotUrl = (sc, ext) => ctx.static
    ? `__fs/shots/${shotName(sc.id, ctx.prefs.theme)}${ext}`
    : `__fs/shot${ext}?screen=${encodeURIComponent(sc.id)}&theme=${encodeURIComponent(ctx.prefs.theme)}`
      + `&tweaks=${encodeURIComponent(JSON.stringify(ctx.prefs.tweaks || {}))}&v=${picEpoch}`;
  function loadPicture(c) {
    const img = new Image(c.frame.outerW, c.frame.outerH);
    img.className = 'cv-pic-img';
    img.draggable = false;
    img.onload = async () => {
      c.pic.classList.remove('loading', 'failed');
      c.pic.querySelectorAll(':scope > :not(.cv-pins)').forEach((x) => x.remove()); // the old picture stays until the new one is in
      c.pic.prepend(img);
      try {
        const info = await (await fetch(shotUrl(c.screen, '.json'))).json();
        // Flow targets, plus every name on the screen (pins and agents point at any of them).
        c.rects = { ...Object.fromEntries((info.targets || []).map((t) => [t.name, { x: t.x, y: t.y }])), ...(info.rects || {}) };
        ctx.comments.paint();
        (c.screen.links || []).forEach((l, i) => { const r = typeof l.target === 'string' && info.rects?.[l.target]; if (r) resolved.set(`${c.screen.id}>${l.to}#${i}`, r); });
      } catch {}
      drawArrows();
    };
    img.onerror = () => {
      c.pic.classList.remove('loading'); c.pic.classList.add('failed');
      c.pic.querySelectorAll(':scope > :not(.cv-pins)').forEach((x) => x.remove());
      c.pic.prepend(h('span', { class: 'cv-pic-msg' }, ctx.static ? 'No picture of this screen. Double-click to open it live.' : 'Could not take a picture. Retake, or open it in Prototype.'));
    };
    img.src = shotUrl(c.screen, '.png');
  }

  // ---------- arrows ----------
  function rel(el) {
    const b = board.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z };
  }
  const resolved = new Map(); // "from>to#i" -> {x,y} device px
  const resolveArrows = debounce(async () => {
    for (const [id, c] of cards) {
      for (const [i, l] of (c.screen.links || []).entries()) {
        const key = `${id}>${l.to}#${i}`;
        if (resolved.has(key) || l.target == null || typeof l.target === 'object' || !c.frame.bridge) continue;
        try {
          const r = await c.frame.rpc('rect', { target: l.target, timeout: 1500 });
          if (r) resolved.set(key, { x: r.x + r.w / 2, y: r.y + r.h / 2 });
        } catch {}
      }
    }
    drawArrows();
  }, 200);

  function drawArrows() {
    svg.innerHTML = '';
    if (!showArrows()) return;
    const NS = 'http://www.w3.org/2000/svg';
    const bw = board.scrollWidth, bh = board.scrollHeight;
    svg.setAttribute('width', bw); svg.setAttribute('height', bh);
    svg.innerHTML = `<defs><marker id="cv-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--arrow)"/></marker></defs>`;
    for (const [id, c] of cards) {
      const fr = rel(c.el.querySelector('.cv-frame'));
      (c.screen.links || []).forEach((l, i) => {
        const t = cards.get(l.to);
        if (!t) return;
        const tr = rel(t.el.querySelector('.cv-frame'));
        const off = c.frame.screenOffset;
        const pt = l.at || (l.target && typeof l.target === 'object' ? l.target : null) || resolved.get(`${id}>${l.to}#${i}`);
        const sx = pt ? fr.x + off.x + pt.x : fr.x + fr.w;
        const sy = pt ? fr.y + off.y + pt.y : fr.y + fr.h / 2;
        // Enter the target from the side facing the start.
        let ex, ey, dir;
        if (tr.x > fr.x + fr.w - 10) { ex = tr.x; ey = clamp(sy, tr.y + 60, tr.y + tr.h - 60); dir = 'h'; }
        else if (tr.x + tr.w < fr.x + 10) { ex = tr.x + tr.w; ey = clamp(sy, tr.y + 60, tr.y + tr.h - 60); dir = 'h'; }
        else if (tr.y > fr.y) { ex = tr.x + tr.w / 2; ey = tr.y - 34; dir = 'v'; }
        else { ex = tr.x + tr.w / 2; ey = tr.y + tr.h + 10; dir = 'v'; }
        const k = Math.max(60, Math.abs(ex - sx) * 0.45);
        const d = dir === 'h'
          ? `M${sx},${sy} C${sx + (ex > sx ? k : -k)},${sy} ${ex - (ex > sx ? k : -k)},${ey} ${ex},${ey}`
          : `M${sx},${sy} C${sx},${sy + (ey > sy ? k : -k)} ${ex},${ey - (ey > sy ? k : -k)} ${ex},${ey}`;
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', d); path.setAttribute('class', 'cv-arrow' + (l.style ? ' ' + l.style : ''));
        path.setAttribute('marker-end', 'url(#cv-head)');
        svg.append(path);
        if (pt) {
          const dot = document.createElementNS(NS, 'circle');
          dot.setAttribute('cx', sx); dot.setAttribute('cy', sy); dot.setAttribute('r', 14); dot.setAttribute('class', 'cv-hot');
          svg.append(dot);
        }
        if (l.label) {
          // In the gap between the two screens, not on top of either.
          const gapX = dir === 'h' ? (ex > sx ? (fr.x + fr.w + ex) / 2 : (fr.x + ex) / 2) : (sx + ex) / 2;
          const mx = gapX, my = dir === 'h' ? ey - 22 : (sy + ey) / 2;
          const g = document.createElementNS(NS, 'g');
          g.innerHTML = `<foreignObject x="${mx - 110}" y="${my - 16}" width="220" height="40"><div xmlns="http://www.w3.org/1999/xhtml" class="cv-label"><span>${l.label.replace(/</g, '&lt;')}</span></div></foreignObject>`;
          svg.append(g);
        }
      });
    }
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- select ----------
  let sel = null;
  function select(id) {
    if (sel) cards.get(sel)?.el.classList.remove('sel');
    sel = id; cards.get(id)?.el.classList.add('sel');
  }

  // ---------- review status: a pill on each card, the summary in the tool bar narrows the board to one status ----------
  const soSummary = h('span', { class: 'so-slot so-tools' });
  function paintSignoff() {
    if (!ctx.signoff) return;
    for (const [id, c] of cards) {
      c.el.querySelector('.cv-title > .so-slot')?.replaceChildren(ctx.signoff.pill('screen', id));
      c.el.classList.toggle('so-dim', !ctx.signoff.matches('screen', id));
    }
    const sum = ctx.signoff.summary('screen');
    soSummary.replaceChildren(...(sum ? [sum] : []));
    soSummary.hidden = !sum;
  }

  // ---------- toolbar ----------
  const zoomLabel = h('span', { class: 'zl' });
  const tgl = (label, key, icon) => h('button', { class: 'tb-btn' + (ctx.prefs[key] !== false ? ' on' : ''), 'data-tb': label, 'aria-label': label, onclick: (e) => {
    ctx.prefs[key] = ctx.prefs[key] === false; ctx.savePrefs();
    e.currentTarget.classList.toggle('on', ctx.prefs[key] !== false);
    e.currentTarget.setAttribute('aria-pressed', String(ctx.prefs[key] !== false));
    board.classList.toggle('no-notes', !showNotes());
    requestAnimationFrame(drawArrows);
  }, html: icon, 'aria-pressed': String(ctx.prefs[key] !== false) });
  // Two floating pieces, so neither runs into the tool bar in the middle: zoom (bottom left), view options (bottom right).
  root.append(
    h('div', { class: 'cv-tools' },
      h('button', { class: 'btn icon ghost', title: 'Zoom out (-)', onclick: () => zoomAt(z / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2) }, '−'),
      zoomLabel,
      h('button', { class: 'btn icon ghost', title: 'Zoom in (+)', onclick: () => zoomAt(z * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2) }, '+'),
      h('button', { class: 'btn ghost', title: 'Fit everything (F)', onclick: fit }, 'Fit')),
    h('div', { class: 'cv-tools cv-view' },
      tgl('Arrows', 'canvasArrows', CV_ICONS.arrows), tgl('Notes', 'canvasNotes', CV_ICONS.notes),
      pictures && !ctx.static && !ctx.guest ? h('button', { class: 'tb-btn', 'data-tb': 'Retake pictures', 'aria-label': 'Retake pictures', html: CV_ICONS.retake, onclick: () => fetch('__fs/shots/clear', { method: 'POST' }) }) : null,
      h('span', { class: 'sep' }),
      soSummary,
      h('span', { class: 'muted cv-hint', title: 'Double-click a screen to open it in Prototype' }, `${cards.size} screens`),
      h('span', { class: 'muted cv-hint-ds' }, `${cards.size} screens · click a layer to design it`)));

  paintSignoff();
  apply();
  requestAnimationFrame(() => {
    if (p.has('focus')) focus(p.get('focus'));
    else if (!p.has('z') && !saved) fit();
    drawArrows();
    mountVisible();
  });
  // Notes and fonts settle after first paint; arrows follow layout.
  const ro = new ResizeObserver(debounce(drawArrows, 100));
  ro.observe(board);

  const reloadAll = () => { resolved.clear(); picEpoch++; for (const c of cards.values()) { c.mounted = false; } mountVisible(); };

  return {
    unmount() { ro.disconnect(); for (const c of cards.values()) c.frame.destroy(); },
    reload: reloadAll,
    onTheme(theme) { for (const c of cards.values()) c.frame.setTheme(theme); reloadAll(); },
    onShots: reloadAll,
    onComments: paintSignoff,
    onTweak() { reloadAll(); },
    onKey(e) {
      if (e.key === 'f' || e.key === 'F') fit();
      else if (e.key === '-') zoomAt(z / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2);
      else if (e.key === '=' || e.key === '+') zoomAt(z * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2);
    },
    onParams(q) { if (q.get('focus')) focus(q.get('focus')); },
    /** The screen picked on the board (a tweak request says which screen was showing). */
    selected: () => sel,
    // Multiplayer: the camera as the board point in the middle of the window, and the zoom.
    mpState: () => ({ cx: Math.round((viewport.clientWidth / 2 - tx) / z), cy: Math.round((viewport.clientHeight / 2 - ty) / z), z: Math.round(z * 1000) / 1000 }),
    mpApply(s) { if (!s || s.z == null) return; z = s.z; tx = viewport.clientWidth / 2 - s.cx * z; ty = viewport.clientHeight / 2 - s.cy * z; apply(); },
  };
}

/** The file name of a screen's picture in a shared copy (flowstage export writes the same). */
export const shotName = (id, theme) => `${String(id).replace(/[^\w-]/g, '_')}.${String(theme).replace(/[^\w-]/g, '_')}`;
