// The list of projects on this computer: each project's folder, its saved port, and where Flowstage looks for projects.
// It lives in ~/.flowstage/projects.json (FLOWSTAGE_HOME moves it, e.g. for tests). Zero dependencies.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import http from 'node:http';
import { readStore } from '../host/comments-core.js';
import { answersOnIPv6 } from './net.mjs';

export const MANIFEST = 'flowstage.json';
export const HOME_PORT = 4400;
export const FIRST_PORT = 4401;

export const homeDir = () => path.resolve(process.env.FLOWSTAGE_HOME || path.join(os.homedir(), '.flowstage'));
const listFile = () => path.join(homeDir(), 'projects.json');
export const logDir = () => path.join(homeDir(), 'logs');

const empty = () => ({ version: 1, homePort: HOME_PORT, locations: [], projects: [] });

/** "~/Projects/x" for display; the absolute path stays in the file. */
export function tilde(p) {
  const h = os.homedir();
  return p === h ? '~' : p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p;
}
export function untilde(p) {
  const s = String(p || '').trim();
  return path.resolve(s === '~' ? os.homedir() : s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s);
}

export async function readList() {
  try {
    const o = JSON.parse(await fsp.readFile(listFile(), 'utf8'));
    return { ...empty(), ...o, locations: o.locations || [], projects: o.projects || [] };
  } catch { return empty(); }
}

// Writes go through one queue and a temp file, so two processes (home + a dev server) never leave half a file.
let queue = Promise.resolve();
export function updateList(fn) {
  const run = queue.then(async () => {
    const list = await readList();
    const out = (await fn(list)) ?? list;
    await fsp.mkdir(homeDir(), { recursive: true });
    const tmp = `${listFile()}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(out, null, 2) + '\n');
    await fsp.rename(tmp, listFile());
    return out;
  });
  queue = run.catch(() => {});
  return run;
}

export const idFor = (dir) => crypto.createHash('sha1').update(path.resolve(dir)).digest('hex').slice(0, 10);
export const findProject = (list, key) => {
  if (!key) return null;
  const abs = (() => { try { return untilde(key); } catch { return null; } })();
  const real = abs && (() => { try { return fs.realpathSync(abs); } catch { return abs; } })();
  return list.projects.find((p) => p.id === key || p.path === abs || p.path === real) ||
    list.projects.find((p) => { try { return fs.realpathSync(p.path) === real; } catch { return false; } }) || null;
};

export function cloneRemoteFor(list, dir) {
  return Object.entries(list.importedClones || {}).find(([root]) => dir === root || dir.startsWith(root + path.sep))?.[1];
}

export function projectAt(list, dir) {
  const remote = cloneRemoteFor(list, dir);
  const project = findProject(list, dir);
  if (!remote) return project;
  return { name: path.basename(dir), path: dir, ...project, remote, trusted: project?.trusted === true };
}

/** Would http://localhost:port open something else? */
export async function portBusy(port) {
  return await answersOnIPv6(port) || new Promise((resolve) => {
    const s = http.createServer();
    s.once('error', () => resolve(true));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(false)));
  });
}

/** The next port (from FIRST_PORT, or `from`) that no project has saved and nothing is using now. */
export async function nextPort(list, { skip = [], from = FIRST_PORT } = {}) {
  const taken = new Set([list.homePort || HOME_PORT, ...list.projects.map((p) => p.port), ...skip]);
  for (let p = from; p < from + 2000; p++) {
    if (taken.has(p)) continue;
    if (!(await portBusy(p))) return p;
  }
  throw new Error(`No free port from ${from}.`);
}

/** Add a project folder (or return it if it's there). Its port is picked once and kept. */
export async function addProject(dir, { touch = false, trusted, packageManager, remote } = {}) {
  const requested = path.resolve(dir);
  if (!fs.existsSync(path.join(requested, MANIFEST))) throw new Error(`No ${MANIFEST} in ${tilde(requested)}.`);
  const abs = await fsp.realpath(requested);
  let entry;
  await updateList(async (list) => {
    entry = findProject(list, abs);
    if (!entry) {
      entry = { id: idFor(abs), path: abs, port: await nextPort(list), added: new Date().toISOString() };
      list.projects.push(entry);
    }
    const imported = remote || cloneRemoteFor(list, abs);
    if (imported) entry.remote = imported;
    if (entry.trusted !== true && (imported || trusted !== undefined)) entry.trusted = trusted ?? false;
    if (packageManager) entry.packageManager = packageManager;
    if (touch) entry.opened = new Date().toISOString();
    try { entry.name = JSON.parse(fs.readFileSync(path.join(abs, MANIFEST), 'utf8')).name || entry.name; } catch {}
    return list;
  });
  return entry;
}

export async function removeProject(key) {
  let gone = null;
  await updateList((list) => {
    gone = findProject(list, key);
    if (gone) list.projects = list.projects.filter((p) => p !== gone);
    return list;
  });
  return gone;
}

export async function setProject(id, patch) {
  let out = null;
  await updateList((list) => {
    const p = list.projects.find((x) => x.id === id);
    if (p) { Object.assign(p, patch); out = p; }
    return list;
  });
  return out;
}

export async function addLocation(dir) {
  const abs = path.resolve(dir);
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${tilde(abs)} is not a folder.`);
  await updateList((list) => {
    // A folder inside a location is already covered; a location inside the new one is folded into it.
    if (list.locations.some((l) => abs === l || abs.startsWith(l + path.sep))) return list;
    list.locations = list.locations.filter((l) => !l.startsWith(abs + path.sep)).concat(abs).sort();
    return list;
  });
  return abs;
}

export async function removeLocation(dir) {
  const abs = path.resolve(dir);
  await updateList((list) => { list.locations = list.locations.filter((l) => l !== abs); return list; });
}

/** Make sure some location covers a project folder: ~/Projects when it's in there, else its parent folder
 *  (never the home folder itself or the disk's root: that would list everything). Returns the location or null. */
export async function ensureLocationFor(dir) {
  const abs = path.resolve(dir);
  const list = await readList();
  const covering = list.locations.find((l) => abs.startsWith(l + path.sep));
  if (covering) return covering;
  const projects = path.join(os.homedir(), 'Projects');
  if (abs.startsWith(projects + path.sep) && fs.existsSync(projects)) return addLocation(projects);
  const parent = path.dirname(abs);
  if (parent === os.homedir() || parent === path.parse(parent).root || parent.split(path.sep).length < 3) return null;
  return addLocation(parent);
}

/** Projects in the locations that aren't on the list yet (leaving out hidden folders, ones said no to, and `skip`). */
export async function discover(list, { skip = [], deadline = Date.now() + 4000 } = {}) {
  const listed = new Set(list.projects.map((p) => p.path));
  const off = [...(list.hidden || []), ...(list.ignoredFound || []), ...skip];
  const inOff = (p) => off.some((h) => p === h || p.startsWith(h + path.sep));
  const out = [];
  for (const l of list.locations) {
    for (const f of await scan(l, { depth: 4, deadline })) if (!listed.has(f.path) && !inOff(f.path) && !f.broken) out.push(f);
  }
  return out;
}

/** The default location: ~/Projects when it exists. */
export function defaultLocations() {
  const p = path.join(os.homedir(), 'Projects');
  return fs.existsSync(p) ? [p] : [];
}

// ---------- scanning a folder for flowstage.json ----------
export const SKIP_DIRS = new Set(['node_modules', '.git', '.flowstage', 'dist', 'build', 'out', '.next', '.cache', 'Library', 'vendor', 'Pods', 'DerivedData', 'target', '.venv', 'venv', '__pycache__', 'flowstage-export']);

/** Folders under `root` (to `depth` levels) that hold a flowstage.json. Scaffold templates are left out. */
export async function scan(root, { depth = 4, limit = 400, deadline = Date.now() + 8000 } = {}) {
  const out = [];
  const walk = async (dir, d) => {
    if (out.length >= limit || Date.now() > deadline) return;
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (ents.some((e) => e.isFile() && e.name === MANIFEST)) {
      try {
        const m = JSON.parse(await fsp.readFile(path.join(dir, MANIFEST), 'utf8'));
        if (!/__NAME__/.test(m.name || '')) out.push({ path: dir, name: m.name || path.basename(dir) });
      } catch { out.push({ path: dir, name: path.basename(dir), broken: true }); }
    }
    if (d >= depth) return;
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      await walk(path.join(dir, e.name), d + 1);
    }
  };
  await walk(path.resolve(root), 0);
  return out;
}

/** Folders worth offering as a location: common code folders that hold projects. */
export async function suggestLocations(list) {
  const h = os.homedir();
  const cands = ['Code', 'code', 'Developer', 'dev', 'src', 'work', 'Work', 'Documents', 'Desktop', 'repos', 'git', 'Sites']
    .map((n) => path.join(h, n)).filter((p) => fs.existsSync(p));
  const seen = new Set();
  const out = [];
  for (const c of cands) {
    let real; try { real = fs.realpathSync(c); } catch { continue; }
    if (seen.has(real)) continue;
    seen.add(real);
    if (list.locations.some((l) => c === l || c.startsWith(l + path.sep))) continue;
    const found = await scan(c, { depth: 3, deadline: Date.now() + 2500 });
    out.push({ path: c, found: found.map((f) => f.path) });
  }
  return out.sort((a, b) => b.found.length - a.found.length);
}

// ---------- status: what a project's own files say about it ----------
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** The dev server running this project, from .flowstage/server.json (its pid must still be alive). */
export function serverOf(dir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, '.flowstage', 'server.json'), 'utf8'));
    return s.pid && alive(s.pid) ? s : null;
  } catch { return null; }
}

/** The card's picture: .flowstage/cover.png (taken by the dev server), else the newest canvas picture. */
function coverOf(dir) {
  const own = path.join(dir, '.flowstage', 'cover.png');
  if (fs.existsSync(own)) return own;
  const d = path.join(dir, '.flowstage', 'shots');
  try {
    let best = null;
    for (const f of fs.readdirSync(d)) {
      if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
      const t = fs.statSync(path.join(d, f)).mtimeMs;
      if (!best || t > best.t) best = { f, t };
    }
    return best ? path.join(d, best.f) : null;
  } catch { return null; }
}

/** Everything the projects home shows about one project. Cheap: a few small files. */
export async function statusOf(p) {
  const dir = p.path;
  const out = { id: p.id, path: dir, display: tilde(dir), port: p.port, opened: p.opened || null, added: p.added || null, key: p.key || null, trusted: p.trusted, packageManager: p.packageManager };
  if (!fs.existsSync(path.join(dir, MANIFEST))) return { ...out, missing: true, name: p.name || path.basename(dir) };
  let m = {};
  try { m = JSON.parse(await fsp.readFile(path.join(dir, MANIFEST), 'utf8')); } catch { out.broken = true; }
  out.name = m.name || path.basename(dir);
  out.logo = typeof m.logo === 'string' ? m.logo : null;
  out.screens = (m.screens || []).length;
  out.flows = (m.flows || []).length;
  const devices = new Set();
  for (const s of m.prototype?.surfaces || []) devices.add(s.device || m.defaults?.device);
  if (!devices.size && m.defaults?.device) devices.add(m.defaults.device);
  out.devices = [...devices].filter(Boolean);
  const srv = serverOf(dir);
  out.running = !!srv;
  if (srv) { out.livePort = srv.port; out.hosting = !!srv.hosting; out.pid = srv.pid; }
  try {
    const store = readStore(await fsp.readFile(path.join(dir, 'comments.json'), 'utf8'));
    const open = store.comments.filter((x) => !x.resolved);
    out.comments = open.length;
    out.tasks = open.filter((x) => x.task && x.task.status !== 'done').length;
  } catch { out.comments = 0; out.tasks = 0; }
  try {
    const rec = JSON.parse(await fsp.readFile(path.join(dir, '.flowstage', 'published.json'), 'utf8'));
    out.published = Object.entries(rec.sites || {}).filter(([, x]) => x.url).map(([to, x]) => ({ to, url: x.url, code: x.code || null, at: x.at || null }));
  } catch { out.published = []; }
  const cov = coverOf(dir);
  out.cover = cov ? Math.round(fs.statSync(cov).mtimeMs) : 0; // its time: the page's cache key
  out.coverScreen = m.cover || null;
  return out;
}
export { coverOf };
