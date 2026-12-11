import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildModel, cssName, detectFormat, matchLive, modeFilesFromDTCG, parseColor, readTokenFile, sameValue, toCSS, toDTCG, checkTokensConfig } from '../host/tokens-core.js';
import { globRe, loadTokenFiles } from '../bin/tokens.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'tokens');
const load = (folder, cfg) => { const { files, problems } = loadTokenFiles(path.join(FIX, folder), cfg); return { model: buildModel(files.map(({ format, ...f }) => f)), problems }; };
const shape = (m) => [...m.tokens.values()].map((t) => ({ path: t.path, type: t.type, value: t.value, light: t.modes.light, dark: t.modes.dark }));

test('DTCG, Tokens Studio (multi-file, $themes) and Style Dictionary normalise to the same model', () => {
  const a = load('dtcg'), b = load('studio'), c = load('style-dictionary', { files: ['*.json'] });
  for (const x of [a, b, c]) { assert.deepEqual(x.problems, []); assert.deepEqual(x.model.problems, []); assert.deepEqual(x.model.modes.sort(), ['dark', 'light']); }
  assert.deepEqual(shape(b.model), shape(a.model));
  assert.deepEqual(shape(c.model), shape(a.model));
  const t = a.model.tokens;
  assert.equal(t.get('color.brand.primary').value, '#6b3f1d');
  assert.deepEqual(t.get('color.brand.primary').aliasOf, ['color.base.brown.700']);
  assert.equal(t.get('color.brand.primary').description, 'Buttons and links');
  assert.deepEqual([t.get('color.bg').modes.light, t.get('color.bg').modes.dark], ['#fbf8f4', '#14100d']);
  assert.equal(b.model.tokens.get('space.md').value, '16px', 'Tokens Studio math: {space.sm} * 2');
  assert.equal(t.get('font.weight.bold').value, '700');
  assert.deepEqual(t.get('shadow.card').value, { color: '#00000026', offsetX: '0px', offsetY: '2px', blur: '8px', spread: '0px' });
  assert.equal(c.model.tokens.get('color.bg').type, 'color', 'Style Dictionary types are inferred');
});

test('formats are detected from the shape of a file', () => {
  assert.equal(detectFormat({ a: { $value: 1 } }), 'dtcg');
  assert.equal(detectFormat({ a: { value: 1, type: 'spacing' } }), 'tokens-studio');
  assert.equal(detectFormat({ a: { value: 1 } }), 'style-dictionary');
  assert.equal(detectFormat({ $metadata: {}, global: {} }), 'tokens-studio');
  assert.equal(detectFormat({ a: 1 }), null);
  assert.match(readTokenFile({ a: 1 }, 'auto', 'x.json').problems[0], /not a token file/);
});

test('aliases resolve across files; cycles and unknown references are reported with their path', () => {
  const m = buildModel([
    { name: 'a.json', json: { a: { $value: '{b}', $type: 'color' }, b: { $value: '{c}' }, c: { $value: '{a}' }, d: { $value: '{nope.x}' } } },
    { name: 'b.json', json: { e: { $value: '{f.g}' } } }, { name: 'c.json', json: { f: { g: { $value: '#fff', $type: 'color' } } } },
  ]);
  assert.ok(m.problems.some((p) => /alias cycle: a → b → c → a/.test(p)), m.problems.join('\n'));
  assert.ok(m.problems.some((p) => /d: unknown reference \{nope\.x\}/.test(p)));
  assert.equal(m.tokens.get('e').value, '#fff');
  assert.equal(m.tokens.get('a').value, null);
});

test('DTCG 2025 colour and dimension objects', () => {
  const m = buildModel([{ name: 'x', json: { c: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 0.5, 0], alpha: 1 } }, h: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0], hex: '#ABCDEF' } }, d: { $type: 'dimension', $value: { value: 1.5, unit: 'rem' } } } }]);
  assert.deepEqual([m.tokens.get('c').value, m.tokens.get('h').value, m.tokens.get('d').value], ['#ff8000', '#abcdef', '1.5rem']);
});

test('export round-trips: DTCG export, read back, same model; CSS export', () => {
  const { model } = load('dtcg');
  const json = toDTCG(model);
  const back = buildModel([{ name: 'export', json }, ...modeFilesFromDTCG(json)]);
  assert.deepEqual(shape(back).map(({ light, ...x }) => x), shape(model).map(({ light, ...x }) => x));
  const css = toCSS(model);
  assert.match(css, /--color-brand-primary: #6b3f1d;/);
  assert.match(css, /\[data-fs-theme="dark"\] \{\n  --color-bg: #14100d;/);
});

test('live custom properties match tokens by name, then colours by value', () => {
  const { model } = load('dtcg');
  const live = { '--color-bg': { light: '#fbf8f4', dark: '#14100d' }, '--accent': { light: '#6B3F1D' }, '--text': { light: '#22160d', dark: '#f6eee6' }, '--radius-md': { light: '10px' }, '--weird': { light: '1px' } };
  const r = matchLive(model, live);
  const by = Object.fromEntries(r.matched.map((m) => [m.name, [m.path, m.by, m.same]]));
  assert.deepEqual(by['--color-bg'], ['color.bg', 'name', true]);
  assert.deepEqual(by['--text'], ['color.text', 'name', true], 'the name without its group, when unique');
  assert.deepEqual(by['--radius-md'], ['radius.md', 'name', false], 'a name match with a different value is reported');
  assert.ok(['color.base.brown.700', 'color.brand.primary'].length && !by['--accent'], 'two tokens share #6b3f1d, so no value match');
  assert.deepEqual(r.codeOnly.sort(), ['--accent', '--weird']);
  assert.ok(r.filesOnly.includes('space.sm'));
  assert.equal(cssName('color.brandPrimary', 'ds'), '--ds-color-brand-primary');
});

test('colours, globs and config checks', () => {
  assert.deepEqual(parseColor('#abc'), [170, 187, 204, 1]);
  assert.deepEqual(parseColor('rgb(10, 20, 30)'), [10, 20, 30, 1]);
  assert.deepEqual(parseColor('hsl(0, 100%, 50%)'), [255, 0, 0, 1]);
  assert.ok(sameValue('#FF0000', 'rgb(255,0,0)') && sameValue('#ff0000', '#fe0000', 1) && !sameValue('#ff0000', '#fc0000', 1));
  assert.ok(globRe('tokens/**/*.json').test('tokens/a.json') && globRe('tokens/**/*.json').test('tokens/x/y/a.json') && !globRe('tokens/**/*.json').test('src/a.json'));
  assert.ok(globRe('**/*.tokens.json').test('a.tokens.json') && globRe('**/*.tokens.json').test('x/a.tokens.json'));
  assert.deepEqual(checkTokensConfig(undefined), []);
  assert.equal(checkTokensConfig({ files: 'x', format: 'yaml', cssPrefix: 'a b' }).length, 3);
});
