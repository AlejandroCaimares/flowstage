// Two branches that changed the same lines. Git works out the merge beside the project (git merge-tree), an agent or the
// person settles the files where both changed the same place in a copy outside it, and only the finished result is committed.
// Until then the project, its branch and its index are as they were: there is nothing to clean up after "Cancel".
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { copyDir } from './workcopy.mjs';
import { taskReply } from '../host/chat-core.js';

const fail = (status, error) => Object.assign(new Error(error), { status });
const MARK = /^(<{7}|\|{7}|>{7})( |$)/m, MOST = 30000, DIFF = 40000;
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const byId = (x) => Array.isArray(x) && x.length > 0 && x.every((y) => isObject(y) && typeof y.id === 'string');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Three versions of JSON where lists hold things with an id (comments and their replies): both sides' additions and edits stay. */
export function mergeJson(base, ours, theirs) {
  if (same(ours, theirs) || same(theirs, base)) return ours;
  if (same(ours, base)) return theirs;
  const list = [ours, theirs].some(byId) && [base, ours, theirs].every((x) => x === undefined || byId(x) || (Array.isArray(x) && !x.length));
  if (!list && !(isObject(ours) && isObject(theirs))) return ours === undefined ? theirs : ours; // changed twice: this branch's; deleted and changed: the change
  const read = (x) => (list ? new Map((x || []).map((y) => [y.id, y])) : new Map(Object.entries(x || {})));
  const [b, o, t] = [base, ours, theirs].map(read), out = [];
  for (const key of new Set([...o.keys(), ...t.keys()])) {
    const value = mergeJson(b.get(key), o.get(key), t.get(key));
    if (value !== undefined) out.push([key, value]);
  }
  return list ? out.map((x) => x[1]) : Object.fromEntries(out);
}

/** git merge-tree -z → { tree, files: [{ path, stages: { 1|2|3: { mode, oid } } }] }. 1: before, 2: ours, 3: theirs. */
export function parseMergeTree(text) {
  const [tree, ...rows] = String(text).split('\0'), files = new Map();
  for (const row of rows) {
    const m = /^(\d{6}) ([0-9a-f]{40,64}) ([123])\t([^]+)$/.exec(row);
    if (!m) continue;
    if (!files.has(m[4])) files.set(m[4], { path: m[4], stages: {} });
    files.get(m[4]).stages[m[3]] = { mode: m[1], oid: m[2] };
  }
  return { tree, files: [...files.values()] };
}

const revertPrompt = ({ subject, files }) => `One commit of this project, "${subject}", is being taken out again. Later commits changed the same place in these files:

${files.map((f) => `- ${f.path}${f.ours.length ? `\n  changed since by: ${f.ours.join('; ')}` : ''}`).join('\n')}

In each file, such a place looks like this:
<<<<<<< how it is now
||||||| how it was right after that commit
======= how it was before that commit
>>>>>>>

Edit the files so that what that commit did is gone and what the later commits did stays, and remove every one of those marker lines. Change nothing else: no clean-up, no new files. Do not run git. This folder is a copy; the person checks your result before it is used.

Then answer in two to four short sentences for a designer, not a programmer: what was taken out, what you kept, and anything that was lost. No file names unless they help.`;
export const solvePrompt = ({ ours, theirs, files, revert }) => (revert ? revertPrompt({ subject: revert, files }) : `Two branches of this project are being merged: "${ours}" and "${theirs}". Both changed the same place in these files:

${files.map((f) => `- ${f.path}${f.ours.length ? `\n  on ${ours}: ${f.ours.join('; ')}` : ''}${f.theirs.length ? `\n  on ${theirs}: ${f.theirs.join('; ')}` : ''}`).join('\n')}

In each file, such a place looks like this:
<<<<<<< what ${ours} has
||||||| what it was before
======= what ${theirs} has
>>>>>>>

Edit the files so that what both branches wanted is in, and remove every one of those marker lines. When both cannot be kept, keep what fits the rest of the project best. Change nothing else: no clean-up, no new files. Do not run git. This folder is a copy; the person checks your result before it is used.

Then answer in two to four short sentences for a designer, not a programmer: what each branch had changed, what you kept, and anything that was lost. No file names unless they help.`);

/**
 * git(cwd, args, input, options) → { out, code }. agent(cwd, prompt, show) → { name, stop, turn: Promise }.
 * pictures: optional, { now(id, screen, theme), next(id, folder, screen, theme, signal), drop(id) }. changed(): something to show.
 */
export function createMerges({ dir, git, agent, pictures, changed = () => {}, log = () => {} }) {
  let now = null; // the merge being settled
  const home = () => copyDir(dir, 'merge');
  const clear = () => fsp.rm(home(), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  const out = async (...a) => (await git(...a)).out;

  /** What merging these two commits meets: [] when nothing, null when this git cannot tell. */
  async function look(top, ours, theirs, base) {
    const r = await git(top, ['-c', 'merge.conflictStyle=diff3', 'merge-tree', '--write-tree', '--no-messages', '-z', base ? `--merge-base=${base}` : '--allow-unrelated-histories', ours, theirs], '', { ok: [0, 1] }).catch(() => null);
    if (!r) return null; // before git 2.38
    return r.code === 0 ? { tree: r.out.split('\0')[0], files: [] } : parseMergeTree(r.out);
  }

  return {
    look,
    /** Keep a merge that needs someone. → the same as public(). */
    async open(at, { of, ours, theirs, met, base: from, ...more }) {
      if (now) await this.drop();
      const blob = async (s) => (s ? out(at.top, ['cat-file', 'blob', s.oid]) : null), list = [];
      const base = from || (await out(at.top, ['merge-base', ours.sha, theirs.sha]).catch(() => '')).trim();
      const said = async (sha, file) => (base ? (await out(at.top, ['--literal-pathspecs', 'log', '-5', '--no-merges', '--format=%s', `${base}..${sha}`, '--', file]).catch(() => '')).split('\n').filter(Boolean) : []);
      for (const f of met.files) {
        const { 1: b, 2: o, 3: t } = f.stages;
        // Moved to two places, a folder against a file, a repository inside this one: for someone who knows git.
        if ((!o && !t) || [b, o, t].some((s) => s && !/^100/.test(s.mode)) || (!b && !(o && t))) throw fail(409, of === 'revert' ? `Later commits moved ${f.path}, or made it into something else. Nothing was reverted. Ask an agent to take out “${more.subject}”.`
          : `Both branches moved ${f.path}, or made it into something else. Nothing was merged. Ask an agent to merge “${theirs.name}” into “${ours.name}”.`);
        const [was, mine, other] = await Promise.all([blob(b), blob(o), blob(t)]);
        const text = o && t && ![was, mine, other].some((x) => x?.includes('\0') || x?.includes('\ufffd'));
        const item = { path: f.path, stages: f.stages, kind: o && t ? (text ? 'text' : 'file') : o ? 'deleted-there' : 'deleted-here', how: text ? 'agent' : o || of === 'revert' ? 'ours' : 'theirs' };
        if (text && f.path === (at.rel ? `${at.rel}/comments.json` : 'comments.json')) {
          try { item.data = JSON.stringify(mergeJson(JSON.parse(was || '{}'), JSON.parse(mine), JSON.parse(other)), null, 2) + '\n'; item.how = 'both'; } catch {}
        }
        if (text && item.how === 'agent') [item.ours, item.theirs] = await Promise.all([said(ours.sha, f.path), said(theirs.sha, f.path)]);
        list.push(item);
      }
      now = { id: crypto.randomUUID(), of, ours, theirs, tree: met.tree, files: list, status: 'open', ...more };
      changed();
    },
    /** What the panel shows, while the branch is still where it was. */
    public(branch, sha) { // trees: what to compare
      if (!now || now.branch !== branch || now.at !== sha) return null;
      const { id, of, ours, theirs, status, files, agentName, parts = [], text, error, diff, pictured } = now;
      return { id, of, subject: now.subject, trees: now.tree2 && { before: sha, after: now.tree2 }, ours: ours.name, theirs: theirs.name, where: theirs.where || null, status, agentName, text, error, diff, pictured: !!pictured,
        steps: parts.filter((p) => p.type === 'step').map((p) => p.label).slice(-20), files: files.map((f) => ({ path: f.path, kind: f.kind, how: f.how })) };
    },
    get current() { return now; },
    working: () => now?.status === 'working',
    async drop(id) {
      if (!now || (id && now.id !== id)) return;
      const { id: was, run, over } = now;
      now = null; run?.stop(); over?.abort();
      pictures?.drop(was);
      await clear(); changed();
    },
    /** how: { file: 'agent' | 'ours' | 'theirs' }. Comes back at once; the rest is told through changed(). */
    async solve(at, { id, how = {}, screen, theme }) {
      const m = now;
      if (!m || m.id !== id) throw fail(409, 'This merge is not open any more.');
      if (m.status === 'working') return;
      for (const f of m.files) {
        const x = how[f.path];
        if (x === undefined || f.how === 'both') continue;
        if (!['ours', 'theirs', ...(f.kind === 'text' ? ['agent'] : [])].includes(x)) throw fail(400, 'Choose what to keep for each file.');
        f.how = x;
      }
      Object.assign(m, { status: 'working', parts: [], text: '', error: null, diff: '', tree2: null, pictured: false, agentName: null, run: null, over: new AbortController() });
      const over = () => now !== m || m.stopped, { signal } = m.over;
      m.stopped = false;
      changed();
      (async () => {
        const folder = home(), work = path.join(folder, 'work'), env = { GIT_DIR: at.gitDir, GIT_WORK_TREE: work, GIT_INDEX_FILE: path.join(folder, 'index') };
        const here = (args, input) => git(work, args, input, { env });
        await fsp.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        await fsp.mkdir(work, { recursive: true, mode: 0o700 });
        await here(['read-tree', m.tree]);
        // A very large repository: the project and the files in question will do.
        const many = (await out(at.top, ['ls-tree', '-r', '--name-only', '-z', m.tree])).split('\0').length > MOST;
        if (!many) await here(['checkout-index', '-u', '-f', '-a']);
        else await here(['checkout-index', '-u', '-f', '-z', '--stdin'], [...new Set([...(await out(at.top, ['ls-tree', '-r', '--name-only', '-z', m.tree, '--', at.rel || '.'])).split('\0').filter(Boolean), ...m.files.map((f) => f.path)])].join('\0'));
        const fileOf = (f) => path.join(work, f.path);
        for (const f of m.files) {
          if (f.how === 'agent') continue;
          if (f.how === 'both') { await fsp.writeFile(fileOf(f), f.data); await here(['update-index', '--add', '--', f.path]); continue; }
          const s = f.stages[f.how === 'ours' ? 2 : 3];
          if (s) { await here(['update-index', '--add', '--cacheinfo', `${s.mode},${s.oid},${f.path}`]); await here(['checkout-index', '-u', '-f', '--', f.path]); }
          else { await here(['update-index', '--force-remove', '--', f.path]); await fsp.rm(fileOf(f), { force: true }); }
        }
        // Dependencies are shared, not copied.
        for (const part of new Set(['', at.rel])) await fsp.symlink(path.join(at.top, part, 'node_modules'), path.join(work, part, 'node_modules'), 'junction').catch(() => {});
        const ask = m.files.filter((f) => f.how === 'agent');
        const left = async () => {
          const bad = [];
          for (const f of ask) {
            const data = await fsp.readFile(fileOf(f), 'utf8').catch(() => null);
            let why = data === null ? 'is gone' : MARK.test(data) ? 'still shows both versions between <<<<<<< and >>>>>>>' : '';
            if (!why && f.path.endsWith('.json')) { try { JSON.parse(data); } catch { why = 'is not valid JSON'; } }
            if (why) bad.push({ path: f.path, why });
          }
          return bad;
        };
        if (ask.length) {
          const say = async (prompt) => {
            if (over()) return { parts: [] };
            const earlier = m.parts;
            m.run = await agent(work, prompt, (parts) => { m.parts = [...earlier, ...parts]; changed('soon'); });
            if (over()) m.run.stop(); // stopped while it was starting
            m.agentName = m.run.name; changed();
            const turn = await m.run.turn;
            m.parts = [...earlier, ...turn.parts];
            if (turn.error && !over()) throw new Error(turn.error);
            return turn;
          };
          const names = { ours: m.ours.name, theirs: m.theirs.name, revert: m.of === 'revert' && m.subject };
          let turn = await say(solvePrompt({ ...names, files: ask })), bad = over() ? [] : await left();
          m.text = taskReply(turn.parts).text;
          if (bad.length) {
            await say(`${solvePrompt({ ...names, files: ask })}\n\nSomeone began already. These are not finished:\n${bad.map((x) => `- ${x.path} ${x.why}`).join('\n')}`);
            bad = over() ? [] : await left();
          }
          if (over()) return;
          if (bad.length) throw new Error(`${m.agentName} did not finish: ${bad.map((x) => `${x.path} ${x.why}`).join(', ')}. Nothing was merged.`);
          for (const f of ask) await here(['update-index', '--add', '--', f.path]);
          // A file beside them that had to change too: it is in the result, and in what the person sees of it.
          const also = (await here(['diff-files', '--name-only', '--diff-filter=M', '-z'])).out.split('\0').filter(Boolean);
          if (also.length) await here(['update-index', '-z', '--stdin'], also.join('\0') + '\0');
          m.also = also;
        }
        if (over()) return;
        m.tree2 = (await here(['write-tree'])).out.trim();
        // What is different from a merge in which this branch wins: the places that were settled.
        const diff = await out(at.top, ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '-U2', m.ours.sha, m.tree2, '--', ...m.files.filter((f) => f.how !== 'both').map((f) => f.path), ...(m.also || [])]).catch(() => '');
        m.diff = diff.length > DIFF ? diff.slice(0, DIFF) + '\n…' : diff;
        m.status = 'ready'; changed();
        if (!pictures || !screen) return;
        await Promise.all([pictures.now(m.id, screen, theme), pictures.next(m.id, path.join(work, at.rel), screen, theme, signal)]).then(() => { if (!over()) { m.pictured = true; changed(); } }, (error) => { if (!over()) log(`No picture of the merge: ${error.message}`); });
      })().catch((error) => { if (!over()) Object.assign(m, { status: 'error', error: error.message }); }).finally(() => {
        m.run = null;
        if (m.stopped && now === m) { m.status = 'open'; m.stopped = false; }
        changed();
      });
    },
    stop(id) { if (now?.id === id && now.status === 'working') { now.stopped = true; now.run?.stop(); } },
    /** The project gets the result: git's own merge commit, with the project's checks. Or nothing changes, and it says why. */
    async commit(at, m) {
      await git(at.top, ['merge', '--quiet', '--no-commit', '--no-ff', '-s', 'ours', m.theirs.sha]); // a merge of these two, that changes no file yet
      try {
        // Goes file by file from what is committed to the result, and refuses to touch one that was changed since.
        await git(at.top, ['read-tree', '-m', '-u', m.ours.sha, m.tree2]);
        await git(at.top, ['commit', '--quiet', '-m', m.message]);
      } catch (error) { await git(at.top, ['merge', '--abort']).catch(() => {}); throw error; }
    },
    close() { now?.run?.stop(); now?.over?.abort(); },
  };
}
