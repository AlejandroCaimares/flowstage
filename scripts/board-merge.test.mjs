import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { boardChanges, itemVersion, mergeBoardChanges, replayBoardChanges } from '../host/board-merge-core.js';
import { boardEditAccess } from '../bin/board-access-core.mjs';
import { saveBoard, saveBoardChanges } from '../bin/board.mjs';

const note = (id) => ({ id, type: 'sticky', x: 0, y: 0, w: 120, h: 120, text: id });
const start = { version: 1, pages: [{ id: 'main', kind: 'board', name: 'Board', items: [note('a'), note('b')] }] };
function edit(board, id, fields) {
  return { ...board, pages: board.pages.map((page) => ({ ...page, items: page.items.map((item) => item.id === id ? { ...item, ...fields } : item) })) };
}

test('two clients merge changes to different items without losing either write', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-board-merge-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  assert.equal(saveBoard(dir, [], start, null).status, 200);
  const a = edit(start, 'a', { x: 10 });
  const b = edit(start, 'b', { y: 20 });
  assert.equal(saveBoardChanges(dir, [], boardChanges(start, a)).status, 200);
  const result = saveBoardChanges(dir, [], boardChanges(start, b), { guest: true });
  assert.equal(result.status, 200);
  assert.deepEqual(result.board, edit(a, 'b', { y: 20 }));
  const bad = edit(result.board, 'b', { extension: 'unknown' });
  assert.equal(saveBoardChanges(dir, [], boardChanges(result.board, bad), { guest: true }).status, 400);
});

test('a stale write to one item conflicts, then replays fields that still apply', () => {
  const a = edit(start, 'a', { x: 10 });
  const b = edit(start, 'a', { x: 20, text: 'updated' });
  assert.deepEqual(mergeBoardChanges(a, boardChanges(start, b)).conflicts, ['a']);
  assert.deepEqual(replayBoardChanges(start, b, a), { board: edit(a, 'a', { text: 'updated' }), conflicts: ['a'] });
  const b2 = edit(start, 'a', { y: 30 });
  assert.deepEqual(replayBoardChanges(start, b2, a), { board: edit(a, 'a', { y: 30 }), conflicts: [] });
  assert.equal(itemVersion({ a: 1, b: 2 }), itemVersion({ b: 2, a: 1 }));
});

test('edit codes expire on revocation, rotate on reenable and limit claims', () => {
  let time = 0, n = 0;
  const access = boardEditAccess(true, { now: () => time, newCode: () => 'edit-' + ++n });
  const code = access.code();
  assert.equal(access.claim('wrong'), 401);
  assert.equal(access.claim(code), 200);
  for (let i = 0; i < 28; i++) access.claim('wrong');
  assert.equal(access.claim(code), 429);
  time += 60_000;
  assert.equal(access.claim(code), 200);
  access.set(false);
  assert.equal(access.has(code), false);
  access.set(true);
  assert.notEqual(access.code(), code);
});

test('hosted board accepts edit-code guests and refuses view-code and manifest writes', async (t) => {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  try { await once(socket, 'listening'); }
  catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('The sandbox denies localhost listeners.');
    throw error;
  }
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-board-edit-http-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  // This test creates its own initial board. A contributor may already have arranged the example.
  await fs.cp('examples/barista', dir, { recursive: true, filter: (file) => path.basename(file) !== 'flowstage.board.json' });
  assert.equal(saveBoard(dir, [], start, null).status, 200);
  const child = spawn(process.execPath, ['bin/flowstage.mjs', 'dev', dir, '--host', '--key', 'view-only', '--port', String(port), '--no-cover'], {
    stdio: 'ignore', env: { ...process.env, FLOWSTAGE_HOME: path.join(dir, 'home'), FLOWSTAGE_NO_REGISTRY: '1' },
  });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode == null) child.kill(); await exited; });
  const url = `http://localhost:${port}`;
  const call = (route, options) => fetch(url + route, { redirect: 'manual', ...options });
  let config;
  for (let n = 0; n < 50 && !config; n++) {
    if (child.exitCode != null) assert.fail('Host exited');
    try { const reply = await call('/__fs/network'); if (reply.ok) config = await reply.json(); } catch {}
    if (!config) await new Promise((r) => setTimeout(r, 60));
  }
  assert.ok(config?.editCode, 'The host publishes a separate code locally');
  const headers = { 'x-forwarded-for': '192.0.2.11', origin: url };
  const makeGuest = async (query) => {
    const joined = await call('/?' + query, { headers });
    assert.equal(joined.status, 302);
    return { ...headers, cookie: joined.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
  };
  const view = await makeGuest('key=view-only');
  const editorA = await makeGuest('edit=' + encodeURIComponent(config.editCode));
  const editorB = await makeGuest('edit=' + encodeURIComponent(config.editCode));
  const base = (await (await call('/__fs/board')).json()).base;
  const post = (guest, route, body) => call(route, { method: 'POST', headers: guest, body: JSON.stringify(body) });
  const a = boardChanges(start, edit(start, 'a', { x: 10 }));
  const b = boardChanges(start, edit(start, 'b', { y: 20 }));
  assert.equal((await post(view, '/__fs/board', { base, changes: a })).status, 403);
  const writes = await Promise.all([post(editorA, '/__fs/board', { base, changes: a }), post(editorB, '/__fs/board', { base, changes: b })]);
  assert.deepEqual(writes.map((r) => r.status), [200, 200]);
  const stale = await post(editorB, '/__fs/board', { base, changes: a });
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).board, edit(edit(start, 'a', { x: 10 }), 'b', { y: 20 }));
  assert.equal((await post(editorA, '/__fs/tweak-defaults', {})).status, 403);
  assert.equal((await post(editorA, '/__fs/manifest', {})).status, 403);
  assert.equal((await post(editorA, '/__fs/comments', { ops: [{ op: 'edit', id: 'another', text: 'changed' }] })).status, 403);
  assert.equal((await post({ origin: url }, '/__fs/network/edit-access', { enabled: false })).status, 200);
  assert.equal((await post(editorA, '/__fs/board', { base, changes: a })).status, 403);
});

test('the board edit code is saved: reused next time, deleted when turned off, replaced by a new code', () => {
  let stored = null, n = 0;
  const opts = () => ({ newCode: () => 'edit-code-number-' + ++n, saved: stored, save: (code) => { stored = code; } });
  const first = boardEditAccess(true, opts());
  const code = first.code();
  assert.equal(stored, code); // saved when first made
  const next = boardEditAccess(true, opts()); // the next time the project is shared
  assert.equal(next.code(), code);
  assert.ok(next.has(code));
  const fresh = next.rotate();
  assert.notEqual(fresh, code);
  assert.equal(stored, fresh);
  assert.equal(next.has(code), false); // the old link stops working at once
  next.set(false);
  assert.equal(stored, null);
  assert.equal(boardEditAccess(false, opts()).code(), null); // off stays off when not hosting
  assert.equal(boardEditAccess(false, { saved: 'too-short' }).code(), null);
});
