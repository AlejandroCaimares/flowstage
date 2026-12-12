import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { detect, workspaceApps } from '../bin/detect-core.mjs';
import { fileReader } from '../bin/import.mjs';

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
  const app = path.join(temp, 'app');
  await fs.cp(path.join(fixtures, 'hooks'), app, { recursive: true });
  const run = (...args) => execFileSync(process.execPath, ['bin/flowstage.mjs', ...args], {
    encoding: 'utf8', env: { ...process.env, FLOWSTAGE_HOME: path.join(temp, 'home') }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const preview = JSON.parse(run('import', app, '--dry-run', '--json'));
  assert.equal(preview.detection.devPort, 5173);
  const file = path.join(app, 'flowstage.json');
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  assert.ok(JSON.parse(run('import', app, '--json')).project.id);
  const original = await fs.readFile(file, 'utf8');
  assert.match(run('check', app), /1 screens/);
  assert.throws(() => run('import', app), /already exists/);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  await assert.rejects(fs.stat(path.join(app, 'marker')), { code: 'ENOENT' });
});
