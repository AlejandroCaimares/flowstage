// The board two versions are compared on: the Canvas's look and movement (drag or scroll to move, pinch to zoom), without its editing.
import { h, md } from './util.js';
import { zoomControls } from './zoom-controls.js';

const PLAY = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M3 1.8v8.4a.6.6 0 0 0 .9.5l6.8-4.2a.6.6 0 0 0 0-1L3.9 1.3a.6.6 0 0 0-.9.5z"/></svg>';
const NS = 'http://www.w3.org/2000/svg', TOP = 138, SIDE = 48, LOW = 84; // what lies over the board: tabs and zoom bar
const put = (el, b) => Object.assign(el.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });

/** label: the board's name. → { el, view(): the free room, show(model, again), look(which items, glide, side): the side it shows }. */
export function versionBoard(label) {
  const board = h('div', { class: 'cv-board cv-arranged vb-board' }), zoom = zoomControls({ out: () => by(1 / 1.25), inn: () => by(1.25), fit: () => fit() });
  const el = h('div', { class: 'cv-viewport vb', tabindex: '0', role: 'region', 'aria-label': label }, board), made = new Map(); // key → { el, sign }
  let last = { items: [] }, z = 1, tx = 0, ty = 0, whole = { w: 1, h: 1 }, free = true, drag = null; // free: nobody moved it, so it follows what arrives
  const left = () => parseFloat(getComputedStyle(el).getPropertyValue('--vv-l')) || 0; // the panel lies over the board too
  const view = () => ({ w: Math.max(200, el.clientWidth - left() - SIDE * 2), h: Math.max(160, el.clientHeight - TOP - LOW) });

  // Beside the pointer: what a click on this picture shows.
  const SEE = { changed: 'See before and after', same: 'No changes', new: 'New', gone: 'Removed' };
  const words = h('span'), hint = h('div', { class: 'vb-hint', 'aria-hidden': 'true', hidden: true }, h('i'), words); el.append(hint);
  const point = (e) => {
    const on = !drag?.moved && e.pointerType !== 'touch' && e.target.closest?.('button.vb-card');
    hint.hidden = !on;
    if (!on) return;
    hint.dataset.see = on.dataset.see; words.textContent = SEE[on.dataset.see];
    const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = hint.offsetWidth, high = hint.offsetHeight;
    hint.style.transform = `translate(${x + 18 + w > r.width - 8 ? x - w - 8 : x + 18}px, ${y + 20 + high > r.height - 8 ? y - high - 8 : y + 20}px)`;
  };
  for (const type of ['pointermove', 'pointerover']) el.addEventListener(type, point);
  for (const type of ['pointerleave', 'click']) el.addEventListener(type, () => { hint.hidden = true; });

  let flight = 0;
  const apply = () => { cancelAnimationFrame(flight); place(); };
  function place() {
    board.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
    board.style.setProperty('--cv-z', z);
    zoom.label.textContent = Math.round(z * 100) + '%';
  }
  function fit() {
    const v = view();
    z = Math.max(0.02, Math.min(1, v.w / whole.w, v.h / whole.h));
    tx = left() + SIDE + (v.w - whole.w * z) / 2; ty = TOP + Math.max(0, (v.h - whole.h * z) / 2);
    free = true; apply();
  }
  function at(next, cx, cy) { next = Math.min(2, Math.max(0.02, next)); tx = cx - (cx - tx) * (next / z); ty = cy - (cy - ty) * (next / z); z = next; free = false; apply(); }
  const by = (f) => at(z * f, el.clientWidth / 2, el.clientHeight / 2);

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = el.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) return at(z * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    tx -= e.deltaX; ty -= e.deltaY; free = false; apply();
  }, { passive: false });
  el.addEventListener('pointerdown', (e) => { if (e.button < 2) drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false }; });
  el.addEventListener('pointermove', (e) => {
    if (!drag || (!drag.moved && Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 4)) return;
    if (!drag.moved) { drag.moved = true; hint.hidden = true; el.classList.add('panning'); el.setPointerCapture(e.pointerId); }
    tx = drag.tx + e.clientX - drag.x; ty = drag.ty + e.clientY - drag.y; free = false; apply();
  });
  const stop = () => { const was = drag; el.classList.remove('panning'); setTimeout(() => { if (drag === was) drag = null; }); };
  el.addEventListener('pointerup', stop); el.addEventListener('pointercancel', stop);
  el.addEventListener('click', (e) => { if (drag?.moved) e.stopPropagation(); }, true); // the end of a drag is no click
  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const run = { '+': () => by(1.25), '=': () => by(1.25), '-': () => by(1 / 1.25), 0: fit, f: fit, F: fit, ArrowLeft: () => move(80, 0), ArrowRight: () => move(-80, 0), ArrowUp: () => move(0, 80), ArrowDown: () => move(0, -80) }[e.key];
    if (run) { e.preventDefault(); run(); }
  });
  function move(x, y) { tx += x; ty += y; free = false; apply(); }
  // A name can be reached with Tab: bring what it belongs to into view.
  board.addEventListener('focusin', (e) => {
    const r = e.target.getBoundingClientRect(), v = el.getBoundingClientRect();
    el.scrollTo(0, 0);
    if (!drag && (r.right < v.left + 20 || r.left > v.right - 20 || r.bottom < v.top + 20 || r.top > v.bottom - 20)) move(v.left + v.width / 2 - (r.left + r.width / 2), v.top + v.height / 2 - (r.top + r.height / 2));
  });
  new ResizeObserver(() => { if (free) fit(); }).observe(el);
  el.addEventListener('vv-room', () => { if (free) fit(); });

  const DRAW = {
    section: (s) => h('div', { class: 'cv-board-object' + (s.part ? ' vb-part' : ''), 'data-type': 'section', 'data-tone': s.color || 'gray', 'data-part': s.part || null },
      h('div', { class: 'cv-section-label' }, h('span', { class: 'cv-section-title' }, s.title), s.play ? h('button', { class: 'cv-to-flow', type: 'button', 'data-fs': 'version-play', onclick: s.play, html: PLAY + '<span>Play both</span>' }) : null, s.note ? h('span', { class: 'sub', html: md(s.note) }) : null)),
    arrows: (a) => { const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'cv-flow-arrows'); svg.innerHTML = a.html; return svg; },
    /** A screen, a step or a component: its name, its picture, its note. */
    card: (c) => {
      const pic = h('div', { class: 'cv-flow-pic' + (c.hole || c.error ? '' : ' loading'), style: `height:${c.h}px` });
      if (c.src) pic.append(h('img', { src: c.src, alt: c.alt || c.title, draggable: 'false', decoding: 'async', onload: () => pic.classList.remove('loading'), onerror: () => pic.classList.remove('loading') }));
      if (c.error) pic.append(h('p', null, h('b', null, 'No picture'), c.error));
      if (c.hole) pic.append(h('p', null, c.hole));
      for (const r of c.spots || []) { const b = h('i', { class: 'vb-spot' }); Object.assign(b.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' }); pic.append(b); }
      const inside = [h('span', { class: 'cv-title' }, c.n === undefined ? null : h('span', { class: 'n' }, String(c.n)), h('b', null, c.title), c.chip ? h('span', { class: 'chip ' + (c.tone || '') }, c.chip) : null), pic, c.notes ? h('span', { class: 'cv-notes', html: md(c.notes) }) : null];
      return h(c.open ? 'button' : 'div', { class: `cv-flow-step vb-card ${c.look || ''}${c.hole ? ' hole' : ''}`, 'data-card': c.id, 'data-side': c.side || null, ...(c.open ? { type: 'button', onclick: c.open, 'data-see': c.open.is } : {}) }, ...inside);
    },
    /** Anything else: c.el() makes it. */
    own: (c) => c.el(),
  };
  /** Bring the items that find() picks into view, as large as they fit. Cards that lie far apart would be tiny together: then the one after. glide: move there.
   *  only: 'before' | 'after', when it is there. → the side that is shown, or 'both'. */
  function look(find, glide = false, only = '') {
    const some = last.items.filter(find);
    if (!some.length) return;
    const v = view(), frame = (list) => {
      const top = (i) => i.y - (i.type === 'card' ? 44 : 0), x = Math.min(...list.map((i) => i.x)), y = Math.min(...list.map(top)), w = Math.max(...list.map((i) => i.x + i.w)) - x, high = Math.max(...list.map((i) => i.y + i.h)) - y;
      const size = Math.max(0.02, Math.min(glide ? 1.5 : 1, v.w / w, v.h / high));
      return [size, left() + SIDE + (v.w - w * size) / 2 - x * size, TOP + Math.max(0, (v.h - high * size) / 2) - y * size];
    };
    const sideOf = (i) => i.side || i.part, real = some.filter((i) => !i.hole), mine = real.find((i) => sideOf(i) === only), one = mine || real.find((i) => sideOf(i) === 'after') || real[0] || some[0], both = frame(some), near = frame([one]);
    const all = !mine && some.length > 1 && (one.type === 'section' || both[0] >= near[0] * 0.6), to = all ? both : near, shown = all ? 'both' : sideOf(one), from = [z, tx, ty], start = performance.now();
    free = false; cancelAnimationFrame(flight);
    const step = (now) => {
      const t = Math.max(0, Math.min(1, (now - start) / 420)), e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      [z, tx, ty] = to.map((n, i) => from[i] + (n - from[i]) * e); place();
      if (t < 1) flight = requestAnimationFrame(step);
    };
    if (!glide) { [z, tx, ty] = to; place(); return shown; }
    for (const i of all ? some : [one]) { const { el: seen } = made.get(i.key); seen.classList.remove('vb-found'); void seen.offsetWidth; seen.classList.add('vb-found'); }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { [z, tx, ty] = to; place(); } else flight = requestAnimationFrame(step);
    return shown;
  }
  /** model: { w, h, items: [{ key, type, x, y, w, h, … }] }, in the order they lie on each other. What did not change stays as it is. */
  function show(model, again = false) {
    const seen = new Set();
    last = model;
    for (const item of model.items) {
      const sign = JSON.stringify(item), was = made.get(item.key);
      seen.add(item.key);
      if (was?.sign === sign) { board.append(was.el); continue; }
      const one = DRAW[item.type](item);
      if (item.type === 'card') Object.assign(one.style, { left: item.x + 'px', top: item.y - 44 + 'px', width: item.w + 'px' });
      else if (item.type === 'arrows') { one.setAttribute('width', item.w); one.setAttribute('height', item.h); put(one, item); } else put(one, item);
      const focused = was?.el === document.activeElement;
      // The picture that is there already stays while the card around it is drawn again.
      const old = was?.el.querySelector?.('img'), img = one.querySelector?.('img');
      if (old && img && old.src === img.src) { img.replaceWith(old); if (old.complete) one.querySelector('.cv-flow-pic').classList.remove('loading'); else old.onload = old.onerror = () => one.querySelector('.cv-flow-pic').classList.remove('loading'); }
      was?.el.remove(); board.append(one); made.set(item.key, { el: one, sign });
      if (focused) one.focus({ preventScroll: true });
    }
    for (const [key, { el: gone }] of made) if (!seen.has(key)) { gone.remove(); made.delete(key); }
    whole = { w: Math.max(1, model.w), h: Math.max(1, model.h) };
    if (again || free) fit();
  }
  return { el, zoom: zoom.el, view, show, look };
}
