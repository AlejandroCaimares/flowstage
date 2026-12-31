// flowstage publish to GitLab Pages, against a local bare repository.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLI, ROOT } from './smoke-helpers.mjs';

const { gitlabPagesUrl, gitlabCi } = await import('../bin/publish.mjs');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-gitlab-')));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));
/** Run the CLI without stopping this process: a long wait would leave the connections to home stale. */
const cli = (...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [CLI, ...args], { env: process.env });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; }); child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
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
  const mine = await cli('publish', proj, '--to', 'gitlab', '--repo', remote, '--code', 'my own long passphrase', '--no-pictures');
  assert.equal(mine.status, 0, mine.stdout + mine.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(proj, '.flowstage', 'published.json'), 'utf8')).sites.gitlab.code, 'my own long passphrase');
  // --open stays an option: plain files.
  const r = await cli('publish', proj, '--to', 'gitlab', '--open', '--repo', remote, '--no-pictures');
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
