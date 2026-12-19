// Design systems on this computer, kept in ~/.flowstage/design-systems.json (FLOWSTAGE_HOME moves it), like projects.json.
// A project connects by COPYING tokens/, the Storybook build and docs/ and keeping a link ("library" in flowstage.json),
// so it can pull updates later. Pull-only: nothing here writes back to the library. Zero dependencies.
import { commitPull } from './library-history.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homeDir, MANIFEST, untilde } from './projects.mjs';
import { projectTokens } from './tokens.mjs';
import { enrichStories } from './components.mjs';
import { readStoryIndex } from '../host/components-core.js';
import { dtcgLeaves, diffLibrary, mergeDtcg, signatures } from '../host/library-core.js';

export const SOURCE_KINDS = ['folder', 'git', 'figma', 'storybook', 'design-md'];
const file = () => path.join(homeDir(), 'design-systems.json');
const cacheDir = (id) => path.join(homeDir(), 'design-systems', id);
export const BASE_FILE = '.flowstage-library/base.json';
const COPY_DIRS = ['tokens', 'docs'];

const empty = () => ({ version: 1, systems: [] });
export async function readSystems() {
  try { const o = JSON.parse(await fsp.readFile(file(), 'utf8')); return { ...empty(), ...o, systems: o.systems || [] }; } catch { return empty(); }
}
let queue = Promise.resolve();
export function updateSystems(fn) {
  const run = queue.then(async () => {
    const list = await readSystems();
    const out = (await fn(list)) ?? list;
    await fsp.mkdir(homeDir(), { recursive: true });
    const tmp = `${file()}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(out, null, 2) + '\n');
    await fsp.rename(tmp, file());
    return out;
  });
  queue = run.catch(() => {});
  return run;
}

const sha = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** Where the library's files are on disk: the folder itself, or a Git clone kept under ~/.flowstage. Null for sources with no files. */
export function sourceDir(system, { fetch = false } = {}) {
  const { kind, ref } = system.source;
  if (kind === 'folder') return untilde(ref);
  if (kind === 'git') {
    const dir = cacheDir(system.id);
    if (!fs.existsSync(path.join(dir, '.git'))) {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      execFileSync('git', ['clone', '--depth', '1', '--', ref, dir], { stdio: 'pipe', timeout: 120000 });
    } else if (fetch) {
      execFileSync('git', ['-C', dir, 'pull', '--ff-only'], { stdio: 'pipe', timeout: 120000 });
    }
    return dir;
  }
  return null;
}

/** Which Storybook folder the library ships (relative), if it is a local one. */
function storybookOf(dir) {
  const m = readJson(path.join(dir, MANIFEST));
  const s = m?.components?.storybook;
  const rel = typeof s === 'string' && !/^https?:/.test(s) ? s : 'storybook-static/';
  if (!rel || rel.includes('\\') || path.isAbsolute(rel) || rel.split('/').some(part=>part==='..' || part==='.')) return null;
  return fs.existsSync(path.join(dir, rel)) ? rel.replace(/\/?$/, '/') : null;
}

function libraryCatalog(dir) {
  const config=readJson(path.join(dir,MANIFEST))?.components;
  const sb=storybookOf(dir);
  let stories=[];
  if (sb) for (const index of ['index.json','stories.json']) {
    try {stories=readStoryIndex(readJson(path.join(dir,sb,index)));break;} catch {}
  }
  const entries=enrichStories(stories,dir,config).filter(story=>Object.keys(story.entry).length);
  return {...config?.catalog,...Object.fromEntries(entries.map(story=>[story.id,story.entry]))};
}

/** A short fingerprint of what a project would copy. */
export function versionOf(dir) {
  const h = crypto.createHash('sha1');
  const sb = storybookOf(dir);
  h.update(JSON.stringify(libraryCatalog(dir)));
  for (const d of [...COPY_DIRS, ...(sb ? [sb.replace(/\/$/, '')] : [])]) {
    const root = path.join(dir, d);
    if (!fs.existsSync(root)) continue;
    for (const f of walk(root)) { h.update(d + '/' + f + '\0'); h.update(fs.readFileSync(path.join(root, f))); }
  }
  return h.digest('hex').slice(0, 10);
}

/** Add a design system to the list. A folder or Git source is read now so its version is known. */
export async function addSystem({ name, kind, ref }) {
  if (!SOURCE_KINDS.includes(kind)) throw new Error(`Source must be one of ${SOURCE_KINDS.join(', ')}.`);
  ref = String(ref || '').trim();
  if (!ref) throw new Error('Say where the design system is.');
  if (kind === 'folder') {
    ref = untilde(ref);
    if (!fs.statSync(ref, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${ref} is not a folder.`);
  } else if (kind === 'design-md') {
    ref = /^https?:/.test(ref) ? ref : untilde(ref);
    if (!/^https?:/.test(ref) && !fs.existsSync(ref)) throw new Error(`${ref} does not exist.`);
  } else if (['figma', 'storybook'].includes(kind) || kind === 'git') {
    if (!/^(https?:|git@|ssh:)/.test(ref)) throw new Error(`A ${kind} source needs a URL.`);
    if (kind === 'figma' && !/figma\.com\//.test(ref)) throw new Error('That is not a Figma file URL.');
  }
  const id = crypto.createHash('sha1').update(kind + ref).digest('hex').slice(0, 10);
  const system = { id, name: '', source: { kind, ref }, version: null, added: new Date().toISOString(), updatedAt: new Date().toISOString() };
  let dir = null;
  try { dir = sourceDir(system); } catch (e) { throw new Error(`Could not read the Git repository: ${String(e.stderr || e.message).split('\n')[0]}`); }
  if (dir) {
    system.version = versionOf(dir);
    system.name = readJson(path.join(dir, MANIFEST))?.name || '';
  }
  system.name = String(name || '').trim() || system.name || (kind === 'folder' || kind === 'design-md' ? path.basename(ref).replace(/\.md$/i, '') : new URL(ref.startsWith('git@') ? 'https://x/' : ref).pathname.split('/').filter(Boolean).pop()?.replace(/\.git$/, '') || 'Design system');
  let out;
  await updateSystems((list) => {
    const at = list.systems.findIndex((s) => s.id === id);
    if (at >= 0) { list.systems[at] = { ...list.systems[at], ...system, name: system.name, added: list.systems[at].added }; out = list.systems[at]; }
    else { list.systems.push(system); out = system; }
    return list;
  });
  return out;
}

export async function removeSystem(id) {
  let gone = null;
  await updateSystems((list) => { gone = list.systems.find((s) => s.id === id) || null; list.systems = list.systems.filter((s) => s.id !== id); return list; });
  return gone;
}

const copyFile = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
function copyTree(from, to) { for (const f of walk(from)) copyFile(path.join(from, f), path.join(to, f)); }

const tokenMap = (dir) => signatures([...projectTokens(dir, readJson(path.join(dir, MANIFEST)) || {}).tokens.values()]);
const baseOf = (project) => readJson(path.join(project, BASE_FILE)) || { tokens: {}, files: {} };
function fileHashes(dir) {
  const out = {};
  for (const d of COPY_DIRS) if (fs.existsSync(path.join(dir, d))) for (const f of walk(path.join(dir, d))) out[`${d}/${f}`] = sha(fs.readFileSync(path.join(dir, d, f)));
  return out;
}
function writeBase(project, tokens, files, catalog) {
  const f = path.join(project, BASE_FILE);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ tokens: Object.fromEntries(tokens), files, catalog }, null, 2) + '\n');
}
function writeManifest(project, patch) {
  const f = path.join(project, MANIFEST);
  const m = readJson(f) || {};
  fs.writeFileSync(f, JSON.stringify(patch(m), null, 2) + '\n');
}

/**
 * Connect a project to a design system: copy its tokens/, docs/ and Storybook build in (never over a file the project
 * already has), carry over the token and theme settings the project lacks, and record the link in flowstage.json.
 */
export async function connectProject(project, system, mode = 'extended') {
  if (!['extended','linked','detached'].includes(mode)) throw new Error('Unknown library mode.');
  const existing = readJson(path.join(project, MANIFEST));
  if (existing?.library) throw new Error('This project already has a library. Use Pull updates to refresh it.');
  if (mode !== 'extended' && !['folder','git'].includes(system.source.kind)) throw new Error('Linked and detached modes require a folder or Git source.');
  const src = sourceDir(system, { fetch: true });
  const copied = [];
  const manifestPatch = {};
  if (src) {
    const sb = storybookOf(src);
    if (sb && fs.existsSync(path.join(project,sb))) throw new Error('A Storybook folder already exists at ' + sb + '. Choose a different build folder before connecting.');
    if (mode === 'linked') {
      for (const d of COPY_DIRS) {
        const from = path.join(src,d);
        if (fs.existsSync(from) && walk(from).some(f=>fs.existsSync(path.join(project,d,f)))) throw new Error('Files overlap. Choose Extended to preserve local overrides.');
      }
    }
    for (const d of COPY_DIRS) {
      const from = path.join(src, d);
      if (!fs.existsSync(from)) continue;
      for (const f of walk(from)) {
        const to = path.join(project, d, f);
        if (fs.existsSync(to)) continue;
        copyFile(path.join(from, f), to);
        copied.push(`${d}/${f}`);
      }
    }
    if (sb) { copyTree(path.join(src, sb), path.join(project, sb)); copied.push(sb); }
    const sm = readJson(path.join(src, MANIFEST)) || {};
    for (const key of ['tokens', 'themes']) if (sm[key]) manifestPatch[key] = sm[key];
    const catalog=libraryCatalog(src);
    if (sb) manifestPatch.components = { storybook: sb, ...(Object.keys(catalog).length && {catalog}) };
    if (mode !== 'detached') writeBase(project, tokenMap(src), fileHashes(src), catalog);
  } else if (system.source.kind === 'storybook') manifestPatch.components = { storybook: system.source.ref };
  else if (system.source.kind === 'figma') manifestPatch.figma = { file: system.source.ref };
  else if (system.source.kind === 'design-md') {
    const ref = system.source.ref;
    const text = /^https?:/.test(ref) ? null : fs.readFileSync(ref, 'utf8');
    if (text != null) { fs.mkdirSync(path.join(project, 'docs'), { recursive: true }); fs.writeFileSync(path.join(project, 'docs', 'DESIGN.md'), text, {flag:'wx'}); copied.push('docs/DESIGN.md'); }
  }
  const syncedAt = new Date().toISOString();
  const library = mode === 'detached' ? null : { id:system.id, source:system.source, ...(src && {sourceRoot:path.resolve(src)}), mode, version:src ? versionOf(src) : system.version, syncedAt };
  writeManifest(project, (m) => {
    for (const [k, v] of Object.entries(manifestPatch)) if (m[k] === undefined || (k === 'components' && !m.components?.storybook)) m[k] = k === 'components' ? { ...m.components, ...v, ...(v.catalog && {catalog:{...v.catalog,...m.components?.catalog}}) } : v;
    return library ? { ...m, library } : m;
  });
  return { copied, library };
}

/** What a pull would change: tokens added, changed, removed, and the ones the project overrides. */
export async function libraryDiff(project) {
  const link = readJson(path.join(project, MANIFEST))?.library;
  if (!link) return { connected: false };
  const system = (await readSystems()).systems.find((s) => s.id === link.id);
  if (!system) return { connected: true, link, missing: 'This design system is no longer in your list.' };
  if (link.pinned) return {connected:true,link,system,error:'Pinned to ' + link.version + '. Unpin in Manage libraries to pull changes.'};
  let src;
  try { src = sourceDir(system, { fetch: true }); } catch (e) { return { connected: true, link, system, error: `Could not update the design system: ${String(e.stderr || e.message).split('\n')[0]}` }; }
  if (!src || !fs.existsSync(src)) return { connected: true, link, system, error: src ? `${src} is gone.` : 'This kind of design system has no files to pull. Use its own import button.' };
  const base = new Map(Object.entries(baseOf(project).tokens));
  const next = tokenMap(src), local = tokenMap(project);
  const diff = diffLibrary(base, next, local);
  if (link.mode === 'linked') {
    const hashes = baseOf(project).files || {};
    const conflicts = Object.entries(hashes).filter(([rel,hash]) => {
      if (!/^(tokens|docs)\//.test(rel) || rel.includes('..')) return true;
      const file = path.join(project,rel);
      return !fs.existsSync(file) || sha(fs.readFileSync(file)) !== hash;
    }).map(([rel])=>rel);
    if (conflicts.length) return { connected:true, link, system, error:'Linked files were edited. Resolve before pulling: ' + conflicts.join(', ') };
  }
  const version = versionOf(src);
  return { connected: true, link, system, version, upToDate: diff.empty && version === link.version, diff, src };
}

/** Apply a pull. Overridden tokens and edited files stay as they are. */
export async function pullLibrary(project) {
  const r = await libraryDiff(project);
  if (r.link?.pinned) return { error:'This project is pinned. Unpin its library before pulling updates.' };
  if (!r.diff) return r;
  const keep = new Set(r.diff.overrides);
  const base = baseOf(project);
  const skipped = [];
  const changes = new Map();
  let touched = 0;
  const copyIfUntouched = (rel, from, to) => {
    const local = fs.existsSync(to) ? sha(fs.readFileSync(to)) : null;
    if (local === null || local === base.files[rel]) { if (local !== sha(fs.readFileSync(from))) { changes.set(rel,fs.readFileSync(from)); touched++; } }
    else if (local !== sha(fs.readFileSync(from))) skipped.push(rel);
  };
  for (const d of COPY_DIRS) {
    if (!fs.existsSync(path.join(r.src, d))) continue;
    for (const f of walk(path.join(r.src, d))) {
      const rel = `${d}/${f}`, from = path.join(r.src, rel), to = path.join(project, rel);
      const lib = f.endsWith('.json') ? readJson(from) : null;
      if (r.link.mode !== 'linked' && lib && dtcgLeaves(lib).length && fs.existsSync(to) && readJson(to)) {
        const merged = mergeDtcg(readJson(to), lib, keep);
        if (merged.touched) { changes.set(rel,Buffer.from(JSON.stringify(merged.json, null, 2) + '\n')); touched += merged.touched; }
      } else copyIfUntouched(rel, from, to);
    }
  }
  const sb = storybookOf(r.src);
  if (sb) for (const f of walk(path.join(r.src,sb))) {
    const rel = sb+f;
    if (!rel.startsWith('storybook-static/') && !rel.startsWith((readJson(path.join(project,MANIFEST))?.components?.storybook || 'storybook-static').replace(/\/$/,'')+'/')) throw new Error('The library build directory changed. Review before updating.');
    changes.set(rel,fs.readFileSync(path.join(r.src,rel)));
  }
  const syncedAt = new Date().toISOString();
  const current = readJson(path.join(project,MANIFEST));
  if (current?.library?.id!==r.link.id || current.library.pinned) throw new Error('Library changed. Refresh and retry.');
  const next = {...current.library,sourceRoot:current.library.sourceRoot || path.resolve(r.src),version:r.version,syncedAt};
  const bytes = obj=>Buffer.from(JSON.stringify(obj,null,2)+'\n');
  const sourceCatalog=libraryCatalog(r.src);
  changes.set(BASE_FILE,bytes({tokens:Object.fromEntries(tokenMap(r.src)),files:fileHashes(r.src),catalog:sourceCatalog}));
  const localCatalog=current.components?.catalog || {};
  const merged={...localCatalog};
  for (const id of new Set([...Object.keys(sourceCatalog),...Object.keys(base.catalog || {})])) {
    const local=localCatalog[id], before=base.catalog?.[id], incoming=sourceCatalog[id];
    if (local===undefined || JSON.stringify(local)===JSON.stringify(before)) {
      if (incoming) merged[id]=incoming;
      else delete merged[id];
    } else if (incoming) {
      merged[id]={...incoming,...local};
      for (const key of Object.keys(before || {})) {
        if (JSON.stringify(local[key])===JSON.stringify(before[key])) {
          if (Object.hasOwn(incoming,key)) merged[id][key]=incoming[key];
          else delete merged[id][key];
        }
      }
    }
  }
  const components=Object.keys(merged).length || current.components?.catalog ? {...current.components,catalog:merged} : current.components;
  changes.set(MANIFEST,bytes({...current,components,library:next}));
  commitPull(project,changes,current.library,next);
  await updateSystems((list) => { const s = list.systems.find((x) => x.id === r.system.id); if (s && s.version !== r.version) { s.version = r.version; s.updatedAt = syncedAt; } return list; });
  return { ok: true, touched, skipped, diff: r.diff, version: r.version, syncedAt };
}

// Additional sources are reference catalogs. Keep names scoped to the library and
// leave the primary library's three-way sync baseline untouched.
export async function libraryReferences(project) {
  const m = readJson(path.join(project,MANIFEST));
  const { systems } = await readSystems();
  const refs = Array.isArray(m?.libraryRefs) ? m.libraryRefs.slice(0,20) : [];
  return refs.map(id=>{
    const system = systems.find(s=>s.id===id);
    if (!system) return {id,name:id,error:'Library unavailable on this computer.'};
    const row = {id,name:system.name,kind:system.source.kind};
    try {
      if (!['folder','git'].includes(row.kind)) return {...row,error:'Expected a folder or Git source.'};
      const dir = row.kind==='git' ? cacheDir(id) : untilde(system.source.ref);
      if (!fs.existsSync(dir)) return {...row,error:'Source folder unavailable.'};
      const manifest = readJson(path.join(dir,MANIFEST)) || {};
      const tokens = [...projectTokens(dir,manifest).tokens.values()].map(t=>({path:t.path,value:t.value}));
      const docs = path.join(dir,'docs');
      const guides = fs.existsSync(docs) ? walk(docs).filter(f=>f.endsWith('.md')) : [];
      const sb = storybookOf(dir);
      const index = sb && readJson(path.join(dir,sb,'index.json'));
      const components = [...new Set([...(manifest.components?.names || []),...Object.values(index?.entries || {}).map(e=>e.title).filter(Boolean)])];
      return {...row,tokens,guides,components,version:versionOf(dir)};
    } catch { return {...row,error:'Could not read library files.'}; }
  });
}

export async function setLibraryOptions(project, { refs, pinned }) {
  const {systems} = await readSystems();
  if (!Array.isArray(refs) || refs.length>20 || refs.some(id=>typeof id!=='string') || typeof pinned!=='boolean') throw new Error('Invalid library options.');
  writeManifest(project,m=>{
    for (const id of refs) {
      if (id===m.library?.id || !systems.some(s=>s.id===id && ['folder','git'].includes(s.source.kind))) throw new Error('Choose another registered folder or Git library.');
    }
    if (m.library) m.library.pinned = pinned;
    m.libraryRefs = [...new Set(refs)];
    return m;
  });
}
