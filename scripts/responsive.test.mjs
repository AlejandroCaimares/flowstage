import assert from 'node:assert/strict';
import test from 'node:test';
import { boardHistory, checkBoard, moveSelection, removeItems, serializeBoard, updateBoardItems } from '../host/board-core.js';
import { chooseLiveFrames } from '../host/live-frames-core.js';
import { RESPONSIVE_PRESETS, responsiveDevice, responsiveDrafts } from '../host/responsive-core.js';

const before = { version: 1, pages: [{ id: 'main', name: 'Board', items: [{ id: 'original', type: 'screen', screen: 'menu', x: 0, y: 0 }] }] };

test('responsive sets place four copies of one screen with widths, persist them, and undo as one edit', () => {
  let n = 0;
  const { section, screens } = responsiveDrafts('menu', 'Menu', RESPONSIVE_PRESETS.map(([id]) => id), { x: 120, y: 40 },
    (prefix) => prefix + ++n);
  const board = updateBoardItems(before, [section, ...screens], 'main');
  assert.deepEqual(checkBoard(board, ['menu']).errs, []);
  assert.deepEqual(JSON.parse(serializeBoard(board)), board);
  assert.deepEqual(screens.map((i) => responsiveDevice(i.device).w), [393, 834, 1280, 1440]);
  assert.ok(screens.every((i) => i.parent === section.id && i.screen === 'menu'));
  const entries = board.pages[0].items.map((item) => [item, { x: item.x, y: item.y, w: item.w || 393, h: item.h || 852 }]);
  const moved = moveSelection(board, entries, new Set([section.id]), 20, 40, 'main');
  assert.equal(moved.pages[0].items.find((item) => item.id === screens[1].id).x, screens[1].x + 20);
  const history = boardHistory();
  history.record(before);
  history.record(board);
  history.record(moved);
  const deleted = removeItems(moved, new Set([section.id]), 'main');
  assert.deepEqual(deleted, before);
  assert.deepEqual(history.undo(deleted), moved);
  assert.deepEqual(history.undo(moved), board);
  assert.deepEqual(history.undo(board), before);
});

test('custom widths are validated and responsive items remain live at overview zoom', () => {
  const original = before.pages[0].items[0];
  assert.match(checkBoard(updateBoardItems(before, [{ ...original, device: { width: 5000 } }]), ['menu']).errs[0], /device/);
  assert.deepEqual(checkBoard(updateBoardItems(before, [{ ...original, device: { width: 600 } }]), ['menu']).errs, []);
  const box = { x: 10, y: 10, w: 300, h: 400 };
  assert.deepEqual([...chooseLiveFrames({ cards: [{ id: 'original', box }, { id: 'responsive', box, allowSmall: true }],
    viewport: { x: 0, y: 0, w: 1200, h: 800 }, zoom: 0.2 }).keep], ['responsive']);
});
