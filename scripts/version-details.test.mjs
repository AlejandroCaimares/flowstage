// What exactly differs between two versions of a screen, in words (bin/version-details.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { lookChanges } from '../bin/version-details.mjs';
import { stepSays } from '../host/version-board-core.js';
import { actionsOf } from '../host/flow-run.js';

const el = (t, x = '', s = {}, c = [], more = {}) => ({ t, x, s, c, l: x || c.find((k) => k.l)?.l || '', r: [0, 0, 100, 20], ...more });
const body = (...c) => ({ tree: el('body', '', { bg: '#ffffff' }, c) });
const says = (a, b) => lookChanges(a, b).list.map((x) => [x.kind, x.from, x.to, x.n, x.on.join(', ')]);

test('nothing differs, or it cannot be told', () => {
  const a = body(el('p', 'Hi', { color: '#111111' }));
  assert.deepEqual(lookChanges(a, structuredClone(a)), { list: [], more: 0 });
  assert.equal(lookChanges(a, null), null); assert.equal(lookChanges({}, a), null);
});

test('one change in many places is told once, and what is inherited only where it is seen', () => {
  const list = (color, size) => body(el('div', '', { color }, ['Latte', 'Mocha', 'Tea'].map((x) => el('p', x, { color, size, leading: size }))), el('button', 'Pay', { bg: '#0000ff', radius: size }));
  assert.deepEqual(says(list('#111111', '16px'), list('#222222', '19px')), [
    ['color', '#111111', '#222222', 3, '“Latte”, “Mocha”, “Tea”'], ['radius', '16px', '19px', 1, '“Pay”'], ['size', '16px', '19px', 3, '“Latte”, “Mocha”, “Tea”']]);
});

test('words, and what came or went between others that stayed', () => {
  const rows = (...names) => body(el('ul', '', {}, names.map((x) => el('li', x))));
  assert.deepEqual(says(body(el('h1', 'Base')), body(el('h1', 'Yellow'))), [['text', 'Base', 'Yellow', 1, '“Yellow”']]);
  assert.deepEqual(says(rows('One', 'Two', 'Three'), rows('One', 'New', 'Two', 'Three')), [['new', '', '', 1, '“New”']]);
  assert.deepEqual(says(rows('One', 'Two', 'Three'), rows('One', 'Three')), [['gone', '', '', 1, '“Two”']]);
  assert.deepEqual(says(rows('One', 'Two'), rows('One', 'Two', 'Three', 'Four')), [['new', '', '', 2, '“Three”, “Four”']]);
});

test('something put around what was there is not news, and what was in it stays itself', () => {
  const p = el('p', 'Hi', { color: '#111111' }), name = el('p', 'Sam', { color: '#111111' }, [], { n: 'who' });
  assert.deepEqual(says(body(p, name), body(el('section', '', {}, [p, { ...name, s: { color: '#ff0000' } }]))), [['color', '#111111', '#ff0000', 1, '“Sam”']]);
});

test('sizes and places, only when nothing else explains them', () => {
  const at = (r, words = 'Pay', pad = '4px') => body(el('button', words, { bg: '#0000ff', pad }, [], { r }));
  assert.deepEqual(says(at([0, 0, 100, 20]), at([0, 0, 140, 20])), [['box', '100 × 20', '140 × 20', 1, '“Pay”']]);
  assert.deepEqual(says(at([0, 0, 100, 20]), at([0, 0, 110, 30], 'Pay', '9px')), [['pad', '4px', '9px', 1, '“Pay”']]);
  assert.deepEqual(says(at([0, 0, 100, 20]), at([8, -3, 100, 20])), [['moved', '', '8px right, 3px up', 1, '“Pay”']]);
  assert.deepEqual(says(at([0, 0, 100, 20]), at([0, 0, 130, 20], 'Pay now')).map((x) => x[0]), ['text']);
});

test('what cannot be seen is left out, and a long list ends', () => {
  const out = (color) => body(el('p', 'Far down', { color }, [], { o: 1 }));
  assert.deepEqual(says(out('#111111'), out('#222222')), []);
  const many = (n) => body(...Array.from({ length: 40 }, (_, i) => el('p', `Row ${i}`, { size: `${i + n}px` }, [], { n: `row-${i}` })));
  const { list, more } = lookChanges(many(10), many(60));
  assert.deepEqual([list.length, more], [24, 16]);
});

test('what a step does', () => {
  const does = (step) => stepSays(actionsOf(step));
  assert.equal(does({ do: { tap: 'add' } }), 'Taps “add”');
  assert.equal(does({ do: [{ type: 'name', text: 'Sam' }, { tap: { text: 'Pay' } }] }), 'Types “Sam” in “name”, then Taps “Pay”');
  assert.equal(does({ goto: '#/cart' }), 'Goes to #/cart');
  assert.equal(does({ do: { tweak: 'milk', value: 'oat' } }), 'Sets milk to oat');
  assert.equal(does({ do: { scroll: true } }), 'Scrolls'); assert.equal(does({ title: 'Look' }), '');
});
