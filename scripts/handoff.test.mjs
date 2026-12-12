import assert from 'node:assert/strict';
import test from 'node:test';
import { cssFor, measure, measureLabel } from '../host/handoff-core.js';

const R = (x, y, w, h) => ({ x, y, w, h });

test('inside: four gaps to the parent edges, zeros left out', () => {
  const m = measure(R(16, 20, 100, 40), R(0, 0, 200, 100));
  assert.deepEqual(m.map((s) => [s.axis, s.d]), [['x', 16], ['x', 84], ['y', 20], ['y', 40]]);
  assert.equal(measure(R(0, 0, 100, 40), R(0, 0, 100, 100)).length, 1); // only the bottom gap
  // the parent selected, the child hovered: same lines
  assert.deepEqual(measure(R(0, 0, 200, 100), R(16, 20, 100, 40)).map((s) => s.d), [16, 84, 20, 40]);
});

test('apart: horizontal gap at the shared middle, vertical gap, or both for diagonals', () => {
  const side = measure(R(0, 0, 50, 50), R(66, 10, 50, 50));
  assert.deepEqual(side, [{ x1: 50, y1: 30, x2: 66, y2: 30, d: 16, axis: 'x' }]);
  const below = measure(R(0, 0, 50, 50), R(0, 58, 50, 20));
  assert.deepEqual(below.map((s) => [s.axis, s.d]), [['y', 8]]);
  const diag = measure(R(0, 0, 10, 10), R(30, 40, 10, 10));
  assert.deepEqual(diag.map((s) => [s.axis, s.d]), [['x', 20], ['y', 30]]);
});

test('overlapping: the left and top edge offsets', () => {
  assert.deepEqual(measure(R(0, 0, 50, 50), R(10, 20, 50, 50)).map((s) => [s.axis, s.d]), [['x', 10], ['y', 20]]);
  assert.deepEqual(measure(null, R(0, 0, 1, 1)), []);
});

test('labels round and name a matching spacing token', () => {
  assert.equal(measureLabel(16, 'space.md'), '16 · space.md');
  assert.equal(measureLabel(12.5), '12.5');
});

test('CSS uses var(--token) with the resolved value, drops defaults, folds padding and border', () => {
  const css = cssFor({
    target: 'order-bar', parent: { display: 'block' },
    styles: {
      display: 'flex', 'flex-direction': 'row', gap: '8px', 'align-items': 'center', 'justify-content': 'space-between',
      'padding-top': '12px', 'padding-right': '16px', 'padding-bottom': '12px', 'padding-left': '16px',
      'background-color': 'rgb(107, 63, 29)', color: 'rgb(255, 255, 255)', 'border-radius': '16px', opacity: '1',
      'border-width': '1px', 'border-style': 'solid', 'border-color': 'rgb(238, 229, 220)',
      'flex-grow': '1', width: '358px', height: '48px', 'font-size': '15px', 'letter-spacing': 'normal',
    },
    declared: { width: '100%', height: 'var(--bar-h)' },
    tokens: { 'background-color': '--accent', 'border-color': '--line', height: '--bar-h' },
  });
  assert.match(css, /^\[data-fs="order-bar"\] \{/);
  assert.match(css, /background-color: var\(--accent\) \/\* rgb\(107, 63, 29\) \*\/;/);
  assert.match(css, /padding: 12px 16px;/);
  assert.match(css, /border: 1px solid var\(--line\) \/\* rgb\(238, 229, 220\) \*\/;/);
  assert.match(css, /width: 100%;/);
  assert.match(css, /height: var\(--bar-h\);/);
  assert.doesNotMatch(css, /on this screen/);
  assert.doesNotMatch(css, /opacity|letter-spacing|flex-grow|padding-top|flex-direction/);
  assert.ok(css.indexOf('display') < css.indexOf('gap') && css.indexOf('gap') < css.indexOf('padding') && css.indexOf('padding') < css.indexOf('color:'));
});

test('flex item properties only inside a flex parent; sizes can be left out', () => {
  const snap = { name: 'Latte card', label: { tag: 'div' }, parent: { display: 'flex' }, styles: { 'flex-grow': '1', width: '100px', display: 'block' }, tokens: {} };
  const css = cssFor(snap, { sizes: 'none' });
  assert.match(css, /^\.latte-card \{\n {2}flex-grow: 1;\n\}/);
});

test('undeclared sizes become a measured comment, rounded; the selector comes from the layer name', () => {
  const css = cssFor({ name: 'Good morning, Sam', label: { tag: 'p' }, styles: { width: '257.891px', height: '19.59px', color: 'rgb(1, 2, 3)' }, tokens: {} });
  assert.match(css, /^\.good-morning-sam \{\n {2}\/\* 258 × 20 on this screen \*\/\n {2}color: rgb\(1, 2, 3\);/);
});
