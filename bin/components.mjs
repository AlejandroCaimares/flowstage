import { safeProjectFile } from './source-files-core.mjs';
import { createExternalStorybooks } from './external-storybooks.mjs';
import { splitCommand } from './git-import-core.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkComponentsConfig, galleryStories, readStoryIndex, storybookBase } from '../host/components-core.js';
import { deviceTable } from '../host/devices.js';
import { buildWhereUsed } from '../host/where-used-core.js';
import { BROWSER_NAMES } from './browsers.mjs';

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
    return safeProjectFile(await fs.realpath(root), rel)?.file || null;
  } catch {}
  return null;
}

export async function readStorybook(read) {
  for (const name of ['index.json', 'stories.json']) {
    try { return readStoryIndex(JSON.parse(await read(name))); } catch {}
  }
  throw new Error('Could not read index.json or stories.json.');
}

export function createComponents({ dir, getManifest, freePort, log, noApp, shellFree }) {
  let command, child, starting, commandBase;
  const cache = new Map();
  const external = createExternalStorybooks({ dir, getManifest, freePort, noApp, readStorybook, storybookFile });
  function stopCommand() {
    if (!child?.pid) return;
    try {
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
  }
  function update() {
    const config = getManifest().components;
    cache.clear();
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
      const commandLine = script.replaceAll('{port}', port);
      const [executable, ...argv] = shellFree ? splitCommand(commandLine) : [commandLine];
      const processHandle = child = spawn(executable, argv, {
        cwd: dir, shell: !shellFree, detached: process.platform !== 'win32',
        env: { ...process.env, FLOWSTAGE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const stream of [processHandle.stdout, processHandle.stderr]) stream.on('data', (chunk) => log('Storybook │ ' + String(chunk).trimEnd()));
      const ended = () => { if (child === processHandle) { child = null; commandBase = null; cache.clear(); } };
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
  async function readOwn() {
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
  async function read(includeExternal) {
    let own = await readOwn();
    const config = getManifest().components;
    if (config?.gallery && config.storybook && !checkComponentsConfig(config).length) {
      const gallery = withoutCollisions(galleryStories(config),getManifest());
      own = { source:'gallery', ...(own.base && {base:own.base}), stories:[...gallery,...(own.stories || [])], ...(own.error && {ownError:own.error}) };
    }
    if (!includeExternal || !getManifest().components?.sources?.length) return own;
    const sources = await external.list();
    const stories = withoutCollisions([...(own.stories || []), ...sources.flatMap((source) => source.stories || [])], getManifest());
    return { source: own.source || (stories.length ? 'storybook' : null), base: own.base, stories,
      ...((own.error || own.ownError) && { ownError: own.error || own.ownError }), sources: sources.map(({ stories, ...source }) => source) };
  }
  function catalog({ refresh = false, includeExternal = true } = {}) {
    // Captures for many cards share one index read. Opening the Components page explicitly rechecks it.
    let entry = cache.get(includeExternal);
    if (!entry || (refresh && entry.settled)) {
      entry = { settled: false, result: read(includeExternal) };
      cache.set(includeExternal, entry);
      entry.result.finally(() => { entry.settled = true; }).catch(() => {});
    }
    return entry.result;
  }
  return { update, catalog, staticRoot, external, restart: start, close() { stopCommand(); external.close(); } };
}

function withoutCollisions(stories, manifest) {
  const ids = new Set((manifest.screens || []).map((screen) => screen.id));
  return stories.filter((story) => !ids.has(story.id));
}

// ---------- flowstage components: the where-used map from a terminal ----------

const FILL = /\{([\w.-]+)\}/g;
const APP_ENTRY = 'app/';

function fillVars(text, vars) {
  return String(text ?? '').replace(FILL, (all, key) => vars[key] === undefined ? all : encodeURIComponent(String(vars[key])));
}

/** The same screen URLs the host builds, without a browser window. */
export function whereUsedUrl(manifest, serverUrl, screen, { device, theme, tweaks, variant } = {}) {
  const app = manifest.app || {};
  const entry = app.serve
    ? new URL(APP_ENTRY + (app.entry || ''), serverUrl + '/').href
    : new URL(app.url || serverUrl + '/', serverUrl + '/').href;
  const vars = { theme, device: device.id, kind: device.kind, variant: variant || '', ...tweaks };
  const p = fillVars(screen.path == null ? (app.start ?? '') : screen.path, vars);
  if (/^https?:\/\//.test(p)) return p;
  const base = new URL(entry);
  if (p.startsWith('#')) { base.hash = p; return base.href; }
  if (p.startsWith('?')) { const [q, hash] = p.split('#'); base.search = q; base.hash = hash ? '#' + hash : ''; return base.href; }
  if (p.startsWith('/')) return base.origin + (app.serve ? '/app' : '') + p;
  return new URL(p, base).href;
}

const TREE_CALL = `(() => { try {
  const api = window.Flowstage;
  return api && typeof api.componentTree === 'function' ? api.componentTree() : null;
} catch (error) { return { error: String(error && error.message || error) }; } })()`;

function cacheBust(url) {
  try { const u = new URL(url); u.searchParams.set('__fs_where', String(Date.now())); return u.href; } catch { return url; }
}

async function readScreen(cdp, url, env, device) {
  const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { window.name = 'fs:' + ${JSON.stringify(JSON.stringify(env))}; } catch (e) {}`,
  });
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: device.w, height: device.h, deviceScaleFactor: 1, mobile: device.kind !== 'desktop',
    });
    await cdp.send('Page.navigate', { url: cacheBust(url) });
    let tree = null;
    for (let attempt = 0; attempt < 28; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt < 4 ? 300 : 200));
      tree = await cdp.evaluate(TREE_CALL);
      if (tree && Array.isArray(tree.components) && tree.components.length) break;
    }
    return tree;
  } finally {
    if (script?.result?.identifier) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.result.identifier });
  }
}

export async function componentsCmd(args, { c, readManifest, startServer, launchChrome, findChrome, connect, firstPage }) {
  const dir = path.resolve(args._[1] || '.');
  if (args.discover) {
    const { discover, writeGallery } = await import('./discovery.mjs');
    const report = await discover(dir);
    if (args.write) {
      const result = await writeGallery(dir, report);
      console.log(args.json ? JSON.stringify(result,null,2) : 'Created flowstage-gallery.html with ' + result.previews.length + ' previews. Skipped ' + result.skipped.length + ' requiring fixtures.');
      return;
    }
    console.log(args.json ? JSON.stringify(report, null, 2) : report.results.map(r => r.name + '  ' + r.file).join('\n') || 'No JSX or TSX candidates found.');
    return;
  }
  const manifest = await readManifest(dir);
  const canvas = manifest.canvas?.render === 'app';
  const screens = manifest.screens || [];
  const report = (records) => buildWhereUsed({
    screens, records, renames: manifest.components?.renames, canvas,
  });

  if (canvas) {
    const result = report([]);
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else console.log(c.dim('The where-used map isn’t available for canvas-rendered apps (Flutter, Compose, or "canvas": { "render": "app" }).'));
    return;
  }
  if (!screens.length) {
    const result = report([]);
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else console.log(c.dim(`No screens in ${dir}/flowstage.json, so there is nothing to map.`));
    return;
  }
  const chromePath = findChrome();
  if (!chromePath) throw new Error(`No Chrome found. Install ${BROWSER_NAMES} or run flowstage setup-browser to read component names from screens.`);

  const server = await startServer(dir);
  const chrome = await launchChrome(chromePath, { size: { w: 1280, h: 900 } });
  const records = [];
  try {
    const page = await firstPage(chrome.port);
    const cdp = await connect(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const devices = deviceTable(manifest);
    const themes = manifest.themes || ['light'];
    const theme = themes.includes(manifest.defaults?.theme) ? manifest.defaults.theme : themes[0];
    const tweaks = Object.fromEntries((manifest.tweaks || [])
      .filter((t) => t.key && t.type !== 'button')
      .map((t) => [t.key, t.default ?? '']));
    for (const screen of screens) {
      const device = devices[screen.device] || devices[manifest.defaults?.device] || devices['iphone-16'] || { id: 'desktop', kind: 'desktop', w: 1280, h: 800 };
      const screenTweaks = { ...tweaks, ...(screen.tweaks || {}) };
      const env = {
        device: { id: device.id, kind: device.kind, os: device.os, w: device.w, h: device.h, safeTop: device.safeTop || 0, safeBottom: device.safeBottom || 0 },
        theme, tweaks: screenTweaks, variant: screen.variant ?? null,
      };
      const url = whereUsedUrl(manifest, server.url, screen, { device, theme, tweaks: screenTweaks, variant: screen.variant });
      const tree = await readScreen(cdp, url, env, device).catch(() => null);
      records.push({
        screen: screen.id,
        framework: tree?.framework || null,
        tree: Array.isArray(tree?.components) ? tree.components : [],
        ...(tree?.error && { error: tree.error }),
      });
    }
    cdp.close();
  } finally {
    await chrome.close();
    await server.stop();
  }

  const result = report(records);
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (!result.available) {
    if (result.reason === 'none') console.log(c.dim('No named components found. The map reads React, Vue and Svelte component names from a dev build.'));
    else if (result.reason === 'unscanned') console.log(c.dim('The screens could not be read. Check that the app starts with `flowstage dev`.'));
    else console.log(c.dim('No screens to map.'));
    return;
  }
  const list = [...result.components].sort((a, b) => b.screens.length - a.screens.length || a.name.localeCompare(b.name));
  console.log(`${c.bold(list.length + ' components')} across ${result.scanned} of ${result.total} screens${result.framework ? c.dim(' · ' + result.framework) : ''}`);
  if (!result.complete) console.log(c.dim(`  some screens could not be read (${result.total - result.scanned})`));
  const titles = new Map(result.screens.map((screen) => [screen.id, screen.title]));
  for (const component of list) {
    const names = component.screens.map((id) => titles.get(id) || id);
    console.log(`  ${component.name.padEnd(26)} ${String(names.length).padStart(2)}  ${names.join(', ')}`);
  }
}
