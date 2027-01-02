import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { freePort } from '../bin/net.mjs';
import { portBusy } from '../bin/projects.mjs';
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
