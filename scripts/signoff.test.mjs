// Sign-off (review status per screen and flow): the pure logic in host/signoff-core.js, and the records going through
// the same comment ops every sync channel uses. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyOps, emptyStore, readStore, opsFile } from '../host/comments-core.js';
import { entryHash, stableJson, signoffComment, historyOf, reduceSignoff, signoffOf, signoffReport, summaryText, isSignoff } from '../host/signoff-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');

const manifest = () => ({
  name: 'T', app: { serve: 'app' },
  screens: [{ id: 'menu', title: 'Menu', path: '#/menu' }, { id: 'cart', title: 'Cart', path: '#/cart', tweaks: { a: 1, b: 2 } }],
  flows: [{ id: 'order', title: 'Order', steps: [{ title: 'Start' }, { title: 'Tap', tap: 'go' }] }],
});
let n = 0;
const rec = (m, of, target, status, note, at, author = 'Ana') => signoffComment({ of, target, status, note, author, entry: (of === 'flow' ? m.flows : m.screens).find((x) => x.id === target), id: 's' + ++n, at });

test('entry hash: stable across key order, different when the entry changes', () => {
  assert.equal(stableJson({ b: 1, a: [2, { d: 1, c: undefined }] }), '{"a":[2,{"d":1}],"b":1}');
  assert.equal(entryHash({ id: 'x', path: '#/a', tweaks: { a: 1, b: 2 } }), entryHash({ tweaks: { b: 2, a: 1 }, path: '#/a', id: 'x' }));
  assert.notEqual(entryHash({ id: 'x', path: '#/a' }), entryHash({ id: 'x', path: '#/b' }));
  assert.match(entryHash({ id: 'x' }), /^[0-9a-f]{14}$/);
});

test('a status change needs a known status, and "changes requested" needs a note', () => {
  const m = manifest();
  assert.throws(() => rec(m, 'screen', 'menu', 'changes', '  ', '2026-01-01T00:00:00Z'), /needs a note/);
  assert.throws(() => rec(m, 'screen', 'menu', 'done', '', '2026-01-01T00:00:00Z'), /unknown status/);
  assert.throws(() => rec(m, 'page', 'menu', 'approved', '', '2026-01-01T00:00:00Z'), /screen or a flow/);
  const c = rec(m, 'flow', 'order', 'approved', '', '2026-01-01T00:00:00Z');
  assert.deepEqual(c.anchor, { view: 'flow', flow: 'order', scope: 'flow' });
  assert.equal(c.signoff.hash, entryHash(m.flows[0]));
  assert.ok(isSignoff(c));
});

test('status reduces from the history: nothing is Draft, the newest record wins, ties keep store order', () => {
  const m = manifest();
  const store = emptyStore();
  assert.equal(signoffOf(store, m, 'screen', 'menu').status, 'draft');
  assert.equal(signoffOf(store, m, 'screen', 'menu').record, null);
  // Added out of order (a sync brings an older one in later): time decides.
  applyOps(store, [
    { op: 'add', comment: rec(m, 'screen', 'menu', 'approved', 'ok', '2026-01-03T00:00:00Z', 'Bo') },
    { op: 'add', comment: rec(m, 'screen', 'menu', 'review', '', '2026-01-01T00:00:00Z') },
    { op: 'add', comment: rec(m, 'screen', 'menu', 'changes', 'bigger button', '2026-01-02T00:00:00Z') },
    { op: 'add', comment: rec(m, 'screen', 'cart', 'changes', 'no', '2026-01-02T00:00:00Z') },
  ]);
  const h = historyOf(store, 'screen', 'menu');
  assert.deepEqual(h.map((x) => x.signoff.status), ['review', 'changes', 'approved']);
  const s = signoffOf(store, m, 'screen', 'menu');
  assert.equal(s.status, 'approved');
  assert.equal(s.by, 'Bo');
  assert.equal(s.note, 'ok');
  assert.equal(s.stale, false);
  assert.equal(s.history.length, 3);
  // Same timestamp: the later one in the store wins.
  const t = '2026-01-05T00:00:00Z';
  applyOps(store, [{ op: 'add', comment: rec(m, 'screen', 'menu', 'review', '', t) }, { op: 'add', comment: rec(m, 'screen', 'menu', 'draft', '', t) }]);
  assert.equal(signoffOf(store, m, 'screen', 'menu').status, 'draft');
  // A flow and a screen with the same id are different things.
  assert.equal(signoffOf(store, m, 'flow', 'menu').status, 'draft');
});

test('an approval goes stale when the manifest entry changes, and clean again when it changes back', () => {
  const m = manifest();
  const store = emptyStore();
  applyOps(store, [{ op: 'add', comment: rec(m, 'flow', 'order', 'approved', '', '2026-01-01T00:00:00Z') }]);
  assert.equal(signoffOf(store, m, 'flow', 'order').shown, 'approved');
  m.flows[0].steps.push({ title: 'Pay' });
  const s = signoffOf(store, m, 'flow', 'order');
  assert.equal(s.status, 'approved');
  assert.equal(s.stale, true);
  assert.equal(s.shown, 'stale');
  m.flows[0].steps.pop();
  assert.equal(signoffOf(store, m, 'flow', 'order').stale, false);
  // Only approvals go stale; no hash given = no check.
  assert.equal(reduceSignoff([{ ...rec(m, 'screen', 'menu', 'review', '', '2026-01-01T00:00:00Z') }], 'other').stale, false);
  assert.equal(reduceSignoff(historyOf(store, 'flow', 'order')).stale, false);
});

test('records round-trip through applyOps, a JSON file and an ops file like any comment (idempotent)', () => {
  const m = manifest();
  const c = rec(m, 'screen', 'cart', 'changes', 'make it orange', '2026-01-01T00:00:00Z');
  c.task = { to: 'agent', status: 'open' };
  const ops = [{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: 'Ana', at: c.created }];
  const store = emptyStore();
  assert.equal(applyOps(store, ops), 2);
  assert.equal(applyOps(store, ops), 0, 'applying the same ops again changes nothing');
  const back = readStore(JSON.stringify(store));
  assert.equal(signoffOf(back, m, 'screen', 'cart').status, 'changes');
  assert.equal(back.comments[0].task.sent, c.created);
  // A shared copy's "Download my comments" file, merged with comments import, is the same ops.
  const file = JSON.parse(JSON.stringify(opsFile(ops)));
  const other = emptyStore();
  applyOps(other, file.ops);
  assert.deepEqual(signoffOf(other, m, 'screen', 'cart').history.map((x) => x.id), [c.id]);
});

test('report and summary count by shown status', () => {
  const m = manifest();
  const store = emptyStore();
  applyOps(store, [
    { op: 'add', comment: rec(m, 'screen', 'menu', 'approved', '', '2026-01-01T00:00:00Z') },
    { op: 'add', comment: rec(m, 'screen', 'cart', 'approved', '', '2026-01-01T00:00:00Z') },
    { op: 'add', comment: rec(m, 'flow', 'order', 'changes', 'x', '2026-01-01T00:00:00Z') },
  ]);
  m.screens[1].path = '#/cart2';
  const r = signoffReport(store, m);
  assert.deepEqual(r.counts.screens, { approved: 1, stale: 1, review: 0, changes: 0, draft: 0 });
  assert.equal(summaryText(r.counts.all), '1 approved · 1 changed since approved · 1 changes requested');
  assert.equal(summaryText({}), 'nothing to review');
});

test('flowstage status prints and --json reports each screen and flow; comments leaves the records out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-signoff-'));
  const m = manifest();
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify(m));
  const store = emptyStore();
  applyOps(store, [
    { op: 'add', comment: rec(m, 'screen', 'menu', 'approved', 'lgtm', '2026-01-01T00:00:00Z') },
    { op: 'add', comment: { id: 'c1', anchor: { view: 'canvas', screen: 'menu', x: 1, y: 1 }, text: 'a real comment', author: 'Bo', created: '2026-01-01T00:00:00Z' } },
  ]);
  fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify(store));
  m.screens[0].title = 'Menu!'; // the approval goes stale
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify(m));
  const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  const j = JSON.parse(spawnSync(process.execPath, [CLI, 'status', dir, '--json'], { encoding: 'utf8', env }).stdout);
  const menu = j.screens.find((x) => x.id === 'menu');
  assert.equal(menu.status, 'approved');
  assert.equal(menu.changedSinceApproved, true);
  assert.equal(menu.by, 'Ana');
  assert.equal(j.flows[0].status, 'draft');
  const text = spawnSync(process.execPath, [CLI, 'status', dir], { encoding: 'utf8', env }).stdout;
  assert.match(text, /Changed since approved/);
  const cj = JSON.parse(spawnSync(process.execPath, [CLI, 'comments', dir, '--json'], { encoding: 'utf8', env }).stdout);
  assert.deepEqual(cj.comments.map((x) => x.id), ['c1']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a published link (share/handler.js) takes a sign-off from a visitor and hands it to the owner\'s sync', async () => {
  // handler.js imports ./comments-core.js (publish copies it beside it): load it from a temp folder the same way.
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-handler-'));
  fs.copyFileSync(path.join(ROOT, 'share', 'preview-meta.js'), path.join(lib, 'preview-meta.js'));
  fs.copyFileSync(path.join(ROOT, 'share', 'handler.js'), path.join(lib, 'handler.js'));
  fs.copyFileSync(path.join(ROOT, 'host', 'comments-core.js'), path.join(lib, 'comments-core.js'));
  fs.writeFileSync(path.join(lib, 'package.json'), '{"type":"module"}');
  const { createHandler, sha256 } = await import(path.join(lib, 'handler.js'));
  const kv = new Map();
  const store = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v), del: async (k) => void kv.delete(k), list: async (p) => [...kv.keys()].filter((k) => k.startsWith(p)) };
  const handle = createHandler({ project: 'T', codeHash: null, ownerHash: await sha256('owner') });
  const m = manifest();
  const c = rec(m, 'flow', 'order', 'approved', 'ship it', '2026-01-01T00:00:00Z', 'Guest');
  const r = await handle(new Request('https://x.test/__fs/comments', { method: 'POST', body: JSON.stringify({ ops: [{ op: 'add', comment: c }] }) }), { store, next: () => new Response('') });
  assert.equal(r.status, 200);
  const sync = await (await handle(new Request('https://x.test/__fs/sync', { headers: { 'x-flowstage-owner': 'owner' } }), { store, next: () => new Response('') })).json();
  const mine = emptyStore();
  for (const x of sync.ops) applyOps(mine, x.ops);
  assert.equal(signoffOf(mine, m, 'flow', 'order').status, 'approved');
  assert.equal(signoffOf(mine, m, 'flow', 'order').by, 'Guest');
  fs.rmSync(lib, { recursive: true, force: true });
});
