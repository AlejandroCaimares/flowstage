import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import { loadStarterKit } from '../bin/starter-kit.mjs';
import { boardHistory, checkBoard } from '../host/board-core.js';
import { insertStarterKit, STARTER_KITS } from '../host/starter-kit-core.js';

const run = promisify(execFile);
const before = { version: 1, pages: [{ id: 'main', name: 'Board', items: [] }] };

for (const kit of STARTER_KITS) test(`${kit.name} inserts, validates and undoes in one step`, async () => {
  const items = await loadStarterKit(kit.id);
  const board = insertStarterKit(before, 'main', items, { x: 0, y: 0 });
  const inserted = board.pages[0].items;
  assert.equal(inserted.length, items.length);
  assert.deepEqual(checkBoard(board, []).errs, []);
  for (const item of inserted) for (const { target } of item.hotspots || []) {
    assert.equal(target.id, 'main');
    assert.ok(inserted.some((candidate) => candidate.id === target.item));
  }
  const history = boardHistory();
  history.record(before);
  assert.equal(history.undo(board), before);
});

test('init --kit writes a valid board and all Common flows assets', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-kit-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const env = { ...process.env, FLOWSTAGE_HOME: path.join(tmp, 'home') };
  const dir = path.join(tmp, 'project');
  await run(process.execPath, ['bin/flowstage.mjs', 'init', dir, '--kit', 'flows'], { env });
  const result = await run(process.execPath, ['bin/flowstage.mjs', 'check', dir], { env });
  assert.doesNotMatch(result.stdout + result.stderr, /Missing board asset/);
  const board = JSON.parse(await fs.readFile(path.join(dir, 'flowstage.board.json'), 'utf8'));
  assert.equal(board.pages[0].items.filter((i) => i.type === 'image').length, 6);
  assert.equal((await fs.readdir(path.join(dir, 'flowstage-assets'))).length, 6);
});
