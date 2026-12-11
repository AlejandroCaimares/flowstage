import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseLiveFrames } from '../host/live-frames-core.js';

const viewport = { x: 0, y: 0, w: 100, h: 80 };
const card = (id, x, y, w = 10, h = 10) => ({ id, box: { x, y, w, h } });
const choose = (cards, options = {}) => chooseLiveFrames({ cards, viewport, zoom: 0.35, ...options });

test('viewport uses half its width and height as margins and requires overlap', () => {
  const { keep, near, visible } = choose([
    card('visible', 90, 70), card('left', -59, 0), card('bottom', 20, 119),
    card('right', 150, 30), card('top', 20, -50), card('beyond', -61, 0),
  ]);
  assert.deepEqual([...keep], ['visible', 'bottom', 'left']);
  assert.deepEqual(near, [...keep]);
  assert.deepEqual([...visible], ['visible']);
});

test('zoom below 0.35 unmounts normal frames while leaving pictures eligible', () => {
  const cards = [card('a', 35, 35)];
  const { keep, evict, near } = choose(cards, { zoom: 0.349, live: new Map([['a', 3]]) });
  assert.deepEqual([...keep], []);
  assert.deepEqual(evict, ['a']);
  assert.deepEqual(near, ['a']);
  assert.deepEqual([...choose(cards).keep], ['a']);
});

test('caps at 12 by distance to the viewport centre, including cards not already live', () => {
  const cards = Array.from({ length: 16 }, (_, i) => card(i, 45 + i * 5, 35)).reverse();
  const live = new Map([[14, 30], [13, 10], [15, 20], [12, 30]]);
  const { keep, evict } = choose(cards, { live });
  assert.deepEqual([...keep], Array.from({ length: 12 }, (_, i) => i));
  assert.deepEqual(evict, [13, 15, 14, 12]);
});

test('ties favor a recently visible live card', () => {
  const cards = [card('left', 25, 35), card('right', 65, 35)];
  const { keep } = choose(cards, { live: new Map([['left', 1], ['right', 2]]) });
  assert.deepEqual([...keep], ['right', 'left']);
});

test('force selected or Layers cards live within the cap, even offscreen or in picture mode', () => {
  const cards = Array.from({ length: 12 }, (_, i) => card(i, 45 + i, 35));
  cards.push({ ...card('design', 300, 300), eligible: false }, { ...card('layers', 10, 20), eligible: false });
  const forced = ['design', 'layers', 'hidden'];
  const { keep } = choose(cards, { forced });
  assert.deepEqual([...keep], ['design', 'layers', ...Array.from({ length: 10 }, (_, i) => i)]);
  assert.deepEqual([...choose(cards, { zoom: 0.1, forced }).keep], ['design', 'layers']);
  assert.equal(choose(cards).keep.has('layers'), false);
});
