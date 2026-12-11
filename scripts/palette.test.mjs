import test from 'node:test';
import assert from 'node:assert/strict';
import { fuzzyMatch, paletteResults, rememberPick } from '../host/palette-core.js';

const screen = (id, label, detail) => ({ id, label, detail, group: 'Screens' });
const action = (id, label) => ({ id, label, group: 'Actions' });

test('matches subsequences in order and returns the highlighted ranges', () => {
  assert.deepEqual(fuzzyMatch('Queue · preparing', 'qprep')?.ranges, [[0, 1], [8, 12]]);
  assert.equal(fuzzyMatch('Queue · preparing', 'pz'), null);
  assert.equal(fuzzyMatch('Queue · preparing', 'prepqueue'), null);
  assert.equal(fuzzyMatch('Queue · preparing', ''), null);
});

test('search folds case and accents and highlights complete original characters', () => {
  assert.deepEqual(fuzzyMatch('CAFE\u0301 brûlé', 'café')?.ranges, [[0, 5]]);
  assert.deepEqual(fuzzyMatch('☕ Brûlé', 'BRULE')?.ranges, [[2, 7]]);
  assert.deepEqual(fuzzyMatch('𐐀brewing', '𐐨b')?.ranges, [[0, 3]]);
});

test('word starts and consecutive letters score higher', () => {
  assert.ok(fuzzyMatch('Some Bar', 'sb').score > fuzzyMatch('Somebar', 'sb').score);
  assert.ok(fuzzyMatch('A foam', 'foa').score > fuzzyMatch('A fzzomarb', 'foa').score);
  assert.deepEqual(fuzzyMatch('Bubbles Bubble', 'bble')?.ranges, [[2, 6]]);
});

test('prefixes rank ahead of other matches, including prefixes in IDs', () => {
  const items = [screen('1', 'Go queue soon'), screen('2', 'Queue · ready'), screen('3', 'Behind the bar', 'queue-preparing')];
  const [group] = paletteResults(items, 'queue');
  assert.deepEqual(group.rows.map(({ item }) => item.id), ['2', '3', '1']);
  assert.deepEqual(group.rows[1].detailRanges, [[0, 5]]);
  assert.equal(group.rows[1].labelRanges, undefined);
});

test('groups stay together and the group with the top match comes first', () => {
  const items = [screen('1', 'Guest Fit'), action('2', 'Fit'), action('3', 'Fit selection'), screen('4', 'Wait to fit')];
  const groups = paletteResults(items, 'fit');
  assert.deepEqual(groups.map(({ label, rows }) => [label, rows.map(({ item }) => item.id)]), [
    ['Actions', ['2', '3']], ['Screens', ['1', '4']],
  ]);
  assert.deepEqual(paletteResults(items, 'nothing matches'), []);
});

test('empty search shows available recent picks followed by the remaining actions', () => {
  const items = [screen('queue', 'Queue'), screen('menu', 'Menu'), action('fit', 'Fit'), action('present', 'Present')];
  const groups = paletteResults(items, '  ', ['fit', 'missing', 'queue', 'fit']);
  assert.deepEqual(groups.map(({ label, rows }) => [label, rows.map(({ item }) => item.id)]), [
    ['Recent', ['fit', 'queue']], ['Actions', ['present']],
  ]);
});

test('recent picks move to the front, deduplicate and stay bounded', () => {
  assert.deepEqual(rememberPick(['fit', 'queue', 'notes', 'notes'], 'queue', 3), ['queue', 'fit', 'notes']);
  assert.deepEqual(rememberPick(null, 'fit'), ['fit']);
});

test('finds a fuzzy screen title among 200 items in under 50 ms', (t) => {
  const items = Array.from({ length: 200 }, (_, i) => screen('screen-' + i, 'Queue · preview #' + i, 'preview-' + i));
  items[138] = screen('screen-138', 'Queue · preparing', 'queue-preparing');
  const start = performance.now();
  const [group] = paletteResults(items, 'qprep');
  const ms = performance.now() - start;
  t.diagnostic(`200 items in ${ms.toFixed(2)} ms`);
  assert.equal(group.rows[0]?.item.id, 'screen-138');
  assert.ok(ms < 50, `expected under 50 ms, took ${ms.toFixed(2)} ms`);
});
