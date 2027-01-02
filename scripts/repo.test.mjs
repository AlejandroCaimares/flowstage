// The branch button: reading a real scratch repository, switching and making branches (no network: a folder stands in for GitHub).
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { commitError, createRepo, parseRepoStatus, remoteError, remoteSite, requestUrl } from '../bin/repo.mjs';
import { ago, branchFor, fileLabel, headline, looksPrivate, suggestions } from '../host/git-panel-core.js';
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
  return { base, top, dir, done: () => fs.rmSync(base, { recursive: true, force: true }) };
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
    assert.deepEqual(await repo.state(), { repo: true, branch: 'main', sha: g(top, 'rev-parse', '--short=7', 'HEAD').trim(), upstream: null, ahead: 0, behind: 0, changed: 0, push: 0, remote: null });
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
    await assert.rejects(repo.pull(), /same lines in web\/app\/index\.html/);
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
    await assert.rejects(repo.merge(), /Both branches changed the same lines/);
    assert.deepEqual(heads(), before);
  } finally { done(); }
});

test('no repository, an ignored folder, or a project nobody trusts: no button', async () => {
  const { base, top, dir, done } = scratch();
  try {
    fs.mkdirSync(path.join(base, 'plain')); fs.mkdirSync(path.join(top, 'out'));
    fs.writeFileSync(path.join(top, '.gitignore'), 'out/\n');
    for (const repo of [createRepo({ dir: path.join(base, 'plain') }), createRepo({ dir: path.join(top, 'out') }), createRepo({ dir, allowed: async () => false })]) {
      assert.deepEqual(await repo.state(), { repo: false });
      await assert.rejects(repo.create('x'), /not in a git repository/);
    }
  } finally { done(); }
});

test('commit, undo, a new branch and a pull request in the browser; a commit in a terminal is noticed; other sites get nothing', async (t) => {
  const { top, dir, base, done } = scratch();
  fs.writeFileSync(path.join(top, '.gitignore'), '.flowstage/\n'); g(top, 'add', '.'); g(top, 'commit', '-qm', 'ignore'); g(top, 'branch', 'calmer');
  const { bare, other } = fakeGitHub(base, top, true);
  g(top, 'push', '-q', 'origin', 'main'); g(top, 'push', '-q', 'lab', 'main');
  g(top, 'push', '-q', 'lab', 'main:only-on-gitlab');
  const { srv, url } = await startHost(dir);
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
        // Cmd+S opens it with a description from the finished task; the private file is left out; a second one commits.
        key('s');
        await until('what changed', () => fs('git-text')?.value === 'Larger heading');
        if (!/1 left out/.test(text('.git-files summary'))) return 'the private file was not left out';
        // When it does not work, the panel says why, and keeps the words, until the next step.
        const real = window.fetch;
        window.fetch = async () => { window.fetch = real; return new Response(JSON.stringify({ error: 'A check stopped it.' }), { status: 409 }); };
        key('s', fs('git-text'));
        await until('why not', () => text('.git-wrong') === 'A check stopped it.' && !fs('git-go')?.disabled);
        if (fs('git-text').value !== 'Larger heading' || text('#toasts')) return 'the words went, or it was said twice';
        key('s', fs('git-text'));
        await until('committed', () => text('.git-done b') === 'Committed to main' && !$('.git-wrong'));
        fs('git-undo').click();
        await until('undone, with its words', () => fs('git-text')?.value === 'Larger heading' && !fs('git-go').disabled);
        // To a new branch: named after the description, until the person names it.
        fs('git-fork-on').click();
        if (fs('git-fork').value !== 'larger-heading') return 'no name for the branch: ' + fs('git-fork').value;
        type(fs('git-fork'), 'Big & bold');
        fs('git-go').click();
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
        fs('git-text').value = 'Calm words'; fs('git-text').dispatchEvent(new Event('input'));
        fs('git-go').click();
        await until('there', () => $('.git-name').textContent === 'calmer' && !$('.git-panel'));
        return 'ok';
      } catch (e) { return e.message + ' | ' + $('.git-panel')?.textContent + ' | ' + $('#toasts').textContent; }
    };
    const r2 = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas', '--wait', '800', '--eval', '(' + leave + ')()', '--out', path.join(base, 'shot.png')], { encoding: 'utf8', timeout: 60000 });
    assert.match(r2.stdout + r2.stderr, /eval: "ok"/, r2.stdout + r2.stderr);
    assert.deepEqual([g(top, 'branch', '--show-current').trim(), g(top, 'log', '-1', '--format=%s', 'calmer-colours').trim()], ['calmer', 'Calm words']);
    // A commit in a terminal is announced to the page.
    const events = await fetch(url + '/__fs/events'), reader = events.body.getReader();
    g(top, 'add', '.'); g(top, 'commit', '-qm', 'from a terminal');
    let heard = '';
    const end = setTimeout(() => reader.cancel(), 10000);
    while (!/event: git/.test(heard)) { const { value, done: over } = await reader.read(); if (over) break; heard += new TextDecoder().decode(value); }
    clearTimeout(end); reader.cancel().catch(() => {});
    assert.match(heard, /event: git/);
  } finally { srv.kill(); done(); }
});
