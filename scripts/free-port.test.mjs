import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startServer } from '../bin/diff.mjs';
import { freePort } from '../bin/net.mjs';
import { portBusy } from '../bin/projects.mjs';
import { startServer as startExport } from '../bin/video-cmd.mjs';
import { startHost } from './smoke-helpers.mjs';

const listen = (host) => new Promise((resolve, reject) => {
  const s = http.createServer().once('error', reject).listen(0, host, () => resolve(s));
});

for (const host of ['127.0.0.1', '::1', '::']) test(`a port taken on ${host} is not free`, async (t) => {
  const s = await listen(host).catch(() => null);
  if (!s) return t.skip(`no ${host} here`);
  t.after(() => s.close());
  const { port } = s.address();
  assert.ok(await freePort(port) > port);
  assert.equal(await portBusy(port), true);
});

test('a workspace does not take a port where a browser would open another program', async (t) => {
  const other = await listen('::1').catch(() => null); // as Vite does
  if (!other) return t.skip('no ::1 here');
  t.after(() => other.close());
  const { port } = other.address(), { srv, url } = await startHost('examples/barista', '--port', String(port));
  t.after(() => srv.kill());
  assert.notEqual(Number(new URL(url).port), port);
  assert.match(await (await fetch(url.replace('127.0.0.1', 'localhost'), { headers: { Connection: 'close' } })).text(), /Flowstage/);
});

test('two versions of an app that start at the same moment do not show each other', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-two-')), over = new AbortController();
  // Like Vite: it takes a moment before it listens, and gives up when the port is taken.
  const app = (says) => `setTimeout(() => require('node:http').createServer((q, r) => r.end('<p>${says}</p>')).listen(process.argv[2], '127.0.0.1'), 700);`;
  const servers = await Promise.all(['before', 'after'].map(async (says) => {
    const dir = path.join(home, says);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'app.cjs'), app(says));
    await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({ name: says, app: { url: 'http://127.0.0.1:{port}', command: 'node app.cjs {port}' }, screens: [{ id: 'home', title: 'Home', path: '/' }] }));
    return dir;
  })).then((dirs) => dirs.map((dir) => startServer(dir, path.join(dir, 'cache'), over.signal, true)));
  t.after(async () => { await Promise.all(servers.map((s) => s.stop())); await fs.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const shown = await Promise.all(servers.map(async (s) => {
    const { app: { url } } = await (await fetch(`${await s.ready}/__fs/manifest`)).json();
    return (await fetch(url)).text();
  }));
  assert.deepEqual(shown, ['<p>before</p>', '<p>after</p>']);
});

test('the server for an export is never on a port that Chrome refuses to open', async (t) => {
  t.mock.method(Math, 'random', () => 0.4); // 5060, when it was picked by chance from 4900 to 5299
  const { url, stop } = await startExport('examples/barista');
  t.after(stop);
  assert.ok(Number(new URL(url).port) > 10080, `${url}: the last port that Chrome refuses is 10080`);
});
