import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('the example with a history unpacks, and goes back to its start', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-hail-')), dir = path.join(home, 'hail');
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const run = (...more) => execFileSync(process.execPath, ['examples/hail-versions.mjs', dir, ...more], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const git = (...a) => execFileSync('git', ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.test', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const now = () => ({ commits: git('log', '--format=%s', 'main').split('\n').length, branches: git('branch', '--format=%(refname:short)').split('\n'), on: git('branch', '--show-current'), remotes: git('remote'), waiting: git('status', '--short').split('\n').length, diff: git('diff') });
  run('--no-install');
  const start = now();
  assert.deepEqual({ ...start, diff: !!start.diff }, { commits: 6, branches: ['main', 'scheduled-rides'], on: 'main', remotes: '', waiting: 8, diff: true });
  assert.match(start.diff, /Split the fare/);
  assert.throws(() => run('--no-install'), /there already/);
  git('add', '-A'); git('commit', '-q', '-m', 'Split the fare'); git('merge', '-q', '--no-edit', 'scheduled-rides'); // the two go together
  const done = git('rev-parse', 'main');
  run('--reset');
  assert.deepEqual(now(), start);
  assert.ok(git('for-each-ref', '--format=%(objectname)', 'refs/demo/kept').includes(done), 'what was committed is kept');
});
