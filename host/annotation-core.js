export const BOARD_ASSETS = 'flowstage-assets';
export const TEXT_SIZES = Object.freeze(['s', 'm', 'l', 'xl']);
export const isAssetPath = (src) => typeof src === 'string'
  && /^flowstage-assets\/[a-f0-9]{16}\.(?:png|jpeg|gif|webp|svg)$(?![\s\S])/.test(src);

export function imageSize(w, h) {
  const scale = Math.min(1, 800 / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

// Text reflows as its width changes. A sticky resize keeps its aspect ratio,
// including older notes authored with unequal width and height.
export function resizeAnnotation(item, edge, dx, dy) {
  const west = edge.includes('w'), north = edge.includes('n');
  if (item.type === 'text') {
    const w = Math.max(Math.min(64, item.w), item.w + (west ? -dx : dx));
    return { w, x: west ? item.x + item.w - w : item.x };
  }
  const horizontal = west ? -dx : edge.includes('e') ? dx : 0;
  const vertical = north ? -dy : edge.includes('s') ? dy : 0;
  if (item.type === 'component') {
    const w = Math.max(120, item.w + horizontal), h = Math.max(80, item.h + vertical);
    return { w, h, x: west ? item.x + item.w - w : item.x, y: north ? item.y + item.h - h : item.y };
  }
  const dw = horizontal / item.w, dh = vertical / item.h;
  const delta = Math.abs(dw) >= Math.abs(dh) ? dw : dh;
  const scale = Math.max(Math.min(1, 48 / Math.min(item.w, item.h)), 1 + delta);
  const w = Math.round(item.w * scale), h = Math.round(item.h * scale);
  const x = item.x + (west ? item.w - w : edge.includes('e') ? 0 : Math.round((item.w - w) / 2));
  const y = item.y + (north ? item.h - h : edge.includes('s') ? 0 : Math.round((item.h - h) / 2));
  return { x, y, w, h };
}
