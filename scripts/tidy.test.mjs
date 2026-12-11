import assert from 'node:assert/strict';
import test from 'node:test';
import { layRows, rowsOf, tidyBoxes, tidyPage, TIDY_GAP, SECTION_GAP } from '../host/tidy-core.js';
import { SECTION_PADDING as P } from '../host/section-core.js';

const b = (id, x, y, w = 100, h = 100) => ({ id, x, y, w, h });

test('rows follow reading order: a box joins the row its centre falls in', () => {
  const rows = rowsOf([b('c', 400, 30), b('a', 0, 0), b('b', 200, 10), b('d', 0, 300)]);
  assert.deepEqual(rows.map((r) => r.map((x) => x.id)), [['a', 'b', 'c'], ['d']]);
});

test('layRows spaces items evenly and reports the size', () => {
  const { at, w, h } = layRows([[b('a', 0, 0, 100, 50), b('b', 0, 0, 200, 80)], [b('c', 0, 0, 60, 60)]], { x: 10, y: 20 });
  assert.deepEqual(at.get('a'), { x: 10, y: 20 });
  assert.deepEqual(at.get('b'), { x: 10 + 100 + TIDY_GAP, y: 20 });
  assert.deepEqual(at.get('c'), { x: 10, y: 20 + 80 + TIDY_GAP });
  assert.equal(w, 100 + TIDY_GAP + 200);
  assert.equal(h, 80 + TIDY_GAP + 60);
});

test('tidyBoxes keeps the top-left corner and needs two items', () => {
  assert.equal(tidyBoxes([b('a', 5, 5)]).size, 0);
  const at = tidyBoxes([b('a', 50, 40), b('b', 700, 60), b('c', 300, 45)]);
  assert.deepEqual([...at.entries()], [['a', { x: 50, y: 40 }], ['c', { x: 230, y: 40 }], ['b', { x: 410, y: 40 }]]);
});

test('tidyPage stacks sections, fits them to members and puts loose items below', () => {
  const items = [
    { id: 's2', type: 'section', x: 900, y: 900, w: 50, h: 50 },
    { id: 's1', type: 'section', x: 0, y: 0, w: 2000, h: 1500 },
    { id: 'm1', type: 'sticky', parent: 's1', x: 600, y: 100, w: 100, h: 100 },
    { id: 'm2', type: 'sticky', parent: 's1', x: 100, y: 100, w: 100, h: 200 },
    { id: 'm3', type: 'sticky', parent: 's2', x: 910, y: 910, w: 30, h: 30 },
    { id: 'lone', type: 'sticky', x: 5000, y: 5000, w: 100, h: 100 },
    { id: 'pin', type: 'sticky', x: -500, y: -500, w: 10, h: 10, locked: true },
  ];
  const out = new Map(tidyPage(items, (i) => i).map((i) => [i.id, i]));
  assert.equal(out.has('pin'), false, 'locked items stay put');
  assert.deepEqual(['x', 'y', 'w', 'h'].map((k) => out.get('s1')[k]), [0, 0, 100 + TIDY_GAP + 100 + P * 2, 200 + P * 2]);
  assert.deepEqual([out.get('m2').x, out.get('m2').y], [P, P]);
  assert.deepEqual([out.get('m1').x, out.get('m1').y], [P + 100 + TIDY_GAP, P]);
  const s2y = 200 + P * 2 + SECTION_GAP;
  assert.deepEqual(['x', 'y', 'w', 'h'].map((k) => out.get('s2')[k]), [0, s2y, 30 + P * 2, 30 + P * 2]);
  assert.deepEqual([out.get('m3').x, out.get('m3').y], [P, s2y + P]);
  assert.deepEqual([out.get('lone').x, out.get('lone').y], [0, s2y + 30 + P * 2 + SECTION_GAP]);
});

test('tidyPage on an already tidy page changes nothing', () => {
  const items = [{ id: 's', type: 'section', x: 0, y: 0, w: 100 + P * 2, h: 100 + P * 2 }, { id: 'a', type: 'sticky', parent: 's', x: P, y: P, w: 100, h: 100 }];
  assert.deepEqual(tidyPage(items, (i) => i), []);
});


test('fractional measured sizes still give whole-pixel positions and sizes', () => {
  const items = [{ id: 's', type: 'section', x: 0, y: 0, w: 10, h: 10 }, { id: 'a', type: 'screen', parent: 's', x: 3, y: 3 }, { id: 'b', type: 'screen', parent: 's', x: 500, y: 3 }];
  const box = (i) => i.type === 'screen' ? { x: i.x, y: i.y, w: 290.37, h: 611.6 } : i;
  for (const item of tidyPage(items, box)) for (const k of ['x', 'y', 'w', 'h']) if (k in item) assert.ok(Number.isInteger(item[k]), `${item.id}.${k} = ${item[k]}`);
});

test('one selected section is tidied in place; other sections and their members stay put', () => {
  const items = [
    { id: 's1', type: 'section', x: 300, y: 200, w: 2000, h: 1500 },
    { id: 'a', type: 'sticky', parent: 's1', x: 900, y: 400, w: 100, h: 100 },
    { id: 'b', type: 'sticky', parent: 's1', x: 400, y: 420, w: 100, h: 100 },
    { id: 's2', type: 'section', x: 0, y: 3000, w: 500, h: 500 },
    { id: 'c', type: 'sticky', parent: 's2', x: 10, y: 3010, w: 100, h: 100 },
  ];
  const out = new Map(tidyPage(items, (i) => i, { only: new Set(['s1']) }).map((i) => [i.id, i]));
  assert.deepEqual([...out.keys()].sort(), ['a', 'b', 's1']);
  assert.deepEqual(['x', 'y', 'w', 'h'].map((k) => out.get('s1')[k]), [300, 200, 100 + TIDY_GAP + 100 + P * 2, 100 + P * 2]);
  assert.deepEqual([out.get('b').x, out.get('b').y], [300 + P, 200 + P]);
});

test('two selected sections stack from the first one', () => {
  const items = [
    { id: 's1', type: 'section', x: 300, y: 200, w: 100, h: 100 },
    { id: 's2', type: 'section', x: 900, y: 50, w: 100, h: 100 },
    { id: 's3', type: 'section', x: 5000, y: 5000, w: 100, h: 100 },
  ];
  const out = new Map(tidyPage(items, (i) => i, { only: new Set(['s1', 's2']) }).map((i) => [i.id, i]));
  assert.equal(out.has('s3'), false);
  assert.deepEqual([out.get('s2').x, out.get('s2').y], [300, 50]);
  assert.deepEqual([out.get('s1').x, out.get('s1').y], [300, 50 + 100 + SECTION_GAP]);
});
