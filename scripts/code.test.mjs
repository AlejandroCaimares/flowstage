import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { codeFiles, matchSource, readCode } from '../bin/code.mjs';
import { codeTokens } from '../host/code-core.js';
import { addPage } from '../host/pages-core.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-code-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'project');
  await fs.mkdir(path.join(dir, 'src', 'nested'), { recursive: true });
  const items = {
    '.env': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    '.env.production': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/server.key': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/credentials.json': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/test.pem': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/.npmrc': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/id_rsa': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/ignored.js': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/nested/private.js': 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE',
    'src/nested/show.js': 'export const visible = true;',
    'src/Button.jsx': 'export function Button() {\n  return <button data-fs="buy">Buy now</button>;\n}',
    'src/Large.js': 'a'.repeat(512 * 1024 + 1),
    'index.html': '<!doctype html><title>Demo</title>',
    '.gitignore': 'ignored.js\n**/nested/*.js\n!**/nested/show.js\n',
    'src/nested/.gitignore': '/private.js\n',
    'flowstage.json': JSON.stringify({ name: 'Source Fixture', app: { serve: '.' }, screens: [{ id: 'home', path: '/' }] }),
    'flowstage.board.json': JSON.stringify({ version: 1, pages: [
      { id: 'main', name: 'Board', kind: 'board', items: [] }, { id: 'code', name: 'Code', kind: 'code', items: [] },
    ] }),
  };
  await Promise.all(Object.entries(items).map(([file, content]) => fs.writeFile(path.join(dir, file), content)));
  await fs.writeFile(path.join(root, 'outside.js'), 'private outside root');
  await fs.symlink(path.join(root, 'outside.js'), path.join(dir, 'src', 'outside.js'));
  await fs.symlink(path.join(dir, '.env'), path.join(dir, 'src', 'env.js'));
  await fs.symlink(root, path.join(dir, 'src', 'link'));
  return { root, dir };
}

test('source tree and reads exclude secrets, ignored files and symlinks', async (t) => {
  const { root, dir } = await fixture(t);
  const { files } = codeFiles(dir);
  assert.ok(files.includes('src/Button.jsx'));
  assert.ok(files.includes('src/nested/show.js'));
  for (const file of ['.env', '.env.production', 'src/server.key', 'src/test.pem', 'src/id_rsa', 'src/credentials.json',
    'src/.npmrc', 'src/ignored.js', 'src/nested/private.js', 'src/env.js', 'src/outside.js', 'src/link/outside.js',
    '../outside.js', 'src/../index.html', path.join(root, 'outside.js'), 'C:\\outside.js', 'src//Button.jsx']) {
    assert.ok(!files.includes(file), file);
    assert.equal(readCode(dir, file), null, file);
  }
  assert.match(readCode(dir, 'src/Button.jsx').text, /Buy now/);
  assert.deepEqual(readCode(dir, 'src/Large.js'), { file: 'src/Large.js', large: true });
});

test('source matching orders explicit name, React source, components and text', async (t) => {
  const { dir } = await fixture(t);
  assert.deepEqual(matchSource(dir, { target: 'buy', text: 'Buy now', components: ['Button'] }).map(({ file, line, method }) => [file, line, method]),
    [['src/Button.jsx', 2, 'data-fs'], ['src/Button.jsx', 1, 'component name']]);
  assert.equal(matchSource(dir, { source: 'src/Button.jsx:3', target: 'buy' })[0].method, 'data-fs-src');
  assert.equal(matchSource(dir, { react: 'webpack-internal:///(app)/./src/Button.jsx:2', components: ['Button'] })[0].method, 'React source');
  assert.equal(matchSource(dir, { text: 'Buy now' })[0].method, 'layer text');
  assert.deepEqual(matchSource(dir, { source: '.env:1', text: 'DO_NOT_EXPORT_FLOWSTAGE_FIXTURE' }), []);
});

test('code pages and highlighting use literal content', () => {
  const { page } = addPage({ pages: [] }, 'code');
  assert.equal(page.kind, 'code');
  const line = 'const x = <a title="hello">; // comment';
  const tokens = codeTokens(line, 'src/App.jsx');
  assert.equal(tokens.map((token) => token.text).join(''), line);
  assert.deepEqual(tokens.filter((token) => token.kind).map((token) => token.kind), ['keyword', 'tag', 'string', 'tag', 'comment']);
});

test('export and prepared publish copy omit secrets, ignored files and the Code page', async (t) => {
  const { dir, root } = await fixture(t);
  const out = path.join(root, 'export');
  const run = (...args) => execFileSync(process.execPath, ['bin/flowstage.mjs', ...args], {
    env: { ...process.env, FLOWSTAGE_HOME: path.join(root, 'registry') }, encoding: 'utf8',
  });
  assert.match(run('check', dir), /1 screens/);
  run('export', dir, '--out', out, '--no-pictures');
  assert.match(run('publish', dir, '--to', 'netlify', '--open', '--dry-run', '--no-pictures'), /Dry run/i);
  for (const copy of [out, path.join(dir, '.flowstage/publish/netlify/source-fixture-flowstage/site')]) {
    const entries = await fs.readdir(copy, { recursive: true, withFileTypes: true });
    assert.ok(entries.some((entry) => entry.name === 'index.html'));
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      assert.doesNotMatch(await fs.readFile(path.join(entry.parentPath, entry.name), 'utf8'), /DO_NOT_EXPORT_FLOWSTAGE_FIXTURE/);
      assert.doesNotMatch(entry.name, /^\.env|^credentials|\.(?:pem|key)$/);
    }
    const board = JSON.parse(await fs.readFile(path.join(copy, 'flowstage.board.json'), 'utf8'));
    assert.deepEqual(board.pages.map((page) => page.kind), ['board']);
    const manifest = JSON.parse(await fs.readFile(path.join(copy, '__fs/manifest.json'), 'utf8'));
    assert.equal(manifest.__static, true);
  }
});
