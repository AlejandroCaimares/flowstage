// Snapping while moving board items (A5): the moving group's edges and centre snap to other items' edges and
// centres within a threshold, and the matched lines come back as guides. Pure, for scripts/snap.test.mjs.
// Boxes are { x, y, w, h } in board pixels.

const xs = (b) => [b.x, b.x + b.w / 2, b.x + b.w];
const ys = (b) => [b.y, b.y + b.h / 2, b.y + b.h];

/** The box around several boxes. */
export function unionBox(boxes) {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

function best(lines, targets, threshold) {
  let pick = null;
  for (const line of lines) {
    for (const target of targets) {
      const d = target - line;
      if (Math.abs(d) <= threshold && (!pick || Math.abs(d) < Math.abs(pick.d))) pick = { d, at: target };
    }
  }
  return pick;
}

/**
 * Snap `moving` (the group's box after the raw move) to `others`. threshold is in board px (6 screen px / zoom).
 * Returns { dx, dy } to add to the move, and guides: [{ axis: 'x', at, from, to } | { axis: 'y', at, from, to }]
 * spanning the moving box and every item that shares the snapped line.
 */
export function snapMove(moving, others, threshold) {
  const sx = best(xs(moving), others.flatMap(xs), threshold);
  const sy = best(ys(moving), others.flatMap(ys), threshold);
  const dx = sx ? sx.d : 0, dy = sy ? sy.d : 0;
  const moved = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const guides = [];
  const near = (a, b) => Math.abs(a - b) < 0.5;
  if (sx) {
    const with_ = others.filter((b) => xs(b).some((v) => near(v, sx.at)));
    const span = [moved, ...with_];
    guides.push({ axis: 'x', at: sx.at, from: Math.min(...span.map((b) => b.y)), to: Math.max(...span.map((b) => b.y + b.h)) });
  }
  if (sy) {
    const with_ = others.filter((b) => ys(b).some((v) => near(v, sy.at)));
    const span = [moved, ...with_];
    guides.push({ axis: 'y', at: sy.at, from: Math.min(...span.map((b) => b.x)), to: Math.max(...span.map((b) => b.x + b.w)) });
  }
  return { dx, dy, guides };
}

/** Round a move so the group's top-left lands on the grid (the optional 8 px grid). */
export function snapToGrid(moving, dx, dy, grid = 8) {
  return {
    dx: Math.round((moving.x + dx) / grid) * grid - moving.x,
    dy: Math.round((moving.y + dy) / grid) * grid - moving.y,
  };
}

/** New z values for a reordered list (front first, as the layers panel shows them): back gets 0, front gets n-1. */
export function zOrder(idsFrontFirst) {
  const n = idsFrontFirst.length;
  return new Map(idsFrontFirst.map((id, i) => [id, n - 1 - i]));
}
