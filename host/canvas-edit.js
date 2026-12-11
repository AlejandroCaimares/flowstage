import { h } from './util.js';
import { moveItems, removeItems } from './board-core.js';

const arrowDelta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const controls = 'button, a, input, textarea, select, [contenteditable], .cm-pin, .ds-layer';

export function canvasEditor(ctx, viewport, layout) {
  const store = ctx.board;
  const marquee = h('div', { class: 'cv-marquee', hidden: true });
  viewport.append(marquee);
  let selection = new Set(), gesture = null, space = false, selectedScreen = null;
  let suppressClick = false;

  const canEdit = () => store.editable() && !ctx.present && !ctx.design?.isOpen() && !ctx.comments.isPinning();
  const active = () => canEdit() && !ctx.hand;
  const entries = () => layout.entries();
  function paint() {
    for (const [item, el] of entries()) el.classList.toggle('sel', selection.has(item.id) && !item.locked && !item.hidden && store.editable());
  }
  function select(next) {
    selection = next;
    selectedScreen = entries().find(([item]) => next.has(item.id) && item.type === 'screen')?.[0].screen ?? null;
    paint();
  }
  function pickScreen(screen) {
    selectedScreen = screen;
    if (!active()) return;
    const match = entries().find(([item]) => item.screen === screen && !item.hidden && !item.locked);
    if (match) select(new Set([match[0].id]));
  }
  function moved(selected, dx, dy, before) {
    const items = entries().filter(([item]) => selected.has(item.id)).map(([item]) => item);
    store.commit(before, moveItems(before, items, dx, dy));
  }

  viewport.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    if (!active() || space || e.button !== 0) return;
    // Claim the gesture even on controls so pressing a button never starts a marquee.
    if (e.target.closest(controls)) return;
    const hit = e.target.closest('[data-board-id]');
    const item = hit && entries().find(([, el]) => el === hit)?.[0];
    if (item?.locked) return;
    const previous = new Set(selection);
    if (item) {
      if (e.shiftKey && !selection.has(item.id)) select(new Set([...selection, item.id]));
      else if (!selection.has(item.id)) select(new Set([item.id]));
      if (item.type === 'screen') selectedScreen = item.screen;
    } else if (!e.shiftKey) select(new Set());
    const vr = viewport.getBoundingClientRect();
    gesture = {
      x: e.clientX, y: e.clientY, left: vr.left, top: vr.top, pointer: e.pointerId,
      item, previous, shift: e.shiftKey, moved: false, dx: 0, dy: 0,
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
      if (g.item) {
        g.targets = entries().filter(([item]) => selection.has(item.id) && !item.hidden && !item.locked);
        viewport.classList.add('cv-moving');
      }
    }
    if (g.item) {
      g.dx = Math.round(dx / layout.zoom());
      g.dy = Math.round(dy / layout.zoom());
      for (const [, el] of g.targets) el.style.translate = `${g.dx}px ${g.dy}px`;
      layout.moving();
    } else {
      const left = Math.min(g.x, e.clientX), top = Math.min(g.y, e.clientY), right = Math.max(g.x, e.clientX), bottom = Math.max(g.y, e.clientY);
      marquee.hidden = false;
      Object.assign(marquee.style, { left: `${left - g.left}px`, top: `${top - g.top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      const next = g.shift ? new Set(g.previous) : new Set();
      for (const [item, el] of entries()) {
        if (item.hidden || item.locked) continue;
        const r = el.getBoundingClientRect();
        if (r.right > left && r.left < right && r.bottom > top && r.top < bottom) next.add(item.id);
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
    if (g.moved) {
      suppressClick = true;
      if (commit && g.item) moved(selection, g.dx, g.dy, g.before);
      layout.moving();
    } else if (commit && g.item) {
      if (g.shift && g.previous.has(g.item.id)) select(new Set([...selection].filter((id) => id !== g.item.id)));
      else if (!g.shift) select(new Set([g.item.id]));
    }
    if (!commit) select(g.previous);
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
    paint, pickScreen, selected: () => selectedScreen, panAllowed: (e) => !active() || space || e.button === 1,
    diskChanged() { finish(false); },
    onKey(e) {
      if (!active() || e.altKey || e.target?.closest?.(controls)) return false;
      if (e.key === ' ') { space = true; e.preventDefault(); return true; }
      if (e.key === 'Escape') {
        finish(false);
        select(new Set());
      } else if (gesture) return false;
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
      window.removeEventListener('keyup', resetOnSpace);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', cancel);
      void store.flush();
    },
  };
}
