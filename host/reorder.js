// Reorder the devices on a stage: drag a device by its label, or nudge it with the ‹ › arrows.
// Uses CSS `order`, so frames never move in the DOM and the iframes don't reload.
import { h } from './util.js';

/** Saved order applied to a list of ids: known ids first in saved order, new ones after in their own order. */
export function applyOrder(ids, saved) {
  const keep = (saved || []).filter((id) => ids.includes(id));
  return [...keep, ...ids.filter((id) => !keep.includes(id))];
}

/**
 * items: [{ id, wrap, labelEl }] in DOM order. order: ids, the order to show.
 * onChange(order) after a move. Returns { order(), controls(id) → label nodes, paint() }.
 */
export function reorderable(row, items, order, onChange) {
  let cur = applyOrder(items.map((i) => i.id), order);
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));

  function paint() {
    cur.forEach((id, n) => { if (byId[id]) byId[id].wrap.style.order = n; });
    items.forEach((i) => i.wrap.querySelectorAll('.re-btn').forEach((b) => {
      const idx = cur.indexOf(i.id);
      b.disabled = b.dataset.dir === '-1' ? idx === 0 : idx === cur.length - 1;
    }));
  }
  function move(id, to) {
    const from = cur.indexOf(id);
    to = Math.max(0, Math.min(cur.length - 1, to));
    if (from === to) return false;
    cur.splice(from, 1);
    cur.splice(to, 0, id);
    paint();
    return true;
  }

  // Drag: press the grip, slide sideways; the others make room as the pointer passes their middle.
  function startDrag(e, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    // Capture so the drag keeps going over the app's iframes.
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const wrap = byId[id].wrap;
    const x0 = e.clientX;
    const before = cur.join();
    const start = wrap.getBoundingClientRect().left;
    let tx = 0;
    wrap.classList.add('re-dragging');
    row.classList.add('re-active');
    const onMove = (ev) => {
      const r = wrap.getBoundingClientRect();
      const want = start + (ev.clientX - x0); // where the device should sit on screen
      const center = want + r.width / 2;
      const to = cur.filter((o) => o !== id && (() => { const b = byId[o].wrap.getBoundingClientRect(); return b.left + b.width / 2 < center; })()).length;
      move(id, to);
      const natural = wrap.getBoundingClientRect().left - tx; // its slot after the row reflowed
      tx = want - natural;
      wrap.style.transform = `translateX(${tx}px)`;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      wrap.classList.remove('re-dragging');
      row.classList.remove('re-active');
      wrap.style.transform = '';
      if (cur.join() !== before) onChange([...cur]);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function controls(id) {
    if (items.length < 2) return [];
    const grip = h('span', { class: 're-grip', title: 'Drag to move', 'aria-hidden': 'true',
      html: '<svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="3" cy="3" r="1.2"/><circle cx="7" cy="3" r="1.2"/><circle cx="3" cy="7" r="1.2"/><circle cx="7" cy="7" r="1.2"/><circle cx="3" cy="11" r="1.2"/><circle cx="7" cy="11" r="1.2"/></svg>' });
    grip.addEventListener('pointerdown', (e) => startDrag(e, id));
    const btn = (dir, label, glyph) => h('button', { class: 're-btn', 'data-dir': String(dir), 'data-tip': label, 'aria-label': label,
      onclick: () => { if (move(id, cur.indexOf(id) + dir)) onChange([...cur]); } , html: glyph });
    return {
      grip,
      left: btn(-1, 'Move left', '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 2.5 4 6l3.5 3.5"/></svg>'),
      right: btn(1, 'Move right', '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5 8 6 4.5 9.5"/></svg>'),
    };
  }

  paint();
  return { order: () => [...cur], controls, paint };
}
