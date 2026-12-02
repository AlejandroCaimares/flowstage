// Smoke test: boots the host on the example project and checks what a fresh clone must be able to do.
// Run: node --test   (Node >= 22, no install)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
const EXAMPLE = path.join(ROOT, 'examples', 'barista');
const PORT = 4400 + 70 + Math.floor(Math.random() * 20);
const base = `http://localhost:${PORT}`;
let server;

before(async () => {
  server = spawn(process.execPath, [CLI, 'dev', EXAMPLE, '--port', String(PORT)], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base + '/__fs/manifest')).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('host did not start');
});
after(() => server?.kill());

test('manifest is served and valid', async () => {
  const m = await (await fetch(base + '/__fs/manifest')).json();
  assert.equal(m.name, 'Brew');
  assert.equal(m.__error, undefined);
  assert.deepEqual(m.__check.errs, []);
  assert.ok(m.screens.length > 0 && m.flows.length > 0);
});

test('host page and every module it imports are served', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /id="dock-left"/);
  for (const f of ['app', 'prototype', 'canvas', 'flow', 'tweaks', 'frame', 'devices', 'chrome', 'reorder', 'util']) {
    const r = await fetch(`${base}/${f}.js`);
    assert.equal(r.status, 200, `${f}.js`);
  }
  assert.equal((await fetch(base + '/styles.css')).status, 200);
});

test('the app is served with the bridge injected', async () => {
  const html = await (await fetch(base + '/app/')).text();
  assert.match(html, /__fs\/bridge\.js/);
  assert.equal((await fetch(base + '/__fs/bridge.js')).status, 200);
});

test('the manifest logo is served', async () => {
  const r = await fetch(base + '/__fs/logo/logo.svg');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /svg/);
});

test('check passes on the example and on freshly scaffolded projects', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-test-'));
  try {
    for (const dir of [EXAMPLE]) assert.equal(spawnSync(process.execPath, [CLI, 'check', dir]).status, 0, dir);
    for (const stack of ['html', 'react', 'other']) {
      const dir = path.join(tmp, stack);
      assert.equal(spawnSync(process.execPath, [CLI, 'init', dir, '--stack', stack]).status, 0, `init ${stack}`);
      assert.equal(spawnSync(process.execPath, [CLI, 'check', dir]).status, 0, `check ${stack}`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('install-skill links the skill and is idempotent', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-skills-'));
  try {
    const run = () => spawnSync(process.execPath, [CLI, 'install-skill', '--dir', tmp], { encoding: 'utf8' });
    assert.equal(run().status, 0);
    assert.equal(fs.readlinkSync(path.join(tmp, 'flowstage')), path.join(ROOT, 'skill'));
    assert.ok(fs.existsSync(path.join(tmp, 'flowstage', 'SKILL.md')));
    assert.equal(run().status, 0);
    // the skill's own locator resolves to this repo
    const sh = spawnSync('sh', ['-c', `cd "$(dirname "$(readlink ${tmp}/flowstage)")" && pwd`], { encoding: 'utf8' });
    assert.equal(fs.realpathSync(sh.stdout.trim()), fs.realpathSync(ROOT));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
