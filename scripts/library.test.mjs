import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diffLibrary, mergeDtcg, signatures } from '../host/library-core.js';

const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'fs-lib-'));
process.env.FLOWSTAGE_HOME = path.join(tmp, 'home');
const { addSystem, connectProject, libraryDiff, pullLibrary, readSystems, removeSystem } = await import('../bin/design-systems.mjs');

const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const tok = (v) => ({ $value: v, $type: 'color' });

test('diffLibrary: library moves, project overrides are kept and listed', () => {
  const s = (v) => JSON.stringify({ v, m: {}, t: 'color' });
  const base = new Map([['a', s('1')], ['b', s('2')], ['c', s('3')], ['d', s('4')]]);
  const next = new Map([['a', s('1')], ['b', s('22')], ['c', s('33')], ['e', s('5')]]);
  const local = new Map([['a', s('1')], ['b', s('2')], ['c', s('mine')], ['d', s('4')], ['z', s('own')]]);
  const d = diffLibrary(base, next, local);
  assert.deepEqual(d.added.map((x) => x.path), ['e']);
  assert.deepEqual(d.changed.map((x) => x.path), ['b']);
  assert.deepEqual(d.removed.map((x) => x.path), ['d']);
  assert.deepEqual(d.kept.map((x) => x.path), ['c']);
  assert.deepEqual(d.overrides.sort(), ['c', 'z']);
  assert.equal(diffLibrary(base, base, base).empty, true);
  assert.equal(signatures([{ path: 'x', value: '#fff', type: 'color' }]).get('x'), s('#fff'));
  // an alias is compared by what it points at: its target changing value does not change the alias
  const alias = (v) => signatures([{ path: 'y', value: v, type: 'color', aliasOf: ['x'], modes: { dark: v } }]).get('y');
  assert.equal(alias('#fff'), alias('#000'));
});

test('mergeDtcg adds, updates and removes library tokens but never touches kept ones', () => {
  const local = { color: { $type: 'color', a: tok('#111'), b: tok('#mine'), gone: tok('#000'), own: tok('#own') } };
  const lib = { color: { $type: 'color', a: tok('#222'), b: tok('#lib'), fresh: tok('#fff') } };
  const { json, touched } = mergeDtcg(local, lib, new Set(['color.b', 'color.own']));
  assert.equal(json.color.a.$value, '#222');
  assert.equal(json.color.b.$value, '#mine');
  assert.equal(json.color.fresh.$value, '#fff');
  assert.equal(json.color.gone, undefined);
  assert.equal(json.color.own.$value, '#own');
  assert.equal(touched, 3);
  assert.equal(local.color.a.$value, '#111');
});

test('connect copies tokens, docs and Storybook, keeps a link; pull shows a diff and keeps local overrides', async () => {
  const lib = path.join(tmp, 'lib'), project = path.join(tmp, 'app');
  write(path.join(lib, 'flowstage.json'), { type: 'design-system', name: 'Acme DS', tokens: { files: ['tokens/**/*.json'] } });
  write(path.join(lib, 'tokens/colors.tokens.json'), { color: { $type: 'color', brand: tok('#0055ff'), text: tok('#111111'), old: tok('#999999') } });
  write(path.join(lib, 'docs/index.md'), '# Acme\n');
  write(path.join(lib, 'storybook-static/index.json'), { v: 5, entries: {} });
  write(path.join(project, 'flowstage.json'), { name: 'My app', app: { url: 'http://localhost:3000' }, screens: [] });

  const system = await addSystem({ kind: 'folder', ref: lib });
  assert.equal(system.name, 'Acme DS');
  assert.equal((await addSystem({ kind: 'folder', ref: lib })).id, system.id);
  assert.equal((await readSystems()).systems.length, 1);
  await assert.rejects(addSystem({ kind: 'figma', ref: 'https://example.com/x' }), /Figma/);

  const r = await connectProject(project, system);
  assert.ok(r.copied.includes('tokens/colors.tokens.json') && r.copied.includes('docs/index.md'));
  const m = read(path.join(project, 'flowstage.json'));
  assert.equal(m.library.id, system.id);
  assert.equal(m.library.source.kind, 'folder');
  assert.equal(m.components.storybook, 'storybook-static/');
  assert.ok(m.library.version && m.library.syncedAt);
  assert.equal(m.name, 'My app');
  assert.equal((await libraryDiff(project)).upToDate, true);

  // the project overrides brand and adds its own token; the library changes brand, text, drops old and adds accent
  const mine = read(path.join(project, 'tokens/colors.tokens.json'));
  mine.color.brand.$value = '#ff0000';
  mine.color.extra = tok('#abcdef');
  write(path.join(project, 'tokens/colors.tokens.json'), mine);
  write(path.join(lib, 'tokens/colors.tokens.json'), { color: { $type: 'color', brand: tok('#0066ff'), text: tok('#222222'), accent: tok('#00ff00') } });

  const diff = await libraryDiff(project);
  assert.equal(diff.upToDate, false);
  assert.deepEqual(diff.diff.added.map((x) => x.path), ['color.accent']);
  assert.deepEqual(diff.diff.changed.map((x) => x.path), ['color.text']);
  assert.deepEqual(diff.diff.removed.map((x) => x.path), ['color.old']);
  assert.deepEqual(diff.diff.kept.map((x) => x.path), ['color.brand']);
  assert.deepEqual(diff.diff.overrides.sort(), ['color.brand', 'color.extra']);

  const done = await pullLibrary(project);
  assert.equal(done.ok, true);
  const after = read(path.join(project, 'tokens/colors.tokens.json')).color;
  assert.equal(after.brand.$value, '#ff0000');
  assert.equal(after.extra.$value, '#abcdef');
  assert.equal(after.text.$value, '#222222');
  assert.equal(after.accent.$value, '#00ff00');
  assert.equal(after.old, undefined);
  // still marked as overrides after the pull; nothing left to pull
  const again = await libraryDiff(project);
  assert.equal(again.diff.empty, true);
  assert.deepEqual(again.diff.overrides.sort(), ['color.brand', 'color.extra']);

  // an edited non-token file is kept; an untouched one updates
  write(path.join(project, 'docs/index.md'), '# Mine\n');
  write(path.join(lib, 'docs/index.md'), '# Acme v2\n');
  write(path.join(lib, 'docs/new.md'), '# New\n');
  const second = await pullLibrary(project);
  assert.deepEqual(second.skipped, ['docs/index.md']);
  assert.equal(fs.readFileSync(path.join(project, 'docs/index.md'), 'utf8'), '# Mine\n');
  assert.equal(fs.readFileSync(path.join(project, 'docs/new.md'), 'utf8'), '# New\n');

  assert.equal((await removeSystem(system.id)).id, system.id);
  assert.match((await libraryDiff(project)).missing, /no longer/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('library connections copy source metadata and pulls keep field overrides', async () => {
  const lib=path.join(tmp,'component-library'), project=path.join(tmp,'consumer');
  const id='storybook:checkout-panel--default';
  write(path.join(lib,'flowstage.json'),{type:'design-system',name:'Component library',components:{storybook:'storybook-static'}});
  write(path.join(lib,'storybook-static/index.json'),{entries:{
    'checkout-panel--default':{title:'Checkout/Panel',name:'Default',importPath:'./Panel.stories.tsx'},
  }});
  write(path.join(lib,'Panel.stories.tsx'),"import { Panel } from './Panel';");
  const source=category=>`/** @flowstage {"category":"${category}","tags":["Payment"],"status":"ready"} */
export function Panel() { return <div />; }`;
  write(path.join(lib,'Panel.tsx'),source('Checkout'));
  write(path.join(project,'flowstage.json'),{name:'Consumer',app:{serve:'app'}});
  const system=await addSystem({kind:'folder',ref:lib});
  await connectProject(project,system);
  const manifestFile=path.join(project,'flowstage.json');
  const manifest=read(manifestFile);
  assert.equal(manifest.library.sourceRoot,lib);
  assert.equal(manifest.components.catalog[id].category,'Checkout');
  manifest.components.catalog[id].status='review';
  write(manifestFile,manifest);
  write(path.join(lib,'Panel.tsx'),source('Payment'));
  assert.equal((await pullLibrary(project)).ok,true);
  const entry=read(manifestFile).components.catalog[id];
  assert.equal(entry.category,'Payment');
  assert.equal(entry.status,'review');
});
