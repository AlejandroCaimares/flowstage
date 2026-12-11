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

test('CSS files: Tailwind v4 @theme, :root, prefers-color-scheme dark, var() aliases', () => {
  const { model, problems } = load('css', { files: ['*.css'] });
  assert.deepEqual([problems, model.problems], [[], []]);
  const t = model.tokens;
  assert.equal(t.get('color.brand.primary').value, '#6b3f1d');
  assert.deepEqual(t.get('color.brand.primary').aliasOf, ['color.brown.700']);
  assert.equal(t.get('color.brand.primary').css, '--color-brand-primary');
  assert.deepEqual([t.get('color.bg').modes.light, t.get('color.bg').modes.dark], ['#fbf8f4', '#14100d']);
  assert.equal(t.get('spacing.sm').type, 'dimension');
  assert.equal(t.get('color.brown.700').type, 'color');
});

test('CSS mode selectors', async () => {
  const { cssMode } = await import('../host/tokens-core.js');
  assert.equal(cssMode('[data-theme="dark"]'), 'dark');
  assert.equal(cssMode('html[data-color-mode=light]'), 'light');
  assert.equal(cssMode('.dark'), 'dark');
  assert.equal(cssMode('.theme-dark'), 'dark');
  assert.equal(cssMode('@media (prefers-color-scheme: dark)'), 'dark');
  assert.equal(cssMode(':root'), null);
});

test("Figma's variables export (Collection.Mode.tokens.json, colour objects, com.figma extensions)", () => {
  const { model, problems } = load('figma');
  assert.deepEqual([problems, model.problems], [[], []]);
  const t = model.tokens;
  assert.equal(t.get('color.brown.700').value, '#6b3f1d');
  assert.deepEqual([t.get('color.bg').modes.light, t.get('color.bg').modes.dark], ['#fbf8f4', '#14100d']);
  assert.equal(t.get('color.brand').value, '#6b3f1d', 'an alias into another collection');
});

test('Material Theme Builder: schemes become modes, palettes become ramps', () => {
  const { model } = load('material');
  const t = model.tokens;
  assert.deepEqual([t.get('color.scheme.primary').modes.light, t.get('color.scheme.primary').modes.dark], ['#8B4E2A', '#FFB68F'].map((x) => x));
  assert.equal(t.get('color.scheme.on-primary').value, '#FFFFFF');
  assert.equal(t.get('color.palette.primary.40').value, '#8B4E2A');
  assert.ok(model.modes.includes('dark') && model.modes.includes('light'));
});

test("the app's own custom properties become tokens when no file claims them", async () => {
  const { liveTokenFiles } = await import('../host/tokens-core.js');
  const live = { '--p-color-bg': { light: '#fff', dark: '#000' }, '--p-space-4': { light: '16px', dark: '16px' }, '--p-color-text': { light: 'var(--p-color-ink)' }, '--p-color-ink': { light: '#111' }, '--fs-safe-top': { light: '0px' } };
  const m = buildModel(liveTokenFiles(live, { prefix: 'p' }));
  assert.deepEqual([...m.tokens.keys()].sort(), ['color.bg', 'color.ink', 'color.text', 'space.4']);
  assert.deepEqual([m.tokens.get('color.bg').modes.dark, m.tokens.get('color.bg').source[0].kind], ['#000', 'code']);
  assert.equal(m.tokens.get('color.text').value, '#111');
  assert.equal(m.tokens.get('space.4').type, 'dimension');
});

test('Tokens page sections, ramps and previews', async () => {
  const { tokenSection, groupTokens, lengthPx, shadowCss, typographyCss, contrast } = await import('../host/tokens-core.js');
  const tk = (path, type, value) => ({ path, type, value });
  assert.equal(tokenSection(tk('color.bg', 'color', '#fff')), 'color');
  assert.equal(tokenSection(tk('brand', null, '#fff')), 'color');
  assert.equal(tokenSection(tk('font.size.body', 'dimension', '15px')), 'type');
  assert.equal(tokenSection(tk('radius.md', 'dimension', '12px')), 'radius');
  assert.equal(tokenSection(tk('space.sm', 'dimension', '8px')), 'spacing');
  assert.equal(tokenSection(tk('shadow.card', 'shadow', {})), 'shadow');
  assert.equal(tokenSection(tk('motion.fast', 'duration', '120ms')), 'motion');
  assert.equal(tokenSection(tk('z.modal', 'number', '100')), 'other');
  const groups = groupTokens([tk('color.gray.900', 'color', '#111'), tk('color.gray.50', 'color', '#fafafa'), tk('color.gray.500', 'color', '#888'), tk('color.bg', 'color', '#fff'), tk('color.text', 'color', '#000')]);
  assert.deepEqual(groups.map((g) => [g.key, g.ramp, g.tokens.map((t) => t.path.split('.').at(-1))]), [['color.gray', true, ['50', '500', '900']], ['color', false, ['bg', 'text']]]);
  assert.deepEqual([lengthPx('1.5rem'), lengthPx('8px'), lengthPx('calc(1px)')], [24, 8, null]);
  assert.equal(shadowCss({ offsetX: '0px', offsetY: '2px', blur: '8px', spread: '0px', color: '#0003' }), '0px 2px 8px 0px #0003');
  assert.equal(typographyCss({ fontFamily: 'Inter', fontSize: '16px', fontWeight: '600' }).fontWeight, '600');
  assert.equal(contrast('#000', '#fff'), 21);
});

test('layered shadows stay a list of layers; aliases inside layers resolve', () => {
  const m = buildModel([{ name: 'x', json: { c: { $type: 'color', $value: '#000' }, s: { $type: 'shadow', $value: [{ color: '{c}', offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px' }, { color: '#0001', offsetX: 0, offsetY: '8px', blur: '16px', spread: '-4px' }] }, e: { $type: 'cubicBezier', $value: [0.2, 0, 0, 1] } } }]);
  assert.deepEqual(m.tokens.get('s').value, [{ color: '#000', offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px' }, { color: '#0001', offsetX: '0', offsetY: '8px', blur: '16px', spread: '-4px' }]);
  assert.equal(m.tokens.get('e').value, 'cubic-bezier(0.2, 0, 0, 1)');
});

test('token suggestions: check, upsert, apply, describe', async () => {
  const { checkTokenEdit, upsertTokenEdit, applyTokenEdits, describeTokenEdit, tokenTaskText } = await import('../host/tokens-core.js');
  const tokens = [
    { path: 'color.accent', type: 'color', value: '#6b3f1d', modes: { light: '#6b3f1d', dark: '#6b3f1d' }, source: [{ kind: 'file', file: 'tokens/brew.tokens.json' }] },
    { path: 'space.sm', type: 'dimension', value: '8px', modes: {} },
  ];
  assert.deepEqual(checkTokenEdit({ op: 'create', path: 'color.new', to: { path: 'color.new', type: 'color', value: '#123456' } }, tokens), []);
  assert.match(checkTokenEdit({ op: 'create', path: 'color.accent', to: { path: 'color.accent', type: 'color', value: '#123' } }, tokens)[0], /already exists/);
  assert.match(checkTokenEdit({ op: 'create', path: 'bad name', to: { path: 'bad name', value: '1' } }, tokens)[0], /dotted name/);
  assert.match(checkTokenEdit({ op: 'update', path: 'color.accent', to: { value: 'blue-ish' } }, tokens)[0], /isn’t a colour/);
  assert.deepEqual(checkTokenEdit({ op: 'update', path: 'color.accent', to: { value: '{color.base.brown}' } }, tokens), [], 'aliases are fine');
  assert.deepEqual(checkTokenEdit({ op: 'update', path: 'color.accent', to: { value: 'oklch(60% .1 40)' } }, tokens), []);

  let edits = [];
  const from = { value: '#6b3f1d', modes: { light: '#6b3f1d', dark: '#6b3f1d' }, type: 'color' };
  edits = upsertTokenEdit(edits, { op: 'update', path: 'color.accent', from, to: { modes: { dark: '#c08457' } }, file: 'tokens/brew.tokens.json' });
  edits = upsertTokenEdit(edits, { op: 'create', path: 'color.focus', to: { path: 'color.focus', type: 'color', value: '#2563eb' } });
  edits = upsertTokenEdit(edits, { op: 'update', path: 'space.sm', from: { value: '8px' }, to: { path: 'space.small' } });
  assert.equal(edits.length, 3);
  assert.equal(upsertTokenEdit(edits, { op: 'update', path: 'color.accent', from, to: { modes: { dark: '#6b3f1d' } } }).length, 2, 'back to the original: the suggestion goes');
  assert.equal(upsertTokenEdit(edits, { op: 'delete', path: 'color.focus' }).length, 2, 'deleting a suggested token just drops the suggestion');

  const shown = applyTokenEdits(tokens, edits);
  assert.deepEqual(shown.map((t) => [t.path, t.edit]), [['color.accent', 'update'], ['space.small', 'rename'], ['color.focus', 'create']]);
  assert.equal(shown[0].modes.dark, '#c08457');
  assert.equal(shown[0].was.modes.dark, '#6b3f1d');
  assert.equal(applyTokenEdits(tokens, [{ op: 'delete', path: 'space.sm' }])[1].edit, 'delete');

  assert.equal(describeTokenEdit(edits[0]), 'Change color.accent in tokens/brew.tokens.json: dark #6b3f1d → #c08457');
  assert.equal(describeTokenEdit(edits[1]), 'Add color.focus (color) = #2563eb');
  assert.equal(describeTokenEdit({ op: 'create', path: 'c.f', to: { path: 'c.f', type: 'color', value: '#111', modes: { light: '#111', dark: '#eee' } } }), 'Add c.f (color) = light #111, dark #eee');
  assert.match(describeTokenEdit(edits[2]), /rename to space.small and update every reference \(\{space\.sm\} aliases\)/);
  assert.match(describeTokenEdit({ op: 'delete', path: 'color.x', css: '--x', usedOn: ['menu', 'cart'] }), /Remove color.x \(CSS --x\) \(used on 2 screens/);
  const text = tokenTaskText(edits);
  assert.match(text, /^Make these 3 token changes/);
  assert.match(text, /1\. Change color\.accent/);
  assert.match(text, /flowstage tokens --live and flowstage check/);
});
