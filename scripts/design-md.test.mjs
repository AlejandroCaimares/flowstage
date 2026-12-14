import assert from 'node:assert/strict';
import test from 'node:test';
import { designMdToDtcg, designMdTokens, diffDesignMd, exportEntries, parseDesignMd, writeDesignMd } from '../host/design-md-core.js';
import { checkBoard } from '../host/board-core.js';
import { buildModel } from '../host/tokens-core.js';

// The example from the DESIGN.md overview page.
const EXAMPLE = `---
name: DevFocus Dark
colors:
  primary: "#2665fd"
  secondary: "#475569"
  surface: "#0b1326"
  on-surface: "#dae2fd"
  error: "#ffb4ab"
typography:
  body-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 400
rounded:
  md: 8px
---

# Design System

## Overview
A focused, minimal dark interface.

## Colors
- **Primary** (#2665fd): CTAs
`;

test('parses the published example: name, colours, typography, rounded, body', () => {
  const p = parseDesignMd(EXAMPLE);
  assert.equal(p.name, 'DevFocus Dark');
  assert.equal(p.groups.colors['on-surface'], '#dae2fd');
  assert.deepEqual(p.groups.typography['body-md'], { fontFamily: 'Inter', fontSize: '16px', fontWeight: 400 });
  assert.equal(p.groups.rounded.md, '8px');
  assert.match(p.body, /## Overview/);
  assert.equal(designMdTokens(p).length, 7);
  const dtcg = designMdToDtcg(p);
  assert.deepEqual(dtcg.color.primary, { $value: '#2665fd', $type: 'color' });
  assert.equal(dtcg.rounded.md.$type, 'dimension');
  assert.equal(dtcg.typography['body-md'].$type, 'typography');
  // the DTCG reads into the token model
  const model = buildModel([{ name: 'DESIGN.md', json: dtcg }]);
  assert.equal(model.tokens.get('color.surface').value, '#0b1326');
  assert.equal(model.problems.length, 0);
});

test('no front matter reads as all body; unknown sections and unreadable groups survive a rewrite', () => {
  assert.equal(parseDesignMd('# Just prose\n').hasFrontMatter, false);
  const text = `---\nname: X\ncolors:\n  a: "#111111"\ncomponents:\n  button:\n    padding: 8px\n    states: [hover, focus]\nmotion:\n  - fast\n---\nBody stays.\n`;
  const p = parseDesignMd(text);
  const next = writeDesignMd([{ group: 'colors', key: 'a', value: '#222222' }, { group: 'colors', key: 'b', value: '#333333' }], { existing: text });
  assert.match(next, /colors:\n  a: "#222222"\n  b: "#333333"/);
  assert.match(next, /components:\n  button:\n    padding: 8px\n    states: \[hover, focus\]\nmotion:\n  - fast\n/);
  assert.match(next, /Body stays\.\n$/);
  assert.equal(parseDesignMd(next).name, 'X');
  assert.ok(p.order.includes('components'));
});

test('writing keeps the body and other front matter; a new file gets a starter body; the result reads back the same', () => {
  const tokens = [
    { path: 'color.primary', type: 'color', value: '#2665fd', collection: 'Semantic' },
    { path: 'color.blue.500', type: 'color', value: '#3b78f0', collection: 'Primitives' },
    { path: 'color.surface.default', type: 'color', value: '#0b1326', collection: 'Semantic' },
    { path: 'radius.md', type: 'dimension', value: 8 },
    { path: 'type.body', type: 'typography', value: { fontFamily: 'Inter', fontSize: '16px', fontWeight: 400 } },
  ];
  const collections = [{ name: 'Semantic', kind: 'semantic' }, { name: 'Primitives', kind: 'primitive' }];
  const entries = exportEntries(tokens, collections);
  assert.deepEqual(entries.map((e) => `${e.group}:${e.key}`), ['colors:primary', 'colors:surface-default', 'rounded:md', 'typography:body']);
  assert.equal(entries.find((e) => e.key === 'md').value, '8px');
  const fresh = writeDesignMd(entries, { name: 'Acme' });
  assert.match(fresh, /^---\nname: Acme\ncolors:/);
  assert.match(fresh, /## Colors\n- \*\*Primary\*\* \(#2665fd\)/);
  const again = parseDesignMd(fresh);
  assert.equal(again.groups.colors['surface-default'], '#0b1326');
  assert.deepEqual(again.groups.typography.body, { fontFamily: 'Inter', fontSize: '16px', fontWeight: 400 });
  assert.equal(writeDesignMd(entries, { name: 'Acme', existing: fresh }), fresh);
});

test('diff: what importing would add and change; unchanged tokens are left out', () => {
  const current = [
    { group: 'colors', key: 'primary', path: 'color.primary', value: '#2665FD' },
    { group: 'colors', key: 'surface', path: 'color.surface', value: '#000000' },
    { group: 'rounded', key: 'md', path: 'radius.md', value: '8px' },
  ];
  const d = diffDesignMd(parseDesignMd(EXAMPLE), current);
  assert.deepEqual(d.changed.map((c) => [c.path, c.to]), [['color.surface', '#0b1326']]);
  assert.deepEqual(d.added.map((a) => a.path).sort(), ['color.error', 'color.on-surface', 'color.secondary', 'typography.body-md']);
  assert.equal(d.unchanged, 2);
  assert.equal(diffDesignMd(parseDesignMd(writeDesignMd(current, {})), current).empty, true);
});

test('on disk: export writes DESIGN.md, an edit shows as a diff and is not overwritten, import takes it into the token files', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { designMdStatus, exportDesignMd, importDesignMd } = await import('../bin/design-md.mjs');
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'fs-dmd-'));
  const write = (f, v) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
  const manifest = { name: 'Acme', tokens: { files: ['tokens/*.tokens.json'] } };
  write('flowstage.json', manifest);
  write('tokens/base.tokens.json', { color: { $type: 'color', primary: { $value: '#2665fd' }, surface: { $value: '#0b1326' } }, radius: { md: { $value: '8px', $type: 'dimension' } } });
  assert.equal(designMdStatus(dir, manifest).exists, false);
  const r = exportDesignMd(dir, manifest);
  assert.equal(r.tokens, 3);
  const text = fs.readFileSync(path.join(dir, 'DESIGN.md'), 'utf8');
  assert.match(text, /primary: "#2665fd"/);
  assert.match(text, /rounded:\n  md: 8px/);
  assert.equal(designMdStatus(dir, manifest).inSync, true);

  // someone edits DESIGN.md: change a colour, add one
  fs.writeFileSync(path.join(dir, 'DESIGN.md'), text.replace('"#2665fd"', '"#ff0000"').replace('rounded:', '  accent: "#00ff00"\nrounded:').replace('  accent:', 'XX').replace('XX', '  accent:'));
  let st = designMdStatus(dir, manifest);
  assert.equal(st.edited, true);
  assert.deepEqual(st.diff.changed.map((c) => c.path), ['color.primary']);
  assert.deepEqual(st.diff.added.map((c) => c.path), ['color.accent']);
  // a token save must not wipe the edit
  assert.equal(exportDesignMd(dir, manifest, { force: false }).skipped, true);
  assert.match(fs.readFileSync(path.join(dir, 'DESIGN.md'), 'utf8'), /#ff0000/);

  const done = importDesignMd(dir, manifest, ['colors:primary', 'colors:accent']);
  assert.deepEqual([done.changed, done.added], [1, 1]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'tokens/base.tokens.json'))).color.primary.$value, '#ff0000');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'tokens/design-md.tokens.json'))).color.accent.$value, '#00ff00');
  st = designMdStatus(dir, manifest);
  assert.equal(st.inSync, true);
  assert.equal(exportDesignMd(dir, manifest, { force: false }).skipped, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});
