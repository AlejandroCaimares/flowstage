import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

test('source and route writes reject guests and cross-site requests over HTTP', async (t) => {
  const socket = net.createServer();
  let port;
  try {
    socket.listen(0, '127.0.0.1');
    await once(socket, 'listening');
    port = socket.address().port;
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') { t.skip('The sandbox denies localhost listeners.'); return; }
    throw error;
  }
  await new Promise((resolve) => socket.close(resolve));

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-d-http-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.cp(path.resolve('scripts/fixtures/routes/next'), dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({
    app: { url: 'http://localhost:3175' }, screens: [{ id: 'home', path: '/' }],
  }));
  await fs.writeFile(path.join(dir, '.env'), 'PRIVATE_FLOWSTAGE_FIXTURE');
  const child = spawn(process.execPath, ['bin/flowstage.mjs', 'dev', dir, '--no-app', '--no-cover', '--port', String(port)], {
    stdio: 'ignore',
    env: { ...process.env, FLOWSTAGE_HOME: path.join(dir, '.registry'), FLOWSTAGE_NO_REGISTRY: '1' },
  });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode == null) child.kill(); await exited; });
  const base = `http://127.0.0.1:${port}`;
  await assert.doesNotReject(async () => {
    for (let attempts = 0; attempts < 50; attempts++) {
      if (child.exitCode != null) throw new Error('Dev server exited before starting.');
      try { if ((await fetch(base + '/__fs/session')).ok) return; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    throw new Error('Dev server did not start.');
  });
  // Find screens opens once after an import: the marker reads true, a POST clears it, guests are refused.
  await fs.mkdir(path.join(dir, '.flowstage'), { recursive: true });
  await fs.writeFile(path.join(dir, '.flowstage', 'find-screens.pending'), 'x');
  assert.equal((await fetch(base + '/__fs/screens/pending', { headers: { 'x-forwarded-for': '192.0.2.5' } })).status, 403);
  assert.deepEqual(await (await fetch(base + '/__fs/screens/pending')).json(), { pending: true });
  assert.deepEqual(await (await fetch(base + '/__fs/screens/pending', { method: 'POST' })).json(), { pending: false });
  assert.deepEqual(await (await fetch(base + '/__fs/screens/pending')).json(), { pending: false });
  const forwarded = { 'x-forwarded-for': '192.0.2.5' };
  for (const [endpoint, method] of [['code', 'GET'], ['code/match', 'POST'], ['screens/find', 'POST'], ['tokens/upload', 'POST'], ['docs/upload', 'POST'], ['components/upload', 'POST'], ['design-md/upload', 'POST']]) {
    assert.equal((await fetch(base + '/__fs/' + endpoint, { method, headers: forwarded })).status, 403);
    assert.equal((await fetch(base + '/__fs/' + endpoint, { method, headers: { origin: 'http://external.example.test' } })).status, 403);
  }
  // Connecting a source from an empty page writes only for this computer.
  assert.equal((await fetch(base + '/__fs/design-systems', { headers: forwarded })).status, 403);
  assert.equal((await fetch(base + '/__fs/design-systems')).status, 200);
  assert.equal((await fetch(base + '/__fs/figma/connect', { method: 'POST', headers: forwarded, body: JSON.stringify({ file: 'https://www.figma.com/design/AbC123fileKey/Test' }) })).status, 403);
  const figma = await fetch(base + '/__fs/figma/connect', { method: 'POST', body: JSON.stringify({ file: 'https://www.figma.com/design/AbC123fileKey/Test' }) });
  assert.equal(figma.status, 200);
  assert.equal((await figma.json()).file, 'AbC123fileKey');
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'flowstage.json'), 'utf8')).figma.file, 'https://www.figma.com/design/AbC123fileKey/Test');
  // Uploads from the empty pages: code token files are kept for the agent, Markdown goes to docs/, component source to components/.
  const tokens = await fetch(base + '/__fs/tokens/upload', { method: 'POST', body: JSON.stringify({ files: [{ name: 'theme.ts', text: 'export const brand = "#123456";' }] }) });
  assert.deepEqual(await tokens.json(), { ok: true, written: 1, convert: ['theme.ts'] });
  assert.deepEqual(await (await fetch(base + '/__fs/docs/upload', { method: 'POST', body: JSON.stringify({ files: [{ name: 'intro.md', text: '# Intro' }] }) })).json(), { ok: true, written: 1 });
  assert.deepEqual(await (await fetch(base + '/__fs/components/upload', { method: 'POST', body: JSON.stringify({ files: [{ name: 'Button.tsx', text: 'export const Button = null;' }] }) })).json(), { ok: true, files: ['components/Button.tsx'] });
  assert.deepEqual(await (await fetch(base + '/__fs/design-md/upload', { method: 'POST', body: JSON.stringify({ files: [{ name: 'DESIGN.md', text: '# Design' }] }) })).json(), { ok: true, file: 'DESIGN.md' });
  for (const name of ['.env', '../package.json', '/etc/passwd']) {
    assert.equal((await fetch(base + '/__fs/code?' + new URLSearchParams({ file: name }))).status, 404);
  }
  assert.equal((await fetch(base + '/__fs/code?file=app%2Fpage.jsx')).status, 200);
  const response = await fetch(base + '/__fs/screens/find', {
    method: 'POST', body: JSON.stringify({ screens: [{ pattern: '/catalog' }], flows: [] }),
  });
  assert.deepEqual(await response.json(), { added: ['catalog'], flowsAdded: 0 });
});
