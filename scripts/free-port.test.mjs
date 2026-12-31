import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { freePort } from '../bin/net.mjs';

const listen = (host) => new Promise((resolve, reject) => {
  const s = http.createServer().once('error', reject).listen(0, host, () => resolve(s));
});

for (const host of ['127.0.0.1', '::1']) test(`a port taken on ${host} is not free`, async (t) => {
  const s = await listen(host).catch(() => null);
  if (!s) return t.skip(`no ${host} here`);
  t.after(() => s.close());
  const { port } = s.address();
  assert.ok(await freePort(port) > port);
});
