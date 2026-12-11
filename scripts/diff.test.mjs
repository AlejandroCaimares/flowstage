import assert from 'node:assert/strict';
import test from 'node:test';
import { diffPixels } from '../host/diff-core.js';
import { compareFamily, compareHash, compareIds, compareScreens, iterationForScreen } from '../host/compare-core.js';
import { diffOptions } from '../bin/diff.mjs';
import { decodePng, encodePng } from '../bin/png.mjs';

test('identical pixels and antialiasing shifts within the tolerance are unchanged', () => {
  const before = [100, 100, 100, 255];
  for (const after of [before, [110, 90, 110, 255], [116, 84, 116, 239]]) {
    const diff = diffPixels(before, after, 1, 1);
    assert.equal(diff.percentChanged, 0);
    assert.deepEqual(diff.boxes, []);
  }
});

test('a changed pixel is counted once even if all four channels change', () => {
  const before = new Uint8Array(16);
  const after = before.slice();
  after.set([255, 50, 100, 255], 4);
  const diff = diffPixels(before, after, 2, 2);
  assert.equal(diff.changedPixels, 1);
  assert.equal(diff.percentChanged, 25);
  assert.deepEqual(diff.boxes, [{ x: 1, y: 0, width: 1, height: 1 }]);
  assert.ok(diff.highlight[4] > diff.highlight[5]);
  assert.throws(() => diffPixels(before, after, 3, 2), /dimensions/);
});

test('touching regions merge transitively without joining pixels across a row boundary', () => {
  const before = new Uint8Array(6 * 5 * 4);
  const after = before.slice();
  for (const [x, y] of [[0, 0], [2, 0], [1, 1], [5, 2], [0, 3], [1, 4]]) {
    after[(y * 6 + x) * 4] = 17;
  }
  assert.deepEqual(diffPixels(before, after, 6, 5).boxes, [
    { x: 0, y: 0, width: 3, height: 2 },
    { x: 5, y: 2, width: 1, height: 1 },
    { x: 0, y: 3, width: 2, height: 2 },
  ]);
});

test('PNG preserves RGBA bytes and rejects a broken checksum', () => {
  const image = { width: 2, height: 2, pixels: Uint8ClampedArray.of(0, 255, 17, 48, 2, 0, 120, 127, 9, 28, 240, 255, 0, 200, 14, 1) };
  const png = encodePng(image);
  assert.deepEqual(decodePng(png), image);
  png[22] ^= 1;
  assert.throws(() => decodePng(png), /checksum/);
});

test('comparison links retain order and reject duplicate, unknown, or excess IDs', () => {
  const screens = [{ id: 'menu' }, { id: 'menu@2', variantOf: 'menu', variant: 2 }, { id: 'cart,empty' }];
  const params = new URLSearchParams(compareHash(['menu@2', 'cart,empty'], 'page 2').split('?')[1]);
  assert.equal(params.get('page'), 'page 2');
  assert.deepEqual(compareScreens(screens, compareIds(params)), [screens[1], screens[2]]);
  for (const ids of [['menu'], ['menu', 'menu'], ['menu', 'unknown'], ['a', 'b', 'c', 'd', 'e']]) {
    assert.deepEqual(compareScreens(screens, ids), []);
  }
  assert.deepEqual(compareFamily(screens, screens[1]), screens.slice(0, 2));
});

test('Pick this resolves an active iteration from the originating page or an unambiguous placement', () => {
  const screen = { id: 'menu@2', variant: 2 };
  const make = (id, extra) => ({ id, iteration: { of: 'main' }, items: [{ type: 'screen', screen: screen.id }], ...extra });
  const a = make('a'), b = make('b');
  const board = { pages: [a, b, make('archive', { archived: true })] };
  assert.equal(iterationForScreen(board, screen, 'b'), b);
  assert.equal(iterationForScreen(board, screen, null), null);
  assert.equal(iterationForScreen({ pages: [a, make('archive', { archived: true })] }, screen, 'archive'), a);
});

test('diff options default to working and refuse option-like refs on either side', () => {
  assert.equal(diffOptions(['menu', '--from', 'HEAD']).to, 'working');
  assert.equal(diffOptions(['menu', '--from=topic=one', '--to', 'HEAD']).from, 'topic=one');
  assert.throws(() => diffOptions(['menu', '--from=--upload-pack=x']), /Ref refused/);
  assert.throws(() => diffOptions(['menu', '--from', 'HEAD', '--to=--upload-pack=x']), /Ref refused/);
});
