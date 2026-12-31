// flowstage publish: the deployable folder per host, the access code, saved comments and the live room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLI, EXAMPLE, addOp, run } from './smoke-helpers.mjs';

test('publish --dry-run builds a deployable folder for every host; the link checks the code and saves comments', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-publish-'));
  fs.cpSync(EXAMPLE, dir, { recursive: true, filter: (f) => !/flowstage-export|\.flowstage$/.test(f) });
  const pub = (...a) => spawnSync(process.execPath, [CLI, 'publish', dir, '--dry-run', '--no-pictures', ...a], { encoding: 'utf8' });
  for (const to of ['cloudflare', 'netlify', 'vercel']) assert.equal(pub('--to', to, '--code', 'abc123').status, 0, to);
  assert.notEqual(pub('--to', 'github').status, 0); // an open link must be asked for
  assert.equal(pub('--to', 'github', '--open', '--repo', 'https://github.com/x/y.git').status, 0);
  const work = (to) => path.join(dir, '.flowstage', 'publish', to, 'brew-flowstage');
  assert.ok(fs.existsSync(path.join(work('cloudflare'), 'worker.js')));
  assert.ok(fs.existsSync(path.join(work('cloudflare'), 'lib', 'room.js')));
  assert.match(fs.readFileSync(path.join(work('cloudflare'), 'wrangler.toml'), 'utf8'), /run_worker_first = true[\s\S]*class_name = "Room"/);
  assert.match(fs.readFileSync(path.join(work('cloudflare'), 'site', 'index.html'), 'utf8'), /flowstage-live-room/);
  assert.doesNotMatch(fs.readFileSync(path.join(work('vercel'), 'site', 'index.html'), 'utf8'), /flowstage-live-room/);
  assert.ok(fs.existsSync(path.join(work('netlify'), 'netlify', 'edge-functions', 'flowstage.js')));
  assert.ok(fs.existsSync(path.join(work('vercel'), 'middleware.js')));
  assert.ok(fs.existsSync(path.join(work('github'), 'site', '.nojekyll')));
  assert.match(fs.readFileSync(path.join(work('vercel'), 'site', 'index.html'), 'utf8'), /flowstage-live-comments/);
  assert.doesNotMatch(fs.readFileSync(path.join(work('github'), 'site', 'index.html'), 'utf8'), /flowstage-live-comments/);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, '.flowstage', 'published.json'), 'utf8'));
  assert.equal(rec.sites.cloudflare.code, 'abc123');
  assert.doesNotMatch(fs.readFileSync(path.join(work('cloudflare'), 'lib', 'config.js'), 'utf8'), /abc123|"owner"/); // hashes only
  assert.equal(fs.readFileSync(path.join(dir, '.flowstage', '.gitignore'), 'utf8').trim(), '*');
  // The handler that ships, with storage in memory.
  const { createHandler } = await import(path.join(work('cloudflare'), 'lib', 'handler.js'));
  const cfg = (await import(path.join(work('cloudflare'), 'lib', 'config.js'))).default;
  const mem = new Map();
  const store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v), del: async (k) => void mem.delete(k), list: async (p) => [...mem.keys()].filter((k) => k.startsWith(p)) };
  const handle = createHandler(cfg);
  const call = (u, init) => handle(new Request('https://s.test' + u, init), { store, next: () => new Response('FILE') });
  // Phase E3: the lock page answers 200 at / so link crawlers read the neutral preview tags; it carries no app content,
  // and everything else stays 401 until the code is typed.
  const lock = await call('/');
  assert.equal(lock.status, 200);
  const lockHtml = await lock.text();
  assert.match(lockHtml, /Type the access code/);
  assert.notEqual(lockHtml, 'FILE');
  assert.equal((await call('/app/')).status, 401);
  assert.equal((await call('/__fs/comments')).status, 401);
  const open = await call('/?code=abc123');
  const cookie = open.headers.get('set-cookie').split(';')[0];
  assert.equal(await (await call('/', { headers: { cookie } })).text(), 'FILE');
  const r = await call('/__fs/comments', { method: 'POST', headers: { cookie }, body: JSON.stringify({ ops: [addOp('p1')] }) });
  assert.equal(r.status, 200);
  const sync = await (await call('/__fs/sync', { headers: { 'x-flowstage-owner': rec.sites.cloudflare.owner } })).json();
  assert.equal(sync.ops.length, 1);
  assert.equal((await call('/__fs/sync', { headers: { cookie } })).status, 403);
  // The live room: people see each other join, move and leave; a comment tells everyone.
  const { Room } = await import(path.join(work('cloudflare'), 'lib', 'room.js'));
  const sockets = [];
  const mk = () => { const ws = { got: [], att: null, send(t) { this.got.push(JSON.parse(t)); }, serializeAttachment(a) { this.att = a; }, deserializeAttachment() { return this.att; }, close() {} }; sockets.push(ws); return ws; };
  const room = new Room({ getWebSockets: () => sockets });
  const a = mk(), b = mk();
  room.webSocketMessage(a, JSON.stringify({ t: 'presence', id: 'ana', name: 'Ana', hash: '#/canvas', cursor: { key: 'stage', x: 0.5, y: 0.5 } }));
  assert.equal(b.got.at(-1).p.name, 'Ana');
  assert.equal(room.roster().length, 1);
  room.webSocketMessage(b, JSON.stringify({ t: 'presence', id: 'ben', name: 'Ben' }));
  room.webSocketMessage(b, JSON.stringify({ t: 'presence', id: 'ana', name: 'Impostor' })); // one person per socket
  assert.equal(a.got.at(-1).p.name, 'Ben');
  await room.fetch(new Request('https://room/notify', { method: 'POST' }));
  assert.equal(a.got.at(-1).t, 'comments');
  room.webSocketClose(a);
  assert.deepEqual(b.got.at(-1), { t: 'leave', id: 'ana' });
  fs.rmSync(dir, { recursive: true, force: true });
});
