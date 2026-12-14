// C6: Figma variables → DTCG, drift, Code Connect and the two task texts. Recorded fixtures only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  attachFigma, checkFigmaConfig, codeConnectGlob, codeConnectLinks, decorateStories, figmaColor, figmaDrift,
  figmaFileKey, figmaModel, figmaNodeId, figmaPath, figmaSyncTaskText, figmaToDTCG, figmaUrl, figmaValueEqual,
  figmaVariablesFiles, figmaDriftTaskText, parseCodeConnect, readFigmaConfig, storyFigmaReference,
} from '../host/figma-core.js';
import { buildModel, modeFilesFromDTCG, readTokenFile } from '../host/tokens-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (...p) => path.join(here, 'fixtures', 'figma', ...p);
const vars = JSON.parse(fs.readFileSync(fixture('variables.json'), 'utf8'));
const code = JSON.parse(fs.readFileSync(fixture('code.tokens.json'), 'utf8'));
/** The code side as projectTokens reads it: one file, plus the modes in $extensions. */
const codeModel = () => buildModel([
  { name: 'code.tokens.json', json: code },
  ...modeFilesFromDTCG(code).map((x) => ({ name: 'code.tokens.json', json: x.json, mode: x.mode })),
]);
const cc = (name) => fs.readFileSync(fixture('code-connect', name), 'utf8');
const config = readFigmaConfig(JSON.parse(cc('figma.config.json')));
const OPTS = { modes: { Light: 'light', Dark: 'dark' }, file: 'tokens/figma.export.json' };

test('Figma paths, file keys and node ids', () => {
  assert.equal(figmaPath('color/base/brown'), 'color.base.brown');
  assert.equal(figmaPath('/space/ md /'), 'space.md');
  assert.equal(figmaFileKey('https://www.figma.com/design/AbC123fileKey/Brew?node-id=12-34'), 'AbC123fileKey');
  assert.equal(figmaFileKey('AbC123fileKey'), 'AbC123fileKey');
  assert.equal(figmaFileKey('https://example.com/design/x'), null);
  assert.equal(figmaNodeId('12-34'), '12:34');
  assert.equal(figmaNodeId('https://www.figma.com/design/k/N?node-id=56%3A78'), '56:78');
  assert.equal(figmaNodeId('not a node'), null);
  const url = figmaUrl('12-34', { file: 'AbC123fileKey' });
  assert.match(url, /^https:\/\/www\.figma\.com\/design\/AbC123fileKey\//);
  assert.match(url, /node-id=12%3A34/);
  assert.equal(figmaUrl('12-34', { file: null }), null);
});

test('RGBA floats become hex, and alpha stays alpha', () => {
  assert.equal(figmaColor({ r: 0.4196, g: 0.2471, b: 0.1137, a: 1 }), '#6b3f1d');
  assert.equal(figmaColor({ r: 1, g: 0, b: 0, a: 0.5 }), 'rgba(255, 0, 0, 0.5)');
  assert.equal(figmaColor({ r: 0, g: 0, b: 0 }), '#000000');
});

test('variables become per-collection, per-mode token files', () => {
  const { files, problems } = figmaVariablesFiles(vars, OPTS);
  assert.deepEqual(problems, []);
  assert.equal(files.length, 3); // Primitives (Value), Semantic (Light), Semantic (Dark)
  const prim = files.find((f) => f.collection === 'Primitives');
  assert.equal(prim.mode, undefined);
  assert.equal(prim.leaves.find((l) => l.path === 'color.base.brown').value, '#6b3f1d');
  assert.equal(prim.leaves.find((l) => l.path === 'space.4').value, '16px');
  const light = files.find((f) => f.collection === 'Semantic' && f.mode === 'light');
  assert.equal(light.leaves.find((l) => l.path === 'color.bg').value, '#fbf8f4');
  assert.equal(light.leaves.find((l) => l.path === 'color.brand').value, '{color.base.brown}');
  assert.equal(light.leaves.find((l) => l.path === 'space.md').value, '{space.4}');
  assert.equal(light.leaves.find((l) => l.path === 'radius.md').value, '12px');
  assert.equal(light.leaves.find((l) => l.path === 'opacity.disabled').value, 0.4);
  assert.equal(light.leaves.find((l) => l.path === 'font.family.base').type, 'fontFamily');
  assert.equal(light.leaves.find((l) => l.path === 'font.weight.medium').type, 'fontWeight');
  assert.equal(light.leaves.find((l) => l.path === 'line-height.body').type, 'number');
  const dark = files.find((f) => f.collection === 'Semantic' && f.mode === 'dark');
  assert.equal(dark.leaves.find((l) => l.path === 'color.bg').value, '#14100d');
  assert.equal(dark.leaves.find((l) => l.path === 'color.text').value, '{color.base.cream}');
});

test('the model has aliases, modes and Figma sources', () => {
  const model = figmaModel(vars, OPTS);
  assert.equal(model.source, 'figma');
  assert.deepEqual(model.modes, ['light', 'dark']);
  const brand = model.tokens.get('color.brand');
  assert.equal(brand.value, '#6b3f1d');
  assert.equal(brand.aliasOf[0], 'color.base.brown');
  assert.equal(brand.modes.dark, '#6b3f1d');
  assert.ok(brand.source.every((s) => s.kind === 'figma'));
  const text = model.tokens.get('color.text');
  assert.equal(text.modes.light, '#6b3f1d');
  assert.equal(text.modes.dark, '#fbf8f4');
  const bg = model.tokens.get('color.bg');
  assert.equal(bg.value, '#fbf8f4');
  assert.equal(bg.modes.dark, '#14100d');
  assert.equal(model.tokens.get('radius.md').type, 'dimension');
  assert.equal(model.tokens.get('opacity.disabled').type, 'number');
});

test('a collection subset resolves aliases that point outside it', () => {
  const { files, problems } = figmaVariablesFiles(vars, { ...OPTS, collections: ['Semantic'] });
  assert.deepEqual(problems, []);
  const light = files.find((f) => f.mode === 'light');
  assert.equal(light.leaves.find((l) => l.path === 'color.brand').value, '#6b3f1d');
  assert.equal(light.leaves.find((l) => l.path === 'space.md').value, '16px');
});

test('variables become one DTCG tree with modes in $extensions', () => {
  const tree = figmaToDTCG(vars, OPTS);
  assert.equal(tree.color.bg.$value, '#fbf8f4');
  assert.equal(tree.color.bg.$type, 'color');
  assert.equal(tree.color.bg.$extensions['dev.flowstage.modes'].dark, '#14100d');
  assert.equal(tree.color.brand.$value, '{color.base.brown}');
  assert.equal(tree.color.text.$extensions['dev.flowstage.modes'].dark, '{color.base.cream}');
  assert.equal(tree.space.md.$value, '{space.4}');
  assert.equal(tree.space.md.$type, 'dimension');
  assert.equal(tree.radius.md.$value, '12px');
  assert.equal(tree.opacity.disabled.$value, 0.4);
  assert.equal(tree.opacity.disabled.$type, 'number');
  // The tree reads back as a token file, so it can be the exported file route.
  const read = readTokenFile(tree, 'auto', 'figma.tokens.json');
  assert.equal(read.format, 'dtcg');
  const model = buildModel([{ name: 'figma.tokens.json', json: tree }]);
  assert.equal(model.tokens.get('color.bg').value, '#fbf8f4');
  assert.equal(model.tokens.get('color.base.brown').value, '#6b3f1d');
});

test('drift compares per mode with C3 tolerance and px/rem equivalence', () => {
  const fig = figmaModel(vars, OPTS);
  const files = codeModel();
  const drift = figmaDrift(files, fig);
  const rows = (path) => drift.filter((d) => d.path === path);
  assert.deepEqual(rows('color.bg').map((d) => [d.mode, d.status, d.code, d.figma]), [['light', 'differs', '#f0e8dc', '#fbf8f4']]);
  assert.deepEqual(rows('radius.md').map((d) => [d.mode, d.status]), [['light', 'differs'], ['dark', 'differs']]);
  assert.deepEqual(rows('color.legacy'), [{ path: 'color.legacy', mode: null, status: 'code-only', code: '#123456', figma: null, type: 'color' }]);
  assert.deepEqual(rows('space.1'), [{ path: 'space.1', mode: null, status: 'figma-only', code: null, figma: '4px', type: 'dimension' }]);
  assert.deepEqual(rows('color.accent').map((d) => [d.mode, d.figma]), [['light', '#d97833'], ['dark', '#f29e4f']]);
  // Equal: alias vs literal, 1rem vs 16px, numbers and font stacks.
  for (const path of ['color.brand', 'color.text', 'space.md', 'opacity.disabled', 'font.family.base', 'font.weight.medium', 'line-height.body']) {
    assert.equal(rows(path).length, 0, path + ' should not drift');
  }
  assert.equal(new Set(drift.map((d) => d.path)).size, 6);
  assert.ok(drift.every((d) => d.path !== 'color.base.brown'));
  // Tolerance: two channels off is near, three is not; alpha stays strict.
  assert.equal(figmaValueEqual('#6b3f1d', '#6c401d'), true);
  assert.equal(figmaValueEqual('#6b3f1d', '#6e421f'), false);
  assert.equal(figmaValueEqual('1rem', '16px'), true);
  assert.equal(figmaValueEqual(16, '16px'), true);
  assert.equal(figmaValueEqual('#6b3f1d', '#6b3f1d', 0), true);
});

test('attachFigma marks Figma sources and adds Figma-only tokens', () => {
  const fig = figmaModel(vars, OPTS);
  const model = codeModel();
  const payload = {
    files: ['code.tokens.json'], modes: model.modes, tokens: [...model.tokens.values()], problems: [],
    brands: [], collections: model.collections, collectionsOn: model.collectionsOn,
  };
  attachFigma(payload, fig, { file: 'tokens/figma.export.json', source: 'file', lastModified: 'Mon, 01 Dec 2025 10:00:00 GMT' });
  assert.equal(payload.figma.source, 'file');
  assert.equal(payload.figma.lastModified, 'Mon, 01 Dec 2025 10:00:00 GMT');
  assert.equal(payload.figma.counts.differences, 8);
  assert.equal(payload.figma.counts.paths, 6);
  const bg = payload.tokens.find((t) => t.path === 'color.bg');
  assert.ok(bg.source.some((s) => s.kind === 'figma' && s.file === 'tokens/figma.export.json'));
  assert.equal(bg.figmaModes.dark, '#14100d');
  const accent = payload.tokens.find((t) => t.path === 'color.accent');
  assert.equal(accent.origin, 'figma');
  assert.equal(accent.modes.dark, '#f29e4f');
  assert.equal(payload.tokens.filter((t) => t.path === 'color.accent').length, 1);
});

test('Code Connect files and figma.config.json give component links', () => {
  const button = parseCodeConnect(cc('Button.figma.tsx'), 'src/Button.figma.tsx');
  assert.equal(button.length, 1);
  assert.equal(button[0].component, 'Button');
  assert.equal(button[0].nodeId, '12:34');
  assert.equal(button[0].figmaFile, 'AbC123fileKey');
  const status = parseCodeConnect(cc('OrderStatus.figma.tsx'), 'src/OrderStatus.figma.tsx');
  assert.equal(status.length, 1);
  assert.equal(status[0].nodeId, '56:78');
  assert.equal(config.parser, 'react');
  assert.equal(codeConnectGlob('src/**/*.figma.tsx').test('src/components/Button.figma.tsx'), true);
  assert.equal(codeConnectGlob('src/**/*.figma.tsx').test('lib/Button.figma.tsx'), false);
  const links = codeConnectLinks([
    { name: 'src/Button.figma.tsx', source: cc('Button.figma.tsx') },
    { name: 'src/OrderStatus.figma.tsx', source: cc('OrderStatus.figma.tsx') },
  ], { config, components: { Button: '99:1' }, file: 'AbC123fileKey' });
  assert.equal(links.links.filter((l) => !l.configured).length, 2);
  assert.equal(links.byComponent.get('button').nodeId, '12:34'); // Code Connect wins over figma.components
  assert.equal(decorateStories([{ id: 'storybook:button--primary', group: 'Example / Button', title: 'Primary' }], { links })[0].figmaVia, 'code-connect');
});

test('stories with parameters.design.url or a figma field get Open in Figma links', () => {
  assert.equal(storyFigmaReference({ parameters: { design: { url: 'https://www.figma.com/design/k/N?node-id=1-2' } } }), 'https://www.figma.com/design/k/N?node-id=1-2');
  assert.equal(storyFigmaReference({ figma: 'https://www.figma.com/design/k/N?node-id=3-4' }), 'https://www.figma.com/design/k/N?node-id=3-4');
  assert.equal(storyFigmaReference({ figma: { nodeId: '5:6' } }), '5:6');
  assert.equal(storyFigmaReference({}), null);
  const links = codeConnectLinks([], { components: { Button: '99:1', Card: 'https://www.figma.com/design/AbC123fileKey/N?node-id=7-8' }, file: 'AbC123fileKey' });
  const stories = decorateStories([
    { id: 'storybook:button--primary', group: 'Example/Button', title: 'Primary' },
    { id: 'storybook:card--default', group: 'Example/Card', title: 'Default', figma: 'https://www.figma.com/design/AbC123fileKey/N?node-id=3-4' },
  ], { links });
  assert.match(stories[0].figma, /node-id=99%3A1/);
  assert.equal(stories[0].figmaVia, 'config');
  assert.equal(stories[1].figmaVia, 'story');
  assert.equal(stories[1].figmaNodeId, '3:4');
});

test('sync and drift tasks name get_variable_defs, the file and DTCG', () => {
  const sync = figmaSyncTaskText({ file: 'AbC123fileKey', output: 'tokens/figma.tokens.json', collections: ['Primitives', 'Semantic'], modes: { Light: 'light', Dark: 'dark' } });
  assert.match(sync, /get_variable_defs/);
  assert.match(sync, /tokens\/figma\.tokens\.json/);
  assert.match(sync, /DTCG/);
  assert.match(sync, /Light → light/);
  const fig = figmaModel(vars, OPTS);
  const files = codeModel();
  const text = figmaDriftTaskText(figmaDrift(files, fig), { file: 'tokens/figma.export.json' });
  assert.match(text, /color\.bg \[light\]: code #f0e8dc · Figma #fbf8f4/);
  assert.match(text, /radius\.md \[dark\]/);
  assert.match(text, /color\.accent \[light\]: only in Figma/);
  assert.match(text, /color\.legacy: only in code/);
  const lines = text.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, 8);
});

test('flowstage.json figma config is checked', () => {
  assert.deepEqual(checkFigmaConfig(undefined), []);
  assert.deepEqual(checkFigmaConfig({ file: 'AbC123fileKey', tokens: { collections: ['Primitives'], modes: { Light: 'light' } } }), []);
  assert.ok(checkFigmaConfig({ file: 'https://example.com/x' }).length);
  assert.ok(checkFigmaConfig({ tokens: { file: '../outside.json' } }).length);
  assert.ok(checkFigmaConfig({ tokens: { file: 'tokens/figma.txt' } }).length);
  assert.ok(checkFigmaConfig({ tokens: { modes: { Light: 1 } } }).length);
  assert.ok(checkFigmaConfig({ components: { Button: 12 } }).length);
  assert.ok(checkFigmaConfig({ codeConnect: 12 }).length);
});
