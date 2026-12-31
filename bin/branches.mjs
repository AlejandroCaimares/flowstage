import { splitCommand } from './git-import-core.mjs';
// Branch-backed iterations (B5): a page's screens load from a git worktree of the project on branch flowstage/<slug>.
// Every git call is execFile('git', [...]) with an argument array from branches-core.mjs. Nothing here ever pushes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { BRANCH_PREFIX, OWN_FILES, branchName, freeSlug, git, installCommand, isSlug, orphans, parseStatus, parseWorktrees, projectKey, worktreePath, worktreeRoot } from './branches-core.mjs';

const fail = (status, error, extra = {}) => Object.assign(new Error(error), { status, extra });

function run(cwd, args) {
  return new Promise((resolve, reject) => execFile('git', args, { cwd, maxBuffer: 16 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
    (err, stdout, stderr) => (err ? reject(Object.assign(new Error(String(stderr || err.message).trim()), { stderr: String(stderr) })) : resolve(String(stdout)))));
}

/**
 * dir: the project folder (flowstage.json). getManifest(): the current manifest. projectId: a stable id (saved project id).
 * home: where ~/.flowstage lives (tests pass a temp folder). freePort(n), waitForUrl(url, ms): the dev server's helpers.
 */
export function createBranches({ dir, getManifest, projectId, home = os.homedir(), imported = false, allowRun = true, freePort, waitForUrl, log = () => {}, onChange = () => {} }) {
  const key = projectKey(dir); // from the folder, so `flowstage check` finds the same worktrees
  const root = worktreeRoot(home, key);
  const apps = new Map(); // slug → { state, kind, root?, url?, child?, message? }

  async function top() {
    try { return (await run(dir, git.toplevel())).trim(); } catch { return null; }
  }
  async function repo() {
    if (imported && !allowRun) throw fail(403, 'Trust the imported project before using branch worktrees.');
    const t = await top();
    if (!t) throw fail(400, 'This project isn’t in a git repository, so an iteration can’t have its own branch. Use the variant flag instead, or run git init first.');
    return t;
  }
  // git reports real paths (macOS: /var → /private/var), so compare real paths.
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const projectIn = async (wt) => path.join(wt, path.relative(real(await repo()), real(dir)));
  const exists = (p) => fs.existsSync(p);

  async function branches(t) {
    const out = await run(t, ['branch', '--format=%(refname:short)', '--list', BRANCH_PREFIX + '*']);
    return new Set(out.split('\n').filter(Boolean).map((b) => b.slice(BRANCH_PREFIX.length)));
  }

  async function status(slug) {
    const t = await repo();
    const wt = worktreePath(home, key, slug);
    if (!exists(wt)) return { slug, branch: branchName(slug), path: wt, missing: true, app: appState(slug) };
    const [ahead, behind, st] = await Promise.all([
      run(t, git.ahead(slug)).then((s) => Number(s.trim())).catch(() => 0),
      run(t, git.behind(slug)).then((s) => Number(s.trim())).catch(() => 0),
      run(wt, git.status()).then(parseStatus).catch(() => ({ tracked: 0, untracked: 0 })),
    ]);
    return { slug, branch: branchName(slug), path: wt, project: await projectIn(wt), ahead, behind, changed: st.tracked + st.untracked, app: appState(slug) };
  }

  const appState = (slug) => {
    const a = apps.get(slug);
    return a ? { state: a.state, kind: a.kind, url: a.url || null, message: a.message || null } : { state: 'stopped' };
  };

  /** Start (or note) the branch's copy of the app: app.serve is served by Flowstage itself; app.command is started in the worktree. */
  async function startApp(slug) {
    if (apps.has(slug) && apps.get(slug).state !== 'error') return appState(slug);
    const m = getManifest();
    const a = m.app || {};
    const wt = worktreePath(home, key, slug);
    if (!exists(wt)) throw fail(404, `The worktree for ${branchName(slug)} is gone.`);
    const proj = await projectIn(wt);
    if (a.serve) {
      apps.set(slug, { state: 'ready', kind: 'static', root: path.resolve(proj, a.serve) });
      return appState(slug);
    }
    if (!allowRun) {
      apps.set(slug, { state: 'error', kind: 'command', message: 'Trust the imported project before starting a branch app.' });
      return appState(slug);
    }
    if (!a.command && !a.argv?.length) {
      apps.set(slug, { state: 'error', kind: 'url', message: 'This app runs from a dev server Flowstage doesn’t start (app.url without app.command), so a branch can’t start its own copy. Add app.command with {port}.' });
      return appState(slug);
    }
    const entry = { state: 'installing', kind: 'command' };
    apps.set(slug, entry);
    onChange();
    (async () => {
      const cwd = path.resolve(proj, a.cwd || '.');
      const files = new Set(fs.readdirSync(cwd));
      const install = !files.has('node_modules') && installCommand(files);
      if (install) {
        log(`branch ${slug}: ${install[0]} ${install[1].join(' ')}`);
        const code = await new Promise((resolve) => {
          const child = spawn(install[0], install[1], { cwd, env: { ...process.env, FLOWSTAGE: '1' } });
          entry.child = child;
          child.on('error', () => resolve(-1));
          child.on('exit', resolve);
        });
        if (code !== 0) { Object.assign(entry, { state: 'error', message: `${install[0]} ${install[1].join(' ')} failed (exit ${code}).` }); onChange(); return; }
      }
      const port = await freePort(Number(a.port || 5180) + 100);
      const url = (a.url || 'http://localhost:{port}').replaceAll('{port}', port);
      const command = a.command?.replaceAll('{port}', port);
      Object.assign(entry, { state: 'starting', url });
      onChange();
      // The project's own command, as `flowstage dev` runs it (a shell string from the owner's own manifest).
      const options = { cwd, env: { ...process.env, FLOWSTAGE: '1', PORT: String(port) } };
      const argv = a.argv ? a.argv.map((arg) => arg.replaceAll('{port}', port)) : imported ? splitCommand(command) : null;
      const child = argv ? spawn(argv[0], argv.slice(1), options) : spawn(command, { ...options, shell: true });
      child.on('error', (error) => { Object.assign(entry, { state: 'error', message: error.message }); onChange(); });
      entry.child = child;
      child.on('exit', (c) => { if (apps.get(slug) === entry) { Object.assign(entry, { state: 'error', message: `The branch’s app exited (${c}).` }); onChange(); } });
      if (await waitForUrl(url, 180000)) { entry.state = 'ready'; onChange(); }
      else if (entry.state !== 'error') { Object.assign(entry, { state: 'error', message: `The branch’s app didn’t answer at ${url}.` }); onChange(); }
    })().catch((e) => { Object.assign(entry, { state: 'error', message: e.message }); onChange(); });
    return appState(slug);
  }

  function stopApp(slug) {
    const a = apps.get(slug);
    apps.delete(slug);
    if (a?.child && a.child.exitCode === null) { try { a.child.kill(); } catch {} }
  }

  /** Flowstage's own files in this project, relative to the repo (the board, comments, cache). */
  const own = async () => { const rel = path.relative(real(await repo()), real(dir)); return OWN_FILES.map((f) => (rel ? rel.split(path.sep).join('/') + '/' : '') + f); };

  async function create(name, takenSlugs = []) {
    const t = await repo();
    const st = parseStatus(await run(t, git.status()), await own());
    if (!st.clean) throw fail(409, `The project has ${st.tracked} uncommitted ${st.tracked === 1 ? 'change' : 'changes'}. Commit ${st.tracked === 1 ? 'it' : 'them'} first: the branch starts from the last commit, and Flowstage never stashes your work.`);
    const slug = freeSlug(name, new Set([...takenSlugs, ...(await branches(t))]));
    const wt = worktreePath(home, key, slug);
    if (exists(wt)) throw fail(409, `A folder is already at ${wt}. Remove it or run flowstage check to see orphaned worktrees.`);
    fs.mkdirSync(root, { recursive: true });
    await run(t, git.worktreeAdd(wt, slug));
    await startApp(slug);
    return status(slug);
  }

  async function diff(slug) {
    const t = await repo();
    return { ...(await status(slug)), stat: (await run(t, git.diffStat(slug)).catch(() => '')).trim() };
  }

  async function cleanup(t, slug, force) {
    stopApp(slug);
    const wt = worktreePath(home, key, slug);
    if (exists(wt)) await run(t, git.worktreeRemove(wt, force));
    await run(t, git.worktreePrune()).catch(() => {});
    await run(t, git.deleteBranch(slug, force)).catch((e) => { if (!/not found/.test(e.message)) throw e; });
  }

  /** Merge the branch into the current branch: fast-forward if possible, else a merge commit. Never pushes. */
  async function merge(slug) {
    const t = await repo();
    const wt = worktreePath(home, key, slug);
    const here = parseStatus(await run(t, git.status()), await own());
    if (!here.clean) throw fail(409, `The project has ${here.tracked} uncommitted ${here.tracked === 1 ? 'change' : 'changes'}. Commit or discard ${here.tracked === 1 ? 'it' : 'them'} before merging, so the merge can’t mix with them.`);
    if (exists(wt)) {
      const there = parseStatus(await run(wt, git.status()));
      if (there.tracked) throw fail(409, `The branch has ${there.tracked} uncommitted ${there.tracked === 1 ? 'change' : 'changes'} in ${wt}. Commit ${there.tracked === 1 ? 'it' : 'them'} there first (or ask the agent to).`);
    }
    const into = (await run(t, git.head())).trim();
    let how = 'nothing to merge';
    if (Number((await run(t, git.ahead(slug))).trim()) > 0) {
      try { await run(t, git.mergeFF(slug)); how = 'fast-forward'; }
      catch {
        try { await run(t, git.merge(slug)); how = 'merge commit'; }
        catch (e) {
          // Git can also stop for another reason, such as having no name and email to sign the merge with.
          const conflict = !!(await run(t, git.conflicts()).catch(() => '')).trim();
          await run(t, git.mergeAbort()).catch(() => {});
          if (!conflict) throw fail(409, `Git could not merge, so nothing was merged and everything is as it was. Git said: ${e.message}`, { conflict: false });
          throw fail(409, `The branch conflicts with ${into}, so nothing was merged and everything is as it was. To merge by hand: git merge ${branchName(slug)}, fix the conflicts, commit. Then Drop the branch here.`, { conflict: true, detail: e.message.split('\n').slice(0, 6).join('\n') });
        }
      }
    }
    await cleanup(t, slug, false);
    return { merged: true, how, into };
  }

  /** Remove the worktree and delete the branch. Refuses if work would be lost, unless force. */
  async function drop(slug, force = false) {
    const t = await repo();
    const wt = worktreePath(home, key, slug);
    const changed = exists(wt) ? parseStatus(await run(wt, git.status())) : { tracked: 0, untracked: 0 };
    const ahead = Number((await run(t, git.ahead(slug)).catch(() => '0')).trim());
    const elsewhere = (await run(t, git.containing(slug)).catch(() => '')).split('\n').map((s) => s.trim()).filter((b) => b && b !== branchName(slug));
    const unmerged = elsewhere.length ? 0 : ahead;
    const dirty = changed.tracked + changed.untracked;
    if (!force && (dirty || unmerged)) {
      const parts = [dirty ? `${dirty} uncommitted ${dirty === 1 ? 'change' : 'changes'}` : '', unmerged ? `${unmerged} ${unmerged === 1 ? 'commit' : 'commits'} not merged anywhere` : ''].filter(Boolean);
      throw fail(409, `The branch has ${parts.join(' and ')}. Tick “discard” to drop ${dirty && unmerged ? 'them' : 'it'} anyway.`, { dirty, unmerged });
    }
    await cleanup(t, slug, true);
    return { dropped: true };
  }

  /** Worktrees under this project's folder that no page uses any more (flowstage check). */
  async function orphaned(board) {
    const t = await top();
    if (!t || !exists(root)) return [];
    const slugs = new Set((board?.pages || []).map((p) => p.branch?.slug).filter(isSlug));
    return orphans(parseWorktrees(await run(t, git.worktreeList()).catch(() => '')).map((w) => ({ ...w, path: real(w.path) })), real(root), slugs);
  }

  return {
    key, root, status, create, diff, merge, drop, orphaned, startApp, stopApp, appState,
    /** Where a static branch app's files are, for /__fs/branch/<slug>/… */
    staticRoot: (slug) => (apps.get(slug)?.kind === 'static' ? apps.get(slug).root : null),
    close() { for (const slug of [...apps.keys()]) stopApp(slug); },
    worktreeFor: (slug) => (isSlug(slug) ? worktreePath(home, key, slug) : null),
  };
}
