// A Board | List switch for the Tokens, Components and Docs pages, unless the pageBoard tweak explicitly disables Board.
//   Board  (the default) every section at once on an infinite board, like Canvas: drag the background (or scroll) to pan, pinch or
//          ⌘/Ctrl-scroll to zoom at the pointer. No header: Canvas's bottom-left bar has the zoom, Fit, Tidy up, Snap and Restore,
//          and Layers mirrors the page switch.
//   List   the page as it always was: the sidebar's sections, one at a time, with its header.
// The pages share one shape (.tk-view > .tk-body > nav + .tk-main + detail), so the layout is a data attribute and styles.css
// does the rest; in Board the .tk-body is the viewport and .tk-main the board layer that is moved and scaled.
// A page that must paint differently (Tokens shows one category unless asked for all) asks `all()`.
import { h } from './util.js';

const MODES = [['board', 'Board'], ['list', 'List']];
export const COMPONENT_MODES = [['board','Board'],['grid','Grid'],['list','List']];
const MIN_Z = 0.1, MAX_Z = 2, PAD = 64;
const live = new Set(); // WeakRefs, so a page that is gone costs nothing
const clamp = (z) => Math.max(MIN_Z, Math.min(MAX_Z, z));

/** The tweak changed: every page repaints its layout. */
export function refreshPageLayouts() {
  for (const ref of live) { const p = ref.deref(); if (p) p.sync(); else live.delete(ref); }
}

/**
 * capture() runs before the layout changes. change() can repaint and return the item to keep in view.
 * Returns { el: the switch, mode(), all(), sync() }.
 */
export function pageLayout(ctx, el, { capture, change, onViewChange, navigateView } = {}) {
  const modes = navigateView ? COMPONENT_MODES : MODES;
  const enabled = () => ctx.prefs.tweaks?.pageBoard !== false;
  // The board is the default; List is the other way to read the page. (A saved 'grid' from before is the board now.)
  const mode = () => (!enabled() || (!navigateView && ctx.prefs.pageLayout === 'list') ? 'list' : 'board');
  const set = (next) => {
    if (navigateView) return navigateView(next);
    ctx.prefs.pageLayout = next; ctx.savePrefs(); sync();
    seg.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  };
  const body = () => el.querySelector(':scope > .tk-body');
  const main = () => body()?.querySelector(':scope > .tk-main');

  // The board's view: where its top-left sits in the viewport, and the scale. Kept for the life of the page.
  const view = { x: PAD, y: PAD, z: 1 };
  const paintView = () => {
    el.style.setProperty('--pgl-x', view.x + 'px');
    el.style.setProperty('--pgl-y', view.y + 'px');
    el.style.setProperty('--pgl-z', String(view.z));
    ctx.onBoardZoom?.(view.z);
    onViewChange?.();
    // Comment pins keep their on-screen size at any zoom.
    if (!paintView.queued) { paintView.queued = true; requestAnimationFrame(() => { paintView.queued = false; ctx.comments?.rescale?.(); }); }
  };
  /** Zoom to `z` keeping the board point under (cx, cy) (viewport pixels) where it is. */
  function zoomAt(z, cx, cy) {
    const next = clamp(z), k = next / view.z;
    view.x = cx - (cx - view.x) * k; view.y = cy - (cy - view.y) * k; view.z = next;
    paintView();
  }
  function zoomBy(f) { const b = body(); if (b) zoomAt(view.z * f, b.clientWidth / 2, b.clientHeight / 2); }
  /** Everything on screen, centred, never larger than 100%. */
  function fit() {
    const b = body(), m = main();
    if (!onBoard() || !b || !m) return;
    if (!m.querySelector(':scope > :not(.cm-layer)')) return;
    arrange();
    const w = m.offsetWidth, hgt = m.offsetHeight;
    if (!w || !hgt || !b.clientWidth) { fitted = false; whenSized(b); return; } // hidden or not laid out yet
    // The board runs under the docks, the floating header and the bottom toolbar: fit into what they leave free.
    const root = getComputedStyle(document.documentElement);
    const dockL = parseFloat(root.getPropertyValue('--dock-l')) || 0, dockW = parseFloat(root.getPropertyValue('--dock-w')) || 0;
    // No header on the board: start below the app's top bar, and leave the bottom toolbar and the icon dock clear.
    const L = dockL + PAD, R = dockW + PAD, T = 118, B = 96;
    const availW = Math.max(200, b.clientWidth - L - R), availH = Math.max(120, b.clientHeight - T - B);
    // Fit the width; shrink for height only down to a size you can still read (pan down for the rest).
    const z = clamp(Math.min(1, availW / w, Math.max(availH / hgt, 0.3)));
    fitted = true;
    view.z = z; view.x = Math.round(L + (availW - w * z) / 2); view.y = T;
    paintView();
  }

  // ---------- the controls ----------
  // Keep the same buttons mounted for keyboard focus, even when a view rebuilds its header.
  const ICON = (d) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    grid: ICON('<rect x="2" y="2" width="4.7" height="4.7" rx=".8"/><rect x="9.3" y="2" width="4.7" height="4.7" rx=".8"/><rect x="2" y="9.3" width="4.7" height="4.7" rx=".8"/><rect x="9.3" y="9.3" width="4.7" height="4.7" rx=".8"/>'),
    board: ICON('<path d="M1 2.5h14M2.5 2.5v7.2a.8.8 0 0 0 .8.8h9.4a.8.8 0 0 0 .8-.8V2.5M8 1v1.5M8 10.5v1.7M5 14.5l3-2.3 3 2.3"/>'),
    list: ICON('<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.8" cy="4" r=".7"/><circle cx="2.8" cy="8" r=".7"/><circle cx="2.8" cy="12" r=".7"/>'),
  };
  const seg = h('div', { class: 'seg pgl-seg', role: 'group', 'aria-label': 'Page layout' },
    ...modes.map(([k, text]) => h('button', { type: 'button', 'data-layout': k, 'data-fs': 'layout-' + k, onclick: () => set(k) }, h('span', { html: ICONS[k] }), text)));
  const root = h('div', { class: 'pgl-switch', hidden: true }, seg);
  el.prepend(root);
  seg.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.stopPropagation(); // Leave native button activation intact, without Canvas shortcuts.
      return;
    }
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const current=modes.findIndex(([key])=>key===mode());
    const step=event.key==='ArrowLeft' ? -1 : 1;
    set(modes[Math.max(0,Math.min(modes.length-1,current+step))][0]);
  });
  /** A fresh Board | List toggle (two icon buttons with the toolbar's hover tooltips) for a panel header; each call makes its own. */
  function viewToggle(current=mode()) {
    if (!enabled()) return null;
    const wrap = h('div', { class: 'pgl-vt', role: 'group', 'aria-label': 'View' },
      ...modes.map(([k, text]) => h('button', { type: 'button', class: 'pgl-vt-btn', 'data-tb': text, 'data-tbk': '', 'data-pgl': 'view-' + k, 'aria-label': text + ' view', 'aria-pressed': String(current === k), onclick: () => set(k), html: ICONS[k] })));
    return wrap;
  }


  /** Fit as soon as the board has a size (a page opens hidden, and a section can paint a moment late). */
  let sizing = null;
  function whenSized(b) {
    if (sizing) return;
    sizing = new ResizeObserver(() => { if (!onBoard()) return; const m = main(); if (b.clientWidth && m?.offsetWidth) { sizing.disconnect(); sizing = null; fitted = true; fit(); } });
    sizing.observe(b); if (main()) sizing.observe(main());
  }

  // ---------- frames: move and stretch (Board only) ----------
  // The board lays its sections out in a grid the first time. After that every top-level frame can be dragged by its title and
  // stretched from its right edge, bottom edge or corner; where you put it is remembered per page kind. A collection inside a
  // section (Colours: Primitives, Semantic) can be stretched but not moved. "Reset" goes back to the grid.
  const kind = el.classList.contains('cp-view') ? 'components' : el.classList.contains('dc-view') ? 'docs' : 'tokens';
  const store = () => ((ctx.prefs.pageSizes ||= {})[kind] ||= {});
  const frameKey = (f) => f.dataset.doc ? 'doc:' + f.dataset.doc : f.id || null;
  const rec = (key) => { const r = store()[key]; return typeof r === 'number' ? (store()[key] = { w: r }) : r || null; };
  // Earlier boards used an index-based DOM id for documents. Keep those positions until moved.
  const frameRecord = (f) => rec(frameKey(f)) || (f.dataset.doc && rec(f.id));
  const setRec = (key, patch) => { store()[key] = { ...(rec(key) || {}), ...patch }; ctx.savePrefs(); };
  const MIN_W = 320, MIN_H = 120, MAX = 8000;
  const topFrames = () => [...(main()?.querySelectorAll(':scope > .tk-section, :scope > .dc-card') || [])];
  const isCollection = (f) => f.classList.contains('tk-collection');
  let zTop = 5;

  /** Set a frame's width: a collection sets its column of the Colours grid; Colours splits its width over both columns. */
  function setWidth(f, w) {
    if (isCollection(f)) {
      const i = [...f.parentElement.children].filter((c) => c.classList.contains('tk-collection')).indexOf(f);
      if (w == null) f.parentElement.style.removeProperty('--c' + (i + 1)); else f.parentElement.style.setProperty('--c' + (i + 1), w + 'px');
    } else if (f.id === 'tk-sec-color') {
      const half = w == null ? null : Math.round((w - 40 - 24) / 2) + 'px'; // padding both sides + the gap between the two collections
      for (const v of ['--c1', '--c2']) if (half == null) f.style.removeProperty(v); else f.style.setProperty(v, half);
    } else if (w == null) f.style.removeProperty('--w'); else f.style.setProperty('--w', w + 'px');
  }
  function setHeight(f, h) {
    if (h == null) { f.style.removeProperty('--h'); delete f.dataset.h; } else { f.style.setProperty('--h', h + 'px'); f.dataset.h = '1'; }
  }
  function applyRecord(f) {
    const r = frameRecord(f);
    setWidth(f, r?.w ?? null);
    if (!isCollection(f)) setHeight(f, r?.h ?? null);
  }
  /** The board is as big as the frames on it, so Fit, the comment layer and the scroll all know its size. */
  function bounds() {
    const m = main();
    if (!m || !m.classList.contains('arranged')) return;
    let right = 0, bottom = 0;
    for (const f of topFrames()) { right = Math.max(right, (parseFloat(f.style.left) || 0) + f.offsetWidth); bottom = Math.max(bottom, (parseFloat(f.style.top) || 0) + f.offsetHeight); }
    m.style.width = right + 'px'; m.style.height = bottom + 'px';
  }
  /** Lay the frames out: sizes first, then where each would sit in the grid, then everything free at those places (or where it was put). */
  function arrange() {
    const m = main();
    if (!m || !onBoard()) return;
    m.classList.remove('arranged');
    m.style.width = m.style.height = '';
    const frames = topFrames();
    if (!frames.length) return;
    el.style.setProperty('--pgl-cols', String(Math.min(3, frames.length)));
    for (const f of frames) { f.style.left = f.style.top = ''; applyRecord(f); }
    for (const c of m.querySelectorAll('.tk-collection')) applyRecord(c);
    const natural = frames.map((f) => [f, f.offsetLeft, f.offsetTop]);
    m.classList.add('arranged');
    for (const [f, x, y] of natural) {
      const r = frameRecord(f);
      f.style.left = (r?.x ?? x) + 'px'; f.style.top = (r?.y ?? y) + 'px';
    }
    bounds();
    decorate();
  }
  function clearArrange() {
    const m = main();
    if (!m) return;
    m.classList.remove('arranged');
    m.style.width = m.style.height = '';
    for (const f of topFrames()) { f.style.left = f.style.top = ''; f.style.removeProperty('--w'); setHeight(f, null); }
  }
  /** Tidy up: keep the order the frames are in (top to bottom, left to right) and lay them out in neat rows with the board's gaps. */
  function tidy() {
    const m = main();
    if (!m || !onBoard()) return;
    const items = topFrames().map((f) => ({ f, key: frameKey(f), l: parseFloat(f.style.left) || 0, t: parseFloat(f.style.top) || 0, w: f.offsetWidth, h: f.offsetHeight }));
    if (!items.length) return;
    items.sort((a, b) => a.t - b.t || a.l - b.l);
    // A row is the frames whose tops are close; within it, left to right.
    const rows = [];
    for (const it of items) { const row = rows.at(-1); if (row && it.t - row.top < Math.min(60, it.h / 2)) row.items.push(it); else rows.push({ top: it.t, items: [it] }); }
    const limit = Math.max(1328, ...items.map((it) => it.l + it.w)); // as wide as the board already is
    let x = 0, y = 0, rowH = 0;
    for (const row of rows) for (const it of row.items.sort((a, b) => a.l - b.l)) {
      if (x > 0 && x + it.w > limit) { x = 0; y += rowH + GAP_Y; rowH = 0; }
      it.f.style.left = x + 'px'; it.f.style.top = y + 'px';
      setRec(it.key, { x, y });
      x += it.w + GAP_X; rowH = Math.max(rowH, it.h);
    }
    bounds();
  }
  function resetLayout() {
    ctx.prefs.pageSizes = { ...(ctx.prefs.pageSizes || {}), [kind]: {} };
    ctx.savePrefs();
    const m = main();
    if (m) for (const f of m.querySelectorAll('.tk-section, .dc-card, .tk-collection')) { setWidth(f, null); if (!isCollection(f)) setHeight(f, null); }
    arrange();
    fit();
  }

  // ---------- snapping ----------
  // A frame snaps to the others' edges and centres, and to the board's usual gap beside them; with nothing near, to an 8px grid.
  // The Snap button turns it off (free placement); holding ⌘/Ctrl while dragging skips it for that drag, like Canvas.
  const GAP_X = 48, GAP_Y = 56, GRID = 8, SNAP_PX = 8;
  const snapOn = () => ctx.prefs.pageSnap !== false;
  const snapping = (ev) => snapOn() && !(ev && (ev.metaKey || ev.ctrlKey));
  const rectOf = (f) => { const l = parseFloat(f.style.left) || 0, t = parseFloat(f.style.top) || 0; return { l, t, r: l + f.offsetWidth, b: t + f.offsetHeight, w: f.offsetWidth, h: f.offsetHeight }; };
  const others = (f) => topFrames().filter((o) => o !== f).map(rectOf);
  let guides = null;
  function showGuides(list) {
    const m = main();
    if (!m) return;
    guides ||= [];
    while (guides.length < list.length) { const g = h('div', { class: 'pgl-guide' }); m.append(g); guides.push(g); }
    guides.forEach((g, i) => {
      const d = list[i];
      g.hidden = !d;
      if (!d) return;
      g.className = 'pgl-guide ' + d.axis;
      if (d.axis === 'v') Object.assign(g.style, { left: d.at + 'px', top: d.from + 'px', height: d.to - d.from + 'px', width: '', });
      else Object.assign(g.style, { top: d.at + 'px', left: d.from + 'px', width: d.to - d.from + 'px', height: '' });
    });
  }
  const hideGuides = () => guides?.forEach((g) => { g.hidden = true; });
  /**
   * Snap one edge. `me`: { start, size } on this axis; candidates are positions for the start edge, each with the coordinate to
   * draw a guide at. Returns { start, at } or null when nothing is near.
   */
  function snapStart(me, cands, thr) {
    let best = null;
    for (const c of cands) { const d = Math.abs(c.start - me.start); if (d <= thr && (!best || d < best.d)) best = { ...c, d }; }
    return best;
  }
  /** Where a moved frame lands: x, y and the guides to draw. */
  function snapMove(f, x, y, thr) {
    const me = rectOf(f), o = others(f), guideList = [];
    const w = me.w, hh = me.h;
    const cx = [], cy = [];
    for (const r of o) {
      cx.push({ start: r.l, at: r.l, near: r }, { start: r.r - w, at: r.r, near: r }, { start: r.l + r.w / 2 - w / 2, at: r.l + r.w / 2, near: r },
        { start: r.r + GAP_X, at: r.r, near: r }, { start: r.l - GAP_X - w, at: r.l, near: r });
      cy.push({ start: r.t, at: r.t, near: r }, { start: r.b - hh, at: r.b, near: r }, { start: r.t + r.h / 2 - hh / 2, at: r.t + r.h / 2, near: r },
        { start: r.b + GAP_Y, at: r.b, near: r }, { start: r.t - GAP_Y - hh, at: r.t, near: r });
    }
    const sx = snapStart({ start: x }, cx, thr), sy = snapStart({ start: y }, cy, thr);
    const nx = Math.max(0, sx ? sx.start : Math.round(x / GRID) * GRID), ny = Math.max(0, sy ? sy.start : Math.round(y / GRID) * GRID);
    if (sx) guideList.push({ axis: 'v', at: sx.at, from: Math.min(ny, sx.near.t), to: Math.max(ny + hh, sx.near.b) });
    if (sy) guideList.push({ axis: 'h', at: sy.at, from: Math.min(nx, sy.near.l), to: Math.max(nx + w, sy.near.r) });
    showGuides(guideList);
    return [Math.round(nx), Math.round(ny)];
  }
  /** Where a stretched edge lands: the length along one axis (the frame's start stays put). */
  function snapSize(f, axis, len, thr) {
    const me = rectOf(f), o = others(f), start = axis === 'x' ? me.l : me.t, gap = axis === 'x' ? GAP_X : GAP_Y;
    const cands = [];
    for (const r of o) {
      const lo = axis === 'x' ? r.l : r.t, hi = axis === 'x' ? r.r : r.b, size = axis === 'x' ? r.w : r.h;
      cands.push({ start: hi - start, at: hi, near: r }, { start: lo - gap - start, at: lo, near: r }, { start: size, at: start + size, near: r }, { start: lo - start, at: lo, near: r });
    }
    const s = snapStart({ start: len }, cands, thr);
    if (!s) { showGuides([]); return Math.round(len / GRID) * GRID; }
    showGuides([axis === 'x' ? { axis: 'v', at: s.at, from: Math.min(me.t, s.near.t), to: Math.max(me.b, s.near.b) } : { axis: 'h', at: s.at, from: Math.min(me.l, s.near.l), to: Math.max(me.r, s.near.r) }]);
    return Math.round(s.start);
  }

  /** A drag that changes a frame: pointer capture on the grip or title, coordinates divided by the board's zoom. */
  function dragFrame(handle, e, f, move, done) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    try { handle.setPointerCapture(e.pointerId); } catch {}
    f.style.zIndex = String(++zTop);
    const onMove = (ev) => move((ev.clientX - x0) / view.z, (ev.clientY - y0) / view.z, ev);
    const onUp = () => { hideGuides(); handle.removeEventListener('pointermove', onMove); handle.removeEventListener('pointerup', onUp); handle.removeEventListener('pointercancel', onUp); done(); };
    handle.addEventListener('pointermove', onMove); handle.addEventListener('pointerup', onUp); handle.addEventListener('pointercancel', onUp);
  }
  const pinning = () => ctx.comments?.isPinning?.();

  function grip(f, edge) {
    const key = frameKey(f);
    const g = h('div', { class: 'pgl-grip ' + edge, role: 'separator', title: edge === 'e' ? 'Drag to widen · double-click to reset' : edge === 's' ? 'Drag to make taller · double-click to reset' : 'Drag to resize · double-click to reset' });
    g.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || pinning()) return;
      const r0 = f.getBoundingClientRect(), w0 = r0.width / view.z, h0 = r0.height / view.z;
      let w = Math.round(w0), hh = Math.round(h0);
      f.classList.add('stretching');
      dragFrame(g, e, f, (dx, dy, ev) => {
        const snap = snapping(ev) && !isCollection(f) && f.id !== 'tk-sec-color', thr = SNAP_PX / view.z;
        if (edge !== 's') { w = Math.round(Math.max(MIN_W, Math.min(MAX, w0 + dx))); if (snap) w = Math.max(MIN_W, snapSize(f, 'x', w, thr)); setWidth(f, w); }
        if (edge !== 'e' && !isCollection(f)) { hh = Math.round(Math.max(MIN_H, Math.min(MAX, h0 + dy))); if (snap) hh = Math.max(MIN_H, snapSize(f, 'y', hh, thr)); setHeight(f, hh); }
        if (!snap) hideGuides();
        f.dataset.size = `${w} × ${Math.round(f.getBoundingClientRect().height / view.z)}`;
        bounds();
      }, () => {
        f.classList.remove('stretching'); delete f.dataset.size;
        setRec(key, { ...(edge !== 's' ? { w } : {}), ...(edge !== 'e' && !isCollection(f) ? { h: hh } : {}) });
        bounds();
      });
    });
    g.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const r = { ...(rec(key) || {}) };
      if (edge !== 's') delete r.w;
      if (edge !== 'e') delete r.h;
      store()[key] = r; ctx.savePrefs();
      if (edge !== 's') setWidth(f, null);
      if (edge !== 'e' && !isCollection(f)) setHeight(f, null);
      bounds();
    });
    return g;
  }
  function decorate() {
    const m = main();
    if (!m || !onBoard()) return;
    for (const f of m.querySelectorAll(':scope > .tk-section, :scope > .dc-card, .tk-collection')) {
      const key = frameKey(f);
      if (!key || f.querySelector(':scope > .pgl-grip')) continue;
      f.append(grip(f, 'e'));
      if (!isCollection(f)) { f.append(grip(f, 's'), grip(f, 'se')); }
      if (isCollection(f)) continue;
      // The title is the handle that moves the whole frame.
      const head = f.querySelector(':scope > h2, :scope > .dc-card-head');
      if (!head) continue;
      head.classList.add('pgl-move');
      head.addEventListener('pointerdown', (e) => {
        if (!onBoard() || e.button !== 0 || pinning() || e.target.closest('button, a, input, select, textarea')) return;
        const l0 = parseFloat(f.style.left) || 0, t0 = parseFloat(f.style.top) || 0;
        let x = l0, y = t0;
        f.classList.add('moving');
        dragFrame(head, e, f, (dx, dy, ev) => { x = Math.round(l0 + dx); y = Math.round(t0 + dy); if (snapping(ev)) [x, y] = snapMove(f, x, y, SNAP_PX / view.z); else { x = Math.max(0, x); y = Math.max(0, y); hideGuides(); } f.style.left = x + 'px'; f.style.top = y + 'px'; bounds(); }, () => { f.classList.remove('moving'); setRec(key, { x, y }); bounds(); });
      });
    }
  }
  let sections = null;
  function watchSections() {
    const m = main();
    if (!m || sections?.target === m) return;
    sections?.obs.disconnect(); sections?.size.disconnect();
    // Guides and the comment layer come and go on the board without moving any frame: only real frames re-lay it out.
    const quiet = (n) => n.nodeType !== 1 || n.classList.contains('pgl-guide') || n.classList.contains('cm-layer');
    const obs = new MutationObserver((muts) => {
      if (muts.every((mu) => [...mu.addedNodes, ...mu.removedNodes].every(quiet))) return;
      arrange();
      if (onBoard() && !fitted) requestAnimationFrame(fit);
    });
    obs.observe(m, { childList: true });
    // A frame's height follows its content (a filter, a theme): keep the board's size in step.
    const size = new ResizeObserver(() => bounds());
    for (const f of topFrames()) size.observe(f);
    sections = { obs, size, target: m };
  }

  // ---------- pan and zoom (Board only) ----------
  let wired = null, drag = null;
  const onBoard = () => mode() === 'board';
  const interactive = (t) => t.closest('.pgl-grip, .pgl-move, .tk-section, .dc-card, .cp-card, .tk-detail, .tk-tray-slot, button, a, input, select, textarea, summary');
  function wire(b) {
    if (wired === b) return;
    wired = b;
    b.addEventListener('wheel', (e) => {
      if (!onBoard() || e.target.closest('.tk-detail')) return;
      e.preventDefault();
      const r = b.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(view.z * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else { view.x -= e.deltaX; view.y -= e.deltaY; paintView(); }
    }, { passive: false });
    b.addEventListener('pointerdown', (e) => {
      if (!onBoard() || ctx.comments?.isPinning?.() || (e.button !== 0 && e.button !== 1) || (e.button === 0 && interactive(e.target))) return;
      drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, id: e.pointerId };
      b.setPointerCapture(e.pointerId);
      b.classList.add('panning');
    });
    b.addEventListener('pointermove', (e) => {
      if (!drag) return;
      view.x = drag.vx + e.clientX - drag.x; view.y = drag.vy + e.clientY - drag.y; paintView();
    });
    const end = () => { if (!drag) return; drag = null; b.classList.remove('panning'); };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
  }

  let shownMode = mode(), fitted = false; // the page paints its first layout itself
  function sync() {
    const on = enabled(), m = mode();
    const changed = shownMode !== m;
    const place = changed ? capture?.() : null;
    root.hidden = !on;
    el.dataset.layout = m;
    el.dataset.rows = ctx.prefs.tweaks?.tokenRows === 'rows' ? 'rows' : 'table'; // how token rows look (the tokenRows tweak)
    seg.querySelectorAll('button').forEach((b) => { const pressed = b.dataset.layout === m; b.classList.toggle('on', pressed); b.setAttribute('aria-pressed', String(pressed)); });
    paintView();
    el.dispatchEvent(new Event('fs-layout', { bubbles: true }));
    if (body()) wire(body());
    watchSections();
    if (m === 'list') clearArrange();
    shownMode = m;
    const target = changed && change?.(place);
    if (m === 'board') {
      main().scrollTop = main().scrollLeft = 0;
      arrange();
      if (!fitted) requestAnimationFrame(fit);
    }
    if (target) requestAnimationFrame(() => reveal(target));
  }

  // Preserve the board camera when the item is still visible. Otherwise pan at the current scale.
  function reveal(target) {
    if (!target?.isConnected || !el.offsetWidth) return;
    if (!onBoard()) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      return;
    }
    const r = target.getBoundingClientRect(), b = body().getBoundingClientRect();
    const style = getComputedStyle(document.documentElement);
    const left = parseFloat(style.getPropertyValue('--dock-l')) || 0;
    const detail = el.querySelector('.tk-detail:not([hidden])');
    const right = detail?.getBoundingClientRect().left ?? b.right - (parseFloat(style.getPropertyValue('--dock-w')) || 0);
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < left || x > right) view.x += (left + right) / 2 - x;
    if (y < 112 || y > b.bottom - 72) view.y += (112 + b.bottom - 72) / 2 - y;
    paintView();
  }
  /** Bring an element into view: on the board, zoom and pan to it (never larger than 100%); in the list, scroll to it. */
  function focus(target, { maxZoom = 1 } = {}) {
    if (!target) return;
    const b = body(), m = main();
    if (!onBoard() || !b || !m) { target.scrollIntoView?.({ block: 'center' }); return; }
    const mr = m.getBoundingClientRect(), tr = target.getBoundingClientRect();
    const x = (tr.left - mr.left) / view.z, y = (tr.top - mr.top) / view.z, w = tr.width / view.z, hgt = tr.height / view.z;
    const rootStyle = getComputedStyle(document.documentElement);
    const dockL = parseFloat(rootStyle.getPropertyValue('--dock-l')) || 0, dockW = parseFloat(rootStyle.getPropertyValue('--dock-w')) || 0;
    const L = dockL + 40, R = dockW + 40, T = 118, B = 96;
    const availW = Math.max(200, b.clientWidth - L - R), availH = Math.max(120, b.clientHeight - T - B);
    const z = clamp(Math.min(maxZoom, availW / Math.max(1, w), availH / Math.max(1, hgt)));
    // A little ease so the move reads as a move, not a jump; gone again before you can pan.
    m.classList.add('pgl-easing');
    view.z = z; view.x = Math.round(L + (availW - w * z) / 2 - x * z); view.y = Math.round(T + (availH - hgt * z) / 2 - y * z);
    paintView();
    clearTimeout(focus.t); focus.t = setTimeout(() => m.classList.remove('pgl-easing'), 420);
  }
  const api = { el: root, mode, reflow: arrange, all: () => mode() !== 'list', sync, fit, focus, reveal, tidy, restore: () => resetLayout(), zoomBy, zoom: () => view.z, viewToggle,
    toggleSnap() { ctx.prefs.pageSnap = !snapOn(); ctx.savePrefs(); }, snapOn: () => snapOn() };
  live.add(new WeakRef(api));
  sync();
  return api;
}
