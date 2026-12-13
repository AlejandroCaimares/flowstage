const name = (value) => typeof value === 'string' && !!value.trim() && value.length <= 200;

export function hotspotUrl(value) {
  if (!name(value)) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function validHotspots(hotspots) {
  if (!Array.isArray(hotspots) || hotspots.length > 64) return false;
  const ids = new Set();
  return hotspots.every((spot) => {
    if (!spot || !name(spot.id) || !name(spot.label) || ids.has(spot.id)) return false;
    ids.add(spot.id);
    const { x, y, w, h, target } = spot;
    if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.000001 || y + h > 1.000001) return false;
    if (target?.type === 'url') return !!hotspotUrl(target.url);
    return ['page', 'screen'].includes(target?.type) && name(target.id) &&
      (target.item === undefined || (target.type === 'page' && name(target.item)));
  });
}

export function hotspotRect(start, end, box) {
  const pct = (value, offset, size) => Math.min(1, Math.max(0, (value - offset) / size));
  const x = pct(start.x, box.left, box.width), y = pct(start.y, box.top, box.height);
  const x2 = pct(end.x, box.left, box.width), y2 = pct(end.y, box.top, box.height);
  return { x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x - x2), h: Math.abs(y - y2) };
}

export function hotspotHref(target) {
  if (target.type === 'url') return hotspotUrl(target.url);
  if (target.type === 'screen') return '#/prototype?' + new URLSearchParams({ screen: target.id, solo: 'auto' });
  if (target.type === 'page') return '#/canvas?' + new URLSearchParams({ page: target.id, ...(target.item ? { item: target.item } : {}) });
  return null;
}
