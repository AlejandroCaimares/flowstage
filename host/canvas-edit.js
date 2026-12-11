import { h } from './util.js';
import { addSection, moveSelection, removeItems, setSection } from './board-core.js';
import { MIN_SECTION_SIZE, moveTargets, resizeSection, sectionBounds, sectionTitle } from './section-core.js';
import { sectionOverlay } from './section-ui.js';

const arrowDelta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const controls = 'button, a, input, textarea, select, [contenteditable], .cm-pin, .ds-layer';

export function canvasEditor(ctx, viewport, layout) {
  const store = ctx.board;
  const marquee = h('div', { class: 'cv-marquee', hidden: true });
  viewport.append(marquee);
  let selection = new Set(), gesture = null, space = false, selectedScreen = null;
  let suppressClick = false, drawing = false, rename = null;
  const overlays = sectionOverlay(viewport, (color) => updateSection({ color }), fitSection);

  const canEdit = () => store.editable() && !ctx.present && !ctx.design?.isOpen() && !ctx.comments.isPinning();
  const active = () => canEdit() && !ctx.hand;
  const entries = () => layout.entries();
  const usable = (item) => !item.locked && !item.hidden;
  const selected = () => entries().filter(([item]) => selection.has(item.id) && usable(item));
  function singleSection() {
    const picked = selected();
    return picked.length === 1 && picked[0][0].type === 'section' ? picked[0] : null;
  }
  function paintOverlay() {
    const section = active() && !drawing && !rename && singleSection();
    if (!section) { overlays.update(null); return; }
    const [item, el] = section;
    const rect = el.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    overlays.update({ x: rect.left - view.left, y: rect.top - view.top, w: rect.width, h: rect.height },
      item, gesture?.resize, entries().some(([child]) => child.parent === item.id));
  }
  function paint() {
    for (const [item, el] of entries()) el.classList.toggle('sel', selection.has(item.id) && usable(item) && store.editable());
    paintOverlay();
  }
  function select(next) {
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
    store.commit(before, setSection(before, id, changes));
  }
  function fitSection() {
    const id = singleSection()?.[0].id;
    if (!id) return;
    const box = sectionBounds(entries().filter(([item]) => item.parent === id).map(layout.box));
    if (box) updateSection(box, id);
  }
  function createSection(before, box, members) {
    const result = addSection(before, box, members);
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
  function pickScreen(screen) {
    selectedScreen = screen;
    if (!active()) return;
    const match = entries().find(([item]) => item.screen === screen && !item.hidden && !item.locked);
    if (match) select(new Set([match[0].id]));
  }
  function moved(selected, dx, dy, before) {
    store.commit(before, moveSelection(before, entries().map((entry) => [entry[0], layout.dropBox(entry)]), selected, dx, dy));
  }
  viewport.addEventListener('dblclick', (e) => {
    const title = e.target.closest('.cv-section-title');
    const entry = title && entries().find(([, el]) => el.contains(title));
    if (entry) editTitle(entry[0], title);
  });

  viewport.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    if (!active() || space || e.button !== 0 || gesture || e.target.closest(controls)) return;
    const edge = e.target.closest('[data-edge]')?.dataset.edge;
    const hit = e.target.closest('[data-board-id]');
    const entry = edge ? singleSection() : entries().find(([, el]) => el === hit);
    const item = entry?.[0];
    if (!drawing && item?.locked) return;
    const previous = new Set(selection);
    if (!drawing && item && !edge) {
      if (e.shiftKey && !selection.has(item.id)) select(new Set([...selection, item.id]));
      else if (item.type !== 'section' || e.target.closest('.cv-section-label')) {
        if (!selection.has(item.id)) select(new Set([item.id]));
      }
      if (item.type === 'screen') selectedScreen = item.screen;
    } else if (!drawing && !edge && !e.shiftKey) select(new Set());
    const vr = viewport.getBoundingClientRect();
    gesture = {
      x: e.clientX, y: e.clientY, left: vr.left, top: vr.top, pointer: e.pointerId,
      item, entry, edge, draw: drawing, previous, shift: e.shiftKey, moved: false, dx: 0, dy: 0,
      moving: !edge && item && (item.type !== 'section' || previous.has(item.id) || e.target.closest('.cv-section-label')),
      origin: drawing ? layout.point(e.clientX, e.clientY) : null,
      before: layout.model(),
    };
    store.hold();
  });

  viewport.addEventListener('pointermove', (e) => {
    if (!gesture || gesture.pointer !== e.pointerId) return;
    const g = gesture;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.moved && Math.abs(dx) + Math.abs(dy) <= 3) return;
    if (!g.moved) {
      g.moved = true;
      viewport.setPointerCapture(e.pointerId);
      if (g.moving && !g.draw) {
        const ids = new Set(moveTargets(entries().map(([item]) => item), selection).map((item) => item.id));
        g.targets = entries().filter(([item]) => ids.has(item.id) && !item.hidden);
        viewport.classList.add('cv-moving');
      }
    }
    g.dx = Math.round(dx / layout.zoom());
    g.dy = Math.round(dy / layout.zoom());
    if (g.draw) {
      const end = layout.point(e.clientX, e.clientY);
      g.box = sectionBounds([{ ...g.origin, w: 0, h: 0 }, { ...end, w: 0, h: 0 }], 0);
      overlays.draw({ x: Math.min(g.x, e.clientX) - g.left, y: Math.min(g.y, e.clientY) - g.top, w: Math.abs(dx), h: Math.abs(dy) });
    } else if (g.edge) {
      g.resize = resizeSection(g.item, g.edge, g.dx, g.dy);
      layout.previewSection(g.entry[1], g.resize);
      paintOverlay();
    } else if (g.moving) {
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
    marquee.hidden = true;
    viewport.classList.remove('cv-moving');
    for (const [, el] of g.targets || []) el.style.translate = '';
    overlays.draw(null);
    if (g.moved) {
      suppressClick = true;
      if (g.resize) {
        layout.previewSection(g.entry[1], g.item);
        if (commit) store.commit(g.before, setSection(g.before, g.item.id, g.resize));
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
    paint, paintOverlay, pickScreen, wrap,
    selectedIds: () => new Set(selected().map(([item]) => item.id)),
    canWrap: () => active() && selected().some(([item]) => item.type !== 'section'),
    pickSection(item) { if (active() && usable(item)) select(new Set([item.id])); },
    drawing: () => drawing,
    setDrawing,
    selected: () => selectedScreen, panAllowed: (e) => !active() || space || e.button === 1,
    diskChanged() { finish(false); rename?.(false); },
    onKey(e) {
      if (!active() || e.altKey) return false;
      if (e.key === 'Escape' && drawing) {
        setDrawing(false);
        ctx.renderTopbar();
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
        } else return false;
      }
      else if (Object.hasOwn(arrowDelta, e.key) && selection.size) {
        const [x, y] = arrowDelta[e.key], step = e.shiftKey ? 10 : 1;
        moved(selection, x * step, y * step, layout.model());
      } else if (['Delete', 'Backspace'].includes(e.key) && selection.size) {
        if (entries().some(([item]) => selection.has(item.id) && item.type === 'screen')) {
          ctx.toast('Screens come from flowstage.json. Hide it instead (layers panel).');
        }
        const before = layout.model();
        store.commit(before, removeItems(before, selection));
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
      finish(false);
      rename?.(false);
      window.removeEventListener('keyup', resetOnSpace);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', cancel);
      void store.flush();
    },
  };
}
