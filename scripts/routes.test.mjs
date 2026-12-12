import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { findRoutes } from '../bin/routes.mjs';
import { resolveRoute } from '../host/routes-path-core.js';

const root = path.resolve('scripts/fixtures/routes');
const expected = {
  next: ['/', '/catalog', '/contact', '/help', '/help/[...topics]', '/orders/[id]', '/search/[[...terms]]'],
  'next-pages': ['/', '/account/[name]'], expo: ['/', '/profile/[id]', '/settings'],
  svelte: ['/', '/info'], nuxt: ['/', '/products/[slug]'], astro: ['/', '/posts/[...slug]'],
  remix: ['/', '/orders/:id'], rr7: ['/', '/orders/:id'],
  router: ['/', '/orders', '/orders/:id', '/profile', '/profile/details'],
  vue: ['/', '/products', '/products/:slug'],
};
for (const [style, routes] of Object.entries(expected)) {
  test(`finds ${style} routes by reading files`, () => {
    assert.deepEqual(findRoutes(path.join(root, style), {}).routes.map((route) => route.pattern), routes);
  });
}

test('resolves linked dynamic samples and proposes a bounded flow from home', () => {
  const { routes, flows } = findRoutes(path.join(root, 'next'), {});
  const order = routes.find((route) => route.pattern === '/orders/[id]');
  assert.deepEqual(order.samples, { id: '42' });
  assert.deepEqual(order.notes, ['layout', 'loading']);
  assert.equal(order.path, '/orders/42');
  assert.deepEqual(flows[0], ['/', '/catalog', '/orders/42', '/help', '/help/shipping', '/contact']);
  assert.equal(resolveRoute('/help/[...topics]', { topics: 'one/two' }), '/help/one/two');
  assert.equal(resolveRoute('/search/[[...terms]]'), '/search');
  assert.equal(resolveRoute('/orders/[id]', { id: '..' }), null);
  assert.equal(resolveRoute('//evil.test'), null);
});

test('screens find --write preserves existing screens and adds usable navigation steps', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-routes-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.cp(path.join(root, 'next'), dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({
    name: 'Fixture', app: { url: 'http://localhost:3100' }, screens: [{ id: 'original', title: 'Original', path: '/' }],
  }));
  const run = (...args) => execFileSync(process.execPath, ['bin/flowstage.mjs', ...args], {
    encoding: 'utf8', env: { ...process.env, FLOWSTAGE_HOME: path.join(dir, '.registry') },
  });
  const result = JSON.parse(run('screens', 'find', dir, '--write', '--json'));
  assert.equal(result.saved.added.length, 6);
  assert.equal(result.saved.flowsAdded, 1);
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'flowstage.json'), 'utf8'));
  assert.equal(manifest.screens[0].id, 'original');
  assert.deepEqual(manifest.flows[0].steps.map(({ do: action }) => action.goto), result.flows[0]);
  assert.match(run('check', dir), /7 screens · 1 flows/);
  assert.deepEqual(JSON.parse(run('screens', 'find', dir, '--write', '--json')).saved, { added: [], flowsAdded: 0 });
});
