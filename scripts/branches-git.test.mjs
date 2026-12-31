// Branch-backed iterations against a real scratch git repository (no network, no push).
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createBranches } from '../bin/branches.mjs';

const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();

function scratch() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-b5-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  fs.mkdirSync(path.join(repo, 'app'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'flowstage.json'), JSON.stringify({ app: { serve: 'app' }, screens: [{ id: 'menu', path: '#/' }] }));
  fs.writeFileSync(path.join(repo, 'app', 'index.html'), '<h1>Base</h1>\n');
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'user.email', 't@t'); // Flowstage's own git calls need them too
  g(repo, 'add', '.');
  g(repo, 'commit', '-q', '-m', 'base');
  const api = createBranches({ dir: repo, getManifest: () => JSON.parse(fs.readFileSync(path.join(repo, 'flowstage.json'), 'utf8')), home });
  return { base, repo, home, api };
}
const commitIn = (wt, file, text, msg) => { fs.writeFileSync(path.join(wt, file), text); g(wt, 'add', '.'); g(wt, 'commit', '-q', '-m', msg); };

test('create → edit → merge (fast-forward) → the worktree and branch are gone, the edit is on main', async () => {
  const { base, repo, api } = scratch();
  try {
    const st = await api.create('Menu · Iteration 2');
    assert.equal(st.slug, 'menu-iteration-2');
    assert.equal(st.branch, 'flowstage/menu-iteration-2');
    assert.ok(fs.existsSync(path.join(st.path, 'app', 'index.html')));
    assert.equal(api.appState(st.slug).state, 'ready');
    assert.equal(api.staticRoot(st.slug), path.join(st.path, 'app'));
    commitIn(st.path, 'app/index.html', '<h1>Branch</h1>\n', 'branch heading');
    const s2 = await api.status(st.slug);
    assert.equal(s2.ahead, 1);
    assert.equal(s2.changed, 0);
    assert.match((await api.diff(st.slug)).stat, /index\.html/);
    const r = await api.merge(st.slug);
    assert.deepEqual([r.merged, r.how, r.into], [true, 'fast-forward', 'main']);
    assert.equal(fs.readFileSync(path.join(repo, 'app', 'index.html'), 'utf8'), '<h1>Branch</h1>\n');
    assert.ok(!fs.existsSync(st.path));
    assert.equal(g(repo, 'branch', '--list', 'flowstage/*'), '');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('main moved on: merge makes a merge commit; a conflict leaves everything as it was', async () => {
  const { base, repo, api } = scratch();
  try {
    const a = await api.create('A');
    commitIn(a.path, 'app/a.txt', 'a\n', 'a');
    commitIn(repo, 'app/main.txt', 'm\n', 'main');
    assert.equal((await api.merge(a.slug)).how, 'merge commit');
    const b = await api.create('B');
    commitIn(b.path, 'app/index.html', '<h1>B</h1>\n', 'b');
    commitIn(repo, 'app/index.html', '<h1>Main</h1>\n', 'main heading');
    const head = g(repo, 'rev-parse', 'HEAD');
    await assert.rejects(api.merge(b.slug), (e) => e.status === 409 && e.extra.conflict && /nothing was merged/.test(e.message));
    assert.equal(g(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(g(repo, 'status', '--porcelain'), '');
    assert.ok(fs.existsSync(b.path), 'the branch stays for a manual merge');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a merge git refuses for another reason is not called a conflict', async () => {
  const { base, repo, api } = scratch();
  try {
    const a = await api.create('A');
    commitIn(a.path, 'app/a.txt', 'a\n', 'a');
    commitIn(repo, 'app/main.txt', 'm\n', 'main');
    g(repo, 'config', 'user.name', ''); // git will not sign a merge without a name
    const head = g(repo, 'rev-parse', 'HEAD');
    await assert.rejects(api.merge(a.slug), (e) => e.status === 409 && !e.extra.conflict && /Git said: [\s\S]*(name|identity)/i.test(e.message));
    assert.equal(g(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(g(repo, 'status', '--porcelain'), '');
    assert.ok(fs.existsSync(a.path));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('the board and comments Flowstage writes don\'t block create or merge', async () => {
  const { base, repo, api } = scratch();
  try {
    fs.writeFileSync(path.join(repo, 'flowstage.board.json'), '{"version":1,"pages":[]}');
    g(repo, 'add', '.'); g(repo, 'commit', '-q', '-m', 'board');
    fs.writeFileSync(path.join(repo, 'flowstage.board.json'), '{"version":1,"pages":[{"id":"x"}]}');
    fs.writeFileSync(path.join(repo, 'comments.json'), '{}');
    const st = await api.create('Board edits');
    commitIn(st.path, 'app/index.html', '<h1>B</h1>\n', 'b');
    assert.equal((await api.merge(st.slug)).merged, true);
    assert.match(fs.readFileSync(path.join(repo, 'flowstage.board.json'), 'utf8'), /"x"/, 'the board edit is untouched');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('create refuses on uncommitted changes and never stashes', async () => {
  const { base, repo, api } = scratch();
  try {
    fs.writeFileSync(path.join(repo, 'app', 'index.html'), '<h1>dirty</h1>\n');
    await assert.rejects(api.create('X'), (e) => e.status === 409 && /uncommitted/.test(e.message));
    assert.equal(fs.readFileSync(path.join(repo, 'app', 'index.html'), 'utf8'), '<h1>dirty</h1>\n');
    assert.equal(g(repo, 'stash', 'list'), '');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('drop refuses while dirty or unmerged, works with force, and orphans are listed', async () => {
  const { base, repo, api } = scratch();
  try {
    const d = await api.create('Drop me');
    fs.writeFileSync(path.join(d.path, 'app', 'wip.txt'), 'wip');
    await assert.rejects(api.drop(d.slug), (e) => e.status === 409 && e.extra.dirty === 1);
    commitIn(d.path, 'app/wip.txt', 'wip', 'wip');
    await assert.rejects(api.drop(d.slug), (e) => e.status === 409 && e.extra.unmerged === 1 && e.extra.dirty === 0);
    const board = { pages: [{ id: 'p', branch: { slug: 'something-else' } }] };
    assert.deepEqual((await api.orphaned(board)).map((w) => w.branch), ['flowstage/drop-me']);
    assert.deepEqual(await api.orphaned({ pages: [{ id: 'p', branch: { slug: d.slug } }] }), []);
    assert.deepEqual(await api.drop(d.slug, true), { dropped: true });
    assert.ok(!fs.existsSync(d.path));
    assert.equal(g(repo, 'branch', '--list', 'flowstage/*'), '');
    const clean = await api.create('Clean');
    assert.deepEqual(await api.drop(clean.slug), { dropped: true }, 'nothing to lose: no confirm needed');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('not a git repository: a plain message', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-b5-'));
  try {
    const api = createBranches({ dir: base, getManifest: () => ({ app: { serve: 'app' } }), home: base });
    await assert.rejects(api.create('X'), (e) => e.status === 400 && /git repository/.test(e.message));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
