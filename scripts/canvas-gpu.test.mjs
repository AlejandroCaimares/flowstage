import test from 'node:test';
import assert from 'node:assert/strict';
import { createAtlas, pictureScale, storedSize, PAD, TEXTURE, MAX_TEXTURES } from '../host/canvas-gpu-core.js';

const apart = (a, b) => a.texture !== b.texture
  || a.x + a.w + PAD <= b.x || b.x + b.w + PAD <= a.x || a.y + a.h + PAD <= b.y || b.y + b.h + PAD <= a.y;

test('pictures in graphics memory keep their distance and stay inside their texture', () => {
  const atlas = createAtlas();
  const placed = Array.from({ length: 400 }, (_, i) => ({ w: 40 + (i * 37) % 420, h: 40 + (i * 61) % 560 })).map((s) => ({ ...s, ...atlas.place(s.w, s.h) }));
  for (const [i, a] of placed.entries()) {
    assert.ok(a.x >= PAD && a.y >= PAD && a.x + a.w + PAD <= TEXTURE && a.y + a.h + PAD <= TEXTURE);
    for (const b of placed.slice(i + 1)) assert.ok(apart(a, b));
  }
});

test('a full atlas says so, and has room again once cleared', () => {
  const atlas = createAtlas({ size: 128, textures: 2 });
  const all = Array.from({ length: 40 }, () => atlas.place(40, 40));
  assert.ok(all[0] && all.at(-1) === null);
  assert.ok(all.filter(Boolean).every((at) => at.texture < 2));
  atlas.clear();
  assert.ok(atlas.place(40, 40));
});

test('every picture of a very big page fits, a small page keeps its pictures whole', () => {
  assert.equal(pictureScale(Array(45).fill({ w: 270, h: 590 })), 1);
  for (const [count, size] of [[1722, { w: 96, h: 96 }], [2000, { w: 271, h: 589 }], [5000, { w: 533, h: 300 }]]) {
    const sizes = Array(count).fill(size), scale = pictureScale(sizes), atlas = createAtlas();
    for (const s of sizes) { const { w, h } = storedSize(s, scale); assert.ok(atlas.place(w, h), `${count} of ${size.w} x ${size.h}`); }
  }
  assert.ok(MAX_TEXTURES <= 16, 'WebGL 2 promises 16 textures at once');
});

test('one very long picture is shrunk to fit a texture', () => {
  const { w, h } = storedSize({ w: 2400, h: 60 }, 1);
  assert.ok(w + 2 * PAD <= TEXTURE && Math.abs(w / h - 40) < 2);
  assert.ok(createAtlas().place(w, h));
});
