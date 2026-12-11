// Shapes and connectors on the board: the pure parts (anchor points, routing, labels, detaching), so
// scripts/connector.test.mjs can test them. Boxes are { x, y, w, h } in board pixels.
import { SECTION_COLORS } from './section-core.js';

export const SHAPES = Object.freeze(['rect', 'ellipse', 'diamond']);
export const SHAPE_FILLS = Object.freeze([...SECTION_COLORS, 'none']);
export const SIDES = Object.freeze(['top', 'right', 'bottom', 'left']);
export const LINES = Object.freeze(['straight', 'elbow']);
export const LINE_STYLES = Object.freeze(['solid', 'dashed']);
export const HEADS = Object.freeze(['arrow', 'none']);
export const CONNECTOR_DEFAULTS = Object.freeze({ line: 'elbow', style: 'solid', head: 'arrow' });

const horizontal = (side) => side === 'left' || side === 'right';
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The middle of one side of a box. */
export function anchorPoint(box, side) {
  const c = centre(box);
  if (side === 'top') return { x: c.x, y: box.y };
  if (side === 'bottom') return { x: c.x, y: box.y + box.h };
  if (side === 'left') return { x: box.x, y: c.y };
  return { x: box.x + box.w, y: c.y };
}

/** The side of `box` that faces `toward` (a point): the dominant axis between the box's centre and the point. */
export function facingSide(box, toward) {
  const c = centre(box);
  const dx = (toward.x - c.x) / Math.max(1, box.w), dy = (toward.y - c.y) / Math.max(1, box.h);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

const isItemEnd = (end) => end && typeof end.item === 'string';
const isPointEnd = (end) => end && Number.isFinite(end.x) && Number.isFinite(end.y) && end.item === undefined;
export const validEnd = (end) => (isItemEnd(end) && (end.side === undefined || SIDES.includes(end.side))) || isPointEnd(end);

/**
 * Resolve both ends of a connector to points. boxOf(id) → the item's box, or null when it is gone.
 * Returns { from: { x, y, side? }, to: { x, y, side? } } or null when an attached item has no box.
 */
export function connectorEnds(connector, boxOf) {
  const boxes = [connector.from, connector.to].map((end) => (isItemEnd(end) ? boxOf(end.item) : null));
  if ((isItemEnd(connector.from) && !boxes[0]) || (isItemEnd(connector.to) && !boxes[1])) return null;
  // A free end aims at itself; an attached end without a side faces the other end's centre.
  const target = (end, box) => (box ? centre(box) : { x: end.x, y: end.y });
  const resolve = (end, box, other, otherBox) => {
    if (!box) return { x: end.x, y: end.y };
    const side = end.side || facingSide(box, target(other, otherBox));
    return { ...anchorPoint(box, side), side };
  };
  return {
    from: resolve(connector.from, boxes[0], connector.to, boxes[1]),
    to: resolve(connector.to, boxes[1], connector.from, boxes[0]),
  };
}

/**
 * The points of a connector's line. Straight: two points. Elbow: orthogonal, at most two bends.
 * An end's side says which way the line leaves it; a free end leaves along the dominant axis.
 */
export function routeConnector(from, to, line = 'elbow') {
  const a = { x: from.x, y: from.y }, b = { x: to.x, y: to.y };
  if (line !== 'elbow' || a.x === b.x || a.y === b.y) return [a, b];
  const dominant = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v';
  const axis = (end) => (end.side ? (horizontal(end.side) ? 'h' : 'v') : dominant);
  const s = axis(from), e = axis(to);
  if (s === 'h' && e === 'h') { const mx = Math.round((a.x + b.x) / 2); return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]; }
  if (s === 'v' && e === 'v') { const my = Math.round((a.y + b.y) / 2); return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]; }
  return s === 'h' ? [a, { x: b.x, y: a.y }, b] : [a, { x: a.x, y: b.y }, b];
}

/** The point halfway along a polyline (where a label sits). */
export function midpoint(points) {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let half = lengths.reduce((s, l) => s + l, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    if (half <= length && length > 0) {
      const t = half / length, p = points[i], q = points[i + 1];
      return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
    }
    half -= length;
  }
  return { ...points[0] };
}

/** SVG path data for the points. */
export const pathData = (points) => points.map((p, i) => `${i ? 'L' : 'M'}${Math.round(p.x)},${Math.round(p.y)}`).join(' ');

/**
 * Connectors attached to items that are being removed keep their line: those ends become free points at
 * their last position. Returns the updated connectors (only the changed ones).
 */
export function detachConnectors(items, removed, boxOf) {
  const out = [];
  for (const c of items) {
    if (c.type !== 'connector' || removed.has(c.id)) continue;
    const hits = [c.from, c.to].map((end) => isItemEnd(end) && removed.has(end.item));
    if (!hits.some(Boolean)) continue;
    const ends = connectorEnds(c, boxOf);
    const free = (end, hit, at) => (hit && at ? { x: Math.round(at.x), y: Math.round(at.y) } : end);
    out.push({ ...c, from: free(c.from, hits[0], ends?.from), to: free(c.to, hits[1], ends?.to) });
  }
  return out;
}

/** Move a connector's free ends (attached ends follow their items on their own). */
export function shiftFreeEnds(connector, dx, dy) {
  const move = (end) => (isPointEnd(end) ? { x: end.x + dx, y: end.y + dy } : end);
  return { ...connector, from: move(connector.from), to: move(connector.to) };
}

/** Free resize for a shape (no aspect lock), never smaller than 24 px. */
export function resizeShape(box, edge, dx, dy, min = 24) {
  let { x, y, w, h } = box;
  if (edge.includes('w')) { const d = Math.min(dx, w - min); x += d; w -= d; }
  if (edge.includes('n')) { const d = Math.min(dy, h - min); y += d; h -= d; }
  if (edge.includes('e')) w = Math.max(min, w + dx);
  if (edge.includes('s')) h = Math.max(min, h + dy);
  return { x, y, w, h };
}
