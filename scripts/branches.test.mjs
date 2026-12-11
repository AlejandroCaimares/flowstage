import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { branchName, branchSlug, freeSlug, git, installCommand, isSlug, orphans, parseStatus, parseWorktrees, projectKey, worktreePath } from '../bin/branches-core.mjs';

test('page names become safe branch slugs', () => {
  assert.equal(branchSlug('Board · Iteration 2'), 'board-iteration-2');
  assert.equal(branchSlug('  Crème brûlée!! '), 'creme-brulee');
  assert.equal(branchSlug('--x--y--'), 'x-y');
  assert.equal(branchSlug('../../etc/passwd'), 'etc-passwd');
  assert.equal(branchSlug('-upload-pack=x'), 'upload-pack-x');
  assert.equal(branchSlug(''), 'iteration');
  assert.equal(branchSlug('a'.repeat(80)).length, 40);
  for (const s of ['board-iteration-2', 'x', 'a-b-c']) assert.ok(isSlug(s));
  for (const s of ['', '-x', 'x-', 'a--b', 'A', 'a/b', '../x', 'a b']) assert.ok(!isSlug(s), s);
});

test('free slugs avoid taken ones', () => {
  assert.equal(freeSlug('Menu', new Set(['menu', 'menu-2'])), 'menu-3');
  assert.equal(freeSlug('Menu', new Set()), 'menu');
});

test('branch names refuse anything but a valid slug', () => {
  assert.equal(branchName('menu-2'), 'flowstage/menu-2');
  assert.throws(() => branchName('--upload-pack=x'));
  assert.throws(() => branchName('a/../b'));
});

test('git commands are argument arrays with -- before paths and refs', () => {
  assert.deepEqual(git.worktreeAdd('/w/menu', 'menu'), ['worktree', 'add', '-b', 'flowstage/menu', '--', '/w/menu', 'HEAD']);
  assert.deepEqual(git.worktreeRemove('/w/menu', true), ['worktree', 'remove', '--force', '--', '/w/menu']);
  assert.deepEqual(git.deleteBranch('menu', false), ['branch', '-d', '--', 'flowstage/menu']);
  assert.deepEqual(git.mergeFF('menu'), ['merge', '--ff-only', 'flowstage/menu']);
  assert.deepEqual(git.ahead('menu'), ['rev-list', '--count', 'HEAD..flowstage/menu']);
  assert.ok(git.verify('main').includes('--end-of-options'));
  assert.throws(() => git.merge('-x'));
  for (const cmd of Object.values(git)) {
    const args = cmd.length ? cmd('menu', 'menu') : cmd();
    assert.ok(Array.isArray(args) && args.every((a) => typeof a === 'string'));
  }
});

test('status parsing separates tracked changes from untracked files', () => {
  assert.deepEqual(parseStatus(' M app.js\n?? notes.txt\nA  new.js\n'), { tracked: 2, untracked: 1, clean: false });
  assert.deepEqual(parseStatus('?? x\n'), { tracked: 0, untracked: 1, clean: true });
  assert.deepEqual(parseStatus(''), { tracked: 0, untracked: 0, clean: true });
  // Flowstage's own files don't count; a project in a subfolder passes repo-relative paths.
  const own = ['web/flowstage.board.json', 'web/comments.json', 'web/.flowstage/'];
  assert.deepEqual(parseStatus(' M web/flowstage.board.json\n?? web/.flowstage/shots/a.png\n M web/app.js\n', own), { tracked: 1, untracked: 0, clean: false });
  assert.deepEqual(parseStatus(' M web/flowstage.board.json\nM  web/comments.json\n', own).clean, true);
  assert.equal(parseStatus('R  old.js -> web/flowstage.board.json\n', own).tracked, 0);
});

test('worktree listing and orphans', () => {
  const root = '/home/u/.flowstage/worktrees/p1';
  const list = parseWorktrees(`worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${root}/menu\nHEAD def\nbranch refs/heads/flowstage/menu\n\nworktree ${root}/old\nHEAD 123\nbranch refs/heads/flowstage/old\n\nworktree /elsewhere/x\nbranch refs/heads/flowstage/x\n`);
  assert.equal(list.length, 4);
  assert.deepEqual(orphans(list, root, new Set(['menu'])).map((w) => w.branch), ['flowstage/old']);
});

test('paths and keys', () => {
  assert.equal(worktreePath('/home/u', 'p1', 'menu'), path.join('/home/u', '.flowstage', 'worktrees', 'p1', 'menu'));
  assert.equal(projectKey('/x', 'brew-abc'), 'brew-abc');
  assert.match(projectKey('/x', '../evil'), /^[0-9a-f]{12}$/);
});

test('install step follows the lockfile', () => {
  assert.equal(installCommand(new Set(['index.html'])), null);
  assert.deepEqual(installCommand(new Set(['package.json', 'pnpm-lock.yaml'])), ['pnpm', ['install', '--frozen-lockfile']]);
  assert.deepEqual(installCommand(new Set(['package.json', 'package-lock.json'])), ['npm', ['ci']]);
  assert.deepEqual(installCommand(new Set(['package.json'])), ['npm', ['install']]);
});
