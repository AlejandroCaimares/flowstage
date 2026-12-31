// Where each card's picture sits in graphics memory (canvas-gpu.js draws them). No DOM here, so tests can import it.
export const TEXTURE = 2048; // px each way; one texture holds many pictures
export const MAX_TEXTURES = 12; // about 250 MB with their smaller copies
export const PAD = 8; // empty px around a picture: three halvings later there is still one between neighbours
const BUDGET = 38_000_000; // picture px for a whole page, leaving room for uneven packing

/** One scale for every picture of a page, so all of them fit in memory: 1 unless the page is very big. */
export function pictureScale(sizes) {
  const area = sizes.reduce((sum, { w, h }) => sum + (w + PAD) * (h + PAD), 0);
  return Math.min(1, Math.sqrt(BUDGET / Math.max(1, area)));
}

/** A picture's size in memory, in whole px and never larger than a texture. */
export function storedSize({ w, h }, scale) {
  const most = TEXTURE - 2 * PAD, k = Math.min(scale, most / w, most / h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Hands out places for pictures, in rows of about the same height. */
export function createAtlas({ size = TEXTURE, textures = MAX_TEXTURES } = {}) {
  let rows = [], bottoms = [];
  const cell = (n) => Math.ceil((n + PAD) / PAD) * PAD;
  return {
    /** { texture, x, y }, or null when there is no room left. */
    place(w, h) {
      const cw = cell(w), ch = cell(h);
      if (cw + PAD > size || ch + PAD > size) return null;
      let row = rows.find((r) => ch <= r.h && ch > r.h * 0.7 && r.x + cw <= size);
      if (!row) {
        let texture = bottoms.findIndex((bottom) => bottom + ch <= size);
        if (texture < 0) {
          if (bottoms.length === textures) {
            // Full: a taller row still beats leaving the picture out.
            row = rows.find((r) => ch <= r.h && r.x + cw <= size);
            if (!row) return null;
          } else texture = bottoms.push(PAD) - 1;
        }
        if (!row) {
          rows.push(row = { texture, x: PAD, y: bottoms[texture], h: ch });
          bottoms[texture] += ch;
        }
      }
      const at = { texture: row.texture, x: row.x, y: row.y };
      row.x += cw;
      return at;
    },
    clear() { rows = []; bottoms = []; },
  };
}
