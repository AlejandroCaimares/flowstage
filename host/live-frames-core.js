// Pick the next live set before touching the DOM so eviction always precedes mounting.
export const LIVE_FRAME_LIMIT = 12;
export const LIVE_FRAME_ZOOM = 0.35;

export function chooseLiveFrames({ cards, viewport, zoom, live = new Map(), forced = [] }) {
  const { x, y, w, h } = viewport;
  const near = cards.filter(({ box: b }) =>
    b.x + b.w > x - w / 2 && b.x < x + w * 1.5 &&
    b.y + b.h > y - h / 2 && b.y < y + h * 1.5);
  const distance = ({ box: b }) => (b.x + b.w / 2 - x - w / 2) ** 2 + (b.y + b.h / 2 - y - h / 2) ** 2;
  near.sort((a, b) => distance(a) - distance(b) || (live.get(b.id) ?? -1) - (live.get(a.id) ?? -1));

  const active = new Set(cards.map(({ id }) => id));
  const keep = new Set(forced.filter((id) => active.has(id)).slice(0, LIVE_FRAME_LIMIT));
  for (const { id, eligible = true, allowSmall = false } of near) {
    if (keep.size === LIVE_FRAME_LIMIT) break;
    if (eligible && (allowSmall || zoom >= LIVE_FRAME_ZOOM)) keep.add(id);
  }

  const visible = new Set(near.filter(({ box: b }) =>
    b.x + b.w > x && b.x < x + w && b.y + b.h > y && b.y < y + h).map(({ id }) => id));
  const evict = [...live.keys()].filter((id) => !keep.has(id)).sort((a, b) => live.get(a) - live.get(b));
  return { keep, evict, visible, near: near.map(({ id }) => id) };
}
