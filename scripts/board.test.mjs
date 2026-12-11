import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BOARD_FILE, adoptLayout, boardHistory, checkBoard, moveItems, pruneBoard, removeItems, serializeBoard, unplacedScreens } from '../host/board-core.js';
import { readBoard, saveBoard } from '../bin/board.mjs';

const file = (items = []) => ({ version: 1, pages: [{ id: 'main', name: 'Board', items }] });
const screen = (id, fields = {}) => ({ id: 's-' + id, type: 'screen', screen: id, x: 40, y: -20, ...fields });
const section = { id: 'sec-1', type: 'section', x: -30, y: -40, w: 400, h: 310, title: 'Order' };

test('board validator distinguishes stale screen warnings from structural errors', () => {
  const { errs, warns } = checkBoard(file([section, screen('cart', { parent: 'sec-1' }), screen('old')]), ['cart']);
  assert.deepEqual(errs, []);
  assert.match(warns[0], /s-old.*missing screen "old"/);
  const invalid = file([section, screen('cart', { parent: 's-old', x: Infinity, y: 1.5, z: NaN, w: 12 }), { id: 's-old', type: 'bad' }]);
  invalid.version = 2;
  invalid.pages.push({ id: 'main', name: 'Other', items: [section] });
  const issues = checkBoard(invalid, ['cart']).errs.join('\n');
  for (const expected of [/version.*expected 1/, /x:.*finite integer/, /y:.*finite integer/, /z:.*finite/, /parent:.*section/, /screen sizes/, /unknown item type/, /duplicate id "main"/, /duplicate id "sec-1"/]) assert.match(issues, expected);
  assert.match(checkBoard(null, []).errs[0], /expected an object/);
  assert.match(checkBoard({ version: 1, pages: [] }, []).errs[0], /at least one page/);
});

test('adoption rounds the measured layout and materializes section membership including Other', () => {
  const board = adoptLayout([
    { section: { ...section, title: 'Drinks', note: 'Customer' }, cards: [{ screen: 'Menu', x: 40.1, y: 100.6 }] },
    { section: { ...section, title: 'Other', y: 480 }, cards: [{ screen: 'Menu', x: 40, y: 500 }, { screen: 'cart', x: 550, y: 500 }] },
  ]);
  const items = board.pages[0].items;
  assert.deepEqual(items.map(({ id, parent }) => [id, parent]), [
    ['sec-1', undefined], ['s-menu', 'sec-1'], ['sec-2', undefined], ['s-menu-2', 'sec-2'], ['s-cart', 'sec-2'],
  ]);
  assert.deepEqual([items[1].x, items[1].y], [40, 101]);
  assert.equal(items[2].title, 'Other');
  assert.equal(items[0].note, 'Customer');
  assert.equal(adoptLayout([{ section: null, cards: [{ screen: 'cart', x: 0, y: 0 }] }]).pages[0].items.length, 1);
});

test('unplaced screens sit beyond everything and only a moved screen is appended', () => {
  const board = file([section, screen('cart', { x: 340 })]);
  const sizes = new Map([['cart', 390], ['new', 350], ['more', 720]]);
  const extra = unplacedScreens(board, sizes);
  assert.deepEqual(extra.map(({ screen, x, y }) => [screen, x, y]), [['new', 850, -40], ['more', 1320, -40]]);
  const moved = moveItems(board, [extra[1]], 7, -4);
  assert.deepEqual(moved.pages[0].items, [...board.pages[0].items, screen('more', { x: 1327, y: -44 })]);
  assert.equal(unplacedScreens(moved, sizes).length, 1);
  assert.equal(moveItems(moved, [extra[0]], 0, 0), moved);
});

test('serialization is stable and changes one line per moved item', () => {
  const board = file([section, screen('cart', { parent: 'sec-1', locked: false, extra: { a: 1 } })]);
  const first = serializeBoard(board);
  const lines = first.split('\n');
  const second = serializeBoard(moveItems(board, [board.pages[0].items[1]], 5, 0));
  assert.deepEqual(second.split('\n').filter((line, i) => line !== lines[i]), [
    '        {"id":"s-cart","type":"screen","x":45,"y":-20,"screen":"cart","parent":"sec-1","locked":false,"extra":{"a":1}}',
  ]);
  assert.deepEqual(JSON.parse(first), board);
  assert.equal(serializeBoard(JSON.parse(first)), first);
});

test('deleting a section clears membership and preserves screens and locked items', () => {
  const cart = screen('cart', { parent: section.id });
  const sticky = { id: 'st-1', type: 'sticky', parent: section.id, x: 0, y: 0, w: 240, h: 240, locked: true };
  const board = file([section, cart, sticky]);
  const changed = removeItems(board, new Set([section.id, cart.id, sticky.id]));
  assert.equal(changed.pages[0].items.length, 2);
  assert.ok(changed.pages[0].items.every((item) => !('parent' in item)));
  assert.deepEqual(changed.pages[0].items.map((item) => [item.x, item.y]), [[40, -20], [0, 0]]);
  assert.deepEqual(pruneBoard(changed, []).pages[0].items.map((item) => item.id), ['st-1']);
  assert.equal(moveItems(board, [sticky], 1, 1), board);
});

test('history reverses and reapplies twenty gestures then clears redo on edit', () => {
  const history = boardHistory();
  let current = 0;
  for (let i = 0; i < 20; i++) { history.record(current); current++; }
  for (let i = 19; i >= 0; i--) { current = history.undo(current); assert.equal(current, i); }
  for (let i = 1; i <= 20; i++) { current = history.redo(current); assert.equal(current, i); }
  current = history.undo(current);
  history.record(current);
  assert.equal(history.redo(100), 100);
});

test('history holds the most recent 100 edits', () => {
  const history = boardHistory();
  for (let i = 0; i < 120; i++) history.record(i);
  let current = 120;
  for (let i = 0; i < 110; i++) current = history.undo(current);
  assert.equal(current, 20);
  history.clear();
  assert.equal(history.redo(current), current);
});

test('save uses the disk hash, prunes missing screens, and rejects stale writers', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'flowstage-board-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dest = path.join(dir, BOARD_FILE);
  assert.equal(readBoard(dir, []).base, null);
  const initial = file([screen('cart'), screen('missing')]);
  const first = saveBoard(dir, ['cart'], initial, null);
  assert.equal(first.status, 200);
  assert.deepEqual(readBoard(dir, ['cart']).board, file([screen('cart')]));
  const edited = serializeBoard(file([screen('cart', { x: -33 })]));
  writeFileSync(dest, edited);
  const stale = saveBoard(dir, ['cart'], initial, first.base);
  assert.equal(stale.status, 409);
  assert.notEqual(stale.base, first.base);
  assert.equal(readFileSync(dest, 'utf8'), edited);
  assert.equal(saveBoard(dir, ['cart'], { version: 5 }, stale.base).status, 400);
  writeFileSync(dest, '{');
  assert.match(readBoard(dir, []).errs[0], /flowstage\.board\.json/);
});
