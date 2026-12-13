export function exportImageOptions({ page, section, format = 'png', scale = 2, theme } = {}) {
  if (!['png', 'pdf'].includes(format)) throw new Error('Choose PNG or PDF.');
  if (!['number', 'string'].includes(typeof scale) || !Number.isFinite(Number(scale)) || Number(scale) < 0.25 || Number(scale) > 4) {
    throw new Error('Choose an export scale between 0.25 and 4.');
  }
  for (const value of [page, section, theme]) {
    if (value !== undefined && (typeof value !== 'string' || !value.trim() || value.length > 200)) throw new Error('Invalid page, section or theme.');
  }
  return { page, section, format, scale: Number(scale), theme };
}

export function exportGroups(items, { section, format }) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const visible = items.filter((item) => {
    return belongsToExport(item, byId, null);
  });
  if (section && !visible.some((item) => item.id === section && item.type === 'section')) throw new Error('This section is missing or hidden.');
  if (section) return [section];
  const sections = visible.filter((item) => item.type === 'section').map((item) => item.id);
  if (format !== 'pdf' || !sections.length) return [null];
  if (visible.some((item) => item.type !== 'section' && !item.parent)) sections.push('');
  return sections;
}

export function belongsToExport(item, byId, section) {
  let inside = section === null || (section === '' && !item.parent && item.type !== 'section');
  const visited = new Set();
  for (let i = item; i && !visited.has(i.id); i = byId.get(i.parent)) {
    visited.add(i.id);
    if (i.hidden) return false;
    if (i.id === section) inside = true;
  }
  return inside;
}

export function captureBounds(rects, padding = 24) {
  if (!rects.length) return { x: 0, y: 0, width: 2 * padding, height: 2 * padding };
  const x = Math.floor(Math.min(...rects.map((r) => r.x))) - padding;
  const y = Math.floor(Math.min(...rects.map((r) => r.y))) - padding;
  return { x, y, width: Math.ceil(Math.max(...rects.map((r) => r.x + r.width))) + padding - x,
    height: Math.ceil(Math.max(...rects.map((r) => r.y + r.height))) + padding - y };
}

// The board is captured in tiles (one big captureBeyondViewport shot lost whole screens above ~30 MP), then
// stitched with bin/png.mjs, whose encoder takes at most 25 MP. That is the budget for one picture.
export const EXPORT_PIXEL_BUDGET = 25e6;
export const EXPORT_TILE = 2048;

/** Tiles (CSS px) covering a width × height board, row by row. */
export function exportTiles(width, height, tile = EXPORT_TILE) {
  const out = [];
  for (let y = 0; y < height; y += tile) for (let x = 0; x < width; x += tile) out.push({ x, y, w: Math.min(tile, width - x), h: Math.min(tile, height - y) });
  return out;
}

/** The largest scale ≤ `scale` that fits the export limits (16384 px a side, 25 MP), or null below 0.25×. */
export function fitExportScale(width, height, scale) {
  const fit = Math.min(scale, 16384 / width, 16384 / height, Math.sqrt(EXPORT_PIXEL_BUDGET / (width * height)));
  if (fit >= scale) return scale;
  const rounded = Math.floor(fit * 100) / 100;
  return rounded >= 0.25 ? rounded : null;
}
