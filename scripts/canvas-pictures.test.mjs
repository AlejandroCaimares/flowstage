import test from 'node:test';
import assert from 'node:assert/strict';
import { packSheet, thumbScale, SHEET } from '../host/capture-sheet-core.js';
import { needsFull } from '../host/canvas-pictures.js';

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('a sheet places screens in order, inside its edges and never on top of each other', () => {
  const sizes = Array.from({ length: 60 }, (_, i) => ({ w: 60 + (i * 37) % 300, h: 40 + (i * 53) % 260 }));
  const placed = packSheet(sizes).map((at, i) => at && { ...at, ...sizes[i] });
  assert.ok(placed[0], 'the first screen always gets a place');
  const on = placed.filter(Boolean);
  assert.ok(on.length > 10);
  for (const b of on) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SHEET && b.y + b.h <= SHEET);
  for (const [i, a] of on.entries()) for (const b of on.slice(i + 1)) assert.equal(overlap(a, b), false);
});

test('a sheet stops at its count and at its painted area, but always takes one screen', () => {
  const sizes = Array.from({ length: 5 }, () => ({ w: 10, h: 10, area: 100 }));
  assert.equal(packSheet(sizes, { limit: 3 }).filter(Boolean).length, 3);
  assert.equal(packSheet(sizes, { budget: 250 }).filter(Boolean).length, 2);
  assert.equal(packSheet(sizes, { budget: 50 }).filter(Boolean).length, 1);
});

test('every size of screen has a thumbnail that fits on a sheet', () => {
  for (const [w, h] of [[16, 16], [402, 874], [1920, 1080], [9000, 60], [40, 20000]]) {
    const scale = thumbScale(w, h);
    assert.ok(scale > 0 && scale <= 2);
    assert.ok(packSheet([{ w: Math.ceil(w * scale / 2), h: Math.ceil(h * scale / 2) }])[0], `${w} x ${h}`);
  }
  assert.equal(thumbScale(48, 48), 2, 'icons keep every pixel');
});

test('the full picture is only for cards drawn larger than their thumbnail', () => {
  assert.equal(needsFull(100, 2, 271), false);
  assert.equal(needsFull(135, 2, 271), false);
  assert.equal(needsFull(200, 2, 271), true);
});
