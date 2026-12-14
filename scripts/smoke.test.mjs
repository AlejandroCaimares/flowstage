// Smoke test: boots the host on the example project and checks what a fresh clone must be able to do.
// Run: node --test   (Node >= 22, no install)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The servers this starts register their projects: keep that list out of the real ~/.flowstage.
process.env.FLOWSTAGE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-home-'));
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
const EXAMPLE = path.join(ROOT, 'examples', 'barista');
// Let the OS assign each port. A guessed port may already serve another project.
async function startHost(dir, ...args) {
  const srv = spawn(process.execPath, [CLI, 'dev', dir, '--port', '0', '--no-cover', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  srv.stdout.on('data', (chunk) => { log += chunk; });
  srv.stderr.on('data', (chunk) => { log += chunk; });
  for (let i = 0; i < 50 && srv.exitCode === null; i++) {
    const url = log.match(/http:\/\/localhost:\d+/)?.[0];
    if (url) return { srv, url };
    await new Promise((r) => setTimeout(r, 100));
  }
  srv.kill();
  throw new Error('host did not start: ' + log);
}

let server, base;
before(async () => {
  ({ srv: server, url: base } = await startHost(EXAMPLE));
});
after(() => server?.kill());

test('manifest is served and valid', async () => {
  const m = await (await fetch(base + '/__fs/manifest')).json();
  assert.equal(m.name, 'Brew');
  assert.equal(m.__error, undefined);
  assert.deepEqual(m.__check.errs, []);
  assert.ok(m.screens.length > 0 && m.flows.length > 0);
});

test('the host boots at its bare address (no #/… route) in a real browser', (t) => {
  // Every other test uses hash URLs; a bare "/" once read the manifest before it loaded and drew nothing.
  const r = spawnSync(process.execPath, [CLI, 'shot', base + '/', '--wait', '2500', '--out', path.join(os.tmpdir(), `fs-bare-${server.pid}.png`),
    '--eval', "document.querySelector('#topbar .tabs') ? 'booted' : 'blank'"], { encoding: 'utf8', timeout: 60000 });
  const out = `${r.stdout}${r.stderr}`;
  if (/No Chrome found/.test(out)) return t.skip('needs Chrome');
  assert.match(out, /eval: "booted"/, out);
  assert.doesNotMatch(out, /exception:/, out);
});

test('host page and every module it imports are served', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /id="dock-left"/);
  for (const f of ['app', 'prototype', 'canvas', 'flow', 'tweaks', 'frame', 'devices', 'chrome', 'reorder', 'util']) {
    const r = await fetch(`${base}/${f}.js`);
    assert.equal(r.status, 200, `${f}.js`);
  }
  assert.equal((await fetch(base + '/styles.css')).status, 200);
});

test('the app is served with the bridge injected', async () => {
  const html = await (await fetch(base + '/app/')).text();
  assert.match(html, /__fs\/bridge\.js/);
  assert.equal((await fetch(base + '/__fs/bridge.js')).status, 200);
});

test('the manifest logo is served', async () => {
  const r = await fetch(base + '/__fs/logo/logo.svg');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /svg/);
});

test('check passes on the example and on freshly scaffolded projects', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-test-'));
  try {
    for (const dir of [EXAMPLE]) assert.equal(spawnSync(process.execPath, [CLI, 'check', dir]).status, 0, dir);
    for (const stack of ['html', 'react', 'other']) {
      const dir = path.join(tmp, stack);
      assert.equal(spawnSync(process.execPath, [CLI, 'init', dir, '--stack', stack]).status, 0, `init ${stack}`);
      assert.equal(spawnSync(process.execPath, [CLI, 'check', dir]).status, 0, `check ${stack}`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('install-skill links or copies the skill for any agent, and the skill finds the CLI', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-skills-'));
  const SKILL = path.join(ROOT, 'skills', 'flowstage');
  try {
    const run = (...a) => spawnSync(process.execPath, [CLI, 'install-skill', ...a], { encoding: 'utf8', env: { ...process.env, HOME: tmp } });
    // Linked into a folder, idempotent.
    const one = path.join(tmp, 'one');
    assert.equal(run('--dir', one).status, 0);
    assert.equal(fs.readlinkSync(path.join(one, 'flowstage')), SKILL);
    assert.equal(run('--dir', one).status, 0);
    // The skill's step 2 finds this checkout through the link.
    const root = spawnSync('sh', ['-c', `cd -P "${path.join(one, 'flowstage')}/../.." && pwd`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(fs.realpathSync(root), fs.realpathSync(ROOT));
    // Per agent: Codex reads ~/.agents/skills; a copy is a real folder.
    assert.equal(run('--agent', 'codex,claude', '--copy').status, 0);
    for (const d of ['.agents/skills', '.claude/skills']) {
      const f = path.join(tmp, d, 'flowstage');
      assert.ok(!fs.lstatSync(f).isSymbolicLink() && fs.existsSync(path.join(f, 'SKILL.md')), d);
    }
    assert.notEqual(run('--agent', 'nope').status, 0);
    // Someone else's folder is left alone unless --force.
    fs.mkdirSync(path.join(tmp, '.cursor', 'skills', 'flowstage'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.cursor', 'skills', 'flowstage', 'SKILL.md'), '---\nname: other\n---');
    assert.notEqual(run('--agent', 'cursor').status, 0);
    assert.match(fs.readFileSync(path.join(tmp, '.cursor', 'skills', 'flowstage', 'SKILL.md'), 'utf8'), /other/);
    assert.equal(run('--agent', 'codex,claude', '--remove').status, 0);
    assert.ok(!fs.existsSync(path.join(tmp, '.agents', 'skills', 'flowstage')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the skill follows the open skill format, and the plugin manifests agree', () => {
  const md = fs.readFileSync(path.join(ROOT, 'skills', 'flowstage', 'SKILL.md'), 'utf8');
  const fm = md.match(/^---\n([\s\S]*?)\n---/)[1];
  const name = fm.match(/^name: (.*)$/m)[1];
  const desc = fm.match(/^description: (.*)$/m)[1];
  assert.equal(name, 'flowstage'); // matches its folder
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(desc.length <= 1024 && desc.length > 50);
  assert.ok(md.split('\n').length < 500);
  for (const ref of md.matchAll(/`(references\/[\w.-]+)`/g)) assert.ok(fs.existsSync(path.join(ROOT, 'skills', 'flowstage', ref[1])), ref[1]);
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(plugin.version, pkg.version);
  assert.ok(fs.statSync(path.join(ROOT, 'bin', 'flowstage')).mode & 0o111, 'bin/flowstage is executable');
  assert.match(spawnSync(path.join(ROOT, 'bin', 'flowstage'), ['--version'], { encoding: 'utf8' }).stdout.trim(), new RegExp('^' + pkg.version.replace(/\./g, '\\.') + '$'));
});

// ---------- comments + export ----------
import { applyOps, emptyStore, mentionOf } from '../host/comments-core.js';

const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
const tmpProject = () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-cm-'));
  fs.cpSync(EXAMPLE, path.join(tmp, 'p'), { recursive: true, filter: (s) => !/comments\.json$|\.flowstage$|flowstage-export$/.test(s) });
  return { tmp, dir: path.join(tmp, 'p') };
};
const addOp = (id, extra = {}) => ({ op: 'add', comment: { id, anchor: { view: 'canvas', screen: 'cart', x: 10, y: 20 }, text: 'hi ' + id, author: 'T', created: '2026-01-01T00:00:00Z', ...extra } });

test('comment ops are idempotent', () => {
  const s = emptyStore();
  const ops = [addOp('a'), { op: 'reply', parent: 'a', reply: { id: 'r', text: 'yes', author: 'U', created: 'x' } }, { op: 'resolve', id: 'a', resolved: true }];
  assert.equal(applyOps(s, ops), 3);
  assert.equal(applyOps(s, ops), 0);
  assert.equal(s.comments.length, 1);
  assert.equal(s.comments[0].replies.length, 1);
  assert.equal(s.comments[0].resolved, true);
  applyOps(s, [{ op: 'delete', id: 'r', parent: 'a' }, { op: 'delete', id: 'a' }]);
  assert.equal(s.comments.length, 0);
});

test('tasks for the agent: @mentions, status ops, and the CLI moves them along', () => {
  assert.deepEqual(mentionOf('@claude, make this orange', ['Claude']), { to: 'claude', text: 'make this orange' });
  assert.equal(mentionOf('@bob hi'), null);
  assert.equal(mentionOf('@agent hi').to, 'agent');
  const s = emptyStore();
  applyOps(s, [{ op: 'add', comment: { ...addOp('t').comment, task: { to: 'agent', status: 'open' } } }]);
  assert.equal(applyOps(s, [{ op: 'task', id: 't', status: 'working' }]), 1);
  assert.equal(applyOps(s, [{ op: 'task', id: 't', status: 'working' }]), 0);
  assert.equal(applyOps(s, [{ op: 'task', id: 't', status: 'nope' }]), 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-tasks-'));
  fs.copyFileSync(path.join(EXAMPLE, 'flowstage.json'), path.join(dir, 'flowstage.json'));
  fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify(s));
  const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: { ...process.env, FLOWSTAGE_AGENT_NAME: 'Tester' } });
  assert.match(cli('tasks', dir).stdout, /#1/);
  assert.equal(cli('task', 'done', '#1', 'Made it orange', '--dir', dir).status, 0);
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments[0];
  assert.equal(after.task.status, 'done');
  assert.equal(after.replies.at(-1).text, 'Made it orange');
  assert.equal(after.resolved, false); // the person accepts it, not the agent
  assert.match(cli('tasks', dir).stdout, /No tasks/);
  // A note on a whole flow, and on a whole step: no pin.
  assert.equal(cli('comment', '--flow', 'order-latte', 'Too long', '--dir', dir).status, 0);
  assert.equal(cli('comment', '--flow', 'order-latte', '--step', '3', 'Hold longer', '--dir', dir).status, 0);
  const notes = JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments.slice(1).map((x) => x.anchor);
  assert.deepEqual(notes, [{ view: 'flow', flow: 'order-latte', scope: 'flow' }, { view: 'flow', flow: 'order-latte', step: 3, scope: 'step' }]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the dev server saves comments to comments.json', async () => {
  const { tmp, dir } = tmpProject();
  const { srv, url: origin } = await startHost(dir);
  try {
    const url = `${origin}/__fs/comments`;
    assert.deepEqual((await (await fetch(url)).json()).store.comments, []);
    const r = await (await fetch(url, { method: 'POST', body: JSON.stringify({ ops: [addOp('a')] }) })).json();
    assert.equal(r.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments[0].id, 'a');
    const bad = await fetch(url, { method: 'POST', body: JSON.stringify({ ops: [{ op: 'nope' }] }) });
    assert.equal(bad.status, 400);
    // The Share button: export, then the zip and the copy are served.
    const ex = await (await fetch(`${origin}/__fs/export`, { method: 'POST', body: '{}' })).json();
    assert.equal(ex.ok, true, ex.error);
    assert.equal(ex.comments, 1);
    const zip = await fetch(`${origin}/__fs/export/download`);
    assert.equal(zip.headers.get('content-type'), 'application/zip');
    assert.match(zip.headers.get('content-disposition'), /filename="Brew prototype\.zip"/);
    assert.ok((await zip.arrayBuffer()).byteLength > 1000);
    assert.match(await (await fetch(`${origin}/__fs/export/site/`)).text(), /flowstage-static/);
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('export writes a static copy that runs without the dev server', async () => {
  const { tmp, dir } = tmpProject();
  try {
    fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify({ comments: [addOp('a').comment] }));
    const out = path.join(tmp, 'out');
    const r = run('export', dir, '--out', out, '--no-pictures');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /name="flowstage-static"/);
    const m = JSON.parse(fs.readFileSync(path.join(out, '__fs', 'manifest.json'), 'utf8'));
    assert.equal(m.app.serve, 'app');
    assert.equal(m.__static, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, '__fs', 'comments.json'), 'utf8')).comments.length, 1);
    assert.match(fs.readFileSync(path.join(out, 'app', 'index.html'), 'utf8'), /src="\.\.\/__fs\/bridge\.js"/);
    for (const f of ['__fs/bridge.js', '__fs/logo/logo.svg', 'app.js', 'comments.js', 'comments-core.js', 'styles.css']) assert.ok(fs.existsSync(path.join(out, f)), f);
    // Nothing in the host may ask the dev server for a path from the site root.
    for (const f of fs.readdirSync(out).filter((x) => /\.(js|html)$/.test(x))) {
      assert.doesNotMatch(fs.readFileSync(path.join(out, f), 'utf8'), /['"`]\/(__fs|app\/|styles|app\.js)/, f);
    }
    // The export folder is a plain website: a notice for file://, but no launchers (those go in the zip).
    assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /location\.protocol === 'file:'/);
    assert.ok(!fs.existsSync(path.join(out, 'Open on Mac.command')));
    // A second export replaces the first; a folder it did not make is left alone.
    assert.equal(run('export', dir, '--out', out, '--no-pictures').status, 0);
    const other = path.join(tmp, 'other'); fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'keep.txt'), 'x');
    assert.notEqual(run('export', dir, '--out', other, '--no-pictures').status, 0);
    assert.ok(fs.existsSync(path.join(other, 'keep.txt')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the zip opens with its launcher: Node and Perl serve the copy with the right types', async () => {
  const { tmp, dir } = tmpProject();
  try {
    const image = 'flowstage-assets/0123456789abcdef.svg';
    fs.mkdirSync(path.join(dir, 'flowstage-assets'));
    fs.writeFileSync(path.join(dir, image), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const out = path.join(tmp, 'out');
    assert.equal(run('export', dir, '--out', out, '--zip', '--no-pictures').status, 0);
    const unz = path.join(tmp, 'unzipped');
    assert.equal(spawnSync('unzip', ['-q', out + '.zip', '-d', unz]).status, 0);
    // What people see after unzipping: three files and one folder.
    assert.deepEqual(fs.readdirSync(unz).sort(), ['How to open.txt', 'Open on Mac.command', 'Open on Windows.bat', 'files']);
    const cmd = path.join(unz, 'Open on Mac.command');
    assert.ok(fs.statSync(cmd).mode & 0o100, 'still executable after unzip');
    assert.match(fs.readFileSync(cmd, 'utf8'), /^PORT=\d{4}$/m);
    assert.match(fs.readFileSync(path.join(unz, 'Open on Windows.bat'), 'utf8'), /files"\r\n.*Brew prototype\r\n/s);
    assert.match(fs.readFileSync(path.join(unz, 'How to open.txt'), 'utf8'), /^Brew prototype\r\n/);
    assert.ok(!fs.existsSync(path.join(unz, 'files', '.flowstage-export')));
    const site = path.join(unz, 'files');
    const servers = [['node', path.join(site, '__fs', 'serve.mjs')]];
    if (spawnSync('perl', ['-v']).status === 0) servers.push(['perl', path.join(site, '__fs', 'serve.pl')]);
    for (const [bin, script] of servers) {
      const port = 5600 + servers.findIndex((s) => s[0] === bin) * 30;
      const p = spawn(bin, [script, site, String(port)], { env: { ...process.env, FLOWSTAGE_NO_OPEN: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
      try {
        const url = await new Promise((res, rej) => {
          let s = ''; p.stdout.on('data', (d) => { s += d; const m = s.match(/http:\/\/localhost:\d+\//); if (m) res(m[0]); });
          p.on('exit', (code) => rej(new Error(`${bin} exited ${code}`)));
          setTimeout(() => rej(new Error(`${bin} did not start`)), 5000);
        });
        const page = await fetch(url);
        assert.match(await page.text(), /flowstage-static/, bin);
        const js = await fetch(url + 'app.js');
        assert.match(js.headers.get('content-type'), /javascript/, bin);
        assert.equal((await (await fetch(url + '__fs/manifest.json')).json()).__static, true, bin);
        assert.match(await (await fetch(url + 'app/index.html')).text(), /__fs\/bridge\.js/, bin);
        const svg = await fetch(url + image);
        assert.equal(svg.status, 200, bin);
        assert.equal(svg.headers.get('content-type'), 'image/svg+xml', bin);
        assert.equal(svg.headers.get('x-content-type-options'), 'nosniff', bin);
        assert.equal(svg.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'", bin);
        assert.equal((await fetch(url + 'nope.js')).status, 404, bin);
      } finally { p.kill(); }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('export of a dev-server app needs its build, and keeps the entry page', () => {
  const { tmp, dir } = tmpProject();
  try {
    const mf = path.join(dir, 'flowstage.json');
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    m.app = { url: 'http://localhost:{port}/index.html', command: 'true', start: '#/menu' };
    fs.writeFileSync(mf, JSON.stringify(m));
    const out = path.join(tmp, 'out');
    const no = run('export', dir, '--out', out, '--no-pictures');
    assert.notEqual(no.status, 0);
    assert.match(no.stderr, /--app/);
    const yes = run('export', dir, '--out', out, '--app', path.join(dir, 'app'), '--no-pictures');
    assert.equal(yes.status, 0, yes.stderr);
    const em = JSON.parse(fs.readFileSync(path.join(out, '__fs', 'manifest.json'), 'utf8'));
    assert.equal(em.app.entry, 'index.html');
    assert.equal(em.app.command, undefined);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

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

test('comments import merges a file from a shared copy, once', () => {
  const { tmp, dir } = tmpProject();
  try {
    const f = path.join(tmp, 'back.json');
    fs.writeFileSync(f, JSON.stringify({ flowstage: 'comments', version: 1, ops: [addOp('x'), addOp('y')] }));
    assert.equal(run('comments', 'import', f, '--dir', dir).status, 0);
    assert.equal(run('comments', 'import', f, '--dir', dir).status, 0);
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8'));
    assert.deepEqual(s.comments.map((c) => c.id), ['x', 'y']);
    const list = run('comments', dir);
    assert.match(list.stdout, /hi x/);
    assert.equal(JSON.parse(run('comments', dir, '--json').stdout).comments.length, 2);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// ---------- hosting + presence ----------
test('--host: guests need the access code, cannot write the project, and see each other', async () => {
  const { srv, url: base2 } = await startHost(EXAMPLE, '--host', '--key', 'k3y-test');
  const guest = { 'X-Forwarded-For': '10.1.2.3' }; // a tunnel or proxy: not this machine
  try {
    assert.equal((await fetch(base2 + '/')).status, 200, 'this machine needs no code');
    assert.equal((await fetch(base2 + '/', { headers: guest })).status, 401);
    assert.equal((await fetch(base2 + '/?key=wrong', { headers: guest })).status, 401);
    const ok = await fetch(base2 + '/?key=k3y-test', { headers: guest, redirect: 'manual' });
    assert.equal(ok.status, 302);
    assert.match(ok.headers.get('set-cookie'), /fs_key=k3y-test/);
    const g = { ...guest, Cookie: 'fs_key=k3y-test' };
    assert.equal((await fetch(base2 + '/app/', { headers: g })).status, 200);
    assert.deepEqual(await (await fetch(base2 + '/__fs/session', { headers: g })).json(), { local: false, hosting: true, name: null, boardEditor: false }); // a view-code guest is not a board editor (E7)
    assert.equal((await fetch(base2 + '/__fs/flows', { method: 'POST', headers: g, body: '{}' })).status, 403);
    assert.equal((await fetch(base2 + '/__fs/export', { method: 'POST', headers: g, body: '{}' })).status, 403);
    // Presence fans out over the event stream.
    const ctl = new AbortController();
    const es = await fetch(base2 + '/__fs/events', { signal: ctl.signal });
    const reader = es.body.getReader();
    await fetch(base2 + '/__fs/presence', { method: 'POST', headers: g, body: JSON.stringify({ id: 't1', name: 'Tess', hash: '#/canvas', cursor: { view: 'canvas/', key: 'board', x: 1, y: 2 } }) });
    let text = '';
    for (let i = 0; i < 10 && !/event: presence/.test(text); i++) text += new TextDecoder().decode((await reader.read()).value);
    assert.match(text, /event: presence\ndata: .*"name":"Tess".*"guest":true/);
    ctl.abort();
  } finally { srv.kill(); }
});

// ---------- agents ----------
test('an agent joins, goes, points, comments, replies and resolves through the dev server', async () => {
  const { tmp, dir } = tmpProject();
  const { srv, url: base3 } = await startHost(dir);
  const cli = (...a) => { const r = spawnSync(process.execPath, [CLI, ...a, '--dir', dir], { encoding: 'utf8' }); assert.equal(r.status, 0, a.join(' ') + '\n' + r.stderr); return r.stdout; };
  try {
    // It finds the server from .flowstage/server.json: no --port needed.
    assert.ok(fs.existsSync(path.join(dir, '.flowstage', 'server.json')));
    cli('go', '#/canvas/cart', '--as', 'Bot');
    cli('point', 'cart', 'place', 'Look here', '--as', 'Bot');
    const who = JSON.parse(cli('who', '--json'));
    const bot = who.find((p) => p.name === 'Bot');
    assert.equal(bot.kind, 'agent');
    assert.equal(bot.hash, '#/canvas/cart');
    assert.deepEqual([bot.cursor.at, bot.cursor.target, bot.cursor.say], ['cart', 'place', 'Look here']);
    cli('comment', 'cart', 'place', 'Say the price', '--as', 'Bot');
    cli('comment', '--flow', 'order-latte', '--step', '2', '100,200', 'Too slow', '--as', 'Bot');
    cli('reply', '#1', 'Agreed', '--as', 'Bot');
    cli('resolve', '#1', '--as', 'Bot');
    const s = (await (await fetch(base3 + '/__fs/comments')).json()).store;
    assert.equal(s.comments.length, 2);
    assert.deepEqual(s.comments[0].anchor, { view: 'canvas', screen: 'cart', target: 'place' });
    assert.equal(s.comments[0].anchor.target, 'place');
    assert.equal(s.comments[0].kind, 'agent');
    assert.equal(s.comments[0].replies[0].text, 'Agreed');
    assert.equal(s.comments[0].resolved, true);
    assert.deepEqual([s.comments[1].anchor.view, s.comments[1].anchor.flow, s.comments[1].anchor.step, s.comments[1].anchor.x], ['flow', 'order-latte', 2, 100]);
    // Only this machine can say it is an agent.
    await fetch(base3 + '/__fs/presence', { method: 'POST', headers: { 'X-Forwarded-For': '10.0.0.9' }, body: JSON.stringify({ id: 'x', name: 'Fake', kind: 'agent' }) });
    const all = await (await fetch(base3 + '/__fs/presence')).json();
    assert.notEqual((all.peers || all).find((p) => p.id === 'x')?.kind, 'agent');
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('send to agent: a comment becomes a sent task, once; picking it up clears sent-ness', async () => {
  const { applyOps, isSent } = await import('../host/comments-core.js');
  const s = { comments: [{ id: 'c1', text: 'make this orange', anchor: { view: 'canvas', screen: 'a', x: 1, y: 1 }, resolved: false, replies: [] }] };
  assert.equal(applyOps(s, [{ op: 'send', id: 'c1', by: 'Pat', at: '2026-12-04T00:00:00Z' }]), 1);
  assert.equal(s.comments[0].task.to, 'agent');
  assert.ok(isSent(s.comments[0]));
  assert.equal(applyOps(s, [{ op: 'send', id: 'c1' }]), 0, 'already waiting: nothing to do');
  applyOps(s, [{ op: 'task', id: 'c1', status: 'working' }]);
  assert.ok(!isSent(s.comments[0]));
  applyOps(s, [{ op: 'task', id: 'c1', status: 'question' }, { op: 'send', id: 'c1', at: '2026-12-04T01:00:00Z' }]);
  assert.ok(isSent(s.comments[0]), 'an answer sends it back');
});

test('host scripts, styles and bridge negotiate gzip without changing content', async () => {
  for (const file of ['app.js', 'styles.css', '__fs/bridge.js']) {
    const get = (encoding) => fetch(base + '/' + file, { headers: { 'Accept-Encoding': encoding } });
    const plain = await get('*;q=1, gzip;q=0');
    assert.equal(plain.headers.get('content-encoding'), null);
    const compressed = await get('br, GZip; q=0.5');
    assert.equal(compressed.headers.get('content-encoding'), 'gzip');
    assert.equal(compressed.headers.get('vary'), 'Accept-Encoding');
    assert.equal(await compressed.text(), await plain.text());
  }
});

test('Layers opens on all three tabs and a Flow layer navigates to Prototype', (t) => {
  const exercise = async () => {
    const find = async (selector) => {
      for (let i = 0; i < 100; i++) {
        const el = document.querySelector(selector);
        if (el?.getClientRects().length) return el;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Missing ' + selector);
    };
    const controls = async (action) => {
      await find('#toolbar [data-fs="' + action + '"]');
      const bar = (await find('.zoom-bar')).getBoundingClientRect();
      const label = await find('.zoom-bar .zl');
      const before = label.textContent;
      (await find('[data-fs="zoom-in"]')).click();
      if (label.textContent === before) throw new Error('Zoom did not change on ' + location.hash);
      label.click();
      const toggleButton = await find('[data-fs="toggle-sidebar"]');
      const expanded = toggleButton.ariaExpanded;
      toggleButton.click();
      await find('.panel-btn[aria-expanded="' + (expanded !== 'true') + '"]');
      toggle();
      if (toggleButton.ariaExpanded !== expanded || !toggleButton.isConnected) return false;
      return [bar.right, bar.bottom].join(',');
    };
    const toggle = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }));
    const corner = await controls('next-screen');
    if (!corner) return false;
    (await find('.dl-tab[data-mode="layers"]')).click();
    await find('.dl-list .ly-row');
    location.hash = '#/canvas';
    await find('.cv-board');
    if (await controls('board-sticky') !== corner) return false;
    toggle();
    await find('.cv-layers .ly-row');
    location.hash = '#/flow/order-latte';
    await find('.view-flow');
    if (await controls('flow-captions') !== corner) return false;
    (await find('.dl-tab[data-mode="sidebar"]')).click();
    await find('.flow-list');
    toggle();
    toggle();
    if (!document.querySelector('.dl-tab[data-mode="sidebar"][aria-pressed="true"]')) return false;
    (await find('.dl-tab[data-mode="layers"]')).click();
    (await find('.dl-list .ly-row[data-kind="screen"]')).click();
    await find('.view-prototype');
    await find('.dl-list .ly-row[aria-selected="true"]');
    return location.hash.startsWith('#/prototype?screen=');
  };
  const r = spawnSync(process.execPath, [CLI, 'shot', base + '/#/prototype', '--wait', '1500',
    '--eval', '(' + exercise + ')()', '--out', path.join(os.tmpdir(), 'fs-layers-' + server.pid + '.png')],
    { encoding: 'utf8', timeout: 60000 });
  const out = r.stdout + r.stderr;
  if (/No Chrome found/.test(out)) return t.skip('needs Chrome');
  assert.match(out, /eval: true/, out);
  assert.doesNotMatch(out, /exception:/, out);
});
