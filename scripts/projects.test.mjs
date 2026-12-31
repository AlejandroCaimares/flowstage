// Projects home: the list with saved ports, the home server's API (and its guard), folders and moves on disk, GitLab Pages.
// Run: node --test   (Node >= 22, no install). Everything happens in temp folders; the real ~/.flowstage is never touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-projects-')));
process.env.FLOWSTAGE_HOME = path.join(TMP, 'home');
const LOC = path.join(TMP, 'Projects');
const HOME_PORT = 4600 + Math.floor(Math.random() * 50);
const base = `http://localhost:${HOME_PORT}`;
const children = [];

const { addProject, readList, nextPort, scan, statusOf } = await import('../bin/projects.mjs');
const { gitlabPagesUrl, gitlabCi } = await import('../bin/publish.mjs');

function project(rel, name) {
  const dir = path.join(LOC, rel);
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify({ name, app: { serve: './app' }, screens: [{ id: 'a', path: '#/a' }] }));
  fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<!doctype html><p>hi</p>');
  return dir;
}
/** Run the CLI without stopping this process: a long wait would leave the connections to home stale. */
const cli = (...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [CLI, ...args], { env: process.env });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; }); child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});
const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body: JSON.stringify(body) });

before(async () => {
  project('alpha', 'Alpha');
  project('clients/beta', 'Beta');
  fs.mkdirSync(path.join(LOC, 'lab'), { recursive: true });
  fs.mkdirSync(path.join(LOC, 'tpl'), { recursive: true });
  fs.writeFileSync(path.join(LOC, 'tpl', 'flowstage.json'), JSON.stringify({ name: '__NAME__' })); // a scaffold template: never listed
  const r = spawnSync(process.execPath, [CLI, 'scan', LOC, '--add'], { encoding: 'utf8', env: process.env });
  assert.equal(r.status, 0, r.stderr);
  const list = JSON.parse(fs.readFileSync(path.join(process.env.FLOWSTAGE_HOME, 'projects.json'), 'utf8'));
  list.homePort = HOME_PORT;
  fs.writeFileSync(path.join(process.env.FLOWSTAGE_HOME, 'projects.json'), JSON.stringify(list));
  const home = spawn(process.execPath, [CLI, 'home', '--port', String(HOME_PORT)], { stdio: 'ignore', env: process.env });
  children.push(home);
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/state')).ok) return; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('home did not start');
});
after(async () => {
  // Stop the dev servers home started (their process groups), then home.
  try { for (const pid of Object.values(JSON.parse(fs.readFileSync(path.join(process.env.FLOWSTAGE_HOME, 'started.json'), 'utf8')))) { try { process.kill(-pid, 'SIGTERM'); } catch {} } } catch {}
  for (const c of children) c.kill();
});

test('scan adds each project once, with its own port; templates are left out', async () => {
  const list = await readList();
  assert.equal(list.projects.length, 2);
  assert.deepEqual(list.locations, [LOC]);
  const ports = list.projects.map((p) => p.port);
  assert.equal(new Set(ports).size, 2);
  assert.ok(ports.every((p) => p >= 4401 && p !== list.homePort));
  const again = await addProject(path.join(LOC, 'alpha'));
  assert.equal(again.port, list.projects.find((p) => p.path.endsWith('alpha')).port, 'adding again keeps the saved port');
  assert.ok((await scan(LOC)).every((f) => f.name !== '__NAME__'));
});

test('the next port skips saved ports and ports in use', async () => {
  const list = await readList();
  const busy = http.createServer();
  const want = await nextPort(list);
  await new Promise((r) => busy.listen(want, '127.0.0.1', r));
  try { assert.notEqual(await nextPort(list), want); } finally { busy.close(); }
});

test('the API refuses other sites, other hosts and non-JSON posts', async () => {
  assert.equal((await post('/api/folders', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(base + '/api/folders', { method: 'POST', body: '{}' })).status, 403);
  // A page on another name that resolves here (DNS rebinding) sends its own Host: refused. (fetch can't set Host, http can.)
  const status = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: HOME_PORT, path: '/api/state', headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }));
  assert.equal(status, 403);
  assert.equal((await fetch(base + '/api/state')).status, 200);
});

test('state: projects with status, and the folders on disk', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  assert.deepEqual(st.projects.map((p) => p.name).sort(), ['Alpha', 'Beta']);
  const paths = st.folders.map((f) => f.path);
  for (const d of [LOC, path.join(LOC, 'clients'), path.join(LOC, 'lab')]) assert.ok(paths.includes(d), d);
  assert.ok(!paths.includes(path.join(LOC, 'alpha')), 'a project folder is not a folder in the tree');
  assert.equal(st.folders.find((f) => f.path === path.join(LOC, 'clients')).parent, LOC);
});

test('new folder: made on disk, inside a location only, with a safe name', async () => {
  const ok = await (await post('/api/folders', { parent: LOC, name: 'transit' })).json();
  assert.ok(ok.ok && fs.statSync(path.join(LOC, 'transit')).isDirectory());
  assert.equal((await post('/api/folders', { parent: os.tmpdir(), name: 'x' })).status, 400);
  assert.equal((await post('/api/folders', { parent: LOC, name: '../escape' })).status, 400);
  assert.equal((await post('/api/folders', { parent: LOC, name: 'transit' })).status, 409);
});

test('start → its own port → stop; move asks first when it is inside a git repo', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  const beta = st.projects.find((p) => p.name === 'Beta');
  const o = await (await post(`/api/projects/${beta.id}/start`, {})).json();
  assert.equal(o.port, beta.port);
  let boot;
  for (let i = 0; i < 80; i++) { boot = await (await fetch(`${base}/api/projects/${beta.id}/boot`)).json(); if (boot.ready) break; await new Promise((r) => setTimeout(r, 100)); }
  assert.ok(boot.ready, JSON.stringify(boot));
  assert.equal(boot.url, `http://localhost:${beta.port}/`);
  assert.equal((await fetch(`http://localhost:${beta.port}/__fs/manifest`)).status, 200);
  // The project's own host knows the other projects (its switcher).
  const sw = await (await fetch(`http://localhost:${beta.port}/__fs/projects`)).json();
  assert.equal(sw.current, beta.id);
  assert.ok(sw.projects.some((p) => p.name === 'Alpha'));
  assert.ok((await (await post(`/api/projects/${beta.id}/stop`, {})).json()).ok);
  assert.equal((await statusOf((await readList()).projects.find((p) => p.id === beta.id))).running, false);

  // In a git repo that is bigger than the project: moving it out needs a confirm.
  spawnSync('git', ['init', '-q', path.join(LOC, 'clients')]);
  const ask = await (await post(`/api/projects/${beta.id}/move`, { to: path.join(LOC, 'lab') })).json();
  assert.equal(ask.confirm, true);
  assert.match(ask.warnings.join(' '), /git repo/);
  assert.ok(fs.existsSync(path.join(LOC, 'clients', 'beta')), 'nothing moved before the confirm');
  const done = await (await post(`/api/projects/${beta.id}/move`, { to: path.join(LOC, 'lab'), confirm: true })).json();
  assert.ok(done.ok, JSON.stringify(done));
  assert.ok(fs.existsSync(path.join(LOC, 'lab', 'beta', 'flowstage.json')));
  assert.equal((await readList()).projects.find((p) => p.id === beta.id).path, path.join(LOC, 'lab', 'beta'));
  // A folder outside the locations, or one that has the name already, is refused.
  assert.equal((await post(`/api/projects/${beta.id}/move`, { to: os.tmpdir() })).status, 400);
  project('transit/beta', 'Other beta');
  assert.equal((await post(`/api/projects/${beta.id}/move`, { to: path.join(LOC, 'transit'), confirm: true })).status, 409);
});

test('the saved port taken by something else: home says which, and offers another', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  const alpha = st.projects.find((p) => p.name === 'Alpha');
  const busy = http.createServer();
  await new Promise((r) => busy.listen(alpha.port, '127.0.0.1', r));
  try {
    const o = await (await post(`/api/projects/${alpha.id}/start`, {})).json();
    assert.equal(o.conflict.port, alpha.port);
    assert.ok(o.conflict.alt > alpha.port && !st.projects.some((p) => p.port === o.conflict.alt));
  } finally { busy.close(); }
});

test('a missing folder shows as missing and can be located again', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  const alpha = st.projects.find((p) => p.name === 'Alpha');
  fs.renameSync(path.join(LOC, 'alpha'), path.join(TMP, 'alpha-moved'));
  const s2 = await (await fetch(base + '/api/state')).json();
  assert.equal(s2.projects.find((p) => p.id === alpha.id).missing, true);
  assert.equal(s2.projects.find((p) => p.id === alpha.id).name, 'Alpha', 'it keeps its name while missing');
  const o = await (await post(`/api/projects/${alpha.id}/locate`, { path: path.join(TMP, 'alpha-moved') })).json();
  assert.ok(o.ok);
  assert.equal((await readList()).projects.find((p) => p.id === alpha.id).port, alpha.port, 'its port stays');
});

test('flowstage projects --json lists them for agents', () => {
  const r = spawnSync(process.execPath, [CLI, 'projects', '--json'], { encoding: 'utf8', env: process.env });
  const out = JSON.parse(r.stdout);
  assert.ok(out.every((p) => p.id && p.port && 'running' in p));
});

test('GitLab Pages: link from the remote, CI job for the branch, an encrypted push, and taking it down', async () => {
  assert.equal(gitlabPagesUrl('https://gitlab.com/acme/proto.git'), 'https://acme.gitlab.io/proto/');
  assert.equal(gitlabPagesUrl('git@gitlab.com:Acme/design/proto.git'), 'https://acme.gitlab.io/design/proto/');
  assert.equal(gitlabPagesUrl('https://gitlab.com/acme/acme.gitlab.io.git'), 'https://acme.gitlab.io/');
  assert.equal(gitlabPagesUrl('https://git.example.com/a/b.git'), null);
  assert.match(gitlabCi('flowstage-pages'), /pages:[\s\S]*paths:\s*\n\s*- public[\s\S]*CI_COMMIT_BRANCH == "flowstage-pages"/);

  const proj = path.join(TMP, 'pub');
  fs.cpSync(path.join(ROOT, 'examples', 'barista'), proj, { recursive: true });
  fs.rmSync(path.join(proj, '.flowstage'), { recursive: true, force: true });
  const remote = path.join(TMP, 'remote.git');
  spawnSync('git', ['init', '-q', '--bare', remote]);
  // By default the copy is encrypted with a 12-character code: the host holds no readable files.
  const locked = await cli('publish', proj, '--to', 'gitlab', '--repo', remote);
  assert.equal(locked.status, 0, locked.stdout + locked.stderr);
  const lf = spawnSync('git', ['-C', remote, 'ls-tree', '-r', '--name-only', 'flowstage-pages'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.ok(lf.includes('.gitlab-ci.yml') && lf.includes('public/index.html') && lf.includes('public/sw.js') && lf.includes('public/__lock/manifest'));
  assert.ok(lf.every((f) => /^(\.gitlab-ci\.yml|public\/(index\.html|sw\.js|preview\.png|__lock\/[0-9a-f]+|__lock\/(manifest|params\.json)))$/.test(f)), 'only the unlock page, worker, neutral preview card and scrambled files: ' + lf.filter((f) => !/__lock/.test(f)).join(','));
  const rec = JSON.parse(fs.readFileSync(path.join(proj, '.flowstage', 'published.json'), 'utf8')).sites.gitlab;
  assert.equal(rec.code.length, 12);
  assert.equal(rec.locked, true);
  // The code decrypts the manifest; another does not.
  const { deriveKey, open: unseal } = await import('../share/lock.mjs');
  const manifest = spawnSync('git', ['-C', remote, 'show', 'flowstage-pages:public/__lock/manifest'], { encoding: 'buffer' }).stdout;
  const params = JSON.parse(spawnSync('git', ['-C', remote, 'show', 'flowstage-pages:public/__lock/params.json'], { encoding: 'utf8' }).stdout);
  const files = JSON.parse(unseal(deriveKey(rec.code, params.salt, params.iter), manifest)).files;
  assert.ok(files['index.html'] && files['flowstage.json'] !== undefined || Object.keys(files).length > 5);
  assert.throws(() => unseal(deriveKey('not the code', params.salt, params.iter), manifest));
  // Your own passphrase, and the same one next time.
  const mine = await cli('publish', proj, '--to', 'gitlab', '--repo', remote, '--code', 'my own long passphrase');
  assert.equal(mine.status, 0, mine.stdout + mine.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(proj, '.flowstage', 'published.json'), 'utf8')).sites.gitlab.code, 'my own long passphrase');
  // --open stays an option: plain files.
  const r = await cli('publish', proj, '--to', 'gitlab', '--open', '--repo', remote);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const files2 = spawnSync('git', ['-C', remote, 'ls-tree', '-r', '--name-only', 'flowstage-pages'], { encoding: 'utf8' }).stdout.split('\n');
  assert.ok(files2.includes('.gitlab-ci.yml'));
  assert.ok(files2.includes('public/index.html'));
  assert.ok(files2.some((f) => f.startsWith('public/__fs/')), 'open copies are plain');

  // Unpublish: needs --yes; GitLab gets a "no longer published" page and the files go.
  assert.match((await cli('unpublish', proj, '--to', 'gitlab')).stderr, /--yes/);
  const down = await cli('unpublish', proj, '--to', 'gitlab', '--yes');
  assert.equal(down.status, 0, down.stdout + down.stderr);
  const gone = spawnSync('git', ['-C', remote, 'ls-tree', '-r', '--name-only', 'flowstage-pages'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.deepEqual(gone.sort(), ['.gitlab-ci.yml', 'public/index.html', 'public/sw.js']);
  assert.match(spawnSync('git', ['-C', remote, 'show', 'flowstage-pages:public/index.html'], { encoding: 'utf8' }).stdout, /no longer published/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(proj, '.flowstage', 'published.json'), 'utf8')).sites.gitlab, undefined);
});

test('"All projects" from a project starts home, and moves it when its port is taken by something else', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  const beta = st.projects.find((p) => p.name === 'Beta');
  await post(`/api/projects/${beta.id}/start`, {});
  for (let i = 0; i < 80 && !(await statusOf((await readList()).projects.find((p) => p.id === beta.id))).running; i++) await new Promise((r) => setTimeout(r, 100));
  // Home's saved port now belongs to some other server (a dev server, say): it must not be mistaken for home.
  const squatter = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html>not home'); });
  const taken = await nextPort(await readList());
  await new Promise((r) => squatter.listen(taken, '127.0.0.1', r));
  const { updateList } = await import('../bin/projects.mjs');
  await updateList((l) => { l.homePort = taken; return l; });
  try {
    const o = await (await fetch(`http://localhost:${beta.port}/__fs/home`, { method: 'POST' })).json();
    assert.ok(o.url, JSON.stringify(o));
    const moved = Number(new URL(o.url).port);
    assert.notEqual(moved, taken);
    assert.equal((await readList()).homePort, moved, 'the new port is remembered');
    assert.ok((await (await fetch(o.url + 'api/state')).json()).projects.length >= 2);
    children.push({ kill: () => { try { process.kill(JSON.parse(fs.readFileSync(path.join(process.env.FLOWSTAGE_HOME, 'home.json'), 'utf8')).pid); } catch {} } });
  } finally { squatter.close(); }
});

test('hide a folder (view only); the Trash refuses locations and folders with projects', async () => {
  const d = path.join(LOC, 'lab');
  assert.ok((await (await post('/api/folders/hide', { path: d })).json()).ok);
  assert.deepEqual((await (await fetch(base + '/api/state')).json()).hidden, [d]);
  assert.ok(fs.existsSync(d), 'hiding changes nothing on disk');
  assert.ok((await (await post('/api/folders/hide', { path: d, hidden: false })).json()).ok);
  assert.deepEqual((await (await fetch(base + '/api/state')).json()).hidden, []);
  assert.equal((await post('/api/folders/hide', { path: os.tmpdir() })).status, 400);
  assert.equal((await post('/api/folders/trash', { path: LOC })).status, 400, 'never a location');
  assert.equal((await post('/api/folders/trash', { path: d })).status, 409, 'lab has Beta in it');
});

test('first visit: a project\'s host sends you through home once; after that, never', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  assert.equal(st.welcomed, null);
  const beta = st.projects.find((p) => p.name === 'Beta');
  const w = await (await fetch(`http://localhost:${beta.port}/__fs/welcome`)).json();
  assert.equal(w.id, beta.id);
  assert.ok(w.home, JSON.stringify(w));
  assert.ok((await (await post('/api/welcomed', {})).json()).ok);
  assert.deepEqual(await (await fetch(`http://localhost:${beta.port}/__fs/welcome`)).json(), {}, 'only the first time');
  const html = await (await fetch(`http://localhost:${beta.port}/app.js`)).text();
  assert.match(html, /HeadlessChrome/, 'screenshots and agents (headless) never get the welcome');
});

test('projects on disk that are not on the list are offered; "not now" stops offering them', async () => {
  project('later/gamma', 'Gamma');
  const names = async () => (await (await fetch(base + '/api/discover')).json()).found.map((f) => f.name);
  const gamma = (await (await fetch(base + '/api/discover')).json()).found.find((f) => f.name === 'Gamma');
  assert.ok(gamma);
  assert.ok((await (await post('/api/discover', { ignore: true, paths: [gamma.path] })).json()).ok);
  assert.ok(!(await names()).includes('Gamma'));
  const delta = project('later/delta', 'Delta');
  assert.equal((await (await post('/api/discover', { add: true, paths: [delta] })).json()).added, 1);
  assert.ok((await readList()).projects.some((p) => p.name === 'Delta'));
});

test('a project outside every location gets its folder watched (not the home folder)', async () => {
  const { ensureLocationFor } = await import('../bin/projects.mjs');
  const fakeHome = path.join(TMP, 'user');
  const was = process.env.HOME;
  process.env.HOME = fakeHome;
  try {
    const code = path.join(fakeHome, 'Code', 'app'), loose = path.join(fakeHome, 'loose');
    for (const d of [code, loose]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'flowstage.json'), '{"name":"x"}'); }
    assert.equal(await ensureLocationFor(code), path.join(fakeHome, 'Code'));
    assert.equal(await ensureLocationFor(loose), null);
    assert.ok(!(await readList()).locations.includes(fakeHome));
  } finally { process.env.HOME = was; }
});

test('cover: flowstage.json "cover" must name a screen; the dev server sets it (and takes it, when Chrome is here)', async () => {
  const dir = project('covers/eps', 'Eps');
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'flowstage.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify({ ...m, cover: 'nope' }));
  assert.match(spawnSync(process.execPath, [CLI, 'check', dir], { encoding: 'utf8', env: process.env }).stdout, /cover is unknown screen "nope"/);
  fs.writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify(m));
  const port = await nextPort(await readList());
  const srv = spawn(process.execPath, [CLI, 'dev', dir, '--port', String(port), '--no-cover'], { stdio: 'ignore', env: { ...process.env, FLOWSTAGE_NO_WELCOME: '1' } });
  children.push(srv);
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://localhost:${port}/__fs/manifest`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await fetch(`http://localhost:${port}/__fs/cover`, { method: 'POST', body: JSON.stringify({ screen: 'nope' }) })).status, 400);
  const r = await fetch(`http://localhost:${port}/__fs/cover`, { method: 'POST', body: JSON.stringify({ screen: 'a' }) });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'flowstage.json'), 'utf8')).cover, 'a');
  // With Chrome the picture is taken (200 + cover.png); without it the answer says covers need Chrome (503).
  if (r.status === 200) assert.ok(fs.statSync(path.join(dir, '.flowstage', 'cover.png')).size > 1000);
  else assert.match((await r.json()).error, /Chrome/);
});
