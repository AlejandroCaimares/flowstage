import test from 'node:test';
import assert from 'node:assert/strict';
import { addSection, checkBoard, moveSelection, pruneBoard, removeItems, setSection } from '../host/board-core.js';
import { moveTargets, resizeSection, sectionAt, sectionBounds, sectionOrder, SECTION_COLORS } from '../host/section-core.js';

const sec = (id, fields = {}) => ({ id, type: 'section', x: 0, y: 0, w: 300, h: 300, title: 'Section', ...fields });
const sticky = (id, fields = {}) => ({ id, type: 'sticky', x: 16, y: 16, w: 30, h: 30, ...fields });
const file = (...items) => ({ version: 1, pages: [{ id: 'main', name: 'Board', items }] });
const read = (board, id) => board.pages[0].items.find((item) => item.id === id);
const move = (board, ids, x, y) => moveSelection(board, board.pages[0].items.map((item) => [item, item]), new Set(ids), x, y);

test('membership follows the topmost visible section at the item center', () => {
  const big = sec('big'), small = sec('small', { x: 100, y: 100, w: 100, h: 100, z: -1 });
  const later = sec('later', { x: 100, y: 100, w: 100, h: 100 });
  const hidden = sec('hidden', { x: 140, y: 140, w: 20, h: 20, hidden: true });
  const order = [hidden, small, later, big].sort(sectionOrder);
  assert.deepEqual(order.map((item) => item.id), ['big', 'small', 'later', 'hidden']);
  assert.equal(sectionAt(order, { x: 80, y: 80, w: 40, h: 40 }), later);
  assert.equal(sectionAt(order, { x: 0, y: 0, w: 75, h: 75 }), big);
  assert.equal(sectionAt(order, { x: 290, y: 290, w: 30, h: 30 }), undefined);
  let board = file(big, small, sticky('note', { x: 310, y: 110, w: 100, h: 100 }));
  board = move(board, ['note'], -220, 0);
  assert.equal(read(board, 'note').parent, 'small');
  board = move(board, ['note'], 210, 0);
  assert.equal(read(board, 'note').parent, undefined);
});

test('moving a section carries its visible, locked and hidden members exactly once', () => {
  const section = sec('section');
  const members = [sticky('one', { parent: section.id }), sticky('two', { parent: section.id, locked: true }), sticky('three', { parent: section.id, hidden: true })];
  const unrelated = sticky('other');
  const board = file(section, ...members, unrelated);
  assert.deepEqual(moveTargets(board.pages[0].items, new Set(['section', 'one'])), [section, ...members]);
  const moved = move(board, ['section', 'one'], 50, -12);
  for (const item of [section, ...members]) assert.deepEqual(read(moved, item.id), { ...item, x: item.x + 50, y: item.y - 12 });
  assert.equal(read(moved, unrelated.id), unrelated);
});

test('eight resize directions preserve their opposite edges and clamp at the minimum', () => {
  const section = sec('section', { x: 10, y: 20, w: 100, h: 80 });
  for (const [edge, expected] of Object.entries({
    n: [10, 32, 100, 68], ne: [10, 32, 108, 68], e: [10, 20, 108, 80], se: [10, 20, 108, 92],
    s: [10, 20, 100, 92], sw: [18, 20, 92, 92], w: [18, 20, 92, 80], nw: [18, 32, 92, 68],
  })) assert.deepEqual(Object.values(resizeSection(section, edge, 8, 12)), expected, edge);
  assert.deepEqual(resizeSection(section, 'nw', 500, 500), { x: 86, y: 76, w: 24, h: 24 });
});

test('wrap and fit use padded board coordinates and keep the contents in place', () => {
  const start = sec('old');
  const one = sticky('a', { x: 15, y: -16, parent: 'old' });
  const two = sticky('b', { x: 380, y: 70 });
  const board = file(start, one, two);
  const bounds = sectionBounds([one, two]);
  assert.deepEqual(bounds, { x: -25, y: -56, w: 475, h: 196 });
  const wrap = addSection(board, bounds, [start, one, two]);
  assert.equal(read(wrap.board, 'old'), start);
  for (const item of [one, two]) assert.deepEqual(read(wrap.board, item.id), { ...item, parent: wrap.id });
  const shrunk = setSection(wrap.board, wrap.id, { w: 79 });
  assert.equal(read(shrunk, 'b').parent, wrap.id);
  assert.equal(read(shrunk, 'b').x, 380);
  const fitted = setSection(shrunk, wrap.id, bounds);
  assert.equal(read(fitted, 'b'), read(shrunk, 'b'));
  assert.equal(setSection(fitted, wrap.id, bounds), fitted);
  const removed = removeItems(fitted, new Set([wrap.id]));
  assert.equal(read(removed, wrap.id), undefined);
  assert.deepEqual(read(removed, 'a'), { ...sticky('a'), x: 15, y: -16 });
  assert.equal(sectionBounds([]), null);
});

test('section color validation accepts the eight named tones and legacy nested sections flatten', () => {
  for (const color of SECTION_COLORS) assert.deepEqual(checkBoard(file(sec('one', { color })), []).errs, []);
  assert.match(checkBoard(file(sec('one', { color: '#87CEEB' })), []).errs[0], /expected one of gray/);
  const board = file(sec('one'), sec('two', { parent: 'one' }));
  assert.match(checkBoard(board, []).warns[0], /cleared/);
  assert.equal(read(pruneBoard(board, []), 'two').parent, undefined);
});
