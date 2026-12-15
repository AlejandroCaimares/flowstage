// Phase C7: the Markdown files of a design system, for its Docs page. Reads docs/**/*.md under the project only.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DOCS_FOLDER, docTitle } from '../host/docs-core.js';

const SKIP = new Set(['node_modules', '.git', '.flowstage', 'storybook-static', 'flowstage-export', 'flowstage-assets']);
const MAX_FILES = 200;
const MAX_BYTES = 1024 * 1024;

const within = (root, file) => {
  const rel = path.relative(root, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
};

async function walk(root, dir = root, rel = '', out = [], state = { truncated: false }) {
  let entries = [];
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= MAX_FILES) { state.truncated = true; break; }
    if (SKIP.has(entry.name)) continue;
    const next = path.join(dir, entry.name);
    const nextRel = rel ? rel + '/' + entry.name : entry.name;
    if (entry.isDirectory()) await walk(root, next, nextRel, out, state);
    else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      // Resolve symlinks and keep the file inside the docs folder.
      try {
        const real = await fs.realpath(next);
        if (within(root, real) && (await fs.stat(real)).isFile()) out.push({ path: nextRel, file: real });
      } catch {}
    }
  }
  return out;
}

/** The project's Markdown documents: [{ path, title, markdown }], sorted by path. Never throws. */
export async function docsPayload(dir) {
  const problems = [];
  let root, project;
  try {
    project = await fs.realpath(dir);
    root = await fs.realpath(path.join(project, DOCS_FOLDER));
    if (!within(project, root) || !(await fs.stat(root)).isDirectory()) return { docs: [], problems };
  } catch {
    return { docs: [], problems };
  }
  const state = { truncated: false };
  const found = await walk(root, root, '', [], state);
  if (state.truncated) problems.push(`Only the first ${MAX_FILES} Markdown files are shown.`);
  const docs = [];
  for (const entry of found) {
    try {
      if ((await fs.stat(entry.file)).size > MAX_BYTES) { problems.push(`${entry.path}: larger than 1 MB, skipped`); continue; }
      const markdown = await fs.readFile(entry.file, 'utf8');
      docs.push({ path: entry.path, title: docTitle(markdown, entry.path), markdown });
    } catch (error) {
      problems.push(`${entry.path}: ${error.message}`);
    }
  }
  return { docs, problems };
}

// Serialize local editor saves so two tabs cannot both commit the same revision.
let pending = Promise.resolve();
export function saveGuide(dir, { path: relative, original, markdown }) {
  const run = pending.then(async () => {
    if ((original !== null && typeof original !== 'string') || typeof markdown !== 'string' || Buffer.byteLength(markdown)>MAX_BYTES) throw new Error('Expected a Markdown document up to 1 MB.');
    const project = await fs.realpath(dir);
    if (original===null) {
      if (typeof relative!=='string' || !/^[a-zA-Z0-9][\w-]{0,99}\.md$/.test(relative)) throw new Error('Use a filename like button-guide.md');
      await fs.mkdir(path.join(project,DOCS_FOLDER),{recursive:true});
    }
    const root = await fs.realpath(path.join(project,DOCS_FOLDER));
    if (!within(project,root)) throw new Error('Invalid documentation folder.');
    if (original===null) {
      if ((await walk(root)).length>=MAX_FILES) throw new Error('Guide limit reached.');
      return fs.writeFile(path.join(root,relative),markdown,{flag:'wx'}).catch(error=>{
        if (error.code==='EEXIST') throw new Error('A guide already uses that name.');
        throw error;
      });
    }
    const entry = (await walk(root)).find(e=>e.path===relative);
    if (!entry) throw new Error('Document unavailable. Refresh Docs.');
    const file = entry.file;
    const temp = file+'.'+crypto.randomUUID()+'.tmp';
    const stat = await fs.stat(file);
    if (stat.size>MAX_BYTES) throw new Error('Document exceeds 1 MB.');
    try {
      await fs.writeFile(temp,markdown,{flag:'wx',mode:stat.mode});
      if (await fs.readFile(file,'utf8') !== original) throw new Error('This file changed on disk. Copy your edits and refresh before saving.');
      await fs.rename(temp,file);
    } finally { await fs.rm(temp,{force:true}); }
  });
  pending = run.catch(()=>{});
  return run;
}
