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
