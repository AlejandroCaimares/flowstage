import assert from 'node:assert/strict';
import test from 'node:test';
import { createTokenMatcher, lintSource, matchTokenRow } from '../host/token-lint-core.js';
import { checkTokensConfig } from '../host/tokens-core.js';

const tokens = [
  { path: 'color.red', type: 'color', value: '#f00', modes: { dark: '#800000' } },
  { path: 'color.glass', type: 'color', value: '#0008' },
  { path: 'space.sm', type: 'dimension', value: '8px' },
  { path: 'space.alias', type: 'dimension', value: '0.5rem' },
  { path: 'radius.sm', type: 'dimension', value: { value: 8, unit: 'px' } },
  { path: 'font.size.sm', type: 'dimension', value: '8px' },
  { path: 'type.body', type: 'typography', value: { fontSize: '15px', lineHeight: 1.4 } },
  { path: 'shadow.card', type: 'shadow', value: [
    { offsetX: 0, offsetY: '4px', blur: '8px', spread: 0, color: '#0008' },
    { offsetX: 0, offsetY: '-2px', blur: '2px', spread: 0, color: '#0004', inset: true },
  ] },
];
const match = createTokenMatcher(tokens);
const hit = (confidence, ...tokens) => ({ confidence, tokens });

test('normalizes hex, RGB and HSL and distinguishes exact and near channels', () => {
  for (const value of ['#FF0000', 'rgb(100% 0% 0%)', 'hsl(-1turn 100% 50%)', 'rgba(255, 0, 0, 1)']) {
    assert.deepEqual(match('color', value), hit('exact', 'color.red'));
  }
  assert.deepEqual(match('background-color', '#fd0002'), hit('near', 'color.red'));
  assert.equal(match('color', '#fc0000'), null);
  assert.deepEqual(match('fill', 'rgb(0 0 0 / 53.333%)'), hit('exact', 'color.glass'));
  assert.deepEqual(match('fill', 'rgb(0 0 0 / 54%)'), hit('near', 'color.glass'));
  assert.equal(match('fill', 'rgba(0,0,0,.55)'), null);
  assert.equal(match('color', 'var(--red, #f00)'), null);
});

test('reports every candidate, with exact paths before near paths and no duplicate path for modes', () => {
  const matcher = createTokenMatcher([...tokens, { path: 'color.almost', type: 'color', value: '#fe0000' }]);
  assert.deepEqual(matcher('color', '#f00'), hit('ambiguous', 'color.red', 'color.almost'));
  assert.deepEqual(match('color', '#800000'), hit('exact', 'color.red'));
  assert.equal(createTokenMatcher(tokens, { mode: 'dark' })('color', '#f00'), null);
});

test('normalizes px/rem and keeps spacing, radius and font-size matches in their property roles', () => {
  assert.deepEqual(match('padding-inline-start', '8px'), hit('ambiguous', 'space.alias', 'space.sm'));
  assert.deepEqual(match('border-top-left-radius', '.5rem'), hit('exact', 'radius.sm'));
  assert.deepEqual(match('font-size', '8px'), hit('exact', 'font.size.sm'));
  assert.deepEqual(match('font-size', '15px'), hit('exact', 'type.body'));
  assert.equal(match('font-size', '8rem'), null);
  assert.equal(match('gap', '8em'), null);
  assert.equal(match('opacity', '8px'), null);
});

test('matches a complete layered shadow across color order, units and omitted zero spread', () => {
  const css = 'rgba(0,0,0,.533) 0 4px .5rem, inset 0 -2px 2px rgba(0,0,0,.267)';
  assert.deepEqual(match('box-shadow', css), hit('exact', 'shadow.card'));
  assert.equal(match('box-shadow', css.replace('inset ', '')), null);
  assert.equal(match('box-shadow', css.replace('4px', '5px')), null);
});

test('scans CSS declarations with precise lines and skips strings, comments, custom properties and var fallbacks', () => {
  const source = [
    '/* .a { color: #f00; } */',
    '.a[data-val="color: #f00"] {',
    '  --red: #f00;',
    '  content: "color: #f00";',
    '  background: url(https://example.org/a.png) #f00;',
    '  color: var(--red, #f00);',
    '  padding:',
    '    8px /* flowstage-lint-ignore */;',
    '  border-radius: /* note */ .5rem !important;',
    '  background-image: linear-gradient(rgb(255 0 0), var(--red, #f00));',
    '}',
  ].join('\r\n');
  assert.deepEqual(lintSource('a.css', source, match).map((f) => [f.file, f.line, f.property, f.value]), [
    ['a.css', 5, 'background', '#f00'],
    ['a.css', 9, 'border-radius', '.5rem'],
    ['a.css', 10, 'background-image', 'rgb(255 0 0)'],
  ]);
});

test('scans nested SCSS and only style blocks in Vue and Svelte', () => {
  const scss = '$accent: #f00;\n.a {\n  // color:#f00;\n  .nested { color: #f00; }\n  color: #f00; // flowstage-lint-ignore\n}';
  assert.deepEqual(lintSource('a.scss', scss, match).map((f) => f.line), [4]);
  const sfc = '<!-- <style>.a{color:#f00}</style> -->\n<script>const s = "<style>.a{color:#f00}</style>";</script>\n<style lang="scss">\n// color:#f00\n.a{ color: #f00; }\n</style>';
  for (const ext of ['vue', 'svelte']) assert.deepEqual(lintSource('a.' + ext, sfc, match).map((f) => f.line), [5]);
});

test('scans CSS-in-JS templates and static style objects without scanning arbitrary strings or interpolation', () => {
  const source = [
    'const a = "color: #f00";',
    'const s = styled.div`color: ${theme(`nested ${x}`)}; padding: 8px;',
    '  &:hover { color: #f00; }',
    '`;',
    'const one = { color: "#f00" }; // flowstage-lint-ignore',
    'const two = { color: "#f00" + x, fontSize: "15px", "border-radius": `8px` };',
    'const el = <div style={{ backgroundColor: "rgb(255 0 0)", padding: 8, opacity: 8, gap: 8 * scale }} />;',
  ].join('\n');
  assert.deepEqual(lintSource('a.tsx', source, match).map((f) => [f.line, f.property, f.value]), [
    [2, 'padding', '8px'],
    [3, 'color', '#f00'],
    [6, 'font-size', '15px'],
    [6, 'border-radius', '8px'],
    [7, 'background-color', 'rgb(255 0 0)'],
    [7, 'padding', '8'],
  ]);
});

test('validates tokens.lint.ignore paths and accepts an empty list', () => {
  assert.deepEqual(checkTokensConfig({ lint: { ignore: [] } }), []);
  assert.match(checkTokensConfig({ lint: { ignore: '*.scss' } })[0], /tokens\.lint\.ignore/);
  assert.match(checkTokensConfig({ lint: null })[0], /tokens\.lint must be an object/);
});

test('Design hints require a literal declaration and respect bindings and shorthand values', () => {
  assert.equal(matchTokenRow(match, 'width', '8px', 'auto'), null);
  assert.equal(matchTokenRow(match, 'padding-top', '8px', 'var(--gap) 2px'), null);
  assert.equal(matchTokenRow(match, 'color', '#f00', 'inherit'), null);
  assert.deepEqual(matchTokenRow(match, 'padding-top', '8px', '8px 12px'), hit('ambiguous', 'space.alias', 'space.sm'));
  assert.deepEqual(matchTokenRow(match, 'color', 'rgb(254, 0, 0)', '#fe0000'), hit('near', 'color.red'));
});

test('prefers colour tokens named for the property’s job, and falls back when none is', () => {
  const white = [
    { path: 'color.card', type: 'color', value: '#fff' },
    { path: 'color.text.on-accent', type: 'color', value: '#fff' },
    { path: 'color.white', type: 'color', value: '#fff' },
    { path: 'color.border.subtle', type: 'color', value: '#eee' },
  ];
  const m = createTokenMatcher(white);
  assert.deepEqual(m('color', '#fff'), hit('ambiguous', 'color.text.on-accent', 'color.white'));
  assert.deepEqual(m('background-color', '#fff'), hit('ambiguous', 'color.card', 'color.white'));
  assert.deepEqual(m('border-color', '#eee'), hit('exact', 'color.border.subtle'));
  // Nothing named for borders: every match stays, neutral names first.
  assert.deepEqual(m('border-color', '#fff'), hit('ambiguous', 'color.white', 'color.card', 'color.text.on-accent'));
  // Only a background token matches text: still suggested.
  assert.deepEqual(createTokenMatcher([white[0]])('color', '#fff'), { ...hit('exact', 'color.card'), otherUse: true });
});
