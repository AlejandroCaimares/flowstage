// Tidy up (Figma's "Tidy up"): even spacing in reading order. Pure, so scripts/tidy.test.mjs can test it.
// Boxes are { id, x, y, w, h } in board pixels; the canvas measures screens, other items carry their own size.
import { SECTION_PADDING } from './section-core.js';

export const TIDY_GAP = 80;
export const SECTION_GAP = 160;

/** Group boxes into rows: a box whose vertical centre falls inside a row's span joins it. Rows run top to bottom, left to right. */
export function rowsOf(boxes) {
  const rows = [];
  for (const box of [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const mid = box.y + box.h / 2;
    const row = rows.find((r) => mid >= r.top && mid <= r.bottom);
    if (row) { row.items.push(box); row.bottom = Math.max(row.bottom, box.y + box.h); }
    else rows.push({ top: box.y, bottom: box.y + box.h, items: [box] });
  }
  return rows.map((r) => r.items.sort((a, b) => a.x - b.x || a.y - b.y));
}

/** Lay rows out from origin with an even gap. Returns Map id → { x, y } and the size of what was laid out. */
export function layRows(rows, origin, gap = TIDY_GAP) {
  const at = new Map();
  let y = origin.y, w = 0;
  for (const row of rows) {
    let x = origin.x, h = 0;
    for (const box of row) {
      at.set(box.id, { x: Math.round(x), y: Math.round(y) });
      x += box.w + gap;
      h = Math.max(h, box.h);
    }
    w = Math.max(w, x - gap - origin.x);
    y += h + gap;
  }
  // Screens are measured from the page, so sizes can be fractional; the board file stores whole pixels.
  return { at, w: Math.ceil(w), h: Math.ceil(rows.length ? y - gap - origin.y : 0) };
}

/** Tidy just these boxes in place: the rows they already form, evenly spaced from their top-left corner. */
export function tidyBoxes(boxes, gap = TIDY_GAP) {
  if (boxes.length < 2) return new Map();
  const origin = { x: Math.min(...boxes.map((b) => b.x)), y: Math.min(...boxes.map((b) => b.y)) };
  return layRows(rowsOf(boxes), origin, gap).at;
}

/**
 * Tidy the whole page, or with `only` just those sections and items: each section's members in even rows with the
 * section fitted around them, sections stacked top to bottom in their current order from the top-left of what is
 * tidied, and loose items in rows below. One selected section stays where it is. Locked and hidden items stay put,
 * and so do members of sections that are not being tidied.
 * items: the page's items; boxOf(item) → its box. Returns the changed items (for updateBoardItems).
 */
export function tidyPage(items, boxOf, { only = null, gap = TIDY_GAP, sectionGap = SECTION_GAP, padding = SECTION_PADDING } = {}) {
  const free = (item) => item.type !== 'connector' && !item.locked && !item.hidden && (!only || only.has(item.id));
  const sections = items.filter((i) => i.type === 'section' && free(i)).sort((a, b) => a.y - b.y || a.x - b.x);
  const sectionIds = new Set(sections.map((s) => s.id));
  const allSections = new Set(items.filter((i) => i.type === 'section').map((i) => i.id));
  const loose = items.filter((i) => i.type !== 'section' && free(i) && !allSections.has(i.parent));
  const placed = [...sections, ...loose];
  if (!placed.length) return [];
  const box = (item) => ({ ...boxOf(item), id: item.id });
  const left = Math.round(Math.min(...placed.map((i) => boxOf(i).x)));
  let top = Math.round(Math.min(...placed.map((i) => boxOf(i).y)));
  const out = new Map();

  for (const section of sections) {
    const members = items.filter((i) => i.parent === section.id && i.type !== 'section' && !i.locked && !i.hidden).map(box);
    let w = section.w, h = section.h;
    if (members.length) {
      const laid = layRows(rowsOf(members), { x: left + padding, y: top + padding }, gap);
      for (const m of members) out.set(m.id, laid.at.get(m.id));
      w = laid.w + padding * 2;
      h = laid.h + padding * 2;
    }
    out.set(section.id, { x: left, y: top, w, h });
    top += h + sectionGap;
  }
  if (loose.length) for (const [id, at] of layRows(rowsOf(loose.map(box)), { x: left, y: top }, gap).at) out.set(id, at);

  return items.filter((i) => out.has(i.id)).map((i) => ({ ...i, ...out.get(i.id) }))
    .filter((next, n) => ['x', 'y', 'w', 'h'].some((k) => next[k] !== items.find((i) => i.id === next.id)[k]));
}

