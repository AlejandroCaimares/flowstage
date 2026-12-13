import assert from 'node:assert/strict';
import test from 'node:test';
import { resizeAnnotation } from '../host/annotation-core.js';
import { boardHistory, checkBoard, serializeBoard, updateBoardItems } from '../host/board-core.js';
import { hotspotHref, hotspotRect, validHotspots } from '../host/hotspot-core.js';

const spot = { id: 'details', label: 'View details', x: 0.25, y: 0.25, w: 0.5, h: 0.25, target: { type: 'screen', id: 'menu' } };
const item = { id: 'picture', type: 'image', x: 20, y: 20, w: 200, h: 100, src: 'flowstage-assets/0123456789abcdef.png', alt: 'Sketch' };
const board = { version: 1, pages: [{ id: 'main', name: 'Board', items: [item] }] };

test('creating, resizing and removing a hotspot preserves coordinates and supports undo', () => {
  const rect = hotspotRect({ x: 150, y: 100 }, { x: 50, y: 50 }, { left: 0, top: 0, width: 200, height: 200 });
  assert.deepEqual(rect, { x: spot.x, y: spot.y, w: spot.w, h: spot.h });
  const linked = { ...item, hotspots: [spot] };
  const sized = { ...linked, ...resizeAnnotation(linked, 'se', 200, 100) };
  const next = updateBoardItems(board, [sized]);
  assert.equal(sized.w, 400);
  assert.deepEqual(checkBoard(next, ['menu']).errs, []);
  assert.deepEqual(JSON.parse(serializeBoard(next)).pages[0].items[0].hotspots, [spot]);
  const history = boardHistory();
  history.record(next);
  const removed = updateBoardItems(next, [{ ...sized, hotspots: [] }]);
  assert.deepEqual(history.undo(removed), next);
});

test('hotspots validate targets and bounds, and URLs only use HTTP(S)', () => {
  assert.equal(hotspotHref(spot.target), '#/prototype?screen=menu&solo=auto');
  assert.equal(hotspotHref({ type: 'page', id: 'a page', item: 'image' }), '#/canvas?page=a+page&item=image');
  assert.equal(hotspotHref({ type: 'url', url: 'javascript:alert(1)' }), null);
  assert.equal(validHotspots([spot, spot]), false);
  assert.equal(validHotspots([{ ...spot, x: 0.75 }]), false);
  assert.equal(validHotspots([{ ...spot, target: { type: 'url', url: 'https://example.com' } }]), true);
  assert.equal(validHotspots([{ ...spot, target: { type: 'url', url: 'https://user:pass@example.com' } }]), false);
});
