import assert from 'node:assert/strict';
import test from 'node:test';
import { snapMove, snapToGrid, unionBox, zOrder } from '../host/snap-core.js';

test('a moving box snaps its left edge to a near edge and reports the guide', () => {
  const r = snapMove({ x: 103, y: 500, w: 50, h: 50 }, [{ x: 100, y: 0, w: 80, h: 80 }], 6);
  assert.equal(r.dx, -3);
  assert.equal(r.dy, 0);
  assert.deepEqual(r.guides, [{ axis: 'x', at: 100, from: 0, to: 550 }]);
});

test('centres snap to centres, and the nearest line wins', () => {
  // moving centre x = 125+25 = 150; other centre = 152; other left = 155 (moving right edge 175, too far)
  const r = snapMove({ x: 125, y: 0, w: 50, h: 50 }, [{ x: 132, y: 300, w: 40, h: 40 }], 6);
  assert.equal(r.dx, 2);
  assert.equal(r.guides[0].at, 152);
});

test('both axes snap at once; nothing within the threshold means no snap', () => {
  const r = snapMove({ x: 98, y: 203, w: 10, h: 10 }, [{ x: 100, y: 200, w: 50, h: 50 }], 6);
  assert.deepEqual([r.dx, r.dy], [2, -3]);
  assert.equal(r.guides.length, 2);
  const none = snapMove({ x: 0, y: 0, w: 10, h: 10 }, [{ x: 100, y: 100, w: 10, h: 10 }], 6);
  assert.deepEqual(none, { dx: 0, dy: 0, guides: [] });
});

test('after snapping the edges align exactly', () => {
  const moving = { x: 401.4, y: 10, w: 100, h: 60 }, other = { x: 300, y: 10, w: 100, h: 60 };
  const r = snapMove(moving, [other], 6);
  assert.equal(moving.x + r.dx, other.x + other.w);
});

test('grid snapping rounds the group corner to 8 px', () => {
  assert.deepEqual(snapToGrid({ x: 3, y: 5 }, 10, 10), { dx: 13, dy: 11 });
});

test('union box and z order', () => {
  assert.deepEqual(unionBox([{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: -5, w: 5, h: 5 }]), { x: 0, y: -5, w: 25, h: 15 });
  assert.deepEqual([...zOrder(['front', 'mid', 'back'])], [['front', 2], ['mid', 1], ['back', 0]]);
});
