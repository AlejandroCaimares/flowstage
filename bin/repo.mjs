// The project's own git repository, for the branch button in the top bar: what is checked out, what is not committed,
// the branches and the latest commits. It commits, undoes its last commit, switches and makes branches, pushes, pulls and merges,
// each only when the person presses the button for it. It never forces a push and never deletes a branch.
// Every git call is execFile('git', [...]) with an argument array.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { OWN_FILES, parseWorktrees } from './branches-core.mjs';
import { createMerges } from './merge.mjs';
import { createVersions } from './versions.mjs';
import { fileLabel, looksPrivate } from '../host/git-panel-core.js';

const fail = (status, error) => Object.assign(new Error(error), { status });
const FILES = 2000, COMMITS = 50, BRANCHES = 300;

const run = async (...a) => (await exec(...a)).out;
function exec(cwd, args, input = '', { env = {}, timeout = 0, ok = [0] } = {}) {
  return new Promise((resolve, reject) => {
    // No optional locks: looking at the state must not write the index, or the watcher below would answer itself.
    const child = spawn('git', ['--no-optional-locks', ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }, timeout });
    const out = [], err = [];
    child.stdout.on('data', (x) => out.push(x));
    child.stderr.on('data', (x) => err.push(x));
    child.stdin.on('error', () => {}); // it may be done before it has read everything
    child.on('error', reject);
    child.on('close', (code) => (ok.includes(code) ? resolve({ code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() }) : reject(new Error(Buffer.concat(err).toString().trim() || Buffer.concat(out).toString().trim() || `git ${args[0]} stopped (${code}).`))));
    child.stdin.end(input);
  });
}

/** Why git would not commit, in plain words. */
export function commitError(message) {
  if (/tell me who you are|unable to auto-detect email|empty ident/i.test(message)) return 'Git does not know your name yet, and every commit carries one. Commit a change from the Changes tab first: it asks for your name there.';
  if (/index\.lock/i.test(message)) return 'Another program is using git right now. Try again in a moment.';
  if (/gpg|signing|sign the data/i.test(message)) return 'Git could not sign this commit. Check your signing key, or ask an agent to look at it.';
  return `A check in this project stopped the commit. Nothing was lost.\n${ending(message)}`;
}
const ending = (message) => message.split('\n').map((x) => x.trim()).filter(Boolean).slice(-3).join('\n').slice(0, 400);

/** Why a push or a pull did not work. where: "GitHub", "GitLab" or the remote's name. */
export function remoteError(message, where) {
  if (/protected branch|GH006|GH013|not allowed to push/i.test(message)) return `${where} does not take pushes to this branch. Undo the commit, then commit to a new branch.`;
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(message)) return `${where} has commits you do not have yet. Pull first, then push.`;
  if (/could not resolve|timed out|unable to access .*(connect|resolve)|network is unreachable|connection refused/i.test(message)) return `Could not reach ${where}. Check your connection and try again.`;
  if (/permission denied|authentication failed|could not read (username|password)|terminal prompts disabled|repository not found|\b40[13]\b|host key verification/i.test(message)) return `Git could not sign in to ${where}, or you cannot write there. Sign in, then try again.`;
  return `${where} did not take it.\n${ending(message)}`;
}

/** A remote's address → its website: { kind: 'github' | 'gitlab' | null, host, base }. null for a folder on this computer. */
export function remoteSite(url) {
  let host, where, scheme = 'https';
  const text = String(url || '').trim(), short = /^(?:[^@/\s]+@)?([^:/\s]{2,}):(?!\/\/)(.+)$/.exec(text);
  if (short) [, host, where] = short;
  else {
    let u;
    try { u = new URL(text); } catch { return null; }
    if (!/^(https?|ssh|git):$/.test(u.protocol) || !u.hostname) return null;
    host = /^http/.test(u.protocol) ? u.host : u.hostname; // never the name or token that may stand before it
    where = u.pathname;
    if (u.protocol === 'http:') scheme = 'http';
  }
  const kind = /github/i.test(host) ? 'github' : /gitlab/i.test(host) ? 'gitlab' : null;
  if (kind && !host.includes('.')) host = `${kind}.com`; // an alias from ~/.ssh/config, such as github-work
  where = where.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  return where ? { kind, host, base: `${scheme}://${host}/${where.split('/').map(encodeURIComponent).join('/')}` } : null;
}

/** The page where a pull request (GitHub) or merge request (GitLab) is made, filled in. The person sends it there. */
export function requestUrl(site, { branch, into, title, body }) {
  if (site?.kind === 'github') return `${site.base}/compare/${encodeURIComponent(into)}...${encodeURIComponent(branch)}?${new URLSearchParams({ expand: '1', title, body })}`;
  if (site?.kind === 'gitlab') return `${site.base}/-/merge_requests/new?${new URLSearchParams({ 'merge_request[source_branch]': branch, 'merge_request[target_branch]': into, 'merge_request[title]': title, 'merge_request[description]': body })}`;
  return null;
}

/** git status --porcelain=v2 --branch -z → what is checked out, and the files that differ from the last commit. */
export function parseRepoStatus(text) {
  const out = { branch: null, sha: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const parts = String(text).split('\0');
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (line.startsWith('# ')) {
      const [, key, ...rest] = line.split(' '), value = rest.join(' ');
      if (key === 'branch.oid') out.sha = value === '(initial)' ? null : value;
      else if (key === 'branch.head') out.branch = value === '(detached)' ? null : value;
      else if (key === 'branch.upstream') out.upstream = value;
      else if (key === 'branch.ab') { out.ahead = Math.abs(Number(rest[0])) || 0; out.behind = Math.abs(Number(rest[1])) || 0; }
    } else if (line[0] === '?') out.files.push({ path: line.slice(2), kind: 'new', tracked: false });
    else if (line[0] === '1' || line[0] === '2' || line[0] === 'u') {
      const fields = line.split(' '), xy = fields[1];
      const file = { path: fields.slice({ 1: 8, 2: 9, u: 10 }[line[0]]).join(' '), tracked: true,
        kind: line[0] === 'u' ? 'conflict' : line[0] === '2' ? (xy.includes('C') ? 'new' : 'renamed') : xy.includes('D') ? 'deleted' : xy.includes('A') ? 'new' : 'changed' };
      if (line[0] === '2') file.from = parts[++i]; // the old name comes after the new one
      out.files.push(file);
    }
  }
  return out;
}

/** dir: the project folder. allowed(): false for an imported project nobody trusts yet (its git config could run programs). */
export function createRepo({ dir, allowed = async () => true, busy: agentsBusy = () => false, manifestName = 'flowstage.json', agent = null, shots = null, changed = () => {}, log = () => {}, tweakDefaults }) {
  const versions = createVersions({ dir, git: exec, tweakDefaults }), shown = new Set(); // the versions that may be looked at
  const merges = createMerges({ dir, git: exec, agent, pictures: shots, changed, log });
  const busy = () => agentsBusy() || merges.working();
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  let found = null; // { top, rel, gitDir }
  async function place() {
    if (!(await allowed())) return null;
    if (found && fs.existsSync(found.gitDir)) return found;
    found = null;
    try {
      const top = (await run(dir, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '');
      // A project in a folder that the repository around it ignores is not in that repository.
      if (await run(dir, ['check-ignore', '-q', '--', real(dir)]).then(() => true, () => false)) return null;
      const gitDir = (await run(dir, ['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '');
      found = { top, gitDir, rel: path.relative(real(top), real(dir)).split(path.sep).join('/') };
    } catch {}
    return found;
  }
  // Every new file by name, not only its folder.
  const status = async (top) => parseRepoStatus(await run(top, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']));
  const made = new Map(); // commits and merges made here since Flowstage started, which can be undone: sha → { back, merge?: the files go back too, from?, what? }
  const pictures = path.join(dir, '.flowstage', 'commits'), pictureOf = (sha) => path.join(pictures, `${sha}.png`);
  /** The last commit, when it was made here and nobody else has it. */
  async function undoable(top, sha) {
    if (!sha || !made.has(sha)) return false;
    return !(await run(top, ['for-each-ref', `--contains=${sha}`, '--count=1', '--format=x', 'refs/remotes'])).trim();
  }
  const ownFile = (rel) => (file) => OWN_FILES.some((own) => { const p = rel ? `${rel}/${own}` : own; return own.endsWith('/') ? file.startsWith(p) : file === p; });

  async function branchList(top) {
    const [rows, trees] = await Promise.all([
      run(top, ['for-each-ref', '--sort=-committerdate', `--count=${BRANCHES}`, '--format=%(refname:lstrip=2)%00%(committerdate:iso-strict)%00%(subject)', 'refs/heads']),
      run(top, ['worktree', 'list', '--porcelain']).then(parseWorktrees).catch(() => []),
    ]);
    const elsewhere = new Map(trees.filter((t) => t.branch && real(t.path) !== real(top)).map((t) => [t.branch, t.path]));
    return rows.split('\n').filter(Boolean).map((row) => {
      const [name, at, subject] = row.split('\0');
      return { name, at, subject, elsewhere: elsewhere.get(name) || null };
    });
  }
  const tilde = (p) => (p === os.homedir() || p.startsWith(os.homedir() + path.sep) ? '~' + p.slice(os.homedir().length) : p);
  /** The repositories this one is connected to: GitHub, GitLab, another server, or a folder on this computer. */
  async function remotes(top) {
    const names = (await run(top, ['remote'])).split('\n').filter((n) => n && !n.startsWith('-')).slice(0, 8);
    return Promise.all(names.map(async (name) => {
      const url = (await run(top, ['remote', 'get-url', '--push', name]).catch(() => '')).trim(), site = remoteSite(url);
      const folder = !site && /^(file:\/\/|[./~\\]|[A-Za-z]:[\\/])/.test(url); // anything else could hold a password: its name has to do
      return { name, site, kind: site?.kind || (folder ? 'folder' : null), label: site?.kind === 'github' ? 'GitHub' : site?.kind === 'gitlab' ? 'GitLab' : folder ? 'Folder' : name,
        repo: site ? decodeURIComponent(new URL(site.base).pathname.slice(1)) : folder ? tilde(path.resolve(top, url.replace(/^file:\/\//, ''))) : '' };
    }));
  }
  /** The one this branch belongs to, which the button in the top bar speaks of. */
  async function mainRemote(top, all, branch) {
    const own = branch ? (await run(top, ['config', '--get', `branch.${branch}.remote`]).catch(() => '')).trim() : '';
    return all.find((r) => r.name === own) || all.find((r) => r.name === 'origin') || all[0] || null;
  }
  async function pick(top, name, branch) {
    const all = await remotes(top), one = name ? all.find((r) => r.name === name) : await mainRemote(top, all, branch);
    if (!one) throw fail(name ? 404 : 409, name ? 'That repository is not connected any more.' : 'This project is not connected to GitHub or GitLab yet.');
    return one;
  }
  const exists = (top, ref) => run(top, ['show-ref', '--verify', '--quiet', ref]).then(() => true, () => false);
  const count = (top, range) => run(top, ['rev-list', '--count', range]).then(Number, () => 0);
  /** The commits here that a repository does not have, on any branch. */
  const unpushed = (top, remote) => run(top, ['rev-list', '--max-count=1000', 'HEAD', '--not', `--remotes=${remote.name}`]).then((s) => s.split('\n').filter(Boolean)).catch(() => []);
  /** How this branch compares with the one of the same name there: as of the last look. */
  async function standing(top, remote, { branch, sha }) {
    if (!branch || !sha) return { there: false, push: 0, behind: 0 };
    const ref = `refs/remotes/${remote.name}/${branch}`;
    if (!(await exists(top, ref))) return { there: false, push: (await unpushed(top, remote)).length, behind: 0 };
    const [behind, push] = (await run(top, ['rev-list', '--left-right', '--count', `${ref}...HEAD`]).catch(() => '0 0')).trim().split(/\s+/).map(Number);
    return { there: true, push, behind };
  }
  const looked = new Map(); // remote → { at, heads }: when someone last pressed Refresh, and the branches it had then
  /** A repository's branches, newest first, and the one its work comes together in. */
  async function branchesAt(top, remote) {
    const start = `refs/remotes/${remote.name}/`, heads = looked.get(remote.name)?.heads;
    const rows = (await run(top, ['for-each-ref', '--sort=-committerdate', `--count=${BRANCHES}`, '--format=%(refname)%00%(committerdate:iso-strict)%00%(subject)', start])).split('\n').filter(Boolean);
    const list = rows.map((row) => { const [ref, at, subject] = row.split('\0'); return { name: ref.slice(start.length), at, subject }; })
      .filter((b) => b.name !== 'HEAD' && (!heads || heads.has(b.name))); // deleted there since: git keeps its last copy, the list does not
    const head = (await run(top, ['symbolic-ref', '--quiet', `${start}HEAD`]).catch(() => '')).trim().slice(start.length);
    const main = [head, 'main', 'master'].find((n) => n && list.some((b) => b.name === n)) || null;
    return { main, branches: list.sort((a, b) => (b.name === main) - (a.name === main)) };
  }
  /** git over the network: it never waits for a password in the terminal Flowstage runs in. */
  async function online(top, args) {
    const own = process.env.GIT_SSH_COMMAND || (await run(top, ['config', '--get', 'core.sshCommand']).catch(() => '')).trim();
    return exec(top, args, '', { timeout: 180000, env: own ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' } });
  }
  // How git signs in to one repository, for this address only: every other one goes on as it was.
  const signKey = (url) => { const u = new URL(url); u.username = u.password = ''; return `credential.${u.href}.helper`; };
  async function signWith(top, url, helper) {
    if (!/^https:/.test(url)) throw fail(409, 'This repository uses an SSH key. Disconnect it, then connect it again here.');
    await run(top, ['config', '--unset-all', signKey(url)]).catch(() => {});
    await run(top, ['config', '--add', signKey(url), '']); // not the computer's own list: that may hold another account
    await run(top, ['config', '--add', signKey(url), helper]);
  }
  async function forget(top, name, url) {
    await run(top, ['remote', 'remove', name]).catch(() => {});
    if (/^https:/.test(url)) await run(top, ['config', '--remove-section', signKey(url).replace(/\.helper$/, '')]).catch(() => {});
    looked.delete(name);
  }
  /** Why it did not work; signIn: the kind of website, when signing in from here would help. */
  async function refused(top, remote, error) {
    const why = fail(409, remoteError(error.message, remote.label)), url = (await run(top, ['config', '--get', `remote.${remote.name}.url`]).catch(() => '')).trim();
    if (/^https:\/\/([^/@]*@)?(github|gitlab)\.com\//i.test(url) && /authentication failed|could not read (username|password)|terminal prompts disabled|repository not found|permission to .* denied|\b40[13]\b/i.test(error.message)) why.signIn = { kind: remote.kind, remote: remote.name };
    return why;
  }
  const halfway = (gitDir) => ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some((x) => fs.existsSync(path.join(gitDir, x)));
  const HALFWAY = 'Git is in the middle of a merge. Finish that first, or ask an agent to.';
  /** Merge, or leave everything as it was. */
  async function mergeOrNot(top, args) {
    try { await run(top, ['merge', ...args]); } catch (error) {
      const files = (await run(top, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean);
      await run(top, ['merge', '--abort']).catch(() => {});
      throw fail(409, files.length ? `Both branches changed the same lines in ${files.slice(0, 4).join(', ')}${files.length > 4 ? ` and ${files.length - 4} more` : ''}. Nothing was merged. Ask an agent to merge them.`
        : /would be overwritten/.test(error.message) ? 'Commit your changes first. Nothing was merged.' : `Nothing was merged.\n${ending(error.message)}`);
    }
  }
  /**
   * Bring another branch into the one that is checked out. Where both changed the same lines nothing happens to the project:
   * the merge is kept aside to be settled, and this says { conflict: true }.
   */
  async function combine(at, now, { of, ref, name, where, message }) {
    const [ours, theirs] = (await run(at.top, ['rev-parse', 'HEAD', `${ref}^{commit}`])).trim().split('\n');
    // A repository made on the website has a first commit of its own: nothing in common, so everything in it is new.
    const base = (await run(at.top, ['merge-base', ours, theirs]).catch(() => '')).trim();
    const coming = new Set((await run(at.top, base ? ['diff', '--name-only', '-z', base, theirs] : ['ls-tree', '-r', '--name-only', '-z', '--full-tree', theirs])).split('\0').filter(Boolean));
    const open = now.files.filter((f) => coming.has(f.path) || coming.has(f.from)).map((f) => fileLabel(f.path, at.rel));
    if (open.length) throw fail(409, `Commit your changes first. ${open.slice(0, 4).join(', ')}${open.length > 4 ? ` and ${open.length - 4} more` : ''} changed on ${name} too.`);
    const met = await merges.look(at.top, ours, theirs);
    if (met?.files.length) {
      await merges.open(at, { of, met, message, branch: now.branch, at: now.sha, ours: { name: now.branch, sha: ours }, theirs: { name, sha: theirs, where } });
      return { conflict: true };
    }
    await mergeOrNot(at.top, ['--no-edit', ...(base ? [] : ['--allow-unrelated-histories']), '-m', message, ref]);
    const sha = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
    if (sha !== ours) made.set(sha, { back: ours, merge: true });
    return { sha, undo: sha !== ours && await undoable(at.top, sha) };
  }
  // ---------- going back to what was ----------
  const notes = (at) => (at.rel ? `${at.rel}/comments.json` : 'comments.json');
  const seen = (tree) => shown.has(tree) || (!!tree && [merges.current?.tree2, merges.current?.at].includes(tree));
  /** Git has a name and an email for the person. */
  const knows = (top) => run(top, ['var', 'GIT_AUTHOR_IDENT']).then(() => true, () => false);
  /** Ready for a commit that Flowstage makes itself. */
  async function steady() {
    const at = await place();
    if (!at) throw fail(400, 'This project is not in a git repository.');
    if (busy()) throw fail(409, 'An agent is still working. Try again when it is done.');
    if (halfway(at.gitDir)) throw fail(409, HALFWAY);
    const now = await status(at.top);
    if (!now.branch || !now.sha) throw fail(409, 'You are not on a branch. Go to one first.');
    if (merges.public(now.branch, now.sha)) throw fail(409, 'Finish or cancel what is in the Changes tab first.');
    return { at, now };
  }
  async function commitOf(at, sha) {
    if (!/^[0-9a-f]{40,64}$/.test(String(sha)) || !(await run(at.top, ['merge-base', '--is-ancestor', sha, 'HEAD']).then(() => true, () => false))) throw fail(404, 'That commit is not on this branch any more.');
    const [parents, author, when, subject] = (await run(at.top, ['show', '-s', '--format=%P%x1f%an%x1f%aI%x1f%s', sha])).replace(/\n$/, '').split('\x1f');
    return { sha, parents: parents.split(' ').filter(Boolean), author, at: when, subject };
  }
  /** The files of a version: path → { path, mode, oid }. */
  async function entriesOf(top, tree, under) {
    const rows = (await run(top, ['ls-tree', '-r', '-z', '--full-tree', tree, ...(under ? ['--', under] : [])])).split('\0').filter(Boolean);
    return new Map(rows.map((row) => { const [info, p] = [row.slice(0, row.indexOf('\t')), row.slice(row.indexOf('\t') + 1)], [mode, , oid] = info.split(' '); return [p, { path: p, mode, oid }]; }));
  }
  async function changesOf(top, from, to) {
    const rows = (await run(top, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', '--no-commit-id', ...(from ? [from, to] : ['--root', to])])).split('\0'), out = [];
    for (let i = 0; i + 1 < rows.length; i += 2) { const [, , , oid, is] = rows[i].split(' '); out.push({ path: rows[i + 1], oid: is === 'D' ? null : oid, kind: is === 'A' ? 'new' : is === 'D' ? 'deleted' : 'changed' }); }
    return out;
  }
  /** A tree with these files in it, or out of it (no oid). Nothing in the project changes. */
  async function treeWith(top, tree, files) {
    const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'flowstage-tree-')), env = { GIT_INDEX_FILE: path.join(home, 'index') };
    try {
      await run(top, ['read-tree', tree], '', { env });
      await run(top, ['update-index', '-z', '--index-info'], files.map((f) => (f.oid ? `${f.mode} ${f.oid} 0\t${f.path}\0` : `0 ${'0'.repeat(40)} 0\t${f.path}\0`)).join(''), { env });
      return (await run(top, ['write-tree'], '', { env })).trim();
    } finally { await fs.promises.rm(home, { recursive: true, force: true }); }
  }
  /** The tree that a commit of these files would make, as they are now. The person's own index is not touched. */
  async function treeNow(top, sha, files) {
    const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'flowstage-tree-')), env = { GIT_INDEX_FILE: path.join(home, 'index') };
    try {
      if (sha) await run(top, ['read-tree', sha], '', { env });
      await run(top, ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], files.flatMap((f) => (f.from ? [f.from, f.path] : [f.path])).map((p) => p.replace(/\/$/, '') + '\0').join(''), { env });
      return (await run(top, ['write-tree'], '', { env })).trim();
    } finally { await fs.promises.rm(home, { recursive: true, force: true }); }
  }
  /** Commit a tree: only the files that differ are touched, and none that the person changed. Or nothing happens, and it says why. */
  async function land(at, now, tree, message, what) {
    const list = await changesOf(at.top, 'HEAD', tree);
    if (!list.length) throw fail(409, what === 'revert' ? 'There is nothing left of this commit to take out.' : 'It is like that already.');
    const mine = new Set(now.files.flatMap((f) => [f.path, f.from])), open = list.filter((x) => mine.has(x.path) || (x.kind === 'new' && fs.existsSync(path.join(at.top, x.path))));
    if (open.length) throw fail(409, `Commit your changes first: ${open.slice(0, 4).map((x) => fileLabel(x.path, at.rel)).join(', ')}${open.length > 4 ? ` and ${open.length - 4} more` : ''}.`);
    const move = (from, to) => run(at.top, ['read-tree', '-m', '-u', from, to]);
    await run(at.top, ['update-index', '-q', '--refresh']).catch(() => {});
    try { await move(now.sha, tree); } catch (error) { throw fail(409, `Nothing was changed.\n${ending(error.message)}`); }
    try { await run(at.top, ['--literal-pathspecs', 'commit', '--quiet', '-m', message, '--only', '--pathspec-from-file=-', '--pathspec-file-nul'], list.map((x) => x.path + '\0').join('')); } catch (error) {
      await move(tree, now.sha).catch((e) => log(`Could not put the files back: ${e.message}`));
      throw fail(409, commitError(error.message));
    }
    const sha = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
    made.set(sha, { back: now.sha, merge: true, what });
    return { sha, undo: true };
  }
  async function defaultBranch(top, names) {
    const remote = await run(top, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).then((s) => s.trim().replace(/^origin\//, ''), () => null);
    return [remote, 'main', 'master'].find((name) => name && names.includes(name)) || null;
  }

  return {
    /** What the button shows; with full, what its panel lists too. */
    async state({ full = false } = {}) {
      const at = await place();
      // Not in any repository: one can be made here. (Ignored by the one around it, or not trusted: no.)
      if (!at) return { repo: false, ...(await allowed() && await run(dir, ['rev-parse', '--git-dir']).then(() => false, (e) => /not a git repository/i.test(e.message)) ? { setup: tilde(real(dir)) } : {}) };
      const { files, ...head } = await status(at.top), all = await remotes(at.top), remote = await mainRemote(at.top, all, head.branch);
      const stands = remote ? await standing(at.top, remote, head) : { push: 0, behind: 0 }, open = files.filter((f) => f.tracked || !looksPrivate(f.path)).length;
      const out = { repo: true, ...head, sha: head.sha?.slice(0, 7) || null, changed: open, // a private file left out is no reason to commit
        push: stands.push, behind: stands.behind, remote: remote && { name: remote.name, kind: remote.kind, label: remote.label, repo: remote.repo }, merge: merges.public(head.branch, head.sha) };
      if (out.merge && !full) out.merge = { status: out.merge.status };
      if (!full) return out;
      const [branches, log] = await Promise.all([branchList(at.top),
        head.sha ? run(at.top, ['log', `-${COMMITS}`, '-z', '--format=%H%x1f%an%x1f%aI%x1f%s']) : '']);
      const main = await defaultBranch(at.top, branches.map((b) => b.name));
      let past = null;
      if (main && head.sha && main !== head.branch) {
        const [behind, ahead] = (await run(at.top, ['rev-list', '--left-right', '--count', `refs/heads/${main}...HEAD`]).catch(() => '0 0')).trim().split(/\s+/).map(Number);
        past = { ahead, behind };
      }
      // Every place, this branch's own first.
      const fetched = all.length === 1 ? fs.statSync(path.join(at.gitDir, 'FETCH_HEAD'), { throwIfNoEntry: false })?.mtime.toISOString() : null;
      const places = await Promise.all([...all].sort((a, b) => (b === remote) - (a === remote)).map(async (r) => {
        const [is, has, mine] = await Promise.all([standing(at.top, r, head), branchesAt(at.top, r), unpushed(at.top, r)]);
        return { name: r.name, kind: r.kind, label: r.label, repo: r.repo, ...is, ...has, mine, checked: looked.get(r.name)?.at || fetched || null,
          ahead: has.main && head.sha && head.branch !== has.main ? await count(at.top, `refs/remotes/${r.name}/${has.main}..HEAD`) : 0,
          news: has.main && head.sha && head.branch !== has.main ? await count(at.top, `HEAD..refs/remotes/${r.name}/${has.main}`) : 0 }; // on main there, and not on this branch
      }));
      // On main here and nowhere else: what a repository's main has too is offered there.
      const news = past?.behind ? Number(await run(at.top, ['rev-list', '--count', `refs/heads/${main}`, '--not', 'HEAD', '--remotes'])) : 0;
      return { ...out, news, folder: tilde(real(at.top)), places: places.map(({ mine, ...p }) => p), main, past, project: at.rel, files: files.slice(0, FILES), total: files.length, undo: await undoable(at.top, head.sha) ? head.sha : null, undoIs: made.get(head.sha)?.what || (made.get(head.sha)?.merge ? 'merge' : 'commit'), who: await knows(at.top),
        branches: branches.sort((a, b) => (b.name === main) - (a.name === main)), // the default branch first, then the newest
        commits: log.split('\0').filter(Boolean).map((row) => { const [sha, author, when, subject] = row.split('\x1f'); return { sha, author, at: when, subject, picture: fs.existsSync(pictureOf(sha)), on: [...new Set(places.filter((p) => !p.mine.includes(sha)).map((p) => p.label))] }; }) };
    },
    /**
     * Commit these files (all of them as they are on disk), on this branch or on a new one. Files the person did not see stay out.
     * Returns the commit. What was staged for other files stays staged.
     */
    /** What a commit of these files would change, to look at first: { trees: { before, after }, files }. Nothing is committed. */
    async review({ files }) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const now = await status(at.top), want = new Set(files), chosen = now.files.filter((f) => want.has(f.path));
      if (now.files.some((f) => f.kind === 'conflict') || halfway(at.gitDir)) throw fail(409, HALFWAY);
      if (!chosen.length) throw fail(409, 'Nothing to review: these files have not changed.');
      const before = now.sha ? (await run(at.top, ['rev-parse', `${now.sha}^{tree}`])).trim() : null, after = await treeNow(at.top, now.sha, chosen);
      const plan = at.rel ? `${at.rel}/${manifestName}` : manifestName;
      if (!(await entriesOf(at.top, after, plan)).has(plan)) throw fail(409, `${fileLabel(plan, at.rel)} (${manifestName}) is left out or deleted, so there is nothing to show. You can still commit.`);
      for (const tree of [before, after]) if (tree) shown.add(tree);
      return { trees: { before, after }, project: at.rel, files: (await changesOf(at.top, before, after)).slice(0, FILES).map(({ path: p, kind }) => ({ path: p, kind })) };
    },
    /** reviewed: the tree the person looked at. What changed since then is never committed unseen. */
    async commit({ message, files, branch, name, email, reviewed }) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      message = String(message || '').trim();
      if (!message) throw fail(400, 'Describe your changes in a few words.');
      if (busy()) throw fail(409, 'An agent is still working. Commit when it is done.');
      const now = await status(at.top);
      if (now.files.some((f) => f.kind === 'conflict') || halfway(at.gitDir)) throw fail(409, HALFWAY);
      if (!now.branch && !branch) throw fail(409, 'You are not on a branch. Commit to a new branch to keep this.');
      const want = new Set(files), chosen = now.files.filter((f) => want.has(f.path));
      if (!chosen.length) throw fail(409, 'Nothing to commit: these files have not changed.');
      if (reviewed) {
        if (!shown.has(reviewed)) throw fail(409, 'That review is not open any more. Nothing was committed.');
        const since = (await changesOf(at.top, reviewed, await treeNow(at.top, now.sha, chosen))).filter((x) => x.path !== notes(at));
        if (since.length) throw fail(409, `Nothing was committed: ${fileLabel(since[0].path, at.rel)}${since.length > 1 ? ` and ${since.length - 1} more` : ''} changed after you opened the review. Review again, or commit as it is now.`);
      }
      if (!(await knows(at.top))) {
        [name, email] = [name, email].map((x) => String(x || '').trim());
        if (!name || name.length > 200 || /[\n<>]/.test(name) || !/^[^\s<>@]+@[^\s<>@]+$/.test(email)) throw fail(400, 'Write your name and email first. Git puts them on every commit.');
        await run(at.top, ['config', 'user.name', name]); await run(at.top, ['config', 'user.email', email]); // for this repository only
      }
      if (branch) await this.create(branch);
      const list = (x) => x.map((p) => p + '\0').join(''), paths = list(chosen.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])));
      const from = ['--pathspec-from-file=-', '--pathspec-file-nul'], fresh = list(chosen.filter((f) => !f.tracked).map((f) => f.path));
      try {
        if (fresh) await run(at.top, ['--literal-pathspecs', 'add', '--intent-to-add', ...from], fresh);
        await run(at.top, ['--literal-pathspecs', 'commit', '--quiet', '-m', message, '--only', ...from], paths);
      } catch (error) {
        // Back to how it was: new files unlisted again, and no branch for a commit that did not happen.
        if (fresh) await run(at.top, ['--literal-pathspecs', 'rm', '--cached', '--quiet', '--ignore-unmatch', ...from], fresh).catch(() => {});
        if (branch && now.branch && now.sha) await run(at.top, ['switch', now.branch]).then(() => run(at.top, ['branch', '-d', '--', branch])).catch(() => {});
        throw fail(409, commitError(error.message));
      }
      const sha = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
      if (now.sha) made.set(sha, { back: now.sha }); // the very first commit has nothing before it to go back to
      return { sha, branch: branch || now.branch, undo: !!now.sha };
    },
    /** Undo the last commit: the files stay as they are, uncommitted. A merge: the branch goes back, and so does the person, to the one merged. */
    async undo(sha) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const head = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
      if (sha !== head || !(await undoable(at.top, head))) throw fail(409, 'This cannot be undone any more: something came after it, or it was pushed.');
      if (busy()) throw fail(409, 'An agent is still working. Undo when it is done.');
      const { back, from, merge } = made.get(head);
      if (merge) {
        // --keep: refuses rather than touch a file that is not committed.
        try { await run(at.top, ['reset', '--quiet', '--keep', back]); if (from) await run(at.top, ['switch', '--no-guess', from]); } catch (error) { throw fail(409, `Commit your changes first.\n${ending(error.message)}`); }
      } else await run(at.top, ['reset', '--quiet', '--soft', back]);
      made.delete(head);
      fs.rmSync(pictureOf(head), { force: true });
    },
    /**
     * Push this branch to one repository, under its own name. Never forced. into: the branch there that a request is for.
     * → { label, repo, branch, into, url }; url: where to open a request from it, when that is known.
     */
    async push({ remote: name, request = false, into } = {}) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const now = await status(at.top), remote = await pick(at.top, name, now.branch);
      if (!now.branch || !now.sha) throw fail(409, 'Commit to a branch first.');
      const there = await branchesAt(at.top, remote);
      if (into && !there.branches.some((b) => b.name === into)) throw fail(404, `${remote.label} has no branch “${into}” any more.`);
      into ||= there.main;
      if (request && (!into || into === now.branch)) throw fail(409, 'A request goes from one branch into another. Commit to a new branch first.');
      // The branch goes on belonging to the repository it was first pushed to.
      const own = (await run(at.top, ['config', '--get', `branch.${now.branch}.remote`]).catch(() => '')).trim();
      let said = '';
      try { said = (await online(at.top, ['push', ...(!own || own === '.' || own === remote.name ? ['--set-upstream'] : []), remote.name, `refs/heads/${now.branch}:refs/heads/${now.branch}`])).err; } catch (error) {
        // So that what is new there shows up here, with Pull.
        if (/rejected/.test(error.message)) await online(at.top, ['fetch', remote.name]).catch(() => {});
        throw await refused(at.top, remote, error);
      }
      looked.get(remote.name)?.heads?.add(now.branch);
      let url = null;
      if (into && into !== now.branch) {
        const subjects = (await run(at.top, ['log', '-50', '--reverse', '--no-merges', '--format=%s', `refs/remotes/${remote.name}/${into}..HEAD`])).split('\n').filter(Boolean);
        const words = now.branch.split('/').pop().replace(/[-_]+/g, ' ');
        url = requestUrl(remote.site, { branch: now.branch, into, title: subjects.length === 1 ? subjects[0] : words[0].toUpperCase() + words.slice(1), body: subjects.length > 1 ? subjects.map((x) => `- ${x}`).join('\n') : '' })
          // A server of one's own says where, in its answer to the push.
          || (said.match(/https?:\/\/\S+/g) || []).find((x) => { try { return new URL(x).host === remote.site?.host && /merge_requests\/new|\/pull\/new|\/compare\//.test(x); } catch { return false; } }) || null;
      }
      return { remote: remote.name, label: remote.label, kind: remote.kind, repo: remote.repo, branch: now.branch, into, url };
    },
    /** Look at a repository again: its new commits and its branches. Nothing here changes. */
    /**
     * Connect a repository: its address, and how git signs in to it (see accounts.mjs; without it, git's own way).
     * Nothing is sent. When it cannot be reached, nothing stays behind.
     */
    async connect({ url, helper = null }) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      url = String(url || '').trim();
      const site = remoteSite(url), folder = path.isAbsolute(url) && fs.existsSync(url);
      if ((!site && !folder) || url.startsWith('-') || /[\s\0]/.test(folder ? '' : url)) throw fail(400, 'That is not the address of a repository. It looks like https://github.com/acme/brew.');
      if (/^https?:\/\/[^/@]*:[^/@]*@/.test(url)) throw fail(400, 'That address has a password in it. Use the address without it.');
      const all = await remotes(at.top), same = (x) => x?.base.toLowerCase().replace(/^https?:/, '');
      const twin = all.find((r) => (site ? same(r.site) === same(site) : r.repo === tilde(url)));
      if (twin) throw fail(409, `${twin.label} ${twin.repo} is connected already.`);
      const label = site?.kind === 'github' ? 'GitHub' : site?.kind === 'gitlab' ? 'GitLab' : folder ? 'the folder' : site.host;
      const taken = new Set((await run(at.top, ['remote'])).split('\n')), want = ['origin', site?.kind || 'other'];
      for (let n = 2; want.every((x) => taken.has(x)); n++) want.push(`${want[1]}-${n}`);
      const name = want.find((x) => !taken.has(x));
      try {
        await run(at.top, ['remote', 'add', name, url]);
        if (helper) await signWith(at.top, url, helper);
        await online(at.top, ['fetch', name]);
      } catch (error) {
        await forget(at.top, name, url);
        throw fail(409, /permission denied|authentication failed|could not read|terminal prompts disabled|repository not found|\b40[13]\b|does not appear to be a git/i.test(error.message) ? `Could not open it. Check the address${site?.kind && !helper ? `, or go back and sign in to ${label}` : ''}.` : remoteError(error.message, label));
      }
      looked.set(name, { at: new Date().toISOString(), heads: null });
      const remote = await pick(at.top, name), { main, branches } = await branchesAt(at.top, remote);
      const apart = !!main && !(await run(at.top, ['merge-base', 'HEAD', `refs/remotes/${name}/${main}`]).then(() => true, () => false));
      return { remote: name, kind: remote.kind, label: remote.label, repo: remote.repo, branch: (await status(at.top)).branch, main, empty: !branches.length, apart };
    },
    /** Take the connection away, here only: the repository and everything in it stays where it is. */
    async disconnect({ remote: name }) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      if (!name) throw fail(400, 'Choose a repository.');
      const remote = await pick(at.top, name), url = (await run(at.top, ['config', '--get', `remote.${name}.url`]).catch(() => '')).trim();
      await forget(at.top, name, url);
      return { label: remote.label, repo: remote.repo };
    },
    /** A repository that was connected another way, and that git could not sign in to. */
    async signInTo({ remote: name, helper }) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const remote = await pick(at.top, name), url = (await run(at.top, ['config', '--get', `remote.${remote.name}.url`])).trim();
      await signWith(at.top, url, helper);
      return { remote: remote.name, label: remote.label, repo: remote.repo };
    },
    async fetch({ remote: name } = {}) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const remote = await pick(at.top, name);
      try {
        await online(at.top, ['fetch', remote.name]);
        const heads = (await online(at.top, ['ls-remote', '--heads', remote.name])).out.split('\n').map((x) => x.split('\trefs/heads/')[1]).filter(Boolean);
        looked.set(remote.name, { at: new Date().toISOString(), heads: new Set(heads) });
      } catch (error) { throw await refused(at.top, remote, error); }
    },
    /** Bring in what others pushed to this branch, in one repository. */
    async pull({ remote: name } = {}) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      if (busy()) throw fail(409, 'An agent is still working. Pull when it is done.');
      if (halfway(at.gitDir)) throw fail(409, HALFWAY);
      const now = await status(at.top), remote = await pick(at.top, name, now.branch), ref = `refs/remotes/${remote.name}/${now.branch}`;
      try { await online(at.top, ['fetch', remote.name]); } catch (error) { throw await refused(at.top, remote, error); }
      if (!now.branch || !(await exists(at.top, ref))) throw fail(409, `This branch is not on ${remote.label} yet, so there is nothing to pull.`);
      return { label: remote.label, repo: remote.repo, branch: now.branch, ...await combine(at, now, { of: 'pull', ref, name: `${now.branch} on ${remote.label}`, where: [remote.label, remote.repo].filter(Boolean).join(' '), message: `Merge branch '${now.branch}' of ${remote.label} ${remote.repo}`.trim() }) };
    },
    /** Bring what is new on the default branch into this one: from a repository, or from this computer. */
    async update({ remote: name } = {}) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      if (busy()) throw fail(409, 'An agent is still working. Update when it is done.');
      if (halfway(at.gitDir)) throw fail(409, HALFWAY);
      const now = await status(at.top), remote = name ? await pick(at.top, name) : null;
      if (remote) { try { await online(at.top, ['fetch', remote.name]); } catch (error) { throw await refused(at.top, remote, error); } }
      const main = remote ? (await branchesAt(at.top, remote)).main : await defaultBranch(at.top, (await branchList(at.top)).map((b) => b.name));
      if (!now.branch || !now.sha || !main || main === now.branch) throw fail(409, 'Go to the branch you want to update first.');
      const ref = remote ? `refs/remotes/${remote.name}/${main}` : `refs/heads/${main}`, where = remote ? [remote.label, remote.repo].filter(Boolean).join(' ') : null;
      if (!(await count(at.top, `HEAD..${ref}`))) throw fail(409, `${now.branch} has everything from ${main} already.`);
      return { branch: now.branch, main, label: remote?.label || null, ...await combine(at, now, { of: 'update', ref, name: main, where, message: `Merge branch '${main}'${where ? ` of ${where}` : ''} into ${now.branch}` }) };
    },
    /** Settle a merge that met the same lines: an agent combines them, or one side is kept. See merge.mjs. */
    async solve(options) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      if (!merges.working() && agentsBusy()) throw fail(409, 'An agent is still working. Merge when it is done.');
      await merges.solve(at, options);
    },
    stopSolving: async ({ id }) => merges.stop(id),
    cancelMerge: async ({ id }) => merges.drop(id),
    /** The person looked at it: commit it. */
    async finishMerge({ id }) {
      const at = await place(), m = merges.current;
      if (!at) throw fail(400, 'This project is not in a git repository.');
      if (!m || m.id !== id || m.status !== 'ready') throw fail(409, 'This merge is not open any more.');
      if (busy()) throw fail(409, 'An agent is still working. Commit when it is done.');
      if (halfway(at.gitDir)) throw fail(409, HALFWAY);
      if (m.of === 'merge') await this.switchTo(m.ours.name);
      const back = () => (m.of === 'merge' ? run(at.top, ['switch', '--no-guess', m.theirs.name]).catch(() => {}) : null);
      const head = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
      if (head !== m.ours.sha) { await back(); throw fail(409, `${m.ours.name} has new commits since. Cancel this merge and start it again.`); }
      if (m.of === 'revert') {
        const { sha } = await land(at, await status(at.top), m.tree2, m.message, 'revert');
        await merges.drop(id);
        return { sha, of: m.of, subject: m.subject, undo: true };
      }
      try { await merges.commit(at, m); } catch (error) {
        await back();
        throw fail(409, /not uptodate|would be overwritten|untracked working tree/i.test(error.message) ? `A file in this merge was changed here since. Nothing was merged.\n${ending(error.message)}` : commitError(error.message));
      }
      const sha = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
      made.set(sha, { back: head, merge: true, ...(m.of === 'merge' ? { from: m.theirs.name } : {}) });
      await merges.drop(id);
      return { sha, of: m.of, branch: m.of === 'merge' ? m.theirs.name : m.ours.name, into: m.ours.name, main: m.theirs.name };
    },
    // ---------- going back ----------
    /** One commit: its files, and which versions to compare. → { files: [{ path, kind, now }], before, after }. now: the file is like that today. */
    async version(sha) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const c = await commitOf(at, sha), [list, head] = await Promise.all([changesOf(at.top, c.parents[0], sha), entriesOf(at.top, 'HEAD')]);
      for (const x of [sha, c.parents[0]]) if (x) shown.add(x);
      const own = notes(at), today = (x) => (head.get(x.path)?.oid || null) === x.oid;
      const mine = (await entriesOf(at.top, sha, at.rel)), there = [...head.values()].filter((x) => !at.rel || x.path.startsWith(at.rel + '/'));
      return { ...c, parents: undefined, joined: c.parents.length > 1, first: !c.parents.length, before: c.parents[0] || null, after: sha,
        files: list.filter((x) => x.path !== own).slice(0, FILES).map((x) => ({ path: x.path, kind: x.kind, now: x.oid ? today(x) : !!head.get(x.path) })), notes: list.some((x) => x.path === own),
        current: there.every((x) => x.path === own || mine.get(x.path)?.oid === x.oid) && [...mine.keys()].every((p) => p === own || head.has(p)),
        here: mine.has(at.rel ? `${at.rel}/${manifestName}` : manifestName), project: at.rel };
    },
    /** Take out what one commit did, and keep everything since. Where later commits changed the same lines: { conflict: true }, as for a merge. */
    async revert({ sha }) {
      const { at, now } = await steady(), c = await commitOf(at, sha);
      if (c.parents.length !== 1) throw fail(409, c.parents.length ? 'This commit joined two branches. To take it out, go back to the version before it.' : 'This is the first commit: there is nothing before it.');
      const met = await merges.look(at.top, now.sha, c.parents[0], sha);
      if (!met) throw fail(409, 'This needs Git 2.40 or newer. Update Git, or ask an agent to revert the commit.');
      // What people said stays, whatever happens to the design.
      const own = notes(at), kept = (await entriesOf(at.top, 'HEAD', own)).get(own) || { path: own };
      const tree = await treeWith(at.top, met.tree, [kept]), files = met.files.filter((f) => f.path !== own), message = `Revert "${c.subject}"\n\nThis reverts commit ${sha}.`;
      if (files.length) {
        await merges.open(at, { of: 'revert', base: sha, met: { tree, files }, message, subject: c.subject, branch: now.branch, at: now.sha, ours: { name: now.branch, sha: now.sha }, theirs: { name: `before “${c.subject}”`, sha: c.parents[0] } });
        return { conflict: true };
      }
      return { ...await land(at, now, tree, message, 'revert'), subject: c.subject };
    },
    /** Bring back one file (path), or the whole project, as it was in a commit. A file that commit deleted: as it was before. */
    async restore({ sha, path: file }) {
      const { at, now } = await steady(), c = await commitOf(at, sha), own = notes(at);
      let put;
      if (file !== undefined) {
        const was = (await entriesOf(at.top, sha, file)).get(file) || (c.parents[0] && (await entriesOf(at.top, c.parents[0], file)).get(file));
        if (!was || file === own) throw fail(404, 'That file is not in this version.');
        put = [was];
      } else {
        const [then, today] = await Promise.all([entriesOf(at.top, sha, at.rel), entriesOf(at.top, 'HEAD', at.rel)]);
        if (!then.has(at.rel ? `${at.rel}/${manifestName}` : manifestName)) throw fail(409, 'This project was not there yet in that version.');
        put = [...then.values(), ...[...today.keys()].filter((p) => !then.has(p)).map((p) => ({ path: p }))].filter((x) => x.path !== own);
      }
      const tree = await treeWith(at.top, 'HEAD', put), label = file && fileLabel(file, at.rel);
      return { ...await land(at, now, tree, file ? `Restore ${label} from "${c.subject}"` : `Go back to "${c.subject}"`, 'restore'), subject: c.subject, file: label };
    },
    /** tell() hears about every screen in two versions: see versions.mjs. */
    async compare({ from, to, ...rest }) {
      const at = await place();
      if (!at || !seen(to) || (from && !seen(from))) throw fail(404, 'That version is not open any more.');
      await versions.compare(at, from, to, rest);
    },
    /** The apps of two versions, running until the signal says stop. tell() hears { side: 'before' | 'after', … }: see versions.mjs. */
    async live({ from, to, signal, tell }) {
      const at = await place();
      if (!at || !seen(to) || (from && !seen(from))) throw fail(404, 'That version is not open any more.');
      await Promise.all([['before', from], ['after', to]].map(([side, tree]) => tree && versions.live(at, tree, { signal, tell: (x) => tell({ side, ...x }) }).catch((e) => { if (!signal.aborted) tell({ side, error: e.message }); })));
    },
    /** The picture of a screen or a component, or of step n of a flow. */
    async screen({ tree, screen, flow, n, theme }) {
      const at = await place();
      return at && seen(tree) ? (flow ? versions.step(tree, flow, n, theme) : versions.picture(at, tree, screen, theme)) : null;
    },
    /** A repository for a project that has none: its history starts with the first commit. */
    async init() {
      if ((await this.state()).setup === undefined) throw fail(409, 'This project cannot get a repository of its own here.');
      await run(dir, ['init', '--quiet', '-b', 'main']);
      const ignore = path.join(dir, '.gitignore');
      if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, 'node_modules/\n.DS_Store\n.env\n.env.*\n!.env.example\n.flowstage/\n');
    },
    /** Merge this branch into another one (the default branch, unless told), on this computer only, and go there. */
    async merge({ into } = {}) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      if (busy()) throw fail(409, 'An agent is still working. Merge when it is done.');
      if (halfway(at.gitDir)) throw fail(409, HALFWAY);
      const now = await status(at.top), names = (await branchList(at.top)).map((b) => b.name);
      if (into && !names.includes(into)) throw fail(404, `“${into}” is not on this computer any more.`);
      into ||= await defaultBranch(at.top, names);
      if (!now.branch || !into || into === now.branch) throw fail(409, 'Go to the branch you want to merge first.');
      if (!(await count(at.top, `refs/heads/${into}..HEAD`))) throw fail(409, `Everything on ${now.branch} is in ${into} already.`);
      const [ours, theirs] = (await run(at.top, ['rev-parse', `refs/heads/${into}`, 'HEAD'])).trim().split('\n'), message = `Merge branch '${now.branch}'${into === 'main' || into === 'master' ? '' : ` into ${into}`}`;
      const met = await merges.look(at.top, ours, theirs);
      if (met?.files.length) {
        await merges.open(at, { of: 'merge', met, message, branch: now.branch, at: now.sha, ours: { name: into, sha: ours }, theirs: { name: now.branch, sha: theirs } });
        return { conflict: true, branch: now.branch, into };
      }
      await this.switchTo(into);
      const back = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
      try { await mergeOrNot(at.top, ['--no-ff', '--no-edit', '-m', message, `refs/heads/${now.branch}`]); } catch (error) {
        await run(at.top, ['switch', '--no-guess', now.branch]).catch(() => {});
        throw error;
      }
      const sha = (await run(at.top, ['rev-parse', 'HEAD'])).trim();
      made.set(sha, { back, merge: true, from: now.branch });
      return { sha, branch: now.branch, into };
    },
    /** Keep a picture of a screen with a commit. file: a PNG taken just after it. */
    async keepPicture(sha, file) {
      if (!made.has(sha) && !/^[0-9a-f]{40,64}$/.test(sha)) return;
      await fs.promises.mkdir(pictures, { recursive: true });
      const part = `${pictureOf(sha)}.part`;
      await fs.promises.copyFile(file, part);
      await fs.promises.rename(part, pictureOf(sha));
    },
    picture: (sha) => (/^[0-9a-f]{40,64}$/.test(sha || '') && fs.existsSync(pictureOf(sha)) ? pictureOf(sha) : null),
    /** Go to a branch. from: the repository it is in, for one that is not on this computer yet; it gets its own copy here. */
    async switchTo(name, from) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      const branch = (await branchList(at.top)).find((b) => b.name === name), remote = !branch && from ? await pick(at.top, from) : null;
      const ref = remote ? `refs/remotes/${remote.name}/${name}` : `refs/heads/${name}`;
      if (!(branch || (remote && await exists(at.top, ref))) || name.startsWith('-')) throw fail(404, 'That branch is not there any more.');
      if (branch?.elsewhere) throw fail(409, `“${name}” is open in another folder: ${branch.elsewhere}`);
      const now = await status(at.top);
      if (now.branch === name) return;
      if (busy()) throw fail(409, 'An agent is working on this project. Switch when it is done.');
      const own = ownFile(at.rel), open = now.files.filter((f) => f.tracked && !own(f.path)).length;
      if (open) throw fail(409, `Commit your changes first: ${open} ${open === 1 ? 'file is' : 'files are'} not committed.`);
      const file = at.rel ? `${at.rel}/${manifestName}` : manifestName;
      if (!(await run(at.top, ['cat-file', '-e', `${ref}:${file}`]).then(() => true, () => false))) throw fail(409, `“${name}” does not have this project in it (no ${file}).`);
      try { await run(at.top, ['switch', '--no-guess', ...(remote ? ['-c', name, '--track', `${remote.name}/${name}`] : [name])]); } catch (error) { throw fail(409, /would be overwritten/.test(error.message) ? `“${name}” has its own copy of a file you have not committed here. Commit it first, then switch.` : error.message); }
    },
    /** A new branch from here. What is not committed comes along. */
    async create(name) {
      const at = await place();
      if (!at) throw fail(400, 'This project is not in a git repository.');
      name = String(name || '').trim();
      if (!name || name.length > 200 || name.startsWith('-') || !(await run(at.top, ['check-ref-format', `refs/heads/${name}`]).then(() => true, () => false))) throw fail(400, 'Git does not allow that name. Use letters, numbers, - and /.');
      if (busy()) throw fail(409, 'An agent is working on this project. Make the branch when it is done.');
      try { await run(at.top, ['switch', '-c', name]); } catch (error) { throw fail(409, error.message); }
    },
    close() { merges.close(); versions.close(); },
    /** Calls onChange when something is committed, staged or checked out, here or in a terminal. */
    async watch(onChange) {
      const at = await place();
      if (!at) return null;
      let timer;
      try {
        const watcher = fs.watch(at.gitDir, (event, name) => {
          if (name && !/^(HEAD|index|FETCH_HEAD|ORIG_HEAD|packed-refs)$/.test(name)) return;
          clearTimeout(timer); timer = setTimeout(onChange, 200);
        });
        watcher.on('error', () => {});
        return watcher;
      } catch { return null; }
    },
  };
}
