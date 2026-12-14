import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { detect, workspaceApps } from '../bin/detect-core.mjs';
import { fileReader, importFolder, importGit } from '../bin/import.mjs';

const fixtures = path.resolve('scripts/fixtures/detect');
const expected = {
  'next-app': 'Next.js App Router', 'next-pages': 'Next.js Pages Router',
  'vite-react': 'Vite + React', 'vite-vue': 'Vite + Vue', 'vite-svelte': 'Vite + Svelte',
  sveltekit: 'SvelteKit', nuxt: 'Nuxt', astro: 'Astro', remix: 'Remix', 'react-router': 'React Router v7',
  cra: 'Create React App', expo: 'Expo web', angular: 'Angular', html: 'Static HTML',
  flutter: 'Flutter web', compose: 'Compose wasm', unknown: 'Unknown',
};
for (const [name, framework] of Object.entries(expected)) {
  test(`detects ${name} without executing it`, () => {
    const detected = detect(fileReader(path.join(fixtures, name)));
    assert.equal(detected.framework, framework);
    assert.equal(detected.confidence, name === 'unknown' ? 'low' : 'high');
  });
}

test('workspace lists apps and inherits its lockfile', () => {
  const root = path.join(fixtures, 'workspace');
  assert.deepEqual(workspaceApps(fileReader(root)), ['apps/admin', 'apps/store']);
  assert.equal(detect(fileReader(path.join(root, 'apps/admin')), fileReader(root)).packageManager, 'pnpm');
});

test('port precedence does not expose other environment values', () => {
  const files = { 'package.json': '{"dependencies":{"vite":"*"},"scripts":{"dev":"vite --port 4201"}}',
    'vite.config.ts': 'export default { server: { port: 4202 } }', '.env': 'PORT=4203\nTOKEN=private' };
  const reader = { read: (file) => files[file], exists: (file) => file in files };
  assert.equal(detect(reader).devPort, 4201);
  files['package.json'] = '{"dependencies":{"vite":"*"}}';
  assert.equal(detect(reader).devPort, 4202);
  delete files['vite.config.ts'];
  assert.equal(detect(reader).devPort, 4203);
  assert.doesNotMatch(JSON.stringify(detect(reader)), /private/);
});

test('CLI dry run and import never run hooks or overwrite a manifest', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-import-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const app = path.join(await fs.realpath(temp), 'app');
  const home = path.join(temp, 'home');
  await fs.mkdir(home);
  // Exercise re-importing a known folder with a saved port. Port allocation is covered by projects.test.mjs.
  await fs.writeFile(path.join(home, 'projects.json'), JSON.stringify({ projects: [{ id: 'known', path: app, port: 4786 }] }));
  await fs.cp(path.join(fixtures, 'hooks'), app, { recursive: true });
  const run = (...args) => execFileSync(process.execPath, ['bin/flowstage.mjs', ...args], {
    encoding: 'utf8', env: { ...process.env, FLOWSTAGE_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const preview = JSON.parse(run('import', app, '--dry-run', '--json'));
  assert.equal(preview.detection.devPort, 5173);
  const file = path.join(app, 'flowstage.json');
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(app, '.flowstage', 'find-screens.pending')), { code: 'ENOENT' }); // dry run leaves nothing
  const result = JSON.parse(run('import', app, '--json'));
  await fs.stat(path.join(app, '.flowstage', 'find-screens.pending')); // the Canvas opens Find screens once
  assert.equal(result.project.id, 'known');
  assert.equal(result.project.port, 4786);
  assert.equal(JSON.parse(await fs.readFile(path.join(home, 'projects.json'), 'utf8')).projects[0].packageManager, 'npm');
  const original = await fs.readFile(file, 'utf8');
  assert.match(run('check', app), /1 screens/);
  assert.throws(() => run('import', app), /already exists/);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  await assert.rejects(fs.stat(path.join(app, 'marker')), { code: 'ENOENT' });
});

const { cloneRepo, gitRemote, splitCommand } = await import('../bin/git-import-core.mjs');
const { pathToFileURL } = await import('node:url');

test('Git imports accept only HTTPS and SSH transports plus GitHub shorthand', () => {
  for (const url of ['https://gitlab.com/team/app.git', 'ssh://git@git.example/a/b', 'git@git.example:a/b.git', 'team/app']) {
    assert.equal(gitRemote(url)?.name, url.includes('/b') ? 'b' : 'app');
  }
  assert.equal(gitRemote('team/app').url, 'https://github.com/team/app.git');
  for (const url of ['ext::python foo', 'file:///tmp/repo', '--upload-pack=x', 'https://a/b c', 'ssh://a/b\n', 'http://a/repo', 'git://a/repo', 'https://secret:a@host/repo']) {
    assert.equal(gitRemote(url), null);
  }
  assert.deepEqual(splitCommand('npm run dev -- --port 5173'), ['npm', 'run', 'dev', '--', '--port', '5173']);
  assert.throws(() => splitCommand('npm run dev && another-command'), /app.argv/);
});

test('shallow-clones a local bare fixture and detects its app without running it', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-git-import-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const source = path.join(temp, 'source');
  await fs.cp(path.join(fixtures, 'hooks'), source, { recursive: true });
  const git = (...argv) => execFileSync('git', ['-C', source, ...argv], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-b', 'demo');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Fixture');
  const bare = path.join(temp, 'demo.git');
  git('clone', '--bare', '.', bare);
  const into = path.join(temp, 'imported');
  await fs.mkdir(into);
  const cloned = await cloneRepo(null, { into, branch: 'demo', localFixture: pathToFileURL(bare) });
  assert.equal(cloned, into + '-2');
  assert.equal(detect(fileReader(await fs.realpath(cloned))).stack, 'vite');
  assert.match(await fs.readFile(path.join(cloned, '.git', 'shallow'), 'utf8'), /^[a-f0-9]+\n$/);
  await assert.rejects(fs.stat(path.join(cloned, 'marker')), { code: 'ENOENT' });

  const home = path.join(temp, 'registry'), planned = path.join(await fs.realpath(temp), 'known');
  await fs.mkdir(home);
  await fs.writeFile(path.join(home, 'projects.json'), JSON.stringify({ projects: [{ id: 'known', path: planned, port: 4787 }] }));
  const previous = process.env.FLOWSTAGE_HOME;
  process.env.FLOWSTAGE_HOME = home;
  try {
    const result = await importGit('https://git.example.test/team/demo.git', {
      into: planned, branch: 'demo', localFixture: pathToFileURL(bare),
    });
    assert.equal(result.project.trusted, false);
    assert.equal(result.project.port, 4787);
    const registry = JSON.parse(await fs.readFile(path.join(home, 'projects.json'), 'utf8'));
    assert.equal(registry.projects[0].trusted, false);
    const manifest = JSON.parse(await fs.readFile(path.join(planned, 'flowstage.json'), 'utf8'));
    assert.equal(manifest.screens[0].path, '/');
    await assert.rejects(fs.stat(path.join(planned, 'marker')), { code: 'ENOENT' });
  } finally {
    if (previous === undefined) delete process.env.FLOWSTAGE_HOME;
    else process.env.FLOWSTAGE_HOME = previous;
  }
});

test('CLI refuses an untrusted start before running a command or opening a port', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-trust-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = await fs.realpath(root), home = path.join(dir, 'registry');
  await fs.mkdir(home);
  await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({ app: { url: 'http://localhost:5173', argv: ['npm', 'run', 'dev'] } }));
  await fs.writeFile(path.join(home, 'projects.json'), JSON.stringify({ projects: [{ id: 'demo', path: dir, trusted: false }] }));
  const run = (...args) => execFileSync(process.execPath, ['bin/flowstage.mjs', ...args], {
    encoding: 'utf8', env: { ...process.env, FLOWSTAGE_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.throws(() => run('dev', dir), /untrusted[\s\S]*npm run dev[\s\S]*--yes/);
  assert.match(run('trust', 'demo'), /Trusted/);
  assert.equal(JSON.parse(await fs.readFile(path.join(home, 'projects.json'), 'utf8')).projects[0].trusted, true);
});

test('dependency install requires consent and records lifecycle-script choice', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-install-consent-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = await fs.realpath(root);
  const tools = path.join(dir, 'tools'), registry = path.join(dir, 'registry'), marker = path.join(dir, 'marker');
  await fs.mkdir(tools);
  await fs.mkdir(registry);
  await fs.writeFile(path.join(tools, 'npm'), '#!/bin/sh\nprintf "%s\\n" "$@" > marker\n', { mode: 0o700 });
  const list = path.join(registry, 'projects.json');
  await fs.writeFile(list, JSON.stringify({ projects: [{ id: 'demo', path: dir, trusted: false, packageManager: 'npm' }] }));
  const run = (...args) => execFileSync(process.execPath, ['bin/flowstage.mjs', 'install', 'demo', ...args], {
    encoding: 'utf8', env: { ...process.env, FLOWSTAGE_HOME: registry, PATH: tools + path.delimiter + process.env.PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.throws(() => run('--ignore-scripts'), /untrusted[\s\S]*npm install --ignore-scripts/);
  await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
  run('--yes', '--ignore-scripts');
  assert.equal(await fs.readFile(marker, 'utf8'), 'install\n--ignore-scripts\n');
  assert.equal(JSON.parse(await fs.readFile(list, 'utf8')).projects[0].ignoreScripts, true);
});

test('design system review reads in place, retries safely and never seeds or replaces content', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-system-import-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'team');
  await fs.mkdir(dir);
  const previous = process.env.FLOWSTAGE_HOME;
  process.env.FLOWSTAGE_HOME = path.join(root, 'registry');
  t.after(() => {
    if (previous === undefined) delete process.env.FLOWSTAGE_HOME;
    else process.env.FLOWSTAGE_HOME = previous;
  });
  const review = () => importFolder(dir, { designSystem: true, dryRun: true });
  await assert.rejects(review(), /Choose the folder/);
  await assert.rejects(importFolder(dir), /No app found/);
  assert.deepEqual(await fs.readdir(dir), []);
  await fs.mkdir(path.join(dir, 'docs'));
  await fs.writeFile(path.join(dir, 'docs', 'guide.md'), '# Existing');
  const partial = await review();
  assert.equal(partial.sources.docs, 1);
  assert.equal(partial.sources.tokens, 0);
  assert.deepEqual(await fs.readdir(dir), ['docs']);
  await fs.cp('scripts/fixtures/tokens/figma-brands', path.join(dir, 'tokens'), { recursive: true });
  await fs.cp('scripts/fixtures/storybook/storybook-static', path.join(dir, 'storybook-static'), { recursive: true });
  const preview = await review();
  assert.ok(preview.sources.tokens > 0);
  assert.equal(preview.manifest.components.storybook, 'storybook-static/');
  const board = path.join(dir, 'flowstage.board.json');
  await fs.writeFile(board, 'saved layout');
  await assert.rejects(review(), /already has a board/);
  assert.equal(await fs.readFile(board, 'utf8'), 'saved layout');
  await fs.unlink(board);
  const imported = await importFolder(dir, { designSystem: true });
  assert.deepEqual(imported.manifest, preview.manifest);
  assert.equal(imported.project.trusted, false);
  assert.equal((await importFolder(dir, { designSystem: true })).exists, true);
  assert.deepEqual(JSON.parse(await fs.readFile(board)).pages.map((p) => p.kind), ['tokens', 'components', 'docs']);
  assert.equal(await fs.readFile(path.join(dir, 'docs', 'guide.md'), 'utf8'), '# Existing');
  await assert.rejects(fs.stat(path.join(dir, '.flowstage', 'find-screens.pending')), { code: 'ENOENT' });
});
