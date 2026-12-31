// flowstage export: the static copy, its zip and launchers, and apps that run from a dev server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { addOp, run, tmpProject } from './smoke-helpers.mjs';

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
