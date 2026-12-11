import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorPoint, attachedTo, connectorEnds, facingSide, midpoint, pathData, resizeShape, routeConnector, shiftFreeEnds, validEnd } from '../host/connector-core.js';
import { checkBoard, moveSelection, pruneBoard, removeItems } from '../host/board-core.js';

const box = { x: 100, y: 100, w: 200, h: 100 };

test('anchor points are the middles of the sides', () => {
  assert.deepEqual(anchorPoint(box, 'top'), { x: 200, y: 100 });
  assert.deepEqual(anchorPoint(box, 'right'), { x: 300, y: 150 });
  assert.deepEqual(anchorPoint(box, 'bottom'), { x: 200, y: 200 });
  assert.deepEqual(anchorPoint(box, 'left'), { x: 100, y: 150 });
});

test('the facing side follows the dominant axis, scaled by the box', () => {
  assert.equal(facingSide(box, { x: 900, y: 160 }), 'right');
  assert.equal(facingSide(box, { x: -500, y: 120 }), 'left');
  assert.equal(facingSide(box, { x: 210, y: 900 }), 'bottom');
  assert.equal(facingSide(box, { x: 220, y: -40 }), 'top');
});

test('ends resolve to the facing sides, or a given side, or a free point', () => {
  const boxes = { a: { x: 0, y: 0, w: 100, h: 100 }, b: { x: 400, y: 20, w: 100, h: 100 } };
  const ends = connectorEnds({ from: { item: 'a' }, to: { item: 'b' } }, (id) => boxes[id]);
  assert.deepEqual(ends, { from: { x: 100, y: 50, side: 'right' }, to: { x: 400, y: 70, side: 'left' } });
  const sided = connectorEnds({ from: { item: 'a', side: 'bottom' }, to: { x: 5, y: 600 } }, (id) => boxes[id]);
  assert.deepEqual(sided, { from: { x: 50, y: 100, side: 'bottom' }, to: { x: 5, y: 600 } });
  assert.equal(connectorEnds({ from: { item: 'gone' }, to: { item: 'b' } }, (id) => boxes[id]), null);
});

test('elbow routes are orthogonal with at most two bends', () => {
  const orthogonal = (pts) => pts.slice(1).every((p, i) => p.x === pts[i].x || p.y === pts[i].y);
  const hh = routeConnector({ x: 0, y: 0, side: 'right' }, { x: 200, y: 100, side: 'left' });
  assert.deepEqual(hh, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }]);
  const vv = routeConnector({ x: 0, y: 0, side: 'bottom' }, { x: 100, y: 300, side: 'top' });
  assert.deepEqual(vv, [{ x: 0, y: 0 }, { x: 0, y: 150 }, { x: 100, y: 150 }, { x: 100, y: 300 }]);
  const hv = routeConnector({ x: 0, y: 0, side: 'right' }, { x: 200, y: 300, side: 'top' });
  assert.deepEqual(hv, [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 300 }]);
  for (const r of [hh, vv, hv]) { assert.ok(orthogonal(r)); assert.ok(r.length - 2 <= 2); }
  assert.equal(routeConnector({ x: 0, y: 0 }, { x: 0, y: 90 }).length, 2, 'aligned ends need no bend');
  assert.equal(routeConnector({ x: 0, y: 0 }, { x: 50, y: 90 }, 'straight').length, 2);
});

test('the label sits halfway along the line', () => {
  assert.deepEqual(midpoint([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]), { x: 100, y: 0 });
  assert.deepEqual(midpoint([{ x: 0, y: 0 }, { x: 0, y: 40 }]), { x: 0, y: 20 });
  assert.equal(pathData([{ x: 0, y: 0 }, { x: 10.4, y: 5.6 }]), 'M0,0 L10,6');
});

test('removing an item removes the connectors attached to it; undo is the store\'s', () => {
  const items = [
    { id: 'a', type: 'shape', x: 0, y: 0, w: 100, h: 100 },
    { id: 'b', type: 'shape', x: 400, y: 0, w: 100, h: 100 },
    { id: 'c', type: 'connector', from: { item: 'a' }, to: { item: 'b' } },
    { id: 'free', type: 'connector', from: { item: 'a' }, to: { x: 900, y: 0 } },
    { id: 'other', type: 'connector', from: { x: 0, y: 500 }, to: { x: 300, y: 500 } },
  ];
  const board = { version: 1, pages: [{ id: 'p', name: 'Page 1', items }] };
  assert.deepEqual(removeItems(board, new Set(['b'])).pages[0].items.map((i) => i.id), ['a', 'free', 'other']);
  assert.deepEqual(removeItems(board, new Set(['a'])).pages[0].items.map((i) => i.id), ['b', 'other']);
  assert.ok(attachedTo(items[2], new Set(['b'])) && !attachedTo(items[4], new Set(['a'])));
});

test('a screen removed from the manifest takes its connectors with it', () => {
  const board = { version: 1, pages: [{ id: 'p', name: 'Page 1', items: [
    { id: 's-menu', type: 'screen', screen: 'menu', x: 0, y: 0 },
    { id: 's-cart', type: 'screen', screen: 'cart', x: 500, y: 0 },
    { id: 'c', type: 'connector', from: { item: 's-menu' }, to: { item: 's-cart' } },
  ] }] };
  const next = pruneBoard(board, ['menu']).pages[0].items;
  assert.deepEqual(next.map((i) => i.id), ['s-menu']);
  assert.deepEqual(checkBoard({ ...board, pages: [{ ...board.pages[0], items: next }] }, ['menu']).errs, []);
});

test('moving a selection shifts free connector ends and leaves attached ones to their items', () => {
  const items = [
    { id: 'a', type: 'shape', x: 0, y: 0, w: 100, h: 100 },
    { id: 'c', type: 'connector', from: { item: 'a' }, to: { x: 300, y: 300 } },
  ];
  const board = { version: 1, pages: [{ id: 'p', name: 'Page 1', items }] };
  const entries = items.map((i) => [i, i.type === 'connector' ? null : i]);
  const next = moveSelection(board, entries, new Set(['a', 'c']), 10, 20).pages[0].items;
  assert.deepEqual([next[0].x, next[0].y], [10, 20]);
  assert.deepEqual(next[1].from, { item: 'a' });
  assert.deepEqual(next[1].to, { x: 310, y: 320 });
  assert.deepEqual(shiftFreeEnds(items[1], 1, 1).from, { item: 'a' });
});

test('the board validator accepts shapes and connectors and rejects bad ones', () => {
  const ok = { version: 1, pages: [{ id: 'p', name: 'Page 1', items: [
    { id: 's', type: 'shape', x: 0, y: 0, w: 100, h: 80, shape: 'diamond', fill: 'blue', stroke: 'none', text: 'Decide' },
    { id: 'c', type: 'connector', from: { item: 's', side: 'right' }, to: { x: 400, y: 40 }, line: 'elbow', style: 'dashed', head: 'none', label: 'yes' },
  ] }] };
  assert.deepEqual(checkBoard(ok, []).errs, []);
  const bad = { version: 1, pages: [{ id: 'p', name: 'Page 1', items: [
    { id: 's', type: 'shape', x: 0, y: 0, w: 100, h: 80, shape: 'star', fill: 'teal' },
    { id: 'c', type: 'connector', from: { item: 'nope' }, to: { x: 'a' }, line: 'curvy' },
  ] }] };
  const errs = checkBoard(bad, []).errs.join('\n');
  for (const part of ['.shape', '.fill', '.from', '.to', '.line']) assert.match(errs, new RegExp(part.replace('.', '\\.')));
  assert.ok(validEnd({ item: 'x', side: 'top' }) && !validEnd({ item: 'x', side: 'up' }));
});

test('shapes resize freely, with a minimum', () => {
  assert.deepEqual(resizeShape({ x: 0, y: 0, w: 100, h: 100 }, 'se', 50, -20), { x: 0, y: 0, w: 150, h: 80 });
  assert.deepEqual(resizeShape({ x: 0, y: 0, w: 100, h: 100 }, 'nw', 500, 500), { x: 76, y: 76, w: 24, h: 24 });
});
