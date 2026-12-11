// State grid (axis values, cells, check of "grids") and tweak requests (the task text, pending rows, the CLI's view).
// Run: node --test   (Node >= 22, no install)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { axisValues, gridCells, checkGrids, gridHash, MAX_CELLS, axisChoices } from '../host/grid-core.js';
import { tweakTaskText, suggestKey, pendingTweaks } from '../host/tweak-requests.js';
import { applyOps, emptyStore } from '../host/comments-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
const EXAMPLE = path.join(ROOT, 'examples', 'barista');
const barista = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'flowstage.json'), 'utf8'));

// ---------- grid ----------
test('axis values: toggle, options, range, theme, explicit values', () => {
  assert.deepEqual(axisValues(barista, 'soldOut').values.map((v) => v.value), [false, true]);
  assert.deepEqual(axisValues(barista, 'loyalty').values.map((v) => [v.value, v.label]), [['none', 'None'], ['stamps', 'Stamp card']]);
  assert.deepEqual(axisValues(barista, 'wait').values.map((v) => v.value), [2, 6, 20]); // min, default, max
  const th = axisValues(barista, 'theme');
  assert.equal(th.theme, true);
  assert.deepEqual(th.values.map((v) => v.value), ['light', 'dark']);
  // A color needs values; given as text they are read the way the tweak stores them.
  assert.match(axisValues(barista, 'brand').error, /xv=/);
  assert.deepEqual(axisValues(barista, 'brand', '#ff0000, #00ff00').values.map((v) => v.value), ['#ff0000', '#00ff00']);
  assert.deepEqual(axisValues(barista, 'wait', '3,9').values.map((v) => v.value), [3, 9]);
  assert.deepEqual(axisValues(barista, 'soldOut', 'true').values.map((v) => v.value), [true]);
  assert.match(axisValues(barista, 'theme', 'sepia').error, /no value "sepia"/);
  assert.match(axisValues(barista, 'nope').error, /unknown tweak/);
  // Buttons are not axes, and are not offered.
  const btn = barista.tweaks.find((t) => t.type === 'button');
  if (btn && btn.key) assert.match(axisValues(barista, btn.key).error, /button/);
  assert.ok(axisChoices(barista).every((c) => c.key !== undefined));
  assert.ok(axisChoices(barista).some((c) => c.key === 'theme'));
});

test('grid cells: the screen\'s own tweaks with the cell\'s values on top; theme as an axis', () => {
  const sc = barista.screens.find((s) => s.tweaks && Object.keys(s.tweaks).length) || barista.screens[0];
  const key = Object.keys(sc.tweaks || {})[0] || 'soldOut';
  const g = gridCells(barista, { screen: sc.id, x: 'soldOut', y: 'theme' });
  assert.equal(g.error, undefined);
  assert.equal(g.rows, 2); assert.equal(g.cols, 2); assert.equal(g.cells.length, 4);
  assert.deepEqual(g.cells.map((c) => [c.tweaks.soldOut, c.theme]), [[false, 'light'], [true, 'light'], [false, 'dark'], [true, 'dark']]);
  for (const c of g.cells) for (const [k, v] of Object.entries(sc.tweaks || {})) if (k !== 'soldOut') assert.equal(c.tweaks[k], v, `keeps the screen's ${key}`);
  assert.match(gridCells(barista, { screen: sc.id, x: 'soldOut', y: 'soldOut' }).error, /same/);
  assert.match(gridCells(barista, { screen: 'nope', x: 'soldOut' }).error, /unknown screen/);
  // One axis: one row.
  assert.equal(gridCells(barista, { screen: sc.id, x: 'loyalty' }).rows, 1);
});

test('grid cap: more than MAX_CELLS cells is refused with a message', () => {
  const many = Array.from({ length: MAX_CELLS + 1 }, (_, i) => String(i));
  const r = gridCells(barista, { screen: barista.screens[0].id, x: 'wait', xv: many.join(',') });
  assert.match(r.error, new RegExp(`more than ${MAX_CELLS}`));
  assert.equal(r.cells, undefined);
});

test('gridHash round-trips the route', () => {
  const hsh = gridHash({ screen: 'cart', x: 'soldOut', y: 'theme', xv: '', yv: 'dark' });
  assert.equal(hsh, '#/grid?screen=cart&x=soldOut&y=theme&yv=dark');
});

test('check validates "grids": unknown screen or tweak key is an error', () => {
  assert.deepEqual(checkGrids({ ...barista, grids: [{ screen: barista.screens[0].id, x: 'soldOut', y: 'theme' }] }), []);
  const errs = checkGrids({ ...barista, grids: [{ screen: 'ghost', x: 'soldOut' }, { screen: barista.screens[0].id, x: 'nope' }, { screen: barista.screens[0].id }, { screen: barista.screens[0].id, x: 'brand' }] });
  assert.equal(errs.length, 4, errs.join('\n'));
  assert.match(errs[0], /unknown screen "ghost"/);
  assert.match(errs[1], /unknown tweak "nope"/);
  assert.match(errs[2], /no x/);
  assert.match(errs[3], /xv=/);
  // The CLI says so too, and fails.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-grids-'));
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify({ ...barista, app: { serve: '.' }, grids: [{ screen: 'ghost', x: 'soldOut' }] }));
  const bad = spawnSync(process.execPath, [CLI, 'check', dir], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /grids\[0\]: unknown screen "ghost"/);
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify({ ...barista, app: { serve: '.' }, grids: [{ screen: barista.screens[0].id, x: 'soldOut', y: 'theme' }] }));
  assert.equal(spawnSync(process.execPath, [CLI, 'check', dir], { encoding: 'utf8' }).status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- tweak requests ----------
test('suggestKey: camelCase from the request, never an existing key', () => {
  assert.equal(suggestKey('Show an empty cart'), 'emptyCart');
  assert.equal(suggestKey('the user\'s plan tier', []), 'userSPlan');
  assert.equal(suggestKey('sold out', ['soldOut']), 'soldOut2');
  assert.equal(suggestKey(''), 'newTweak');
});

test('task text is self-contained for each kind', () => {
  const keys = barista.tweaks.map((t) => t.key).filter(Boolean);
  const add = tweakTaskText({ request: 'add', ask: 'An empty cart', type: 'toggle', group: 'Menu', keys, groups: ['Menu'], place: 'Prototype · Your order', screen: 'cart', path: '#/cart' });
  for (const re of [/^Add a tweak: An empty cart/, /Type: toggle/, /Key: emptyCart/, /soldOut/, /Group: Menu/, /screen "cart"/, /flowstage\.json/, /Flowstage\.tweaks\.emptyCart/, /flowstage check/, /#\/grid\?screen=cart&x=emptyCart/, /task done/]) assert.match(add, re);
  const auto = tweakTaskText({ request: 'add', ask: 'Long names', type: 'auto', keys });
  assert.match(auto, /Type: you pick/);
  assert.match(auto, /Group: pick one/);
  const layer = tweakTaskText({ request: 'layer', prop: 'color', type: 'color', keys, layer: { tag: 'button', text: 'Place order', target: 'place', selector: '#root > button', source: { framework: 'react', components: ['Cart'], file: 'src/Cart.jsx' }, color: 'rgb(35, 47, 209)' }, screen: 'cart' });
  for (const re of [/^Make this layer a tweak: its color/, /\[data-fs="place"\]/, /Selector/, /src\/Cart\.jsx/, /rgb\(35, 47, 209\)/, /Type: color/, /&xv=<a>,<b>/]) assert.match(layer, re);
  const sug = tweakTaskText({ request: 'suggest', keys, place: 'Canvas · Menu', screen: 'menu' });
  for (const re of [/^Suggest tweaks/, /empty \/ loading \/ error/, /Skip what is already a tweak: .*soldOut/, /Do not add any yet/, /task done/]) assert.match(sug, re);
});

test('pending tweaks: until resolved, or until a tweak with the key is in the manifest', () => {
  const s = emptyStore();
  const req = (id, request, key, status = 'open') => ({ op: 'add', comment: { id, anchor: { view: 'prototype', screen: 'cart' }, text: 'x', task: { to: 'agent', status }, context: { kind: 'tweak', request, key, ask: id } } });
  applyOps(s, [req('a', 'add', 'emptyCart'), { op: 'send', id: 'a' }, req('b', 'add', 'soldOut'), req('c', 'suggest', null), req('d', 'layer', 'placeColor'), { op: 'resolve', id: 'd', resolved: true }]);
  const p = pendingTweaks(s.comments, barista);
  assert.deepEqual(p.map((x) => x.c.id), ['a', 'c']); // b's key exists already; d is resolved
  assert.equal(p[0].status, 'sent');
  assert.equal(pendingTweaks(s.comments, { ...barista, tweaks: [...barista.tweaks, { key: 'emptyCart', type: 'toggle' }] }).length, 1);
});

test('the CLI lists a tweak request as a task with its brief', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-tweakreq-'));
  fs.copyFileSync(path.join(EXAMPLE, 'flowstage.json'), path.join(dir, 'flowstage.json'));
  const text = tweakTaskText({ request: 'add', ask: 'An empty cart', type: 'toggle', keys: ['soldOut'], screen: 'cart' });
  const s = emptyStore();
  applyOps(s, [{ op: 'add', comment: { id: 't1', anchor: { view: 'prototype', screen: 'cart' }, text, author: 'Ana', created: new Date().toISOString(), task: { to: 'agent' }, context: { kind: 'tweak', request: 'add', ask: 'An empty cart', type: 'toggle', key: 'emptyCart' } } }, { op: 'send', id: 't1' }]);
  fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify(s));
  const out = spawnSync(process.execPath, [CLI, 'tasks', dir], { encoding: 'utf8' }).stdout;
  assert.match(out, /Add a tweak: An empty cart/);
  assert.match(out, /suggested key emptyCart\), type toggle/);
  assert.doesNotMatch(out, /<undefined>/);
  fs.rmSync(dir, { recursive: true, force: true });
});
