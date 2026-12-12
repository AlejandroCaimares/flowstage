import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { cloneRepo, gitRemote } from './git-import-core.mjs';
import { detect, packageInfo } from './detect-core.mjs';
import { fileReader } from './import.mjs';
import { checkComponentsConfig, storybookBase } from '../host/components-core.js';
import { ensureLocationFor, readList, updateList, untilde } from './projects.mjs';

export const EXTERNAL_STORYBOOK = '/__fs/external-storybook/';
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

export function createExternalStorybooks({ dir, getManifest, freePort, readStorybook, storybookFile, noApp }) {
  const enabled = new Set(), jobs = new Map(), running = new Map();
  const sources = () => {
    const config = getManifest().components;
    return checkComponentsConfig(config).length ? [] : (config?.sources || []).map((source) => ({
      ...source, id: hash(source.name), name: source.name.trim(),
    }));
  };
  const cloneKey = (source) => hash(dir + '\n' + gitRemote(source.git).url);
  const savedClone = async (source) => (await readList()).externalStorybooks?.[cloneKey(source)] || null;
  const folderOf = (source) => source.path.startsWith('~/') ? untilde(source.path) : path.resolve(dir, source.path);
  async function builtRoot(folder) {
    for (const candidate of [path.join(folder, 'storybook-static'), folder]) {
      const root = await fs.realpath(candidate).catch(() => null);
      if (root && await storybookFile(root, 'iframe.html') &&
          (await storybookFile(root, 'index.json') || await storybookFile(root, 'stories.json'))) return root;
    }
    return null;
  }
  function devArgv(folder) {
    const reader = fileReader(folder);
    if (typeof packageInfo(reader).scripts?.storybook !== 'string') return null;
    const manager = detect(reader).packageManager;
    return [manager, 'run', 'storybook', ...(manager === 'npm' ? ['--'] : []), '--ci', '--port', '{port}'];
  }
  function sourceBase(id) { return EXTERNAL_STORYBOOK + id + '/'; }

  async function describe(source) {
    const { name, id } = source;
    try {
      let root, base;
      if (source.url) base = storybookBase(source.url);
      else if (source.path) root = await builtRoot(folderOf(source));
      else {
        const clone = await savedClone(source);
        if (!clone) return { name, id, action: 'clone', message: 'Clone the repository to load its Storybook.' };
        root = await builtRoot(clone.path);
        const session = cloneKey(source);
        if (root && !enabled.has(session)) return { name, id, action: 'enable', message: 'Open the built Storybook from this untrusted repository?' };
        if (!root) {
          base = running.get(session)?.base;
          if (!base) {
            const argv = devArgv(clone.path);
            return argv ? { name, id, action: 'start', command: argv.join(' '), message: 'This clone has no built Storybook. Start its dev server once to see stories.' }
              : { name, id, message: 'The clone has no built Storybook or storybook package script.' };
          }
        }
      }
      if (root) base = sourceBase(id);
      if (!base) return { name, id, message: 'No Storybook build found. Check the folder for iframe.html and a story index.' };
      const stories = await readStorybook(async (file) => {
        if (root) {
          const target = await storybookFile(root, file);
          if (!target || (await fs.stat(target)).size > 8 * 1024 * 1024) throw new Error('Storybook index unavailable.');
          return fs.readFile(target, 'utf8');
        }
        const response = await fetch(new URL(file, base), { signal: AbortSignal.timeout(2500) });
        if (!response.ok) throw new Error('Storybook index unavailable.');
        return response.text();
      });
      return { name, id, stories: stories.map(({ figma, importPath, ...story }) => ({
        ...story, id: `storybook:external:${id}:${story.storyId}`, external: true, sourceId: id, sourceName: name, base,
      })) };
    } catch { return { name, id, message: 'Could not read this Storybook. Check that its index is available, then retry.' }; }
  }

  async function staticRoot(id) {
    const source = sources().find((item) => item.id === id);
    if (!source) return null;
    if (source.path) return builtRoot(folderOf(source));
    if (!source.git || !enabled.has(cloneKey(source))) return null;
    const clone = await savedClone(source);
    return clone ? builtRoot(clone.path) : null;
  }

  async function perform(source, action, command) {
    const key = cloneKey(source);
    const clone = await savedClone(source);
    if (action === 'clone' && !clone) {
      const folder = await cloneRepo(source.git);
      await updateList((list) => {
        list.externalStorybooks = { ...list.externalStorybooks, [key]: { path: folder, trusted: false } };
        list.importedClones = { ...list.importedClones, [folder]: gitRemote(source.git).url };
      });
      await ensureLocationFor(folder);
      return;
    }
    if (!clone) throw new Error('Clone this repository first.');
    if (action === 'enable' && await builtRoot(clone.path)) { enabled.add(key); return; }
    if (action !== 'start' || noApp) throw new Error('This Storybook cannot start in the current session.');
    const argv = devArgv(clone.path);
    if (!argv || command !== argv.join(' ')) throw new Error('Review the Storybook command before starting it.');
    if (running.has(key)) return;
    const port = await freePort(6006);
    const [executable, ...args] = argv.map((arg) => arg.replaceAll('{port}', port));
    const child = spawn(executable, args, { cwd: clone.path, detached: process.platform !== 'win32', stdio: 'ignore' });
    const stop = () => { if (running.get(key)?.child === child) running.delete(key); };
    child.on('error', stop);
    child.on('exit', stop);
    running.set(key, { child, base: `http://localhost:${port}/` });
  }
  async function act(id, action, command) {
    const source = sources().find((item) => item.id === id && item.git);
    if (!source) throw new Error('Unknown Git Storybook source.');
    const key = cloneKey(source);
    if (jobs.has(key)) throw new Error('This source is already being prepared.');
    const job = perform(source, action, command);
    jobs.set(key, job);
    try { await job; } finally { jobs.delete(key); }
  }
  function close() {
    for (const { child } of running.values()) {
      if (!child.pid) continue;
      try { if (process.platform === 'win32') child.kill(); else process.kill(-child.pid, 'SIGTERM'); } catch {}
    }
    running.clear();
    enabled.clear();
  }
  return { list: () => Promise.all(sources().map(describe)), staticRoot, act, close };
}
