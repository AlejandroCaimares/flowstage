import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { byteRange } from '../bin/net.mjs';

test('byteRange reads the forms browsers send', () => {
  assert.deepEqual(byteRange('bytes=0-1', 10), { start: 0, end: 1 });
  assert.deepEqual(byteRange('bytes=4-', 10), { start: 4, end: 9 });
  assert.deepEqual(byteRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(byteRange('bytes=0-99', 10), { start: 0, end: 9 });
  assert.equal(byteRange('bytes=10-', 10), false);
  for (const h of [undefined, '', 'bytes=-', 'bytes=5-2', 'bytes=0-1,4-5', 'items=0-1']) assert.equal(byteRange(h, 10), null);
});

test('the dev server and the shared copy send video in pieces', async (t) => {
  const freePort = async () => { const s = net.createServer().listen(0, '127.0.0.1'); await once(s, 'listening'); const { port } = s.address(); await new Promise((r) => s.close(r)); return port; };
  let ports;
  try { ports = [await freePort(), await freePort()]; } catch (e) { if (['EPERM', 'EACCES'].includes(e.code)) return t.skip('The sandbox denies localhost listeners.'); throw e; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-range-'));
  const kids = [];
  t.after(async () => { for (const k of kids) k.kill(); await fs.rm(dir, { recursive: true, force: true }); });
  await fs.mkdir(path.join(dir, 'app', '__fs'), { recursive: true });
  await fs.writeFile(path.join(dir, 'app', 'index.html'), '<h1>Range</h1>');
  await fs.writeFile(path.join(dir, 'app', 'clip.mp4'), '0123456789');
  await fs.copyFile('launcher/__fs/serve.mjs', path.join(dir, 'app', '__fs', 'serve.mjs'));
  await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({ app: { serve: './app' }, screens: [{ id: 'home', path: '/' }] }));
  const env = { ...process.env, HOME: dir, USERPROFILE: dir };
  kids.push(spawn(process.execPath, ['bin/flowstage.mjs', 'dev', dir, '--no-cover', '--port', String(ports[0])], { env, stdio: 'ignore' }));
  kids.push(spawn(process.execPath, [path.join(dir, 'app', '__fs', 'serve.mjs'), path.join(dir, 'app'), String(ports[1])], { env: { ...env, FLOWSTAGE_NO_OPEN: '1' }, stdio: 'ignore' }));
  for (const [name, url] of [['dev server', `http://127.0.0.1:${ports[0]}/app/clip.mp4`], ['shared copy', `http://127.0.0.1:${ports[1]}/clip.mp4`]]) {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { up = await fetch(url).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 100)); }
    assert.ok(up, name);
    const get = (range) => fetch(url, { headers: range ? { Range: range } : {} });
    const part = await get('bytes=2-4');
    assert.equal(part.status, 206, name);
    assert.equal(part.headers.get('content-range'), 'bytes 2-4/10', name);
    assert.equal(part.headers.get('content-length'), '3', name);
    assert.equal(await part.text(), '234', name);
    const whole = await get();
    assert.equal(whole.status, 200, name);
    assert.equal(whole.headers.get('accept-ranges'), 'bytes', name);
    assert.equal(await whole.text(), '0123456789', name);
    assert.equal((await get('bytes=50-')).status, 416, name);
  }
});
