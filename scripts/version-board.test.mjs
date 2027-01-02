// Two versions on one board: where the sections, the screens and the steps go (host/version-board-core.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasLayout, flowPair, flowRows, flowsIn, gridPlaces, secondAt } from '../host/version-board-core.js';

const manifest = { app: { start: '#/' }, devices: { small: { w: 100, h: 200 } }, defaults: { device: 'small' },
  screens: ['a', 'b', 'c'].map((id) => ({ id, title: id.toUpperCase() })), canvas: { gap: 20, sections: [{ title: 'One', screens: ['a', 'b'] }] } };
const overlap = (x, y) => x.x < y.x + y.w && y.x < x.x + x.w && x.y < y.y + y.h && y.y < x.y + x.h;

test('a canvas without a board: a row for each section in flowstage.json, and the rest after them', () => {
  const { sections, cards } = canvasLayout({ manifest });
  assert.deepEqual([sections.map((s) => s.title), cards.map((c) => [c.id, c.n])], [['One', 'Other'], [['a', 1], ['b', 2], ['c', 3]]]);
  assert.equal(cards[1].x - cards[0].x, 120); assert.equal(cards[0].y, cards[1].y); assert.ok(cards[2].y > sections[0].y + sections[0].h);
  assert.deepEqual(canvasLayout({ manifest: null }), { w: 0, h: 0, sections: [], cards: [] });
});

test('a canvas with a board: where that version had them, on every page, with room for the names', () => {
  const at = (id, x, y, more) => ({ id, type: 'screen', screen: id.slice(0, 1), x, y, ...more });
  const board = { version: 1, pages: [{ id: 'p', name: 'P', items: [{ id: 's', type: 'section', x: -50, y: 0, w: 300, h: 400, title: 'Top' }, at('a', 0, 20), { id: 't', type: 'section', x: -50, y: 410, w: 300, h: 400, title: 'Low' }, at('b', 30, 430), at('c', 0, 0, { hidden: true }), at('a2', 0, 0, { device: { width: 50 } })] }, { id: 'old', name: 'Old', archived: true, items: [at('c1', 0, 0)] }] };
  const near = canvasLayout({ manifest, board }, 5), far = canvasLayout({ manifest, board }, 100), y = (l) => l.sections.map((s) => s.y);
  assert.deepEqual([near.cards.map((c) => [c.id, c.x]), y(near).slice(0, 2), y(far).slice(0, 2)], [[['a', 50], ['b', 80], ['c', 40]], [0, 410], [0, 500]]);
  assert.equal(far.cards[1].y - far.sections[1].y, near.cards[1].y - near.sections[1].y); // a screen moves with its section
  assert.ok(far.cards.every((c, i) => far.cards.every((d, j) => i === j || !overlap(c, d))));
  assert.equal(far.h, Math.max(...far.sections.map((s) => s.y + s.h)));
});

test('a flow twice: every step above itself, an empty place where a version has none', () => {
  const flow = (...titles) => ({ manifest: { ...manifest, flows: [{ id: 'f', steps: titles.map((title) => ({ title })) }] } });
  const steps = [{ before: 1, after: 1, is: 'same' }, { before: null, after: 2, is: 'new' }, { before: 2, after: 3, is: 'changed', where: [] }];
  const { before, after, w } = flowPair('f', steps, flow('In', 'Out'), flow('In', 'Middle', 'Out'), 20);
  assert.deepEqual([before.cards.map((c) => c.hole ? '-' : c.title), after.cards.map((c) => c.title)], [['In', '-', 'Out'], ['In', 'Middle', 'Out']]);
  assert.deepEqual(before.cards.map((c) => c.x), after.cards.map((c) => c.x)); assert.equal(w, after.cards[2].x + 100 + 40);
  assert.deepEqual(before.cards.map((c) => c.link), [null, null, 'tap']);
  assert.deepEqual(flowPair('f', [{ before: null, after: 1, is: 'new' }], null, flow('In')).before.cards.map((c) => c.hole), [true]);
});

test('places: a grid in rows, and after goes where both are seen largest', () => {
  assert.deepEqual([gridPlaces(3, { w: 10, h: 10 }, 2, 2), gridPlaces(1, { w: 10, h: 10 }).w], [{ at: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 0, y: 12 }], w: 22, h: 22 }, 10]);
  const view = { w: 1000, h: 600 };
  assert.deepEqual([secondAt({ w: 900, h: 100 }, { w: 900, h: 100 }, view, 10), secondAt({ w: 100, h: 900 }, { w: 100, h: 900 }, view, 10)], [{ x: 0, y: 110 }, { x: 110, y: 0 }]);
});

test('flows to play: which steps and which flows came, went or differ, before and after the pictures are there', () => {
  const v = (...flows) => ({ manifest: { ...manifest, flows } }), f = (id, ...steps) => ({ id, title: id.toUpperCase(), steps }), a = { title: 'A' }, b = { title: 'B', say: 'x' };
  const was = v(f('f', a, b), f('old', a), f('calm', a)), now = v(f('calm', a), f('f', a, { title: 'N' }, { title: 'B', say: 'y' }), f('fresh', a));
  const rows = (told) => flowRows('f', was, now, told).map((r) => [r.title, r.is, r.before?.n ?? null, r.after?.n ?? null]);
  assert.deepEqual(rows(), [['A', 'same', 1, 1], ['N', 'new', null, 2], ['B', 'changed', 2, 3]]);
  assert.deepEqual(rows([{ before: 1, after: 1, is: 'changed' }, { before: 2, after: 3, is: 'same' }]).map((r) => r[1]), ['changed', 'new', 'same']);
  const list = (all) => flowsIn(was, now, all).map((x) => [x.id, x.is]);
  assert.deepEqual(list(), [['calm', 'same'], ['f', 'changed'], ['fresh', 'new'], ['old', 'gone']]);
  assert.equal(list(new Map([['calm', { is: 'changed' }], ['f', { is: 'later' }]]))[0][1], 'changed');
  assert.deepEqual([flowRows('fresh', was, now).map((r) => r.is), flowRows('old', null, now), flowsIn(null, now).every((x) => x.is === 'new')], [['new'], [], true]);
});
