import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBoard, pruneBoard, serializeBoard, unplacedScreens } from '../host/board-core.js';
import { addFlows, findFlow, flowLayout, FLOW_PADDING, FLOW_STACK, FLOW_TITLE, flowsToAdd, flowSteps } from '../host/flow-board-core.js';
import { addPage } from '../host/pages-core.js';

const two = { id: 'ride', title: 'Ride', surfaces: [{ id: 'rider' }, { id: 'driver', device: 'big' }], steps: [
  { on: 'rider', title: 'Opens' },
  { on: 'rider', title: 'Asks', do: { tap: 'ask' } },
  { on: 'driver', title: 'Accepts', do: { tap: 'accept' }, say: 'One line.' },
] };
const one = { id: 'pay', steps: [{ title: 'Pays', who: 'Rider', tap: 'pay' }, { title: 'Done' }] };
const manifest = { app: { start: '#/' }, flows: [two, one] };
const size = (device) => (device === 'big' ? { w: 800, h: 1000 } : { w: 400, h: 800 });
const board = { version: 1, pages: [{ id: 'main', name: 'Board', kind: 'board', items: [] }] };

test('a step shows the device it is on; a first step that acts gets the screen it starts from', () => {
  assert.deepEqual(flowSteps(two, manifest).map((s) => [s.n, s.surface.id]), [[1, 'rider'], [2, 'rider'], [3, 'driver']]);
  const steps = flowSteps(one, manifest);
  assert.deepEqual(steps.map((s) => [s.n, s.step.title, s.surface.id]), [[0, 'Start', 'main'], [1, 'Pays', 'main'], [2, 'Done', 'main']]);
  assert.equal(steps[0].step.who, 'Rider');
});

test('steps run left to right, and a change of device is a hand-off', () => {
  const { w, h, cards } = flowLayout(two, manifest, size, 100);
  assert.deepEqual(cards.map((c) => c.x), [40, 540, 1040]);
  assert.deepEqual(cards.map((c) => c.link), [null, 'tap', 'handoff']);
  assert.ok(cards.every((c) => c.y === FLOW_PADDING + FLOW_TITLE));
  assert.equal(w, 1040 + 800 + FLOW_PADDING);
  assert.ok(h > FLOW_PADDING + FLOW_TITLE + 1000 + 40, 'leaves room for the caption under the tallest screen');
  assert.ok(flowLayout({ id: 'x', steps: [] }, manifest, size).w > 0);
});

test('a User flows page is a board page with one section per flow, stacked without overlap', () => {
  const { board: withPage, page } = addPage(board, 'flows');
  assert.deepEqual([page.name, page.kind], ['User flows', 'board']);
  const height = (flow) => flowLayout(flow, manifest, size).h;
  const { board: next, ids } = addFlows(withPage, flowsToAdd(page, manifest.flows), height, { x: 40.4, y: 40 }, page.id);
  assert.deepEqual(ids, ['flow-ride', 'flow-pay']);
  const placed = next.pages.find((p) => p.id === page.id);
  assert.deepEqual(placed.items.map((i) => [i.x, i.y]), [[40, 40], [40, 40 + height(two) + FLOW_STACK]]);
  assert.deepEqual(checkBoard(next, []).errs, []);
  assert.match(serializeBoard(next), /\{"id":"flow-ride","type":"flow","x":40,"y":40,"flow":"ride"\}/);
  assert.deepEqual(pruneBoard(next, []).pages[1].items, placed.items);
  // Only what is missing is added again.
  assert.deepEqual(flowsToAdd(placed, manifest.flows), []);
  assert.deepEqual(flowsToAdd({ items: placed.items.slice(1) }, manifest.flows).map((f) => f.id), ['ride']);
  assert.equal(addFlows(next, [], height, { x: 0, y: 0 }, page.id).board, next);
});

test('the board file keeps the flow, never its size', () => {
  const at = (item) => ({ ...board, pages: [{ ...board.pages[0], items: [{ id: 'f', type: 'flow', x: 0, y: 0, ...item }] }] });
  assert.deepEqual(checkBoard(at({ flow: 'ride' }), []).errs, []);
  assert.equal(checkBoard(at({}), []).errs.length, 1);
  assert.equal(checkBoard(at({ flow: 'ride', w: 10, h: 10 }), []).errs.length, 1);
  // Where new screens go does not depend on a size the file does not have.
  assert.ok(Number.isInteger(unplacedScreens(at({ flow: 'ride' }), new Map([['home', 400]]))[0].x));
});

test('finds the page that shows a flow: the open one first, never a hidden item, an archived page last', () => {
  const item = { id: 'f', type: 'flow', x: 0, y: 0, flow: 'ride' };
  const pages = [{ id: 'old', archived: true, items: [item] }, { id: 'a', items: [{ ...item, hidden: true }] }, { id: 'b', items: [item] }, { id: 'c', items: [item] }];
  assert.equal(findFlow({ pages }, 'ride').page.id, 'b');
  assert.equal(findFlow({ pages }, 'ride', 'c').page.id, 'c');
  assert.equal(findFlow({ pages: pages.slice(0, 2) }, 'ride').page.id, 'old');
  assert.equal(findFlow({ pages }, 'pay'), null);
  assert.equal(findFlow(null, 'ride'), null);
});
