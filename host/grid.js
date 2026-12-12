// State grid: one screen across the values of one or two tweaks (or the theme), to catch edge cases side by side.
// #/grid?screen=<id>&x=<key>&y=<key>[&xv=a,b][&yv=a,b]. Pans and zooms like the canvas; double-click a cell to open it.
import { h, debounce } from './util.js';
import { createFrame } from './frame.js';
import { menu } from './menu.js';
import { axisChoices, gridCells, gridHash, MAX_CELLS, parseValues } from './grid-core.js';

export function mountGrid(root, ctx, route) {
  const component = ctx.components.story(route.params.get('screen'));
  const componentPage = route.params.get('page');
  const m = component ? { ...ctx.manifest, screens: [component], tweaks: ctx.components.controls(component), grids: [] } : ctx.manifest;
  const screens = m.screens || [];
  const choices = axisChoices(m);
  const saved = Array.isArray(m.grids) ? m.grids : [];
  // Pictures where the canvas uses them (heavy apps, wasm); a shared copy has no server to take them.
  const pictures = m.canvas?.render === 'image' && !ctx.static;

  const g = fromParams(route.params);
  function fromParams(p) {
    const firstAxis = choices.find((x) => !x.needsValues);
    return {
      screen: p.get('screen') || screens[0]?.id || '',
      x: p.get('x') || firstAxis?.key || '',
      y: p.get('y') || '',
      xv: p.get('xv') || '',
      yv: p.get('yv') || '',
    };
  }

  const viewport = h('div', { class: 'cv-viewport gr-viewport' });
  const board = h('div', { class: 'gr-board' });
  viewport.append(board);
  const bar = h('div', { class: 'float gr-bar' });
  const zoomLabel = h('span', { class: 'zl', title: 'Fit (F)' });
  root.append(viewport, bar,
    h('div', { class: 'cv-tools' },
      h('button', { class: 'btn icon ghost', title: 'Zoom out (-)', onclick: () => zoomAt(z / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2) }, '−'),
      zoomLabel,
      h('button', { class: 'btn icon ghost', title: 'Zoom in (+)', onclick: () => zoomAt(z * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2) }, '+'),
      h('button', { class: 'btn ghost', title: 'Fit (F)', onclick: () => fit() }, 'Fit'),
      h('span', { class: 'sep' }),
      h('span', { class: 'muted cv-hint' }, component ? 'Double-click a cell to use its args' : 'Double-click a cell to open it')));

  let frames = [];
  let grid = null;

  // ---------- the controls ----------
  function paintBar() {
    const axisItems = (allowNone) => [
      ...(allowNone ? [{ value: '', label: 'None' }] : []),
      ...choices.map((c) => ({ value: c.key, label: c.label, detail: c.needsValues ? 'values' : null, group: c.key === 'theme' ? 'Host' : 'Tweaks' })),
    ];
    const valuesField = (k, key) => {
      const c = choices.find((x) => x.key === g[key]);
      if (!c) return null;
      // Only number, text and color need them; anyone can narrow a long list too.
      return h('input', { class: 'fs-input gr-values', placeholder: c.needsValues ? 'Values: a, b, c' : 'All values', value: g[k], title: 'Values to compare, comma separated (empty: all of them)',
        onchange: (e) => { g[k] = e.target.value.trim(); go(); } });
    };
    bar.replaceChildren(...[
      h('b', { class: 'gr-title' }, 'State grid'),
      component ? h('a', { class: 'btn ghost gr-component-back', href: '#/canvas' + (componentPage ? '?page=' + encodeURIComponent(componentPage) : '') }, 'Back to Components') : h('label', null, 'Screen'),
      component ? h('b', null, component.title) : menu({ items: screens.map((s) => ({ value: s.id, label: s.title || s.id })), value: g.screen, onPick: (v) => { g.screen = v; go(); }, class: 'gr-menu' }),
      h('label', null, 'Across'),
      menu({ items: axisItems(false), value: g.x, onPick: (v) => { g.x = v; g.xv = ''; if (g.y === v) g.y = ''; go(); }, class: 'gr-menu' }),
      valuesField('xv', 'x'),
      h('label', null, 'Down'),
      menu({ items: axisItems(true), value: g.y, onPick: (v) => { g.y = v; g.yv = ''; go(); }, class: 'gr-menu' }),
      g.y ? valuesField('yv', 'y') : null,
      saved.length ? menu({ items: saved.map((s, i) => ({ value: String(i), label: s.title || `${s.screen}: ${s.x}${s.y ? ' × ' + s.y : ''}` })), value: null, onPick: (i) => openSaved(saved[Number(i)]), class: 'gr-saved', title: 'Grids saved in flowstage.json' }) : null,
      !component && !ctx.static && !ctx.guest ? h('button', { class: 'btn ghost', title: 'Save this grid to flowstage.json ("grids")', disabled: !grid || !!grid.error || isSaved(), onclick: save }, isSaved() ? 'Saved' : 'Save') : null,
    ].filter(Boolean));
    if (saved.length) bar.querySelector('.gr-saved .fs-menu-cur').textContent = 'Saved grids';
  }
  const same = (a, b) => a.screen === b.screen && a.x === b.x && (a.y || '') === (b.y || '') && String(parseValues(a.xv) || '') === String(parseValues(b.xv) || '') && String(parseValues(a.yv) || '') === String(parseValues(b.yv) || '');
  const isSaved = () => saved.some((s) => same(s, g));
  function openSaved(s) { Object.assign(g, { screen: s.screen, x: s.x, y: s.y || '', xv: (parseValues(s.xv) || []).join(','), yv: (parseValues(s.yv) || []).join(',') }); go(); }
  async function save() {
    const entry = { screen: g.screen, x: g.x, ...(g.y ? { y: g.y } : {}), ...(parseValues(g.xv) ? { xv: parseValues(g.xv) } : {}), ...(parseValues(g.yv) ? { yv: parseValues(g.yv) } : {}) };
    const r = await fetch('__fs/grids', { method: 'POST', body: JSON.stringify({ grid: entry }) }).then((x) => x.json()).catch(() => ({}));
    ctx.toast(r.ok ? 'Saved to flowstage.json' : r.error || 'Could not save', r.ok ? 'info' : 'error');
  }
  /** The URL follows the controls (a grid is a link you can send), without remounting. */
  function go() {
    const hash = gridHash(g) + (componentPage ? '&page=' + encodeURIComponent(componentPage) : '');
    ctx.setHash(hash);
    route.params = new URLSearchParams(hash.split('?')[1] || '');
    fitted = false;
    build();
  }

  // ---------- the cells ----------
  function build() {
    for (const f of frames) f.destroy();
    frames = []; // never in ctx.live: each cell has its own values, a broadcast would overwrite them
    board.replaceChildren();
    grid = gridCells(m, g);
    paintBar();
    if (grid.error) {
      board.append(h('div', { class: 'gr-msg' }, h('b', null, grid.count > MAX_CELLS ? 'Too many cells' : 'Pick what to compare'), h('p', null, grid.error),
        !choices.length ? h('p', { class: 'muted' }, 'This project has no tweaks yet. Add some (Tweaks panel → + Add tweak), or use the theme.') : null));
      requestAnimationFrame(fit);
      return;
    }
    const sc = grid.screen;
    const d = ctx.device(sc.device);
    board.style.gridTemplateColumns = `${grid.y ? 'auto ' : ''}repeat(${grid.cols}, max-content)`;
    // Header row: the axis across, one label per value.
    if (grid.y) board.append(h('div', { class: 'gr-corner' }, h('span', null, `${grid.y.label} ↓`), h('span', null, `${grid.x.label} →`)));
    grid.x.values.forEach((v) => board.append(h('div', { class: 'gr-col' }, h('span', { class: 'gr-axis' }, grid.x.label), h('b', null, v.label))));
    for (let r = 0; r < grid.rows; r++) {
      if (grid.y) board.append(h('div', { class: 'gr-row' }, h('span', { class: 'gr-axis' }, grid.y.label), h('b', null, grid.y.values[r].label)));
      for (let c = 0; c < grid.cols; c++) board.append(cellEl(grid.cells[r * grid.cols + c], sc, d));
    }
    requestAnimationFrame(() => { if (!fitted) fit(); });
  }

  function cellEl(cell, sc, d) {
    const theme = cell.theme || ctx.prefs.theme;
    const f = createFrame({ device: d, theme, bezel: false, chrome: !component, interactive: false, readyTimeout: m.app.readyTimeout });
    frames.push(f);
    const title = [grid.x, grid.y].filter(Boolean).map((ax, i) => `${ax.label}: ${(i ? grid.y.values[cell.row] : grid.x.values[cell.col]).label}`).join(' · ');
    let box;
    if (pictures) {
      const over = { ...cell.set }; if (grid.x.theme) delete over[grid.x.key]; if (grid.y?.theme) delete over[grid.y.key];
      const src = `__fs/shot.png?screen=${encodeURIComponent(sc.id)}&theme=${encodeURIComponent(theme)}&tweaks=${encodeURIComponent(JSON.stringify(component ? ctx.components.values(sc.id) : ctx.prefs.tweaks || {}))}&over=${encodeURIComponent(JSON.stringify(over))}`;
      box = h('div', { class: 'cv-frame cv-pic loading', style: `width:${f.outerW}px;height:${f.outerH}px` }, h('span', { class: 'cv-pic-msg' }, 'Taking a picture…'));
      const img = new Image(f.outerW, f.outerH);
      img.className = 'cv-pic-img'; img.draggable = false;
      img.onload = () => { box.classList.remove('loading'); box.replaceChildren(img); };
      img.onerror = () => { box.classList.remove('loading'); box.classList.add('failed'); box.replaceChildren(h('span', { class: 'cv-pic-msg' }, 'Could not take a picture.')); };
      img.src = src;
    } else {
      box = h('div', { class: 'cv-frame', style: `width:${f.outerW}px;height:${f.outerH}px` }, f.el);
      f.envExtra = { frozen: m.canvas?.frozen !== false, variant: sc.variant ?? null };
      // The cell's values win over the screen's own tweaks and the panel's (that is the point of the grid).
      const tw = { ...ctx.prefs.tweaks, ...cell.tweaks };
      f.load(component ? ctx.components.url(component, d, cell.tweaks, { ...ctx.prefs, theme }) : ctx.url(sc.path, d, { ...cell.tweaks, ...(cell.theme ? { theme: cell.theme } : {}) }, sc.variant), ctx.env(d, { ...f.envExtra, tweaks: tw, ...(cell.theme ? { theme: cell.theme } : {}) }));
    }
    const el = h('div', { class: 'gr-cell', title: `${title}\n${component ? 'Double-click to use these args' : 'Double-click to open it in Prototype'}` }, box);
    el.addEventListener('dblclick', () => openCell(cell, sc));
    return el;
  }

  /** Open a cell in Prototype: its theme becomes the theme, its values ride on the URL (they win over the screen's own). */
  function openCell(cell, sc) {
    if (cell.theme && cell.theme !== ctx.prefs.theme) ctx.setTheme(cell.theme);
    const tw = { ...cell.set };
    for (const ax of [grid.x, grid.y]) if (ax && ax.theme) delete tw[ax.key];
    if (component) {
      ctx.components.set(sc.id, { ...ctx.components.values(sc.id), ...tw });
      ctx.go('#/canvas?' + new URLSearchParams({ ...(componentPage && { page: componentPage }), focus: sc.id }));
      return;
    }
    // The Tweaks panel shows what is on stage.
    for (const [k, v] of Object.entries(tw)) ctx.prefs.tweaks[k] = v;
    ctx.savePrefs();
    ctx.go(`#/prototype?screen=${encodeURIComponent(sc.id)}&solo=auto${Object.keys(tw).length ? '&tweaks=' + encodeURIComponent(JSON.stringify(tw)) : ''}`);
  }

  // ---------- pan / zoom (the canvas's) ----------
  let z = 1, tx = 40, ty = 120, fitted = false;
  function apply() { board.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`; zoomLabel.textContent = Math.round(z * 100) + '%'; }
  function zoomAt(nz, cx, cy) { nz = Math.min(2, Math.max(0.05, nz)); tx = cx - (cx - tx) * (nz / z); ty = cy - (cy - ty) * (nz / z); z = nz; apply(); }
  function fit() {
    const W = viewport.clientWidth, H = viewport.clientHeight;
    const bw = board.scrollWidth, bh = board.scrollHeight;
    if (!bw || !bh) return;
    const top = 120; // under the header and the grid's bar
    z = Math.min(1, (W - 80) / bw, (H - top - 70) / bh);
    tx = (W - bw * z) / 2; ty = top + Math.max(0, (H - top - 70 - bh * z) / 2); fitted = true; apply();
  }
  zoomLabel.addEventListener('click', fit);
  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomAt(z * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    else { tx -= e.deltaX; ty -= e.deltaY; apply(); }
  }, { passive: false });
  let drag = null;
  viewport.addEventListener('pointerdown', (e) => { if (e.button === 0 || e.button === 1) drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false, id: e.pointerId }; });
  viewport.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 3) { drag.moved = true; viewport.classList.add('panning'); viewport.setPointerCapture(drag.id); }
    if (drag.moved) { tx = drag.tx + dx; ty = drag.ty + dy; apply(); }
  });
  viewport.addEventListener('pointerup', () => { viewport.classList.remove('panning'); setTimeout(() => (drag = null), 0); });
  const ro = new ResizeObserver(debounce(() => { if (!drag) fit(); }, 150));
  ro.observe(viewport);

  apply();
  build();

  return {
    unmount() { ro.disconnect(); for (const f of frames) f.destroy(); },
    reload: build,
    // A tweak or the theme changed in the panel: cells not on that axis follow it.
    onTheme: build,
    onTweak: build,
    onParams(p) { Object.assign(g, fromParams(p)); fitted = false; build(); },
    onKey(e) {
      if (e.key === 'f' || e.key === 'F') fit();
      else if (e.key === '-') zoomAt(z / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2);
      else if (e.key === '=' || e.key === '+') zoomAt(z * 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2);
    },
  };
}
