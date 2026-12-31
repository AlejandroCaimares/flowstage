import { deviceTable, frameSize } from '../host/devices.js';
import { checkManifest as checkClip } from '../bin/manifest.mjs';
import { GLASS_DEFAULT, glassCss, parseGlass } from '../host/glass-core.js';
import { effectKind, tokenSection } from '../host/tokens-core.js';
import { addProjectGlass, referenceProject } from '../host/figma-project.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { packSheet, thumbScale, SHEET } from '../host/capture-sheet-core.js';
import { needsFull } from '../host/canvas-pictures.js';
import { followsScreen } from '../host/live-frames-core.js';
import { editableLayers, editableTokens } from '../host/figma-editable.js';
import { galleryStories, checkComponentsConfig } from '../host/components-core.js';

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('a sheet places screens in order, inside its edges and never on top of each other', () => {
  const sizes = Array.from({ length: 60 }, (_, i) => ({ w: 60 + (i * 37) % 300, h: 40 + (i * 53) % 260 }));
  const placed = packSheet(sizes).map((at, i) => at && { ...at, ...sizes[i] });
  assert.ok(placed[0], 'the first screen always gets a place');
  const on = placed.filter(Boolean);
  assert.ok(on.length > 10);
  for (const b of on) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SHEET && b.y + b.h <= SHEET);
  for (const [i, a] of on.entries()) for (const b of on.slice(i + 1)) assert.equal(overlap(a, b), false);
});

test('a sheet stops at its count and at its painted area, but always takes one screen', () => {
  const sizes = Array.from({ length: 5 }, () => ({ w: 10, h: 10, area: 100 }));
  assert.equal(packSheet(sizes, { limit: 3 }).filter(Boolean).length, 3);
  assert.equal(packSheet(sizes, { budget: 250 }).filter(Boolean).length, 2);
  assert.equal(packSheet(sizes, { budget: 50 }).filter(Boolean).length, 1);
});

test('every size of screen has a thumbnail that fits on a sheet', () => {
  for (const [w, h] of [[16, 16], [402, 874], [1920, 1080], [9000, 60], [40, 20000]]) {
    const scale = thumbScale(w, h);
    assert.ok(scale > 0 && scale <= 2);
    assert.ok(packSheet([{ w: Math.ceil(w * scale / 2), h: Math.ceil(h * scale / 2) }])[0], `${w} x ${h}`);
  }
  assert.equal(thumbScale(48, 48), 2, 'icons keep every pixel');
});

test('the full picture is only for cards drawn larger than their thumbnail', () => {
  assert.equal(needsFull(100, 2, 271), false);
  assert.equal(needsFull(135, 2, 271), false);
  assert.equal(needsFull(200, 2, 271), true);
});

test('one device follows the screen when every screen has its own size, not when apps share devices', () => {
  const screens = (n, device) => Array.from({ length: n }, (_, i) => ({ id: 's' + i, device: device(i) }));
  assert.equal(followsScreen({ screens: screens(772, (i) => 'device-' + i) }), true);
  assert.equal(followsScreen({ screens: screens(3, (i) => 'device-' + i) }), false);
  assert.equal(followsScreen({ screens: screens(40, (i) => 'device-' + (i % 3)) }), false);
  assert.equal(followsScreen({ prototype: { surfaces: [{ id: 'web' }] }, screens: screens(20, (i) => 'device-' + i) }), false);
});

test('gallery components without a set keep the group they came from', () => {
  const config = { gallery: '#/c?name={name}', names: ['Logo', 'Tag'], groups: { Logo: 'Brand' } };
  assert.deepEqual(galleryStories(config).map((s) => s.group), ['Brand', 'Gallery']);
  assert.deepEqual(checkComponentsConfig(config), []);
  assert.match(checkComponentsConfig({ ...config, groups: { Logo: 3 } }).join(), /groups/);
});

test('glass and background blur are separate, and only numbers reach the page', () => {
  const layer = (glass) => editableLayers({ layers: [{ id: '1', type: 'RECTANGLE', bounds: { x: 0, y: 0, w: 100, h: 40 }, radius: 20, backdrop: 12, glass }] }, editableTokens([])).variables;
  assert.deepEqual(layer({ refraction: 60, depth: 30, frost: 12, dispersion: '9);color:red' }),
    { '--glass': 'glass(light 0deg 0%, refraction 60, depth 30, dispersion 9, frost 12, splay 0)' });
  assert.deepEqual(layer(undefined), { '--fs-blur': '6px' });
});

test('a glass value reads the same as text and as an object, and stays in range', () => {
  const g = parseGlass('glass(light -45deg 67%, refraction 80, depth 400, frost 20)');
  assert.deepEqual(g, { angle: 315, light: 67, refraction: 80, depth: 100, dispersion: 0, frost: 20, splay: 0 });
  assert.deepEqual(parseGlass(glassCss(g)), g);
  for (const v of ['blur(4px)', 'none', '', null, [], { blur: 2 }]) assert.equal(parseGlass(v), null);
});

test('glass is an effect of its own on the Tokens page', () => {
  const t = { path: 'card.panel', type: 'glass', value: glassCss(GLASS_DEFAULT) };
  assert.equal(tokenSection(t), 'effect');
  assert.equal(effectKind(t), 'glass');
  assert.equal(effectKind({ path: 'glass.blur', type: 'dimension', value: '12px' }), 'background-blur');
});

test('only a project with glass gets the glass script', async () => {
  const make = (json) => new Map([['app/index.html', '<main></main>'], ['app/screens/a.json', json]]);
  const plain = make('{"--fs-blur":"4px"}'), glass = make('{"--glass":"glass(frost 4)"}');
  for (const files of [plain, glass]) await addProjectGlass(files, async () => 'script');
  assert.equal(plain.size, 2);
  assert.equal(glass.get('app/flowstage-glass.js'), 'script');
  assert.match(glass.get('app/index.html'), /src=".\/flowstage-glass.js"/);
});

test('a screen that does not clip gets a larger window, and its frame keeps its size', () => {
  const m = { devices: { a: { w: 402, h: 874, bleed: [24, 23, 24, 23] } }, screens: [{ id: 's', device: 'a', clip: false }] };
  const shown = deviceTable(m).a;
  assert.deepEqual([shown.w, shown.h], [450, 920]);
  assert.deepEqual(frameSize(shown), { w: 402, h: 874 });
  assert.equal(m.devices.a.w, 402); // The manifest itself is untouched.
  delete m.screens[0].clip;
  assert.deepEqual([deviceTable(m).a.w, deviceTable(m).a.over], [402, undefined]);
});

test('an imported frame follows the clip setting it has in Figma', () => {
  const frame = (clips, x) => ({ id: '1:1', name: 'Phone', page: 'P', x: 0, y: 0, w: 100, h: 200, layers: [
    { id: '1:1', type: 'FRAME', bounds: { x: 0, y: 0, w: 100, h: 200 }, clips },
    { id: '1:2', parent: '1:1', type: 'RECTANGLE', bounds: { x, y: 0, w: 100, h: 200 }, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] }] });
  const read = (...args) => { const m = JSON.parse(referenceProject('T', [frame(...args)], [], true).get('flowstage.json')); return [m.devices['device-screen-1'].bleed, m.screens[0].clip]; };
  assert.deepEqual(read(false, -20), [[20, 0, 0, 0], false]);
  assert.deepEqual(read(true, -20), [[20, 0, 0, 0], undefined]); // Clipped, and can be opened.
  assert.deepEqual(read(false, 0), [undefined, undefined]);
});

test('bleed and clip are checked', () => {
  const errs = checkClip({ name: 'T', app: { serve: 'app' }, devices: { a: { w: 1, h: 1, bleed: [1, -2, 3] } }, screens: [{ id: 's', path: '#/', clip: 'no' }] }).errs.join(' ');
  assert.match(errs, /bleed/);
  assert.match(errs, /clip must be/);
});
