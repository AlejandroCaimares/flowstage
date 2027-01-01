import { clipItems, clips } from './clip.js';
import { frameSize } from './devices.js';
import { paintFigmaWaiting } from './figma-import-ui.js';
import { responsiveDevice, responsiveKey } from './responsive-core.js';
import { openResponsiveSet } from './responsive-ui.js';
import { insertPattern } from './patterns-core.js';
import { componentSet } from './component-set.js';
import { buildScreens, componentShelf, configure, paintInstance, generate, scan, patternDialog, health, manageLibraries } from './component-studio.js';
import { openLibraryConnect } from './connect-view.js';
import { captureCanvas, downloadBoardImage } from './export-image.js';
import { editGuide } from './doc-embeds.js';
import { canvasFrames } from './canvas-frames.js';
import { createPages } from './pages.js';
import { paintVariationCard, variationMenu } from './variations.js';
import { a11yItems } from './a11y.js';
import { addPage, canvasPageHash } from './pages-core.js';
import { zoomControls } from './zoom-controls.js';
// Canvas: screen cards on a pan/zoom board, notes under each, arrows from touch points.
import { h, md, esc, debounce, waitFor } from './util.js';
import { createFrame } from './frame.js';
import { mountAppBoard, CV_ICONS } from './canvas-app.js';
import { gridHash } from './grid-core.js';
import { adoptLayout, openPage, pruneBoard, removeItems, unplacedScreens, updateBoardItems } from './board-core.js';
import { tidyBoxes, tidyPage } from './tidy-core.js';
import { canvasEditor } from './canvas-edit.js';
import { sectionOrder, sectionTitle } from './section-core.js';
import { paintAnnotation } from './annotation-ui.js';
import { drawConnectors, paintShape, previewConnector } from './shape-ui.js';
import { createLayers, layerName } from './layers.js';
import { unionBox } from './snap-core.js';
import { closeMenu, menu } from './menu.js';
import { compareItems, compareSelectionButton } from './compare-entry.js';
import { createBoardProps } from './board-props.js';
import { contextMenu } from './context-menu.js';
import { I } from './design-icons.js';
import { flowCards } from './flow-cards.js';
import { addFlows, findFlow, FLOW_STACK, FLOW_TITLE, flowsToAdd } from './flow-board-core.js';

const KIND_TITLE = { flow: 'User flow', component: 'Component', screen: 'Screen', section: 'Section', sticky: 'Sticky note', text: 'Text', image: 'Image', shape: 'Shape', connector: 'Connector' };
const CTX_ICONS = {
  sticky: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M3.5 2.5h9v8l-3 3h-6z"/><path d="M12.5 10.5h-3v3"/></svg>',
  lock: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/></svg>',
  unlock: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 4.7-1.2"/></svg>',
  front: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><rect x="2.5" y="2.5" width="7" height="7" rx="1"/><path d="M6.5 13.5h7v-7"/></svg>',
  back: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><rect x="6.5" y="6.5" width="7" height="7" rx="1"/><path d="M9.5 2.5h-7v7"/></svg>',
  tidy: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><path d="M2.5 4.5h11M2.5 8h7M2.5 11.5h9"/></svg>',
};

// Full pages load the first time one is opened: most visits only see the board.
const PAGE_VIEWS = {
  tokens: async () => (await import('./tokens-view.js')).createTokensView,
  components: async () => (await import('./components-view.js')).createComponentsView,
  docs: async () => (await import('./docs-view.js')).createDocsView,
  code: async () => (await import('./code-view.js')).createCodeView,
};
const pageViews = {}; // the ones that are here

export function mountCanvas(root, ctx, route) {
  const m = ctx.manifest;
  const cfg = m.canvas || {};
  if (cfg.render === 'app' && cfg.path && !route.params.has('code')) return mountAppBoard(root, ctx, route);
  const captureMode = route.params.has('export-image');
  const screens = m.screens || [];
  const byId = new Map(screens.map((s) => [s.id, s]));
  function pageFor(data, params) {
    if (!data) return null;
    if (params.has('page')) return openPage(data, params.get('page'))?.id;
    if (params.has('flow')) return (findFlow(data, params.get('flow'), ctx.prefs.canvasPage)?.page ?? openPage(data, ctx.prefs.canvasPage))?.id;
    const section = params.get('section'), screen = params.get('focus'), item = params.get('item');
    const matches = (page) => page.items.some((i) => !i.hidden &&
      ((section && i.id === section) || (item && i.id === item) || (screen && i.screen === screen)));
    const last = openPage(data, ctx.prefs.canvasPage);
    return ((section || screen || item) && last && !matches(last) ? data.pages.find(matches) : null)?.id ?? last?.id;
  }
  let canvasParams = route.params;
  let pageId = pageFor(ctx.board.value(), route.params) ?? 'main';
  let pageIndex = 0;
  const pageOf = (value) => openPage(value, pageId);
  const zoomKey = () => pageId === 'main' ? 'canvas' : 'canvas:' + pageId;

  function paintEditors() {
    const editors = new Map();
    for (const peer of ctx.mp?.list() || []) {
      for (const id of peer.editing || []) editors.set(id, peer.name);
    }
    for (const [item, el] of entries) {
      const name = editors.get(item.id);
      if (name) el.dataset.editingBy = name;
      else delete el.dataset.editingBy;
    }
  }

  function rememberPage() {
    ctx.prefs.canvasPage = pageId;
    ctx.savePrefs();
  }

  const viewport = h('div', { class: 'cv-viewport' });
  const board = h('div', { class: 'cv-board', 'data-mp-key': 'board' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cv-arrows');
  board.append(svg);
  // Board connectors (A4): one SVG layer, separate from the manifest's link arrows above.
  const conLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  conLayer.setAttribute('class', 'cv-connectors');
  board.append(conLayer);
  viewport.append(board);
  // The layers panel floats on the left like States and Flows (app.js moves the aside into #dock-left).
  const side = h('aside', { class: 'side left cv-layers' });
  root.append(side, viewport);
  let layers = null;
  const screenTitle = (id) => byId.get(id)?.title;
  const openFlow = (id, step = 0) => ctx.go(`#/flow/${encodeURIComponent(id)}${step ? '?step=' + step : ''}`);
  const flows = flowCards(ctx, { gap: Math.max(80, cfg.gap ?? 110), open: openFlow,
    // As createFrame draws a device on a board: no body, but a desktop window keeps its bar.
    sizeOf(id) { const d = ctx.device(id), size = frameSize(d); return { w: size.w, h: size.h + (d.kind === 'desktop' && d.chrome !== false ? 38 : 0) }; } });
  const flowIds = () => (pageOf(model())?.items || []).filter((item) => item.type === 'flow' && !item.hidden).map((item) => item.flow);
  /** Flow items with the size of their steps, which the file leaves out. */
  const withSize = (item) => item.type === 'flow' ? flows.sized(item) : item;

  const showArrows = () => ctx.prefs.canvasArrows !== false;
  const imageOnly = cfg.render === 'image';
  let designCard = null;
  let aimed = null; // the screen someone is picking a part of: its app runs, at any zoom
  const treeFrames = new Set();
  const frames = canvasFrames(ctx, viewport, {
    cards: () => isComponents() || captureMode ? [] : activeCards, zoom: () => z,
    forced() {
      const ids = editor.selectionRaw();
      const preferred = ctx.design?.isOpen() && (designCard
        || activeCards.find((c) => ids.has(c.el.dataset.boardId))
        || cards.get(editor.selected()));
      return [preferred, aimed, ...[...treeFrames].reverse().map(({ card }) => card)];
    },
    paint() { ctx.comments.paint(); drawArrows(); },
    thumbs: true,
    gpu: { host: board, view: () => ({ z, tx, ty }) },
    onMove(on) {
      // While it moves the board is one layer the GPU slides and scales; at rest it is drawn again, sharp.
      board.classList.toggle('cv-moving-view', on);
      if (!on) { settleView(); flows.schedule(); }
    },
  });
  const mountVisible = frames.schedule;
  const showNotes = () => ctx.prefs.canvasNotes !== false;

  // ---------- layout: sections are rows of screens ----------
  let sections = cfg.sections && cfg.sections.length ? cfg.sections : [{ title: '', screens: screens.map((s) => s.id) }];
  const listed = new Set(sections.flatMap((s) => s.screens || []));
  const rest = screens.filter((s) => !listed.has(s.id));
  if (rest.length && cfg.sections && cfg.sections.length) sections = [...sections, { title: 'Other', screens: rest.map((s) => s.id) }];

  const cards = new Map(); // primary card for each screen, used by manifest links and screen focus
  const pool = new Map(); // screen id -> its cards, retained across board changes
  const legacy = h('div', { class: 'cv-layout' });
  board.append(legacy);
  const rows = [];
  let n = 0;

  // ---------- notes under each screen: double-click to edit; saved into flowstage.json (this machine only) ----------
  const notesEditable = () => !ctx.static && !ctx.guest && !ctx.present;
  function paintNotes(el, sc) {
    el.classList.toggle('empty', !sc.notes);
    el.innerHTML = sc.notes ? md(sc.notes) : '';
    if (!sc.notes) el.dataset.placeholder = 'Double-click to add a note';
    el.hidden = !sc.notes && !notesEditable();
  }
  function notesEl(sc) {
    const el = h('div', { class: 'cv-notes', title: notesEditable() ? 'Double-click to edit' : null });
    paintNotes(el, sc);
    return el;
  }
  let notesEdit = null;
  function editNotes(sc, el) {
    if (notesEdit) return;
    const input = h('textarea', { class: 'cv-notes-input', 'aria-label': `Notes for ${sc.title || sc.id}`, spellcheck: 'true' });
    input.value = sc.notes || '';
    const size = () => { input.style.height = '0px'; input.style.height = input.scrollHeight + 'px'; };
    el.classList.add('editing');
    el.replaceChildren(input);
    requestAnimationFrame(size);
    input.addEventListener('input', size);
    notesEdit = async (commit) => {
      notesEdit = null;
      el.classList.remove('editing');
      const value = input.value.replace(/\s+$/, '');
      const changed = commit && value !== (sc.notes || '');
      const previous = sc.notes;
      if (changed) { if (value) sc.notes = value; else delete sc.notes; }
      paintNotes(el, sc);
      if (!changed) return;
      const r = await fetch('__fs/screen-notes', { method: 'POST', body: JSON.stringify({ screen: sc.id, notes: value }) }).then((x) => x.json()).catch(() => ({ error: 'Could not save the note.' }));
      if (r.error) { if (previous) sc.notes = previous; else delete sc.notes; paintNotes(el, sc); ctx.toast(r.error, 'error'); }
    };
    input.addEventListener('blur', () => notesEdit?.(true), { once: true });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); input.blur(); }
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.focus();
  }

  let responsiveDialog;
  function createCard(sc, override) {
    const id = sc.id;
    const d = override ? responsiveDevice(override) : ctx.device(sc.device);
    const f = createFrame({ device: d, theme: ctx.prefs.theme, bezel: false, interactive: false, defer: true,
      readyTimeout: m.app.readyTimeout, onEvent: (fr, msg) => {
        if (msg.event === 'ready') { resolveArrows(); ctx.comments.paint(); }
        if (msg.event === 'painted' && fr.bridge) frames.reveal(entry);
      } });
    f.envExtra = { frozen: cfg.frozen !== false, variant: sc.variant ?? null };
    f.screenId = id; // the where-used map rereads this screen whenever its frame reloads
    const radius = d.kind === 'desktop' ? 'var(--radius)' : f.screen.style.borderRadius;
    const pic = h('div', { class: 'cv-card-picture', 'aria-hidden': 'true', style: `border-radius:${radius}${d.over ? `;inset:${[1, 2, 3, 0].map((i) => -d.over[i] + 'px').join(' ')}` : ''}` });
    const frameBox = h('div', { class: 'cv-frame cv-virtual', style: `width:${f.outerW}px;height:${f.outerH}px` }, f.el, pic);
    const entry = { frame: f, screen: sc, pic, frameBox, override: responsiveKey(override) };
    // Pins stay above the picture and live frame and resolve against either source.
    const pins = h('div', { class: 'cv-pins', style: `left:${f.screenOffset.x}px;top:${f.screenOffset.y}px;width:${d.w}px;height:${d.h}px` },
      ctx.comments.layer({ w: d.w, h: d.h, device: d.id, radius, key: 'card:' + id, shows: () => id,
        resolve: (t) => f.bridge ? f.rpc('rect', { target: t, timeout: 1500 }).catch(() => null).then((r) => r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : entry.rects?.[t]) : entry.rects?.[t],
        inspect: (x, y, how) => inspectCard(entry, { x, y, ...how }),
        epoch: () => `${frames.epoch()}:${entry.geometry ?? 0}:${f.bridge}`,
        anchor: () => ({ view: 'canvas', page: pageId, screen: id }), match: (c) => c.anchor.view !== 'flow' && c.anchor.screen === id }));
    pins.append(ctx.design.layer(f, { screen: () => id, anchor: () => ({ view: 'canvas', page: pageId, screen: id }), name: () => sc.title || sc.id }));
    frameBox.append(pins);
    const card = h('div', { class: 'cv-card', 'data-id': id, style: `width:${f.outerW}px` },
      h('div', { class: 'cv-title' }, h('span', { class: 'n' }, sc.number ?? String(n)), h('b', null, sc.title || sc.id),
        sc.tag ? h('span', { class: 'chip ' + (sc.tagTone || '') }, sc.tag) : null,
        override ? h('span', { class: 'chip', 'data-fs-width': d.w }, `${d.w} px`) : null,
        h('span', { class: 'so-slot' }), // its review status (paintSignoff)
        // This screen across tweak values, side by side.
        h('button', { class: 'cv-cover cv-grid', title: 'See this screen across tweak values (state grid)', onclick: (e) => { e.stopPropagation(); ctx.go(gridHash({ screen: id })); } }, 'Grid'),
        // The picture on this project's card in the projects home.
        !ctx.static && !ctx.guest ? (m.cover === id ? h('span', { class: 'cv-cover on', title: "This screen is the project's picture in the projects home" }, 'Cover')
          : h('button', { class: 'cv-cover', title: 'Use this screen as the project\'s picture in the projects home', onclick: async (e) => {
            e.stopPropagation();
            const r = await fetch('__fs/cover', { method: 'POST', body: JSON.stringify({ screen: id }) }).then((x) => x.json()).catch(() => ({}));
            ctx.toast(r.ok ? `“${sc.title || id}” is the cover now` : r.error || 'Could not set the cover', r.ok ? 'info' : 'error');
          } }, 'Set as cover')) : null,
        variationMenu(ctx, { screen: sc, frame: f, board: model, get page() { return pageId; } }, [
          ...(ctx.board.editable() ? [{ value: 'responsive-set', label: 'Responsive set…', action: true, run: () => {
            responsiveDialog = openResponsiveSet(ctx, { screen: sc, model, pageId,
              origin: () => {
                const b = sizeBoard();
                return { x: Math.ceil(b.left + b.w + 100), y: Math.ceil(b.top + 48) };
              }, focus: focusSection });
          } }] : []),
          ...clipItems(ctx, sc), ...compareItems(ctx, sc, () => pageId), ...a11yItems(ctx, { screen: sc, frame: f,
          withFrame: (fn) => withLayerFrame(card.dataset.boardId, fn, null),
          pick: (node) => withLayerFrame(card.dataset.boardId, (frame, c) => { designCard = c; return ctx.design.pickInScreen(frame, node); }, false) })])),
      frameBox,
      notesEl(sc));
    // Designing, a click selects layers (on the screen) and never leaves the Canvas.
    card.addEventListener('dblclick', (e) => {
      const notes = e.target.closest('.cv-notes');
      if (notes && notesEditable()) { e.stopPropagation(); editNotes(sc, notes); return; }
      if (!e.target.closest('button, a, textarea') && !ctx.hand && !ctx.comments.isPinning() && !ctx.design?.isOpen()) {
        ctx.go('#/prototype?screen=' + encodeURIComponent(id) + '&solo=auto');
      }
    });
    card.addEventListener('click', () => {
      if (!ctx.design?.isOpen() && (ctx.comments.isPinning() || !ctx.board.editable())) editor.pickScreen(id);
    });
    card.addEventListener('click', (e) => {
      if (!ctx.design?.isOpen() || e.target.closest('button, a, textarea')) return;
      designCard = entry;
      editor.pickScreen(id);
      mountVisible();
    }, true);
    board.append(card);
    entry.el = card;
    if (!pool.has(id)) pool.set(id, []);
    pool.get(id).push(entry);
    return entry;
  }

  for (const sec of sections) {
    const secEl = h('section', { class: 'cv-section' });
    if (sec.title) secEl.append(h('h2', null, sec.title, sec.note ? h('span', { class: 'sub', html: md(sec.note) }) : null));
    const row = h('div', { class: 'cv-row', style: `gap:${cfg.gap ?? 120}px` });
    const placements = [];
    for (const id of sec.screens || []) {
      const sc = byId.get(id);
      if (!sc) continue;
      n++;
      const entry = createCard(sc);
      const slot = h('div', { class: 'cv-slot', style: `width:${entry.frame.outerW}px`, 'aria-hidden': 'true' });
      row.append(slot);
      placements.push({ slot, entry });
    }
    secEl.append(row);
    legacy.append(secEl);
    rows.push({ sec, row, placements });
  }
  if (!n) legacy.append(h('div', { class: 'cv-empty' }, h('b', null, 'No screens yet'), h('p', null, 'Add "screens" to flowstage.json. Each one is a URL that opens the app in one state; the canvas lays them out in rows ("canvas.sections").')));
  board.classList.toggle('no-notes', !showNotes());

  // ---------- pan / zoom ----------
  const MIN_ZOOM = 0.02; // a page of hundreds of imported frames still fits
  let z = 1, tx = 40, ty = 40;
  const saved = ctx.prefs.zoom[zoomKey()];
  const p = route.params;
  if (p.has('z')) { z = +p.get('z'); tx = +(p.get('x') || 0); ty = +(p.get('y') || 0); }
  else if (saved) ({ z, tx, ty } = saved);

  let activeCards = [];
  let entries = [];
  let autoBoard;
  let savedLayout = false;
  let connectors = [];
  const decorations = new Map();
  const painted = new WeakMap();
  const unplacedLabel = h('div', { class: 'cv-unplaced', hidden: true }, 'Unplaced');
  board.append(unplacedLabel);

  function position(el, x, y) {
    el.style.left = x + 'px';
    el.style.top = y + 'px';
  }

  // The slots reproduce the original flex layout. The live cards are siblings
  // of the layout from the start and use those measurements until first edit.
  function layoutAuto() {
    const placements = rows.flatMap((row) => row.placements);
    const heights = placements.map(({ entry }) => rel(entry.el).h);
    const cssPixel = (v) => Math.round(v * 64) / 64;
    placements.forEach(({ slot }, i) => { slot.style.height = cssPixel(heights[i]) + 'px'; });
    const measured = rows.map(({ sec, row, placements }) => {
      const r = rel(row);
      const cards = placements.map(({ slot, entry }) => {
        const bounds = rel(slot);
        position(entry.el, cssPixel(bounds.x), cssPixel(bounds.y));
        return { screen: entry.screen.id, x: bounds.x, y: bounds.y };
      });
      const width = placements.length ? rel(placements.at(-1).slot).x + placements.at(-1).entry.frame.outerW - r.x : 0;
      return {
        section: cfg.sections?.length ? { x: r.x - 20, y: r.y - 20, w: width + 40, h: r.h + 40, title: sec.title, note: sec.note } : null,
        cards,
      };
    });
    autoBoard = adoptLayout(measured);
    const items = autoBoard.pages[0].items.filter((item) => item.type === 'screen');
    entries = placements.map(({ entry }, i) => [items[i], entry.el]);
    activeCards = placements.map(({ entry }) => entry);
  }

  function annotationDraft(item) {
    const el = h('div', { class: 'cv-board-object cv-annotation-draft sel', 'data-type': item.type });
    previewBox(el, item);
    paintAnnotation(el, item);
    board.append(el);
    return el;
  }

  const instanceSets=new WeakMap();
  async function renderInstance(el,item) {
    const expanded=instanceSets.get(el)?.open();
    const result=await paintInstance(ctx,el,item);
    if (!result) return;
    const {story,name}=result;
    instanceSets.delete(el);
    el.classList.remove('cs-set','cs-open');
    if (!story?.axis || item.locked || !ctx.board.editable() || ctx.guest) return;
    const current=()=>pageOf(model())?.items.find(i=>i.id===item.id);
    const select=()=>{editor.pickAny(item.id);ctx.openProperties();};
    const set=componentSet(ctx,{screen:story,el,name},{
      expanded, theme:item.theme, select,
      get:()=>current()?.args || {},
      change:(key,value)=>{
        const latest=current();
        if (latest && !latest.locked) patchItem(latest,{args:{...latest.args,[key]:value}});
      },
      focus:()=>{
        props.update();
        requestAnimationFrame(()=>{
          const latest=current();
          if (!latest || !el.isConnected) return;
          const extra=el.querySelector('.cs-extra');
          const w=Math.max(latest.w,extra.offsetWidth), h=latest.h+extra.offsetHeight;
          const style=getComputedStyle(document.documentElement);
          const left=parseFloat(style.getPropertyValue('--dock-l')) || 0;
          const right=parseFloat(style.getPropertyValue('--dock-w')) || 0;
          const available=viewport.clientWidth-left-right;
          z=Math.max(.05,Math.min(1,(available-96)/w,(viewport.clientHeight-200)/h));
          tx=left+available/2-(latest.x+w/2)*z;
          ty=viewport.clientHeight/2-(latest.y+h/2)*z;
          apply();
        });
      },
    });
    instanceSets.set(el,set);
    if (editor.selectionRaw().has(item.id)) props.update();
  }

  function decoration(item) {
    let el = decorations.get(item.id);
    if (el && el.dataset.type !== item.type) { el.remove(); el = null; }
    if (!el) {
      el = h('div', { class: 'cv-board-object', 'data-type': item.type });
      board.append(el);
      decorations.set(item.id, el);
      if (item.type === 'section' || item.type === 'flow') el.style.setProperty('--cv-z', z);
    }
    if (item.type === 'flow') { position(el, item.x, item.y); flows.paint(el, item); return el; }
    previewBox(el, item);
    const fields = item.type === 'component' ? ['story','theme','args','name','locked'] : item.type === 'section' ? ['color', 'title', 'note']
      : item.type === 'image' ? ['src', 'alt', 'hotspots'] : item.type === 'shape' ? ['shape', 'fill', 'stroke', 'text'] : ['color', 'size', 'text', 'author'];
    const prior = painted.get(el);
    if (prior && fields.every((key) => prior[key] === item[key])) return el;
    painted.set(el, item);
    if (item.type === 'section') {
      el.dataset.tone = item.color || 'gray';
      const label = h('div', { class: 'cv-section-label' },
        h('span', { class: 'cv-section-title', html: esc(sectionTitle(item)) }),
        item.note ? h('span', { class: 'sub', html: md(item.note) }) : null);
      el.replaceChildren(label);
    } else if (item.type === 'component') void renderInstance(el,item);
    else if (item.type === 'shape') paintShape(el, item);
    else paintAnnotation(el, item);
    return el;
  }

  function unplacedOn(data, page) {
    if (!savedLayout || page.kind === 'components' || page.kind === 'docs' || page.kind === 'code' || data.pages[0].id !== page.id) return [];
    const sizes = new Map(screens.map((sc) => [sc.id, pool.get(sc.id)[0].frame.outerW]));
    const sized = { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map(withSize) })) };
    return unplacedScreens(sized, sizes, Math.max(40, cfg.gap ?? 120));
  }

  function renderLayout() {
    const value = ctx.board.value();
    savedLayout = !!value;
    legacy.hidden = savedLayout;
    board.classList.toggle('cv-arranged', savedLayout);
    viewport.classList.toggle('cv-editable', ctx.board.editable());
    const oldActive = activeCards;
    const allCards = [...pool.values()].flat();
    for (const entry of allCards) {
      entry.el.hidden = true;
      entry.el.style.zIndex = '';
      delete entry.el.dataset.boardId;
    }
    unplacedLabel.hidden = true;
    if (!value) {
      for (const row of rows) for (const { entry } of row.placements) entry.el.hidden = false;
      layoutAuto();
      cards.clear();
      for (const entry of activeCards) cards.set(entry.screen.id, entry);
    } else {
      const data = model();
      const page = pageOf(data);
      board.classList.toggle('cv-variation-page', !!page.iteration?.request);
      const unplaced = unplacedOn(data, page);
      connectors = page.items.filter((item) => item.type === 'connector');
      const items = [...page.items.filter((item) => item.type !== 'connector'), ...unplaced];
      const added = new Set();
      const counts = new Map();
      entries = [];
      activeCards = [];
      cards.clear();
      const under = (item) => item.type === 'section' || item.type === 'flow'; // other items lie on top of these
      const sections = items.filter(under).map(withSize).sort(sectionOrder);
      const objects = items.filter((item) => !under(item)).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
      // One rank is left free between them for the GPU canvas, which draws cards seen from afar (canvas-frames.js).
      board.style.setProperty('--cv-gpu-z', sections.length);
      const ranks = new Map([...sections, ...objects].map((item, i) => [item.id, i < sections.length ? i : i + 1]));
      for (const item of items) {
        let el;
        if (item.type === 'screen') {
          const override = responsiveKey(item.device);
          const key = JSON.stringify([item.screen, override]);
          const nth = counts.get(key) || 0;
          const entry = pool.get(item.screen).filter((c) => c.override === override)[nth] || createCard(byId.get(item.screen), item.device);
          counts.set(key, nth + 1);
          el = entry.el;
          if (!item.hidden) {
            activeCards.push(entry);
            if (!cards.has(item.screen)) cards.set(item.screen, entry);
          }
        } else {
          el = decoration(item);
          added.add(item.id);
        }
        el.hidden = !!item.hidden;
        el.style.zIndex = ranks.get(item.id);
        position(el, item.x, item.y);
        entries.push([item, el]);
      }
      if (unplaced.length) {
        const first = unplaced[0];
        unplacedLabel.hidden = false;
        position(unplacedLabel, first.x, first.y - 36);
      }
      for (const [id, el] of decorations) {
        if (!added.has(id)) { el.remove(); decorations.delete(id); flows.forget(id); }
      }
      // Links are drawn above all board objects, as in the automatic layout; connectors just under them.
      svg.style.zIndex = items.length + 2;
      conLayer.style.zIndex = items.length + 1;
    }
    if (!value) {
      connectors = [];
      for (const [id, el] of decorations) { el.remove(); flows.forget(id); }
      decorations.clear();
      svg.style.zIndex = '';
      board.style.removeProperty('--cv-gpu-z');
    }
    for (const [item, el] of entries) {
      el.dataset.boardId = item.id;
      el.classList.toggle('cv-locked', !!item.locked);
      // Screen-reader basics: every item is focusable, with its kind and name.
      if (savedLayout || ctx.board.editable()) {
        el.tabIndex = 0;
        el.setAttribute('role', 'group');
        el.setAttribute('aria-roledescription', item.type);
        el.setAttribute('aria-label', layerName(item, screenTitle, flows.title));
      }
    }
    const currentCards = new Set(activeCards);
    for (const c of oldActive) {
      if (!currentCards.has(c)) frames.unload(c);
    }
    sizeBoard();
    paintSectionMenu();
    redrawConnectors();
    const shownFlows = flowIds();
    void flows.onPage(shownFlows);
    count.textContent = designCount.textContent = shownFlows.length && !activeCards.length ? `${shownFlows.length} ${shownFlows.length === 1 ? 'flow' : 'flows'}`
      : `${activeCards.length} ${activeCards.length === 1 ? 'screen' : 'screens'}`;
    designCount.textContent += ' · click a layer to design it';
    pages.paint();
    paintEditors();
  }

  /** An item's live box (it follows a drag or a resize preview), for connector ends. */
  function liveBox(id) {
    const entry = entries.find(([item]) => item.id === id);
    if (!entry || entry[0].hidden) return null;
    return rel(entry[1]);
  }
  function redrawConnectors(ids = null) {
    conLayer.setAttribute('width', board.offsetWidth || 1);
    conLayer.setAttribute('height', board.offsetHeight || 1);
    const mids = drawConnectors(conLayer, connectors, ids ? (id) => ids.has(id) ? liveBox(id) : null : liveBox, editor?.connectorSelected());
    editor?.paintConnectorTools(mids);
  }

  function sizeBoard() {
    if (!savedLayout) {
      board.style.width = board.style.height = '';
      // The GPU canvas covers the window, not the board: leave it out of the board's size.
      board.classList.add('cv-measuring');
      const size = { left: 0, top: 0, w: board.scrollWidth, h: board.scrollHeight };
      board.classList.remove('cv-measuring');
      return size;
    }
    // The board's CSS box starts at the origin; Fit uses only what is on it, so moved-away items are not shrunk by empty space.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [item, el] of entries) {
      if (item.hidden) continue;
      const label = el.querySelector('.cv-section-label');
      left = Math.min(left, item.x - 20);
      top = Math.min(top, item.y - (label?.offsetHeight || 36) - 4);
      right = Math.max(right, item.x + el.offsetWidth + 40);
      bottom = Math.max(bottom, item.y + el.offsetHeight + 40);
    }
    if (left === Infinity) { left = top = 0; right = bottom = 80; }
    board.style.width = Math.max(80, right) + 'px';
    board.style.height = Math.max(80, bottom) + 'px';
    return { left, top, w: right - left, h: bottom - top };
  }

  function previewBox(el, item) {
    position(el, item.x, item.y);
    el.style.width = item.w + 'px';
    el.style.height = item.h === undefined ? '' : item.h + 'px';
    if (connectors.length) requestAnimationFrame(redrawConnectors);
  }

  function itemBox([item, el]) {
    if (item.type === 'text') return { ...item, h: el.offsetHeight };
    if (item.type === 'flow') return flows.sized(item);
    if (item.type !== 'screen') return item;
    const frame = pool.get(item.screen)[0].frame;
    const r = rel(el);
    return { x: item.x, y: item.y, w: r.w || frame.outerW, h: r.h || frame.outerH };
  }
  let loadedBoard, pageModel;
  function model() {
    const value = ctx.board.value();
    if (!value) return autoBoard;
    if (value !== loadedBoard) {
      loadedBoard = value;
      pageModel = pruneBoard(value, byId.keys());
    }
    return pageModel;
  }

  let moveFrame = 0;
  const editor = canvasEditor(ctx, viewport, {
    entries: () => entries,
    model,
    pageId: () => pageId,
    box: itemBox,
    dropBox([item, el]) {
      if (item.type !== 'screen' || item.hidden) return itemBox([item, el]);
      const card = rel(el), frame = rel(el.querySelector('.cv-frame'));
      return { x: item.x + frame.x - card.x, y: item.y + frame.y - card.y, w: frame.w, h: frame.h };
    },
    previewBox, annotationDraft,
    connectors: () => connectors,
    liveBox,
    exportImage: !ctx.static && !ctx.guest ? (item, format) => downloadBoardImage(ctx, { page: pageId, section: item.id, format }) : null,
    components: (item, anchor) => sectionComponents(item, anchor),
    redrawConnectors: () => redrawConnectors(),
    previewConnector: (from, to) => previewConnector(conLayer, from, to),
    toView: (p) => ({ x: tx + p.x * z, y: ty + p.y * z }),
    selection() { paintSectionMenu(); mountVisible(); props.update(); },
    point(clientX, clientY) {
      const r = board.getBoundingClientRect();
      return { x: Math.round((clientX - r.left) / z), y: Math.round((clientY - r.top) / z) };
    },
    zoom: () => z,
    moving() {
      if (moveFrame) return;
      moveFrame = requestAnimationFrame(() => { moveFrame = 0; drawArrows(); redrawConnectors(); frames.place(); mountVisible(); });
    },
  });

  // ---------- properties panel (right dock) ----------
  const itemTitle = (id, short = false) => {
    const item = pageOf(model())?.items.find((i) => i.id === id);
    if (!item) return short ? '—' : id;
    if (item.type === 'screen') return byId.get(item.screen)?.title || item.screen;
    if (item.type === 'flow') return item.name || flows.title(item.flow);
    if (short) return item.name || item.title || item.label || KIND_TITLE[item.type] || item.type;
    return item.name || item.title || item.label || (item.text || '').split('\n')[0].slice(0, 28) || item.alt || KIND_TITLE[item.type] || item.type;
  };
  const props = createBoardProps(ctx, {
    model,
    pageId: () => pageId,
    component: () => componentsView?.tweaks(),
    instanceSet: id=>instanceSets.get(decorations.get(id)),
    selection: () => editor.selectionRaw(),
    commit: (before, next) => ctx.board.commit(before, next),
    screenById: (id) => byId.get(id),
    screenTitle: (id) => byId.get(id)?.title || id,
    deviceOf: (id) => ctx.device(byId.get(id)?.device),
    itemTitle,
    openScreen: (id) => ctx.go('#/prototype?screen=' + encodeURIComponent(id) + '&solo=auto'),
    openFlow, flow: (id) => (m.flows || []).find((f) => f.id === id),
    selectItem: (id) => { editor.pickAny(id); focusItem(id); },
    fitSection: (id) => { editor.pickAny(id); fitSection(); },
    deleteSelection: () => {
      const ids = editor.selectionRaw();
      if (!ids.size) return;
      const before = model();
      ctx.board.commit(before, removeItems(before, ids, pageId));
      editor.clearSelection();
    },
    onOpenChange: () => ctx.renderTopbar(),
  });
  const propsSupported = () => !isFullPage() || (isComponents() && (canvasParams.has('component') || canvasParams.has('focus') || !['grid','list'].includes(canvasParams.get('view'))));
  const closeProps = () => props.setOpen(false);


  // ---------- right-click menus ----------
  const patchItem = (item, changes) => {
    const before = model();
    const board = updateBoardItems(before, [{ ...item, ...changes }], pageId);
    if (board !== before) ctx.board.commit(before, board);
  };
  const deleteBoardItems = (ids) => {
    if (!ids.size) return;
    const before = model();
    ctx.board.commit(before, removeItems(before, ids, pageId));
    editor.clearSelection();
  };
  const openItemProps = (item) => { editor.pickAny(item.id); props.setOpen(true); };
  const frontZ = () => Math.max(0, ...(pageOf(model())?.items || []).map((i) => i.z || 0)) + 1;
  const backZ = () => Math.min(0, ...(pageOf(model())?.items || []).map((i) => i.z || 0)) - 1;
  const toggleItem = (item, key) => patchItem(item, { [key]: !item[key] });
  const deleteOne = (item) => () => deleteBoardItems(new Set([item.id]));

  function itemMenu(item, x, y) {
    const kind = KIND_TITLE[item.type] || 'Object';
    const icon = item.type === 'sticky' ? CTX_ICONS.sticky : item.type === 'text' ? I.text : item.type === 'image' ? I.image
      : item.type === 'shape' || item.type === 'connector' ? I.vector : I.frame;
    const selectedIds = editor.selectionRaw();
    const picked = (pageOf(model())?.items || []).filter((i) => selectedIds.has(i.id));
    if (picked.length > 1) {
      contextMenu({ x, y, label: `${picked.length} objects`, items: [
        ...(!ctx.guest && picked.every(i=>i.type==='component') ? [{label:'Save pattern',icon:I.grid,run:()=>patternDialog(ctx,picked)}] : []),
        ...(!ctx.static && !ctx.guest ? [{label:'Create component from selection',icon:I.grid,run:()=>generate(ctx,pageId,
          'Compose a reusable component from these board items. Preserve layout, props and token bindings.\n'+JSON.stringify(picked))}] : []),
        { label: 'Properties', hint: 'I', icon, run: () => props.setOpen(true) },
        { sep: true },
        { label: 'Bring to front', icon: CTX_ICONS.front, run: () => { const before = model(); ctx.board.commit(before, updateBoardItems(before, picked.map((i) => ({ ...i, z: frontZ() })), pageId)); } },
        { label: 'Send to back', icon: CTX_ICONS.back, run: () => { const before = model(); ctx.board.commit(before, updateBoardItems(before, picked.map((i) => ({ ...i, z: backZ() })), pageId)); } },
        { label: 'Lock all', icon: CTX_ICONS.lock, run: () => { const before = model(); ctx.board.commit(before, updateBoardItems(before, picked.map((i) => ({ ...i, locked: true })), pageId)); } },
        { label: 'Hide all', icon: I.eyeOff, run: () => { const before = model(); ctx.board.commit(before, updateBoardItems(before, picked.map((i) => ({ ...i, hidden: true })), pageId)); } },
        { sep: true },
        { label: 'Delete all', danger: true, icon: I.close, run: () => deleteBoardItems(new Set(picked.map((i) => i.id))) },
      ] });
      return;
    }

    const items = [];
    if (item.type === 'component' && !item.locked) {
      items.push({label:'Configure component', icon:I.design, run:()=>configure(ctx,item,changes=>{
        const current = pageOf(model()).items.find(i=>i.id===item.id);
        if (current && !current.locked) patchItem(current,changes);
      })}, {label:'Duplicate component', icon:I.grid, run:()=>{
        const { id, parent, ...draft } = item;
        editor.insertComponent({...draft, x:item.x+item.w+24});
      }});
    }
    if (item.type === 'screen') {
      const sc = byId.get(item.screen);
      items.push({ label: 'Open in Prototype', hint: '↵', icon: I.chevron, run: () => ctx.go('#/prototype?screen=' + encodeURIComponent(item.screen) + '&solo=auto') });
      for (const it of clipItems(ctx, sc)) items.push({ label: 'Clip content', checked: clips(sc), run: it.run });
      items.push({ label: 'State grid', icon: I.grid, run: () => ctx.go(gridHash({ screen: item.screen })) });
      if (m.cover !== item.screen && !ctx.static && !ctx.guest) items.push({ label: 'Set as cover', icon: I.image, run: async () => {
        const r = await fetch('__fs/cover', { method: 'POST', body: JSON.stringify({ screen: item.screen }) }).then((r2) => r2.json()).catch(() => ({}));
        ctx.toast(r.ok ? `“${sc?.title || item.screen}” is the cover now` : r.error || 'Could not set the cover', r.ok ? 'info' : 'error');
      } });
    } else if (item.type === 'flow') {
      if (flows.has(item.flow)) items.push({ label: 'View in Flow', icon: I.chevron, run: () => openFlow(item.flow) });
    } else if (item.type === 'section') {
      items.push({ label: 'Fit to contents', icon: I.wrap, run: () => { editor.pickAny(item.id); fitSection(); } });
    } else if (item.type === 'connector') {
      const set = (changes) => patchItem(item, changes);
      items.push(
        { label: 'Elbow', checked: (item.line || 'elbow') === 'elbow', run: () => set({ line: 'elbow' }) },
        { label: 'Straight', checked: item.line === 'straight', run: () => set({ line: 'straight' }) },
        { sep: true },
        { label: 'Solid', checked: (item.style || 'solid') === 'solid', run: () => set({ style: 'solid' }) },
        { label: 'Dashed', checked: item.style === 'dashed', run: () => set({ style: 'dashed' }) },
        { sep: true },
        { label: 'Arrow end', checked: (item.head || 'arrow') === 'arrow', run: () => set({ head: 'arrow' }) },
        { label: 'No end', checked: item.head === 'none', run: () => set({ head: 'none' }) });
    }
    if (items.length) items.push({ sep: true });
    items.push({ label: 'Properties', hint: 'I', icon, run: () => openItemProps(item) });
    if (item.type === 'sticky' || item.type === 'text' || item.type === 'shape') {
      items.push({ label: item.text ? 'Edit text' : 'Add text', icon: I.text, run: () => { openItemProps(item); requestAnimationFrame(() => document.querySelector('.bp-panel textarea')?.focus()); } });
    }
    items.push({ sep: true });
    items.push({ label: 'Bring to front', icon: CTX_ICONS.front, run: () => patchItem(item, { z: frontZ() }) });
    items.push({ label: 'Send to back', icon: CTX_ICONS.back, run: () => patchItem(item, { z: backZ() }) });
    items.push({ label: item.locked ? 'Unlock' : 'Lock', icon: item.locked ? CTX_ICONS.unlock : CTX_ICONS.lock, run: () => toggleItem(item, 'locked') });
    items.push({ label: item.hidden ? 'Show' : 'Hide', icon: item.hidden ? I.eye : I.eyeOff, run: () => toggleItem(item, 'hidden') });
    items.push({ sep: true });
    items.push({ label: item.type === 'connector' ? 'Delete connector' : `Delete ${kind.toLowerCase()}`, danger: true, icon: I.close, run: deleteOne(item) });
    contextMenu({ x, y, label: `${kind} actions`, items });
  }

  const shelf = componentShelf(ctx,root,viewport,(story,x,y)=>{
    if (isFullPage() || !ctx.board.editable()) return;
    const r = board.getBoundingClientRect();
    editor.insertComponent({type:'component',story:story.id,name:story.title,args:{...ctx.components.values(story.id)},
      x:Math.round((x-r.left)/z)-180,y:Math.round((y-r.top)/z)-120,w:360,h:240});
  });

  function insertComponent(x, y) {
    const rect = board.getBoundingClientRect();
    const targetPage = pageId;
    const point = { x: Math.round((x - rect.left) / z), y: Math.round((y - rect.top) / z) };
    configure(ctx, null, props => {
      if (pageId === targetPage) editor.insertComponent({ type:'component', ...point, w:360, h:240, ...props });
    });
  }

  /** Every flow that is not on this page yet, one section each, from this point down. */
  function insertFlows(x, y) {
    const rect = board.getBoundingClientRect(), before = model();
    const next = addFlows(before, flowsToAdd(pageOf(before), m.flows), (flow) => flows.layoutOf(flow.id).h,
      { x: (x - rect.left) / z, y: (y - rect.top) / z }, pageId);
    ctx.board.commit(before, next.board);
    requestAnimationFrame(fit);
  }

  function emptyMenu(x, y) {
    const editable = ctx.board.editable() && !ctx.present;
    const items = [];
    if (editable) {
      if (model().patterns?.length) items.push({label:'Insert pattern', icon:I.grid,run:()=>patternDialog(ctx,null,id=>{
        const before = model(), rect = board.getBoundingClientRect();
        const result = insertPattern(before,id,pageId,{x:Math.round((x-rect.left)/z),y:Math.round((y-rect.top)/z)});
        ctx.board.commit(before,result.board);
      })});
      items.push(
        { label: 'Add component', icon: I.grid, run: () => insertComponent(x,y) },
        ...(flowsToAdd(pageOf(model()), m.flows).length ? [{ label: 'Add user flows', icon: I.frame, run: () => insertFlows(x, y) }] : []),
        { label: 'Add sticky note', hint: 'N', icon: CTX_ICONS.sticky, run: () => { editor.setPlacement('sticky'); ctx.renderTopbar(); } },
        { label: 'Add text', icon: I.text, run: () => { editor.setPlacement('text'); ctx.renderTopbar(); } },
        { label: 'Add shape', hint: 'O', icon: I.vector, run: () => { editor.setPlacement('shape'); ctx.renderTopbar(); } },
        { label: 'Add connector', hint: 'X', icon: I.vector, run: () => { editor.setPlacement('connector'); ctx.renderTopbar(); } },
        { label: 'Draw section', icon: I.frame, run: () => { editor.setDrawing(true); ctx.renderTopbar(); } },
        { sep: true },
        { label: 'Tidy up', icon: CTX_ICONS.tidy, run: () => tidy() },
        { label: 'Fit to view', hint: 'F', icon: I.frame, run: () => fit() },
        { sep: true });
    } else {
      items.push({ label: 'Fit to view', hint: 'F', icon: I.frame, run: () => fit() }, { sep: true });
    }
    items.push(
      { label: 'Properties', hint: 'I', icon: I.design, run: () => props.setOpen(true) },
      { sep: true },
      { label: 'Pages & Layers', hint: 'L', checked: layersOpen(), icon: I.layers, run: () => setLayersOpen(!layersOpen()) },
      { label: 'Manifest arrows', checked: showArrows(), run: () => arrowsToggle.click() },
      { label: 'Screen notes', checked: showNotes(), run: () => notesToggle.click() },
      { sep: true },
      { label: 'Zoom to 100%', run: () => zoomAt(1, viewport.clientWidth / 2, viewport.clientHeight / 2) });
    contextMenu({ x, y, label: 'Canvas', items });
  }

  viewport.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable="true"], .cv-section-tools, .cv-con-tools, .cm-pin, .fs-menu')) return;
    const conEl = e.target.closest('[data-connector]');
    const hitEl = e.target.closest('[data-board-id]');
    const item = conEl ? connectors.find((c) => c.id === conEl.dataset.connector)
      : hitEl ? entries.find(([, el]) => el === hitEl)?.[0]
      : e.target.closest('.cv-section-overlay') ? (pageOf(model())?.items || []).find((i) => editor.selectionRaw().has(i.id))
      : null;
    e.preventDefault();
    if (item) {
      if (!editor.selectionRaw().has(item.id) || editor.selectionRaw().size === 1) editor.pickAny(item.id);
      itemMenu(item, e.clientX, e.clientY);
    } else emptyMenu(e.clientX, e.clientY);
  });

  // ---------- layers panel (L) ----------
  const componentSidebar = () => pageOf(model())?.kind === 'components';
  function layersOpen() { return componentSidebar() ? ctx.prefs.componentLayers !== false : !!ctx.prefs.canvasLayers; }
  function setLayersOpen(v) {
    ctx.prefs[componentSidebar() ? 'componentLayers' : 'canvasLayers'] = !!v;
    ctx.savePrefs();
    side.classList.toggle('gone', !layersOpen());
    if (layersOpen()) layers.paint();
    ctx.renderTopbar();
    // Refit a fitted board, but keep a manually positioned camera at its current zoom.
    if (boardPage()) boardPage().fit();
    else if (!isFullPage() && fitted) fit();
  }
  // ---------- branch-backed iteration pages (B5): the page's screens load from the branch's own app ----------
  let branchInfo = {}, branchKey = 'null', branchTimer = 0;
  const pageBranch = () => pageOf(model())?.branch?.slug || null;
  function applyBranch() {
    const slug = pageBranch();
    const st = slug && branchInfo[slug];
    const next = !slug ? null : st?.app?.state === 'ready' && st.app.kind === 'command' ? { url: st.app.url, slug }
      : { root: new URL(`__fs/branch/${slug}/`, document.baseURI).href, slug };
    const key = JSON.stringify(next && (st?.app?.state === 'ready' ? next : { ...next, waiting: st?.app?.state || 'unknown' }));
    if (key === branchKey) return;
    branchKey = key;
    ctx.appOverride = next;
    reloadAll();
  }
  async function refreshBranches() {
    if (ctx.static) return;
    const data = await fetch('__fs/branches', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
    if (!data) return;
    branchInfo = data.branches || {};
    applyBranch();
    pages.paint();
  }
  const pollBranches = () => { clearTimeout(branchTimer); branchTimer = setTimeout(async () => { if (pageBranch()) await refreshBranches(); pollBranches(); }, 5000); };

  const pages = createPages(ctx, {
    model, active: () => pageId, open: openCanvasPage, selected: editor.selectedIds,
    branch: (slug) => branchInfo[slug] || null,
    refreshBranches: () => refreshBranches(),
    centre: () => {
      const rect = viewport.getBoundingClientRect();
      const css = getComputedStyle(document.documentElement);
      const left = parseFloat(css.getPropertyValue('--dock-l')) || 0;
      const right = parseFloat(css.getPropertyValue('--dock-w')) || 0;
      return { x: (rect.width / 2 + (left - right) / 2 - tx) / z, y: (rect.height / 2 - ty) / z };
    },
    unplaced: unplacedOn,
    flowHeight: (flow) => flows.layoutOf(flow.id).h,
    items: (page, data = model()) => [...page.items, ...unplacedOn(data, page)],
    link(id, focusSingle) {
      const items = ctx.board.value()?.pages.find((p) => p.id === id)?.items.filter((i) => i.type === 'screen' && !i.hidden);
      ctx.setHash(canvasPageHash(id, focusSingle && items?.length === 1 ? { focus: items[0].screen } : {}));
    },
  });
  layers = createLayers(side, {
    model, page: pageOf, pages: pages.panel,
    selected: () => editor.selectionRaw(),
    select(id) {
      editor.pickAny(id);
      const conn = connectors.some((c) => c.id === id);
      if (!conn) focusItem(id) || editor.pickAny(id);
      layers.paint();
    },
    commit: (before, next) => ctx.board.commit(before, next),
    editable: () => ctx.board.editable() && !ctx.present,
    context(id, x, y) {
      const item = (pageOf(model())?.items || []).find((i) => i.id === id);
      if (!item) return;
      if (!editor.selectionRaw().has(id)) editor.pickAny(id);
      itemMenu(item, x, y);
    },
    screenTitle, flowTitle: flows.title,
    pageTree: () => { ctx.onBoardState?.(); return pageView()?.layerTree?.() || null; }, // (every repaint, so the bar follows the page)
    icons: ctx.design.icons,
    // A screen's own layers come from its live app (Design mode's tree). A screen far off view isn't running:
    // zoom to it first, then read.
    screenTree(id, sets) {
      return withLayerFrame(id, (frame) => ctx.design.screenTree(frame, sets));
    },
    async pickInScreen(id, node) {
      const ok = await withLayerFrame(id, (frame, card) => {
        designCard = card;
        return ctx.design.pickInScreen(frame, node);
      }, false);
      if (!ok) ctx.toast('Could not open that layer in Design.');
    },
  });
  /** The Tokens, Components or Docs view of the page that is open (null for a board page). */
  const pageView = () => { const k = pageOf(model())?.kind; return k === 'tokens' ? tokensView : k === 'components' ? componentsView : k === 'docs' ? docsView : null; };
  ctx.refreshLayers = () => layers?.paint();
  /** The part of a screen at a point. A card that shows its picture starts its app first. */
  async function inspectCard(c, at) {
    const f = c.frame, asleep = !f.bridge;
    if (aimed !== c) { aimed = c; mountVisible(); }
    if (asleep) await waitFor(() => f.bridge || aimed !== c, 8000, 60);
    // Just started, the app may not have drawn yet.
    for (let tries = asleep ? 12 : 1; f.bridge; tries--) {
      const part = await f.rpc('inspect', at, 1500).catch(() => null);
      if (tries <= 1 || aimed !== c || (part && !['body', 'html', 'none'].includes(part.tag))) return part;
      await new Promise((r) => setTimeout(r, 120));
    }
    return null;
  }
  async function withLayerFrame(id, fn, missing = { message: 'This screen has no Flowstage bridge, so its layers can’t be read.' }) {
    const c = activeCards.find((card) => card.el.dataset.boardId === id);
    if (!c) return missing;
    const hold = { card: c };
    treeFrames.add(hold);
    if (!c.frame.bridge) focusItem(id);
    frames.reconcile();
    const frame = c.frame;
    try {
      await waitFor(() => frame.bridge || !treeFrames.has(hold), 8000, 80);
      if (treeFrames.has(hold) && frame.bridge) return await fn(frame, c);
      return missing;
    } finally {
      treeFrames.delete(hold);
      mountVisible();
    }
  }
  side.classList.toggle('gone', !layersOpen());

  let scaledAt, fitted = false;
  function apply(autoFit = false) {
    fitted = autoFit;
    board.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
    paintBoardBar();
    ctx.prefs.zoom[zoomKey()] = { z, tx, ty }; ctx.savePrefs();
    frames.move();
    editor.paintOverlay();
    editor.paintConnectorTools();
  }
  /** What keeps its size on screen at any zoom (section titles, pins, badges) catches up when the zoom rests. */
  function settleView() {
    if (scaledAt === z) return;
    scaledAt = z;
    for (const el of decorations.values()) if (el.dataset.type === 'section' || el.dataset.type === 'flow') el.style.setProperty('--cv-z', z);
    ctx.comments.rescale(); ctx.design.rescale();
  }
  function zoomAt(nz, cx, cy) {
    nz = Math.min(2, Math.max(MIN_ZOOM, nz));
    tx = cx - (cx - tx) * (nz / z); ty = cy - (cy - ty) * (nz / z); z = nz; apply();
  }
  function fit() {
    // Frame the board in the space the side panels leave free (Layers or Design on the left, Tweaks/Comments on the right).
    const css = getComputedStyle(document.documentElement);
    const inL = parseFloat(css.getPropertyValue('--dock-l')) || 0, inR = parseFloat(css.getPropertyValue('--dock-w')) || 0;
    const W = viewport.clientWidth - inL - inR, H = viewport.clientHeight;
    const { left, top, w, h } = sizeBoard();
    const topPad = savedLayout ? 108 : 68; // section labels sit above saved cards
    const bottomPad = parseFloat(css.getPropertyValue('--tool-space')) || 82;
    z = Math.min(1, (W - 80) / w, (H - topPad - bottomPad) / h);
    z = Math.max(MIN_ZOOM, z);
    tx = inL + (W - w * z) / 2 - left * z;
    ty = Math.max(topPad, (H - h * z + topPad - bottomPad) / 2) - top * z;
    apply(true);
  }
  /** Tidy up: the selection (2+ items) in even rows, or with nothing selected the whole page (sections stacked, members in rows). */
  function tidy() {
    if (!ctx.board.editable() || ctx.present) return;
    const before = model();
    const items = pageOf(before).items;
    const boxes = new Map(entries.map((entry) => [entry[0].id, itemBox(entry)]));
    const boxOf = (item) => boxes.get(item.id) || item;
    const ids = editor.selectedIds();
    const picked = items.filter((item) => ids.has(item.id) && !item.locked && !item.hidden);
    let updates, page = false;
    // A section in the selection: tidy inside it (and stack several). Two or more items: just those. Nothing: the page.
    if (picked.some((item) => item.type === 'section')) updates = tidyPage(items, boxOf, { only: ids });
    else if (picked.length >= 2) {
      const at = tidyBoxes(picked.map((item) => ({ ...boxOf(item), id: item.id })));
      updates = picked.filter((item) => at.has(item.id)).map((item) => ({ ...item, ...at.get(item.id) }));
    } else { updates = tidyPage(items, boxOf); page = true; }
    const next = updateBoardItems(before, updates, pageId);
    if (next === before) { ctx.toast?.('Already tidy.'); return; }
    ctx.board.commit(before, next);
    if (page) requestAnimationFrame(fit);
  }
  function focus(id) {
    const c = cards.get(id); if (!c) return;
    const W = viewport.clientWidth, H = viewport.clientHeight;
    const r = rel(c.el);
    z = Math.min(1, (H - 120) / r.h, (W - 120) / r.w);
    tx = W / 2 - (r.x + r.w / 2) * z; ty = H / 2 - (r.y + r.h / 2) * z; apply();
    editor.pickScreen(id);
  }
  /** Zoom to any board item (a sticky, text, image) and select it. */
  function focusItem(id) {
    const entry = entries.find(([item]) => item.id === id && !item.hidden);
    if (!entry) return false;
    const b = itemBox(entry), W = viewport.clientWidth, H = viewport.clientHeight;
    z = Math.max(.05, Math.min(1, (W - 240) / b.w, (H - 240) / b.h));
    tx = W / 2 - (b.x + b.w / 2) * z; ty = H / 2 - (b.y + b.h / 2) * z; apply();
    editor.pickSection(entry[0]);
    return true;
  }
  /** Shift+2: zoom to the selection. */
  function zoomToSelection() {
    const ids = editor.selectedIds();
    const boxes = entries.filter(([item]) => ids.has(item.id)).map(itemBox);
    if (!boxes.length) return;
    const b = unionBox(boxes), W = viewport.clientWidth, H = viewport.clientHeight;
    z = Math.max(.05, Math.min(2, (W - 200) / b.w, (H - 220) / b.h));
    tx = W / 2 - (b.x + b.w / 2) * z; ty = H / 2 - (b.y + b.h / 2) * z; apply();
  }
  function focusSection(id) {
    const found = pageOf(model())?.items.find((item) => (item.type === 'section' || item.type === 'flow') && item.id === id && !item.hidden);
    if (!found) return;
    cancelAnimationFrame(pageFit);
    const item = withSize(found);
    const W = viewport.clientWidth, H = viewport.clientHeight;
    z = Math.max(.05, Math.min(1, (W - 120) / item.w, (H - 210) / item.h));
    tx = W / 2 - (item.x + item.w / 2) * z;
    ty = (H + 70) / 2 - (item.y + item.h / 2) * z;
    apply();
    editor.pickSection(item);
  }

  /** #/canvas?flow=<id>&step=<n>: that flow's section, or one step of it large enough to read. */
  function focusFlow(params) {
    const id = params.get('flow'), step = params.has('step') ? Number(params.get('step')) : null;
    let found = findFlow(model(), id, pageId);
    if (!found && flows.has(id) && params.has('add') && ctx.board.editable()) {
      placeFlow(id);
      found = findFlow(model(), id, pageId);
      if (found) ctx.toast(`Added to the page “${found.page.name}”`);
    }
    if (!found) { ctx.toast(flows.has(id) ? 'This flow is not on the Canvas.' : `There is no flow “${id}”.`); return fit(); }
    ctx.setHash('#/canvas?' + new URLSearchParams({ flow: id, ...(step != null && { step }) }));
    switchPage(found.page.id);
    pageIndex = model().pages.findIndex((page) => page.id === pageId);
    focusSection(found.item.id);
    const card = flows.layoutOf(id).cards.find((c) => c.n === step);
    if (!card) return;
    const W = viewport.clientWidth, H = viewport.clientHeight;
    z = Math.max(.05, Math.min(1, (W - 240) / card.w, (H - 260) / (card.h + FLOW_TITLE)));
    tx = W / 2 - (found.item.x + card.x + card.w / 2) * z;
    ty = (H - 10) / 2 - (found.item.y + card.y + (card.h - FLOW_TITLE) / 2) * z;
    apply();
    flows.point(found.item.id, step);
  }
  /** Put a flow that is on no page under the others, or start a page with every flow. */
  function placeFlow(id) {
    const before = model(), height = (flow) => flows.layoutOf(flow.id).h;
    const home = before.pages.find((page) => !page.archived && page.items.some((item) => item.type === 'flow'));
    if (home) {
      const bottom = Math.max(...home.items.map((item) => item.y + (withSize(item).h || 1000)));
      const x = home.items.find((item) => item.type === 'flow').x;
      ctx.board.commit(before, addFlows(before, m.flows.filter((flow) => flow.id === id), height, { x, y: bottom + FLOW_STACK }, home.id).board);
    } else {
      const { board: next, page } = addPage(before, 'flows');
      ctx.board.commit(before, addFlows(next, m.flows, height, { x: 40, y: 40 }, page.id).board);
    }
  }

  /** A section's Components menu: what its screens are built from, read from their live component trees. */
  function sectionComponents(item, anchor) {
    if (!ctx.whereUsed) return ctx.toast?.('The where-used map is not available here.');
    const ids = [...new Set((pageOf(model())?.items || [])
      .filter((entry) => entry.type === 'screen' && entry.parent === item.id && !entry.hidden)
      .map((entry) => entry.screen))];
    if (!ids.length) return ctx.toast?.('This section has no screens.');
    const state = ctx.whereUsed.status();
    if (state.reason === 'canvas') return ctx.toast?.('The where-used map isn’t available for canvas-rendered apps.');
    const open = () => {
      if (!anchor.isConnected) return;
      const used = ctx.whereUsed.componentsForScreens(ids);
      const items = used.length
        ? used.map((component) => ({ value: component.name, label: component.name, detail: `${component.count} of ${ids.length} screens`,
          group: component.count === ids.length ? 'On every screen' : 'On some screens' }))
        : [{ action: true, label: state.available ? 'No named components in this section' : 'No named components found' }];
      const picker = menu({ title: 'Components in this section', items, onPick: (name) => {
        const component = ctx.whereUsed.component(name);
        const first = component?.screens.find((id) => ids.includes(id));
        if (first) focus(first);
      } });
      anchor.after(picker);
      picker.classList.add('cv-section-components-menu');
      picker.open();
      const observer = new MutationObserver(() => {
        if (picker.getAttribute('aria-expanded') === 'false') { observer.disconnect(); picker.remove(); }
      });
      observer.observe(picker, { attributes: true, attributeFilter: ['aria-expanded'] });
    };
    if (!state.complete) {
      const label = anchor.textContent;
      anchor.disabled = true;
      anchor.textContent = 'Reading…';
      ctx.whereUsed.ensure().then(open).catch(() => ctx.toast?.('Could not read the screens’ components.', 'error'))
        .finally(() => { anchor.disabled = false; anchor.textContent = label; });
      return;
    }
    open();
  }

  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomAt(z * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    else { tx -= e.deltaX; ty -= e.deltaY; apply(); }
  }, { passive: false });
  let drag = null;
  viewport.addEventListener('pointerdown', (e) => {
    if (!editor.panAllowed(e) || (e.button !== 0 && e.button !== 1)) return;
    drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false, id: e.pointerId };
  });
  viewport.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    // Picking a part, a click that slips a little is still a click.
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > (ctx.comments.isPinning() ? 12 : 3)) { drag.moved = true; viewport.classList.add('panning'); viewport.setPointerCapture(drag.id); }
    if (!drag.moved) return;
    tx = drag.tx + dx; ty = drag.ty + dy; apply();
  });
  function stopPan() {
    viewport.classList.remove('panning');
    const prior = drag;
    setTimeout(() => { if (drag === prior) drag = null; }, 0);
  }
  viewport.addEventListener('pointerup', stopPan);
  viewport.addEventListener('pointercancel', stopPan);
  viewport.addEventListener('click', (e) => { if (drag && drag.moved) e.stopPropagation(); }, true);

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
    const auto = savedLayout ? null : sizeBoard();
    const bw = auto ? auto.w : board.offsetWidth, bh = auto ? auto.h : board.offsetHeight;
    svg.setAttribute('width', bw); svg.setAttribute('height', bh);
    svg.innerHTML = `<defs><marker id="cv-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--arrow)"/></marker></defs>`;
    for (const [id, c] of cards) {
      if (!c.screen.links?.some((l) => cards.has(l.to))) continue;
      const fr = rel(c.el.querySelector('.cv-frame'));
      c.screen.links.forEach((l, i) => {
        const t = cards.get(l.to);
        if (!t) return;
        const tr = rel(t.el.querySelector('.cv-frame'));
        const off = c.frame.screenOffset;
        const pt = l.at || (l.target && typeof l.target === 'object' ? l.target : null) || resolved.get(`${id}>${l.to}#${i}`) || c.rects?.[l.target];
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
          dot.setAttribute('cx', sx); dot.setAttribute('cy', sy); dot.setAttribute('r', 9); dot.setAttribute('class', 'cv-hot');
          svg.append(dot);
        }
        if (l.label) {
          // In the gap between the two screens, not on top of either.
          const gapX = dir === 'h' ? (ex > sx ? (fr.x + fr.w + ex) / 2 : (fr.x + ex) / 2) : (sx + ex) / 2;
          const mx = gapX, my = dir === 'h' ? ey - 22 : (sy + ey) / 2;
          const g = document.createElementNS(NS, 'g');
          g.innerHTML = `<foreignObject x="${mx - 110}" y="${my - 16}" width="220" height="40"><div xmlns="http://www.w3.org/1999/xhtml" class="cv-label"><span>${esc(l.label)}</span></div></foreignObject>`;
          svg.append(g);
        }
      });
    }
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- review status: a pill on each card, the summary in the tool bar narrows the board to one status ----------
  const soSummary = h('span', { class: 'so-slot so-tools' });
  function paintVariations() {
    const tasks = new Map();
    const request = pageOf(model())?.iteration?.request;
    const task = request && ctx.comments.all().find((c) => c.id === request && c.context?.kind === 'variations' && c.context.page === pageId);
    if (Array.isArray(task?.context.variants)) {
      for (const { id } of task.context.variants) tasks.set(id, task);
    }
    for (const entry of activeCards) {
      paintVariationCard(ctx, entry, tasks.get(entry.screen.id), model);
      paintFigmaWaiting(ctx, entry.screen, entry.frame);
    }
  }

  function paintSignoff() {
    paintVariations();
    if (!ctx.signoff) return;
    for (const c of activeCards) {
      const id = c.screen.id;
      c.el.querySelector('.cv-title > .so-slot')?.replaceChildren(ctx.signoff.pill('screen', id));
      c.el.classList.toggle('so-dim', !ctx.signoff.matches('screen', id));
    }
    const sum = ctx.signoff.summary('screen');
    soSummary.replaceChildren(...(sum ? [sum] : []));
    soSummary.hidden = !sum;
    mountVisible(); // dimmed cards are dimmed on the GPU canvas too
  }

  // ---------- toolbar ----------
  const sectionNav = h('span', { class: 'cv-section-nav' });
  const compare = compareSelectionButton(ctx, () => pageOf(model()), () => entries, editor.selectedIds);
  let sectionMenuKey;
  function paintSectionMenu() {
    compare.paint();
    if (layersOpen()) layers?.paint();
    const sections = (pageOf(model())?.items || []).filter((item) => (item.type === 'section' || item.type === 'flow') && !item.hidden);
    const canWrap = editor.canWrap();
    const key = JSON.stringify([sections.map(({ id, title }) => [id, title]), canWrap]);
    if (key === sectionMenuKey) return;
    sectionMenuKey = key;
    if (sectionNav.firstChild?.getAttribute('aria-expanded') === 'true') closeMenu();
    const items = sections.map((item) => ({ value: item.id, label: item.type === 'flow' ? itemTitle(item.id) : sectionTitle(item) }));
    if (canWrap) items.push({ action: true, label: 'Section from selection', detail: '⌘/Ctrl+Alt+G' });
    if (!items.length) { sectionNav.replaceChildren(); return; }
    const button = menu({ items, value: null, title: 'Jump to a section', class: 'cv-sections',
      onPick: (id, item) => {
        if (item.action) editor.wrap();
        else {
          ctx.setHash(canvasPageHash(pageId, { section: id }));
          focusSection(id);
        }
      } });
    button.querySelector('.fs-menu-cur').textContent = 'Sections';
    sectionNav.replaceChildren(button);
  }

  const count = h('span', { class: 'muted cv-hint', title: 'Double-click a screen to open it in Prototype' });
  const designCount = h('span', { class: 'muted cv-hint-ds' });
  // The zoom bar is the shared one (zoom-controls.js). On a Tokens, Components or Docs page in Board view it drives that page's board.
  const boardPage = () => { const b = pageView()?.board; return b && b.mode() === 'board' ? b : null; };
  const zc = zoomControls({ out: () => zoomStep(1 / 1.25), inn: () => zoomStep(1.25), fit: () => fitAny() });
  const zoomLabel = zc.label;
  function zoomStep(f) { const b = boardPage(); if (b) b.zoomBy(f); else zoomAt(z * f, viewport.clientWidth / 2, viewport.clientHeight / 2); }
  function fitAny() { const b = boardPage(); if (b) b.fit(); else fit(); }
  function tidyAny() { const b = boardPage(); if (b) b.tidy(); else tidy(); }
  const BAR_ICON = (d) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  function toolbarItems() {
    const tools = pageView()?.toolbarItems?.() || [];
    const b = boardPage();
    if (!ctx.static && !ctx.guest) {
      if (isDocs()) tools.push({id:'new-guide',label:'New guide',icon:BAR_ICON('<path d="M8 1v14M1 8h14"/>'),onclick:()=>editGuide(ctx,null,()=>ctx.view.reload())});
      if (!isFullPage() && model().patterns?.length && m.components?.gallery && m.app)
        tools.push({id:'build-screens',label:'Create screens from patterns',icon:I.grid,onclick:()=>buildScreens(ctx)});
      if (isComponents() || isDocs() || isTokensPage()) tools.push({id:'system-health',label:'Design system health',icon:BAR_ICON('<path d="M1 8h3l2-5 4 10 2-5h3"/>'),onclick:()=>health(ctx,pageId)});
      if (isComponents()) tools.push(
        {id:'discover', label:'Scan repository',icon:BAR_ICON('<circle cx="6.5" cy="6.5" r="4.5"/><path d="m10 10 4 4"/>'),onclick:()=>scan(ctx,pageId)},
        {id:'generate',label:'Generate component',icon:BAR_ICON('<path d="M8 1v14M1 8h14"/>'),onclick:()=>generate(ctx,pageId)});
      if ((isComponents() || isDocs() || isTokensPage()) && m.library) tools.push({id:'manage-libraries',label:'Manage libraries',icon:I.layers,onclick:()=>manageLibraries(ctx)});
      if ((isComponents() || isDocs() || isTokensPage()) && !m.library) tools.push({id:'connect-library',label:'Connect a design system',icon:BAR_ICON('<path d="M7 5l2-2a3 3 0 0 1 4 4l-2 2M9 11l-2 2a3 3 0 0 1-4-4l2-2M5 11l6-6"/>'),onclick:()=>openLibraryConnect({onConnected:()=>location.reload()})});
    }
    if (isComponents() || isDocs()) tools.push({
      id: 'refresh-page', label: isDocs() ? 'Refresh docs' : 'Refresh components', key: 'R',
      icon: BAR_ICON('<path d="M13 6a5.3 5.3 0 1 0 0 4M13 2v4H9"/>'), onclick: () => ctx.view.reload(),
    });
    if (!isFullPage() && ctx.board.editable() && m.components) tools.push({id:'component-shelf',label:'Insert components',
      icon:BAR_ICON('<path d="m8 1 3 3-3 3-3-3zM4 5l3 3-3 3-3-3zm8 0 3 3-3 3-3-3zM8 9l3 3-3 3-3-3z"/>'),onclick:shelf.toggle});
    if (b || (!isFullPage() && ctx.board.editable())) tools.push({
      id: 'tidy', label: 'Tidy up', key: b ? '' : 'Ctrl+Alt+T', icon: I.grid, onclick: tidyAny,
    });
    if (b) tools.push(
      { id: 'snap', label: 'Snap', pressed: b.snapOn(), icon: BAR_ICON('<path d="M3.5 3v5.2a4.5 4.5 0 0 0 9 0V3"/><path d="M3.5 5.5h3M9.5 5.5h3"/>'),
        onclick: () => { b.toggleSnap(); ctx.renderTopbar(); } },
      { id: 'restore-layout', label: 'Restore layout', icon: BAR_ICON('<path d="M3 8a5 5 0 1 0 1.6-3.7"/><path d="M3 2.8v3.1h3.1"/>'), onclick: () => b.restore() });
    return tools;
  }
  /** The bar shows the page board's controls and zoom while a page is a board. */
  function paintBoardBar() {
    const b = boardPage();
    root.classList.toggle('cv-pageboard', !!b);
    const text = Math.round((b ? b.zoom() : z) * 100) + '%';
    if (zoomLabel.textContent !== text) zoomLabel.textContent = text; // the same text again would still lay the page out
  }
  ctx.onBoardState = paintBoardBar;
  ctx.onBoardZoom = () => { if (boardPage()) paintBoardBar(); };
  root.addEventListener('fs-layout', () => { paintBoardBar(); ctx.renderTopbar?.(); });
  const tgl = (label, key, icon) => h('button', { class: 'tb-btn' + (ctx.prefs[key] !== false ? ' on' : ''), 'data-tb': label, 'aria-label': label, onclick: (e) => {
    ctx.prefs[key] = ctx.prefs[key] === false; ctx.savePrefs();
    e.currentTarget.classList.toggle('on', ctx.prefs[key] !== false);
    e.currentTarget.setAttribute('aria-pressed', String(ctx.prefs[key] !== false));
    board.classList.toggle('no-notes', !showNotes());
    requestAnimationFrame(drawArrows);
  }, html: icon, 'aria-pressed': String(ctx.prefs[key] !== false) });
  const arrowsToggle = tgl('Arrows', 'canvasArrows', CV_ICONS.arrows);
  const notesToggle = tgl('Notes', 'canvasNotes', CV_ICONS.notes);
  root.append(compare.el, zc.el,
    h('div', { class: 'cv-tools cv-nav' }, pages.switcher, sectionNav),
    h('div', { class: 'cv-tools cv-view' },
      arrowsToggle, notesToggle,
      imageOnly && !ctx.static && !ctx.guest ? h('button', { class: 'tb-btn', 'data-tb': 'Retake pictures', 'aria-label': 'Retake pictures', html: CV_ICONS.retake, onclick: () => fetch('__fs/shots/clear', { method: 'POST' }) }) : null,
      h('span', { class: 'sep' }),
      soSummary,
      count, designCount));

  // ---------- a Tokens page (Phase C) shows the design tokens instead of a board ----------
  let unmounted = false;
  const waiting = {}; // the params each page still loading was last opened with
  /** The function that makes a full page's view, or null while it loads; `paint` runs again once it is here. */
  function pageMaker(kind, paint, params) {
    if (pageViews[kind]) return pageViews[kind];
    const loading = kind in waiting;
    waiting[kind] = params || waiting[kind];
    if (!loading) PAGE_VIEWS[kind]().then((make) => {
      pageViews[kind] = make;
      if (unmounted) return;
      paint(waiting[kind]);
      paintBoardBar();
      layers.paint();
      props.update();
      ctx.renderTopbar();
    }).catch((error) => { if (!unmounted) ctx.toast(`Could not load this page. ${error.message}`, 'error'); })
      .finally(() => { delete waiting[kind]; });
    return null;
  }
  let codeView = null; // drawn over the page it was opened from, so the others go in below it, whichever loads first
  let componentsView = null;
  const isComponents = () => pageOf(model())?.kind === 'components';
  function paintComponentsPage(params) {
    root.classList.toggle('cv-components-page', isComponents());
    if (!isComponents()) { componentsView?.close(); return; }
    if (!componentsView) {
      const make = pageMaker('components', paintComponentsPage, params);
      if (!make) return;
      componentsView = make(ctx, { pageId: () => pageId, refreshProps: () => props.update() });
      root.insertBefore(componentsView.el, codeView?.el || null);
    }
    componentsView.open(params);
  }

  // ---------- a Docs page (Phase C7) shows the project's Markdown instead of a board ----------
  let docsView = null;
  const isDocs = () => pageOf(model())?.kind === 'docs';
  const isTokensPage = () => pageOf(model())?.kind === 'tokens';
  const isCode = () => canvasParams.has('code') || pageOf(model())?.kind === 'code';
  // Full pages hide drawing tools. Components supply their own Properties controls.
  const isFullPage = () => isComponents() || isDocs() || isTokensPage() || isCode();
  function paintCodePage() {
    root.classList.toggle('cv-code-page', isCode());
    side.classList.toggle('cp-pages-only', isCode());
    if (!isCode()) { codeView?.close(); return; }
    if (!codeView) {
      const make = pageMaker('code', paintCodePage);
      if (!make) return;
      codeView = make(ctx);
      root.append(codeView.el);
    }
    void codeView.open(canvasParams);
  }
  function paintDocsPage(params) {
    root.classList.toggle('cv-docs-page', isDocs());
    if (!isDocs()) { docsView?.close(); return; }
    if (!docsView) {
      const make = pageMaker('docs', paintDocsPage, params);
      if (!make) return;
      docsView = make(ctx, { pageId: () => pageId });
      root.insertBefore(docsView.el, codeView?.el || null);
    }
    docsView.open(params);
  }

  let tokensView = null;
  function paintTokensPage(params) {
    const isTokens = pageOf(model())?.kind === 'tokens';
    root.classList.toggle('cv-tokens-page', isTokens);
    if (!isTokens) return;
    if (!tokensView) {
      const make = pageMaker('tokens', paintTokensPage, params);
      if (!make) return;
      tokensView = make(ctx, {
        screens: () => screens,
        pageId: () => pageId,
        device: (id) => ctx.device(id),
        openScreen(id) {
          const page = model()?.pages.find((p) => p.kind !== 'tokens' && p.items.some((i) => i.type === 'screen' && i.screen === id));
          ctx.go(canvasPageHash(page?.id || 'main', { focus: id }));
        },
      });
      root.insertBefore(tokensView.el, codeView?.el || null);
    }
    tokensView.open(params);
  }

  function repaintPage() {
    side.classList.toggle('gone', !layersOpen());
    applyBranch();
    paintTokensPage();
    paintComponentsPage();
    paintDocsPage();
    paintCodePage();
    renderLayout();
    paintSignoff();
    editor.paint();
    layers.paint();
    drawArrows();
    mountVisible();
    ctx.comments.rescale();
    ctx.design.rescale();
    if (!propsSupported()) props.setOpen(false);
    else if (canvasParams.get('props')==='1' && !props.isOpen()) props.setOpen(true);
    props.update();
    ctx.renderTopbar();
  }

  let pageFit = 0; // a page seen for the first time is fitted, unless something on it is focused first
  function switchPage(id) {
    shelf.close();
    if (id === pageId) return false;
    layers.cancel();
    designCard = null;
    treeFrames.clear();
    editor.diskChanged();
    pageId = id;
    rememberPage();
    editor.clearSelection();
    resolved.clear();
    repaintPage();
    const saved = ctx.prefs.zoom[zoomKey()];
    if (saved) { ({ z, tx, ty } = saved); apply(); } else pageFit = requestAnimationFrame(fit);
    return true;
  }

  function openCanvasPage(id) {
    if ((id !== pageId || canvasParams.has('code') || isComponents()) && model()?.pages.some((p) => p.id === id)) ctx.go(canvasPageHash(id));
  }

  pageIndex = model()?.pages.findIndex((p) => p.id === pageId) ?? 0;
  rememberPage();
  apply();
  renderLayout();
  layers.paint();
  paintSignoff();
  if (!savedLayout) layoutAuto();
  requestAnimationFrame(() => {
    if (captureMode) return;
    if (p.has('flow')) focusFlow(p);
    else if (p.has('section')) focusSection(p.get('section'));
    else if (p.has('focus')) focus(p.get('focus'));
    else if (p.has('item')) focusItem(p.get('item'));
    else if (!p.has('z') && !saved) fit();
    drawArrows();
    mountVisible();
  });
  // Notes and fonts settle after first paint; arrows follow layout.
  const ro = new ResizeObserver(() => {
    frames.resize();
    if (savedLayout) sizeBoard();
    else layoutAuto();
    drawArrows();
    mountVisible();
  });
  ro.observe(board);
  ro.observe(viewport);
  for (const list of pool.values()) for (const c of list) ro.observe(c.el);

  refreshBranches();
  if (!captureMode) pollBranches();
  // Once, right after `flowstage import`: offer the app's routes as screens.
  if (!captureMode && !ctx.static && !ctx.guest) setTimeout(async () => {
    const { maybeOpenFindScreens } = await import('./find-screens.js');
    if (!unmounted) await maybeOpenFindScreens(ctx);
  }, 600);
  paintTokensPage(p);
  paintComponentsPage(p);
  paintDocsPage(p);
  paintCodePage();
  let exportRun = null;
  if (captureMode && !isFullPage()) {
    window.__fsImageExport = {
      groups(options) {
        if (options.page && pageId !== options.page) throw new Error('Unknown board page.');
        return capture().groups(options);
      },
      prepare(section) { exportRun = capture(); return exportRun.prepare(section); },
      shift(dx, dy) { return exportRun.shift(dx, dy); },
    };
  }
  function capture() {
    const page = pageOf(model());
    const layoutEntries = savedLayout ? entries : [
      ...entries,
      ...page.items.filter((item) => item.type === 'section').map((item, i) => [item, legacy.children[i]]),
    ];
    return captureCanvas({
      page, viewport, board, entries: layoutEntries, all: [...new Map([...page.items, ...layoutEntries.map(([item]) => item)].map((item) => [item.id, item])).values()],
      resetZoom() { z = 1; settleView(); board.style.transform = 'none'; },
      mount: (ids) => Promise.all([frames.capture(activeCards.filter((entry) => ids.has(entry.el.dataset.boardId))),
        flows.ready(page.items.filter((item) => item.type === 'flow' && ids.has(item.id)).map((item) => item.flow))]),
      draw(ids) {
        for (const [id, c] of cards) if (!ids.has(c.el.dataset.boardId)) cards.delete(id);
        drawArrows();
        redrawConnectors(ids);
      },
    });
  }
  const reloadAll = () => {
    resolved.clear();
    frames.reload([...pool.values()].flat());
    flows.reload(flowIds());
    for (const [item,el] of entries) if (item.type==='component') void renderInstance(el,item);
  };

  return {
    /** Design selected or changed something in a live screen: open that card's tree in Layers and re-read it. */
    designTree(f) {
      const card = activeCards.find((x) => x.frame === f);
      const id = card?.el.dataset.boardId;
      if (!id) return;
      layers.expand(id);
      layers.refreshScreen(id);
    },
    unmount() {
      unmounted = true;
      responsiveDialog?.close();
      if (captureMode) { delete window.__fsImageExport; document.documentElement.classList.remove('fs-image-export'); }
      clearTimeout(branchTimer);
      ctx.appOverride = null;
      tokensView?.close();
      componentsView?.close();
      docsView?.close();
      codeView?.close();
      editor.unmount();
      props.destroy();
      pages.close();
      if (sectionNav.firstChild?.getAttribute('aria-expanded') === 'true') closeMenu();
      ro.disconnect();
      cancelAnimationFrame(moveFrame);
      treeFrames.clear();
      frames.close();
      flows.close();
      resolveArrows.cancel();
      for (const list of pool.values()) for (const c of list) c.frame.destroy();
    },
    reload: () => isComponents() ? componentsView?.reload() : isDocs() ? docsView?.reload() : reloadAll(),
    onTheme() {
      if (isComponents()) return componentsView?.onTheme();
      if (isDocs()) return docsView?.reload();
      reloadAll();
    },
    onShots: reloadAll,
    onComments() { componentsView?.onComments(); paintSignoff(); pages.paint(); tokensView?.onComments(); },
    onDocs: () => docsView?.onDocs(),
    onPresence: paintEditors,
    onBoard(source) {
      if (source === 'disk') editor.diskChanged();
      const board = model();
      const index = board?.pages.findIndex((p) => p.id === pageId);
      if (index === -1) {
        const next = board.pages[Math.min(Math.max(0, pageIndex), board.pages.length - 1)];
        if (switchPage(next.id)) ctx.setHash(canvasPageHash(next.id));
      } else { pageIndex = index ?? 0; repaintPage(); }
    },
    /** flowstage.json changed only in notes (app.js): repaint them in place. */
    onNotes() {
      const fresh = new Map((ctx.manifest.screens || []).map((s) => [s.id, s]));
      for (const list of pool.values()) for (const c of list) {
        const next = fresh.get(c.screen.id);
        const el = c.el.querySelector('.cv-notes');
        if (!next || !el || el.classList.contains('editing')) continue;
        if (next.notes) c.screen.notes = next.notes; else delete c.screen.notes;
        paintNotes(el, c.screen);
      }
    },
    onUndo: editor.onUndo,
    onModifiedKey(e) {
      if (isFullPage()) return;
      if (e.altKey && !e.shiftKey && (e.code === 'KeyG' || e.key.toLowerCase() === 'g')) {
        if (editor.wrap()) e.preventDefault();
      } else if (e.altKey && e.ctrlKey && !e.metaKey && e.code === 'KeyT') {
        e.preventDefault();
        tidy();
      }
    },
    variationTarget() {
      const entry = cards.get(editor.selected()) || activeCards[0];
      return entry ? { screen: entry.screen, frame: entry.frame, board: model, page: pageId } : null;
    },
    sectionTool: () => !isFullPage() && ctx.board.editable(),
    sidebar: () => ({ name: 'Layers', open: layersOpen() }),
    toggleSidebar: () => setLayersOpen(!layersOpen()),
    designTool: () => !isFullPage(),
    propsSupported,
    propsOpen: () => propsSupported() && props.isOpen(),
    toggleProps: () => { if (!propsSupported()) return; props.toggle(); },
    closeProps,
    paletteCanvas: { focus, focusItem, hasScreen: (id) => cards.has(id), fit, tidy, toggleNotes: () => notesToggle.click(), toggleArrows: () => arrowsToggle.click(), duplicateIteration: () => pages.duplicateIteration(), page: () => pageId },
    sectionToolOn: editor.drawing,
    annotationToolOn: editor.placement,
    setAnnotationTool: (tool) => editor.setPlacement(isFullPage() ? null : tool),
    setSectionTool: (on) => editor.setDrawing(!isFullPage() && on),
    onToolChange() {
      if (isComponents()) componentsView?.onToolChange();
      if (!ctx.design?.isOpen()) designCard = null;
      editor.paintOverlay();
      side.classList.toggle('gone', !layersOpen());
      paintSectionMenu();
      mountVisible();
    },
    onCommentMode(on) { if (!on && aimed) { aimed = null; mountVisible(); } },
    onTweak() { reloadAll(); },
    onBranches: () => refreshBranches(),
    onTokens: () => tokensView?.refresh(),
    /** Buttons the open page adds to the bottom toolbar (Tokens: New token, Search). */
    toolbarItems,
    onTokenEdits: () => tokensView?.editsChanged(),
    onKey(e) {
      if (isFullPage() && !boardPage()) return;
      if (!isFullPage() && editor.onKey(e)) return;
      if (e.key === 'f' || e.key === 'F' || (e.shiftKey && (e.code === 'Digit1' || e.key === '!'))) fitAny();
      else if (!isFullPage() && e.shiftKey && (e.code === 'Digit2' || e.key === '@')) zoomToSelection();
      else if (e.key === '-') zoomStep(1 / 1.25);
      else if (e.key === '=' || e.key === '+') zoomStep(1.25);
    },
    onParams(q) {
      canvasParams = q;
      const data = model();
      switchPage(pageFor(data, q) ?? 'main');
      paintTokensPage(q);
      paintComponentsPage(q);
      if (!propsSupported() && props.isOpen()) props.setOpen(false);
      paintBoardBar();
      paintDocsPage(q);
      paintCodePage();
      pageIndex = data?.pages.findIndex((p) => p.id === pageId) ?? 0;
      if (q.has('flow')) focusFlow(q);
      else if (q.has('section')) focusSection(q.get('section'));
      else if (q.has('focus')) focus(q.get('focus'));
      else if (q.has('item')) focusItem(q.get('item'));
      if (q.get('props') === '1' && propsSupported()) props.setOpen(true);
    },
    /** The screen picked on the board (a tweak request says which screen was showing). */
    selectedStory: () => componentsView?.selectedStory(),
    expandStory: id=>componentsView?.expandStory(id),
    componentTweaks: () => componentsView?.tweaks(),
    selected: editor.selected,
    // Multiplayer: the camera as the board point in the middle of the window, and the zoom.
    mpState: () => ({ cx: Math.round((viewport.clientWidth / 2 - tx) / z), cy: Math.round((viewport.clientHeight / 2 - ty) / z), z: Math.round(z * 1000) / 1000 }),
    mpApply(s) { if (!s || s.z == null) return; z = s.z; tx = viewport.clientWidth / 2 - s.cx * z; ty = viewport.clientHeight / 2 - s.cy * z; apply(); },
  };
}
