#!/usr/bin/env node
// Hail with a history, to try version control on: 6 commits on main, the branch scheduled-rides, and a change ("Split the fare")
// waiting to be reviewed and committed. It needs a git repository of its own, so it is packed in hail-versions.bundle.
//   node examples/hail-versions.mjs [folder]           unpack it (default: hail-versions, beside the flowstage folder) and install what it needs
//   node examples/hail-versions.mjs [folder] --reset   put it back at its start; what was there is kept in git under refs/demo/kept
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(here), bundle = path.join(here, 'hail-versions.bundle');
const args = process.argv.slice(2), reset = args.includes('--reset'), dir = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(root, '..', 'hail-versions'));
const fail = (message) => { console.error(message); process.exit(1); };
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const as = ['-c', 'user.name=Hail Demo', '-c', 'user.email=demo@example.com']; // for what is kept: works without a name in git
const has = (ref) => { try { return git('rev-parse', '-q', '--verify', ref); } catch { return ''; } };
/** The files of the change that waits, on top of main, not committed. */
const wait = () => git('restore', '--source=refs/demo/waiting', '--worktree', '.');

if (reset) {
  if (!fs.existsSync(path.join(dir, '.git')) || !has('refs/demo/waiting')) fail(`${dir} is not this example. Unpack it first: node examples/hail-versions.mjs`);
  const kept = `refs/demo/kept/${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
  git('add', '-A');
  // A merge that was not finished is kept as its files are.
  let tree;
  try { tree = git('write-tree'); } catch { fail('A merge is not finished. Finish or cancel it in Flowstage, then reset.'); }
  git('update-ref', `${kept}/files`, git(...as, 'commit-tree', tree, '-p', 'HEAD', '-m', 'Files before the reset'));
  for (const b of ['main', 'scheduled-rides']) if (has(`refs/heads/${b}`)) git('update-ref', `${kept}/${b}`, `refs/heads/${b}`);
  git('checkout', '-q', '-f', '--detach');
  for (const b of ['main', 'scheduled-rides']) git('branch', '-f', b, `refs/demo/${b}`);
  git('checkout', '-q', '-f', 'main');
  wait();
  console.log('The example is back at its start.');
} else {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`${dir} is there already. Give another folder, or put it back at its start with --reset.`);
  fs.mkdirSync(dir, { recursive: true });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false'); // the same files on every system, or Windows would show them all as changed
  git('fetch', '-q', '--update-head-ok', bundle, 'refs/heads/*:refs/heads/*', 'refs/heads/*:refs/demo/*', 'refs/demo/waiting:refs/demo/waiting');
  git('checkout', '-q', '-f', 'main');
  wait();
  if (!args.includes('--no-install')) {
    console.log('Installing React and Vite…');
    try { execFileSync('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' }); } catch { fail(`npm could not install them. Run "npm install" in ${dir}.`); }
  }
  const near = path.relative(process.cwd(), dir), cli = path.relative(process.cwd(), path.join(root, 'bin', 'flowstage.mjs')), q = (p) => (/\s/.test(p) ? `"${p}"` : p);
  console.log(`\nReady. Open it:\n  node ${q(cli)} dev ${q(near)} --open`);
}
