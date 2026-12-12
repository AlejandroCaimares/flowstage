import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkComponentsConfig, galleryStories, readStoryIndex, storybookBase } from '../host/components-core.js';

export const STORYBOOK_PATH = '/__fs/storybook/';

function within(root, file) {
  const rel = path.relative(root, file);
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

export async function storybookFile(root, relative) {
  try {
    const rel = decodeURIComponent(relative);
    const candidate = path.resolve(root, rel);
    if (!within(root, candidate)) return null;
    const file = await fs.realpath(candidate);
    if (within(root, file) && (await fs.stat(file)).isFile()) return file;
  } catch {}
  return null;
}

export async function readStorybook(read) {
  for (const name of ['index.json', 'stories.json']) {
    try { return readStoryIndex(JSON.parse(await read(name))); } catch {}
  }
  throw new Error('Could not read index.json or stories.json.');
}

export function createComponents({ dir, getManifest, freePort, log, noApp }) {
  let command, child, starting, commandBase, cached;
  function stopCommand() {
    if (!child?.pid) return;
    try {
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
  }
  function update() {
    const config = getManifest().components;
    cached = null;
    const next = checkComponentsConfig(config).length ? undefined : config?.storybook?.command;
    if (next === command) return;
    stopCommand();
    child = null;
    command = next;
    commandBase = null;
    starting = null;
    start();
  }
  function start() {
    if (!command || noApp || child || starting) return;
    const script = command;
    const launch = starting = freePort(6006).then((port) => {
      if (starting !== launch) return;
      commandBase = 'http://localhost:' + port + '/';
      log('starting Storybook on port ' + port);
      const processHandle = child = spawn(script.replaceAll('{port}', port), {
        cwd: dir, shell: true, detached: process.platform !== 'win32',
        env: { ...process.env, FLOWSTAGE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const stream of [processHandle.stdout, processHandle.stderr]) stream.on('data', (chunk) => log('Storybook │ ' + String(chunk).trimEnd()));
      const ended = () => { if (child === processHandle) { child = null; commandBase = null; cached = null; } };
      processHandle.once('error', ended);
      processHandle.once('exit', ended);
    }).catch(() => {}).finally(() => { if (starting === launch) starting = null; });
  }
  async function staticRoot() {
    const config = getManifest().components;
    const sb = config?.storybook;
    if (checkComponentsConfig(config).length || typeof sb !== 'string' || /^[a-z][\w+.-]*:/i.test(sb)) return null;
    try {
      const project = await fs.realpath(dir);
      const root = await fs.realpath(path.resolve(project, sb));
      return within(project, root) && (await fs.stat(root)).isDirectory() ? root : null;
    } catch { return null; }
  }
  async function read() {
    const manifest = getManifest();
    const config = manifest.components;
    const errors = checkComponentsConfig(config);
    if (errors.length) return { error: errors[0] };
    if (!config?.storybook) return {
      source: config?.gallery ? 'gallery' : null,
      stories: config?.gallery ? withoutCollisions(galleryStories(config), manifest) : [],
    };
    try {
      const sb = config.storybook;
      const root = await staticRoot();
      let base;
      if (typeof sb === 'object') {
        await starting;
        if (!commandBase) throw new Error('Storybook’s command is stopped.');
        base = commandBase;
      } else if (/^https?:\/\//i.test(sb)) base = storybookBase(sb);
      else {
        if (!root || !await storybookFile(root, 'iframe.html')) throw new Error('Check the static build folder and its iframe.html.');
        base = STORYBOOK_PATH;
      }
      const stories = await readStorybook(async (name) => {
        if (root) {
          const file = await storybookFile(root, name);
          if (!file) throw new Error('Missing Storybook index');
          return fs.readFile(file, 'utf8');
        }
        const res = await fetch(new URL(name, base), { signal: AbortSignal.timeout(2500) });
        if (!res.ok) throw new Error('Storybook index unavailable');
        return res.text();
      });
      return { source: 'storybook', base, stories: withoutCollisions(stories, manifest) };
    } catch (error) {
      return { error: 'Storybook is unavailable. ' + error.message, restartable: !!command && !child && !starting && !noApp };
    }
  }
  function catalog({ refresh = false } = {}) {
    // Captures for many cards share one index read. Opening the Components page explicitly rechecks it.
    if (!cached || (refresh && cached.settled)) {
      const entry = cached = { settled: false, result: read() };
      entry.result.finally(() => { entry.settled = true; }).catch(() => {});
    }
    return cached.result;
  }
  return { update, catalog, staticRoot, restart: start, close: stopCommand };
}

function withoutCollisions(stories, manifest) {
  const ids = new Set((manifest.screens || []).map((screen) => screen.id));
  return stories.filter((story) => !ids.has(story.id));
}
