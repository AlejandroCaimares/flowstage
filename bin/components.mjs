import { safeProjectFile } from './source-files-core.mjs';
import { createExternalStorybooks } from './external-storybooks.mjs';
import { splitCommand } from './git-import-core.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { watch } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readCode } from './code.mjs';
import { candidates } from './discovery.mjs';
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

// Source annotations are JSON so they can be read without executing project code.
export function sourceMetadata(text) {
  const match = text?.match(/@flowstage\s+(\{[^]*?\})\s*\*\//);
  if (!match) return {};
  try {
    const entry = JSON.parse(match[1]);
    return checkComponentsConfig({catalog:{'gallery:Component':entry}}).length ? {} : entry;
  } catch { return {}; }
}
export function enrichStories(stories, dir, config) {
  const nameOf=story=>story.storyId ? story.group.split('/').pop().trim() : story.title;
  const names=new Map();
  for (const story of stories) {
    const name=nameOf(story);
    const previous=names.get(name);
    if (!previous || /^(default|primary)$/i.test(story.title)) names.set(name,story.id);
  }
  const textCache=new Map();
  function read(file) {
    if (!file) return null;
    if (!textCache.has(file)) {
      try {textCache.set(file,readCode(dir,file)?.text || null);} catch {textCache.set(file,null);}
    }
    return textCache.get(file);
  }
  return stories.map(story => {
    const declared=config?.catalog?.[story.id];
    const storyFile=story.importPath?.replace(/^\.\//,'');
    const name=nameOf(story);
    const storyText=read(storyFile);
    let entry=sourceMetadata(storyText);
    let file=declared?.file || entry.file || story.entry?.file;
    if (!file && storyFile && storyText) {
      const folder=path.posix.dirname(storyFile);
      const stem=path.basename(storyFile).replace(/\.stories\.[jt]sx?$/,'');
      const imports=[...storyText.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g)].map(([,specifier])=>path.posix.join(folder,specifier));
      const bases=[path.posix.join(folder,stem),...imports];
      for (const base of bases) {
        const files=/\.(?:[jt]sx?|vue|svelte)$/.test(base) ? [base] : ['tsx','ts','jsx','js','vue','svelte'].flatMap(ext=>[base+'.'+ext,base+'/index.'+ext]);
        file=files.find(candidate=>{
          const text=read(candidate);
          return text && (candidates(text,candidate).some(row=>row.name===name) || !!Object.keys(sourceMetadata(text)).length);
        });
        if (file) break;
      }
    }
    const code=read(file);
    if (code) {
      const candidate=candidates(code,file).find(row=>row.name===name);
      const parts=candidate?.uses.map(use=>names.get(use)).filter(id=>id && id!==story.id);
      const stem=file.replace(/\.[^.]+$/,'');
      const doc=[stem+'.md',stem+'.mdx',...(path.posix.basename(path.posix.dirname(file)).toLowerCase()===name.toLowerCase() ? [path.posix.join(path.posix.dirname(file),'README.md')] : [])].find(candidate=>read(candidate));
      entry={file,...(doc && {doc}),...(candidate && {symbol:candidate.name}),
        ...(candidate?.tokens.length && {tokens:candidate.tokens}),...(parts?.length && {parts}),
        ...sourceMetadata(code),...entry};
    }
    return {...story,entry:{...entry,...story.entry,...declared}};
  });
}

// A static build can expose exact story bundles through the index's builtFiles field.
export async function buildFingerprints(root, stories) {
  const files = await fs.readdir(root,{recursive:true,withFileTypes:true});
  const hashes = new Map(), dependencies=new Map();
  for (const f of files.filter(f=>f.isFile())) {
    const rel = path.relative(root,path.join(f.parentPath || f.path,f.name)).split(path.sep).join('/');
    if (/^(?:index|stories)\.json$/.test(rel)) continue;
    const file = await storybookFile(root,rel);
    if (!file) continue;
    const bytes=await fs.readFile(file);
    hashes.set(rel,crypto.createHash('sha256').update(bytes).digest('hex'));
    if (/\.m?js$/.test(rel)) {
      const refs=[...bytes.toString('utf8').matchAll(/['"](\.\.?\/[^'"\s]+\.(?:m?js|css|svg|png|woff2?))['"]/g)];
      dependencies.set(rel,refs.map(([,ref])=>path.posix.normalize(path.posix.join(path.posix.dirname(rel),ref))));
    }
  }
  const all = [...hashes].sort(([a],[b])=>a.localeCompare(b));
  const canonical = value => value.toLowerCase().replace(/[^a-z0-9]/g,'');
  const bundles = new Map(stories.map(story=>{
    const explicit=story.builtFiles?.map(f=>f.replace(/^\.\//,''));
    if (explicit?.length && explicit.every(f=>hashes.has(f))) return [story.id,explicit];
    const name=story.importPath && canonical(path.basename(story.importPath).replace(/\.[^.]+$/,''));
    const matches=name && all.filter(([f])=>/\.m?js$/.test(f) && canonical(path.basename(f)).includes(name));
    return [story.id,matches?.length ? matches.map(([f])=>f) : []];
  }));

  return stories.map(story=>{
    const explicit=story.builtFiles?.map(f=>f.replace(/^\.\//,''));
    const matched=bundles.get(story.id);
    const exact=explicit?.length && explicit.every(f=>hashes.has(f));
    const included=new Set(exact ? explicit : matched);
    if (!exact && matched.length) {
      for (const f of included) for (const dependency of dependencies.get(f) || []) if (hashes.has(dependency)) included.add(dependency);
      for (const [f] of all) if (/\.css$/.test(f)) included.add(f);
    }
    const selected=included.size ? all.filter(([f])=>included.has(f)) : all;
    return {...story,builtHash:crypto.createHash('sha256').update(JSON.stringify(selected)).digest('hex')};
  });
}

export function createComponents({ dir, getManifest, freePort, log, noApp, shellFree, onBuildChange }) {
  let command, child, starting, commandBase, watcher, watchedRoot, timer;
  async function watchBuild() {
    if (!onBuildChange) return;
    const root=await staticRoot();
    if (root===watchedRoot) return;
    watcher?.close(); watchedRoot=root;
    if(!root) return;
    try {watcher=watch(root,{recursive:true},()=>{
      clearTimeout(timer);timer=setTimeout(()=>{cache.clear();onBuildChange();},200);
    }); watcher.on('error',()=>{watcher?.close();watchedRoot=null;});} catch {}
  }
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
    void watchBuild();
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
      stories: config?.gallery ? enrichStories(withoutCollisions(galleryStories(config), manifest),dir,config) : [],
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
      const sourceRoot=manifest.library?.sourceRoot;
      const enriched=enrichStories(withoutCollisions(stories,manifest),typeof sourceRoot==='string' && path.isAbsolute(sourceRoot) ? sourceRoot : dir,config);
      return { source: 'storybook', base, stories: root ? await buildFingerprints(root,enriched) : enriched };
    } catch (error) {
      return { error: 'Storybook is unavailable. ' + error.message, restartable: !!command && !child && !starting && !noApp };
    }
  }
  async function read(includeExternal) {
    let own = await readOwn();
    const config = getManifest().components;
    if (config?.gallery && config.storybook && !checkComponentsConfig(config).length) {
      const gallery = enrichStories(withoutCollisions(galleryStories(config),getManifest()),dir,config);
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
  return { update, catalog, staticRoot, external, restart: start, close() { clearTimeout(timer);watcher?.close();stopCommand(); external.close(); } };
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

export function cacheBust(url, key = '__fs_where') {
  try { const u = new URL(url); u.searchParams.set(key, String(Date.now())); return u.href; } catch { return url; }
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
