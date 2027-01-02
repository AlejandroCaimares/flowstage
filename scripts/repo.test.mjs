// The branch button: reading a real scratch repository, switching and making branches (no network: a folder stands in for GitHub).
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { commitError, createRepo, parseRepoStatus, remoteError, remoteSite, requestUrl } from '../bin/repo.mjs';
import { createAccounts } from '../bin/accounts.mjs';
import { mergeJson } from '../bin/merge.mjs';
import { encodePng } from '../bin/png.mjs';
import { difference, plain, tokenChanges } from '../bin/version-changes.mjs';
import { alignSteps } from '../host/version-board-core.js';
import { ago, branchFor, commitName, fileLabel, headline, looksPrivate, suggestions } from '../host/git-panel-core.js';
import { CLI, startHost } from './smoke-helpers.mjs';

const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** A project in a folder of a repository: main, and "old" from before the project was there. */
function scratch() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-repo-'))), top = path.join(base, 'repo'), dir = path.join(top, 'web');
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  g(top, 'init', '-q', '-b', 'main');
  g(top, 'config', 'user.name', 'Pat'); g(top, 'config', 'user.email', 'pat@example.test');
  fs.writeFileSync(path.join(top, 'README.md'), 'hi\n');
  g(top, 'add', '.'); g(top, 'commit', '-q', '-m', 'first'); g(top, 'branch', 'old');
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify({ name: 'Scratch', app: { serve: 'app' }, screens: [{ id: 'menu', path: '#/' }] }));
  fs.writeFileSync(path.join(dir, 'comments.json'), '{"comments":[]}\n');
  fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<h1>Base</h1>\n');
  g(top, 'add', '.'); g(top, 'commit', '-q', '-m', 'the project');
  return { base, top, dir, done: () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }; // a browser that was just ended may still write there
}

test('git status is read with spaces, renames, conflicts and no commits yet', () => {
  const s = parseRepoStatus(['# branch.oid abc123', '# branch.head feat/a', '# branch.upstream origin/feat/a', '# branch.ab +2 -1',
    '1 .M N... 100644 100644 100644 a a my file.js', '1 A. N... 0 100644 100644 a a new.js', '1 .D N... 100644 100644 0 a a gone.js',
    '2 R. N... 100644 100644 100644 a a R100 to.js', 'from me.js', 'u UU N... 1 1 1 1 a a a both.js', '? extra dir/', ''].join('\0'));
  assert.deepEqual([s.branch, s.sha, s.upstream, s.ahead, s.behind], ['feat/a', 'abc123', 'origin/feat/a', 2, 1]);
  assert.deepEqual(s.files.map((f) => [f.path, f.kind, f.tracked]), [['my file.js', 'changed', true], ['new.js', 'new', true], ['gone.js', 'deleted', true], ['to.js', 'renamed', true], ['both.js', 'conflict', true], ['extra dir/', 'new', false]]);
  assert.equal(s.files[3].from, 'from me.js');
  const none = parseRepoStatus('# branch.oid (initial)\0# branch.head main\0');
  assert.deepEqual([none.sha, none.branch], [null, 'main']);
  assert.equal(parseRepoStatus('# branch.oid abc\0# branch.head (detached)\0').branch, null);
});

test('times are short', () => {
  const now = Date.parse('2027-01-10T00:00:00Z');
  assert.deepEqual(['2027-01-09T23:59:50Z', '2027-01-09T23:55:00Z', '2027-01-09T20:00:00Z', '2027-01-07T00:00:00Z', '2026-12-01T00:00:00Z', 'x'].map((t) => ago(t, now)), ['now', '5m', '4h', '3d', '5w', '']);
});

test('plain words become branch names, and a taken one gets a number', () => {
  assert.deepEqual(['Bigger menu photos', 'Crème brûlée!', 'feat/menu', '--force', '../x', '☕️', ''].map((t) => branchFor(t)), ['bigger-menu-photos', 'creme-brulee', 'feat/menu', 'force', 'x', '', '']);
  assert.equal(branchFor('Calmer checkout', ['calmer-checkout', 'Calmer-checkout-2']), 'calmer-checkout-3');
});

test('what agents finished since the last commit is suggested, newest first', () => {
  const task = (text, at, status = 'done') => ({ text, task: { status, at } });
  const list = [task('Old one', '2027-01-01T08:00:00Z'), task('Calmer, please.\nand more', '2027-01-01T10:00:00Z'), task('Rounder button', '2027-01-01T11:00:00Z'), task('Not yet', '2027-01-01T12:00:00Z', 'working'), { text: 'a comment', resolved: true }];
  assert.deepEqual(suggestions(list, '2027-01-01T09:00:00Z'), ['Rounder button', 'Calmer, please']);
  assert.ok(headline('word '.repeat(40)).length <= 72);
});

test('files have names people know, and ones that look private are spotted', () => {
  const named = (...list) => commitName(list.map(([kind, path]) => ({ kind, path })), 'web');
  assert.deepEqual([named(), named(['changed', 'web/flowstage.json']), named(['new', 'web/app/img/matcha.png']), named(['changed', 'web/app/style.css'], ['new', 'web/app/menu.js']), named(['deleted', 'a.js'], ['deleted', 'b.js'], ['deleted', 'c.js'])],
    ['', 'Update screens and flows', 'Add image matcha.png', 'Update style.css and menu.js', 'Delete a.js and 2 more']);
  assert.deepEqual(['web/flowstage.json', 'web/app/img/matcha.png', 'web/app/style.css', 'flowstage.json'].map((f) => fileLabel(f, 'web')), ['Screens and flows', 'Image: matcha.png', 'style.css', 'flowstage.json']);
  for (const f of ['.env', 'app/.env.local', 'certs/a.pem', 'id_rsa', 'credentials.json', 'service-account-prod.json', '.npmrc']) assert.ok(looksPrivate(f), f);
  for (const f of ['.env.example', 'secrets.css', 'keys.js', 'environment.ts', 'token.json']) assert.ok(!looksPrivate(f), f);
});

test('a commit keeps out what was left out, goes to a new branch when asked, and can be undone until it is pushed', async () => {
  const { top, dir, done } = scratch();
  const repo = createRepo({ dir }), style = path.join(dir, 'app', 'style.css');
  const files = async () => (await repo.state({ full: true })).files.map((f) => f.path);
  try {
    fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<h1>Mine</h1>\n');
    fs.mkdirSync(path.join(dir, 'app', 'img'));
    fs.writeFileSync(path.join(dir, 'app', 'img', 'a [1]*.svg'), 'x'); fs.writeFileSync(path.join(dir, '.env'), 'KEY=1');
    fs.writeFileSync(path.join(top, 'README.md'), 'staged by hand\n'); g(top, 'add', 'README.md');
    assert.deepEqual((await files()).sort(), ['README.md', 'web/.env', 'web/app/img/a [1]*.svg', 'web/app/index.html']);
    const one = await repo.commit({ message: 'Larger photos', files: ['web/app/index.html', 'web/app/img/a [1]*.svg', 'web/not-there'], branch: null });
    assert.deepEqual([one.branch, one.undo, g(top, 'show', '--name-only', '--format=%s', 'HEAD').trim().split('\n').filter(Boolean)], ['main', true, ['Larger photos', 'web/app/img/a [1]*.svg', 'web/app/index.html']]);
    assert.equal(g(top, 'diff', '--cached', '--name-only').trim(), 'README.md', 'what was staged by hand stays staged');
    assert.equal((await repo.state({ full: true })).undo, one.sha);
    await repo.undo(one.sha);
    assert.equal(g(top, 'log', '-1', '--format=%s').trim(), 'the project');
    assert.equal(fs.readFileSync(path.join(dir, 'app', 'index.html'), 'utf8'), '<h1>Mine</h1>\n');
    assert.equal((await files()).length, 4);
    const two = await repo.commit({ message: 'On its own', files: await files(), branch: 'an-idea' });
    assert.deepEqual([two.branch, g(top, 'branch', '--show-current').trim(), await files()], ['an-idea', 'an-idea', []]);
    assert.equal(g(top, 'log', '-1', '--format=%s', 'main').trim(), 'the project');
    // Shared: no way back. Someone else's commit: never offered.
    g(top, 'update-ref', 'refs/remotes/origin/an-idea', 'HEAD');
    await assert.rejects(repo.undo(two.sha), /cannot be undone/);
    fs.writeFileSync(style, 'a'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'by hand');
    assert.equal((await repo.state({ full: true })).undo, null);
    // A deleted and a renamed file.
    fs.rmSync(style); g(top, 'mv', 'README.md', 'READ.md');
    const renamed = await files();
    await repo.commit({ message: 'Tidy', files: renamed });
    assert.deepEqual(await files(), []);
    await assert.rejects(repo.commit({ message: 'x', files: ['web/app/index.html'] }), /Nothing to commit/);
    await assert.rejects(repo.commit({ message: '  ', files: [] }), /few words/);
  } finally { done(); }
});

test('changes can be reviewed before the commit: exactly the chosen files, and nothing that changed since goes in unseen', async () => {
  const { top, dir, done } = scratch();
  try {
    const put = (p, x) => fs.writeFileSync(path.join(top, p), x), rel = path.relative(top, dir), own = (p) => (rel ? `${rel}/${p}` : p);
    put('old name.txt', 'the same words\n'.repeat(9)); put('bye.txt', 'bye\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'start');
    g(top, 'mv', 'old name.txt', 'né.txt'); fs.rmSync(path.join(top, 'bye.txt')); put('new.txt', 'one\n'); put('left.txt', 'not this\n'); put(own('app/index.html'), '<h1>Two</h1>\n'); put(own('comments.json'), '{"comments":[]}');
    const repo = createRepo({ dir }), files = ['né.txt', 'bye.txt', 'new.txt', own('app/index.html')], was = g(top, 'status', '--porcelain');
    const r = await repo.review({ files });
    assert.deepEqual(r.files.map((f) => `${f.kind} ${f.path}`).sort(), ['changed ' + own('app/index.html'), 'deleted bye.txt', 'deleted old name.txt', 'new new.txt', 'new né.txt']);
    assert.deepEqual([g(top, 'status', '--porcelain'), r.trees.before], [was, g(top, 'rev-parse', 'HEAD^{tree}').trim()]);
    put('new.txt', 'two\n');
    await assert.rejects(repo.commit({ message: 'x', files, reviewed: r.trees.after }), /Nothing was committed: new\.txt changed after you opened the review/);
    await assert.rejects(repo.commit({ message: 'x', files, reviewed: 'f'.repeat(40) }), /not open any more/);
    const again = await repo.review({ files });
    await repo.commit({ message: 'Reviewed', files, reviewed: again.trees.after });
    assert.deepEqual([g(top, 'rev-parse', 'HEAD^{tree}').trim(), g(top, 'log', '-1', '--format=%s').trim()], [again.trees.after, 'Reviewed']);
    await assert.rejects(repo.review({ files }), /Nothing to review/);
    fs.rmSync(path.join(dir, 'flowstage.json')); await assert.rejects(repo.review({ files: [own('flowstage.json')] }), /nothing to show/);
  } finally { done(); }
});

test('a commit that git refuses leaves everything as it was, and says why', async () => {
  const { top, dir, done } = scratch();
  const repo = createRepo({ dir });
  try {
    fs.writeFileSync(path.join(top, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "lint: 2 problems" >&2\nexit 1\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'app', 'index.html'), 'x'); fs.writeFileSync(path.join(dir, 'new.txt'), 'x');
    const before = g(top, 'status', '--porcelain');
    await assert.rejects(repo.commit({ message: 'x', files: ['web/app/index.html', 'web/new.txt'], branch: 'idea' }), /Nothing was lost[^]*2 problems/);
    assert.equal(g(top, 'status', '--porcelain'), before);
    assert.deepEqual([g(top, 'branch', '--show-current').trim(), g(top, 'branch', '--list', 'idea')], ['main', '']);
    fs.rmSync(path.join(top, '.git', 'hooks', 'pre-commit'));
    g(top, 'checkout', '-q', '--detach');
    await assert.rejects(repo.commit({ message: 'x', files: ['web/new.txt'] }), /not on a branch/);
    g(top, 'switch', '-q', 'main');
    fs.writeFileSync(path.join(top, '.git', 'MERGE_HEAD'), g(top, 'rev-parse', 'HEAD'));
    await assert.rejects(repo.commit({ message: 'x', files: ['web/new.txt'] }), /middle of a merge/);
    await assert.rejects(createRepo({ dir, busy: () => true }).commit({ message: 'x', files: ['web/new.txt'] }), /still working/);
  } finally { done(); }
  assert.match(commitError('*** Please tell me who you are.'), /name/);
});

test('the very first commit', async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-repo-')));
  try {
    g(base, 'init', '-q', '-b', 'main'); g(base, 'config', 'user.name', 'Pat'); g(base, 'config', 'user.email', 'pat@example.test');
    fs.writeFileSync(path.join(base, 'flowstage.json'), '{}');
    const repo = createRepo({ dir: base }), s = await repo.state({ full: true });
    assert.deepEqual([s.branch, s.sha, s.commits, s.files.length], ['main', null, [], 1]);
    const r = await repo.commit({ message: 'Start', files: ['flowstage.json'] });
    assert.equal(r.undo, false);
    assert.equal((await repo.state({ full: true })).commits[0].subject, 'Start');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('state, a new branch that keeps the changes, and switching only when nothing would be lost', async () => {
  const { top, dir, done } = scratch();
  let busy = false;
  const repo = createRepo({ dir, busy: () => busy });
  try {
    assert.deepEqual(await repo.state(), { repo: true, branch: 'main', sha: g(top, 'rev-parse', '--short=7', 'HEAD').trim(), upstream: null, ahead: 0, behind: 0, changed: 0, push: 0, remote: null, merge: null });
    fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<h1>Mine</h1>\n');
    await repo.create('feat/bigger');
    let s = await repo.state({ full: true });
    assert.deepEqual([s.branch, s.main, s.changed, s.files[0].path], ['feat/bigger', 'main', 1, 'web/app/index.html']);
    assert.equal(s.branches[0].name, 'main');
    await assert.rejects(repo.switchTo('main'), /1 file is not committed/);
    assert.equal(fs.readFileSync(path.join(dir, 'app', 'index.html'), 'utf8'), '<h1>Mine</h1>\n');
    g(top, 'commit', '-qam', 'bigger');
    s = await repo.state({ full: true });
    assert.deepEqual([s.past, s.commits.map((c) => c.subject)], [{ ahead: 1, behind: 0 }, ['bigger', 'the project', 'first']]);
    // Flowstage's own files are not the person's changes, and come along.
    fs.writeFileSync(path.join(dir, 'comments.json'), '{"comments":[1]}\n');
    busy = true;
    await assert.rejects(repo.switchTo('main'), /agent is working/);
    busy = false;
    await repo.switchTo('main');
    assert.equal((await repo.state()).branch, 'main');
    assert.equal(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8'), '{"comments":[1]}\n');
    await assert.rejects(repo.switchTo('old'), /does not have this project/);
    await assert.rejects(repo.switchTo('nope'), /not there any more/);
    for (const bad of ['', '-f', '--orphan', 'a..b', 'a b', 'x.lock', 'a~1']) await assert.rejects(repo.create(bad), /does not allow/, bad);
    await assert.rejects(repo.create('old'), /already exists/);
    g(top, 'worktree', 'add', '-q', path.join(top, '..', 'other'), 'feat/bigger');
    await assert.rejects(repo.switchTo('feat/bigger'), /open in another folder/);
  } finally { done(); }
});

/** Stand-ins for GitHub and GitLab: git@github.com:acme/brew.git is a folder here, reached through a script in place of ssh. */
function fakeGitHub(base, top, lab = false) {
  const bare = path.join(base, 'hub.git'), other = path.join(base, 'lab.git'), ssh = path.join(base, 'ssh.sh');
  for (const x of [bare, other]) g(base, 'init', '-q', '--bare', '-b', 'main', x);
  fs.writeFileSync(ssh, `#!/bin/sh\ncase "$*" in *gitlab*) repo='${other}';; *) repo='${bare}';; esac\nfor last; do :; done\ncase "$last" in *receive-pack*) exec git receive-pack "$repo";; *) exec git upload-pack "$repo";; esac\n`, { mode: 0o755 });
  g(top, 'config', 'core.sshCommand', `'${ssh}'`); g(top, 'config', 'ssh.variant', 'ssh');
  g(top, 'remote', 'add', 'origin', 'git@github.com:acme/brew.git');
  if (lab) g(top, 'remote', 'add', 'lab', 'git@gitlab.com:studio/apps/brew.git');
  return lab ? { bare, other } : bare;
}

test('a remote’s address gives its website, without the sign-in, and a filled-in request', () => {
  const site = (u) => { const x = remoteSite(u); return x && [x.kind, x.base]; };
  assert.deepEqual(site('git@github.com:acme/brew.git'), ['github', 'https://github.com/acme/brew']);
  assert.deepEqual(site('https://pat:s3cret@github.com/acme/brew.git'), ['github', 'https://github.com/acme/brew']);
  assert.deepEqual(site('git@github-work:acme/brew'), ['github', 'https://github.com/acme/brew']);
  assert.deepEqual(site('ssh://git@gitlab.acme.test:2222/design/apps/brew.git'), ['gitlab', 'https://gitlab.acme.test/design/apps/brew']);
  assert.deepEqual(site('https://git.acme.test:8443/a/b.git'), [null, 'https://git.acme.test:8443/a/b']);
  for (const u of ['/srv/brew.git', '../brew.git', 'file:///srv/brew.git', 'C:\\brew', '']) assert.equal(remoteSite(u), null, u);
  const ask = { branch: 'feat/a&b', into: 'main', title: 'Larger "photos" & more', body: '- one\n- two' };
  const gh = new URL(requestUrl(remoteSite('git@github.com:acme/brew.git'), ask)), gl = new URL(requestUrl(remoteSite('git@gitlab.com:acme/brew.git'), ask));
  assert.equal(gh.pathname, '/acme/brew/compare/main...feat%2Fa%26b');
  assert.deepEqual([gh.searchParams.get('title'), gh.searchParams.get('body')], [ask.title, ask.body]);
  assert.equal(gl.pathname, '/acme/brew/-/merge_requests/new');
  assert.deepEqual([gl.searchParams.get('merge_request[source_branch]'), gl.searchParams.get('merge_request[target_branch]')], ['feat/a&b', 'main']);
  assert.match(remoteError('! [remote rejected] main (protected branch hook declined)', 'GitHub'), /new branch/);
  assert.match(remoteError('fatal: could not read Username: terminal prompts disabled', 'GitHub'), /sign in/);
});

test('push, a request, someone else’s commit, and pull', async () => {
  const { base, top, dir, done } = scratch();
  const repo = createRepo({ dir }), page = path.join(dir, 'app', 'index.html');
  try {
    await assert.rejects(repo.push(), /not connected/);
    const bare = fakeGitHub(base, top);
    assert.deepEqual((({ push, remote }) => [push, remote])(await repo.state()), [2, { name: 'origin', kind: 'github', label: 'GitHub', repo: 'acme/brew' }]);
    assert.deepEqual(await repo.push(), { remote: 'origin', label: 'GitHub', kind: 'github', repo: 'acme/brew', branch: 'main', into: null, url: null });
    assert.equal((await repo.state()).push, 0);
    await assert.rejects(repo.push({ request: true }), /new branch first/);
    // A branch that follows main must not be pushed over it.
    g(top, 'switch', '-qc', 'larger-photos', '--track', 'origin/main');
    fs.writeFileSync(page, 'two');
    const c = await repo.commit({ message: 'Larger photos', files: ['web/app/index.html'] });
    const url = new URL((await repo.push({ request: true })).url);
    assert.deepEqual([url.host, url.pathname, url.searchParams.get('title')], ['github.com', '/acme/brew/compare/main...larger-photos', 'Larger photos']);
    assert.deepEqual([g(bare, 'rev-parse', 'larger-photos').trim(), g(bare, 'log', '-1', '--format=%s', 'main').trim()], [c.sha, 'the project']);
    await assert.rejects(repo.undo(c.sha), /was pushed/);
    // Someone else pushes to the same branch.
    const other = path.join(base, 'other');
    g(base, 'clone', '-q', '-b', 'larger-photos', bare, other); g(other, 'config', 'user.name', 'Ana'); g(other, 'config', 'user.email', 'ana@example.test');
    fs.writeFileSync(path.join(other, 'ana.txt'), 'x'); g(other, 'add', '.'); g(other, 'commit', '-qm', 'From Ana'); g(other, 'push', '-q');
    fs.writeFileSync(page, 'three'); await repo.commit({ message: 'Three', files: ['web/app/index.html'] });
    await assert.rejects(repo.push(), /Pull first/);
    assert.equal((await repo.state()).behind, 1);
    await repo.pull();
    assert.ok(fs.existsSync(path.join(top, 'ana.txt')));
    await repo.push();
    // The same lines changed on both sides: nothing happens, and it says where.
    g(other, 'pull', '-q'); fs.writeFileSync(path.join(other, 'web', 'app', 'index.html'), 'ana'); g(other, 'commit', '-qam', 'Ana again'); g(other, 'push', '-q');
    fs.writeFileSync(page, 'mine'); await repo.commit({ message: 'Mine', files: ['web/app/index.html'] });
    const head = g(top, 'rev-parse', 'HEAD');
    assert.equal((await repo.pull()).conflict, true);
    const met = (await repo.state({ full: true })).merge;
    assert.deepEqual([met.of, met.status, met.theirs, met.files], ['pull', 'open', 'larger-photos on GitHub', [{ path: 'web/app/index.html', kind: 'text', how: 'agent' }]]);
    assert.deepEqual([g(top, 'rev-parse', 'HEAD'), g(top, 'status', '--porcelain'), fs.readFileSync(page, 'utf8')], [head, '', 'mine']);
  } finally { done(); }
});

test('GitHub, GitLab and a folder at once: each has its own branches, and each step goes where it says', async () => {
  const { base, top, dir, done } = scratch();
  const repo = createRepo({ dir }), page = path.join(dir, 'app', 'index.html');
  const places = async () => Object.fromEntries((await repo.state({ full: true })).places.map((p) => [p.name, p]));
  try {
    const { bare, other } = fakeGitHub(base, top, true), share = path.join(base, 'share.git');
    g(base, 'init', '-q', '--bare', '-b', 'main', share); g(top, 'remote', 'add', 'drive', share);
    g(top, 'remote', 'add', 'odd', 'ftp://pat:s3cret@files.example.test/brew'); // an address nobody can show safely
    let at = await places();
    assert.deepEqual(Object.values(at).map((p) => [p.name, p.label, p.kind]).sort(), [['drive', 'Folder', 'folder'], ['lab', 'GitLab', 'gitlab'], ['odd', 'odd', null], ['origin', 'GitHub', 'github']]);
    assert.deepEqual([at.lab.repo, at.origin.repo, at.drive.repo, at.odd.repo], ['studio/apps/brew', 'acme/brew', share, '']);
    assert.doesNotMatch(JSON.stringify(await repo.state({ full: true })), /s3cret/);
    await repo.push({ remote: 'origin' }); await repo.push({ remote: 'lab' });
    await repo.create('larger-photos'); fs.writeFileSync(page, 'two');
    await repo.commit({ message: 'Larger photos', files: ['web/app/index.html'] });
    // Only GitLab gets it, and GitHub still waits.
    await repo.push({ remote: 'lab' });
    at = await places();
    assert.deepEqual([[at.lab.there, at.lab.push, at.lab.ahead], [at.origin.there, at.origin.push, at.origin.ahead]], [[true, 0, 1], [false, 1, 1]]);
    assert.deepEqual([at.lab.branches.map((b) => b.name), at.origin.branches.map((b) => b.name)], [['main', 'larger-photos'], ['main']]);
    assert.deepEqual((await repo.state({ full: true })).commits[0].on, ['GitLab']);
    assert.deepEqual([g(other, 'branch', '--list', 'larger-photos').trim(), g(bare, 'branch', '--list', 'larger-photos').trim()], ['larger-photos', '']);
    // The branch goes on belonging to GitLab after a push to the folder.
    await repo.push({ remote: 'drive' });
    assert.equal(g(top, 'config', 'branch.larger-photos.remote').trim(), 'lab');
    assert.equal(g(share, 'log', '-1', '--format=%s', 'larger-photos').trim(), 'Larger photos');
    // Someone makes a branch on GitHub: seen after a look, and fetched here with one step. A request can go into it.
    const ana = path.join(base, 'ana');
    g(base, 'clone', '-q', bare, ana); g(ana, 'config', 'user.name', 'Ana'); g(ana, 'config', 'user.email', 'ana@example.test');
    g(ana, 'switch', '-qc', 'spring'); g(ana, 'commit', '-q', '--allow-empty', '-m', 'From Ana'); g(ana, 'push', '-q', 'origin', 'spring');
    await repo.fetch({ remote: 'origin' });
    at = await places();
    assert.deepEqual(at.origin.branches.map((b) => b.name), ['main', 'spring']);
    assert.ok(at.origin.checked);
    assert.match((await repo.push({ remote: 'origin', request: true, into: 'spring' })).url, /^https:\/\/github\.com\/acme\/brew\/compare\/spring\.\.\.larger-photos\?/);
    assert.match((await repo.push({ remote: 'lab', request: true })).url, /^https:\/\/gitlab\.com\/studio\/apps\/brew\/-\/merge_requests\/new\?.*target_branch%5D=main/);
    await assert.rejects(repo.push({ remote: 'origin', request: true, into: 'gone' }), /no branch “gone”/);
    await assert.rejects(repo.push({ remote: '--all' }), /not connected any more/);
    await assert.rejects(repo.switchTo('spring'), /not there any more/);
    await repo.switchTo('spring', 'origin');
    assert.deepEqual([g(top, 'branch', '--show-current').trim(), g(top, 'config', 'branch.spring.remote').trim(), g(top, 'log', '-1', '--format=%s').trim()], ['spring', 'origin', 'From Ana']);
    // Deleted there: gone from the list after a look, still safe here.
    g(ana, 'push', '-q', 'origin', '--delete', 'spring');
    await repo.fetch({ remote: 'origin' });
    assert.deepEqual((await places()).origin.branches.map((b) => b.name).sort(), ['larger-photos', 'main']);
    assert.ok(g(top, 'rev-parse', 'spring'));
    // Merging can go into another branch than main, on this computer only.
    await repo.switchTo('larger-photos');
    assert.equal((await repo.merge({ into: 'spring' })).into, 'spring');
    assert.equal(g(top, 'branch', '--show-current').trim(), 'spring');
    await assert.rejects(repo.merge({ into: '--abort' }), /not on this computer/);
  } finally { done(); }
});

test('merge into main here, undo it, and a clash that leaves both branches alone', async () => {
  const { top, dir, done } = scratch();
  const repo = createRepo({ dir }), page = path.join(dir, 'app', 'index.html');
  try {
    await assert.rejects(repo.merge(), /branch you want to merge/);
    await repo.create('idea');
    await assert.rejects(repo.merge(), /is in main already/);
    fs.writeFileSync(page, 'idea'); await repo.commit({ message: 'Idea', files: ['web/app/index.html'] });
    fs.writeFileSync(page, 'not committed');
    await assert.rejects(repo.merge(), /Commit your changes first/);
    fs.writeFileSync(page, 'idea');
    const main = g(top, 'rev-parse', 'main'), m = await repo.merge();
    assert.deepEqual([m.into, g(top, 'branch', '--show-current').trim(), fs.readFileSync(page, 'utf8')], ['main', 'main', 'idea']);
    await repo.undo(m.sha);
    assert.deepEqual([g(top, 'rev-parse', 'main'), g(top, 'branch', '--show-current').trim(), fs.readFileSync(page, 'utf8')], [main, 'idea', 'idea']);
    g(top, 'switch', '-q', 'main'); fs.writeFileSync(page, 'main'); g(top, 'commit', '-qam', 'Main moved'); g(top, 'switch', '-q', 'idea');
    const heads = () => [g(top, 'rev-parse', 'main', 'idea'), g(top, 'branch', '--show-current').trim(), g(top, 'status', '--porcelain')], before = heads();
    assert.equal((await repo.merge()).conflict, true);
    assert.deepEqual(heads(), before);
    await repo.cancelMerge({ id: (await repo.state({ full: true })).merge.id });
    assert.equal((await repo.state()).merge, null);
  } finally { done(); }
});

test('update from main: here or from GitHub, uncommitted work stays, and it can be undone', async () => {
  const { base, top, dir, done } = scratch();
  const repo = createRepo({ dir }), page = path.join(dir, 'app', 'index.html');
  try {
    const bare = fakeGitHub(base, top);
    await repo.push();
    await assert.rejects(repo.update(), /branch you want to update/);
    await repo.create('idea');
    fs.writeFileSync(page, 'idea'); await repo.commit({ message: 'Idea', files: ['web/app/index.html'] });
    await assert.rejects(repo.update({ remote: 'origin' }), /has everything from main already/);
    // Someone else adds to main on GitHub: known after a look.
    const other = path.join(base, 'other');
    g(base, 'clone', '-q', '-b', 'main', bare, other); g(other, 'config', 'user.name', 'Ana'); g(other, 'config', 'user.email', 'ana@example.test');
    fs.writeFileSync(path.join(other, 'ana.txt'), 'x'); g(other, 'add', '.'); g(other, 'commit', '-qm', 'From Ana'); g(other, 'push', '-q');
    await repo.fetch({ remote: 'origin' });
    let s = await repo.state({ full: true });
    assert.deepEqual([s.news, s.places[0].news], [0, 1]);
    const head = g(top, 'rev-parse', 'HEAD').trim();
    fs.writeFileSync(path.join(dir, 'comments.json'), '{"comments":[{"id":"x"}]}\n'); // not committed, and not touched on main
    const r = await repo.update({ remote: 'origin' });
    assert.deepEqual([r.branch, r.main, r.label, r.undo], ['idea', 'main', 'GitHub', true]);
    assert.match(g(top, 'log', '-1', '--format=%s'), /^Merge branch 'main' of GitHub acme\/brew into idea/);
    assert.ok(fs.existsSync(path.join(top, 'ana.txt')));
    s = await repo.state({ full: true });
    assert.deepEqual([s.changed, s.places[0].news, s.undoIs, s.undo], [1, 0, 'merge', r.sha]);
    await repo.undo(r.sha);
    assert.deepEqual([g(top, 'rev-parse', 'HEAD').trim(), g(top, 'branch', '--show-current').trim(), fs.existsSync(path.join(top, 'ana.txt')), /"x"/.test(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8'))], [head, 'idea', false, true]);
    // main on this computer has something GitHub does not.
    g(top, 'checkout', '-q', '--', '.'); g(top, 'switch', '-q', 'main'); fs.writeFileSync(path.join(top, 'here.txt'), 'x'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'Here'); g(top, 'switch', '-q', 'idea');
    assert.equal((await repo.state({ full: true })).news, 1);
    assert.equal((await repo.update()).label, null);
    // A file changed here and there: commit it first.
    g(top, 'switch', '-q', 'main'); fs.writeFileSync(page, 'main'); g(top, 'commit', '-qam', 'Main moved'); g(top, 'switch', '-q', 'idea');
    fs.writeFileSync(page, 'not committed');
    await assert.rejects(repo.update(), /Commit your changes first\. index\.html changed on main too/);
    assert.equal(fs.readFileSync(page, 'utf8'), 'not committed');
  } finally { done(); }
});

test('comments from two branches are merged by what was said, not by line', () => {
  const c = (id, text, replies = []) => ({ id, text, replies }), base = { comments: [c('a', 'one'), c('b', 'two')] };
  const ours = { comments: [c('a', 'one', [{ id: 'r1' }]), c('b', 'two'), c('mine', 'x')] }, theirs = { comments: [c('a', 'one', [{ id: 'r2' }]), c('theirs', 'y')] };
  assert.deepEqual(mergeJson(base, ours, theirs), { comments: [c('a', 'one', [{ id: 'r1' }, { id: 'r2' }]), c('mine', 'x'), c('theirs', 'y')] });
  assert.deepEqual(mergeJson({ comments: [] }, { comments: [c('a', '1')] }, { comments: [c('b', '2')] }).comments.map((x) => x.id), ['a', 'b']);
  assert.deepEqual(mergeJson(base, { comments: [c('a', 'edited'), c('b', 'two')] }, { comments: [c('b', 'two')] }).comments.map((x) => x.text), ['edited', 'two']); // deleted there, edited here: kept
});

test('the same lines on two branches: an agent or the person settles it beside the project, and only the result is committed', async () => {
  const { top, dir, done } = scratch();
  const page = path.join(dir, 'app', 'index.html'), logo = path.join(dir, 'app', 'logo.png'), notes = path.join(dir, 'comments.json'), asked = [];
  let answer = null; // what the agent does in its folder
  const agent = async (cwd, prompt, show) => { asked.push({ cwd, prompt }); let end; const halt = new Promise((r) => { end = () => r({ parts: [], error: 'stopped' }); });
    show([{ type: 'step', label: 'Reading' }]);
    return { name: 'Claude', stop: end, turn: Promise.race([halt, Promise.resolve().then(() => answer(cwd)).then((text) => ({ parts: [{ type: 'text', text }] }))]) }; };
  const repo = createRepo({ dir, agent });
  const merge = async () => (await repo.state({ full: true })).merge;
  const until = async (status) => { for (let i = 0; i < 400; i++) { const m = await merge(); if (m?.status === status) return m; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`never ${status}: ${JSON.stringify(await merge())}`); };
  const snap = () => [g(top, 'rev-parse', 'main', 'idea'), g(top, 'branch', '--show-current'), g(top, 'status', '--porcelain'), fs.readFileSync(page, 'utf8'), fs.existsSync(path.join(top, '.git', 'MERGE_HEAD'))];
  const note = (id) => JSON.stringify({ comments: [{ id, text: id }] }, null, 2) + '\n', all = (m) => g(top, 'add', '-A') + g(top, 'commit', '-qm', m);
  try {
    fs.writeFileSync(logo, Buffer.from([0, 1, 2])); fs.writeFileSync(path.join(dir, 'app', 'old.css'), 'a {}\n'); all('logo'); g(top, 'branch', 'idea');
    fs.writeFileSync(page, '<h1>Main</h1>\n'); fs.writeFileSync(logo, Buffer.from([0, 9, 9])); fs.writeFileSync(notes, note('m')); fs.writeFileSync(path.join(dir, 'app', 'old.css'), 'b {}\n'); all('Shorter heading');
    g(top, 'switch', '-q', 'idea');
    fs.writeFileSync(page, '<h1>Idea</h1>\n'); fs.writeFileSync(logo, Buffer.from([0, 5, 5])); fs.writeFileSync(notes, note('i')); fs.rmSync(path.join(dir, 'app', 'old.css')); all('Friendlier heading');
    const before = snap();
    assert.deepEqual(await repo.update(), { branch: 'idea', main: 'main', label: null, conflict: true });
    let m = await merge();
    assert.deepEqual(m.files.map((f) => [f.path, f.kind, f.how]), [['web/app/index.html', 'text', 'agent'], ['web/app/logo.png', 'file', 'ours'], ['web/app/old.css', 'deleted-here', 'theirs'], ['web/comments.json', 'text', 'both']]);
    await assert.rejects(repo.solve({ id: m.id, how: { 'web/app/logo.png': 'agent' } }), /Choose what to keep/);
    // It leaves the markers in, twice: refused, and nothing changed.
    answer = () => 'Done.';
    await repo.solve({ id: m.id });
    m = await until('error');
    assert.match(m.error, /Claude did not finish: web\/app\/index\.html still shows both versions/);
    assert.equal(asked.length, 2);
    assert.match(asked[0].prompt, /on idea: Friendlier heading\n  on main: Shorter heading/);
    assert.deepEqual(snap(), before);
    // Stopped halfway: the same choice again.
    answer = () => new Promise(() => {});
    await repo.solve({ id: m.id });
    await until('working');
    await assert.rejects(repo.commit({ message: 'x', files: [] }), /still working/);
    await repo.stopSolving({ id: m.id });
    await until('open');
    // Both in; another file had to follow, and is part of it. What it adds by itself is not.
    answer = (cwd) => { assert.match(fs.readFileSync(path.join(cwd, 'web/app/index.html'), 'utf8'), /<<<<<<< [^]*\|\|\|\|\|\|\|[^]*=======[^]*>>>>>>>/); fs.writeFileSync(path.join(cwd, 'web/app/index.html'), '<h1>Main idea</h1>\n'); fs.writeFileSync(path.join(cwd, 'README.md'), 'hi there\n'); fs.writeFileSync(path.join(cwd, 'junk.txt'), 'x'); return 'Both headings are in.'; };
    await repo.solve({ id: m.id, how: { 'web/app/logo.png': 'theirs' } });
    m = await until('ready');
    assert.equal(m.text, 'Both headings are in.');
    assert.match(m.diff, /\+<h1>Main idea/); assert.match(m.diff, /\+hi there/);
    assert.deepEqual(snap(), before);
    const r = await repo.finishMerge({ id: m.id });
    assert.deepEqual([r.of, r.branch, r.main], ['update', 'idea', 'main']);
    assert.deepEqual([fs.readFileSync(page, 'utf8'), [...fs.readFileSync(logo)], JSON.parse(fs.readFileSync(notes, 'utf8')).comments.map((c) => c.id), fs.readFileSync(path.join(dir, 'app', 'old.css'), 'utf8'), fs.readFileSync(path.join(top, 'README.md'), 'utf8')],
      ['<h1>Main idea</h1>\n', [0, 9, 9], ['i', 'm'], 'b {}\n', 'hi there\n']);
    assert.deepEqual([g(top, 'status', '--porcelain'), g(top, 'rev-list', '--parents', '-1', 'HEAD').trim().split(' ').length, await merge(), g(top, 'ls-files', 'junk.txt')], ['', 3, null, '']);
    assert.ok(!fs.existsSync(asked[0].cwd));
    await repo.undo(r.sha);
    assert.deepEqual(snap(), before);
    // Without an agent: one side for each file. Into main this time, and back again with Undo.
    await repo.merge();
    m = await merge();
    await repo.solve({ id: m.id, how: { 'web/app/index.html': 'theirs' } });
    await until('ready');
    // Changed here since: refused, the change stays, and the person is where they were.
    fs.writeFileSync(page, 'newer');
    await assert.rejects(repo.finishMerge({ id: m.id }), /Commit your changes first/);
    assert.equal(fs.readFileSync(page, 'utf8'), 'newer'); fs.writeFileSync(page, '<h1>Idea</h1>\n');
    const into = await repo.finishMerge({ id: m.id });
    assert.deepEqual([into.into, g(top, 'branch', '--show-current').trim(), fs.readFileSync(page, 'utf8')], ['main', 'main', '<h1>Idea</h1>\n']);
    await repo.undo(into.sha);
    assert.deepEqual(snap(), before);
    // A commit in a terminal meanwhile: this merge was for the branch as it was.
    await repo.update(); m = await merge();
    g(top, 'commit', '-q', '--allow-empty', '-m', 'elsewhere');
    assert.equal(await merge(), null);
  } finally { done(); }
});

test('a pull commits only over what was there, and a check that says no leaves no merge behind', async () => {
  const { top, dir, done } = scratch();
  const repo = createRepo({ dir }), page = path.join(dir, 'app', 'index.html');
  try {
    g(top, 'switch', '-qc', 'idea'); fs.writeFileSync(page, 'idea\n'); g(top, 'commit', '-qam', 'Idea');
    g(top, 'switch', '-q', 'main'); fs.writeFileSync(page, 'main\n'); fs.writeFileSync(path.join(top, 'extra.txt'), 'theirs\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'Main'); g(top, 'switch', '-q', 'idea');
    await repo.update();
    const { id } = (await repo.state({ full: true })).merge, head = g(top, 'rev-parse', 'HEAD');
    await repo.solve({ id, how: { 'web/app/index.html': 'theirs' } });
    for (let i = 0; i < 200 && (await repo.state()).merge.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 20));
    const still = () => [g(top, 'rev-parse', 'HEAD'), fs.readFileSync(page, 'utf8'), fs.existsSync(path.join(top, '.git', 'MERGE_HEAD'))];
    fs.writeFileSync(path.join(top, 'extra.txt'), 'mine\n');
    await assert.rejects(repo.finishMerge({ id }), /changed here since/);
    assert.deepEqual([...still(), fs.readFileSync(path.join(top, 'extra.txt'), 'utf8')], [head, 'idea\n', false, 'mine\n']);
    fs.rmSync(path.join(top, 'extra.txt'));
    const hook = path.join(top, '.git', 'hooks', 'pre-commit'); fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\necho no spaces please >&2; exit 1\n', { mode: 0o755 });
    await assert.rejects(repo.finishMerge({ id }), /no spaces please/);
    assert.deepEqual([...still(), g(top, 'status', '--porcelain')], [head, 'idea\n', false, '']);
    fs.rmSync(hook); await repo.finishMerge({ id });
    assert.equal(fs.readFileSync(page, 'utf8'), 'main\n');
  } finally { done(); }
});

test('going back: one commit out, one file back, or the whole project, each a commit that can be undone', async () => {
  const { top, dir, done } = scratch();
  const repo = createRepo({ dir }), app = (f) => path.join(dir, 'app', f), page = app('index.html'), css = app('a.css'), notes = path.join(dir, 'comments.json');
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null), look = () => [read(page), read(css), read(notes), g(top, 'status', '--porcelain')];
  const all = (m) => { g(top, 'add', '-A'); g(top, 'commit', '-qm', m); return g(top, 'rev-parse', 'HEAD').trim(); };
  const lines = (...x) => x.join('\n\n\n\n') + '\n';
  try {
    const first = g(top, 'rev-list', '--max-parents=0', 'HEAD').trim();
    fs.writeFileSync(css, 'a {}\n'); fs.writeFileSync(page, lines('title', 'middle', 'end')); const one = all('One');
    fs.writeFileSync(page, lines('TITLE', 'middle', 'end')); fs.rmSync(css); fs.writeFileSync(app('new.css'), 'n {}\n'); fs.writeFileSync(notes, '{"comments":[{"id":"a"}]}\n'); const two = all('Loud title');
    fs.writeFileSync(page, lines('TITLE', 'middle', 'END')); fs.writeFileSync(path.join(top, 'README.md'), 'outside\n'); const three = all('Loud end');
    const v = await repo.version(two);
    assert.deepEqual(v.files, [{ path: 'web/app/a.css', kind: 'deleted', now: false }, { path: 'web/app/index.html', kind: 'changed', now: false }, { path: 'web/app/new.css', kind: 'new', now: true }]);
    assert.deepEqual([v.subject, v.before, v.after, v.current, v.here, v.joined, v.first, v.notes], ['Loud title', one, two, false, true, false, false, true]);
    assert.deepEqual([(await repo.version(three)).current, (await repo.version(first)).here], [true, false]);
    for (const bad of ['HEAD', '--all', 'f'.repeat(40), undefined]) await assert.rejects(repo.version(bad), /not on this branch/);
    // Out with the title, and the end stays. So do the comments that were in that commit, and what is staged for another file.
    const now = look(); fs.writeFileSync(path.join(top, 'README.md'), 'mine\n'); g(top, 'add', 'README.md');
    const r = await repo.revert({ sha: two });
    assert.deepEqual(look(), [lines('title', 'middle', 'END'), 'a {}\n', now[2], 'M  README.md\n']);
    assert.deepEqual([fs.existsSync(app('new.css')), g(top, 'log', '-1', '--format=%B').trim(), g(top, 'show', '--format=', '--name-only', 'HEAD').trim().split('\n')], [false, `Revert "Loud title"\n\nThis reverts commit ${two}.`, ['web/app/a.css', 'web/app/index.html', 'web/app/new.css']]);
    assert.equal((await repo.state({ full: true })).undoIs, 'revert');
    await assert.rejects(repo.revert({ sha: two }), /nothing left of this commit/);
    await repo.undo(r.sha);
    assert.deepEqual([g(top, 'rev-parse', 'HEAD').trim(), fs.existsSync(app('new.css')), g(top, 'status', '--porcelain')], [three, true, ' M README.md\n']);
    g(top, 'reset', '-q', '--hard'); assert.deepEqual(look(), now);
    // One file: as it was in that commit, or before it when that commit deleted it.
    await assert.rejects(repo.restore({ sha: two, path: 'web/app/new.css' }), /like that already/);
    await assert.rejects(repo.restore({ sha: two, path: 'web/comments.json' }), /not in this version/);
    await assert.rejects(repo.restore({ sha: two, path: '../x' }));
    const back = await repo.restore({ sha: two, path: 'web/app/a.css' });
    assert.deepEqual([back.file, read(css), read(page), g(top, 'log', '-1', '--format=%s').trim()], ['a.css', 'a {}\n', now[0], 'Restore a.css from "Loud title"']);
    await repo.undo(back.sha); assert.deepEqual(look(), now);
    // The whole project, but not the rest of the repository, and not the comments.
    await repo.restore({ sha: one });
    assert.deepEqual([...look(), fs.existsSync(app('new.css')), read(path.join(top, 'README.md'))], [lines('title', 'middle', 'end'), 'a {}\n', now[2], '', false, 'outside\n']);
    assert.equal((await repo.version(one)).current, true);
    await assert.rejects(repo.restore({ sha: one }), /like that already/);
    await assert.rejects(repo.restore({ sha: first }), /not there yet/);
    await assert.rejects(repo.revert({ sha: first }), /nothing before it/);
    await repo.undo(g(top, 'rev-parse', 'HEAD').trim());
    // Work that is not committed is never written over, also a new file nobody added yet.
    fs.writeFileSync(page, 'mine'); await assert.rejects(repo.revert({ sha: two }), /Commit your changes first: index\.html/); assert.equal(read(page), 'mine'); g(top, 'checkout', '-q', '--', '.');
    fs.writeFileSync(css, 'mine'); await assert.rejects(repo.restore({ sha: one }), /Commit your changes first: a\.css/); assert.equal(read(css), 'mine'); fs.rmSync(css);
    // A check that says no: everything is as it was.
    const hook = path.join(top, '.git', 'hooks', 'pre-commit'); fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\necho not today >&2; exit 1\n', { mode: 0o755 });
    await assert.rejects(repo.restore({ sha: one }), /not today/);
    assert.deepEqual([g(top, 'rev-parse', 'HEAD').trim(), look()], [three, now]); fs.rmSync(hook);
    // Two branches joined: not one commit to take out.
    g(top, 'switch', '-qc', 'side', one); g(top, 'commit', '-q', '--allow-empty', '-m', 'side'); g(top, 'switch', '-q', 'main'); g(top, 'merge', '-q', '--no-edit', 'side');
    await assert.rejects(repo.revert({ sha: g(top, 'rev-parse', 'HEAD').trim() }), /joined two branches/);
  } finally { done(); }
});

test('a few faint pixels are no change; a clear one, or a faint one everywhere, is', () => {
  const shot = (n, by) => { const pixels = new Uint8ClampedArray(200 * 200 * 4).fill(200); for (let i = 0; i < n; i++) pixels[i * 4] += by; return Buffer.from(encodePng({ width: 200, height: 200, pixels })); };
  const now = shot(0, 0);
  assert.deepEqual([[0, 0], [15, 12], [1, 60], [40000, 3]].map(([n, by]) => difference(now, shot(n, by))), [null, null, [{ x: 0, y: 0, w: 0.04, h: 0.04 }], []]);
  // When nothing on the screen says that it changed: the grain of blurred glass is none, a small mark or another shade is.
  assert.deepEqual([[40000, 2], [200, 12], [40, 30], [3, 55], [8, 100], [80, 40], [40000, 6]].map(([n, by]) => plain(now, shot(n, -by))), [false, false, false, false, true, true, true]);
  const bar = (top, high) => { const pixels = new Uint8ClampedArray(200 * 200 * 4).fill(255); for (let i = top * 200; i < (top + high) * 200; i++) pixels.set([0, 0, 0], i * 4); return Buffer.from(encodePng({ width: 200, height: 200, pixels })); };
  assert.deepEqual([bar(22, 9), bar(24, 9), bar(20, 12)].map((b) => plain(bar(20, 9), b)), [false, true, true], 'a little lower is none, further or larger is');
});

test('tokens are compared by value in each mode, and one in a file and in the CSS is told once', () => {
  const t = (path, modes, more = {}) => ({ path, type: 'color', value: Object.values(modes)[0], modes, brand: '', css: false, ...more });
  const was = [t('color.accent', { light: '#111', dark: '#111' }), t('color.bg', { light: '#fff', dark: '#000' }), t('space.sm', { light: '4px' }, { type: 'dimension' }), t('color-accent', { default: '#111' }, { css: true })];
  const now = [t('color.accent', { light: '#222', dark: '#222' }), t('color.bg', { light: '#fff', dark: '#010101' }), t('color.new', { light: 'red' }), t('color-accent', { default: '#222' }, { css: true })];
  assert.deepEqual(tokenChanges(was, now).map((x) => [x.path, x.section, x.is, x.values]), [
    ['color.accent', 'color', 'changed', [{ modes: ['light', 'dark'], every: true, before: '#111', after: '#222' }]],
    ['color.bg', 'color', 'changed', [{ modes: ['dark'], every: false, before: '#000', after: '#010101' }]],
    ['color.new', 'color', 'new', [{ modes: ['light'], every: true, before: undefined, after: 'red' }]],
    ['space.sm', 'spacing', 'gone', [{ modes: ['light'], every: true, before: '4px', after: undefined }]]]);
});

test('the steps of a flow line up when one is put in, taken out or renamed', () => {
  const s = (title, tap) => ({ step: { title, ...(tap && { do: { tap } }) } }), row = (a, b) => alignSteps(a, b).map((p) => p.map((x) => x?.step.title ?? null));
  assert.deepEqual(row([s('Open'), s('Pick', 'latte'), s('Pay', 'pay')], [s('Open'), s('Choose', 'latte'), s('Tip'), s('Pay', 'pay')]), [['Open', 'Open'], ['Pick', 'Choose'], [null, 'Tip'], ['Pay', 'Pay']]);
  assert.deepEqual(row([s('A'), s('B')], [s('B')]), [['A', null], ['B', 'B']]);
  assert.deepEqual(row([], [s('A')]), [[null, 'A']]);
});

test('taking out a commit that later ones built on: an agent sorts it out in a copy first', async () => {
  const { top, dir, done } = scratch(), page = path.join(dir, 'app', 'index.html');
  let asked = '';
  const repo = createRepo({ dir, agent: async (cwd, prompt) => { asked = prompt; fs.writeFileSync(path.join(cwd, 'web/app/index.html'), '<h1 class="big">Base</h1>\n'); return { name: 'Claude', stop() {}, turn: Promise.resolve({ parts: [{ type: 'text', text: 'The words are back, the size stays.' }] }) }; } });
  const merge = async () => (await repo.state({ full: true })).merge;
  try {
    fs.writeFileSync(page, '<h1>Hello</h1>\n'); g(top, 'commit', '-qam', 'Say hello'); const sha = g(top, 'rev-parse', 'HEAD').trim();
    fs.writeFileSync(page, '<h1 class="big">Hello</h1>\n'); g(top, 'commit', '-qam', 'Bigger'); const head = g(top, 'rev-parse', 'HEAD').trim();
    assert.deepEqual(await repo.revert({ sha }), { conflict: true });
    let m = await merge();
    assert.deepEqual([m.of, m.subject, m.files.map((f) => f.how)], ['revert', 'Say hello', ['agent']]);
    await assert.rejects(repo.restore({ sha }), /Finish or cancel/);
    await repo.solve({ id: m.id });
    for (let i = 0; i < 200 && (m = await merge()).status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 20));
    assert.match(asked, /"Say hello", is being taken out[^]*changed since by: Bigger/);
    assert.deepEqual([m.trees.before, fs.readFileSync(page, 'utf8')], [head, '<h1 class="big">Hello</h1>\n']);
    const r = await repo.finishMerge({ id: m.id });
    assert.deepEqual([r.of, r.subject, fs.readFileSync(page, 'utf8'), g(top, 'rev-list', '--parents', '-1', 'HEAD').trim().split(' ').length, g(top, 'log', '-1', '--format=%s').trim()], ['revert', 'Say hello', '<h1 class="big">Base</h1>\n', 2, 'Revert "Say hello"']);
    await repo.undo(r.sha);
    assert.equal(g(top, 'rev-parse', 'HEAD').trim(), head);
  } finally { done(); }
});

test('in the browser: a flow in two versions at once, together and one alone, with steps and flows that came or went', async (t) => {
  const { top, dir, base, done } = scratch(), plan = path.join(dir, 'flowstage.json'), page = path.join(dir, 'app', 'index.html');
  const steps = (...list) => list.map((x) => ({ title: x, do: { tap: x.toLowerCase() }, hold: 60 })), flow = (id, title, ...list) => ({ id, title, steps: steps(...list) });
  const write = (flows) => fs.writeFileSync(plan, JSON.stringify({ name: 'Scratch', app: { serve: 'app', start: '#/' }, screens: [{ id: 'menu', title: 'Menu', path: '#/' }], flowDefaults: { hold: 60 }, flows }));
  const app = (word) => `<body>${['one', 'two', 'three'].map((x) => `<button data-fs="${x}" onclick="said.textContent += ' ${x}'">${x}</button>`).join('')}<p>${word}<span id="said"></span></p>\n`;
  fs.writeFileSync(path.join(top, '.gitignore'), '.flowstage/\n'); fs.writeFileSync(page, app('Old')); write([flow('order', 'Order', 'One', 'Three'), flow('gone', 'Was here', 'One')]); g(top, 'add', '.'); g(top, 'commit', '-qm', 'Short flow');
  fs.writeFileSync(page, app('New')); write([flow('order', 'Order', 'One', 'Two', 'Three'), flow('fresh', 'Came in', 'Two')]); g(top, 'commit', '-qam', 'Longer flow');
  const tmp = path.join(base, 'tmp'), was = process.env.TMPDIR; fs.mkdirSync(tmp); process.env.TMPDIR = tmp;
  let host; try { host = await startHost(dir); } finally { if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was; }
  const { srv, url } = host;
  try {
    const sha = g(top, 'rev-parse', 'HEAD').trim();
    assert.equal((await fetch(`${url}/__fs/git/live?to=${sha}`, { headers: { Origin: 'https://evil.example', Connection: 'close' } })).status, 403);
    assert.equal((await fetch(`${url}/__fs/git/live?to=${sha}`, { headers: { Connection: 'close' } })).status, 404); // nobody opened it
    const exercise = async () => {
      const until = async (what, fn) => { for (const end = Date.now() + 30000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 30)); } throw new Error('never: ' + what + ' — ' + document.querySelector('.vp')?.textContent); };
      const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`), text = (s) => $(s)?.textContent || '', rows = () => [...document.querySelectorAll('.vp-bar .pl-seg')].map((x) => x.classList[1]).join(), side = (k) => text(`.vp-side[data-side="${k}"] header`);
      const calm = () => !$('.vp-note .git-spin'), at = (b, a) => () => calm() && side('before').includes(b) && side('after').includes(a);
      try {
        (await until('the button', () => fs('git'))).click(); (await until('commits', () => fs('git-tab-commits'))).click(); (await until('the commit', () => [...document.querySelectorAll('.git-open')].find((x) => x.textContent.includes('Longer flow')))).click();
        (await until('the switch', () => $('.vv-view:not([hidden])') && fs('version-view-play'))).click();
        await until('the start', at('1/3 · Start', '1/4 · Start'));
        if (rows().replaceAll('changed', 'same') !== 'same,same,new,same') return 'rows: ' + rows();
        if (new Set([...document.querySelectorAll('.vp iframe')].map((f) => new URL(f.src).port)).size !== 2) return 'not two apps';
        fs('both-speed-2').click(); fs('both-play').click();
        await until('the new step', () => /No such step yet/.test(text('.vp-side[data-side="before"] .vp-note:not([hidden])')) && side('after').includes('3/4 · Two'));
        await until('the end', () => at('3/3 · Three', '4/4 · Three')() && text('[data-fs="both-play"]') === 'Replay both');
        // The list beside it follows, and a click on it plays that step.
        const change = (id) => $(`.vv-list [data-change="${id}"]`), current = () => $('.vv-list [aria-current]')?.dataset.change;
        await until('the new step in the list', () => /Two.*New/.test(change('order/2')?.textContent));
        change('order/2').click(); await until('that step', () => calm() && side('after').includes('3/4 · Two') && current() === 'order/2');
        fs('both-play').click(); await until('the end again', () => text('[data-fs="both-play"]') === 'Replay both');
        // One alone, then both again.
        fs('before-back').click(); await until('one back', at('2/3 · One', '4/4 · Three'));
        if (!/different steps/.test(text('.vp-says'))) return 'says ' + text('.vp-says');
        fs('both-back').click(); await until('both there', () => side('after').includes('3/4 · Two') && calm() && !/different steps/.test(text('.vp-says')));
        fs('before-play').click(); await until('one plays', at('3/3 · Three', '3/4 · Two'));
        // A flow that is only in one of them.
        const pick = fs('both-flow'), names = [...pick.querySelectorAll('optgroup')].map((x) => x.label + ':' + x.textContent).join();
        if (names !== 'Changed:Order,New:Came in,Removed:Was here') return 'flows: ' + names;
        const choose = async (v) => { const s = fs('both-flow'); s.value = v; s.dispatchEvent(new Event('change')); };
        await choose('fresh'); await until('a new flow', () => /This flow is new/.test(text('.vp-side[data-side="before"] .vp-note')) && calm() && side('after').includes('1/2'));
        fs('both-next').click(); await until('its step', () => side('after').includes('2/2 · Two'));
        await choose('gone'); await until('a removed flow', () => /This flow was removed/.test(text('.vp-side[data-side="after"] .vp-note')) && side('before').includes('1/2'));
        await choose('order'); await until('back', at('1/3', '1/4'));
        fs('version-view-canvas').click(); await until('the canvas', () => $('.vp').hidden && fs('version-play')); fs('version-play').click();
        if ($('.vp').hidden) return 'no way back';
        // A step can be played from its closer look, a screen can't; the panel folds away.
        const closer = async (tab) => { fs('version-view-canvas').click(); fs('version-tab-' + tab).click(); (await until('a card of ' + tab, () => $('button.vb-card' + (tab === 'flows' ? '[data-card^="order/"]' : '[data-card="menu"]') + '[data-side="after"]'))).click(); return until('a closer look', () => fs('version-play-step')); };
        if (getComputedStyle(await closer('screens')).display !== 'none') return 'a screen has a step to play';
        fs('version-big-close').click(); (await closer('flows')).click(); await until('the step is played', () => !$('.vp').hidden && !$('.vv-big'));
        fs('version-fold').click(); if ($('.vv-side h2').offsetHeight) return 'the panel did not fold';
        $('.vp').closest('dialog').querySelector('[data-fs="version-close"]').click(); await until('closed', () => !$('.vp'));
        return 'ok';
      } catch (e) { return e.message; }
    };
    const said = await new Promise((go) => { let out = ''; const c = spawn(process.execPath, [CLI, 'shot', url + '/#/prototype?screen=menu', '--wait', '800', '--eval', '(' + exercise + ')()', '--out', path.join(base, 'x.png')], { timeout: 110000 }); for (const x of [c.stdout, c.stderr]) x.on('data', (d) => { out += d; }); c.on('close', () => go(out)); });
    if (/No Chrome found/.test(said)) return t.skip('needs Chrome');
    assert.match(said, /eval: "ok"/, said);
  } finally { srv.kill('SIGTERM'); await new Promise((r) => srv.once('exit', r)); assert.deepEqual(fs.readdirSync(tmp).filter((x) => x.startsWith('flowstage-version-')), []); done(); }
});

test('in the browser: a commit over the whole window, its changed screens before and after, and back to that version', async (t) => {
  const { top, dir, base, done } = scratch(), page = path.join(dir, 'app', 'index.html');
  fs.writeFileSync(path.join(top, '.gitignore'), '.flowstage/\n');
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify({ name: 'Scratch', app: { serve: 'app' }, screens: [{ id: 'menu', title: 'Menu', path: '#/' }, { id: 'help', title: 'Help', path: 'help.html' }],
    components: { gallery: 'part.html?name={name}', names: ['Tag', 'Clock'] }, flows: [{ id: 'look', title: 'Look around', steps: [{ title: 'Opens the menu' }, { title: 'Waits' }] }] }));
  fs.writeFileSync(path.join(dir, 'app', 'help.html'), '<h1>Help</h1>\n'); fs.writeFileSync(path.join(dir, 'app', 'look.css'), ':root { --tag: #0a0; --gap: 4px }\n');
  fs.writeFileSync(path.join(dir, 'app', 'part.html'), '<link rel="stylesheet" href="look.css"><p id="x"></p><script>const clock = /Clock/.test(location.search); x.textContent = clock ? (new Date().getFullYear() === 2027 && new Date().getMinutes() === 41 && new Date().getDate() === 15 ? "Fixed" : Math.random()) : "Tag"; if (!clock) x.style.background = "var(--tag)"</script>\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'Two screens');
  fs.writeFileSync(page, '<body style="background:#fc0"><h1>Yellow</h1>\n'); fs.writeFileSync(path.join(dir, 'app', 'look.css'), ':root { --tag: #a00; --gap: 4px }\n');
  const plan = path.join(dir, 'flowstage.json'); fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('{"title":"Waits"}', '{"title":"Waits"},{"title":"Leaves"}')); g(top, 'commit', '-qam', 'Yellow menu');
  fs.writeFileSync(page, '<body style="background:#0cf"><h1>Blue</h1>\n'); g(top, 'commit', '-qam', 'Blue menu');
  const tmp = path.join(base, 'tmp'), was = process.env.TMPDIR; fs.mkdirSync(tmp); process.env.TMPDIR = tmp; // its own: another run of this test may have folders like these
  let host; try { host = await startHost(dir); } finally { if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was; }
  const { srv, url } = host;
  try {
    const sha = g(top, 'rev-parse', 'HEAD~1').trim();
    for (const p of [`/__fs/git?commit=${sha}`, `/__fs/git/screens?to=${sha}`, `/__fs/git/screen.png?tree=${sha}&screen=menu`]) assert.equal((await fetch(url + p, { headers: { Origin: 'https://evil.example', Connection: 'close' } })).status, 403);
    assert.equal((await fetch(`${url}/__fs/git/screens?to=${sha}`, { headers: { Connection: 'close' } })).status, 404); // nobody opened it
    const exercise = async () => {
      const until = async (what, fn) => { for (const end = Date.now() + 30000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + what); };
      const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`), text = (s) => $(s)?.textContent || '';
      const row = async (word) => { (await until('the button', () => fs('git'))).click(); (await until('commits', () => fs('git-tab-commits'))).click(); (await until(word, () => [...document.querySelectorAll('.git-open')].find((x) => x.textContent.includes(word)))).click(); };
      try {
        await row('Yellow menu');
        await until('the screens', () => $('.vv')?.dataset.ready === 'true' && $('.vb-card img'));
        if (text('.vv-count') !== '1 screen changed · 1 looks the same') return 'says ' + text('.vv-count');
        // The tag is red now, the clock is no change, and the flow has a step more.
        if (text('.vv-tabs') !== 'Screens1Components1Tokens1Flows1') return 'tabs: ' + text('.vv-tabs') + text('.vb');
        // What changed is listed beside the board. A click goes there.
        const listed = () => [...document.querySelectorAll('.vv-it')].map((b) => b.dataset.change).join();
        if (listed() !== 'menu') return 'list: ' + listed();
        // Also when the board is about to be drawn again: as large as it fits, in the middle of the free room.
        fs('version-tab-components').click(); fs('version-tab-screens').click(); fs('version-change').click();
        const near = (part = 'after') => { const r = $(`.vb-card[data-card="menu"][data-side="${part}"] .cv-flow-pic`).getBoundingClientRect(), v = $('.vb').getBoundingClientRect(); return (r.height > v.height * 0.5 || r.width > v.width * 0.3) && r.left > v.left && r.right < v.right + 1 && r.top > v.top && r.bottom < v.bottom; };
        await until('the board goes to the screen', () => near() && $('.vv-list [aria-current]')?.dataset.change === 'menu');
        await new Promise((r) => setTimeout(r, 600)); if (!near()) return 'the board went back';
        // Under it: what exactly is different.
        const note = () => text('.vv-list li:has([aria-current]) .vv-note');
        if (!/Text“Base”→“Yellow”/.test(note()) || !/Backgroundnone→#ffcc00/.test(note())) return 'note: ' + note();
        // The same screen in the other version, and back.
        fs('version-go-before').click(); await until('the one before', () => near('before') && fs('version-go-before').getAttribute('aria-pressed') === 'true');
        fs('version-go-after').click(); await until('the one after', () => near() && fs('version-go-before').getAttribute('aria-pressed') === 'false');
        fs('version-cause').click();
        if (!/--tag|tag/.test(listed()) || !/#0a0 → #a00/.test(text('.vv-list'))) return 'tokens listed: ' + text('.vv-list');
        await until('the tokens', () => /tag.*#0a0.*#a00/.test(text('.vb')));
        fs('version-change').click(); if (!/Value#0a0→#a00.*Where it showsTag/.test(note())) return 'token: ' + note();
        // From a component to the token behind it.
        fs('version-tab-components').click(); fs('version-change').click();
        if (!/Background#00aa00→#aa0000.*From the token/.test(note())) return 'part: ' + note();
        fs('version-note-token').click(); if (!/--tag|tag/.test(listed()) || !/Value/.test(note())) return 'to the token: ' + listed() + note();
        fs('version-tab-flows').click();
        // The whole flow twice, step above step; the new one has an empty place before.
        const card = (part, id) => $(`.vb-card[data-card="${id}"][data-side="${part}"]`);
        await until('the flow', () => card('after', 'look/2')?.querySelector('img'));
        if (!/Not there yet/.test(card('before', 'look/2').textContent) || card('before', 'look/2').style.left !== card('after', 'look/2').style.left) return 'steps: ' + text('.vb');
        [...document.querySelectorAll('.vv-it')].at(-1).click(); if (!/A new step/.test(note())) return 'step: ' + note();
        if (document.querySelectorAll('.vb-part').length !== 2 || !/Look around/.test(text('.vb-part[data-part="before"]'))) return 'sections: ' + text('.vb');
        fs('version-tab-screens').click();
        // The whole canvas twice: also the screen that stayed the same.
        await until('the canvas', () => document.querySelectorAll('.vb-card img').length === 4);
        if (!card('after', 'menu').classList.contains('differs') || !card('before', 'help').classList.contains('same')) return 'marks: ' + card('after', 'menu').className;
        const board = $('.vb-board'), from = board.style.transform; $('.vv [data-fs="zoom-in"]').click(); if (board.style.transform === from) return 'it does not zoom';
        // The pointer says what a click does, and the closer look says what changed.
        const over = (c) => { const r = c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: r.left + 5, clientY: r.top + 5 })); return $('.vb-hint').hidden ? '' : text('.vb-hint'); };
        if (over(card('after', 'menu')) !== 'See before and after' || over(card('after', 'help')) !== 'No changes' || over($('.vb'))) return 'hint: ' + text('.vb-hint');
        card('after', 'menu').click(); await until('closer', () => fs('version-big-close'));
        if (!/Text“Base”→“Yellow”/.test(text('.vv-said'))) return 'closer: ' + text('.vv-big');
        fs('version-big-close').click(); await until('closed', () => !$('.vv-big'));
        card('after', 'help').click(); await until('closer', () => fs('version-big-close')); if (!$('.vv-said').hidden) return 'nothing changed there: ' + text('.vv-said');
        fs('version-big-close').click();
        const shots = [...document.querySelectorAll('.vb-card[data-card="menu"] img')];
        await until('the pictures', () => shots.length === 2 && shots.every((i) => i.naturalWidth));
        if (!/index\.html.*Restore/.test(text('.vv-files'))) return 'files: ' + text('.vv-files');
        fs('version-restore').click();
        await until('back', () => text('.git-done b') === 'You are back at this version' && !$('.vv'));
        fs('git-undo').click();
        await until('undone', () => !$('.git-done') && /Blue menu/.test(text('.git-quiet')));
        fs('git').click();
        await row('Yellow menu');
        (await until('revert', () => fs('version-revert'))).click(); // blue was built on yellow
        await until('the clash', () => /Later commits changed the same place as “Yellow menu”/.test(text('.git-merge')));
        return 'ok';
      } catch (e) { return e.message + ' | ' + text('.git-panel') + ' | ' + text('.vv'); }
    };
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/prototype?screen=menu', '--wait', '800', '--eval', '(' + exercise + ')()', '--out', path.join(base, 'shot.png')], { encoding: 'utf8', timeout: 100000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
    assert.equal(g(top, 'status', '--porcelain'), '');
  } finally {
    srv.kill(); await new Promise((r) => (srv.exitCode === null ? srv.once('exit', r) : r()));
    assert.deepEqual(fs.readdirSync(tmp).filter((x) => x.startsWith('flowstage-version-')), []); // the old versions' folders go with it
    done();
  }
});

test('no repository, an ignored folder, or a project nobody trusts: no button', async () => {
  const { base, top, dir, done } = scratch();
  try {
    fs.mkdirSync(path.join(base, 'plain')); fs.mkdirSync(path.join(top, 'out'));
    fs.writeFileSync(path.join(top, '.gitignore'), 'out/\n');
    const plain = createRepo({ dir: path.join(base, 'plain') });
    for (const repo of [plain, createRepo({ dir: path.join(top, 'out') }), createRepo({ dir, allowed: async () => false })]) {
      const { setup, ...state } = await repo.state();
      assert.deepEqual(state, { repo: false });
      assert.equal(!!setup, repo === plain);
      await assert.rejects(repo.create('x'), /not in a git repository/);
      if (!setup) await assert.rejects(repo.init(), /cannot get a repository/);
    }
    // The one in no repository at all can get one: nothing is committed by itself.
    fs.writeFileSync(path.join(base, 'plain', 'flowstage.json'), '{}');
    await plain.init();
    const s = await plain.state({ full: true });
    assert.deepEqual([s.repo, s.branch, s.sha, s.files.map((f) => f.path)], [true, 'main', null, ['.gitignore', 'flowstage.json']]);
  } finally { done(); }
});

test('commit, undo, a new branch and a pull request in the browser; a commit in a terminal is noticed; other sites get nothing', async (t) => {
  const { top, dir, base, done } = scratch();
  fs.writeFileSync(path.join(top, '.gitignore'), '.flowstage/\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'ignore'); g(top, 'branch', 'calmer');
  const { bare, other } = fakeGitHub(base, top, true);
  g(top, 'push', '-q', 'origin', 'main'); g(top, 'push', '-q', 'lab', 'main');
  g(top, 'push', '-q', 'lab', 'main:only-on-gitlab');
  const { srv, url, log } = await startHost(dir);
  try {
    for (const method of ['GET', 'POST']) {
      const r = await fetch(url + '/__fs/git', { method, headers: { Origin: 'https://evil.example' }, ...(method === 'POST' && { body: '{"action":"create","name":"evil"}' }) });
      assert.equal(r.status, 403);
    }
    fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<h1>Larger</h1>\n'); fs.writeFileSync(path.join(top, '.env'), 'KEY=1');
    const at = new Date(Date.now() + 1000).toISOString();
    await fetch(url + '/__fs/comments', { method: 'POST', body: JSON.stringify({ ops: [{ op: 'add', comment: { id: 't1', anchor: { view: 'canvas', screen: 'menu', x: 1, y: 1 }, text: 'Larger heading.', author: 'Pat', created: at, task: { to: 'agent', status: 'done', at } } }] }) });
    const exercise = async () => {
      const until = async (what, fn) => { for (const end = Date.now() + 15000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + what); };
      const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`), text = (s) => $(s)?.textContent || '';
      const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input')); };
      const key = (k, on = window) => on.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, cancelable: true }));
      try {
        await until('Commit in the bar', () => text('.git-name') === 'main' && text('.git-step') === 'Commit' && text('.git-chip') === '±2');
        // Cmd+S opens it with a description from the finished task; the private file is left out.
        key('s');
        await until('what changed', () => fs('git-text')?.value === 'Larger heading');
        if (!/1 left out/.test(text('.git-files summary'))) return 'the private file was not left out';
        // When it does not work, the panel says why, and keeps the words, until the next step.
        // Without a review it asks first, and no is no: the panel stays as it was.
        fs('git-go').click(); if (!/commit to main without reviewing/.test(text('.git-sure'))) return 'asked: ' + text('.git-sure');
        fs('git-sure-no').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); fs('git-sure-no').click();
        if ($('.git-sure') || !$('.git-panel') || $('.git-done')) return 'no was not no';
        const real = window.fetch;
        fs('git-go').click();
        window.fetch = async () => { window.fetch = real; return new Response(JSON.stringify({ error: 'A check stopped it.' }), { status: 409 }); };
        fs('git-sure').click();
        await until('why not', () => text('.git-wrong') === 'A check stopped it.' && !fs('git-go')?.disabled);
        if (fs('git-text').value !== 'Larger heading' || text('#toasts')) return 'the words went, or it was said twice';
        fs('git-go').click(); (await until('are you sure', () => fs('git-sure'))).click();
        await until('committed', () => text('.git-done b') === 'Committed to main' && !$('.git-wrong'));
        fs('git-undo').click();
        await until('undone, with its words', () => fs('git-text')?.value === 'Larger heading' && !fs('git-go').disabled);
        // Or look at it first, which a second Cmd+S does too, with the words that were typed, and commit from there.
        key('s', fs('git-text'));
        await until('the review', () => $('.vv h2')?.textContent === 'Review your changes' && !$('.git-panel') && fs('git-text').value === 'Larger heading');
        for (let i = 0; i < 3 && !$('.vv-list [data-change="menu"]'); i++) await until('what changed', () => $('.vv-list [data-change="menu"]')).catch((e) => { if (i === 2) throw e; });
        if (/\.env/.test(text('.vv-files')) || !/index\.html/.test(text('.vv-files'))) return 'files: ' + text('.vv-files');
        fs('version-close').click(); await until('back, with the words', () => !$('.vv') && fs('git-text')?.value === 'Larger heading' && fs('git-review') && !fs('git-go').disabled);
        fs('git-review').click(); (await until('the commit there', () => fs('version-commit'))).click();
        await until('committed from the review', () => text('.git-done b') === 'Committed to main');
        fs('git-undo').click();
        await until('undone again', () => fs('git-text')?.value === 'Larger heading' && !fs('git-go').disabled);
        // To a new branch: named after the description, until the person names it.
        fs('git-fork-on').click();
        if (fs('git-fork').value !== 'larger-heading') return 'no name for the branch: ' + fs('git-fork').value;
        type(fs('git-fork'), 'Big & bold');
        fs('git-go').click(); (await until('are you sure', () => fs('git-sure'))).click();
        await until('on the branch', () => text('.git-name') === 'big-bold' && text('.git-done b') === 'Committed to big-bold');
        // The next step is right there: a pull request, on a page of its own.
        let went = null; window.open = () => ({ close() {}, location: { replace(x) { went = x; } } });
        // Every place says which repository it is, and every step where it goes.
        const cards = () => [...document.querySelectorAll('.git-card')].map((c) => c.textContent.replace(/~?\/\S*repo/, 'FOLDER'));
        await until('a card for each place', () => cards().length === 3);
        if (!/This computer.*Merge.*into.*main/.test(cards()[0]) || !/GitHub.*acme\/brew.*1 to push.*Push.*to.*big-boldnew there.*Pull request.*into.*main/.test(cards()[1]) || !/GitLab.*studio\/apps\/brew.*Merge request/.test(cards()[2])) return 'cards: ' + cards().join(' | ');
        fs('git-request-origin').click();
        await until('pushed', () => text('.git-done b') === 'Pull request ready' && !fs('git-step')); // the private file alone asks for nothing
        if (!/big-bold into main, in GitHub acme\/brew/.test(text('.git-done p'))) return 'says ' + text('.git-done p');
        // GitLab is still there to send it to.
        (await until('the other place', () => fs('git-push-lab'))).click();
        await until('pushed there too', () => text('.git-done b') === 'Pushed to GitLab');
        if (went !== 'https://github.com/acme/brew/compare/main...big-bold?expand=1&title=Larger+heading&body=') return 'went to ' + went;
        fs('git-tab-branches').click();
        const groups = [...document.querySelectorAll('.git-place b')].map((b) => b.textContent).join();
        if (groups !== 'This computer,GitHub,GitLab') return 'groups: ' + groups;
        if (![...document.querySelectorAll('.git-row')].some((x) => /only-on-gitlab.*Get/.test(x.textContent))) return 'the branch on GitLab is not listed';
        type(fs('git-q'), 'Calmer colours');
        if (!/calmer-colours/.test(text('.git-make'))) return 'no branch to start';
        fs('git-create').click();
        await until('started', () => text('.git-name') === 'calmer-colours' && !$('.git-panel'));
        return 'ok';
      } catch (e) { return e.message + ' | ' + document.querySelector('#topbar').textContent + ' | ' + text('.git-panel') + ' | ' + text('#toasts'); }
    };
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas', '--wait', '800', '--eval', '(' + exercise + ')()', '--out', path.join(base, 'shot.png')], { encoding: 'utf8', timeout: 90000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
    assert.equal(g(top, 'branch', '--show-current').trim(), 'calmer-colours');
    assert.equal(g(top, 'log', '-1', '--format=%s', 'big-bold').trim(), 'Larger heading');
    assert.equal(g(top, 'log', '-1', '--format=%s', 'main').trim(), 'ignore');
    for (const x of [bare, other]) assert.equal(g(x, 'log', '-1', '--format=%s', 'big-bold').trim(), 'Larger heading');
    assert.doesNotMatch(g(top, 'ls-files'), /\.env/);
    // Going elsewhere with something not committed: committed here first, in one step.
    fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<h1>Calm</h1>\n');
    const leave = async () => {
      const until = async (what, fn) => { for (const end = Date.now() + 15000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + what); };
      const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`);
      try {
        (await until('the button', () => fs('git-step')?.textContent === 'Commit' && fs('git'))).click();
        (await until('branches', () => fs('git-tab-branches'))).click();
        (await until('calmer', () => [...document.querySelectorAll('.git-row')].find((x) => x.textContent.includes('calmer') && !x.textContent.includes('colours')))).click();
        await until('commit first', () => /Commit and switch to calmer/.test(fs('git-go')?.textContent));
        // The description is optional: left empty, it says what changed.
        const says = () => !$('.git-auto').hidden && $('.git-auto').textContent, write = (x) => { fs('git-text').value = x; fs('git-text').dispatchEvent(new Event('input')); };
        if (fs('git-go').disabled || !says().includes('“Update index.html”')) return 'empty: ' + says();
        write('Calm words'); if (says()) return 'still says ' + says();
        write('  ');
        fs('git-go').click(); (await until('are you sure', () => fs('git-sure'))).click();
        await until('there', () => $('.git-name').textContent === 'calmer' && !$('.git-panel'));
        return 'ok';
      } catch (e) { return e.message + ' | ' + $('.git-panel')?.textContent + ' | ' + $('#toasts').textContent; }
    };
    const r2 = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas', '--wait', '800', '--eval', '(' + leave + ')()', '--out', path.join(base, 'shot.png')], { encoding: 'utf8', timeout: 60000 });
    assert.match(r2.stdout + r2.stderr, /eval: "ok"/, r2.stdout + r2.stderr);
    assert.deepEqual([g(top, 'branch', '--show-current').trim(), g(top, 'log', '-1', '--format=%s', 'calmer-colours').trim()], ['calmer', 'Update index.html']);
    // A commit in a terminal is announced to the page.
    // This process stood still for a while: its old connection may be gone. A server that is gone is another matter, and says why.
    const listen = () => fetch(url + '/__fs/events', { headers: { Connection: 'close' } });
    const events = await listen().catch(async (e) => { await new Promise((r) => setTimeout(r, 300)); assert.equal(srv.exitCode ?? srv.signalCode, null, `The server stopped: ${log().slice(-2000)}`); return listen().catch((again) => { throw new Error(`${e.cause?.code || e.message}, then ${again.cause?.code || again.message}\n${log().slice(-2000)}`); }); }), reader = events.body.getReader();
    g(top, 'add', '.'); g(top, 'commit', '-qm', 'from a terminal');
    let heard = '';
    const end = setTimeout(() => reader.cancel(), 10000);
    while (!/event: git/.test(heard)) { const { value, done: over } = await reader.read(); if (over) break; heard += new TextDecoder().decode(value); }
    clearTimeout(end); reader.cancel().catch(() => {});
    assert.match(heard, /event: git/);
  } finally { srv.kill(); done(); }
});

test('in the browser: set up Git, update from main, and Claude merges what both branches changed', async (t) => {
  const { top, dir, base, done } = scratch(), fake = path.join(base, 'claude'), was = process.env.FLOWSTAGE_CLAUDE_BIN, page = path.join(dir, 'app', 'index.html');
  fs.writeFileSync(path.join(top, '.gitignore'), '.flowstage/\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'ignore'); g(top, 'branch', 'idea');
  fs.writeFileSync(page, '<h1>Main</h1>\n'); g(top, 'commit', '-qam', 'Shorter'); g(top, 'switch', '-q', 'idea'); fs.writeFileSync(page, '<h1>Idea</h1>\n'); g(top, 'commit', '-qam', 'Friendlier');
  const args = path.join(base, 'args');
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs');
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
fs.readFileSync(0); fs.writeFileSync(${JSON.stringify(args)}, process.argv.join(' '));
fs.writeFileSync('web/app/index.html', '<h1>Main idea</h1>\\n');
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Both headings are in now.' }] } })); console.log(JSON.stringify({ type: 'result', is_error: false }));
`, { mode: 0o755 });
  const plain = path.join(base, 'plain'); fs.cpSync(dir, plain, { recursive: true });
  process.env.FLOWSTAGE_CLAUDE_BIN = fake;
  // Someone who never used Git: it does not know their name, and may not make one up.
  const noName = path.join(base, 'gitconfig'), config = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
  fs.writeFileSync(noName, '[user]\n\tuseConfigOnly = true\n');
  let host, second;
  try { host = await startHost(dir); Object.assign(process.env, { GIT_CONFIG_GLOBAL: noName, GIT_CONFIG_NOSYSTEM: '1' }); second = await startHost(plain); } finally { for (const [k, v] of Object.entries(config)) if (v === undefined) delete process.env[k]; else process.env[k] = v; if (was === undefined) delete process.env.FLOWSTAGE_CLAUDE_BIN; else process.env.FLOWSTAGE_CLAUDE_BIN = was; }
  const look = (url, fn) => spawnSync(process.execPath, [CLI, 'shot', url, '--wait', '800', '--eval', '(' + fn + ')()', '--out', path.join(base, 'shot.png')], { encoding: 'utf8', timeout: 90000 });
  try {
    await fetch(host.url + '/__fs/chat', { method: 'POST', body: JSON.stringify({ action: 'enable', agent: 'claude' }) });
    const merge = async () => {
      const until = async (what, fn) => { for (const end = Date.now() + 15000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + what); };
      const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`), text = (s) => $(s)?.textContent || '';
      try {
        (await until('the button', () => fs('git'))).click();
        (await until('changes', () => fs('git-tab-changes'))).click();
        const up = await until('update', () => fs('git-update'));
        if (!/Update.*from.*main.*1 new/.test(up.parentNode.textContent)) return 'says ' + up.parentNode.textContent;
        up.click();
        await until('the clash', () => /idea and main changed the same place/.test(text('.git-merge')) && text('.git-step') === 'Conflict');
        if (!/Ask Claude to merge/.test(text('[data-fs="git-merge-solve"]'))) return 'offers ' + text('.git-panel');
        fs('git-merge-solve').click();
        await until('the result', () => text('.git-merge b') === 'Check the merge' && text('.git-step') === 'Check result');
        if (!/Both headings are in now/.test(text('.git-merge')) || !/Main idea/.test(text('.git-diff .add'))) return 'shows ' + text('.git-panel');
        await until('the screen now and after', () => { const x = [...document.querySelectorAll('.git-shots img')]; return x.length === 2 && x.every((i) => i.naturalWidth); });
        fs('git-merge-go').click();
        await until('committed', () => text('.git-done b') === 'Updated from main' && !fs('git-step'));
        return 'ok';
      } catch (e) { return e.message + ' | ' + text('.git-panel') + ' | ' + text('#toasts'); }
    };
    const r = look(host.url + '/#/prototype?screen=menu', merge);
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
    assert.equal(fs.readFileSync(page, 'utf8'), '<h1>Main idea</h1>\n');
    assert.doesNotMatch(fs.readFileSync(args, 'utf8'), /allowedTools/); // it can edit in its copy, and run nothing
    const setUp = async () => {
      const until = async (what, fn) => { for (const end = Date.now() + 15000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + what); };
      const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`);
      try {
        (await until('the button', () => fs('git')?.textContent === 'Set up Git' && fs('git'))).click();
        (await until('the step', () => fs('git-init'))).click();
        await until('the first commit', () => fs('git-text')?.value === 'First version');
        if (!fs('git-go').disabled) return 'did not ask for a name';
        for (const [n, v] of [['git-by', 'Pat Doe'], ['git-email', 'pat@example.test']]) { fs(n).value = v; fs(n).dispatchEvent(new Event('input')); }
        if (fs('git-go').disabled) return 'name and email were not enough';
        fs('git-go').click(); (await until('are you sure', () => fs('git-sure'))).click();
        await until('committed', () => $('.git-done b')?.textContent === 'Committed to main');
        return 'ok';
      } catch (e) { return e.message + ' | ' + $('.git-panel')?.textContent + ' | ' + $('#topbar').textContent; }
    };
    const r2 = look(second.url + '/#/prototype?screen=menu', setUp);
    assert.match(r2.stdout + r2.stderr, /eval: "ok"/, r2.stdout + r2.stderr);
    assert.equal(g(plain, 'log', '--format=%s %an %ae').trim(), 'First version Pat Doe pat@example.test');
  } finally { host.srv.kill(); second.srv.kill(); done(); }
});

/** Stands in for GitHub's own tool: signing in waits for a file, and repositories are kept in another. */
function fakeGh(base, { users = [], repos = [] } = {}) {
  const bin = path.join(base, 'bin'), kept = path.join(base, 'gh.json');
  fs.mkdirSync(bin); fs.writeFileSync(kept, JSON.stringify({ users, repos })); fs.writeFileSync(kept + '.log', '');
  fs.writeFileSync(path.join(bin, 'gh'), `#!${process.execPath}
const fs = require('fs'), kept = ${JSON.stringify(kept)}, a = process.argv.slice(2), s = JSON.parse(fs.readFileSync(kept)), put = (x) => { fs.writeFileSync(kept + process.pid, JSON.stringify(x)); fs.renameSync(kept + process.pid, kept); }, keep = () => put(s);
const say = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x)), is = (...w) => w.every((x, i) => a[i] === x), flag = (f) => a[a.indexOf(f) + 1];
const me = (process.env.GH_TOKEN || '').replace('token-of-', '') || s.users[0];
if (process.env.GITHUB_TOKEN) process.exit(9);
fs.appendFileSync(kept + '.log', a.join(' ') + '\\n');
const full = (r) => ({ ...r, clone_url: r.clone_url || 'https://github.com/' + r.full_name + '.git' });
if (is('auth', 'status')) say({ hosts: s.users.length ? { 'github.com': s.users.map((login, i) => ({ state: 'success', active: !i, login })) } : {} });
else if (is('auth', 'token')) say('token-of-' + flag('--user'));
else if (is('auth', 'switch')) { s.users.sort((x, y) => (y === flag('--user')) - (x === flag('--user'))); keep(); }
else if (is('auth', 'login')) {
  console.error('\\n! First copy your one-time code: AB12-CD34\\nOpen this URL to continue in your web browser: https://github.com/login/device');
  setInterval(() => { if (!fs.existsSync(${JSON.stringify(path.join(base, 'approve'))})) return; const t = JSON.parse(fs.readFileSync(kept)); t.users.unshift(fs.readFileSync(${JSON.stringify(path.join(base, 'approve'))}, 'utf8')); put(t); process.exit(0); }, 50);
} else if (is('api', '--method', 'POST')) {
  const name = a.find((x) => x.startsWith('name=')).slice(5), owner = a[3] === 'user/repos' ? me : a[3].split('/')[1];
  if (s.repos.some((r) => r.full_name === owner + '/' + name)) { say({ message: 'Repository creation failed.', errors: [{ message: 'name already exists on this account' }] }); console.error('gh: HTTP 422'); process.exit(1); }
  const r = { full_name: owner + '/' + name, private: a.includes('private=true'), pushed_at: new Date().toISOString(), permissions: { push: true } }; s.repos.unshift(r); keep(); say(full(r));
} else if (/^user\\/repos/.test(a[1])) say(s.repos.map(full));
else if (/^user\\/orgs/.test(a[1])) say([{ login: 'studio' }]);
else if (/^repos\\//.test(a[1])) { const r = s.repos.find((x) => 'repos/' + x.full_name === a[1]); if (r) say(full(r)); else { console.error('gh: Not Found (HTTP 404)'); process.exit(1); } }
else process.exit(2);
`.replaceAll('\\\\', '\\'), { mode: 0o755 });
  return { bin, log: () => fs.readFileSync(kept + '.log', 'utf8').split('\n'), approve: (name) => fs.writeFileSync(path.join(base, 'approve'), name) };
}
/** https://github.com goes to a folder, through the same stand-in for ssh as above. */
function offline(base, top) { const bare = fakeGitHub(base, top); g(top, 'remote', 'remove', 'origin'); g(top, 'config', 'url.git@github.com:.insteadOf', 'https://github.com/'); return bare; }

test('signing in to GitHub, making a repository and finding one, each as the account that was chosen', async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-gh-'))), repo = (full_name, more = {}) => ({ full_name, private: true, pushed_at: '2027-01-01T00:00:00Z', permissions: { push: true }, ...more });
  const gh = fakeGh(base, { users: ['pat'], repos: [repo('pat/brew'), repo('pat/old', { archived: true }), repo('studio/look', { permissions: { push: false } }), repo('pat/odd', { clone_url: 'https://evil.example/pat/odd.git' })] });
  let told = 0; const at = createAccounts({ folders: [gh.bin], changed: () => told++ }), none = createAccounts({ folders: [] });
  try {
    assert.deepEqual([(await none.state('github')).tool, (await at.state('github')).accounts], [false, ['pat']]);
    await assert.rejects(at.state('constructor'), /GitHub or GitLab/);
    // A second account: a code to type, then it is there. The terminal keeps the one it had.
    await at.signIn('github');
    assert.deepEqual((await at.state('github')).signing, { code: 'AB12-CD34', url: 'https://github.com/login/device' });
    at.stopSignIn('github'); assert.equal((await at.state('github')).signing, null);
    await at.signIn('github'); gh.approve('kim');
    for (let i = 0; i < 100 && !told; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual((await at.state('github')).accounts, ['pat', 'kim']);
    const list = await at.repos('github', 'kim');
    assert.deepEqual([list.owners, list.repos.map((r) => r.repo)], [['kim', 'studio'], ['pat/brew', 'pat/odd']]);
    assert.deepEqual(await at.create('github', 'kim', { name: 'menu' }).then((r) => [r.repo, r.private, r.url]), ['kim/menu', true, 'https://github.com/kim/menu.git']);
    assert.deepEqual(await at.create('github', 'kim', { owner: 'studio', name: 'menu', open: true }).then((r) => [r.repo, r.private]), ['studio/menu', false]);
    await assert.rejects(at.create('github', 'kim', { name: 'menu' }), /already have a repository/);
    await assert.rejects(at.create('github', 'kim', { name: '../x' }), /letters, numbers/);
    await assert.rejects(at.repos('github', 'someone'), /Sign in to GitHub first/);
    await assert.rejects(at.find('github', 'pat', 'pat/nothing'), /no repository with that name/);
    await assert.rejects(at.find('github', 'pat', 'studio/look'), /not push/);
    await assert.rejects(at.find('github', 'pat', 'pat/odd'), /does not know/);
    // What git is told holds no token, and gives the right one when git asks.
    const helper = await at.helper('github', 'kim'), dir = path.join(base, 'git');
    assert.doesNotMatch(helper, /token-of/);
    g(base, 'init', '-q', dir); g(dir, 'config', '--add', 'credential.https://github.com/kim/menu.git.helper', ''); g(dir, 'config', '--add', 'credential.https://github.com/kim/menu.git.helper', helper);
    const ask = (p) => spawnSync('git', ['-c', 'credential.interactive=false', 'credential', 'fill'], { cwd: dir, input: `protocol=https\nhost=github.com\npath=${p}\n\n`, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'false', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).stdout;
    assert.match(ask('kim/menu.git'), /username=kim\npassword=token-of-kim/);
    assert.doesNotMatch(ask('kim/other.git'), /token-of/);
  } finally { at.close(); fs.rmSync(base, { recursive: true, force: true }); }
});

test('connecting a repository: an empty one, one with work of its own, one that is not there; and disconnecting', async () => {
  const { base, top, dir, done } = scratch(), bare = offline(base, top), repo = createRepo({ dir }), url = 'https://github.com/acme/brew.git', config = () => g(top, 'config', '--local', '--list');
  try {
    const before = config();
    assert.deepEqual(await repo.connect({ url, helper: '!echo' }), { remote: 'origin', kind: 'github', label: 'GitHub', repo: 'acme/brew', branch: 'main', main: null, empty: true, apart: false });
    assert.match(config(), /credential\.https:\/\/github\.com\/acme\/brew\.git\.helper=!echo/);
    await assert.rejects(repo.connect({ url: 'git@github.com:Acme/brew' }), /connected already/);
    assert.deepEqual(await repo.disconnect({ remote: 'origin' }), { label: 'GitHub', repo: 'acme/brew' });
    assert.equal(config(), before); // nothing stays behind
    for (const bad of ['', '--upload-pack=x', 'ext::sh -c x', 'not an address', '/no/such/folder']) await assert.rejects(repo.connect({ url: bad }), /not the address/);
    await assert.rejects(repo.connect({ url: 'https://pat:s3cret@github.com/acme/brew' }), /password in it/);
    // Made on the website with a README, which this project has too: a pull puts both together.
    const seed = path.join(base, 'seed'); g(base, 'init', '-q', '-b', 'main', seed); g(seed, 'config', 'user.name', 'Web'); g(seed, 'config', 'user.email', 'web@example.test');
    fs.writeFileSync(path.join(seed, 'LICENSE'), 'MIT\n'); g(seed, 'add', '.'); g(seed, 'commit', '-qm', 'Initial commit'); g(seed, 'push', '-q', bare, 'main');
    assert.deepEqual(await repo.connect({ url }).then((r) => [r.empty, r.apart]), [false, true]);
    await assert.rejects(repo.push({}), /Pull first/);
    const at = await repo.pull({}); assert.equal(at.undo, true);
    assert.ok(fs.existsSync(path.join(top, 'LICENSE')) && fs.existsSync(path.join(dir, 'flowstage.json')));
    await repo.undo(at.sha); assert.ok(!fs.existsSync(path.join(top, 'LICENSE')));
    // The same file in both: nothing is overwritten, the person chooses.
    fs.writeFileSync(path.join(seed, 'README.md'), 'theirs\n'); g(seed, 'add', '.'); g(seed, 'commit', '-qm', 'readme'); g(seed, 'push', '-q', bare, 'main');
    assert.equal((await repo.pull({})).conflict, true);
    assert.equal(fs.readFileSync(path.join(top, 'README.md'), 'utf8'), 'hi\n');
    await repo.cancelMerge({});
    // A folder, next to GitHub; and one that cannot be reached leaves nothing.
    const share = path.join(base, 'share.git'); g(base, 'init', '-q', '--bare', share);
    assert.equal((await repo.connect({ url: share })).remote, 'other');
    const kept = config(); fs.mkdirSync(path.join(base, 'empty'));
    await assert.rejects(repo.connect({ url: path.join(base, 'empty') }), /Could not open it/);
    assert.equal(config(), kept);
  } finally { repo.close(); done(); }
});

test('in the browser: sign in to GitHub, make a repository, push, disconnect, and connect it again from the list', async (t) => {
  const { base, top, dir, done } = scratch(), bare = offline(base, top), gh = fakeGh(base, { repos: [] });
  fs.writeFileSync(path.join(top, '.gitignore'), '.flowstage/\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'ignore');
  const was = process.env.PATH; process.env.PATH = gh.bin + path.delimiter + was;
  let host; try { host = await startHost(dir); } finally { process.env.PATH = was; }
  const { srv, url } = host;
  try {
    for (const method of ['GET', 'POST']) assert.equal((await fetch(url + (method === 'GET' ? '/__fs/git/account?kind=github' : '/__fs/git'), { method, headers: { Origin: 'https://evil.example' }, ...(method === 'POST' && { body: '{"action":"signIn","kind":"github"}' }) })).status, 403);
    const exercise = async (seen) => {
      const until = async (what, fn) => { for (const end = Date.now() + 15000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + what + ' — ' + document.querySelector('.git-panel')?.textContent); };
      const fs = (n) => document.querySelector(`[data-fs="${n}"]`), press = async (n) => (await until(n, () => fs(n) && !fs(n).disabled && fs(n))).click(), says = (x) => until(x, () => document.querySelector('.git-panel')?.textContent.includes(x));
      try {
        await press('git'); await press('git-tab-changes'); await press('connect-github'); await press('connect-sign-in');
        if ((await until('a code', () => fs('connect-code'))).textContent !== 'AB12-CD34') return 'wrong code';
        fetch(seen, { mode: 'no-cors' }).catch(() => {});
        await says('pat'); await until('the name', () => fs('connect-name')?.value === 'scratch');
        if (!/Private/.test(fs('connect-open').selectedOptions[0].textContent)) return 'not private';
        await press('connect-go'); await says('pat/scratch is ready'); await press('git-push-origin'); await says('Pushed to GitHub');
        await press('connections'); await press('disconnect-origin'); await says('Nothing in pat/scratch is deleted'); await press('disconnect-origin');
        await press('connect-github'); await press('connect-have');
        (await until('the list', () => document.querySelector('.git-repos .git-row'))).click();
        await says('Connected to pat/scratch'); await says('Up to date');
        return 'ok';
      } catch (e) { return e.message; }
    };
    // The person says yes on GitHub's own page, once they have seen the code.
    const person = http.createServer((req, res) => { gh.approve('pat'); res.end(); }); await new Promise((go) => person.listen(0, '127.0.0.1', go)); t.after(() => person.close());
    const said = await new Promise((go) => { let out = ''; const c = spawn(process.execPath, [CLI, 'shot', url + '/#/prototype?screen=menu', '--wait', '800', '--eval', '(' + exercise + `)('http://127.0.0.1:${person.address().port}/')`, '--out', path.join(base, 'x.png')], { timeout: 90000 }); for (const x of [c.stdout, c.stderr]) x.on('data', (d) => { out += d; }); c.on('close', () => go(out)); });
    if (/No Chrome found/.test(said)) return t.skip('needs Chrome');
    assert.match(said, /eval: "ok"/, said);
    assert.equal(g(bare, 'log', '-1', '--format=%s', 'main').trim(), 'ignore');
    assert.ok(gh.log().some((x) => x.includes('name=scratch') && x.includes('private=true')));
    assert.doesNotMatch(fs.readFileSync(path.join(top, '.git', 'config'), 'utf8'), /token-of/);
  } finally { srv.kill(); done(); }
});
