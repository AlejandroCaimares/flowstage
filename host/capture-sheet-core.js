// Sizes and places screens on a capture sheet (capture-sheet.js).
export const SHEET = 1200; // css px each way; the tab paints at 2x
const GAP = 4;
export const PAINT_AREA = 2_400_000; // css px of screens drawn per sheet (about 7 phones), so heavy pages arrive a few at a time
const THUMB_AREA = 160_000; // picture pixels: a phone is about 270 x 590, sharp up to 35% zoom on a 2x display

/** Picture pixels per css px of a screen: small screens keep their full 2x, big ones shrink to THUMB_AREA. */
export const thumbScale = (w, h) => Math.min(2, Math.sqrt(THUMB_AREA / (w * h)), (SHEET * 2) / w, (SHEET * 2) / h);

/** Place boxes in rows, in order. A box that no longer fits is left out (null) for the next sheet. */
export function packSheet(sizes, { size = SHEET, gap = GAP, limit = Infinity, budget = Infinity } = {}) {
  const rows = [];
  let bottom = 0, count = 0, painted = 0;
  return sizes.map(({ w, h, area = 0 }) => {
    if (count >= limit || (count && painted + area > budget)) return null;
    let row = rows.find((r) => r.x + w <= size && h <= r.h);
    if (!row) {
      if (w > size || bottom + h > size) return null;
      rows.push(row = { x: 0, y: bottom, h });
      bottom += h + gap;
    }
    const at = { x: row.x, y: row.y };
    row.x += w + gap;
    count++;
    painted += area;
    return at;
  });
}
