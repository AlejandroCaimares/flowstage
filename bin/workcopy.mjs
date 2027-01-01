// A copy of the project for one agent to work in, so several can work at once. sync() brings the two together,
// file by file, against what both last had in common (base):
//   only the agent changed it  → into the project        only the project changed it → into the copy
//   both changed it            → merged, or, where the same lines changed, back to the agent to sort out (the project is left alone)
// Nothing newer in the project is ever overwritten. Lives in ~/.flowstage/agents, outside the project and its watchers.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { homeDir } from './projects.mjs';

const SKIP = new Set(['node_modules', '.git', '.flowstage', 'flowstage-export', '.DS_Store', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache', '.dart_tool', '.gradle', '.venv', '__pycache__']);
const OWN = new Set(['comments.json']); // the person's: agents answer through Flowstage
const MOST = 30000; // files
const short = (v) => crypto.createHash('sha1').update(String(v)).digest('hex').slice(0, 16);
const skipped = (p) => OWN.has(p) || /(^|\/)\.comments\.json\./.test(p) || p.split('/').some((x) => SKIP.has(x) || x.endsWith('.fs-part'));
const MARK = /^<{7} /m;

/** Every copy made for this project. */
export const copiesDir = (root) => path.join(homeDir(), 'agents', short(fs.realpathSync(root)));
export const copyDir = (root, id) => path.join(copiesDir(root), short(id));
export const removeCopy = (root, id) => fsp.rm(copyDir(root, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

async function walk(root) {
  const out = [];
  const into = async (dir, rel) => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (skipped(p)) continue;
      if (e.isDirectory()) await into(path.join(dir, e.name), p);
      else if (e.isFile()) out.push(p);
      if (out.length > MOST) throw new Error(`This project has more than ${MOST.toLocaleString('en')} files, too many to copy for an agent.`);
    }
  };
  await into(root, '');
  return out;
}
const git = (cwd, args, input) => new Promise((resolve) => {
  const child = execFile('git', args, { cwd, maxBuffer: 64e6, encoding: 'buffer' }, (error, out) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : 255) : 0, out }));
  child.stdin?.on('error', () => {});
  child.stdin?.end(input ?? '');
});
const split = (buf) => buf.toString('utf8').split('\0').filter(Boolean);
/** The project's own files: what git would keep, or everything but dependencies and caches. */
async function listProject(root) {
  const r = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const files = r.code ? [] : [...new Set(split(r.out))].filter((p) => !skipped(p) && !p.startsWith('../'));
  return files.includes('flowstage.json') && files.length <= MOST ? files : walk(root);
}
/** New files in the copy that git ignores in the project (build output) stay there. */
async function notIgnored(root, files) {
  if (!files.length) return files;
  const r = await git(root, ['check-ignore', '-z', '--stdin'], files.join('\0'));
  const ignored = new Set(r.code === 0 ? split(r.out) : []);
  // A project that is itself ignored by the repository around it: every file would be.
  return ignored.size === files.length && (await git(root, ['check-ignore', '-q', 'flowstage.json'])).code === 0 ? files : files.filter((f) => !ignored.has(f));
}

const statOf = (file) => fsp.lstat(file).catch((e) => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; });
const sign = (s) => (s ? `${s.mtimeMs}:${s.size}:${s.ino}` : '');
const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));
const parses = (buf) => { try { JSON.parse(buf.toString('utf8')); return true; } catch { return false; } };

/** Three versions of one text file. → { clean, data } */
async function merge(mine, base, theirs, tmp) {
  if ([mine, base, theirs].some((x) => x.includes(0))) return { clean: false, data: null };
  const names = ['mine', 'base', 'theirs'].map((n) => path.join(tmp, `merge-${n}-${crypto.randomUUID()}`));
  try {
    await Promise.all([mine, base, theirs].map((x, i) => fsp.writeFile(names[i], x)));
    const r = await git(tmp, ['merge-file', '-p', '-L', 'your change', '-L', 'before', '-L', 'newer in the project', ...names]);
    return r.code >= 128 ? { clean: false, data: null } : { clean: r.code === 0, data: r.out };
  } finally { await Promise.all(names.map((n) => fsp.rm(n, { force: true }))); }
}

const queues = new Map(); // project -> the sync that is running: one at a time

/** The copy for a task: made the first time, used again when the person answers. */
export async function openCopy(rootPath, id) {
  const root = await fsp.realpath(rootPath), home = copyDir(root, id), base = path.join(home, 'base');
  let work = path.join(home, 'work');
  const indexFile = path.join(home, 'index.json');
  let index = null; // path -> [the project's file, the copy's file] as last seen
  try { index = new Map(JSON.parse(await fsp.readFile(indexFile, 'utf8'))); } catch {}
  if (!index) {
    await fsp.rm(home, { recursive: true, force: true });
    await fsp.mkdir(work, { recursive: true, mode: 0o700 });
    await fsp.mkdir(base, { recursive: true });
    index = new Map();
    const files = await listProject(root);
    for (let i = 0; i < files.length; i += 32) {
      await Promise.all(files.slice(i, i + 32).map(async (p) => {
        const from = path.join(root, p), s = await statOf(from);
        if (!s?.isFile()) return;
        // A clone where the disk can do that: no space used until one of them changes.
        for (const to of [base, work]) {
          await fsp.mkdir(path.dirname(path.join(to, p)), { recursive: true });
          await fsp.copyFile(from, path.join(to, p), fs.constants.COPYFILE_FICLONE);
        }
        index.set(p, ['', '']); // compared in full the first time
      }));
    }
    // Dependencies are shared, not copied: the agent reads them, and Flowstage never brings changes to them back.
    if (fs.existsSync(path.join(root, 'node_modules'))) await fsp.symlink(path.join(root, 'node_modules'), path.join(work, 'node_modules'), 'junction').catch(() => {});
    await save();
  }
  work = await fsp.realpath(work);
  async function save() {
    await fsp.writeFile(indexFile + '.part', JSON.stringify([...index]));
    await fsp.rename(indexFile + '.part', indexFile);
  }
  async function read(dir, p) {
    const s = await statOf(path.join(dir, p));
    if (s && !s.isFile()) return { s, data: undefined }; // a link or a folder: left alone
    return { s, data: s ? await fsp.readFile(path.join(dir, p)) : null };
  }
  async function put(dir, p, data, mode) {
    const file = path.join(dir, p);
    if (data === null) { await fsp.rm(file, { force: true }); return; }
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const real = await fsp.realpath(path.dirname(file)), top = await fsp.realpath(dir);
    if (real !== top && !real.startsWith(top + path.sep)) throw new Error(`${p} is outside the project.`);
    const part = `${file}.${crypto.randomUUID().slice(0, 8)}.fs-part`;
    try { await fsp.writeFile(part, data, mode ? { mode } : {}); await fsp.rename(part, file); } catch (e) { await fsp.rm(part, { force: true }); throw e; }
  }

  async function syncNow(land) {
    if (!(await statOf(work))?.isDirectory()) throw new Error('The agent’s copy of the project is gone.');
    const fresh = async (list) => list.filter((p) => !index.has(p));
    const paths = new Set([...index.keys(), ...await fresh(await listProject(root)), ...await notIgnored(root, await fresh(await walk(work)))]);
    const landed = [], open = [], plan = [];
    let missed = false;
    for (const p of paths) {
      const [a, b] = await Promise.all([statOf(path.join(root, p)), statOf(path.join(work, p))]);
      const was = index.get(p);
      if (was && was[0] && was[0] === sign(a) && was[1] === sign(b)) continue;
      const [theirs, mine, old] = await Promise.all([read(root, p), read(work, p), read(base, p)]);
      if (theirs.data === undefined || mine.data === undefined) continue;
      plan.push({ p, theirs, mine, old: old.data });
    }
    // A copy that lost most of its files did not mean to delete the project.
    const gone = plan.filter((x) => x.mine.data === null && x.old !== null && same(x.theirs.data, x.old));
    if (gone.length > Math.max(10, index.size * 0.3)) throw new Error(`The agent’s copy is missing ${gone.length} files, so nothing was brought back.`);
    for (const { p, theirs, mine, old } of plan) {
      const toBase = (data) => put(base, p, data);
      const done = async () => { index.set(p, [sign(await statOf(path.join(root, p))), sign(await statOf(path.join(work, p)))]); };
      if (same(theirs.data, mine.data)) { await toBase(mine.data); await done(); continue; }
      if (same(mine.data, old)) { await put(work, p, theirs.data, theirs.s?.mode); await toBase(theirs.data); await done(); continue; }
      let bring = mine.data;
      if (!same(theirs.data, old)) {
        // Both changed it.
        const m = theirs.data && mine.data && old ? await merge(mine.data, old, theirs.data, home) : { clean: false, data: null };
        if (!m.clean) {
          // The agent gets the newer version (with both, where its text can show them) and changes it again.
          if (m.data || theirs.data) await put(work, p, m.data || theirs.data, theirs.s?.mode);
          await toBase(theirs.data);
          open.push({ file: p, why: theirs.data === null ? 'was deleted in the project' : m.data ? 'changed in the same lines' : 'changed in the project too' });
          continue;
        }
        await put(work, p, m.data, mine.s.mode);
        await toBase(theirs.data);
        bring = m.data;
      }
      if (!land) continue;
      if (bring && MARK.test(bring.toString('latin1')) && !(theirs.data && MARK.test(theirs.data.toString('latin1')))) { open.push({ file: p, why: 'still has both versions in it' }); continue; }
      if (bring && p.endsWith('.json') && !parses(bring) && (!theirs.data || parses(theirs.data))) { open.push({ file: p, why: 'is not valid JSON' }); continue; }
      if (sign(await statOf(path.join(root, p))) !== sign(theirs.s)) { missed = true; continue; } // saved this very moment: the next round merges it
      await put(root, p, bring, theirs.s?.mode || mine.s?.mode);
      await toBase(bring);
      await done();
      landed.push(p);
    }
    await save();
    return { landed, open, missed };
  }

  return {
    dir: work,
    /** Bring both up to date. land: false only brings the project's news to the agent. → { landed: [file], open: [{ file, why }] } */
    sync({ land = true } = {}) {
      const run = Promise.resolve(queues.get(root)).then(async () => {
        const landed = [];
        for (let round = 0; ; round++) {
          const r = await syncNow(land);
          landed.push(...r.landed);
          if (!r.missed || r.open.length) return { landed, open: r.open };
          if (round === 4) throw new Error('The project kept changing, so the agent’s work could not be brought in.');
          await new Promise((next) => setTimeout(next, 200));
        }
      });
      queues.set(root, run.catch(() => {}));
      return run;
    },
    remove: () => removeCopy(root, id),
  };
}
