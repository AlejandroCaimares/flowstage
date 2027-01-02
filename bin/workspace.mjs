import { cloudSession } from './figma-cloud.mjs';
import { editableSession } from './figma-update.mjs';
import { figmaPackage } from './figma-package.mjs';
import { attachFigmaLink } from './figma-link.mjs';
import http from 'node:http';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import crypto from 'node:crypto';
import { findRoutes, saveFoundScreens } from './routes.mjs';
import { authPath, resolveRoute } from '../host/routes-path-core.js';
import { importFolder, importGit, staticStorybook } from './import.mjs';
import { gitRemote, installArgs, projectCommands, runCommand, splitCommand } from './git-import-core.mjs';
import { createInterface } from 'node:readline/promises';
import { codeFiles, matchSource, readWorkspaceCode } from './code.mjs';
import { directoryRules, excludedSourceName, isIgnored, relativeSourcePath, safeProjectFile } from './source-files-core.mjs';
import { writeLinkPreview } from './link-preview.mjs';
import { createShooter } from './shots.mjs';
import { diffCmd } from './diff.mjs';
import { EXTERNAL_STORYBOOK } from './external-storybooks.mjs';
import { discover, writeGallery } from './discovery.mjs';
import { createComponents, STORYBOOK_PATH, storybookFile, componentsCmd } from './components.mjs';
import { isComponentId } from '../host/components-core.js';
import { tokensCmd, projectTokens, tokensPayload, loadTokenFiles } from './tokens.mjs';
import { starterBoard, starterDoc, starterManifest, starterTokens } from '../host/docs-core.js';
import { docsPayload, saveGuide } from './docs.mjs';
import { attachFigma, figmaFileKey } from '../host/figma-core.js';
import { createFigma, figmaCmd } from './figma.mjs';
import { createMcp } from './mcp.mjs';
import { createChat } from './chat.mjs';
import { taskBrief } from './agent-commands.mjs';
import { createTaskPictures } from './task-pictures.mjs';
import { homeDir, idFor } from './projects.mjs';
import { generateElement } from './generate-element.mjs';
import { saveNewFiles } from './generated-files.mjs';
import { componentKinds } from '../host/components-core.js';
import { createScreens } from './pattern-screens.mjs';
import { history, undoPull, consumers } from './library-history.mjs';
import { libraryReferences, setLibraryOptions, addSystem, connectProject, libraryDiff, pullLibrary, readSystems } from './design-systems.mjs';
import { designMdFile, designMdStatus, exportDesignMd, importDesignMd } from './design-md.mjs';
import { shotName } from '../host/canvas-pictures.js';
import { LIVE_FRAME_LIMIT } from '../host/live-frames-core.js';
import { launchChrome, firstPage, connect, sleep } from './cdp.mjs';
import { dirSize, mb, videoCmd, startServer } from './video-cmd.mjs';
import { exportImageCmd, renderBoardImage, boardImageName } from './export-image.mjs';
import { exportImageOptions } from '../host/export-image-core.js';
import { installKitAssets, installStarterKit, loadStarterKit } from './starter-kit.mjs';
import { setupBrowser, warmBrowser } from './setup-browser.mjs';
import { findChrome, BROWSER_NAMES } from './browsers.mjs';
import { publishCmd, unpublishCmd, syncComments, readPublished, loginCmd, LOGIN_MARK, HOSTS } from './publish.mjs';
import { addProject, ensureLocationFor, findProject, projectAt, readList, setProject } from './projects.mjs';
import { MIME, readBody, lanAddresses, acceptsGzip, answersOnIPv6, byteRange, freePort, ownPort } from './net.mjs';
import { createAppProxy, guestAppUrl, isLoopbackUrl } from './proxy.mjs';
import { homeCmd, projectsCmd, addCmd, scanCmd, removeCmd, projectsApi, startHome } from './home.mjs';
import { desktopCmd, offerDock } from './desktop.mjs';
import { applyOps, emptyStore } from '../host/comments-core.js';
import { checkGrids } from '../host/grid-core.js';
import { knownBoardItem, BOARD_FILE, serializeBoard } from '../host/board-core.js';
import { boardEditAccess, sameAccessCode as sameKey } from './board-access-core.mjs';
import { readBoard, saveBoard, saveBoardChanges } from './board.mjs';
import { saveVariants } from './variants.mjs';
import { createBranches } from './branches.mjs';
import { isSlug } from './branches-core.mjs';
import { createAccounts } from './accounts.mjs';
import { createRepo } from './repo.mjs';
import { saveVariations } from './variations.mjs';
import { BOARD_ASSETS } from '../host/annotation-core.js';
import { boardAssetFile, saveAsset, SVG_CSP } from './assets.mjs';
import { checkPresent, parseBackground } from '../host/present-background-core.js';

import { checkManifest } from './manifest.mjs';
import { c, MANIFEST, COMMENTS, screenIds, readManifest, readComments, writeComments, tweakDefaults, runningPort } from './cli-common.mjs';
import { sendOps } from './agent-commands.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST_DIR = path.join(ROOT, 'host');
const BRIDGE = path.join(ROOT, 'bridge', 'flowstage-bridge.js');
const GLASS = path.join(ROOT, 'bridge', 'flowstage-glass.js');
const LAUNCHER_DIR = path.join(ROOT, 'launcher');
const EXPORT_MARK = '.flowstage-export';

// ---------- static files ----------
function injectBridge(html, src = '/__fs/bridge.js') {
  if (/flowstage-bridge|__fs\/bridge/.test(html)) return html;
  const tag = `<script src="${src}"></script>`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (h) => `${h}\n${tag}`);
  return tag + html;
}

const compress = promisify(gzip);

async function sendFile(res, file, { inject = false, noCache = true, sandbox = false, hostAsset = false } = {}) {
  const ext = path.extname(file).toLowerCase();
  const isAsset = file.split(path.sep).includes(BOARD_ASSETS);
  let body = await fsp.readFile(file);
  if (inject && ext === '.html') body = Buffer.from(injectBridge(body.toString('utf8')));
  // Flowstage's own files: the browser keeps them and asks each time if they changed, so a reload sends nothing twice.
  // "private" keeps a tunnel's cache from storing what needs the access code.
  if (hostAsset) {
    const etag = `W/"${crypto.createHash('sha1').update(body).digest('base64url')}"`;
    res.setHeader('ETag', etag);
    if (String(res.req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) {
      res.writeHead(304, { 'Cache-Control': 'private, no-cache', 'Access-Control-Allow-Origin': '*', Vary: 'Accept-Encoding' });
      return res.end();
    }
  }
  // Only compress Flowstage's own scripts and styles. Leave app and project files untouched.
  if (hostAsset && body.length >= 1024 && (ext === '.js' || ext === '.css')) {
    res.setHeader('Vary', 'Accept-Encoding');
    if (acceptsGzip(res.req.headers['accept-encoding'])) {
      body = await compress(body, { level: 1 });
      res.setHeader('Content-Encoding', 'gzip');
    }
  }
  // Safari only plays video and audio that it can ask for in pieces.
  const media = /^(video|audio)\//.test(MIME[ext] || '');
  const range = media ? byteRange(res.req.headers.range, body.length) : null;
  if (range === false) { res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }); return res.end(); }
  if (range) { res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${body.length}`); body = body.subarray(range.start, range.end + 1); }
  if (media) { res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', body.length); }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': hostAsset ? 'private, no-cache' : noCache ? 'no-store' : 'max-age=60',
    'Access-Control-Allow-Origin': '*',
    ...(sandbox ? { 'Content-Security-Policy': 'sandbox allow-scripts allow-forms', 'X-Content-Type-Options': 'nosniff' } : {}),
    ...(isAsset ? { 'X-Content-Type-Options': 'nosniff' } : {}),
    ...(isAsset && ext === '.svg' ? { 'Content-Security-Policy': SVG_CSP } : {}),
  });
  res.end(body);
}

async function serveBoardAsset(res, root, rel) {
  const file = await boardAssetFile(root, rel);
  if (file) {
    try { return await sendFile(res, file); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  res.writeHead(404);
  res.end('Board image not found.');
}

async function serveDir(res, dir, rel, opts) {
  let file = path.join(dir, decodeURIComponent(rel));
  if (!file.startsWith(dir)) { res.writeHead(403); return res.end('Forbidden'); }
  try {
    let st = await fsp.stat(file);
    if (st.isDirectory()) { file = path.join(file, 'index.html'); st = await fsp.stat(file); }
    return sendFile(res, file, opts);
  } catch {
    // Single-page apps: unknown paths without an extension get index.html.
    if (!path.extname(rel)) {
      try { return await sendFile(res, path.join(dir, 'index.html'), opts); } catch {}
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found: ' + rel);
  }
}

function gitName(dir) {
  try { return execFileSync('git', ['config', 'user.name'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; }
}

// ---------- hosting: other people on the network (or a tunnel) open the dev server ----------
/** A request from this machine, not forwarded by a tunnel or proxy (those arrive on loopback too). */
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  const loop = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  const fwd = req.headers['x-forwarded-for'] || req.headers['forwarded'] || req.headers['cf-connecting-ip'] || req.headers['x-real-ip'];
  return loop && !fwd;
}
/** A request a tunnel or proxy forwarded (it says who it came from). */
const fromTunnel = (req) => !!(req.headers['x-forwarded-for'] || req.headers['forwarded'] || req.headers['cf-connecting-ip'] || req.headers['x-real-ip']);
const cookieOf = (req, name) => (String(req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(name + '=')) || '').slice(name.length + 1);

function isLocalWorkspaceRequest(req, local) {
  const host = req.headers.host || '';
  return local && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) &&
    req.headers['sec-fetch-site'] !== 'cross-site' &&
    (!req.headers.origin || req.headers.origin === `http://${host}`);
}

// ---------- dev ----------
async function waitForUrl(url, ms = 90000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { const r = await fetch(url, { redirect: 'manual' }); if (r.status < 500) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Listen on this port, or on the next one that is free. → the port. */
async function listen(server, port, address = '127.0.0.1') {
  for (let p = port, left = 20; ; p++, left--) {
    if (p && left && await answersOnIPv6(p)) continue;
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, address, () => { server.off('error', reject); resolve(); }); });
      return server.address().port;
    } catch (e) { if (e.code !== 'EADDRINUSE' || !left) throw e; }
  }
}

async function dev(args) {
  const dir = path.resolve(args._[1] || '.');
  if (!fs.existsSync(path.join(dir, MANIFEST))) {
    console.error(c.red(`No ${MANIFEST} in ${dir}.`) + ` Run ${c.bold('flowstage init')} there first.`);
    process.exit(1);
  }
  let manifest = await readManifest(dir);
  const project = projectAt(await readList(), await fsp.realpath(dir));
  if (project?.trusted === false && !args['no-app']) {
    await consent(projectCommands(manifest).join('\n') || 'Open the imported app', args, project);
  }
  let appUrl = null;
  const components = createComponents({ dir, getManifest: () => manifest, freePort,
    noApp: args['no-app'], shellFree: !!project?.remote, onBuildChange: () => broadcast('app'), log: (message) => console.log(c.dim('  ' + message)) });
  process.on('exit', components.close);
  // Figma (C6): the token stays in this process; only file keys, cached data and local picture paths leave it.
  const editable=editableSession(dir);
  const cloud=cloudSession(dir,editable);
  const figma = createFigma({ dir, getManifest: () => manifest, log: (message) => console.log(c.dim('  ' + message)) });
  process.on('exit', figma.close);
  const mcp = createMcp({ dir, getManifest: () => manifest });
  let branchesApi = null;
  const branchApi = () => branchesApi;
  const report = (m) => {
    const { errs, warns } = checkManifest(m);
    warns.forEach((w) => console.log(c.yellow('  warn ') + w));
    errs.forEach((e) => console.log(c.red('  error ') + e));
    return errs.length === 0;
  };
  report(manifest);

  const clients = new Set();
  const broadcast = (event, data = {}) => {
    for (const res of clients) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // The Agent chat is between this computer and its agent: guests on the network never receive it.
  const pictures = createTaskPictures({ dir,
    shoot: (...a) => (shooter ? shooter.get(...a) : Promise.reject(new Error('no browser'))),
    screenOf: async (id) => (await readManifest(dir)).screens?.find((s) => s.id === id),
    tweaks: async () => Object.fromEntries(((await readManifest(dir)).tweaks || []).filter((t) => t.key && t.default !== undefined).map((t) => [t.key, t.default])) });
  /** Change comments.json: one write at a time, each on the file as it is now (an agent may have edited it). */
  function commentOps(ops) {
    const run = commentsQueue.then(async () => {
      const store = await readComments(dir);
      if (applyOps(store, ops)) { commentsWrote = Date.now(); await writeComments(dir, store); pictures.onOps(store, ops); chat.onOps(store, ops); }
      return store;
    });
    commentsQueue = run.catch(() => {});
    return run.then((store) => { broadcast('comments'); return store; });
  }
  const tasks = {
    all: async () => (await readComments(dir)).comments,
    apply: commentOps,
    brief: async (task) => taskBrief(task, await readManifest(dir)),
    /** A task on a page that belongs to a branch is done in that branch's folder. */
    root: async (task) => {
      const slug = task.anchor?.page && readBoard(dir, screenIds(await readManifest(dir))).board?.pages?.find((x) => x.id === task.anchor.page)?.branch?.slug;
      if (!slug) return dir;
      const st = await branchesApi.status(slug);
      if (!st || st.missing) throw new Error('This page’s branch folder is missing.');
      return st.project;
    },
  };
  const chat = createChat({ dir, pictures, tasks, log: (message) => console.log(c.dim('  ' + message)),
    trusted: async () => projectAt(await readList(), await fsp.realpath(dir))?.trusted !== false,
    emit: (data) => { for (const res of clients) if (res.ownComputer) res.write(`event: chat\ndata: ${JSON.stringify(data)}\n\n`); } });
  process.on('exit', chat.close);
  let gitSoon = null, gitLast = 0;
  const repo = createRepo({ dir, busy: chat.busy, manifestName: MANIFEST, agent: chat.alone, tweakDefaults, log: (message) => console.log(c.dim('  ' + message)),
    shots: { now: (id, screen, theme) => pictures.before(id, screen, theme), next: (id, folder, screen, theme, signal) => pictures.version(id, 'claude', folder, { screen, theme, signal }),
      drop: (id) => pictures.onOps({ comments: [] }, [{ op: 'delete', id }]) },
    // Steps of an agent come many times a second: once in a while will do, and the last word always gets through.
    changed: (soon) => { if (soon && gitSoon) return; clearTimeout(gitSoon); gitSoon = setTimeout(() => { gitSoon = null; gitLast = Date.now(); broadcast('git'); }, soon ? Math.max(0, gitLast + 1500 - Date.now()) : 0); },
    allowed: async () => projectAt(await readList(), await fsp.realpath(dir))?.trusted !== false });

  // Manifest edits reload the host; static app edits reload the frames.
  const watchError = (error) => console.log(c.yellow(`  File watcher stopped: ${error.code || error.message}`));
  let t1, t2, boardWatch;
  let commentsWrote = 0, t3;
  const isolated = process.env.FLOWSTAGE_ISOLATED === '1';
  const captureCache = isolated ? process.env.FLOWSTAGE_SHOT_CACHE : null;
  if (!captureCache) fs.watch(dir, (ev, name) => {
    // comments.json edited by hand or by an agent (resolving what it fixed): the host reloads its comments.
    if (name === COMMENTS) {
      if (Date.now() - commentsWrote < 500) return;
      clearTimeout(t3); t3 = setTimeout(() => broadcast('comments'), 150);
      return;
    }
    if (name === BOARD_FILE) {
      clearTimeout(boardWatch);
      boardWatch = setTimeout(() => broadcast('board'), 100);
      return;
    }
    if (name !== MANIFEST) return;
    clearTimeout(t1);
    t1 = setTimeout(async () => {
      try { manifest = await readManifest(dir); components.update(); console.log(c.dim('manifest changed')); report(manifest); broadcast('manifest'); coverSoon(5000); }
      catch (e) { console.log(c.red(e.message)); broadcast('error', { message: e.message }); }
    }, 120);
  }).on('error', watchError);

  const watchRepo = () => { if (!captureCache) repo.watch(() => broadcast('git')).catch(() => {}); };
  watchRepo();
  process.on('exit', repo.close);
  const accounts = createAccounts({ changed: () => broadcast('git') });
  process.on('exit', () => accounts.close());

  // Token files (Phase C) anywhere in the project: the Tokens page reloads them.
  let tokensWatch = 0;
  if (!captureCache) {
    try {
      fs.watch(dir, { recursive: true }, (ev, name) => {
        if (!name || /(^|[\\/])(node_modules|\.git|\.flowstage)([\\/]|$)/.test(name)) return;
        if (!/(^|[\\/])(tokens|design-tokens|properties)[\\/]|\.tokens(\.json|\.css)?$|material-theme\.json$|\$(themes|metadata)\.json$/.test(name) &&
            !(manifest.tokens?.files || []).some((f) => name.split(path.sep).join('/').startsWith(f.split('*')[0]))) return;
        clearTimeout(tokensWatch);
        tokensWatch = setTimeout(() => {
          // Keep DESIGN.md current while nobody has edited it (an edited file waits for Import).
          if (manifest.designMd !== false && fs.existsSync(designMdFile(dir, manifest))) { try { exportDesignMd(dir, manifest, { force: false }); } catch {} }
          broadcast('tokens');
        }, 150);
      }).on('error', watchError);
    } catch {}
  }
  // Markdown docs (Phase C7): the Docs page reloads its cards.
  let docsWatch = 0;
  if (!captureCache) {
    try {
      fs.watch(path.join(dir, 'docs'), { recursive: true }, (ev, name) => {
        if (!name || !/\.md$/i.test(name) || /(^|[\\/])(node_modules|\.git|\.flowstage)([\\/]|$)/.test(name)) return;
        clearTimeout(docsWatch); docsWatch = setTimeout(() => broadcast('docs'), 150);
      }).on('error', watchError);
    } catch {}
  }
  const staticDir = manifest.app && manifest.app.serve ? path.resolve(dir, manifest.app.serve) : null;
  // "app.watch": a build output to watch when the app runs elsewhere (a wasm or dist folder): same as a static edit.
  const watchDir = staticDir || (manifest.app && manifest.app.watch ? path.resolve(dir, manifest.app.watch) : null);
  if (watchDir && !captureCache) {
    try {
      fs.watch(watchDir, { recursive: true }, (ev, name) => {
        if (name && (insideDir(path.resolve(watchDir, name), path.join(dir, BOARD_ASSETS)) || insideDir(path.resolve(watchDir, name), path.join(dir, '.flowstage')))) return;
        if (name && path.dirname(path.resolve(watchDir, name)) === dir) {
          const leaf = path.basename(name);
          if (leaf === BOARD_FILE || leaf.startsWith('.' + COMMENTS + '.') || (leaf.startsWith('.' + BOARD_FILE + '.') && leaf.endsWith('.tmp'))) return;
        }
        clearTimeout(t2); t2 = setTimeout(async () => { components.update(); if (shooter) await shooter.clear({preserveComponents:true}); broadcast('app'); coverSoon(20000); }, 150);
      }).on('error', watchError);
    } catch {}
  }
  const assetsDir = path.join(dir, '.flowstage');
  let commentsQueue = Promise.resolve();
  let me = null; // the default comment author: git user.name
  let exporting = null, lastExport = null; // the Share button's export
  const jobs = {}; // the Share panel's publish and login runs, by host
  // --host: listen on the network; guests need the access code once (a cookie keeps it). This machine never does.
  // "Open on device" can switch it on later (POST __fs/network), with a code.
  let hosting = !!args.host;
  const newKey = () => crypto.randomBytes(6).toString('base64url');
  let key = hosting && !args['no-key'] ? String(args.key && args.key !== true ? args.key : newKey()) : null;
  // A saved board edit code: .flowstage/board-access.json (mode 0600; .flowstage is never committed, exported,
  // published or shown in the Code view).
  const accessFile = path.join(dir, '.flowstage', 'board-access.json');
  const savedEdit = (() => { try { return JSON.parse(fs.readFileSync(accessFile, 'utf8')).editCode; } catch { return null; } })();
  const editAccess = boardEditAccess(hosting, { saved: savedEdit, save(code) {
    try {
      if (!code) { fs.rmSync(accessFile, { force: true }); return; }
      fs.mkdirSync(path.dirname(accessFile), { recursive: true });
      const ig = path.join(path.dirname(accessFile), '.gitignore');
      if (!fs.existsSync(ig)) fs.writeFileSync(ig, '*\n');
      const tmp = accessFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ editCode: code, created: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, accessFile);
    } catch (e) { console.error(c.yellow('Could not save the board edit code: ' + e.message)); }
  } });
  const editedBy = new Map();
  const isEditor = (req) => hosting && editAccess.has(cookieOf(req, 'fs_edit'));
  let appProxy = null, proxyPort = null; // the app's dev server, for guests (bin/proxy.mjs)
  const netServers = []; // listeners on the network added after start
  // A tunnel's public URL for the app proxy (one tunnel reaches one port): guests who came through a tunnel load the app there.
  const appTunnel = typeof args['app-tunnel'] === 'string' ? args['app-tunnel'].replace(/\/$/, '') : null;
  // Where phones mirror from: who drives (the desktop viewer, or the phone) and which desktop tab. In memory only.
  let mirror = { drive: 'desktop', by: null };
  // The last phone on #/device left: the desktop drives again (a phone that comes back starts by following).
  const phonesLeft = () => {
    if (mirror.drive !== 'phone' || [...peers.values()].some((x) => String(x.view || '').startsWith('device'))) return;
    mirror = { ...mirror, drive: 'desktop' };
    broadcast('mirror', mirror);
  };
  // Presence: who has the host open, where, and their cursor. In memory only.
  const peers = new Map(); // session id -> { id, name, color, ... , seen }
  const exportInfo = (r) => ({ out: r.out, rel: path.relative(dir, r.out) || '.', size: r.size, zipSize: r.zipSize, comments: r.comments, pictures: r.pictures, at: new Date().toISOString() });
  let shooter = null; // Canvas pictures, made once the host has a URL
  let takeCover = async () => false, coverT = null;
  const coverSoon = (ms) => { if (args['no-cover']) return; clearTimeout(coverT); coverT = setTimeout(() => takeCover(), ms); coverT.unref?.(); };

  /** Guests from the network: the access code, once (the link's ?key= becomes a cookie). True = answered here. */
  const gate = (req, res, u = new URL(req.url, 'http://x'), claimEdit = true) => {
    if (isLocal(req)) return false;
    if (!hosting) { res.writeHead(403); res.end('Forbidden'); return true; }
    const edit = u.searchParams.get('edit');
    if (claimEdit && edit !== null && req.method === 'GET' && u.pathname === '/') {
      const status = editAccess.claim(edit);
      if (status !== 200) {
        res.writeHead(status, { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end(status === 429 ? 'Too many edit-code attempts. Try again in a minute.' : 'This board edit link is no longer valid.');
        return true;
      }
      u.searchParams.delete('edit');
      u.searchParams.delete('key');
      const cookies = [`fs_edit=${edit}; Path=/; HttpOnly; SameSite=Lax`];
      if (key) cookies.push(`fs_key=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
      res.writeHead(302, { 'Set-Cookie': cookies, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Location: u.pathname + u.search });
      res.end();
      return true;
    }
    if (!key) return false;
    const given = u.searchParams.get('key');
    if (given && sameKey(given, key)) {
      // The link's code becomes a cookie, and the address bar loses it (the #/device part stays: browsers keep the hash).
      u.searchParams.delete('key');
      res.writeHead(302, { 'Set-Cookie': `fs_key=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`, Location: u.pathname + (u.search || '') });
      res.end();
      return true;
    }
    if (!sameKey(cookieOf(req, 'fs_key'), key)) {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>Flowstage</title><body style="font:15px system-ui;display:grid;place-items:center;height:90vh;color:#444"><div><b>This Flowstage needs its access code.</b><p>Ask the person sharing it for the full link (it ends in <code>?key=…</code>).</p></div>');
      return true;
    }
    return false;
  };
  // A WebSocket (the app's HMR through the proxy) has no redirect to set a cookie with: the cookie must be there already.
  const gateUpgrade = (req) => isLocal(req) || (hosting && (!key || sameKey(cookieOf(req, 'fs_key'), key)));

  const handle = async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      const p = u.pathname;
      const local = isLocal(req);
      const json = (status, body) => {
        res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(body));
      };
      // A web page on another site can make the browser POST to localhost (it can't read the answer, but the write
      // still lands: switching the network on, saving tweaks, flows, grids). Browsers always send Origin on a
      // cross-site POST; Flowstage's own pages send their own origin, and the CLI sends none.
      if (req.method === 'POST' && req.headers.origin) { // "null" (a sandboxed frame) is refused too
        let same = false;
        try { const o = new URL(req.headers.origin).host; same = o === req.headers.host || o === String(req.headers['x-forwarded-host'] || '').split(',')[0].trim(); } catch {} // a tunnel may forward its public host
        if (!same) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Cross-site request refused.'); }
      }
      if (p === '/__fs/figma/plugin.zip' && req.method === 'GET') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Local workspace only.' });
        const archive = await figmaPackage();
        res.writeHead(200, { 'Content-Type':'application/zip', 'Cache-Control':'no-store',
          'Content-Disposition':'attachment; filename="Flowstage-Figma.zip"', 'Content-Length':archive.length });
        return res.end(archive);
      }
      if (p === '/__fs/link' && req.method === 'POST') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Local workspace only.' });
        const saved = JSON.parse((await readBody(req, 1024)) || '{}');
        if (saved?.fromHome && homePair) {
          const key=homePair;
          homePair=null;
          return json(200,issueLink({project:linkId,key}));
        }
        return json(200, issueLink(saved || {}));
      }
      if (p === '/__fs/code' || p === '/__fs/code/match') {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Source is available on this machine only.' });
        if (p.endsWith('/match') && req.method === 'POST') {
          try {
            const hints = JSON.parse(await readBody(req, 16 * 1024));
            return json(200, { candidates: matchSource(dir, hints || {}) });
          } catch { return json(400, { error: 'Could not match this layer to source.' }); }
        }
        if (req.method !== 'GET' || p.endsWith('/match')) return json(405, { error: 'Unsupported request.' });
        if (!u.searchParams.has('file')) return json(200, codeFiles(dir));
        const file=readWorkspaceCode(dir,u.searchParams.get('file'),manifest.library?.sourceRoot);
        return file ? json(200, file) : json(404, { error: 'File is unavailable.' });
      }
      if (p === '/__fs/screens/pending') {
        // Set by flowstage import: open Find screens once. GET reads it, POST clears it. Local only.
        res.writeHead(isLocalWorkspaceRequest(req, local) ? 200 : 403, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        if (!isLocalWorkspaceRequest(req, local)) return res.end(JSON.stringify({ error: 'Available on this machine only.' }));
        const marker = path.join(dir, '.flowstage', 'find-screens.pending');
        if (req.method === 'POST') { await fsp.unlink(marker).catch(() => {}); return res.end(JSON.stringify({ pending: false })); }
        return res.end(JSON.stringify({ pending: fs.existsSync(marker) }));
      }
      if (p === '/__fs/screens/find' || p === '/__fs/screens/preview') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Available on this machine only.' });
        const m = await readManifest(dir);
        if (p.endsWith('/find')) {
          if (req.method === 'GET') return json(200, findRoutes(dir, m));
          if (req.method !== 'POST') return json(405, { error: 'Use GET or POST.' });
          try {
            const body = JSON.parse(await readBody(req, 128 * 1024));
            return json(200, saveFoundScreens(dir, body.screens, body.flows || [], checkManifest));
          } catch (error) { return json(400, { error: error.message }); }
        }
        if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
        if (!shooter) return json(503, { error: 'Chrome is required to preview a route.' });
        try {
          const { routes } = findRoutes(dir, m);
          const route = routes.find(({ pattern }) => pattern === u.searchParams.get('route'));
          const candidate = route && resolveRoute(route.pattern, JSON.parse(u.searchParams.get('values') || '{}'));
          if (!candidate) return json(400, { error: 'Fill in each required parameter.' });
          if (appUrl) {
            try {
              const target = new URL(candidate, appUrl);
              const probe = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
              const location = probe.headers.get('location');
              await probe.body?.cancel();
              if (location) {
                const redirect = new URL(location, target);
                if (authPath(redirect.pathname + redirect.hash) && !authPath(candidate)) return json(409, { signIn: true });
              }
            } catch {}
          }
          const screen = { id: 'found-route', path: candidate, candidate };
          const file = await shooter.get(screen, u.searchParams.get('theme') === 'dark' ? 'dark' : 'light', {});
          return sendFile(res, file);
        } catch (error) {
          return error.signIn ? json(409, { signIn: true }) : json(500, { error: 'The app did not produce a preview.' });
        }
      }
      if ((p === '/__fs/components/source' || p.startsWith(EXTERNAL_STORYBOOK)) && !isLocalWorkspaceRequest(req, local)) {
        res.writeHead(403, { 'Content-Type': MIME['.json'] });
        return res.end(JSON.stringify({ error: 'Available on this machine only.' }));
      }
      if (gate(req, res, u)) return;
      const boardEditor = !local && isEditor(req);
      if (!local) {
        // Guests look and comment; only this machine writes the project.
        if (req.method === 'POST' && !(boardEditor && p === '/__fs/board') && ['/__fs/tweak-defaults', '/__fs/flows', '/__fs/grids', '/__fs/shots/clear', '/__fs/export', '/__fs/edits', '/__fs/cover', '/__fs/clip', '/__fs/board', '/__fs/asset', '/__fs/present-background', '/__fs/screen-notes', '/__fs/variants', '/__fs/branch', '/__fs/variations', '/__fs/token-edits'].includes(p)) {
          res.writeHead(403, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: 'Only the person hosting can do that.' }));
        }
      }
      if (p === '/__fs/session') {
        return json(200, { local, boardEditor, hosting, name: local ? (me ?? (me = gitName(dir) || '')) : null, dir: local ? dir : undefined });
      }
      if (p === '/__fs/chat') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'The agent chat works on this computer only.' });
        if (req.method === 'GET') return json(200, chat.state());
        if (req.method !== 'POST') return json(405, { error: 'Use GET or POST.' });
        let body;
        try { body = JSON.parse(await readBody(req, 128 * 1024)); } catch { return json(400, { error: 'That message could not be read.' }); }
        const result = await chat.act(body && typeof body === 'object' ? body : {});
        return json(result.status, result.body);
      }
      if (p === '/__fs/presence' && req.method === 'GET') {
        return json(200, [...peers.values()]);
      }
      if (p === '/__fs/presence' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 32 * 1024)) || '{}');
        if (!b.id || typeof b.id !== 'string' || b.id.length > 64) { res.writeHead(400); return res.end(); }
        if (b.leave) { if (peers.delete(b.id)) { broadcast('leave', { id: b.id }); phonesLeft(); } }
        else {
          const prev = peers.get(b.id) || {};
          const pick = (k, max) => (typeof b[k] === 'string' ? b[k].slice(0, max) : prev[k]);
          const next = { ...prev, id: b.id, name: pick('name', 60) || 'Guest', color: pick('color', 20), hash: pick('hash', 2000), view: pick('view', 200),
            listening: local && 'listening' in b ? !!b.listening : prev.listening,
            editing: local || boardEditor ? (Array.isArray(b.editing) ? b.editing.filter((id) => typeof id === 'string' && id.length <= 200).slice(0, 32) : prev.editing) : [],
            cursor: 'cursor' in b ? b.cursor : prev.cursor, state: 'state' in b ? b.state : prev.state, following: 'following' in b ? b.following : prev.following, guest: !local, seen: Date.now(),
            // An agent (flowstage who/go/point/watch, from this machine) stays 10 minutes after its last word; people need a heartbeat.
            kind: local && b.kind === 'agent' ? 'agent' : prev.kind };
          peers.set(b.id, next);
          broadcast('presence', next);
        }
        res.writeHead(204); return res.end();
      }
      // Open on device: is this server on the network, at which addresses, with which code; POST switches it on.
      if (p === '/__fs/network/edit-access' && req.method === 'POST') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only the person hosting can change edit access.' });
        const body = JSON.parse(await readBody(req, 1024));
        if (!hosting || (typeof body.enabled !== 'boolean' && body.rotate !== true)) return json(400, { error: 'Enable network hosting first.' });
        const before = editAccess.code();
        if (body.rotate === true) editAccess.rotate(); else editAccess.set(body.enabled);
        if (before && editAccess.code() !== before) {
          // The old code no longer works: guests who used it lose editing now.
          for (const peer of peers.values()) if (peer.guest && peer.editing?.length) { peer.editing = []; broadcast('presence', peer); }
        }
        broadcast('board');
        return json(200, { ok: true, ...networkInfo() });
      }
      if (p === '/__fs/network') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { ok: false, error: 'Only the person hosting can do that.' });
        if (req.method === 'POST') {
          try { await startNetwork(); } catch (e) { return json(500, { ok: false, error: e.message }); }
        }
        return json(200, { ok: true, ...networkInfo() });
      }
      // Who drives the mirror between a desktop and a phone on #/device: { drive: 'desktop'|'phone', by: <desktop session> }.
      if (p === '/__fs/mirror') {
        if (req.method === 'POST') {
          const b = JSON.parse((await readBody(req, 4096)) || '{}');
          if (b.drive === 'desktop' || b.drive === 'phone') mirror.drive = b.drive;
          // Only this machine's tabs say which desktop phones follow.
          if (local && typeof b.by === 'string' && b.by.length <= 64) mirror.by = b.by;
          broadcast('mirror', mirror);
        }
        return json(200, mirror);
      }
      // "Add to Home Screen" from #/device: full screen, no browser bar. The start URL carries the code (a home-screen
      // app has its own cookies), so it is only given to someone who already has the code.
      if (p === '/__fs/device.webmanifest') {
        const m = await readManifest(dir).catch(() => ({}));
        res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ name: `${m.name || 'Flowstage'} on device`, short_name: m.name || 'Flowstage', display: 'standalone',
          start_url: key ? `/?key=${encodeURIComponent(key)}#/device` : '/#/device', scope: '/', background_color: '#000000', theme_color: '#000000',
          icons: [{ src: '/flowstage.svg', sizes: 'any', type: 'image/svg+xml' }] }));
      }
      if (p === '/__fs/manifest') {
        if (!['GET', 'HEAD'].includes(req.method)) {
          res.writeHead(local ? 405 : 403, { Allow: 'GET, HEAD' });
          return res.end();
        }
        const m = await readManifest(dir).catch((e) => ({ __error: e.message }));
        if (!m.__error) {
          m.__check = checkManifest(m);
          if (m.app && appUrl) m.app.url = appUrl;
          // A guest's browser can't reach this machine's "localhost": the app proxy's port on the address it used to reach
          // the host (or the app tunnel, for a guest who came through a tunnel); without a proxy, that address and the app's port.
          if (!local && m.app?.url && proxyPort && isLoopbackUrl(m.app.url)) {
            try { m.app.url = guestAppUrl(m.app.url, { hostHeader: req.headers.host, proxyPort, tunnel: fromTunnel(req) ? appTunnel : null }); } catch {}
          } else if (!local && m.app?.url) {
            try { const a2 = new URL(m.app.url); if (/^(localhost|127\.0\.0\.1)$/.test(a2.hostname)) { a2.hostname = (req.headers.host || '').replace(/:\d+$/, '') || a2.hostname; m.app.url = a2.href.replace(/\/$/, m.app.url.endsWith('/') ? '/' : ''); } } catch {}
          }
        }
        return json(200, m);
      }
      if (p === '/__fs/asset' && req.method === 'POST') {
        const { status, ...result } = manifest.canvas?.render === 'app'
          ? { status: 400, error: 'This Canvas is owned by the app.' } : await saveAsset(dir, req);
        return json(status, result);
      }
      if (p.startsWith('/' + BOARD_ASSETS + '/')) return await serveBoardAsset(res, dir, p.slice(1));
      if (p === '/__fs/starter-kit' && req.method === 'POST') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only the person hosting can insert a starter kit.' });
        if (manifest.canvas?.render === 'app') return json(400, { error: 'This Canvas is owned by the app.' });
        try {
          const { name } = JSON.parse(await readBody(req, 4096));
          const items = await loadStarterKit(name);
          await installKitAssets(dir, items);
          return json(200, { items });
        } catch (error) { return json(400, { error: error.message }); }
      }
      if (p === '/__fs/export-image' && req.method === 'POST') {
        const imageError = (status, error) => { res.writeHead(status, { 'Content-Type': MIME['.json'] }); res.end(JSON.stringify({ error })); };
        if (!isLocalWorkspaceRequest(req, local)) return imageError(403, 'Only the person hosting can export images.');
        if (manifest.canvas?.render === 'app') return imageError(400, 'This Canvas is owned by the app.');
        let options;
        try {
          options = exportImageOptions(JSON.parse(await readBody(req, 4096)));
          if (options.theme && !(manifest.themes || ['light', 'dark']).includes(options.theme)) throw new Error('Unknown theme.');
        } catch (error) { return imageError(400, error.message); }
        try {
          const image = await renderBoardImage(`http://localhost:${port}`, options);
          res.writeHead(200, { 'Content-Type': options.format === 'png' ? 'image/png' : 'application/pdf',
            'Content-Disposition': `attachment; filename="${boardImageName(image.title || options.page, options.format)}"`, 'Cache-Control': 'no-store' });
          return res.end(image.bytes);
        } catch (error) { return imageError(500, error.message); }
      }
      if (p === '/__fs/board' && ['GET', 'POST'].includes(req.method)) {
        let result;
        if (req.method === 'GET') result = { status: 200, ...readBoard(dir, screenIds(manifest)) };
        else if (manifest.canvas?.render === 'app') result = { status: 400, errs: ['This Canvas is owned by the app.'] };
        else {
          let body;
          try { body = JSON.parse(await readBody(req, local ? 50e6 : 512 * 1024)); }
          catch { body = null; }
          const ids = screenIds(await readManifest(dir));
          if (!local && (!isEditor(req) || !req.headers.origin)) result = { status: 403, errs: ['Board edit access is required.'] };
          else if (body && (body.base === null || typeof body.base === 'string')) {
            const { base, changes, by, ...board } = body;
            if (changes !== undefined) result = saveBoardChanges(dir, ids, changes, { guest: !local });
            else if (local || (base === null && Array.isArray(board.pages) && board.pages.length === 1 &&
              Object.keys(board).every((field) => ['pages', 'version'].includes(field)) && board.pages[0]?.id === 'main' &&
              board.pages[0].kind === 'board' && Object.keys(board.pages[0]).every((field) => ['id', 'name', 'kind', 'items'].includes(field)) &&
              Array.isArray(board.pages[0].items) && board.pages[0].items.every(knownBoardItem))) {
              result = saveBoard(dir, ids, board, base);
            } else result = { status: 403, errs: ['Guests can edit board items only.'] };
            if (result.status === 200) {
              const author = peers.get(by)?.name || (local ? me || gitName(dir) || 'Host' : 'Guest');
              for (const change of changes || []) {
                editedBy.delete(change.id);
                editedBy.set(change.id, author);
                if (editedBy.size > 8192) editedBy.delete(editedBy.keys().next().value);
              }
            }
          } else result = { status: 400, errs: ['Expected a board file and its base hash.'] };
        }
        const { status, board, base, errs, conflicts } = result;
        const authors = conflicts && Object.fromEntries(conflicts.map((id) => [id, editedBy.get(id) || 'another editor']));
        return json(status, { board, base, errs, local, editable: local || isEditor(req), authors });
      }
      if (p === '/__fs/bridge.js') return sendFile(res, BRIDGE, { hostAsset: true });
      if (p === '/__fs/glass.js') return sendFile(res, GLASS, { hostAsset: true });
      if (p === '/__fs/comments') {
        if (req.method === 'POST') {
          const { ops } = JSON.parse((await readBody(req)) || '{}');
          if (!local && (!Array.isArray(ops) || ops.some((op) => !['add', 'reply'].includes(op?.op)))) {
            res.writeHead(403, { 'Content-Type': MIME['.json'] });
            return res.end(JSON.stringify({ ok: false, error: 'Guests can add comments and replies.' }));
          }
          try {
            const store = await commentOps(ops);
            res.writeHead(200, { 'Content-Type': MIME['.json'] });
            return res.end(JSON.stringify({ ok: true, store }));
          } catch (e) {
            res.writeHead(400, { 'Content-Type': MIME['.json'] });
            return res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        }
        const store = await readComments(dir);
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        // Guests name themselves; the host's git name is only for the host.
        return res.end(JSON.stringify({ store, me: local ? me ?? (me = gitName(dir) || '') : '' }));
      }
      // Suggested token changes (Phase C): .flowstage/token-edits.json. A preview on the Tokens page until an agent makes them.
      if (p === '/__fs/token-edits') {
        const file = path.join(assetsDir, 'token-edits.json');
        if (req.method === 'POST') {
          let body;
          try { body = JSON.parse((await readBody(req)) || '{}'); } catch {}
          if (!Array.isArray(body?.edits) || body.edits.length > 2000 || body.edits.some((e) => !e || typeof e.path !== 'string' || !['create', 'update', 'delete'].includes(e.op))) {
            res.writeHead(400, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: 'edits must be a list of { path, op }' }));
          }
          await fsp.mkdir(assetsDir, { recursive: true });
          const ig = path.join(assetsDir, '.gitignore');
          if (!fs.existsSync(ig)) await fsp.writeFile(ig, '*\n');
          const temp = file + '.' + crypto.randomUUID() + '.tmp';
          try { await fsp.writeFile(temp, JSON.stringify({ edits: body.edits }, null, 2) + '\n', { flag: 'wx' }); await fsp.rename(temp, file); }
          finally { await fsp.rm(temp, { force: true }); }
          broadcast('tokenedits', { from: body.from || null });
          res.writeHead(200, { 'Content-Type': MIME['.json'] });
          return res.end(JSON.stringify({ ok: true }));
        }
        let edits = [];
        try { edits = JSON.parse(await fsp.readFile(file, 'utf8')).edits || []; } catch {}
        return json(200, { edits });
      }
      // Design mode's changes: .flowstage/edits.json. A preview laid over the app, never the app's code.
      if (p === '/__fs/edits') {
        const file = path.join(assetsDir, 'edits.json');
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)) || '{}');
          if (!Array.isArray(body.edits)) { res.writeHead(400, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: 'edits must be a list' })); }
          await fsp.mkdir(assetsDir, { recursive: true });
          const ig = path.join(assetsDir, '.gitignore');
          if (!fs.existsSync(ig)) await fsp.writeFile(ig, '*\n'); // local state: previews, pictures, the server's address
          await fsp.writeFile(file, JSON.stringify({ edits: body.edits }, null, 2) + '\n');
          broadcast('edits', { from: body.from || null });
          res.writeHead(200, { 'Content-Type': MIME['.json'] });
          return res.end(JSON.stringify({ ok: true }));
        }
        let edits = [];
        try { edits = JSON.parse(await fsp.readFile(file, 'utf8')).edits || []; } catch {}
        return json(200, { edits });
      }
      // The projects home's card picture: { screen } picks the screen (flowstage.json "cover"); { refresh } retakes it now.
      // Clip content, for a screen whose layers reach past its frame.
      if (req.method === 'POST' && p === '/__fs/clip') {
        const body = JSON.parse((await readBody(req)) || '{}'), m = await readManifest(dir);
        const screen = (m.screens || []).find((s) => s.id === body.screen);
        if (!screen || typeof body.clip !== 'boolean' || !m.devices?.[screen.device]?.bleed) return json(400, { error: 'Nothing reaches past this screen.' });
        if (body.clip) delete screen.clip; else screen.clip = false;
        await fsp.writeFile(path.join(dir, MANIFEST), JSON.stringify(m, null, 2) + '\n');
        return json(200, { ok: true });
      }
      if (req.method === 'POST' && p === '/__fs/cover') {
        const body = JSON.parse((await readBody(req)) || '{}');
        if (body.screen !== undefined) {
          const m = await readManifest(dir);
          if (body.screen && !(m.screens || []).some((s) => s.id === body.screen)) return json(400, { error: 'No such screen.' });
          if (body.screen) m.cover = body.screen; else delete m.cover;
          await fsp.writeFile(path.join(dir, MANIFEST), JSON.stringify(m, null, 2) + '\n');
          manifest = m;
        }
        const ok = await takeCover();
        return json(ok ? 200 : 503, ok ? { ok: true } : { error: shooter ? 'The picture could not be taken.' : `Covers need ${BROWSER_NAMES}; run flowstage setup-browser or set CHROME_PATH.` });
      }
      // Writes from the host UI: tweak defaults and recorded flows go into flowstage.json.
      if (req.method==='POST' && p==='/__fs/components/category') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Only the host can organize components.'});
        try {
          const {id,kind,previous}=JSON.parse(await readBody(req));
          const stories=(await components.catalog({includeExternal:false})).stories || [];
          if (!stories.some(s=>s.id===id) || !Object.hasOwn(componentKinds,kind)) throw new Error('Unknown preview or category.');
          const file=path.join(dir,MANIFEST);
          const original=fs.readFileSync(file,'utf8');
          const m=JSON.parse(original);
          const entries=m.components.catalog ||= {};
          if ((entries[id]?.kind || '')!==previous) throw new Error('Category changed. Refresh and try again.');
          entries[id]={...entries[id],kind};
          saveNewFiles(file,original,m,[]);
          manifest=m;
          components.update(); broadcast('manifest'); broadcast('components');
          return json(200,{ok:true});
        } catch(e) { return json(409,{error:e.message}); }
      }
      if (req.method === 'POST' && p === '/__fs/components/generate-gallery') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Only the host can create previews.'});
        try {
          const report = await discover(dir);
          const result = await writeGallery(dir,report);
          manifest = await readManifest(dir);
          components.update();
          broadcast('manifest'); broadcast('components');
          return json(200,result);
        } catch (e) { return json(409,{error:e.message}); }
      }
      if (req.method === 'GET' && p === '/__fs/components/discover') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only the host can scan source files.' });
        try { return json(200, await discover(dir)); }
        catch { return json(500, { error: 'Could not read component sources. Check folder access and retry.' }); }
      }
      if (req.method === 'GET' && p === '/__fs/components') {
        const catalog = await components.catalog({ refresh: u.searchParams.has('refresh'), includeExternal: isLocalWorkspaceRequest(req, local) });
        const data = { ...catalog };
        if (data.stories?.length) {
          const own = data.stories.filter((story) => !story.external);
          data.stories = [...await figma.stories(own).catch(() => own), ...data.stories.filter((story) => story.external)];
        }
        data.figma = figma.info();
        data.mcp = mcp.routes({ refresh: u.searchParams.has('refresh') });
        return json(data.error ? 503 : 200, data);
      }
      if (req.method === 'POST' && p === '/__fs/components/retry') {
        if (!local) { res.writeHead(403); return res.end(); }
        components.restart();
        res.writeHead(204);
        return res.end();
      }
      // Add component files from the empty Components page: source files go to components/, Markdown briefs to docs/.
      if (req.method === 'POST' && p === '/__fs/components/upload') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only this computer can add component files.' });
        try {
          const body = JSON.parse(await readBody(req, 8_000_000));
          const codeDir = path.join(dir, 'components'), docsDir = path.join(dir, 'docs');
          const files = [];
          for (const f of Array.isArray(body.files) ? body.files : []) {
            const name = path.basename(String(f?.name || ''));
            const text = String(f?.text ?? '');
            if (Buffer.byteLength(text) > 2_000_000) continue;
            if (/\.md$/i.test(name)) {
              await fsp.mkdir(docsDir, { recursive: true });
              await fsp.writeFile(path.join(docsDir, name), text);
              files.push('docs/' + name);
            } else if (/\.(tsx?|jsx?)$/i.test(name)) {
              await fsp.mkdir(codeDir, { recursive: true });
              await fsp.writeFile(path.join(codeDir, name), text);
              files.push('components/' + name);
            }
          }
          if (!files.length) return json(400, { error: 'Choose .ts, .tsx, .js, .jsx or .md files.' });
          broadcast('docs');
          return json(200, { ok: true, files });
        } catch (e) { return json(400, { error: e.message }); }
      }
      // Connect a Storybook from the empty Components page: a build folder or a reachable URL in flowstage.json.
      if (req.method === 'POST' && p === '/__fs/components/connect') {
        if (!local) return json(403, { error: 'Only this computer can connect Storybook.' });
        try {
          const body = JSON.parse((await readBody(req)) || '{}');
          const storybook = String(body.storybook || '').trim();
          if (!storybook) return json(400, { error: 'Paste a Storybook URL or a build folder.' });
          manifest = await readManifest(dir);
          manifest.components = { ...(manifest.components || {}), storybook };
          const file = path.join(dir, MANIFEST);
          const temp = path.join(dir, `.${MANIFEST}.${crypto.randomUUID()}.tmp`);
          await fsp.writeFile(temp, JSON.stringify(manifest, null, 2) + '\n');
          await fsp.rename(temp, file);
          manifest = await readManifest(dir);
          components.update();
          broadcast('manifest'); broadcast('components');
          return json(200, { ok: true, components: manifest.components });
        } catch (e) { return json(400, { error: e.message }); }
      }
      if (p === '/__fs/components/source' || p.startsWith(EXTERNAL_STORYBOOK)) {
        if (req.method === 'POST' && p === '/__fs/components/source') {
          try {
            const body = JSON.parse(await readBody(req, 8192));
            await components.external.act(body.id, body.action, body.command);
            return json(200, { ok: true });
          } catch (error) { return json(400, { error: error.message }); }
        }
        if (req.method === 'GET' && p.startsWith(EXTERNAL_STORYBOOK)) {
          const [id, ...rest] = p.slice(EXTERNAL_STORYBOOK.length).split('/');
          const root = await components.external.staticRoot(id);
          const file = root && await storybookFile(root, rest.join('/') || 'iframe.html');
          if (file) return sendFile(res, file, { sandbox: true });
          return json(404, { error: 'Storybook file not found.' });
        }
        return json(405, { error: 'Unsupported request.' });
      }
      if (req.method === 'GET' && p.startsWith(STORYBOOK_PATH)) {
        const root = await components.staticRoot();
        const file = root && await storybookFile(root, p.slice(STORYBOOK_PATH.length) || 'index.html');
        if (file) return await sendFile(res, file);
        res.writeHead(404);
        return res.end('Storybook file not found.');
      }

      // The project's design tokens (Phase C): the model from its token files, for the Tokens page.
      if (req.method === 'GET' && p === '/__fs/tokens') {
        // figma.tokens.file is the Figma side, not a second copy of the code tokens.
        let loaded;
        const figmaFile = manifest.figma?.tokens?.file;
        if (figmaFile) {
          loaded = loadTokenFiles(dir, manifest.tokens || {});
          const rel = path.posix.normalize(figmaFile);
          loaded.files = loaded.files.filter((f) => f.name !== rel);
        }
        const t = projectTokens(dir, manifest, loaded);
        const payload = tokensPayload(t, manifest.tokens?.cssPrefix || '');
        try {
          const fx = await figma.tokens();
          if (fx?.model) attachFigma(payload, fx.model, { file: fx.file, source: fx.source, fetchedAt: fx.fetchedAt, lastModified: fx.lastModified, stale: fx.stale });
          if (fx?.message) payload.figmaMessage = fx.message;
          if (fx && !fx.model && !fx.message) payload.figmaMessage = 'Figma is configured but no token model could be read.';
        } catch (e) { payload.figmaMessage = e.message; }
        payload.figmaInfo = figma.info();
        payload.mcp = mcp.routes({ refresh: u.searchParams.has('refresh') });
        return json(200, payload);
      }
      // DESIGN.md: upload one Markdown file from the empty Tokens page, then the normal Import flow maps it to tokens.
      if (req.method === 'POST' && p === '/__fs/design-md/upload') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only this computer can add DESIGN.md.' });
        try {
          const body = JSON.parse(await readBody(req, 4_000_000));
          const file = (Array.isArray(body.files) ? body.files : []).find((f) => /\.md$/i.test(String(f?.name || '')));
          if (!file) return json(400, { error: 'Choose a Markdown (.md) file.' });
          const text = String(file.text ?? '');
          if (!text.trim()) return json(400, { error: 'That file is empty.' });
          const target = designMdFile(dir, manifest);
          await fsp.mkdir(path.dirname(target), { recursive: true });
          await fsp.writeFile(target, text);
          broadcast('tokens');
          return json(200, { ok: true, file: path.relative(dir, target).split(path.sep).join('/') });
        } catch (e) { return json(400, { error: e.message }); }
      }
      // DESIGN.md: status (a diff when it was edited), Export (tokens -> file) and Import (accepted changes -> token files).
      if (p === '/__fs/design-md' || p === '/__fs/design-md/export' || p === '/__fs/design-md/import') {
        try {
          if (req.method === 'GET' && p === '/__fs/design-md') return json(200, designMdStatus(dir, manifest));
          if (req.method === 'POST') {
            if (!local) { res.writeHead(403); return res.end(); }
            if (p.endsWith('/export')) { const r = exportDesignMd(dir, manifest); broadcast('tokens'); return json(200, r); }
            const body = JSON.parse((await readBody(req)) || '{}');
            const r = importDesignMd(dir, manifest, Array.isArray(body.keys) ? body.keys : []);
            manifest = await readManifest(dir);
            broadcast('tokens');
            return json(200, r);
          }
        } catch (e) { return json(500, { error: e.message }); }
      }
      if (['/__fs/patterns/screens','/__fs/components/template'].includes(p) && req.method==='POST') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Host only.'});
        try {
          const create=p.endsWith('/screens') ? createScreens : generateElement;
          const result=create(dir,JSON.parse(await readBody(req)));
          manifest=await readManifest(dir);
          components.update();
          broadcast('manifest'); broadcast('components');
          return json(200,result);
        } catch(e) { return json(409,{error:e.message}); }
      }
      if (p === '/__fs/library/history') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Host only.'});
        try {
          if (req.method==='POST') {
            undoPull(dir,JSON.parse(await readBody(req)).id);
            manifest=await readManifest(dir);
            components.update();
            for (const key of ['manifest','tokens','components','docs']) broadcast(key);
          }
          return json(200,{history:history(dir),consumers:await consumers(manifest.library?.id)});
        } catch(e) { return json(409,{error:e.message}); }
      }
      if (p === '/__fs/library/references') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Only the host can manage library references.'});
        try {
          if (req.method === 'POST') {
            await setLibraryOptions(dir,JSON.parse(await readBody(req)));
            manifest = await readManifest(dir);
            broadcast('manifest');
          }
          return json(200,{libraries:await libraryReferences(dir)});
        } catch(e) { return json(400,{error:e.message}); }
      }
      // Design systems on this computer: the list for the connect dialog, and connecting one to this project.
      if (p === '/__fs/design-systems' && req.method === 'GET') {
        if (!local) return json(403, { error: 'Only this computer can list design systems.' });
        const { systems } = await readSystems();
        return json(200, { systems: systems.map(({ id, name, source, version, updatedAt }) => ({ id, name, source, version, updatedAt })) });
      }
      if (p === '/__fs/design-systems/connect' && req.method === 'POST') {
        if (!local) return json(403, { error: 'Only this computer can connect a design system.' });
        try {
          const body = JSON.parse((await readBody(req)) || '{}');
          let system = null;
          if (body.id) system = (await readSystems()).systems.find((x) => x.id === String(body.id)) || null;
          else system = await addSystem({ name: body.name, kind: body.kind, ref: body.ref });
          if (!system) return json(404, { error: 'That design system is not in your list.' });
          const r = await connectProject(dir, system, body.mode);
          manifest = await readManifest(dir);
          broadcast('manifest'); broadcast('tokens'); broadcast('components'); broadcast('docs');
          return json(200, { ok: true, system: { id: system.id, name: system.name, source: system.source }, copied: r.copied });
        } catch (e) { return json(400, { error: String(e.stderr || e.message).split('\n')[0] }); }
      }
      // Design-system library: what this project copied from a design system, and what a pull would change.
      if (p === '/__fs/library' || p === '/__fs/library/pull') {
        if (!manifest.library) return json(200, { connected: false });
        try {
          if (req.method === 'POST' && p === '/__fs/library/pull') {
            if (!local) { res.writeHead(403); return res.end(); }
            const r = await pullLibrary(dir);
            if (r.error || r.missing) return json(409, { error: r.error || r.missing });
            manifest = await readManifest(dir);
            components.update();
            for (const key of ['manifest','tokens','components','docs']) broadcast(key);
            return json(200, { ok: true, touched: r.touched, skipped: r.skipped, diff: r.diff, library: manifest.library });
          }
          if (req.method === 'GET') {
            const { src, ...r } = await libraryDiff(dir);
            return json(200, r);
          }
        } catch (e) { return json(500, { error: e.message }); }
      }
      if (req.method === 'POST' && (p === '/__fs/figma/editable' || p === '/__fs/figma/cloud')) {
        if (!local) return json(403, { error: 'Only this computer can update editable screens.' });
        try {
          req.setEncoding('utf8');
          const body=JSON.parse(await readBody(req,129*1024*1024));
          const result=p.endsWith('/cloud') ? await cloud(body) : editable(body);
          if(result.structure || result.restored) {
            manifest=await readManifest(dir);
            result.screens=manifest.screens;
          }
          return json(200,result);
        } catch(error) { return json(400,{error:error.message}); }
      }
      // Figma: set the file from a link, so the empty Tokens page can connect without editing flowstage.json.
      if (req.method === 'POST' && p === '/__fs/figma/connect') {
        if (!local) return json(403, { error: 'Only this computer can connect Figma.' });
        try {
          const body = JSON.parse((await readBody(req)) || '{}');
          const raw = String(body.file || body.url || '').trim();
          const key = figmaFileKey(raw);
          if (!key) return json(400, { error: 'Paste a Figma file link or file key.' });
          manifest = await readManifest(dir);
          manifest.figma = { ...(manifest.figma || {}), file: raw };
          const file = path.join(dir, MANIFEST);
          const temp = path.join(dir, `.${MANIFEST}.${crypto.randomUUID()}.tmp`);
          await fsp.writeFile(temp, JSON.stringify(manifest, null, 2) + '\n');
          await fsp.rename(temp, file);
          manifest = await readManifest(dir);
          broadcast('manifest'); broadcast('tokens');
          return json(200, { ok: true, file: key, figma: manifest.figma });
        } catch (e) { return json(400, { error: e.message }); }
      }
      // Figma (C6): Refresh re-reads the Variables API or the export file. Only this computer can ask for a fetch.
      if (req.method === 'POST' && p === '/__fs/figma/refresh') {
        if (!local) { res.writeHead(403); return res.end(); }
        if (!manifest.figma) { res.writeHead(404, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: 'This project has no "figma" in flowstage.json.' })); }
        const r = await figma.tokens({ refresh: true });
        broadcast('tokens');
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: !!r?.model, message: r?.message || null, source: r?.source || null,
          lastModified: r?.lastModified || null, tokens: r?.model?.tokens.size || 0, problems: r?.model?.problems || [] }));
      }
      if (req.method === 'GET' && p === '/__fs/figma/images') {
        const ids = String(u.searchParams.get('ids') || '').split(',').map((x) => x.trim()).filter(Boolean);
        const file = u.searchParams.get('file');
        const linked = file && ids.filter((id) => (manifest.screens || []).some((screen) => screen.figmaFile === file && screen.figmaNodeId === id));
        const canFetch = isLocalWorkspaceRequest(req, local);
        const r = await figma.images(linked || ids, { file: linked?.length ? file : undefined,
          refresh: canFetch && u.searchParams.has('refresh'), allowNetwork: canFetch });
        return json(200, r);
      }
      if (req.method === 'GET' && p.startsWith('/__fs/figma/image/')) {
        const file = figma.imageFile(decodeURIComponent(p.slice('/__fs/figma/image/'.length)));
        if (!file) { res.writeHead(404); return res.end('No such Figma picture.'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'image/png', 'Cache-Control': 'max-age=300', 'X-Content-Type-Options': 'nosniff' });
        return res.end(await fsp.readFile(file));
      }
      // Add token files from the empty Tokens page: .json / .css / .ts / .js files are copied into tokens/.
      // A .ts/.js token module is kept for the agent to convert, since Flowstage itself reads JSON and CSS.
      if (req.method === 'POST' && p === '/__fs/tokens/upload') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only this computer can add token files.' });
        try {
          const body = JSON.parse(await readBody(req, 8_000_000));
          const out = path.join(dir, 'tokens');
          await fsp.mkdir(out, { recursive: true });
          let written = 0;
          const convert = [];
          for (const f of Array.isArray(body.files) ? body.files : []) {
            const name = path.basename(String(f?.name || ''));
            const text = String(f?.text ?? '');
            if (!/\.(json|css|ts|js)$/i.test(name) || Buffer.byteLength(text) > 2_000_000) continue;
            await fsp.writeFile(path.join(out, name), text);
            written++;
            if (/\.(ts|js)$/i.test(name)) convert.push(name);
          }
          if (!written) return json(400, { error: 'Choose .json, .css, .ts or .js token files.' });
          broadcast('tokens');
          return json(200, { ok: true, written, convert });
        } catch (e) { return json(400, { error: e.message }); }
      }
      // Add Markdown docs from the empty Docs page: .md files are copied into the project's docs/ folder.
      if (req.method === 'POST' && p === '/__fs/docs/upload') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Only this computer can add docs.' });
        try {
          const body = JSON.parse(await readBody(req, 8_000_000));
          const out = path.join(dir, 'docs');
          await fsp.mkdir(out, { recursive: true });
          let written = 0;
          for (const f of Array.isArray(body.files) ? body.files : []) {
            const name = path.basename(String(f?.name || ''));
            const text = String(f?.text ?? '');
            if (!/\.md$/i.test(name) || Buffer.byteLength(text) > 2_000_000) continue;
            await fsp.writeFile(path.join(out, name), text);
            written++;
          }
          if (!written) return json(400, { error: 'Choose Markdown (.md) files.' });
          broadcast('docs');
          return json(200, { ok: true, written });
        } catch (e) { return json(400, { error: e.message }); }
      }
      if (req.method === 'POST' && p === '/__fs/docs/save') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Only the host can edit guides.'});
        try {
          await saveGuide(dir,JSON.parse(await readBody(req, 12_800_000)));
          broadcast('docs');
          return json(200,{ok:true});
        } catch (e) { return json(409,{error:e.message}); }
      }
      // The project's Markdown docs (Phase C7): cards for a Docs page.
      if (req.method === 'GET' && p === '/__fs/docs') {
        return json(200, await docsPayload(dir));
      }
      // Pictures in Markdown docs can come from the project or the local allow-listed library root.
      if (req.method === 'GET' && p.startsWith('/__fs/project-image/')) {
        try {
          const rel = decodeURIComponent(p.slice('/__fs/project-image/'.length));
          if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(rel) || rel.split(/[\\/]/).includes('..')) throw new Error('not an image in the project');
          const root=await fsp.realpath(dir);
          let real=await fsp.realpath(path.join(root,rel)).catch(()=>null);
          if (!real?.startsWith(root+path.sep)) {
            const sourceRoot=manifest.library?.sourceRoot;
            if (!isLocalWorkspaceRequest(req,local) || typeof sourceRoot!=='string' || !path.isAbsolute(sourceRoot)) throw new Error('outside the project');
            real=safeProjectFile(await fsp.realpath(sourceRoot),rel)?.file;
            if (!real) throw new Error('outside the library');
          }
          res.writeHead(200, { 'Content-Type': MIME[path.extname(real).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
          return res.end(await fsp.readFile(real));
        } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('No such picture.'); }
      }
      // The project's own repository, for the branch button: this computer only, and only what the person pressed.
      if (p === '/__fs/git/picture.png') {
        const file = isLocalWorkspaceRequest(req, local) ? repo.picture(u.searchParams.get('sha')) : null;
        if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('No picture.'); }
        return sendFile(res, file);
      }
      // What differs between two versions (tokens, screens, components, flows): one JSON line for each, and the pictures. bin/versions.mjs.
      if (p === '/__fs/git/screens' || p === '/__fs/git/screen.png' || p === '/__fs/git/live') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Git works on this computer only.' });
        const q = (k) => u.searchParams.get(k) || undefined, theme = q('theme') === 'dark' ? 'dark' : 'light';
        try {
          if (p.endsWith('.png')) { const file = await repo.screen({ tree: q('tree'), screen: q('screen'), flow: q('flow'), n: Number(q('n')), theme }); return file ? sendFile(res, file) : json(404, { error: 'No picture.' }); }
          const over = new AbortController();
          res.on('close', () => over.abort());
          const tell = (x) => {
            if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
            res.write(JSON.stringify(x) + '\n');
          };
          // An older version's app runs until the page that plays it goes.
          if (p.endsWith('/live')) await repo.live({ from: q('from'), to: q('to'), signal: over.signal, tell });
          else await repo.compare({ from: q('from'), to: q('to'), theme, first: q('first'), only: q('only'), signal: over.signal, tell });
          return res.end();
        } catch (e) { return res.headersSent ? res.end() : json(e.status || 500, { error: e.message }); }
      }
      // Who is signed in to GitHub or GitLab, and with an account, its repositories. bin/accounts.mjs.
      if (p === '/__fs/git/account' && req.method === 'GET') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Git works on this computer only.' });
        const kind = u.searchParams.get('kind'), account = u.searchParams.get('account');
        try { return json(200, account ? await accounts.repos(kind, account) : await accounts.state(kind)); } catch (e) { return json(e.status || 500, { error: e.message }); }
      }
      if (p === '/__fs/git') {
        if (!isLocalWorkspaceRequest(req, local)) return json(403, { error: 'Git works on this computer only.' });
        try {
          if (req.method === 'GET') return json(200, u.searchParams.has('commit') ? await repo.version(u.searchParams.get('commit')) : await repo.state({ full: u.searchParams.has('full') }));
          if (req.method !== 'POST') return json(405, { error: 'Use GET or POST.' });
          const body = JSON.parse((await readBody(req, 1 << 20)) || '{}');
          if (body?.action === 'commit' || body?.action === 'review') {
            if (!Array.isArray(body.files) || body.files.some((f) => typeof f !== 'string') || String(body.message || '').length > 5000) return json(400, { error: 'Choose what to commit.' });
            if (body.action === 'review') return json(200, { ok: true, ...await repo.review({ files: body.files }) });
            const done = await repo.commit({ message: body.message, files: body.files, reviewed: body.reviewed ? String(body.reviewed) : null, branch: body.branch ? String(body.branch) : null, name: body.name, email: body.email });
            broadcast('git');
            // What it looked like, for the list of commits. It comes when it is ready; a commit never waits for it.
            const screen = (manifest.screens || []).find((s) => s.id === body.screen);
            if (shooter && screen) shooter.get(screen, body.theme === 'dark' ? 'dark' : 'light', tweakDefaults(manifest)).then((file) => repo.keepPicture(done.sha, file)).then(() => broadcast('git')).catch(() => {});
            return json(200, { ok: true, ...done });
          }
          const name = (x) => (typeof x === 'string' && x ? x : undefined);
          if (['signIn', 'stopSignIn'].includes(body?.action)) { await accounts[body.action](body.kind); return json(200, { ok: true }); }
          if (body?.action === 'connect' || body?.action === 'signInTo') {
            const { kind, account } = body, as = kind ? await accounts.helper(kind, String(account)) : null;
            const made = body.action === 'connect' && kind && body.create ? await accounts.create(kind, account, { owner: name(body.create.owner), name: name(body.create.name), open: body.create.open === true }) : null;
            const at = body.action === 'connect' ? made || (kind ? await accounts.find(kind, account, name(body.repo)) : { url: body.url }) : null;
            const done = at ? await repo.connect({ url: at.url, helper: as }) : await repo.signInTo({ remote: name(body.remote), helper: as });
            broadcast('git');
            return json(200, { ok: true, ...done, made: !!made });
          }
          if (['revert', 'restore'].includes(body?.action)) {
            const done = await repo[body.action]({ sha: body.sha, path: name(body.path) });
            broadcast('git');
            return json(200, { ok: true, ...done });
          }
          if (['undo', 'push', 'pull', 'merge', 'fetch', 'update', 'init', 'disconnect', 'solve', 'stopSolving', 'cancelMerge', 'finishMerge'].includes(body?.action)) {
            const done = await (body.action === 'undo' ? repo.undo(String(body.sha)) : repo[body.action]({ remote: name(body.remote), into: name(body.into), request: body.request === true, id: name(body.id), how: body.how && typeof body.how === 'object' ? body.how : {}, screen: name(body.screen), theme: body.theme === 'dark' ? 'dark' : 'light' }));
            if (body.action === 'init') watchRepo();
            broadcast('git');
            return json(200, { ok: true, ...done });
          }
          if (typeof body?.name !== 'string' || !['switch', 'create'].includes(body.action)) return json(400, { error: 'Choose a branch.' });
          await (body.action === 'switch' ? repo.switchTo(body.name, name(body.remote)) : repo.create(body.name));
          broadcast('git');
          return json(200, { ok: true });
        } catch (e) { return json(e.status || 500, { error: e.message, ...(e.signIn ? { signIn: e.signIn } : {}) }); }
      }
      // Branch-backed iterations (B5): status, create, diff, merge, drop. Nothing here pushes.
      if (req.method === 'GET' && p === '/__fs/branches') {
        const api = branchApi();
        const board = readBoard(dir, (manifest.screens || []).map((s) => s.id)).board;
        const slugs = [...new Set((board?.pages || []).map((pg) => pg.branch?.slug).filter(isSlug))];
        try {
          const list = await Promise.all(slugs.map(async (slug) => {
            const st = await api.status(slug);
            if (!st.missing && st.app.state === 'stopped' && local) await api.startApp(slug).catch(() => {});
            return [slug, { ...st, app: api.appState(slug) }];
          }));
          return json(200, { repo: true, branches: Object.fromEntries(list), orphans: local ? (await api.orphaned(board)).map((w) => w.path) : [] });
        } catch (e) { return json(200, { repo: false, branches: {}, orphans: [], error: e.message }); }
      }
      if (req.method === 'POST' && p === '/__fs/branch') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch {}
        const api = branchApi();
        const slug = body?.slug;
        try {
          if (body?.action === 'create') {
            if (typeof body.name !== 'string' || !body.name.trim()) return json(400, { error: 'Name the page first.' });
            const taken = Array.isArray(body.taken) ? body.taken.filter(isSlug) : [];
            return json(200, await api.create(body.name, taken));
          }
          if (!isSlug(slug)) return json(400, { error: 'Choose a branch.' });
          if (body.action === 'diff') return json(200, await api.diff(slug));
          if (body.action === 'merge') { const r = await api.merge(slug); broadcast('app'); return json(200, r); }
          if (body.action === 'drop') return json(200, await api.drop(slug, body.force === true));
          return json(400, { error: 'Unknown branch action.' });
        } catch (e) { return json(e.status || 500, { error: e.message, ...(e.extra || {}) }); }
      }
      if (req.method === 'GET' && p.startsWith('/__fs/branch/')) {
        const [slug, ...rest] = p.slice('/__fs/branch/'.length).split('/');
        const root = isSlug(slug) ? branchApi().staticRoot(slug) : null;
        if (!root) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('No running branch app here.'); }
        return serveDir(res, root, rest.join('/'), { inject: true });
      }
      if (req.method === 'POST' && p === '/__fs/variants') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch {}
        const comments = body?.action === 'cleanup' ? (await readComments(dir)).comments : [];
        const { status, ...result } = saveVariants(dir, MANIFEST, body, comments);
        return json(status, result);
      }
      if (req.method === 'POST' && p === '/__fs/variations') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch {}
        const run = commentsQueue.then(() => saveVariations(dir, MANIFEST, COMMENTS, body));
        commentsQueue = run.catch(() => {});
        const { status, ...result } = await run;
        if (status === 200) { commentsWrote = Date.now(); broadcast('comments'); }
        return json(status, result);
      }
      if (req.method === 'POST' && p === '/__fs/screen-notes') {
        // A screen's notes, edited under its card on the Canvas. Read and replace in one server turn, atomically.
        let body;
        try { body = JSON.parse(await readBody(req, 64 * 1024)); } catch {}
        res.setHeader('Content-Type', MIME['.json']);
        if (typeof body?.screen !== 'string' || typeof body?.notes !== 'string' || body.notes.length > 20000) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'Send { screen, notes } with notes under 20,000 characters.' }));
        }
        const file = path.join(dir, MANIFEST);
        const m = JSON.parse(fs.readFileSync(file, 'utf8'));
        const sc = (m.screens || []).find((s) => s?.id === body.screen);
        if (!sc) { res.statusCode = 404; return res.end(JSON.stringify({ error: `No screen "${body.screen}" in ${MANIFEST}.` })); }
        const notes = body.notes.replace(/\s+$/, '');
        if ((sc.notes || '') !== notes) {
          if (notes) sc.notes = notes; else delete sc.notes;
          const temp = path.join(dir, `.${MANIFEST}.${crypto.randomUUID()}.tmp`);
          try {
            fs.writeFileSync(temp, JSON.stringify(m, null, 2) + '\n', { flag: 'wx' });
            fs.renameSync(temp, file);
          } finally { fs.rmSync(temp, { force: true }); }
        }
        return res.end(JSON.stringify({ ok: true, notes }));
      }
      if (req.method === 'POST' && p === '/__fs/present-background') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch {}
        const background = parseBackground(body?.background);
        res.setHeader('Content-Type', MIME['.json']);
        if (!background) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: checkPresent({ background: body?.background ?? null })[0] }));
        }
        // Read and replace in one server turn, so two local requests use the latest manifest.
        const file = path.join(dir, MANIFEST);
        const m = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (m.present?.background !== background) {
          m.present = { ...m.present, background };
          const temp = path.join(dir, `.${MANIFEST}.${crypto.randomUUID()}.tmp`);
          try {
            fs.writeFileSync(temp, JSON.stringify(m, null, 2) + '\n', { flag: 'wx' });
            fs.renameSync(temp, file);
          } finally { fs.rmSync(temp, { force: true }); }
        }
        return res.end(JSON.stringify({ ok: true, background }));
      }
      if (req.method === 'POST' && (p === '/__fs/tweak-defaults' || p === '/__fs/flows' || p === '/__fs/grids')) {
        const body = JSON.parse(await new Promise((r) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => r(s || '{}')); }));
        const m = await readManifest(dir);
        let result = {};
        if (p === '/__fs/tweak-defaults') {
          for (const t of m.tweaks || []) if (t.key && body.values && t.key in body.values) t.default = body.values[t.key];
        } else if (p === '/__fs/grids') {
          // A state grid saved from the host: checked like flowstage check would, and not twice.
          const g = body.grid;
          const bad = checkGrids({ ...m, grids: [g] });
          if (!g || bad.length) { res.writeHead(400, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: bad[0] || 'grid missing' })); }
          m.grids = Array.isArray(m.grids) ? m.grids : [];
          if (!m.grids.some((x) => JSON.stringify(x) === JSON.stringify(g))) m.grids.push(g);
        } else {
          const flow = body.flow;
          if (!flow || !flow.steps) throw new Error('flow.steps missing');
          m.flows = m.flows || [];
          const ids = new Set(m.flows.map((f) => f.id));
          let id = flow.id || 'recorded', n = 2;
          while (ids.has(id) && !body.replace) id = `${flow.id || 'recorded'}-${n++}`;
          flow.id = id;
          const i = m.flows.findIndex((f) => f.id === id);
          if (i >= 0) m.flows[i] = flow; else m.flows.push(flow);
          result = { id };
        }
        await fsp.writeFile(path.join(dir, MANIFEST), JSON.stringify(m, null, 2) + '\n');
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        return res.end(JSON.stringify({ ok: true, ...result }));
      }
      if (p === '/__fs/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write('retry: 1000\n\n');
        res.write(`event: roster\ndata: ${JSON.stringify([...peers.values()])}\n\n`);
        res.ownComputer = isLocalWorkspaceRequest(req, local);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      // The project switcher (the name in the header): the other projects on this computer, and the projects home.
      // The first time Flowstage is opened on this computer: the host goes through the projects home once.
      if (p === '/__fs/welcome') {
        if (!local || process.env.FLOWSTAGE_NO_WELCOME === '1' || process.env.FLOWSTAGE_NO_REGISTRY === '1') return json(200, {});
        const list = await readList();
        const me = list.projects.find((x) => x.path === dir);
        if (list.welcomed || !me) return json(200, {});
        try { return json(200, { home: await startHome(), id: me.id }); } catch { return json(200, {}); }
      }
      if (p === '/__fs/projects' || p === '/__fs/home' || p.startsWith('/__fs/plogo/')) {
        if (!local) return json(403, { error: 'Only the owner can switch projects.' });
        if (p === '/__fs/projects') return json(200, await projectsApi(dir));
        if (p === '/__fs/home') {
          if (req.method !== 'POST') return json(405, { error: 'POST' });
          try { return json(200, { url: await startHome() }); } catch (e) { return json(500, { error: e.message }); }
        }
        // Another project's logo file (it's on this computer; only listed projects).
        const other = (await readList()).projects.find((x) => x.id === p.slice('/__fs/plogo/'.length));
        let file = null;
        try { const om = JSON.parse(fs.readFileSync(path.join(other.path, MANIFEST), 'utf8')); file = path.resolve(other.path, om.logo); if (!file.startsWith(other.path + path.sep)) file = null; } catch {}
        if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        return fs.createReadStream(file).pipe(res);
      }
      // Share panel › Publish: run flowstage publish (or the host's login) in the background; the panel follows the log.
      if (p === '/__fs/publish') {
        if (!local) return json(403, { ok: false, error: 'Only the owner can publish.' });
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)) || '{}');
          const to = String(body.to || '');
          if (!HOSTS.includes(to)) return json(400, { ok: false, error: 'Unknown host.' });
          if (body.action === 'cancel') {
            const j = jobs[to];
            if (j?.running) { j.cancelled = true; try { process.kill(-j.pid, 'SIGTERM'); } catch { try { process.kill(j.pid, 'SIGTERM'); } catch {} } }
            return json(200, { ok: true });
          }
          if (Object.values(jobs).some((j) => j.running)) return json(409, { ok: false, error: 'Something is publishing already.' });
          let cmd, argv;
          try {
            if (body.action === 'login') [cmd, argv] = loginCmd(to);
            else if (body.action === 'unpublish') {
              cmd = process.execPath;
              argv = [path.join(ROOT, 'bin', 'flowstage.mjs'), 'unpublish', dir, '--to', to, '--yes'];
            } else {
              cmd = process.execPath;
              argv = [path.join(ROOT, 'bin', 'flowstage.mjs'), 'publish', dir, '--to', to];
              if (body.open) argv.push('--open');
              if (typeof body.code === 'string' && body.code.trim()) argv.push('--code', body.code.trim());
              if (body.newCode) argv.push('--new-code');
              if (body.repo) argv.push('--repo', String(body.repo));
              if (body.app) argv.push('--app', path.resolve(dir, String(body.app)));
              if (body.pictures) argv.push('--pictures');
              if (body.handoff) {
                if (typeof body.handoff.hash !== 'string') throw Error('Missing Dev Mode link.');
                argv.push('--handoff=' + body.handoff.hash);
                if (body.handoff.version) argv.push('--handoff-version=' + String(body.handoff.version).slice(0, 64));
                if (body.comments === true) argv.push('--include-comments');
              }
            }
          } catch (e) { return json(400, { ok: false, error: e.message }); }
          const job = jobs[to] = { to, kind: body.action === 'login' ? 'login' : body.action === 'unpublish' ? 'unpublish' : 'publish', running: true, log: [], at: Date.now() };
          const child = spawn(cmd, argv, { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: job.kind === 'login' ? '' : process.env.CI || '' } });
          const take = (d) => {
            for (const line of String(d).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split(/\r?\n/)) {
              if (!line.trim()) continue;
              if (line.startsWith(LOGIN_MARK)) { job.needsLogin = true; continue; }
              if (/<claude-code-hint|^>\s*$/.test(line.trim())) continue; // CLI noise
              // A login that needs a code typed or approved on a page (device flow): the panel shows both.
              const u = line.match(/https:\/\/\S+/);
              if (u && job.kind === 'login' && !job.loginUrl) job.loginUrl = u[0].replace(/[).,]+$/, '');
              const code = line.match(/user_code=([A-Z0-9-]{4,})|\bcode[:\s]+([A-Z0-9]{4}-[A-Z0-9]{4})\b/i);
              if (code && job.kind === 'login') job.loginCode = code[1] || code[2];
              job.log.push(line.slice(0, 400));
            }
            if (job.log.length > 80) job.log.splice(0, job.log.length - 80);
          };
          child.stdout.on('data', take); child.stderr.on('data', take);
          child.on('error', (e) => { job.running = false; job.error = e.message; broadcast('publish'); });
          job.pid = child.pid;
          // A login nobody finishes stops after 10 minutes.
          const limit = job.kind === 'login' ? setTimeout(() => { if (job.running) { job.timedOut = true; try { process.kill(-child.pid, 'SIGTERM'); } catch {} } }, 600000) : null;
          child.on('close', (code) => {
            clearTimeout(limit);
            job.running = false; job.ok = code === 0 && !job.cancelled; job.done = Date.now();
            if (job.cancelled) job.error = 'Cancelled.';
            else if (job.timedOut) job.error = 'The login timed out. Try again.';
            else if (code !== 0) {
              // The CLI prints why it stopped as its last line ("the copy needs its static build…"): show that, not "exit 1".
              const last = [...job.log].reverse().find((l) => l.trim() && !/^\[?exited/i.test(l));
              job.error = job.kind === 'login' ? ([...job.log].reverse().find((l) => /error|failed|log in/i.test(l)) || `exit ${code}`) : last || `exit ${code}`;
            }
            broadcast('publish');
          });
          broadcast('publish');
          return json(200, { ok: true });
        }
        const rec = await readPublished(dir);
        let origin = null;
        try { origin = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
        return json(200, {
          jobs, handoffSupported: true,
          sites: Object.fromEntries(Object.entries(rec.sites || {}).map(([to, x]) => [to, { url: x.url || null, handoff: x.handoff || null, code: x.code || null, live: !!x.live, locked: !!x.locked, comments: x.comments ?? null, answering: x.answering ?? null, at: x.at, repo: x.repo || null }])),
          githubRepo: rec.sites?.github?.repo || (origin && !/gitlab/i.test(origin) ? origin : null),
          gitlabRepo: rec.sites?.gitlab?.repo || (origin && /gitlab/i.test(origin) ? origin : null),
        });
      }
      // Share button: export from the host, download the zip, preview the copy.
      if (p === '/__fs/export') {
        if (req.method === 'POST') {
          if (exporting) return json(409, { ok: false, error: 'An export is already running.' });
          const body = JSON.parse((await readBody(req)) || '{}');
          exporting = exportProject(dir, { handoff: body.handoff, app: body.app || null, pictures: body.pictures === undefined ? undefined : !!body.pictures, comments: body.comments !== false, zip: true });
          try { lastExport = await exporting; return json(200, { ok: true, ...exportInfo(lastExport) }); }
          catch (e) { return json(400, { ok: false, error: e.message, code: e.code || null }); }
          finally { exporting = null; }
        }
        const m = await readManifest(dir);
        const a = m.app || {};
        const store = await readComments(dir).catch(() => emptyStore());
        return json(200, {
          needsBuild: !a.serve && !a.build && !a.watch,
          pictures: m.canvas?.render === 'image', chrome: !!findChrome(),
          comments: store.comments.length, running: !!exporting,
          last: lastExport ? exportInfo(lastExport) : null,
          // Links made with flowstage publish (this machine only: they carry the access code).
          published: local ? Object.entries((await readPublished(dir)).sites || {}).filter(([, x]) => x.url).map(([to, x]) => ({ to, url: x.url, code: x.code || null, live: !!x.live, locked: !!x.locked, at: x.at })) : [],
        });
      }
      if (p === '/__fs/export/download') {
        if (!lastExport?.zip || !fs.existsSync(lastExport.zip)) { res.writeHead(404); return res.end('Export first.'); }
        const name = `${copyTitle(lastExport.name)}.zip`;   // unzips to a folder of the same name
        const ascii = name.replace(/[^\x20-\x7e]/g, '_');
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store' });
        return fs.createReadStream(lastExport.zip).pipe(res);
      }
      if (p === '/__fs/export/site' || p.startsWith('/__fs/export/site/')) {
        if (!lastExport) { res.writeHead(404); return res.end('Export first.'); }
        if (p === '/__fs/export/site') { res.writeHead(302, { Location: '/__fs/export/site/' }); return res.end(); }
        const rel = p.slice('/__fs/export/site/'.length) || 'index.html';
        if (rel.startsWith(BOARD_ASSETS + '/')) return await serveBoardAsset(res, lastExport.out, rel);
        return serveDir(res, lastExport.out, rel);
      }
      if (p.startsWith('/__fs/logo/')) {
        const rel = decodeURIComponent(p.slice('/__fs/logo/'.length));
        const logo = rel === manifest.logo && safeProjectFile(await fsp.realpath(dir), rel);
        if (logo) return sendFile(res, logo.file);
        res.writeHead(404);
        return res.end('Logo not found.');
      }
      if (p.startsWith('/__fs/assets/')) return serveDir(res, assetsDir, p.slice('/__fs/assets/'.length));
      if (p === '/__fs/baselines') {
        if (!isLocalWorkspaceRequest(req,local)) return json(403,{error:'Host only.'});
        const key=crypto.createHash('sha256').update(JSON.stringify(['screen','theme','tweaks'].map(k=>u.searchParams.get(k)))).digest('hex');
        const folder=path.join(homeDir(),'baselines',idFor(dir),key);
        const version=u.searchParams.get('version');
        if (req.method==='POST') {
          const chunks=[];
          let size=0;
          for await (const chunk of req) {
            size+=chunk.length;
            if (size>8_000_000) return json(413,{error:'Image too large.'});
            chunks.push(chunk);
          }
          const png=Buffer.concat(chunks);
          if (png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') return json(400,{error:'Expected a PNG.'});
          await fsp.mkdir(folder,{recursive:true,mode:0o700});
          await fsp.writeFile(path.join(folder,Date.now()+'.png'),png,{flag:'wx'});
          return json(200,{ok:true});
        }
        if (version && /^\d{13}$/.test(version)) return sendFile(res,path.join(folder,version+'.png'));
        return json(200,(await fsp.readdir(folder).catch(()=>[])).filter(f=>/^\d{13}\.png$/.test(f)).map(f=>f.slice(0,-4)).sort().reverse());
      }
      // A task's (or chat answer's) screen before and after: waits while the picture is taken.
      if (p === '/__fs/task-picture.png') {
        const file = await pictures.file(u.searchParams.get('id') || '', u.searchParams.get('side'));
        if (!file) { res.writeHead(404); return res.end('no picture'); }
        return sendFile(res, file);
      }
      // Canvas pictures: /__fs/shot.png|.json?screen=id&theme=light&tweaks={…} (waits while the picture is taken).
      if (p === '/__fs/shot.png' || p === '/__fs/shot.json') {
        if (!shooter) { res.writeHead(503); return res.end(`No ${BROWSER_NAMES} found for canvas pictures. Run flowstage setup-browser or set CHROME_PATH.`); }
        const m = await readManifest(dir);
        const id = u.searchParams.get('screen');
        const screen = (m.screens || []).find((x) => x.id === id) ||
          (isComponentId(id) ? (await components.catalog({ includeExternal: local })).stories?.find((x) => x.id === id) : null);
        if (!screen) { res.writeHead(404); return res.end('no such screen'); }
        let tw = {}, over = null;
        try { tw = JSON.parse(u.searchParams.get('tweaks') || '{}'); } catch {}
        // over: values that win over the screen's own tweaks (a state grid's cell).
        try { over = JSON.parse(u.searchParams.get('over') || 'null'); } catch {}
        const captureScreen = screen.controls ? { ...screen, source: screen.builtHash ? undefined : m.components, base: screen.base || (await components.catalog({ includeExternal: local })).base, bare: true } : screen;
        if (u.searchParams.has('fresh') && isLocalWorkspaceRequest(req,local) && screen.controls) captureScreen.revision=crypto.randomUUID();
        const file = await shooter.get(captureScreen, u.searchParams.get('theme') || 'light', tw, over && Object.keys(over).length ? over : undefined, u.searchParams.get('device') || undefined, !!screen.controls && u.searchParams.get('fit')==='1');
        return sendFile(res, p.endsWith('.json') ? file.replace(/\.png$/, '.json') : file);
      }
      // Canvas thumbnails, one JSON line per screen as each is ready: { id, webp (base64), info, stale? } or { id, error }.
      // One response for a whole page of screens, so thousands of them never queue for the browser's few connections.
      if (req.method === 'POST' && p === '/__fs/thumbs') {
        if (!shooter) return json(503, { error: `No ${BROWSER_NAMES} found for canvas pictures. Run flowstage setup-browser or set CHROME_PATH.` });
        let body;
        try { body = JSON.parse(await readBody(req, 1024 * 1024)); } catch { return json(400, { error: 'Expected JSON.' }); }
        const m = await readManifest(dir), config = m.components;
        const byId = new Map((m.screens || []).map((screen) => [screen.id, screen]));
        // Gallery components of a known size share the sheets.
        if (config?.gallery) for (const name of new Set(config.names || [])) {
          const id = 'gallery:' + name, size = config.catalog?.[id]?.size;
          if (size) byId.set(id, { id, size, gallery: config.gallery, props: config.props?.[name], generated: config.generated?.includes(name) });
        }
        const wanted = [...new Set(Array.isArray(body?.screens) ? body.screens : [])].map((id) => byId.get(id)).filter(Boolean);
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        const tweaks = body.tweaks && typeof body.tweaks === 'object' ? body.tweaks : {};
        await shooter.thumbs(wanted, typeof body.theme === 'string' ? body.theme : 'light', tweaks,
          (id, thumb) => { if (!gone.signal.aborted) res.write(JSON.stringify({ id, ...thumb }) + '\n'); }, gone.signal);
        return res.end();
      }
      // Pictures of user flows, one JSON line per step as each is ready: { flow, n, spot } | { flow, error } | { flow, done }.
      if (req.method === 'POST' && p === '/__fs/flow-shots') {
        if (!shooter) return json(503, { error: `No ${BROWSER_NAMES} found for canvas pictures. Run flowstage setup-browser or set CHROME_PATH.` });
        let body;
        try { body = JSON.parse(await readBody(req, 1024 * 1024)); } catch { return json(400, { error: 'Expected JSON.' }); }
        const m = await readManifest(dir);
        const wanted = new Set(Array.isArray(body?.flows) ? body.flows : []);
        const theme = typeof body?.theme === 'string' ? body.theme : 'light', tweaks = body?.tweaks && typeof body.tweaks === 'object' ? body.tweaks : {};
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        const line = (value) => { if (!gone.signal.aborted) res.write(JSON.stringify(value) + '\n'); };
        await Promise.all((m.flows || []).filter((flow) => wanted.has(flow.id)).map((flow) =>
          shooter.flows.flow(flow, m, theme, tweaks, (n, { spot, look }) => line({ flow: flow.id, n, spot, look }), gone.signal)
            .then(() => line({ flow: flow.id, done: true }), (error) => line({ flow: flow.id, error: error.message }))));
        return res.end();
      }
      if (p === '/__fs/flow-shot.png') {
        const m = await readManifest(dir);
        const flow = (m.flows || []).find((f) => f.id === u.searchParams.get('flow'));
        let tw = {};
        try { tw = JSON.parse(u.searchParams.get('tweaks') || '{}'); } catch {}
        const file = shooter && flow && shooter.flows.file(flow, m, u.searchParams.get('theme') || 'light', tw, Number(u.searchParams.get('n')), u.searchParams.has('small'));
        if (!file) { res.writeHead(404); return res.end('no such picture'); }
        return sendFile(res, file);
      }
      if (req.method === 'POST' && p === '/__fs/shots/clear') {
        if (shooter) await shooter.clear();
        broadcast('shots');
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        return res.end('{"ok":true}');
      }
      if (staticDir && (p === '/app' || p.startsWith('/app/'))) {
        if (p === '/app') { res.writeHead(302, { Location: '/app/' + u.search }); return res.end(); }
        const rel = decodeURIComponent(p.slice('/app/'.length)).replace(/\/$/, '') || 'index.html';
        const root = await fsp.realpath(staticDir);
        if (!relativeSourcePath(rel)) { res.writeHead(404); return res.end('File not found.'); }
        const file = safeProjectFile(root, rel) || safeProjectFile(root, rel + '/index.html') ||
          (!path.extname(rel) && safeProjectFile(root, 'index.html'));
        if (file) return sendFile(res, file.file, { inject: true });
        res.writeHead(404);
        return res.end('File not found.');
      }
      return serveDir(res, HOST_DIR, p === '/' ? 'index.html' : p.slice(1), { hostAsset: true });
    } catch (e) {
      res.writeHead(500); res.end(String(e && e.stack || e));
    }
  };
  const server = http.createServer(handle);
  let homePair=process.env.FLOWSTAGE_FIGMA_PAIR;
  delete process.env.FLOWSTAGE_FIGMA_PAIR;
  if (homePair) setTimeout(()=>{homePair=null;},90000).unref();
  const linkId=crypto.createHash('sha256').update(dir).digest('hex').slice(0,20);
  const issueLink = attachFigmaLink(server, {
    id: linkId,
    name: manifest.name || path.basename(dir),
  });
  setInterval(() => broadcast('ping'), 25000).unref();
  // Tabs that stopped answering (closed, asleep) leave after 15 s.
  setInterval(() => { for (const [id, x] of peers) if (Date.now() - x.seen > (x.kind === 'agent' ? 600000 : 15000)) { peers.delete(id); broadcast('leave', { id }); phonesLeft(); } }, 5000).unref();

  // Every project is on the list in ~/.flowstage, with a port of its own that it keeps (so bookmarks, layouts and shared links survive).
  const saved = process.env.FLOWSTAGE_NO_REGISTRY === '1' ? null : await addProject(dir, { touch: true }).catch(() => null);
  branchesApi = createBranches({ dir, getManifest: () => manifest, projectId: saved?.id, freePort, waitForUrl, imported: !!project?.remote, allowRun: project?.trusted !== false && !args['no-app'],
    log: (s) => console.log(c.dim('  ' + s)), onChange: () => broadcast('branches') });
  process.on('exit', () => branchesApi.close());
  if (saved) await ensureLocationFor(dir).catch(() => {}); // so it shows under its folder in the projects home
  const want = Number(args.port || process.env.FLOWSTAGE_PORT || saved?.port || 4400);
  const port = await listen(server, want, hosting ? '0.0.0.0' : '127.0.0.1');
  if (saved && !args.port && port !== saved.port) console.log(c.yellow(`  ${manifest.name || path.basename(dir)}'s port :${saved.port} is taken; using :${port} this time (its saved port stays :${saved.port}).`));
  const hostUrl = `http://localhost:${port}`;
  // Agents' commands (flowstage who/go/point/comment/watch) find this server here.
  const serverFile = path.join(assetsDir, 'server.json');
  // FLOWSTAGE_ISOLATED=1 (flowstage video's own server): no server.json, so agents keep finding the real dev server.
  const writeServerFile = () => { if (isolated) return; try { fs.mkdirSync(assetsDir, { recursive: true }); fs.writeFileSync(serverFile, JSON.stringify({ url: hostUrl, port, pid: process.pid, hosting, id: saved?.id || null }) + '\n'); } catch {} };
  writeServerFile();

  /** The app's dev server for guests, on a port of its own (only for an app.url on this machine's localhost). */
  async function startAppProxy() {
    if (appProxy || !hosting || staticDir || !appUrl || !isLoopbackUrl(appUrl)) return;
    appProxy = createAppProxy({ target: new URL(appUrl).origin, gate: (req, res) => gate(req, res, undefined, false), allowUpgrade: gateUpgrade });
    const want = Number(args['proxy-port'] || port + 1000);
    try { proxyPort = await listen(appProxy, want, '0.0.0.0'); }
    catch (e) { appProxy = null; console.log(c.yellow(`  The app proxy could not listen (${e.code || e.message}); guests reach the app only if its dev server is on the network.`)); }
  }
  /** Switch the network on after start ("Open on device"): a listener on every address, an access code, the app proxy. */
  async function startNetwork() {
    if (!hosting) {
      key = key || newKey();
      // The server already listens on 127.0.0.1:port; add the network on the same port. Systems that refuse
      // 0.0.0.0 next to it (Linux) get one listener per LAN address.
      const add = (addr) => new Promise((resolve, reject) => { const s2 = http.createServer(handle); s2.once('error', reject); s2.listen(port, addr, () => { netServers.push(s2); resolve(); }); });
      try { await add('0.0.0.0'); }
      catch { for (const ip of lanAddresses()) await add(ip).catch(() => {}); }
      if (!netServers.length) throw new Error(`Could not listen on the network on port ${port}.`);
      hosting = true;
      writeServerFile();
      console.log(`\n  ${c.bold('On the network')} (Open on device)  ${lanAddresses().map((ip) => c.cyan(`http://${ip}:${port}/?key=${key}`)).join('  ')}`);
      console.log(c.dim('  Anyone on this Wi-Fi with the code can open it. Stop the server to switch it off.'));
    }
    await startAppProxy();
    if (proxyPort) console.log(c.dim(`  The app reaches guests through Flowstage at :${proxyPort} (same access code).`));
  }
  function networkInfo() {
    return { hosting, key: hosting ? key : null, editCode: hosting ? editAccess.code() : null, port, lan: lanAddresses(), proxyPort, appProxy: !!proxyPort, appTunnel,
      needsProxy: !!(appUrl && !staticDir && isLoopbackUrl(appUrl)), mirror };
  }
  process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(serverFile, 'utf8')).pid === process.pid) fs.unlinkSync(serverFile); } catch {} });
  // Published links with comments saved on the host: bring new ones in every 2 minutes (hosts' free tiers count reads).
  // (published.json is read each time, so a link published while this runs is picked up too.)
  let syncing = false;
  const syncNow = async () => {
    if (syncing) return;
    syncing = true;
    try {
      const rec = await readPublished(dir).catch(() => ({ sites: {} }));
      if (!Object.values(rec.sites || {}).some((x) => x.live && x.url)) return;
      const run = commentsQueue.then(() => syncComments(dir, { readComments, writeComments, quiet: true }));
      commentsQueue = run.catch(() => {});
      if (await run.catch(() => 0)) broadcast('comments');
    } finally { syncing = false; }
  };
  readPublished(dir).then((rec) => {
    const live = Object.entries(rec.sites || {}).filter(([, x]) => x.live && x.url).map(([k]) => k);
    if (live.length) console.log(c.dim(`  comments from your published links come in every 2 min (${live.join(', ')})`));
  }).catch(() => {});
  if (!isolated) { syncNow(); setInterval(syncNow, 120000).unref(); }
  const chromePath = findChrome();
  if (chromePath) {
    shooter = createShooter({ chrome: chromePath, hostUrl: () => hostUrl, cacheDir: captureCache || path.join(assetsDir, 'shots'), concurrency: manifest.canvas?.concurrency || 3,
      heavy: () => !!manifest.app?.waitForPaint,
      manifestStamp: () => { try { return fs.statSync(path.join(dir, MANIFEST)).mtimeMs; } catch { return 0; } } });
    process.on('exit', () => shooter.stop()); // stop() below exits after killing the app
  }
  // The card picture on the projects home: one screen in its device (flowstage.json "cover", else the canvas's first),
  // taken in the background after start and after changes, into .flowstage/cover.png.
  takeCover = async () => {
    if (!shooter) return false;
    const id = manifest.cover || manifest.canvas?.sections?.[0]?.screens?.[0] || manifest.screens?.[0]?.id;
    const sc = (manifest.screens || []).find((s) => s.id === id);
    if (!sc) return false;
    try {
      const f = await shooter.get(sc, 'light', sc.tweaks || {});
      await fsp.copyFile(f, path.join(assetsDir, 'cover.png'));
      await fsp.writeFile(path.join(assetsDir, 'cover.json'), JSON.stringify({ screen: sc.id, at: new Date().toISOString() }) + '\n');
      return true;
    } catch { return false; }

  };

  // The app's own dev server, if the manifest says how to start it.
  // "{port}" in app.url / app.command = a free port Flowstage picks (from app.port, default 5180).
  let child = null;
  const a = { ...(manifest.app || {}) };
  let appPort = a.port;
  if (/\{port\}/.test((a.url || '') + (a.command || '') + (a.argv || []).join(' '))) {
    // Servers for pictures start several at once, each with its own copy of the app.
    const p = args['app-port'] ? Number(args['app-port']) : await (process.env.FLOWSTAGE_ISOLATED === '1' ? ownPort() : freePort(Number(a.port || 5180)));
    appPort = p;
    if (Array.isArray(a.argv)) a.argv = a.argv.map((arg) => arg.replaceAll('{port}', p));
    a.url = (a.url || 'http://localhost:{port}').replaceAll('{port}', p);
    if (a.command) a.command = a.command.replaceAll('{port}', p);
  }
  appUrl = a.url || null;
  components.update();
  await startAppProxy();
  if ((a.command || a.argv?.length) && !args['no-app']) {
    const already = a.url ? await waitForUrl(a.url, 600) : false;
    if (already) console.log(c.yellow(`something already answers at ${a.url}; using it. If that is not this app, use "{port}" in app.url and app.command.`));
    else {
      console.log(c.dim(`starting app: ${a.command || a.argv.join(' ')}`));
      const options = { cwd: path.resolve(dir, a.cwd || '.'), env: { ...process.env, FLOWSTAGE: '1', FORCE_COLOR: '1' } };
      if (a.argv) {
        if (appPort) options.env.PORT = String(appPort);
        child = spawn(a.argv[0], a.argv.slice(1), options);
      } else if (project?.remote) {
        const [executable, ...argv] = splitCommand(a.command);
        child = spawn(executable, argv, options);
      } else child = spawn(a.command, { ...options, shell: true });
      child.on('error', (error) => console.error(c.red(error.message)));
      const pipe = (s) => s.on('data', (d) => String(d).split('\n').filter(Boolean).forEach((l) => console.log(c.dim('  app │ ') + l)));
      pipe(child.stdout); pipe(child.stderr);
      child.on('exit', (code) => console.log(c.yellow(`app exited (${code})`)));
      if (a.url) {
        const ok = await waitForUrl(a.url);
        console.log(ok ? c.green(`app ready at ${a.url}`) : c.yellow(`app not answering at ${a.url} yet`));
      }
    }
  }

  console.log(`\n  ${c.bold('Flowstage')}  ${c.cyan(hostUrl)}   ${c.dim(manifest.name || path.basename(dir))}`);
  console.log(c.dim(`  Prototype ${hostUrl}/#/prototype · Canvas ${hostUrl}/#/canvas · Flow ${hostUrl}/#/flow`));
  if (staticDir) console.log(c.dim(`  serving ${path.relative(process.cwd(), staticDir) || '.'} at ${hostUrl}/app/ (bridge injected)`));
  console.log('');
  if (hosting) {
    const q = key ? `/?key=${key}` : '/';
    const lan = lanAddresses();
    console.log(`  ${c.bold('Hosting')}  people on your network open:`);
    for (const ip of lan.length ? lan : ['<this machine>']) console.log(`    ${c.cyan(`http://${ip}:${port}${q}`)}`);
    console.log(c.dim(`  Anywhere else: a tunnel to http://localhost:${port} (cloudflared tunnel --url http://localhost:${port}), then add ${q} to its link.`));
    if (!key) console.log(c.yellow('  No access code (--no-key): anyone who can reach this machine can open it.'));
    else console.log(c.dim(`  View code ${key} (use --key <code> to keep one).`));
    console.log(c.dim(`  Board edit code ${editAccess.code()} (add ?edit=${editAccess.code()}#/canvas to the host address).`));
    if (proxyPort) {
      console.log(c.dim(`  The app (${appUrl}) reaches guests through Flowstage at :${proxyPort}, behind the same code; its dev server can stay on localhost.`));
      console.log(c.dim(`  Through a tunnel, tunnel both ports (one tunnel reaches one port) and pass --app-tunnel <the app tunnel's URL>.`));
    } else if (appUrl && !staticDir && isLoopbackUrl(appUrl)) console.log(c.yellow(`  The app runs at ${appUrl}: guests load it from this machine's address, so start its dev server on the network too (e.g. vite --host).`));
    console.log('');
  }
  if (args.open) { try { execFileSync('open', [hostUrl]); } catch {} }

  coverSoon(2500);
  const stop = async () => {
    if (child) child.kill('SIGTERM');
    if (captureCache) await shooter?.stop();
    process.exit(0);
  };
  if (!hosting) console.log(c.dim('  Open on device (top right) puts this on your Wi-Fi with an access code, for a phone or tablet.\n'));
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

// ---------- init ----------
async function copyDir(from, to, vars) {
  await fsp.mkdir(to, { recursive: true });
  for (const e of await fsp.readdir(from, { withFileTypes: true })) {
    if (e.name === 'template.json' || e.name === 'node_modules') continue;
    const s = path.join(from, e.name), d = path.join(to, e.name.replace(/^_/, '.'));
    if (e.isDirectory()) await copyDir(s, d, vars);
    else if (fs.existsSync(d)) console.log(c.yellow('  skip ') + path.relative(process.cwd(), d) + c.dim(' (exists)'));
    else {
      let t = await fsp.readFile(s);
      if (/\.(json|html|js|jsx|ts|tsx|md|css)$/.test(e.name)) t = Buffer.from(t.toString('utf8').replaceAll('__NAME__', vars.name));
      await fsp.writeFile(d, t);
      console.log(c.green('  add ') + path.relative(process.cwd(), d));
    }
  }
}

/**
 * `flowstage init --design-system`: a repo that is a design system, not an app. It gets a Tokens, a Components and a
 * Docs page; no screens, flows or app. Existing files are left alone, and a Storybook static build, token files and
 * docs/ that are already there are picked up.
 */
async function initDesignSystem(dir, args) {
  await fsp.mkdir(dir, { recursive: true });
  const name = args.name || path.basename(dir);
  const manifestFile = path.join(dir, MANIFEST);
  if (fs.existsSync(manifestFile)) {
    console.log(c.yellow('  skip ') + MANIFEST + c.dim(' (exists; set "type": "design-system" in it by hand)'));
  } else {
    const storybook = staticStorybook(dir);
    await fsp.writeFile(manifestFile, JSON.stringify(starterManifest(name, { storybook }), null, 2) + '\n');
    console.log(c.green('  add ') + MANIFEST + c.dim(storybook ? ' (Storybook: storybook-static/)' : ''));
  }
  const boardFile = path.join(dir, BOARD_FILE);
  if (!fs.existsSync(boardFile)) {
    await fsp.writeFile(boardFile, serializeBoard(starterBoard()));
    console.log(c.green('  add ') + BOARD_FILE + c.dim(' (Tokens, Components and Docs pages)'));
  }
  if (!loadTokenFiles(dir, {}).files.length) {
    for (const [file, json] of Object.entries(starterTokens())) {
      const dest = path.join(dir, file);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, JSON.stringify(json, null, 2) + '\n');
      console.log(c.green('  add ') + file);
    }
  }
  const { docs } = await docsPayload(dir);
  if (!docs.length) {
    const dest = path.join(dir, 'docs', 'index.md');
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, starterDoc(name));
    console.log(c.green('  add ') + 'docs/index.md');
  }
  console.log(`\nNext: ${c.bold(`flowstage dev ${path.relative(process.cwd(), dir) || '.'}`)}`);
}

async function init(args) {
  const dir = path.resolve(args._[1] || '.');
  const items = args.kit ? await loadStarterKit(args.kit) : null;
  if (items && args['design-system']) throw new Error('Starter kits are for board pages. Choose a project stack.');
  if (!items || !fs.existsSync(path.join(dir, MANIFEST))) await scaffold(args, dir);
  if (items) {
    await installStarterKit(dir, await readManifest(dir), items);
    console.log(c.green('✓') + ' Added starter kit to the board.');
  }
}

async function scaffold(args, dir) {
  if (args['design-system']) return initDesignSystem(dir, args);
  const stack = args.stack || 'html';
  const tpl = path.join(ROOT, 'templates', stack);
  if (!fs.existsSync(tpl)) {
    // Any other stack: only the manifest. The agent wires the app (see the skill's stack recipes).
    await fsp.mkdir(dir, { recursive: true });
    const f = path.join(dir, MANIFEST);
    if (fs.existsSync(f)) { console.log(c.yellow(`${MANIFEST} exists; left alone.`)); return; }
    await fsp.writeFile(f, JSON.stringify({
      name: args.name || path.basename(dir),
      app: { url: args.url || 'http://localhost:5173', command: args.command || undefined, start: '/' },
      defaults: { device: 'iphone-16', theme: 'light' },
      themes: ['light', 'dark'],
      tweaks: [], screens: [], canvas: { sections: [] }, flows: [],
    }, null, 2) + '\n');
    console.log(c.green('  add ') + path.relative(process.cwd(), f) + c.dim(` (stack "${stack}": no template; wire the app by hand)`));
    return;
  }
  await copyDir(tpl, dir, { name: args.name || path.basename(dir) });
  // Templates that load the bridge from their own files get a copy of it.
  const meta = fs.existsSync(path.join(tpl, 'template.json')) ? JSON.parse(await fsp.readFile(path.join(tpl, 'template.json'), 'utf8')) : {};
  if (meta.bridge) {
    const dest = path.join(dir, meta.bridge);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(BRIDGE, dest);
    console.log(c.green('  add ') + path.relative(process.cwd(), dest) + c.dim(' (bridge)'));
  }
  if (meta.note) console.log(c.dim('\n' + meta.note));
  console.log(`\nNext: ${c.bold(`flowstage dev ${path.relative(process.cwd(), dir) || '.'}`)}`);
}

// ---------- install-skill ----------
const SKILL_SRC = path.join(ROOT, 'skills', 'flowstage');
/** Where each agent harness reads user-level skills (all use the same SKILL.md format), and how to tell it is installed. */
const HARNESSES = {
  claude: { name: 'Claude Code', dir: '.claude/skills', has: '.claude' },
  codex: { name: 'Codex (and other agents that read ~/.agents/skills)', dir: '.agents/skills', has: '.codex' },
  opencode: { name: 'OpenCode', dir: '.config/opencode/skills', has: '.config/opencode' },
  cursor: { name: 'Cursor', dir: '.cursor/skills', has: '.cursor' },
  gemini: { name: 'Gemini CLI', dir: '.gemini/skills', has: '.gemini' },
  copilot: { name: 'GitHub Copilot', dir: '.copilot/skills', has: '.copilot' },
  windsurf: { name: 'Windsurf', dir: '.codeium/windsurf/skills', has: '.codeium/windsurf' },
};
/**
 * Put the skill where agents find it: a link to this checkout (so it updates with it), or a copy when this
 * copy of Flowstage is temporary (npx). A copied skill finds the CLI on the PATH or through npx.
 */
async function installSkill(args) {
  const home = process.env.HOME || process.env.USERPROFILE;
  const temporary = /[\\/]_npx[\\/]/.test(ROOT);
  const copy = !!args.copy || temporary;
  let targets;
  if (args.dir) targets = [{ name: String(args.dir), dir: path.resolve(String(args.dir)) }];
  else {
    const want = typeof args.agent === 'string' ? args.agent.split(',').map((x) => x.trim().toLowerCase()) : null;
    const bad = (want || []).filter((x) => x !== 'all' && !HARNESSES[x]);
    if (bad.length) throw new Error(`Unknown agent ${bad.join(', ')}. Choose from: ${Object.keys(HARNESSES).join(', ')}, all`);
    const keys = want ? (want.includes('all') ? Object.keys(HARNESSES) : want)
      : Object.keys(HARNESSES).filter((k) => fs.existsSync(path.join(home, HARNESSES[k].has)));
    targets = (keys.length ? keys : ['claude', 'codex']).map((k) => ({ name: HARNESSES[k].name, dir: path.join(home, HARNESSES[k].dir) }));
  }
  let failed = 0;
  for (const t of targets) {
    const dest = path.join(t.dir, 'flowstage');
    try {
      let cur = null;
      try { cur = await fsp.lstat(dest); } catch {}
      const linkTo = cur?.isSymbolicLink() ? path.resolve(t.dir, await fsp.readlink(dest)) : null;
      const linkedHere = linkTo === SKILL_SRC;
      // Ours too: a copy of this skill, or a link into this checkout (an older layout).
      const ours = cur && (linkTo ? !path.relative(ROOT, linkTo).startsWith('..') : /^name:\s*flowstage\s*$/m.test(await fsp.readFile(path.join(dest, 'SKILL.md'), 'utf8').catch(() => '')));
      if (args.remove) {
        if (linkedHere || ours) { await fsp.rm(dest, { recursive: true, force: true }); console.log(c.green('  removed ') + dest); }
        else console.log(c.dim(`  skip    ${dest} (not installed from here)`));
        continue;
      }
      if (linkedHere && !copy) { console.log(c.green('  ok      ') + `${t.name}: ${dest} already points here`); continue; }
      if (cur && !linkedHere && !ours && !args.force) { console.log(c.yellow('  skip    ') + `${t.name}: ${dest} exists and is not Flowstage's (--force replaces it)`); failed++; continue; }
      if (cur) await fsp.rm(dest, { recursive: true, force: true });
      await fsp.mkdir(t.dir, { recursive: true });
      if (copy) { await fsp.cp(SKILL_SRC, dest, { recursive: true }); console.log(c.green('  copy    ') + `${t.name}: ${dest}`); }
      else { await fsp.symlink(SKILL_SRC, dest, 'dir'); console.log(c.green('  link    ') + `${t.name}: ${dest} -> ${SKILL_SRC}`); }
    } catch (e) { console.log(c.red('  failed  ') + `${t.name}: ${e.message}`); failed++; }
  }
  if (args.remove) return;
  if (temporary) console.log(c.dim('\nThis Flowstage came from npx, so the skill was copied; it runs Flowstage through npx (or a `flowstage` on your PATH).'));
  console.log(c.dim('Start a new agent session to load the skill.' + (args.agent || args.dir ? '' : ' Other agents: --agent ' + Object.keys(HARNESSES).join('|') + '|all')));
  if (failed) process.exitCode = 1;
  if (failed < targets.length) await offerDock(args);
}

async function consent(command, args, project) {
  if (args.yes || project.trusted !== false) return;
  const message = `Imported project "${project.name || project.path}" is untrusted.\n${command}`;
  if (process.stdin.isTTY) {
    const input = createInterface({ input: process.stdin, output: process.stderr });
    try {
      if (/^y(?:es)?$/i.test((await input.question(message + '\nRun this now? [y/N] ')).trim())) return;
    } finally { input.close(); }
  }
  throw new Error(message + '\nUse --yes for this run or flowstage trust to allow future runs.');
}

async function trustCmd(args) {
  const project = findProject(await readList(), args._[1] || process.cwd());
  if (!project) throw new Error('Project is not registered.');
  await setProject(project.id, { trusted: true });
  console.log(`Trusted ${project.name || project.path}`);
}

async function installCmd(args) {
  const project = findProject(await readList(), args._[1] || process.cwd());
  if (!project) throw new Error('Project is not registered.');
  const ignoreScripts = !!args['ignore-scripts'];
  const [command, ...argv] = installArgs(project.packageManager, ignoreScripts);
  await consent([command, ...argv].join(' ') + (ignoreScripts && command === 'yarn' ? ' (scripts disabled)' : ''), args, project);
  await runCommand(command, argv, { cwd: project.path, progress: (line) => process.stderr.write(line),
    env: { ...process.env, ...(ignoreScripts && command === 'yarn' ? { YARN_ENABLE_SCRIPTS: 'false', YARN_IGNORE_SCRIPTS: 'true' } : {}) } });
  await setProject(project.id, { ignoreScripts });
}

async function importCmd(args) {
  const target = args._[1];
  if (!target) throw new Error('Use flowstage import <folder|git-url>.');
  const local = !args.into && !args.branch && fs.existsSync(path.resolve(target.replace(/^~\//, os.homedir() + '/')));
  const remote = !local && gitRemote(target);
  const options = { app: args.app, port: args.port, dryRun: args['dry-run'], validate: checkManifest };
  if (remote && options.dryRun) throw new Error('Use --dry-run on a local folder.');
  if (!remote && (args.into || args.branch || /^(?:\w+:|[-])/.test(target))) throw new Error('Enter an HTTPS or SSH Git URL.');
  const result = remote ? await importGit(remote.url, { ...options, into: args.into, branch: args.branch,
    progress: (line) => process.stderr.write(line) }) : await importFolder(target, options);
  if (result.exists && !result.project) throw new Error(result.error);
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else if (result.apps) {
    const folder = result.clone ? ` in ${result.clone}` : '';
    console.log(`Choose a workspace app with --app <path>${folder}:\n` + result.apps.join('\n'));
  } else if (result.exists) console.log(result.error);
  else {
    console.log(result.detection.reasons.join('\n'));
    console.log(args['dry-run'] ? JSON.stringify(result.manifest, null, 2) : `Imported ${result.dir}`);
  }
  if (!args.json && result.project?.trusted === false) {
    const options = result.project.packageManager ? ' Run flowstage install to install dependencies.' : '';
    console.log('The imported project is untrusted.' + options);
  }
}

async function screensCmd(args) {
  if (args._[1] !== 'find') throw new Error('Use flowstage screens find [dir] [--json] [--write].');
  const dir = path.resolve(args._[2] || '.');
  const result = findRoutes(dir, await readManifest(dir));
  let saved;
  if (args.write) {
    const screens = result.routes.filter((route) => route.path && !route.added)
      .map((route) => ({ pattern: route.pattern, values: route.samples }));
    saved = saveFoundScreens(dir, screens, result.flows.map((_, index) => index), checkManifest);
  }
  if (args.json) console.log(JSON.stringify({ ...result, ...(saved && { saved }) }, null, 2));
  else {
    for (const route of result.routes) console.log(route.pattern + (route.added ? ' (already added)' : route.path ? '' : ' (needs sample parameters)'));
    if (!result.routes.length) console.log('No routes found.');
    result.flows.forEach((steps) => console.log('Suggested: ' + steps.join(' → ')));
    if (saved) console.log(`Added ${saved.added.length} screens and ${saved.flowsAdded} flows.`);
  }
}

// ---------- shot ----------

/**
 * Real-time screenshot over the DevTools protocol (virtual time stalls on the live-reload stream).
 * Prints console errors and page exceptions so an agent can check its own work.
 */
async function shot(args) {
  const chrome = findChrome();
  if (!chrome) { console.error(`No ${BROWSER_NAMES} found; install one, set CHROME_PATH, or run flowstage setup-browser.`); process.exit(1); }
  let target = args._[1] || '#/canvas';
  // An agent working in its own copy (bin/workcopy.mjs): its changes go into the project first, so the picture has them.
  const { FLOWSTAGE_TASK: task, FLOWSTAGE_PROJECT: home } = process.env;
  if (task && home && /^[#/]/.test(target)) {
    const r = await fetch(`http://localhost:${runningPort(home)}/__fs/chat`, { method: 'POST', body: JSON.stringify({ action: 'land', task }) }).then((x) => x.json()).catch((e) => ({ error: e.message }));
    if (r.error) { console.error(r.error); process.exit(1); }
    await new Promise((done) => setTimeout(done, 400)); // the saved files reach the app
  }
  if (target.startsWith('#') || target.startsWith('/')) target = `http://localhost:${args.port || runningPort(home || process.cwd()) || 4400}/${target.replace(/^\//, '')}`;
  const out = path.resolve(args.out || 'flowstage-shot.png');
  const [w, h] = String(args.size || '1600x1000').split('x').map(Number);
  const wait = Number(args.wait || 5000);
  const browser = await launchChrome(chrome, { size: { w, h } });
  try {
    const page = await firstPage(browser.port);
    const { send, on, close } = await connect(page.webSocketDebuggerUrl);
    const problems = [];
    on('Runtime.exceptionThrown', (p) => problems.push('exception: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text)));
    on('Runtime.consoleAPICalled', (p) => { if (['error', 'warning'].includes(p.type)) problems.push(`console.${p.type}: ` + p.args.map((a) => a.value ?? a.description).join(' ')); });
    on('Log.entryAdded', (p) => { if (p.entry.level === 'error') problems.push('log: ' + p.entry.text + (p.entry.url ? ` (${p.entry.url})` : '')); });
    await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: Number(args.scale || 1), mobile: false });
    await send('Page.navigate', { url: target });
    await new Promise((r) => setTimeout(r, wait));
    if (args.eval) {
      const r = await send('Runtime.evaluate', { expression: args.eval, awaitPromise: true, returnByValue: true });
      console.log('eval:', JSON.stringify(r.result?.result?.value ?? r.result));
      await new Promise((r2) => setTimeout(r2, Number(args.after || 1500)));
    }
    // Real (trusted) clicks on the host page: "x,y;x,y[,waitMs]".
    if (args.clicks) {
      for (const c2 of String(args.clicks).split(';')) {
        const [x, y, ms] = c2.split(',').map(Number);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        await new Promise((r) => setTimeout(r, ms || 1200));
      }
    }
    // Hover a CSS selector (to check hover states and labels).
    if (args.hover) {
      const r = await send('Runtime.evaluate', { expression: `(() => { const e = document.querySelector(${JSON.stringify(String(args.hover))}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`, returnByValue: true });
      const pt = r.result?.result?.value;
      if (pt) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y }); await new Promise((r2) => setTimeout(r2, 600)); }
      else console.log(c.yellow(`--hover: nothing matches ${args.hover}`));
    }
    const shotRes = await send('Page.captureScreenshot', { format: 'png' });
    await fsp.writeFile(out, Buffer.from(shotRes.result.data, 'base64'));
    close();
    console.log(out);
    if (problems.length) { console.log(c.yellow(`${problems.length} console problem(s):`)); [...new Set(problems)].slice(0, 30).forEach((p) => console.log('  ' + p)); }
  } finally { await browser.close(); }
}

// ---------- export: a shared copy as plain files ----------
const SKIP = new Set(['node_modules', '.git', '.DS_Store', '.flowstage', EXPORT_MARK]);

/** Copy a folder; HTML files go through `html(text, relPath)`. Returns the number of files. */
async function copyTree(from, to, html, appRoot, folder = '', inherited = []) {
  let n = 0;
  await fsp.mkdir(to, { recursive: true });
  const rules = appRoot ? inherited.concat(directoryRules(appRoot, folder)) : inherited;
  for (const e of await fsp.readdir(from, { withFileTypes: true })) {
    const rel = folder ? folder + '/' + e.name : e.name;
    if (SKIP.has(e.name) || excludedSourceName(e.name) ||
        (appRoot && (/\.map$/i.test(e.name) || isIgnored(rel, e.isDirectory(), rules)))) continue;
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) n += await copyTree(s, d, html && ((t, rel) => html(t, path.join(e.name, rel))), appRoot, rel, rules);
    else if (e.isFile()) {
      if (html && /\.html?$/i.test(e.name)) await fsp.writeFile(d, html(await fsp.readFile(s, 'utf8'), e.name));
      else await fsp.copyFile(s, d);
      n++;
    }
  }
  return n;
}

/** A static file server (flowstage serve, and the pictures an export takes). Unknown paths fall back to the nearest index.html. */
function staticServer(root) {
  return http.createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
      if (rel.startsWith(BOARD_ASSETS + '/')) return await serveBoardAsset(res, root, rel);
      const file = path.join(root, rel);
      if (!file.startsWith(root)) { res.writeHead(403); return res.end('Forbidden'); }
      let st = await fsp.stat(file).catch(() => null);
      if (st && st.isDirectory()) {
        if (!req.url.split('?')[0].endsWith('/')) { res.writeHead(302, { Location: req.url.replace(/^([^?]*)/, '$1/') }); return res.end(); }
        return sendFile(res, path.join(file, 'index.html'));
      }
      if (st) return sendFile(res, file);
      if (!path.extname(rel)) {
        for (let d = path.dirname(file); d.startsWith(root); d = path.dirname(d)) {
          if (fs.existsSync(path.join(d, 'index.html'))) return sendFile(res, path.join(d, 'index.html'));
          if (d === root) break;
        }
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found: ' + rel);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
}

/** The folder an export goes to by default: flowstage-export/ next to the manifest, or beside the project when the app is the project folder. */
function defaultOut(dir, appSrc) {
  const d = path.join(dir, 'flowstage-export');
  return appSrc && insideDir(d, appSrc) ? `${dir}-export` : d;
}
const insideDir = (x, y) => { const r = path.relative(y, x); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// Opened from a file (a double-clicked index.html), the host can't load: say what to do instead of a blank page.
const FILE_NOTICE = `<script>if (location.protocol === 'file:') addEventListener('DOMContentLoaded', function () {
  document.body.innerHTML = '<div style="font:15px/1.5 system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 24px;color:#222">'
    + '<h2 style="margin:0 0 12px">Open the prototype another way</h2>'
    + '<p>Browsers can\\'t run this page from a file. Go back to the folder this came in and double-click:</p>'
    + '<p><b>Open on Mac</b> &nbsp;or&nbsp; <b>Open on Windows</b></p>'
    + '<p style="color:#666">How to open.txt, in the same place, has the details.</p></div>';
});</script>`;

/** What people see after they unzip: "<Name> prototype" holding the launchers, How to open.txt, and files/. */
const copyTitle = (name) => `${String(name || '').replace(/[\x00-\x1f/\\:*?"<>|%$`&^]/g, '').trim() || 'Flowstage'} prototype`;
const LAUNCHERS = ['How to open.txt', 'Open on Mac.command', 'Open on Windows.bat'];

/**
 * The zip someone opens with a double-click: the launchers at the top and the copy itself in files/.
 * The port is fixed per project, so comments saved in the browser are still there next time.
 */
async function zipCopy(out, zipped, name) {
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-zip-'));
  try {
    let port = 0;
    for (const ch of String(name)) port = (port * 31 + ch.codePointAt(0)) % 900;
    const fill = (t) => t.replaceAll('{{NAME}}', copyTitle(name)).replaceAll('{{PORT}}', String(4500 + port));
    for (const rel of LAUNCHERS) {
      let text = fill(await fsp.readFile(path.join(LAUNCHER_DIR, rel), 'utf8'));
      if (/\.(bat|txt)$/.test(rel)) text = text.replace(/\r?\n/g, '\r\n');   // Windows files keep Windows line endings
      await fsp.writeFile(path.join(stage, rel), text);
      if (rel.endsWith('.command')) await fsp.chmod(path.join(stage, rel), 0o755);
    }
    await fsp.cp(out, path.join(stage, 'files'), { recursive: true, filter: (f) => path.basename(f) !== EXPORT_MARK });
    for (const f of ['serve.mjs', 'serve.pl', 'serve.ps1']) {
      let text = await fsp.readFile(path.join(LAUNCHER_DIR, '__fs', f), 'utf8');
      if (f.endsWith('.ps1')) text = text.replace(/\r?\n/g, '\r\n');
      await fsp.writeFile(path.join(stage, 'files', '__fs', f), text);
    }
    await fsp.rm(zipped, { force: true });
    execFileSync('zip', ['-rqX', zipped, ...LAUNCHERS, 'files'], { cwd: stage });
  } finally { await fsp.rm(stage, { recursive: true, force: true }); }
}

/**
 * Write a shared copy of a project. opts: { out, app (absolute build folder), pictures, zip (true | file), comments (default true), force }.
 * Used by `flowstage export` and by the host's Share button. Returns what it wrote.
 */
async function exportProject(dir, opts = {}) {
  if (!fs.existsSync(path.join(dir, MANIFEST))) throw new Error(`No ${MANIFEST} in ${dir}.`);
  const m = await readManifest(dir);
  const { errs } = checkManifest(m);
  if (errs.length) throw new Error(`Fix ${MANIFEST} first:\n  ${errs.join('\n  ')}`);
  const board = readBoard(dir, screenIds(m));
  if (board.errs.length) throw new Error(board.errs.join('\n'));

  // The app's files: app.serve, or the static build of an app that runs from a dev server.
  const a = m.app || {};
  let appSrc, entry = a.entry || '';
  if (a.serve) appSrc = path.resolve(dir, a.serve);
  else {
    const build = opts.app ? path.resolve(dir, opts.app) : a.build ? path.resolve(dir, a.build) : a.watch ? path.resolve(dir, a.watch) : null;
    if (!build) { const e = new Error(`The app runs from a dev server (app.url), so the copy needs its static build. Build the app, then give its output folder (--app dist, or "app.build" in ${MANIFEST}).`); e.code = 'NEEDS_BUILD'; throw e; }
    appSrc = build;
    try { entry = entry || new URL(String(a.url).replaceAll('{port}', '1')).pathname.replace(/^\/+/, ''); } catch {}
  }
  const inside = insideDir;
  const handoff = typeof opts.handoff?.hash === 'string' && /^#\/(prototype|canvas|flow)\b/.test(opts.handoff.hash);
  const output = defaultOut(dir, appSrc);
  const releaseDir = insideDir(path.join(dir, '.flowstage'), appSrc) ? output + '-handoffs' : path.join(dir, '.flowstage', 'handoffs');
  const out = path.resolve(opts.out || (handoff ? path.join(releaseDir, String(Date.now())) : output));
  if (!fs.existsSync(appSrc)) throw new Error(`The app folder ${appSrc} does not exist${a.serve ? '' : ' (build the app first)'}.`);
  const managedOutput = opts.managed && inside(out, path.join(dir, '.flowstage')) && !inside(appSrc, path.join(dir, '.flowstage'));
  if (inside(appSrc, out) || inside(dir, out) || (inside(out, appSrc) && !managedOutput)) throw new Error(`--out ${out} overlaps the project or the app; pick another folder.`);
  if (fs.existsSync(out) && (await fsp.readdir(out)).length && !fs.existsSync(path.join(out, EXPORT_MARK)) && !opts.force) {
    throw new Error(`${out} is not empty and was not made by flowstage export. Pick another --out, or add --force to replace it.`);
  }
  await fsp.rm(out, { recursive: true, force: true });
  await fsp.mkdir(path.join(out, '__fs'), { recursive: true });

  // Host: the same files as dev, marked static.
  let hostFiles = await copyTree(HOST_DIR, out);
  const indexFile = path.join(out, 'index.html');
  const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  await fsp.writeFile(indexFile, (await fsp.readFile(indexFile, 'utf8'))
    .replace(/<head>/i, '<head>\n<meta name="flowstage-static" content="1">' + (opts.live ? '\n<meta name="flowstage-live-comments" content="1">' : '') + (opts.room ? '\n<meta name="flowstage-live-room" content="1">' : '') + '\n' + FILE_NOTICE)
    .replace(/<title>[^<]*<\/title>/i, `<title>${esc(m.name || 'Flowstage')} · Flowstage</title>`));
  await fsp.copyFile(BRIDGE, path.join(out, '__fs', 'bridge.js'));
  await fsp.copyFile(GLASS, path.join(out, '__fs', 'glass.js'));
  if (relativeSourcePath(m.logo) && /\.(svg|png|jpe?g|webp|gif|ico)$/i.test(m.logo) && !/^(https?:|data:)/i.test(m.logo)) {
    const dest = path.join(out, '__fs', 'logo', m.logo);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const logo = safeProjectFile(await fsp.realpath(dir), m.logo);
    if (logo) await fsp.copyFile(logo.file, dest);
  }

  // App: every HTML page loads the bridge from the copy (relative, so any folder on any host works).
  const appFiles = await copyTree(appSrc, path.join(out, 'app'), (text, rel) => {
    const up = '../'.repeat(rel.split(path.sep).length) + '__fs/bridge.js';
    text = text.replace(/(["'])(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)?\/__fs\/bridge\.js\1/g, `$1${up}$1`);
    return injectBridge(text, up);
  }, appSrc);

  // Manifest: the app is now the copy in app/.
  const em = JSON.parse(JSON.stringify(m));
  if (em.components) {
    delete em.components.storybook;
    delete em.components.sources;
  }
  em.app = { serve: 'app', start: a.start, entry: entry || undefined, readyTimeout: a.readyTimeout, waitForPaint: a.waitForPaint };
  // Pictures of every screen, for a static copy's Canvas: always with --pictures or "render": "image"; by default only
  // when the board has more screens than can run live at once (the rest would show as outlines); never with --no-pictures.
  const pictures = opts.pictures === true || m.canvas?.render === 'image' ||
    (opts.pictures !== false && m.canvas?.render !== 'app' && (m.screens || []).length > LIVE_FRAME_LIMIT);
  if (opts.pictures) em.canvas = { ...(em.canvas || {}), render: 'image' };
  em.__static = true;
  em.__exported = new Date().toISOString();
  delete em.__handoff;
  if (handoff) {
    em.__handoff = { hash: opts.handoff.hash, version: String(opts.handoff.version || '').trim().slice(0, 64) || em.__exported.slice(0, 16).replace('T', ' ') + ' UTC' };
  }
  em.__check = checkManifest(em);
  if (board.board) {
    const pages = board.board.pages.filter((page) => page.kind !== 'code');
    if (pages.length) {
      em.__board = true;
      await fsp.writeFile(path.join(out, BOARD_FILE), pages.length === board.board.pages.length ? board.text : serializeBoard({ ...board.board, pages }));
    }
  }
  // The token model, for the Tokens page of a static copy. Figma data comes from the export file or the local
  // cache only: never a token, never a request from a copy.
  {
    let loaded;
    const figmaFile = m.figma?.tokens?.file;
    if (figmaFile) {
      loaded = loadTokenFiles(dir, m.tokens || {});
      const rel = path.posix.normalize(figmaFile);
      loaded.files = loaded.files.filter((f) => f.name !== rel);
    }
    const t = projectTokens(dir, m, loaded);
    if (t.tokens.size || handoff) {
      const payload = tokensPayload(t, m.tokens?.cssPrefix || '');
      const fig = createFigma({ dir, getManifest: () => m, token: () => null });
      const fx = await fig.tokens().catch(() => null);
      if (fx?.model) attachFigma(payload, fx.model, { file: fx.file, source: fx.source, fetchedAt: fx.fetchedAt, lastModified: fx.lastModified, stale: true });
      await fsp.writeFile(path.join(out, '__fs', 'tokens.json'), JSON.stringify(payload));
    }
  }
  // Markdown docs, for the Docs page of a static copy.
  await fsp.writeFile(path.join(out, '__fs', 'docs.json'), JSON.stringify(await docsPayload(dir)));
  const boardAssets = path.join(dir, BOARD_ASSETS);
  if ((await fsp.lstat(boardAssets).catch((err) => { if (err.code !== 'ENOENT') throw err; }))?.isDirectory()) {
    await copyTree(boardAssets, path.join(out, BOARD_ASSETS));
  }
  await fsp.writeFile(path.join(out, '__fs', 'manifest.json'), JSON.stringify(em));

  // Comments: the ones so far, for viewers to read and answer (--no-comments leaves them out).
  let nComments = 0;
  if (opts.comments !== false) {
    const store = await readComments(dir);
    nComments = store.comments.length;
    await fsp.writeFile(path.join(out, '__fs', 'comments.json'), JSON.stringify(store));
  } else if (handoff) {
    await fsp.writeFile(path.join(out, '__fs', 'comments.json'), JSON.stringify(emptyStore()));
  }
  await fsp.writeFile(path.join(out, EXPORT_MARK), JSON.stringify({ project: m.name || null, from: dir, at: em.__exported }, null, 2) + '\n');

  console.log(`${c.green('✓')} host ${hostFiles} files · app ${appFiles} files${entry ? ` (entry ${entry})` : ''} · ${nComments} comment${nComments === 1 ? '' : 's'}`);

  const flows = new Set((board.board?.pages || []).flatMap((page) => page.items.filter((item) => item.type === 'flow').map((item) => item.flow)));
  const shots = pictures ? await takePictures(out, em, { ...opts, flows }) : null;
  const preview = await writeLinkPreview(out, em, {
    protectedCopy: opts.protectedCopy, url: opts.previewUrl,
  });

  let zipped = null;
  if (opts.zip) {
    zipped = typeof opts.zip === 'string' ? path.resolve(opts.zip) : out.replace(/\/?$/, '') + '.zip';
    await fsp.rm(zipped, { force: true });
    try { await zipCopy(out, zipped, m.name || path.basename(dir)); }
    catch (e) { throw new Error(`zip failed (${e.message.split('\n')[0]}). The folder is ready; zip it by hand.`); }
  }

  return { out, zip: zipped, size: await dirSize(out), zipSize: zipped ? (await fsp.stat(zipped)).size : 0, hostFiles, appFiles, comments: nComments, pictures: shots, preview, handoff: em.__handoff, name: m.name || null };
}

async function exportCmd(args) {
  const dir = path.resolve(args._[1] || '.');
  const r = await exportProject(dir, { out: args.out, app: args.app ? path.resolve(args.app) : null, pictures: args.pictures ? true : args['no-pictures'] ? false : undefined, zip: args.zip, previewUrl: args['preview-url'], comments: !args['no-comments'], force: !!args.force });
  const { out, zip: zipped } = r;
  console.log(`\n  ${c.bold('Shared copy')}  ${out}  ${c.dim(mb(r.size))}${zipped ? `\n  ${c.bold('Zip')}          ${zipped}  ${c.dim(mb(r.zipSize))}` : ''}`);
  const shown = path.relative(process.cwd(), out);
  console.log(c.dim(`  Look at it:  flowstage serve ${shown.startsWith('..') ? out : shown || '.'} --open`));
  console.log(c.dim('  Share it:    send the zip (people unzip it and double-click "Open on Mac" or "Open on Windows"),'));
  console.log(c.dim('               or upload the folder to any static host. Viewers comment in their browser'));
  console.log(c.dim('               and send back the file "Download my comments" saves: flowstage comments import <file>\n'));
}

/** Canvas pictures for the copy: one per screen and theme, with the default tweaks. */
async function takePictures(out, em, opts = {}) {
  const chrome = findChrome();
  if (!chrome) {
    console.log(c.yellow('  warn ') + `No ${BROWSER_NAMES} found for canvas pictures (run flowstage setup-browser or set CHROME_PATH); the copy shows live screens on the canvas instead.`);
    if (em.canvas?.render === 'image') { delete em.canvas.render; await fsp.writeFile(path.join(out, '__fs', 'manifest.json'), JSON.stringify(em)); }
    return { done: 0, total: 0, failed: 0, noChrome: true };
  }
  const server = staticServer(out);
  const port = await listen(server, Number(opts.shotPort ?? 0));
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-export-'));
  const shooter = createShooter({ chrome, hostUrl: () => `http://localhost:${port}`, cacheDir: tmp, concurrency: em.canvas?.concurrency || 3, heavy: () => !!em.app?.waitForPaint });
  const themes = em.themes && em.themes.length ? em.themes : ['light'];
  const tw = tweakDefaults(em);
  const dest = path.join(out, '__fs', 'shots');
  await fsp.mkdir(dest, { recursive: true });
  const jobs = [];
  let done = 0, failed = 0;
  const flows = (em.flows || []).filter((f) => opts.flows?.has(f.id));
  const total = ((em.screens || []).length + flows.length) * themes.length;
  for (const sc of em.screens || []) for (const theme of themes) {
    jobs.push(shooter.get(sc, theme, tw).then(async (file) => {
      await fsp.copyFile(file, path.join(dest, shotName(sc.id, theme) + '.png'));
      await fsp.copyFile(file.replace(/\.png$/, '.json'), path.join(dest, shotName(sc.id, theme) + '.json'));
      // The small one the Canvas shows when zoomed out. Without it the Canvas uses the full picture.
      await shooter.thumb(sc, theme, tw).then((small) => fsp.copyFile(small, path.join(dest, shotName(sc.id, theme) + '.webp'))).catch(() => {});
      done++;
      if (process.stdout.isTTY) process.stdout.write(c.dim(`\r  pictures ${done}/${total}`));
    }, (e) => { failed++; console.log(`\n${c.yellow('  warn ')}${sc.id} (${theme}): ${e.message}`); }));
  }
  // The user flows placed on the Canvas: a picture per step, and what each step touched.
  for (const flow of flows) for (const theme of themes) {
    const name = 'flow-' + shotName(flow.id, theme), steps = {}, copies = [];
    jobs.push(shooter.flows.flow(flow, em, theme, tw, (n, { file, small, spot }) => {
      steps[n] = { spot };
      copies.push(fsp.copyFile(file, path.join(dest, `${name}.${n}.png`)), fsp.copyFile(small, path.join(dest, `${name}.${n}.small.png`)));
    }).then(() => { done++; }, (e) => { failed++; console.log(`\n${c.yellow('  warn ')}flow ${flow.id} (${theme}): ${e.message}`); })
      .then(async () => { await Promise.all(copies); await fsp.writeFile(path.join(dest, name + '.json'), JSON.stringify({ steps })); }));
  }
  try { await Promise.all(jobs); }
  finally { shooter.stop(); server.close(); fs.rm(tmp, { recursive: true, force: true }, () => {}); }
  console.log(`${process.stdout.isTTY ? '\r' : ''}${failed ? c.yellow('!') : c.green('✓')} pictures ${done}/${total}${failed ? ` (${failed} failed)` : ''}      `);
  return { done, total, failed };
}

async function serveCmd(args) {
  const root = path.resolve(args._[1] || '.');
  if (!fs.existsSync(path.join(root, 'index.html'))) throw new Error(`No index.html in ${root}.`);
  const port = await listen(staticServer(root), Number(args.port || 4500));
  const url = `http://localhost:${port}`;
  console.log(`\n  ${c.bold('Flowstage copy')}  ${c.cyan(url)}   ${c.dim(root)}\n`);
  if (args.open) { try { execFileSync('open', [url]); } catch {} }
}


const browserTools = { c, readManifest, startServer, launchChrome, findChrome, connect, firstPage, sleep, sendOps };

export const workspaceCommands = {
  dev, init, shot,
  import: importCmd, trust: trustCmd, install: installCmd, screens: screensCmd,
  desktop: desktopCmd, 'install-skill': installSkill,
  home: (a) => homeCmd(a, { c, checkManifest }),
  projects: (a) => projectsCmd(a, { c }),
  add: (a) => addCmd(a, { c }),
  scan: (a) => scanCmd(a, { c }),
  remove: (a) => removeCmd(a, { c }),
  diff: () => diffCmd(process.argv.slice(3), { readManifest, tweakDefaults }),
  'setup-browser': (a) => setupBrowser(a, { warm: warmBrowser }),
  'export-image': (a) => exportImageCmd(a, { readManifest }),
  export: exportCmd, serve: serveCmd,
  publish: (a) => publishCmd(a, { exportProject, readManifest, readComments, writeComments, c }),
  unpublish: (a) => unpublishCmd(a, { readManifest, c }),
  video: (a) => videoCmd(a, { c, readManifest }),
  tokens: (a) => tokensCmd(a, browserTools),
  components: (a) => componentsCmd(a, browserTools),
  a11y: async (a) => (await import('./a11y.mjs')).a11yCmd(a, browserTools),
  figma: (a) => figmaCmd(a, { c, readManifest, readComments, checkManifest, sendOps }),
};
