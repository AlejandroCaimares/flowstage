import fs from 'node:fs';
import path from 'node:path';
import { MAX_SOURCE, directoryRules, isIgnored, isTextSource, relativeSourcePath, safeProjectFile } from './source-files-core.mjs';
import { normalizeName } from '../host/where-used-core.js';

const generated = new Set(['.next', '.nuxt', '.svelte-kit', '.angular', '.expo', '.vite', '.cache', 'coverage', 'dist', 'build', 'out']);
const maxEntries = 16000;

export function codeFiles(dir) {
  const root = fs.realpathSync(dir);
  const files = [];
  let visited = 0;
  function walk(folder, inherited) {
    if (visited >= maxEntries) return;
    const rules = inherited.concat(directoryRules(root, folder));
    const entries = fs.readdirSync(path.join(root, folder), { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (++visited >= maxEntries) return;
      const file = folder ? folder + '/' + entry.name : entry.name;
      const directory = entry.isDirectory();
      if (!relativeSourcePath(file) || generated.has(entry.name) || isIgnored(file, directory, rules)) continue;
      if (directory) walk(file, rules);
      else if (entry.isFile() && isTextSource(file)) files.push(file);
    }
  }
  walk('', []);
  return { files, truncated: visited >= maxEntries };
}

export function readCode(dir, file) {
  if (!relativeSourcePath(file) || !isTextSource(file) || file.split('/').some((part) => generated.has(part))) return null;
  const root = fs.realpathSync(dir);
  const found = safeProjectFile(root, file);
  if (!found) return null;
  if (found.stat.size > MAX_SOURCE) return { file, large: true };
  let fd;
  try {
    fd = fs.openSync(found.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.ino !== found.stat.ino || stat.dev !== found.stat.dev || fs.realpathSync(found.file) !== found.file) return null;
    if (stat.size > MAX_SOURCE) return { file, large: true };
    const buffer = Buffer.alloc(MAX_SOURCE + 1);
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (count > MAX_SOURCE) return { file, large: true };
    const bytes = buffer.subarray(0, count);
    if (bytes.includes(0)) return { file, binary: true };
    return { file, text: bytes.toString('utf8') };
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

export function readWorkspaceCode(dir, file, sourceRoot) {
  const local=readCode(dir,file);
  if (local) return local;
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot)) return null;
  try { return readCode(sourceRoot,file); } catch { return null; }
}

const bounded = (value, size) => typeof value === 'string' && value.length <= size ? value : '';

export function matchSource(dir, hints) {
  const { files } = codeFiles(dir);
  const root = fs.realpathSync(dir);
  const found = new Map();
  const target = bounded(hints.target, 160);
  const text = bounded(hints.text, 500).trim();
  const components = Array.isArray(hints.components) ? hints.components.slice(0, 10).map((name) => normalizeName(bounded(name, 120))).filter(Boolean) : [];
  const sourceDocs = files.filter((file) => /\.(?:[cm]?[jt]sx?|html?|vue|svelte|astro|mdx?)$/i.test(file));
  function add(file, line, method) {
    const key = file + ':' + line;
    if (!found.has(key)) found.set(key, { file, line, method });
  }
  function reference(raw, method, explicit = false) {
    const hint = bounded(raw, 1024);
    if (!hint) return;
    const match = hint.match(/^(.*?):(\d+)(?::\d+)?$/);
    let name = (match?.[1] || hint).replace(/^\.\//, '');
    if (name.startsWith(root + path.sep)) name = name.slice(root.length + 1);
    if (!explicit) name = name.replace(/^webpack(?:-internal)?:\/\/[^/]*\/+(?:\.\/)?/, '').replace(/^@fs\//, '');
    const exact = files.includes(name) ? name : !explicit && files.find((file) => name.endsWith('/' + file));
    if (exact) add(exact, Math.max(1, Number(match?.[2]) || 1), method);
  }
  reference(hints.source, 'data-fs-src', true);
  const tagged = [], named = [], literal = [];
  let budget = 32 * 1024 * 1024;
  const escapedTarget = target.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&');
  const targetPattern = target ? new RegExp(`\\bdata-fs\\s*(?:=|:)\\s*(?:\\{\\s*)?(['"` + '`' + `])${escapedTarget}\\1`) : null;
  for (const file of sourceDocs.slice(0, 2400)) {
    if (budget <= 0) break;
    const content = readCode(root, file)?.text;
    if (!content) continue;
    budget -= Buffer.byteLength(content);
    const lines = content.split('\n');
    const basename = normalizeName(path.basename(file));
    if (components.includes(basename)) named.push([file, 1, 'component name']);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (tagged.length < 8 && targetPattern?.test(line)) tagged.push([file, index + 1, 'data-fs']);
      if (literal.length < 8 && text.length >= 3 && line.includes(text)) literal.push([file, index + 1, 'layer text']);
    }
  }
  for (const match of tagged) add(...match);
  reference(hints.react, 'React source');
  for (const hint of (Array.isArray(hints.componentFiles) ? hints.componentFiles.slice(0, 20) : [])) reference(hint, 'component name');
  for (const match of [...named, ...literal]) add(...match);
  return [...found.values()].slice(0, 16);
}
