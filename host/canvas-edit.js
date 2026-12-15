import { h } from './util.js';
import { drawHotspot, hotspotDialog } from './hotspot-ui.js';
import { addAnnotations, addSection, moveSelection, openPage, removeItems, setSection, updateBoardItems } from './board-core.js';
import { MIN_SECTION_SIZE, moveTargets, resizeSection, sectionBounds, sectionTitle } from './section-core.js';
import { resizeAnnotation } from './annotation-core.js';
import { CONNECTOR_DEFAULTS, resizeShape } from './connector-core.js';
import { connectorToolbar } from './shape-ui.js';
import { snapMove, snapToGrid, unionBox } from './snap-core.js';
import { annotationTextarea, isTextAnnotation, paintAnnotation, uploadImage } from './annotation-ui.js';
import { sectionOverlay } from './section-ui.js';

const arrowDelta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const textFields = 'input, textarea, select, [contenteditable]';
const controls = `button, a, ${textFields}, .cm-pin, .ds-layer`;

export function canvasEditor(ctx, viewport, layout) {
  const store = ctx.board;
  const marquee = h('div', { class: 'cv-marquee', hidden: true });
  const guideLayer = h('div', { class: 'cv-guides', 'aria-hidden': 'true' });
  viewport.append(marquee, guideLayer);
  function drawGuides(guides = []) {
    guideLayer.replaceChildren(...guides.map((g) => {
      const a = layout.toView(g.axis === 'x' ? { x: g.at, y: g.from } : { x: g.from, y: g.at });
      const b = layout.toView(g.axis === 'x' ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
      return h('div', { class: 'cv-guide ' + g.axis, style: g.axis === 'x'
        ? `left:${a.x}px;top:${a.y}px;height:${b.y - a.y}px` : `left:${a.x}px;top:${a.y}px;width:${b.x - a.x}px` });
    }));
  }
  let selection = new Set(), gesture = null, space = false, selectedScreen = null;
  let suppressClick = false, drawing = false, rename = null;
  let placement = null, pointer = null, edit = null, mounted = true;
  const pendingImages = [];
  let connector = null, connectorMids = new Map(), labelEdit = null; // the selected connector's id
  const conTools = connectorToolbar(viewport, (changes) => updateConnector(changes), () => editLabel());
  const editsText = (item) => isTextAnnotation(item) || item?.type === 'shape';
  let cancelHotspot, hotspotSheet;
  function imageHotspots(item, draw) {
    if (!active()) return;
    if (draw && (item.hotspots?.length || 0) >= 64) { ctx.toast('This image already has 64 hotspots.', 'error'); return; }
    const targetPage = layout.pageId();
    const show = (rect) => {
      const board = layout.model();
      const live = openPage(board, targetPage)?.items.find((i) => i.id === item.id);
      if (!live || live.locked) return;
      hotspotSheet = hotspotDialog({ item: live, rect, screens: ctx.manifest.screens || [], pages: board.pages, save(hotspots) {
        const before = layout.model();
        const current = openPage(before, targetPage)?.items.find((i) => i.id === item.id);
        if (!current || current.locked || current.hotspots !== live.hotspots) { ctx.toast('The image changed. Try again.'); return; }
        store.commit(before, updateBoardItems(before, [{ ...current, hotspots }], targetPage));
      } });
    };
    cancelHotspot?.();
    if (draw) {
      const el = entries().find(([i]) => i.id === item.id)?.[1];
      if (el) cancelHotspot = drawHotspot(el, show);
    } else show(null);
  }
  const overlays = sectionOverlay(viewport, (color) => updateAppearance({ color }), fitSection,
    (size) => updateAppearance({ size }), (shape) => updateAppearance({ shape }),
    (item, anchor) => layout.components?.(item, anchor), layout.exportImage, imageHotspots);

  const canEdit = () => store.editable() && !ctx.present && !ctx.design?.isOpen() && !ctx.comments.isPinning();
  const active = () => canEdit() && !ctx.hand;
  const entries = () => layout.entries();
  const usable = (item) => !item.locked && !item.hidden;
  const selected = () => entries().filter(([item]) => selection.has(item.id) && usable(item));
  function single() {
    const picked = selected();
    return picked.length === 1 ? picked[0] : null;
  }
  function singleSection() {
    const entry = single();
    return entry?.[0].type === 'section' ? entry : null;
  }
  function singleResizable() {
    const entry = single();
    return entry && (entry[0].type === 'section' || entry[0].type === 'shape' || entry[0].type === 'component' || entry[0].type === 'image' || isTextAnnotation(entry[0])) ? entry : null;
  }
  function paintOverlay() {
    const entry = active() && !drawing && !placement && !rename && !edit && singleResizable();
    if (!entry) { overlays.update(null); return; }
    const [item, el] = entry;
    const rect = el.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    overlays.update({ x: rect.left - view.left, y: rect.top - view.top, w: rect.width, h: rect.height },
      item, gesture?.resize, entries().some(([child]) => child.parent === item.id));
  }
  function paint() {
    for (const [item, el] of entries()) el.classList.toggle('sel', selection.has(item.id) && usable(item) && store.editable());
    paintOverlay();
  }
  function select(next) {
    if (next.size && connector) selectConnector(null);
    selection = next;
    selectedScreen = entries().find(([item]) => next.has(item.id) && item.type === 'screen')?.[0].screen ?? null;
    paint();
    layout.selection();
  }
  function setDrawing(value) {
    if (drawing === value) return;
    if (!value && gesture?.draw) finish(false);
    drawing = value;
    viewport.classList.toggle('cv-section-drawing', value);
    paintOverlay();
  }
  function updateSection(changes, id = singleSection()?.[0].id) {
    if (!active() || !id) return;
    const before = layout.model();
    store.commit(before, setSection(before, id, changes, layout.pageId()));
  }
  function fitSection() {
    const id = singleSection()?.[0].id;
    if (!id) return;
    const box = sectionBounds(entries().filter(([item]) => item.parent === id).map(layout.box));
    if (box) updateSection(box, id);
  }
  function createSection(before, box, members) {
    const result = addSection(before, box, members, layout.pageId());
    store.commit(before, result.board);
    select(new Set([result.id]));
  }
  function wrap() {
    if (!active() || gesture) return false;
    const picked = selected().filter(([item]) => item.type !== 'section');
    const box = sectionBounds(picked.map(layout.box));
    if (!box) return false;
    createSection(layout.model(), box, picked.map(([item]) => item));
    return true;
  }
  function editTitle(item, title) {
    if (!active() || drawing || item.locked || rename) return;
    const input = h('input', { class: 'cv-section-name', 'aria-label': 'Section title', value: sectionTitle(item) });
    rename = (commit) => {
      rename = null;
      input.replaceWith(title);
      if (commit) updateSection({ title: input.value.trim() || 'Section' }, item.id);
      paintOverlay();
      placeReadyImages();
    };
    title.replaceWith(input);
    paintOverlay();
    input.addEventListener('blur', () => rename?.(true), { once: true });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); rename?.(e.key === 'Enter'); }
    });
    input.focus();
    input.select();
  }
  function setPlacement(type) {
    placement = type;
    viewport.classList.toggle('cv-annotation-placing', !!type);
    paintOverlay();
  }
  function updateAppearance(changes) {
    const item = singleResizable()?.[0];
    if (!item || !active() || gesture || edit) return;
    if (item.type === 'section') updateSection(changes, item.id);
    else if (item.type === 'shape' && 'color' in changes) {
      // One colour for a shape: a soft fill with a stroke in the same tone; "none" keeps just the outline.
      const tone = changes.color;
      updateAnnotation(item, tone === 'none' ? { fill: 'none' } : { fill: tone, stroke: item.stroke === 'none' ? 'none' : tone });
    } else updateAnnotation(item, changes);
  }

  // ---------- connectors ----------
  const connectorItem = (id = connector) => layout.connectors().find((c) => c.id === id) || null;
  function selectConnector(id) {
    if (id && selection.size) { selection = new Set(); paint(); layout.selection(); }
    connector = id;
    layout.redrawConnectors();
  }
  function updateConnector(changes) {
    const item = connectorItem();
    if (!item || !active()) return;
    updateAnnotation(item, changes);
  }
  function paintConnectorTools(mids) {
    if (mids) connectorMids = mids;
    const item = active() && !labelEdit && connectorItem();
    const mid = item && connectorMids.get(item.id);
    conTools.update(mid ? layout.toView(mid) : null, item);
  }
  function editLabel(id = connector) {
    const item = connectorItem(id);
    const mid = item && connectorMids.get(item.id);
    if (!item || !mid || !active() || labelEdit) return;
    const at = layout.toView(mid);
    const input = h('input', { class: 'cv-con-label-input', 'aria-label': 'Connector label', value: item.label || '' });
    Object.assign(input.style, { left: at.x + 'px', top: at.y + 'px' });
    viewport.append(input);
    labelEdit = (commit) => {
      labelEdit = null;
      input.remove();
      if (commit) {
        const label = input.value.trim();
        const { label: _old, ...rest } = item;
        if (label !== (item.label || '')) {
          const before = layout.model();
          store.commit(before, updateBoardItems(before, [label ? { ...rest, label } : rest], layout.pageId()));
        }
      }
      paintConnectorTools();
    };
    paintConnectorTools();
    input.addEventListener('blur', () => labelEdit?.(true), { once: true });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); labelEdit?.(e.key === 'Enter'); }
    });
    input.focus();
    input.select();
  }
  /** Where a pointer is on the board: the item under it (not a section's empty inside unless nothing else), or a free point. */
  function endAt(clientX, clientY) {
    const hit = document.elementsFromPoint(clientX, clientY).map((el) => el.closest?.('[data-board-id]')).find(Boolean);
    const entry = hit && entries().find(([item, el]) => el === hit && !item.hidden);
    if (entry) return { end: { item: entry[0].id }, box: layout.liveBox(entry[0].id) };
    const p = layout.point(clientX, clientY);
    return { end: { x: p.x, y: p.y }, box: null };
  }
  const endPoint = ({ end, box }) => (box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : { x: end.x, y: end.y });
  function createShape(point) {
    const w = 200, h = 120;
    setPlacement(null);
    ctx.renderTopbar();
    addItems([{ type: 'shape', x: point.x - w / 2, y: point.y - h / 2, w, h, shape: 'rect', fill: 'blue', stroke: 'blue' }], [{}]);
  }
  function updateAnnotation(item, changes) {
    if (Object.keys(changes).every((key) => item[key] === changes[key])) return;
    const before = layout.model();
    store.commit(before, updateBoardItems(before, [{ ...item, ...changes }], layout.pageId()));
  }
  function addItems(items, bounds) {
    const before = layout.model();
    const result = addAnnotations(before, items, bounds, layout.pageId());
    store.commit(before, result.board);
    select(new Set(result.ids));
  }
  function editAnnotation(item, el, draft = false) {
    if (!active() || drawing || rename || gesture || edit) return;
    const input = annotationTextarea(item);
    const content = el.querySelector('.cv-annotation-text');
    content.replaceWith(input);
    edit = { input, finish(commit) {
      edit = null;
      const value = input.value;
      if (draft) {
        const next = { ...item, text: value };
        paintAnnotation(el, next);
        const bounds = { h: el.offsetHeight };
        el.remove();
        if (commit && value.trim()) addItems([next], [bounds]);
      } else {
        input.replaceWith(content);
      }
      if (commit && !draft) {
        if (value.trim()) updateAnnotation(item, { text: value });
        else if (item.type === 'shape') {
          const { text, ...rest } = item;
          if (text !== undefined) { const before = layout.model(); store.commit(before, updateBoardItems(before, [rest], layout.pageId())); }
        } else {
          const before = layout.model();
          store.commit(before, removeItems(before, new Set([item.id]), layout.pageId()));
          select(new Set());
        }
      }
      paintOverlay();
      store.release();
      placeReadyImages();
    } };
    store.hold([item.id]);
    paintOverlay();
    input.addEventListener('blur', () => edit?.finish(true), { once: true });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      edit?.finish(true);
    });
    input.focus({ preventScroll: true });
  }
  function createAnnotation(type, point) {
    if (!active() || gesture || rename || edit) return;
    const author = type === 'sticky' && ctx.comments.author();
    const styling = type === 'sticky' ? { w: 240, h: 240, color: 'yellow', ...(author ? { author } : {}) }
      : { w: 320, size: 'm' };
    const item = { type, ...point, ...styling, text: '' };
    setDrawing(false);
    setPlacement(null);
    select(new Set());
    ctx.renderTopbar();
    editAnnotation(item, layout.annotationDraft(item), true);
  }
  function currentPoint() {
    const view = viewport.getBoundingClientRect();
    return layout.point(...(pointer || [view.left + view.width / 2, view.top + view.height / 2]));
  }
  function placeReadyImages() {
    if (!mounted || gesture || edit || rename) return;
    while (pendingImages[0]?.items) {
      const { items } = pendingImages.shift();
      if (items.length && canEdit()) addItems(items, []);
    }
  }
  async function insertImages(files, point) {
    const pending = {};
    pendingImages.push(pending);
    const results = await Promise.allSettled(files.map(uploadImage));
    if (!mounted) return;
    pending.items = results.flatMap((result, i) => {
      if (result.status === 'fulfilled') return [{ ...result.value, x: point.x + 24 * i, y: point.y + 24 * i }];
      ctx.toast(result.reason.message, 'error');
      return [];
    });
    placeReadyImages();
  }
  function paste(e) {
    if (e.defaultPrevented || !active() || e.target.closest?.(textFields) || document.querySelector('.cm-pop')) return;
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    void insertImages(files, currentPoint());
  }
  function outsideEditor(e) {
    if (edit && !edit.input.contains(e.target)) edit.finish(true);
  }
  document.addEventListener('paste', paste);
  document.addEventListener('pointerdown', outsideEditor, true);
  viewport.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = active() ? 'copy' : 'none';
  });
  viewport.addEventListener('drop', (e) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    e.preventDefault();
    if (!active() || e.target.closest(controls)) return;
    edit?.finish(true);
    void insertImages(files, layout.point(e.clientX, e.clientY));
  });

  /** A section label under the pointer, even when another item covers it. */
  function coveredLabel(e) {
    return document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.closest?.('.cv-section-label'))?.closest('.cv-section-label') || null;
  }
  function pickScreen(screen) {
    selectedScreen = screen;
    if (!active()) return;
    const match = entries().find(([item]) => item.screen === screen && !item.hidden && !item.locked);
    if (match) select(new Set([match[0].id]));
  }
  function moved(selected, dx, dy, before) {
    store.commit(before, moveSelection(before, entries().map((entry) => [entry[0], layout.dropBox(entry)]), selected, dx, dy, layout.pageId()));
  }
  viewport.addEventListener('dblclick', (e) => {
    // A section title can sit under another item: find it under the pointer anyway.
    const title = e.target.closest('.cv-section-title') || coveredLabel(e)?.querySelector('.cv-section-title');
    const entry = title && entries().find(([, el]) => el.contains(title));
    if (entry) editTitle(entry[0], title);
    else if (!placement && !e.target.closest(controls)) {
      const hit = e.target.closest('[data-board-id]');
      const con = e.target.closest('[data-connector]');
      if (con) { selectConnector(con.dataset.connector); editLabel(con.dataset.connector); return; }
      const match = entries().find(([item, el]) => el === hit && usable(item) && editsText(item));
      if (match) editAnnotation(...match);
    }
  });

  viewport.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    if (!active() || space || e.button !== 0 || gesture || e.target.closest(controls)) return;
    if (placement === 'shape') {
      e.preventDefault();
      createShape(layout.point(e.clientX, e.clientY));
      return;
    }
    if (placement === 'connector') {
      e.preventDefault();
      const start = endAt(e.clientX, e.clientY);
      gesture = { connect: start, x: e.clientX, y: e.clientY, pointer: e.pointerId, moved: false, before: layout.model() };
      viewport.setPointerCapture(e.pointerId);
      store.hold();
      return;
    }
    if (placement) {
      e.preventDefault();
      createAnnotation(placement, layout.point(e.clientX, e.clientY));
      return;
    }
    const con = e.target.closest('[data-connector]');
    if (con) { selectConnector(con.dataset.connector); return; }
    if (connector) selectConnector(null);
    const edge = e.target.closest('[data-edge]')?.dataset.edge;
    const labelEl = e.target.closest('.cv-section-label') || (!edge && coveredLabel(e));
    const hit = labelEl ? labelEl.closest('[data-board-id]') : e.target.closest('[data-board-id]');
    const entry = edge ? singleResizable() : entries().find(([, el]) => el === hit);
    const item = entry?.[0];
    if (!drawing && item?.locked) return;
    const previous = new Set(selection);
    if (!drawing && item && !edge) {
      if (e.shiftKey && !selection.has(item.id)) select(new Set([...selection, item.id]));
      else if (item.type !== 'section' || labelEl) {
        if (!selection.has(item.id)) select(new Set([item.id]));
      }
      if (item.type === 'screen') selectedScreen = item.screen;
    } else if (!drawing && !edge && !e.shiftKey) select(new Set());
    const vr = viewport.getBoundingClientRect();
    gesture = {
      x: e.clientX, y: e.clientY, left: vr.left, top: vr.top, pointer: e.pointerId,
      item, entry, edge, draw: drawing, previous, shift: e.shiftKey, moved: false, dx: 0, dy: 0,
      moving: !edge && item && (item.type !== 'section' || previous.has(item.id) || !!labelEl),
      origin: drawing ? layout.point(e.clientX, e.clientY) : null,
      before: layout.model(),
    };
    store.hold(selection);
  });

  viewport.addEventListener('pointermove', (e) => {
    pointer = [e.clientX, e.clientY];
    if (!gesture || gesture.pointer !== e.pointerId) return;
    const g = gesture;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (g.connect) {
      g.moved = g.moved || Math.abs(dx) + Math.abs(dy) > 3;
      layout.previewConnector(endPoint(g.connect), layout.point(e.clientX, e.clientY));
      g.at = [e.clientX, e.clientY];
      return;
    }
    if (!g.moved && Math.abs(dx) + Math.abs(dy) <= 3) return;
    if (!g.moved) {
      g.moved = true;
      viewport.setPointerCapture(e.pointerId);
      if (g.moving && !g.draw) {
        const ids = new Set(moveTargets(entries().map(([item]) => item), selection).map((item) => item.id));
        g.targets = entries().filter(([item]) => ids.has(item.id) && !item.hidden);
        viewport.classList.add('cv-moving');
        // Snap candidates: everything visible that isn't moving.
        if (g.targets.length) {
          g.startBox = unionBox(g.targets.map(layout.box));
          g.others = entries().filter(([item]) => !ids.has(item.id) && !item.hidden).map(layout.box);
        }
      }
    }
    g.dx = Math.round(dx / layout.zoom());
    g.dy = Math.round(dy / layout.zoom());
    if (g.draw) {
      const end = layout.point(e.clientX, e.clientY);
      g.box = sectionBounds([{ ...g.origin, w: 0, h: 0 }, { ...end, w: 0, h: 0 }], 0);
      overlays.draw({ x: Math.min(g.x, e.clientX) - g.left, y: Math.min(g.y, e.clientY) - g.top, w: Math.abs(dx), h: Math.abs(dy) });
    } else if (g.edge) {
      const resize = g.item.type === 'section' ? resizeSection : g.item.type === 'shape' ? resizeShape : resizeAnnotation;
      g.resize = resize(g.item, g.edge, g.dx, g.dy);
      layout.previewBox(g.entry[1], { ...g.item, ...g.resize });
      paintOverlay();
    } else if (g.moving) {
      // Snap to other items' edges and centres within 6 screen px; Cmd/Ctrl turns it off. The 8 px grid is a pref.
      if (g.startBox && !e.metaKey && !e.ctrlKey) {
        if (ctx.prefs.canvasGrid) ({ dx: g.dx, dy: g.dy } = snapToGrid(g.startBox, g.dx, g.dy));
        const snap = snapMove({ ...g.startBox, x: g.startBox.x + g.dx, y: g.startBox.y + g.dy }, g.others, 6 / layout.zoom());
        g.dx = Math.round(g.dx + snap.dx);
        g.dy = Math.round(g.dy + snap.dy);
        drawGuides(snap.guides);
      } else drawGuides();
      for (const [, el] of g.targets) el.style.translate = `${g.dx}px ${g.dy}px`;
      layout.moving();
      paintOverlay();
    } else {
      const left = Math.min(g.x, e.clientX), top = Math.min(g.y, e.clientY), right = Math.max(g.x, e.clientX), bottom = Math.max(g.y, e.clientY);
      marquee.hidden = false;
      Object.assign(marquee.style, { left: `${left - g.left}px`, top: `${top - g.top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      const next = g.shift ? new Set(g.previous) : new Set();
      for (const [item, el] of entries()) {
        if (item.hidden || item.locked) continue;
        const r = el.getBoundingClientRect();
        const encloses = r.left >= left && r.top >= top && r.right <= right && r.bottom <= bottom;
        const intersects = r.right > left && r.left < right && r.bottom > top && r.top < bottom;
        if (item.type === 'section' ? encloses : intersects) next.add(item.id);
      }
      select(next);
    }
  });

  function finish(commit) {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    if (g.connect) {
      layout.previewConnector(null);
      const end = g.at && endAt(...g.at);
      const same = end?.end.item && end.end.item === g.connect.end.item;
      const a = endPoint(g.connect), b = end && endPoint(end);
      if (commit && g.moved && end && !same && Math.hypot(a.x - b.x, a.y - b.y) > 8) {
        setPlacement(null);
        ctx.renderTopbar();
        const before = layout.model();
        const result = addAnnotations(before, [{ type: 'connector', from: g.connect.end, to: end.end, ...CONNECTOR_DEFAULTS }], [{}], layout.pageId());
        store.commit(before, result.board);
        store.release();
        selectConnector(result.ids[0]);
      } else store.release();
      return;
    }
    marquee.hidden = true;
    drawGuides();
    viewport.classList.remove('cv-moving');
    for (const [, el] of g.targets || []) el.style.translate = '';
    overlays.draw(null);
    if (g.moved) {
      suppressClick = true;
      if (g.resize) {
        layout.previewBox(g.entry[1], g.item);
        if (commit && g.item.type === 'section') store.commit(g.before, setSection(g.before, g.item.id, g.resize, layout.pageId()));
        else if (commit) updateAnnotation(g.item, g.resize);
      } else if (g.draw && commit && g.box?.w >= MIN_SECTION_SIZE && g.box.h >= MIN_SECTION_SIZE) {
        setDrawing(false);
        createSection(g.before, g.box);
        ctx.renderTopbar();
      } else if (commit && g.moving) moved(selection, g.dx, g.dy, g.before);
      layout.moving();
    } else if (commit && g.item && !g.draw && !g.edge) {
      if (g.shift && g.previous.has(g.item.id)) select(new Set([...selection].filter((id) => id !== g.item.id)));
      else if (!g.shift) select(new Set([g.item.id]));
    }
    if (!commit) select(g.previous);
    paintOverlay();
    store.release();
    placeReadyImages();
  }

  function pointerUp(e) { if (gesture?.pointer === e.pointerId) finish(true); }
  function cancel(e) { if (gesture?.pointer === e.pointerId) finish(false); }
  window.addEventListener('pointerup', pointerUp);
  window.addEventListener('pointercancel', cancel);
  viewport.addEventListener('lostpointercapture', cancel);
  viewport.addEventListener('click', (e) => {
    if (suppressClick) { suppressClick = false; e.stopPropagation(); }
  }, true);

  const blur = () => { space = false; finish(false); };
  window.addEventListener('keyup', resetOnSpace);
  window.addEventListener('blur', blur);
  function resetOnSpace(e) { if (e.key === ' ') space = false; }
  return {
    insertComponent(item) { if (canEdit()) addItems([item], [{}]); },
    paint, paintOverlay, pickScreen, wrap, paintConnectorTools,
    connectorSelected: () => connector,
    selectedIds: () => new Set(selected().map(([item]) => item.id)),
    canWrap: () => active() && selected().some(([item]) => item.type !== 'section'),
    pickSection(item) { if (active() && usable(item)) select(new Set([item.id])); },
    /** From the layers panel: any item, locked ones too (they can't be picked on the board). */
    pickAny(id) {
      if (layout.connectors().some((c) => c.id === id)) { selectConnector(id); layout.selection(); return; }
      select(new Set([id]));
    },
    selectionRaw: () => new Set(connector ? [...selection, connector] : selection),
    drawing: () => drawing,
    setDrawing, setPlacement, placement: () => placement,
    selected: () => selectedScreen, panAllowed: (e) => !active() || space || e.button === 1,
    clearSelection() { selectConnector(null); select(new Set()); },
    diskChanged() { finish(false); rename?.(false); edit?.finish(false); labelEdit?.(false); },
    onKey(e) {
      if (!active() || e.altKey) return false;
      if (e.key === 'Escape' && (drawing || placement)) {
        setDrawing(false);
        setPlacement(null);
        ctx.renderTopbar();
        e.preventDefault();
        return true;
      }
      if (['o', 'x'].includes(e.key.toLowerCase()) && !e.repeat && !gesture && !rename && !edit && !e.metaKey && !e.ctrlKey && !e.target?.closest?.(textFields)) {
        setDrawing(false);
        setPlacement(e.key.toLowerCase() === 'o' ? 'shape' : 'connector');
        ctx.renderTopbar();
        e.preventDefault();
        return true;
      }
      if (connector && !gesture) {
        if (e.key === 'Escape') { selectConnector(null); e.preventDefault(); return true; }
        if (['Delete', 'Backspace'].includes(e.key)) {
          const before = layout.model();
          store.commit(before, removeItems(before, new Set([connector]), layout.pageId()));
          selectConnector(null);
          e.preventDefault();
          return true;
        }
        if (e.key === 'Enter') { editLabel(); e.preventDefault(); return true; }
      }
      if (e.key.toLowerCase() === 'n' && !e.repeat && !gesture && !rename && !edit && !e.target?.closest?.(textFields)) {
        createAnnotation('sticky', currentPoint());
        e.preventDefault();
        return true;
      }
      if (e.target?.closest?.(controls)) return false;
      if (e.key === ' ') { space = true; e.preventDefault(); return true; }
      if (e.key === 'Escape') {
        finish(false);
        select(new Set());
      } else if (gesture) return false;
      else if (e.key === 'Enter' && selection.size) {
        const section = singleSection();
        if (e.shiftKey) {
          const parent = selected()[0]?.[0].parent;
          const match = entries().find(([item]) => item.id === parent && usable(item));
          if (!match) return false;
          select(new Set([parent]));
        } else if (section) {
          const members = entries().filter(([item]) => item.parent === section[0].id && usable(item));
          if (!members.length) return false;
          select(new Set(members.map(([item]) => item.id)));
        } else {
          const entry = single();
          if (!entry || !editsText(entry[0])) return false;
          editAnnotation(...entry);
        }
      }
      else if (Object.hasOwn(arrowDelta, e.key) && selection.size) {
        const [x, y] = arrowDelta[e.key], step = e.shiftKey ? 10 : 1;
        moved(selection, x * step, y * step, layout.model());
      } else if (['Delete', 'Backspace'].includes(e.key) && selection.size) {
        if (entries().some(([item]) => selection.has(item.id) && item.type === 'screen' && !item.device)) {
          ctx.toast('Screens come from flowstage.json. Hide it instead (layers panel).');
        }
        const before = layout.model();
        store.commit(before, removeItems(before, selection, layout.pageId()));
      } else return false;
      e.preventDefault();
      return true;
    },
    onUndo(e) {
      if (!canEdit() || gesture) return;
      e.preventDefault();
      store.undo(e.shiftKey);
    },
    unmount() {
      mounted = false;
      cancelHotspot?.();
      hotspotSheet?.close();
      finish(false);
      rename?.(false);
      edit?.finish(true);
      document.removeEventListener('paste', paste);
      document.removeEventListener('pointerdown', outsideEditor, true);
      window.removeEventListener('keyup', resetOnSpace);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', cancel);
      void store.flush();
    },
  };
}
