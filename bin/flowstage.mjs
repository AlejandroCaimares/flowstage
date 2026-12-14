#!/usr/bin/env node
// Flowstage: Prototype · Canvas · Flow for any app that renders in a browser.
// Zero dependencies. See README.md and docs/manifest.md.

import http from 'node:http';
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
import { codeFiles, matchSource, readCode } from './code.mjs';
import { directoryRules, excludedSourceName, isIgnored, relativeSourcePath, safeProjectFile } from './source-files-core.mjs';
import { writeLinkPreview } from './link-preview.mjs';
import { createShooter } from './shots.mjs';
import { diffCmd } from './diff.mjs';
import { EXTERNAL_STORYBOOK } from './external-storybooks.mjs';
import { createComponents, STORYBOOK_PATH, storybookFile, componentsCmd } from './components.mjs';
import { checkComponentsConfig, isComponentId } from '../host/components-core.js';
import { tokensCmd, projectTokens, tokensPayload, loadTokenFiles } from './tokens.mjs';
import { checkTokensConfig } from '../host/tokens-core.js';
import { checkManifestType, isDesignSystem, starterBoard, starterDoc, starterManifest, starterTokens } from '../host/docs-core.js';
import { docsPayload } from './docs.mjs';
import { attachFigma, checkFigmaConfig } from '../host/figma-core.js';
import { createFigma, figmaCmd } from './figma.mjs';
import { createMcp } from './mcp.mjs';
import { libraryDiff, pullLibrary } from './design-systems.mjs';
import { designMdFile, designMdStatus, exportDesignMd, importDesignMd } from './design-md.mjs';
import { checkMcpConfig } from '../host/sync-core.js';
import { shotName } from '../host/canvas-pictures.js';
import { LIVE_FRAME_LIMIT } from '../host/live-frames-core.js';
import { launchChrome, firstPage, connect } from './cdp.mjs';
import { videoCmd } from './video-cmd.mjs';
import { exportImageCmd, renderBoardImage, boardImageName } from './export-image.mjs';
import { exportImageOptions } from '../host/export-image-core.js';
import { installKitAssets, installStarterKit, loadStarterKit } from './starter-kit.mjs';
import { setupBrowser, warmBrowser } from './setup-browser.mjs';
import { findChrome, BROWSER_NAMES } from './browsers.mjs';
import { publishCmd, unpublishCmd, syncComments, readPublished, loginCmd, LOGIN_MARK, HOSTS } from './publish.mjs';
import { addProject, ensureLocationFor, findProject, projectAt, readList, setProject } from './projects.mjs';
import { MIME, readBody, lanAddresses } from './net.mjs';
import { createAppProxy, guestAppUrl, isLoopbackUrl } from './proxy.mjs';
import { homeCmd, projectsCmd, addCmd, scanCmd, removeCmd, projectsApi, startHome } from './home.mjs';
import { desktopCmd, offerDock } from './desktop.mjs';
import { applyOps, emptyStore, readStore, placeOf, hashOf, taskFor, isSent, TASK_LABEL } from '../host/comments-core.js';
import { isSignoff, signoffReport, summaryText, SIGNOFF_LABEL } from '../host/signoff-core.js';
import { checkGrids } from '../host/grid-core.js';
import { knownBoardItem, BOARD_FILE, serializeBoard } from '../host/board-core.js';
import { boardEditAccess, sameAccessCode as sameKey } from './board-access-core.mjs';
import { readBoard, saveBoard, saveBoardChanges } from './board.mjs';
import { saveVariants } from './variants.mjs';
import { createBranches } from './branches.mjs';
import { isSlug } from './branches-core.mjs';
import { saveVariations } from './variations.mjs';
import { checkVariants } from '../host/variants-core.js';
import { BOARD_ASSETS } from '../host/annotation-core.js';
import { boardAssetFile, checkAssets, saveAsset, SVG_CSP } from './assets.mjs';
import { checkPresent, parseBackground } from '../host/present-background-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST_DIR = path.join(ROOT, 'host');
const BRIDGE = path.join(ROOT, 'bridge', 'flowstage-bridge.js');
const LAUNCHER_DIR = path.join(ROOT, 'launcher');
const MANIFEST = 'flowstage.json';
const COMMENTS = 'comments.json';
const screenIds = (manifest) => (manifest.screens || []).map((screen) => screen.id);
const EXPORT_MARK = '.flowstage-export';


// ---------- args ----------
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = a.slice(a.indexOf('=') + 1);
      else if (['dry-run', 'json', 'yes', 'ignore-scripts', 'write'].includes(k)) out[k] = true;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  magenta: (s) => `\x1b[35m${s}\x1b[0m`,
};

// ---------- manifest ----------
async function readManifest(dir) {
  const file = path.join(dir, MANIFEST);
  const text = await fsp.readFile(file, 'utf8');
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
}

/** Problems a person or an agent should fix, as strings. Empty = fine. */
export function checkManifest(m) {
  const errs = [], warns = [];
  if (!m || typeof m !== 'object') return { errs: ['Manifest is not an object'], warns };
  errs.push(...checkManifestType(m));
  // A design system is the opposite of an app: there is no app to run and no screens or flows to review. Only the
  // design-system bits below (tokens, components, grids, present) apply. An app manifest is unchanged.
  const designSystem = isDesignSystem(m);
  if (m.app?.argv !== undefined && (!Array.isArray(m.app.argv) || !m.app.argv.length ||
    m.app.argv.some((arg) => typeof arg !== 'string' || !arg || arg.includes('\0')) || m.app.command)) {
    errs.push('app.argv must be a nonempty array of arguments, used without app.command');
  }
  if (!designSystem && (!m.app || (!m.app.url && !m.app.serve))) errs.push('app.url (a running dev server) or app.serve (a folder to serve) is required');
  if (!designSystem) {
    errs.push(...checkVariants(m.screens || []));
    const screens = new Map((m.screens || []).map((s) => [s.id, s]));
    (m.screens || []).forEach((s, i) => {
      if (s.figmaNodeId !== undefined && (typeof s.figmaNodeId !== 'string' || !/^\d+:\d+$/.test(s.figmaNodeId))) errs.push(`screens[${i}].figmaNodeId must be a Figma node ID such as "12:34"`);
      if (s.figmaFile !== undefined && (typeof s.figmaFile !== 'string' || !/^[A-Za-z0-9]{6,}$/.test(s.figmaFile))) errs.push(`screens[${i}].figmaFile must be a Figma file key`);
      if (s.figmaImportTask !== undefined && (typeof s.figmaImportTask !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(s.figmaImportTask) || !s.figmaNodeId)) errs.push(`screens[${i}].figmaImportTask must name a task for a Figma-linked screen`);
      if (!s.id) errs.push(`screens[${i}] has no id`);
      if (s.path == null) errs.push(`screen "${s.id}" has no path (the URL that shows this state)`);
      (s.links || []).forEach((l) => {
        if (!screens.has(l.to)) errs.push(`screen "${s.id}" links to unknown screen "${l.to}"`);
        if (l.target == null && l.at == null && !l.label) warns.push(`screen "${s.id}" → "${l.to}": no target or at; the arrow starts at the screen's edge`);
      });
    });
    for (const sec of (m.canvas && m.canvas.sections) || []) {
      for (const id of sec.screens || []) if (!screens.has(id)) errs.push(`canvas section "${sec.title}" lists unknown screen "${id}"`);
    }
    if (m.cover && !screens.has(m.cover)) errs.push(`cover is unknown screen "${m.cover}"`);
  }
  errs.push(...checkGrids(m), ...checkPresent(m.present), ...checkTokensConfig(m.tokens), ...checkComponentsConfig(m.components), ...checkFigmaConfig(m.figma), ...checkMcpConfig(m.mcp));
  const ACTIONS = ['goto', 'tap', 'type', 'drag', 'scroll', 'cmd', 'wait', 'tweak', 'reset', 'point'];
  if (!designSystem) (m.flows || []).forEach((f) => {
    if (!f.id) errs.push('a flow has no id');
    if (!f.steps || !f.steps.length) errs.push(`flow "${f.id}" has no steps`);
    const surfaces = new Set((f.surfaces || [{ id: 'main' }]).map((s) => s.id));
    (f.steps || []).forEach((st, i) => {
      const where = `flow "${f.id}" step ${i + 1}`;
      if (!st.title) warns.push(`${where} has no title`);
      if (st.on && !surfaces.has(st.on)) errs.push(`${where} is on unknown surface "${st.on}"`);
      const acts = Array.isArray(st.do) ? st.do : st.do ? [st.do] : [];
      acts.forEach((a) => {
        const k = Object.keys(a).find((x) => ACTIONS.includes(x));
        if (!k) errs.push(`${where}: action ${JSON.stringify(a)} has none of ${ACTIONS.join(', ')}`);
        if (a.on && !surfaces.has(a.on)) errs.push(`${where}: action on unknown surface "${a.on}"`);
      });
    });
  });
  return { errs, warns };
}

// ---------- static files ----------
function injectBridge(html, src = '/__fs/bridge.js') {
  if (/flowstage-bridge|__fs\/bridge/.test(html)) return html;
  const tag = `<script src="${src}"></script>`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (h) => `${h}\n${tag}`);
  return tag + html;
}

async function sendFile(res, file, { inject = false, noCache = true, sandbox = false } = {}) {
  const ext = path.extname(file).toLowerCase();
  const isAsset = file.split(path.sep).includes(BOARD_ASSETS);
  let body = await fsp.readFile(file);
  if (inject && ext === '.html') body = Buffer.from(injectBridge(body.toString('utf8')));
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': noCache ? 'no-store' : 'max-age=60',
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

// ---------- comments (comments.json next to flowstage.json) ----------
async function readComments(dir) {
  const file = path.join(dir, COMMENTS);
  let text;
  try { text = await fsp.readFile(file, 'utf8'); } catch { return emptyStore(); }
  try { return readStore(text); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
}
async function writeComments(dir, store) {
  await fsp.writeFile(path.join(dir, COMMENTS), JSON.stringify(store, null, 2) + '\n');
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

function listen(server, port, address = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const tryPort = (p, left) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && left > 0) tryPort(p + 1, left - 1); else reject(e);
      });
      server.listen(p, address, () => resolve(server.address().port));
    };
    tryPort(port, 20);
  });
}

function freePort(start) {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.once('error', () => resolve(freePort(start + 1)));
    s.listen(start, '127.0.0.1', () => s.close(() => resolve(start)));
  });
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
    noApp: args['no-app'], shellFree: !!project?.remote, log: (message) => console.log(c.dim('  ' + message)) });
  process.on('exit', components.close);
  // Figma (C6): the token stays in this process; only file keys, cached data and local picture paths leave it.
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
        if (name && insideDir(path.resolve(watchDir, name), path.join(dir, BOARD_ASSETS))) return;
        if (name && path.dirname(path.resolve(watchDir, name)) === dir) {
          const leaf = path.basename(name);
          if (leaf === BOARD_FILE || (leaf.startsWith('.' + BOARD_FILE + '.') && leaf.endsWith('.tmp'))) return;
        }
        clearTimeout(t2); t2 = setTimeout(async () => { if (shooter) await shooter.clear(); broadcast('app'); coverSoon(20000); }, 150);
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
      // A web page on another site can make the browser POST to localhost (it can't read the answer, but the write
      // still lands: switching the network on, saving tweaks, flows, grids). Browsers always send Origin on a
      // cross-site POST; Flowstage's own pages send their own origin, and the CLI sends none.
      if (req.method === 'POST' && req.headers.origin) { // "null" (a sandboxed frame) is refused too
        let same = false;
        try { const o = new URL(req.headers.origin).host; same = o === req.headers.host || o === String(req.headers['x-forwarded-host'] || '').split(',')[0].trim(); } catch {} // a tunnel may forward its public host
        if (!same) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Cross-site request refused.'); }
      }
      if (p === '/__fs/code' || p === '/__fs/code/match') {
        const reply = (code, body) => {
          res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return res.end(JSON.stringify(body));
        };
        if (!isLocalWorkspaceRequest(req, local)) return reply(403, { error: 'Source is available on this machine only.' });
        if (p.endsWith('/match') && req.method === 'POST') {
          try {
            const hints = JSON.parse(await readBody(req, 16 * 1024));
            return reply(200, { candidates: matchSource(dir, hints || {}) });
          } catch { return reply(400, { error: 'Could not match this layer to source.' }); }
        }
        if (req.method !== 'GET' || p.endsWith('/match')) return reply(405, { error: 'Unsupported request.' });
        if (!u.searchParams.has('file')) return reply(200, codeFiles(dir));
        const file = readCode(dir, u.searchParams.get('file'));
        return file ? reply(200, file) : reply(404, { error: 'File is unavailable.' });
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
        const reply = (code, body) => {
          res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify(body));
        };
        if (!isLocalWorkspaceRequest(req, local)) return reply(403, { error: 'Available on this machine only.' });
        const m = await readManifest(dir);
        if (p.endsWith('/find')) {
          if (req.method === 'GET') return reply(200, findRoutes(dir, m));
          if (req.method !== 'POST') return reply(405, { error: 'Use GET or POST.' });
          try {
            const body = JSON.parse(await readBody(req, 128 * 1024));
            return reply(200, saveFoundScreens(dir, body.screens, body.flows || [], checkManifest));
          } catch (error) { return reply(400, { error: error.message }); }
        }
        if (req.method !== 'GET') return reply(405, { error: 'Use GET.' });
        if (!shooter) return reply(503, { error: 'Chrome is required to preview a route.' });
        try {
          const { routes } = findRoutes(dir, m);
          const route = routes.find(({ pattern }) => pattern === u.searchParams.get('route'));
          const candidate = route && resolveRoute(route.pattern, JSON.parse(u.searchParams.get('values') || '{}'));
          if (!candidate) return reply(400, { error: 'Fill in each required parameter.' });
          if (appUrl) {
            try {
              const target = new URL(candidate, appUrl);
              const probe = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
              const location = probe.headers.get('location');
              await probe.body?.cancel();
              if (location) {
                const redirect = new URL(location, target);
                if (authPath(redirect.pathname + redirect.hash) && !authPath(candidate)) return reply(409, { signIn: true });
              }
            } catch {}
          }
          const screen = { id: 'found-route', path: candidate, candidate };
          const file = await shooter.get(screen, u.searchParams.get('theme') === 'dark' ? 'dark' : 'light', {});
          return sendFile(res, file);
        } catch (error) {
          return error.signIn ? reply(409, { signIn: true }) : reply(500, { error: 'The app did not produce a preview.' });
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
        if (req.method === 'POST' && !(boardEditor && p === '/__fs/board') && ['/__fs/tweak-defaults', '/__fs/flows', '/__fs/grids', '/__fs/shots/clear', '/__fs/export', '/__fs/edits', '/__fs/cover', '/__fs/board', '/__fs/asset', '/__fs/present-background', '/__fs/screen-notes', '/__fs/variants', '/__fs/branch', '/__fs/variations', '/__fs/token-edits'].includes(p)) {
          res.writeHead(403, { 'Content-Type': MIME['.json'] }); return res.end(JSON.stringify({ ok: false, error: 'Only the person hosting can do that.' }));
        }
      }
      if (p === '/__fs/session') {
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ local, boardEditor, hosting, name: local ? (me ?? (me = gitName(dir) || '')) : null, dir: local ? dir : undefined }));
      }
      if (p === '/__fs/presence' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify([...peers.values()]));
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
        const reply = (status, body) => { res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
        if (!isLocalWorkspaceRequest(req, local)) return reply(403, { error: 'Only the person hosting can change edit access.' });
        const body = JSON.parse(await readBody(req, 1024));
        if (!hosting || (typeof body.enabled !== 'boolean' && body.rotate !== true)) return reply(400, { error: 'Enable network hosting first.' });
        const before = editAccess.code();
        if (body.rotate === true) editAccess.rotate(); else editAccess.set(body.enabled);
        if (before && editAccess.code() !== before) {
          // The old code no longer works: guests who used it lose editing now.
          for (const peer of peers.values()) if (peer.guest && peer.editing?.length) { peer.editing = []; broadcast('presence', peer); }
        }
        broadcast('board');
        return reply(200, { ok: true, ...networkInfo() });
      }
      if (p === '/__fs/network') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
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
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(mirror));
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
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(m));
      }
      if (p === '/__fs/asset' && req.method === 'POST') {
        const { status, ...result } = manifest.canvas?.render === 'app'
          ? { status: 400, error: 'This Canvas is owned by the app.' } : await saveAsset(dir, req);
        res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(result));
      }
      if (p.startsWith('/' + BOARD_ASSETS + '/')) return await serveBoardAsset(res, dir, p.slice(1));
      if (p === '/__fs/starter-kit' && req.method === 'POST') {
        const reply = (status, body) => { res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
        if (!isLocalWorkspaceRequest(req, local)) return reply(403, { error: 'Only the person hosting can insert a starter kit.' });
        if (manifest.canvas?.render === 'app') return reply(400, { error: 'This Canvas is owned by the app.' });
        try {
          const { name } = JSON.parse(await readBody(req, 4096));
          const items = await loadStarterKit(name);
          await installKitAssets(dir, items);
          return reply(200, { items });
        } catch (error) { return reply(400, { error: error.message }); }
      }
      if (p === '/__fs/export-image' && req.method === 'POST') {
        const reply = (status, error) => { res.writeHead(status, { 'Content-Type': MIME['.json'] }); res.end(JSON.stringify({ error })); };
        if (!isLocalWorkspaceRequest(req, local)) return reply(403, 'Only the person hosting can export images.');
        if (manifest.canvas?.render === 'app') return reply(400, 'This Canvas is owned by the app.');
        let options;
        try {
          options = exportImageOptions(JSON.parse(await readBody(req, 4096)));
          if (options.theme && !(manifest.themes || ['light', 'dark']).includes(options.theme)) throw new Error('Unknown theme.');
        } catch (error) { return reply(400, error.message); }
        try {
          const image = await renderBoardImage(`http://localhost:${port}`, options);
          res.writeHead(200, { 'Content-Type': options.format === 'png' ? 'image/png' : 'application/pdf',
            'Content-Disposition': `attachment; filename="${boardImageName(image.title || options.page, options.format)}"`, 'Cache-Control': 'no-store' });
          return res.end(image.bytes);
        } catch (error) { return reply(500, error.message); }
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
        res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ board, base, errs, local, editable: local || isEditor(req), authors }));
      }
      if (p === '/__fs/bridge.js') return sendFile(res, BRIDGE);
      if (p === '/__fs/comments') {
        if (req.method === 'POST') {
          const { ops } = JSON.parse((await readBody(req)) || '{}');
          if (!local && (!Array.isArray(ops) || ops.some((op) => !['add', 'reply'].includes(op?.op)))) {
            res.writeHead(403, { 'Content-Type': MIME['.json'] });
            return res.end(JSON.stringify({ ok: false, error: 'Guests can add comments and replies.' }));
          }
          // One write at a time, each on the file as it is now (an agent may have edited it).
          const run = commentsQueue.then(async () => {
            const store = await readComments(dir);
            if (applyOps(store, ops)) { commentsWrote = Date.now(); await writeComments(dir, store); }
            return store;
          });
          commentsQueue = run.catch(() => {});
          try {
            const store = await run;
            broadcast('comments');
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
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ edits }));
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
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ edits }));
      }
      // The projects home's card picture: { screen } picks the screen (flowstage.json "cover"); { refresh } retakes it now.
      if (req.method === 'POST' && p === '/__fs/cover') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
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
      if (req.method === 'GET' && p === '/__fs/components') {
        const catalog = await components.catalog({ refresh: u.searchParams.has('refresh'), includeExternal: isLocalWorkspaceRequest(req, local) });
        const data = { ...catalog };
        if (data.stories?.length) {
          const own = data.stories.filter((story) => !story.external);
          data.stories = [...await figma.stories(own).catch(() => own), ...data.stories.filter((story) => story.external)];
        }
        data.figma = figma.info();
        data.mcp = mcp.routes({ refresh: u.searchParams.has('refresh') });
        res.writeHead(data.error ? 503 : 200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(data));
      }
      if (req.method === 'POST' && p === '/__fs/components/retry') {
        if (!local) { res.writeHead(403); return res.end(); }
        components.restart();
        res.writeHead(204);
        return res.end();
      }
      if (p === '/__fs/components/source' || p.startsWith(EXTERNAL_STORYBOOK)) {
        const reply = (code, body) => {
          res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify(body));
        };
        if (req.method === 'POST' && p === '/__fs/components/source') {
          try {
            const body = JSON.parse(await readBody(req, 8192));
            await components.external.act(body.id, body.action, body.command);
            return reply(200, { ok: true });
          } catch (error) { return reply(400, { error: error.message }); }
        }
        if (req.method === 'GET' && p.startsWith(EXTERNAL_STORYBOOK)) {
          const [id, ...rest] = p.slice(EXTERNAL_STORYBOOK.length).split('/');
          const root = await components.external.staticRoot(id);
          const file = root && await storybookFile(root, rest.join('/') || 'iframe.html');
          if (file) return sendFile(res, file, { sandbox: true });
          return reply(404, { error: 'Storybook file not found.' });
        }
        return reply(405, { error: 'Unsupported request.' });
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
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(payload));
      }
      // DESIGN.md: status (a diff when it was edited), Export (tokens -> file) and Import (accepted changes -> token files).
      if (p === '/__fs/design-md' || p === '/__fs/design-md/export' || p === '/__fs/design-md/import') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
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
      // Design-system library: what this project copied from a design system, and what a pull would change.
      if (p === '/__fs/library' || p === '/__fs/library/pull') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
        if (!manifest.library) return json(200, { connected: false });
        try {
          if (req.method === 'POST' && p === '/__fs/library/pull') {
            if (!local) { res.writeHead(403); return res.end(); }
            const r = await pullLibrary(dir);
            if (r.error || r.missing) return json(409, { error: r.error || r.missing });
            manifest = await readManifest(dir);
            broadcast('tokens');
            return json(200, { ok: true, touched: r.touched, skipped: r.skipped, diff: r.diff, library: manifest.library });
          }
          if (req.method === 'GET') {
            const { src, ...r } = await libraryDiff(dir);
            return json(200, r);
          }
        } catch (e) { return json(500, { error: e.message }); }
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
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(r));
      }
      if (req.method === 'GET' && p.startsWith('/__fs/figma/image/')) {
        const file = figma.imageFile(decodeURIComponent(p.slice('/__fs/figma/image/'.length)));
        if (!file) { res.writeHead(404); return res.end('No such Figma picture.'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'image/png', 'Cache-Control': 'max-age=300', 'X-Content-Type-Options': 'nosniff' });
        return res.end(await fsp.readFile(file));
      }
      // The project's Markdown docs (Phase C7): cards for a Docs page. Read-only and limited to docs/**/*.md.
      if (req.method === 'GET' && p === '/__fs/docs') {
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(await docsPayload(dir)));
      }
      // Pictures a Markdown doc points at ("../icons/logo.svg"): project files only, images only, nothing outside the project.
      if (req.method === 'GET' && p.startsWith('/__fs/project-image/')) {
        try {
          const rel = decodeURIComponent(p.slice('/__fs/project-image/'.length));
          if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(rel) || rel.split(/[\\/]/).includes('..')) throw new Error('not an image in the project');
          const real = await fsp.realpath(path.join(dir, rel)), root = await fsp.realpath(dir);
          if (!real.startsWith(root + path.sep)) throw new Error('outside the project');
          res.writeHead(200, { 'Content-Type': MIME[path.extname(real).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
          return res.end(await fsp.readFile(real));
        } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('No such picture.'); }
      }
      // Branch-backed iterations (B5): status, create, diff, merge, drop. Nothing here pushes.
      if (req.method === 'GET' && p === '/__fs/branches') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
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
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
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
        res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(result));
      }
      if (req.method === 'POST' && p === '/__fs/variations') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch {}
        const run = commentsQueue.then(() => saveVariations(dir, MANIFEST, COMMENTS, body));
        commentsQueue = run.catch(() => {});
        const { status, ...result } = await run;
        if (status === 200) { commentsWrote = Date.now(); broadcast('comments'); }
        res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(result));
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
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      // The project switcher (the name in the header): the other projects on this computer, and the projects home.
      // The first time Flowstage is opened on this computer: the host goes through the projects home once.
      if (p === '/__fs/welcome') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
        if (!local || process.env.FLOWSTAGE_NO_WELCOME === '1' || process.env.FLOWSTAGE_NO_REGISTRY === '1') return json(200, {});
        const { readList } = await import('./projects.mjs');
        const list = await readList();
        const me = list.projects.find((x) => x.path === dir);
        if (list.welcomed || !me) return json(200, {});
        try { return json(200, { home: await startHome(), id: me.id }); } catch { return json(200, {}); }
      }
      if (p === '/__fs/projects' || p === '/__fs/home' || p.startsWith('/__fs/plogo/')) {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
        if (!local) return json(403, { error: 'Only the owner can switch projects.' });
        if (p === '/__fs/projects') return json(200, await projectsApi(dir));
        if (p === '/__fs/home') {
          if (req.method !== 'POST') return json(405, { error: 'POST' });
          try { return json(200, { url: await startHome() }); } catch (e) { return json(500, { error: e.message }); }
        }
        // Another project's logo file (it's on this computer; only listed projects).
        const { readList } = await import('./projects.mjs');
        const other = (await readList()).projects.find((x) => x.id === p.slice('/__fs/plogo/'.length));
        let file = null;
        try { const om = JSON.parse(fs.readFileSync(path.join(other.path, MANIFEST), 'utf8')); file = path.resolve(other.path, om.logo); if (!file.startsWith(other.path + path.sep)) file = null; } catch {}
        if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        return fs.createReadStream(file).pipe(res);
      }
      // Share panel › Publish: run flowstage publish (or the host's login) in the background; the panel follows the log.
      if (p === '/__fs/publish') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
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
          jobs,
          sites: Object.fromEntries(Object.entries(rec.sites || {}).map(([to, x]) => [to, { url: x.url || null, code: x.code || null, live: !!x.live, locked: !!x.locked, comments: x.comments ?? null, answering: x.answering ?? null, at: x.at, repo: x.repo || null }])),
          githubRepo: rec.sites?.github?.repo || (origin && !/gitlab/i.test(origin) ? origin : null),
          gitlabRepo: rec.sites?.gitlab?.repo || (origin && /gitlab/i.test(origin) ? origin : null),
        });
      }
      // Share button: export from the host, download the zip, preview the copy.
      if (p === '/__fs/export') {
        const json = (code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
        if (req.method === 'POST') {
          if (exporting) return json(409, { ok: false, error: 'An export is already running.' });
          const body = JSON.parse((await readBody(req)) || '{}');
          exporting = exportProject(dir, { app: body.app || null, pictures: body.pictures === undefined ? undefined : !!body.pictures, comments: body.comments !== false, zip: true });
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
        const captureScreen = screen.controls ? { ...screen, source: m.components, base: screen.base || (await components.catalog({ includeExternal: local })).base, bare: true } : screen;
        const file = await shooter.get(captureScreen, u.searchParams.get('theme') || 'light', tw, over && Object.keys(over).length ? over : undefined, u.searchParams.get('device') || undefined);
        return sendFile(res, p.endsWith('.json') ? file.replace(/\.png$/, '.json') : file);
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
      return serveDir(res, HOST_DIR, p === '/' ? 'index.html' : p.slice(1));
    } catch (e) {
      res.writeHead(500); res.end(String(e && e.stack || e));
    }
  };
  const server = http.createServer(handle);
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
    shooter = createShooter({ chrome: chromePath, hostUrl: () => hostUrl, cacheDir: captureCache || path.join(assetsDir, 'shots'), concurrency: manifest.canvas?.concurrency || 3 });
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
    const p = args['app-port'] ? Number(args['app-port']) : await freePort(Number(a.port || 5180));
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

/** The folder this Flowstage runs from: docs/, examples/ and templates/ are inside it. */
async function whereCmd() { console.log(ROOT); }

// ---------- check ----------
async function check(args) {
  const dir = path.resolve(args._[1] || '.');
  const m = await readManifest(dir);
  const { errs, warns } = checkManifest(m);
  const board = readBoard(dir, screenIds(m));
  errs.push(...board.errs);
  warns.push(...board.warns);
  if (!board.errs.length) warns.push(...await checkAssets(dir, board.board));
  // Token files (Phase C): broken aliases and cycles are errors; anything else a warning.
  if (!checkTokensConfig(m.tokens).length) {
    for (const p of projectTokens(dir, m).problems) (/alias cycle|unknown reference/.test(p) ? errs : warns).push(`tokens: ${p}`);
  }
  if (!board.errs.length) {
    // Worktrees of branch-backed iterations that no page uses any more (left by a crash or a hand edit).
    const lost = await createBranches({ dir, getManifest: () => m }).orphaned(board.board).catch(() => []);
    for (const w of lost) warns.push(`orphaned iteration worktree ${w.path} (${w.branch}): remove it with git worktree remove "${w.path}" and git branch -D ${w.branch}`);
  }
  warns.forEach((w) => console.log(c.yellow('warn  ') + w));
  errs.forEach((e) => console.log(c.red('error ') + e));
  const n = (k) => (m[k] || []).length;
  const counts = isDesignSystem(m) ? `design system · ${n('tweaks')} tweaks` : `${n('screens')} screens · ${n('flows')} flows · ${n('tweaks')} tweaks`;
  console.log(`${errs.length ? c.red('✗') : c.green('✓')} ${counts}`);
  process.exit(errs.length ? 1 : 0);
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
  if (target.startsWith('#') || target.startsWith('/')) target = `http://localhost:${args.port || 4400}/${target.replace(/^\//, '')}`;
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

async function dirSize(d) {
  let total = 0;
  for (const e of await fsp.readdir(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    total += e.isDirectory() ? await dirSize(p) : (await fsp.stat(p)).size;
  }
  return total;
}
const mb = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** The tweak values a fresh browser starts with (as the host computes them). */
function tweakDefaults(m) {
  const first = (t) => { const o = t.options && t.options[0]; return o && typeof o === 'object' ? o.value : o; };
  return Object.fromEntries((m.tweaks || []).filter((t) => t.key && t.type !== 'button').map((t) => [t.key,
    t.default ?? (t.type === 'toggle' ? false : t.options && t.options.length ? first(t) : t.type === 'number' || t.type === 'range' ? t.min ?? 0 : '')]));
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
  const out = path.resolve(opts.out || defaultOut(dir, appSrc));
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
    if (t.tokens.size) {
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
  }
  await fsp.writeFile(path.join(out, EXPORT_MARK), JSON.stringify({ project: m.name || null, from: dir, at: em.__exported }, null, 2) + '\n');

  console.log(`${c.green('✓')} host ${hostFiles} files · app ${appFiles} files${entry ? ` (entry ${entry})` : ''} · ${nComments} comment${nComments === 1 ? '' : 's'}`);

  const shots = pictures ? await takePictures(out, em, opts) : null;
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

  return { out, zip: zipped, size: await dirSize(out), zipSize: zipped ? (await fsp.stat(zipped)).size : 0, hostFiles, appFiles, comments: nComments, pictures: shots, preview, name: m.name || null };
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
  const tmp = await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'flowstage-export-'));
  const shooter = createShooter({ chrome, hostUrl: () => `http://localhost:${port}`, cacheDir: tmp, concurrency: em.canvas?.concurrency || 3 });
  const themes = em.themes && em.themes.length ? em.themes : ['light'];
  const tw = tweakDefaults(em);
  const dest = path.join(out, '__fs', 'shots');
  await fsp.mkdir(dest, { recursive: true });
  const jobs = [];
  let done = 0, failed = 0;
  const total = (em.screens || []).length * themes.length;
  for (const sc of em.screens || []) for (const theme of themes) {
    jobs.push(shooter.get(sc, theme, tw).then(async (file) => {
      await fsp.copyFile(file, path.join(dest, shotName(sc.id, theme) + '.png'));
      await fsp.copyFile(file.replace(/\.png$/, '.json'), path.join(dest, shotName(sc.id, theme) + '.json'));
      done++;
      if (process.stdout.isTTY) process.stdout.write(c.dim(`\r  pictures ${done}/${total}`));
    }, (e) => { failed++; console.log(`\n${c.yellow('  warn ')}${sc.id} (${theme}): ${e.message}`); }));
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

// ---------- comments: list them, merge files sent back from shared copies ----------
async function commentsCmd(args) {
  if (args._[1] === 'pull') {
    const dir = path.resolve(args.dir || args._[2] || '.');
    const rec = await readPublished(dir);
    if (!Object.values(rec.sites || {}).some((x) => x.live)) { console.log(c.dim('Nothing published with saved comments yet (flowstage publish --to cloudflare|netlify|vercel).')); return; }
    const n = await syncComments(dir, { readComments, writeComments });
    console.log(`${c.green('✓')} ${n} change${n === 1 ? '' : 's'} into ${path.join(dir, COMMENTS)}`);
    return;
  }
  if (args._[1] === 'import') {
    const dir = path.resolve(args.dir || '.');
    const files = args._.slice(2);
    if (!files.length) throw new Error('flowstage comments import <file.json …> [--dir project]');
    if (!fs.existsSync(path.join(dir, MANIFEST))) throw new Error(`No ${MANIFEST} in ${dir} (use --dir).`);
    const store = await readComments(dir);
    let changed = 0, ops = 0;
    for (const f of files) {
      const o = JSON.parse(await fsp.readFile(path.resolve(f), 'utf8'));
      if (o.flowstage !== 'comments' || !Array.isArray(o.ops)) throw new Error(`${f} is not a Flowstage comments file`);
      ops += o.ops.length;
      const n = applyOps(store, o.ops);
      changed += n;
      console.log(`${c.green('  merge ')}${path.basename(f)}${o.author ? c.dim(` from ${o.author}`) : ''}: ${n} of ${o.ops.length} change${o.ops.length === 1 ? '' : 's'} new`);
    }
    if (changed) await writeComments(dir, store);
    console.log(`${c.green('✓')} ${changed} change${changed === 1 ? '' : 's'} into ${path.join(dir, COMMENTS)}${ops - changed ? c.dim(` (${ops - changed} already there)`) : ''}`);
    return;
  }
  const dir = path.resolve(args._[1] || '.');
  const store = await readComments(dir);
  // Sign-off records (review status) are comments too; flowstage status lists them. A "changes requested" sent to the agent is in flowstage tasks.
  const nSign = store.comments.filter(isSignoff).length;
  const list = store.comments.filter((x) => !isSignoff(x) && (args.all || !x.resolved));
  if (args.json) { console.log(JSON.stringify({ ...store, comments: list }, null, 2)); return; }
  const m = await readManifest(dir).catch(() => ({}));
  if (!list.length) { console.log(c.dim(store.comments.length - nSign ? 'No open comments (--all shows resolved ones).' : `No comments yet (${COMMENTS}).`) + (nSign ? c.dim(` ${nSign} review status change${nSign === 1 ? '' : 's'}: flowstage status.`) : '')); return; }
  for (const x of list) {
    const a = x.anchor || {};
    const n = store.comments.indexOf(x) + 1;
    console.log(`${c.bold('#' + n)} ${x.resolved ? c.green('resolved') : c.yellow('open')}${x.task ? c.magenta(` ✦ ${x.resolved ? 'accepted' : TASK_LABEL[x.task.status]}`) : ''}  ${placeOf(a, m)}  ${c.dim(`${a.screen ? 'screen ' + a.screen + ' · ' : ''}${a.path ? 'path ' + a.path + ' · ' : ''}${a.surface ? 'app ' + a.surface + ' · ' : ''}${a.scope === 'flow' ? 'the whole flow' : a.scope === 'step' ? 'the whole step' : a.target ? 'on ' + a.target : `at ${a.x},${a.y}`}${a.flow && a.scope !== 'flow' ? ' · step ' + (a.step || 0) : ''}${x.device ? ' on ' + x.device : ''}${x.theme ? ' · ' + x.theme : ''}`)}`);
    console.log(`   ${c.cyan(x.author || 'Someone')}: ${x.text.replace(/\n/g, '\n   ')}`);
    for (const r of x.replies || []) console.log(`   ${c.dim('↳')} ${c.cyan(r.author || 'Someone')}: ${r.text.replace(/\n/g, '\n     ')}`);
    console.log(c.dim(`   id ${x.id}`));
  }
  if (nSign) console.log(c.dim(`\n${nSign} review status change${nSign === 1 ? '' : 's'} not listed here: flowstage status`));
}

// ---------- review status: sign-off per screen and flow (host/signoff-core.js) ----------
/** Every screen and flow with its review status, who set it and when, and whether an approval went stale. */
async function statusCmd(args) {
  const dir = projectDir(args, 1);
  if (!fs.existsSync(path.join(dir, MANIFEST))) throw new Error(`No ${MANIFEST} in ${dir}.`);
  const m = await readManifest(dir);
  const store = await readComments(dir);
  const r = signoffReport(store, m);
  const number = (rec) => (rec ? store.comments.indexOf(rec) + 1 : null);
  const out = (x) => ({ id: x.id, title: x.title, status: x.status, shown: x.shown, changedSinceApproved: x.stale, by: x.by, at: x.at, note: x.note || null,
    task: x.record?.task ? { number: number(x.record), status: x.record.resolved ? 'accepted' : x.record.task.status, sent: !!x.record.task.sent } : null,
    history: x.history.map((h) => ({ number: number(h), status: h.signoff.status, by: h.author || null, at: h.created, note: h.text || null, hash: h.signoff.hash })) });
  if (args.json) { console.log(JSON.stringify({ project: m.name || null, counts: r.counts, screens: r.screens.map(out), flows: r.flows.map(out) }, null, 2)); return; }
  const tone = { approved: c.green, stale: c.yellow, review: c.cyan, changes: c.red, draft: c.dim };
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }; // local time, 2026-01-31 14:05
  const block = (label, rows, counts) => {
    console.log(`${c.bold(label)}  ${c.dim(summaryText(counts))}`);
    if (!rows.length) console.log(c.dim('  none in flowstage.json'));
    const w = Math.min(28, Math.max(...rows.map((x) => String(x.title).length), 4)), wi = Math.min(20, Math.max(...rows.map((x) => x.id.length), 2));
    for (const x of rows) {
      const st = (tone[x.shown] || ((s) => s))(SIGNOFF_LABEL[x.shown].padEnd(22));
      const who = x.record ? c.dim(`${x.stale ? 'approved by ' : ''}${x.by || 'Someone'} · ${when(x.at)}`) : '';
      const task = x.record?.task ? c.magenta(` ✦ task #${number(x.record)} ${x.record.resolved ? 'accepted' : TASK_LABEL[x.record.task.status]}`) : '';
      console.log(`  ${st} ${String(x.title).slice(0, w).padEnd(w)}  ${c.dim(x.id.padEnd(wi))}  ${who}${task}`);
      if (x.note && x.status !== 'draft') console.log(`  ${' '.repeat(22)} ${c.dim('“')}${x.note.replace(/\n/g, ' ').slice(0, 140)}${c.dim('”')}`);
    }
  };
  console.log(c.dim(`${m.name || path.basename(dir)} · review status from ${COMMENTS}`));
  block('Screens', r.screens, r.counts.screens);
  block('Flows', r.flows, r.counts.flows);
  if (r.screens.concat(r.flows).some((x) => x.stale)) console.log(c.dim('\n"Changed since approved": its entry in flowstage.json changed after the approval (the app\'s own code is not checked).'));
}

// ---------- agents: join the room like a person (who, go, point, comment, reply, resolve, watch) ----------
// They talk to the running dev server (found through .flowstage/server.json, or --url / --port) and show up
// with an avatar and a cursor; people can follow them. Comments fall back to comments.json when no server runs.

async function serverFor(dir, args, { required = true } = {}) {
  const tries = [];
  const asked = args.url ? String(args.url).replace(/\/$/, '') : args.port ? `http://localhost:${args.port}` : null;
  if (asked) tries.push(asked);
  else {
    try { tries.push(JSON.parse(fs.readFileSync(path.join(dir, '.flowstage', 'server.json'), 'utf8')).url); } catch {}
    tries.push('http://localhost:4400');
  }
  for (const u of [...new Set(tries)]) {
    try {
      const r = await fetch(u + '/__fs/session', { signal: AbortSignal.timeout(1500) });
      if (!r.ok) continue;
      // A guessed server must be serving this project, not another one that happens to be on the port.
      const o = await r.json().catch(() => ({}));
      if (u !== asked && o.dir && path.resolve(o.dir) !== path.resolve(dir)) continue;
      return u;
    } catch {}
  }
  if (required) throw new Error(`No Flowstage dev server for ${dir}. Start it: flowstage dev ${path.relative(process.cwd(), dir) || '.'}  (or pass --url / --port)`);
  return null;
}

/** The name an agent shows as: --as, FLOWSTAGE_AGENT_NAME, or the harness it runs in. */
const agentName = (args) => (typeof args.as === 'string' && args.as.trim()) || process.env.FLOWSTAGE_AGENT_NAME
  || (process.env.CLAUDECODE ? 'Claude' : Object.keys(process.env).some((k) => k.startsWith('CODEX_')) ? 'Codex' : process.env.OPENCODE ? 'OpenCode' : 'Agent');
const agentId = (args) => 'agent-' + agentName(args).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const AGENT_COLOR = '#6e56cf';
/** "#/flow/x?step=3" -> "flow/x" (the host's view key). */
function hashView(hash) {
  const [p] = String(hash || '').replace(/^#\/?/, '').split('?');
  const parts = p.split('/').filter(Boolean);
  const name = ['prototype', 'canvas', 'flow'].includes(parts[0]) ? parts[0] : 'prototype';
  return `${name}/${parts.slice(1).join('/')}`;
}
async function presence(url, args, body) {
  const r = await fetch(url + '/__fs/presence', { method: 'POST', body: JSON.stringify({ id: agentId(args), name: agentName(args), color: AGENT_COLOR, kind: 'agent', ...body }) });
  if (!r.ok) throw new Error(`presence failed (${r.status})`);
}
async function roster(url) { return (await fetch(url + '/__fs/presence')).json(); }
const projectDir = (args, i = 1) => path.resolve(args.dir || (args._[i] && fs.existsSync(path.join(args._[i], MANIFEST)) ? args._[i] : '.'));

/** The names on a screen an agent can point at or pin to (data-fs elements and registered targets), from a headless picture. */
async function targetsCmd(args) {
  const dir = projectDir(args, 99);
  const id = args._[1];
  const m = await readManifest(dir);
  const sc = (m.screens || []).find((x) => x.id === id);
  if (!sc) throw new Error(`flowstage targets <screen>  (screens: ${(m.screens || []).map((x) => x.id).join(', ')})`);
  const chrome = findChrome();
  if (!chrome) throw new Error(`flowstage targets needs ${BROWSER_NAMES}; run flowstage setup-browser or set CHROME_PATH.`);
  const url = await serverFor(dir, args);
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-targets-'));
  const shooter = createShooter({ chrome, hostUrl: () => url, cacheDir: tmp, concurrency: 1 });
  try {
    const file = await shooter.get(sc, args.theme || (m.themes || ['light'])[0], tweakDefaults(m));
    const info = JSON.parse(await fsp.readFile(file.replace(/\.png$/, '.json'), 'utf8'));
    if (!info.targets) throw new Error('No targets: the app has no bridge, or an old copy of flowstage-bridge.js (copy the new one in).');
    if (args.json) { console.log(JSON.stringify(info.targets, null, 2)); return; }
    console.log(c.dim(`${sc.title || sc.id} · ${info.targets.length} names · device px of the screen`));
    for (const t of info.targets) console.log(`  ${c.bold(t.name.padEnd(22))} ${c.dim(`${t.x},${t.y}`.padEnd(10))} ${t.text}`);
    console.log(c.dim('\nAlso works: "text=Place order" (by its text), any CSS selector, or x,y.'));
  } finally { shooter.stop(); fs.rm(tmp, { recursive: true, force: true }, () => {}); }
}

/** Who is here, where they are, what their cursor is over. */
async function whoCmd(args) {
  const dir = projectDir(args);
  const url = await serverFor(dir, args);
  const list = await roster(url);
  if (args.json) { console.log(JSON.stringify(list.map(({ seen, ...p }) => ({ ...p, idleSeconds: Math.round((Date.now() - seen) / 1000) })), null, 2)); return; }
  if (!list.length) { console.log(c.dim('Nobody has the workspace open (people appear once they move the mouse).')); return; }
  for (const p of list) {
    const cur = p.cursor ? (p.cursor.at ? `pointing at ${p.cursor.at}${p.cursor.target ? ' › ' + p.cursor.target : ''}` : `cursor on ${p.cursor.key} at ${Math.round(p.cursor.x)},${Math.round(p.cursor.y)}`) : 'no cursor';
    console.log(`${c.bold(p.name)}${p.kind === 'agent' ? c.dim(' (agent)') : p.guest ? c.dim(' (guest)') : ''}  ${c.cyan(p.hash || '#/')}  ${c.dim(cur)}${p.following ? c.dim(` · following ${(list.find((x) => x.id === p.following) || {}).name || p.following}`) : ''}`);
  }
  console.log(c.dim(`\nSee what someone sees: flowstage shot '${url}/<their hash>'`));
}

/** Go somewhere; anyone following the agent goes too. */
async function goCmd(args) {
  const hash = args._.find((x, i) => i > 0 && x.startsWith('#'));
  if (!hash) throw new Error("flowstage go '#/flow/<id>?step=3' [--as Claude]");
  const dir = projectDir(args, 2);
  const url = await serverFor(dir, args);
  await presence(url, args, { hash, view: hashView(hash), cursor: null, state: null });
  console.log(`${c.green('✓')} ${agentName(args)} is on ${hash}`);
}

/** Point at an element (data-fs target) or x,y on a screen or app, with an optional caption. */
async function pointCmd(args) {
  const [, at, where, ...say] = args._;
  if (!at) throw new Error('flowstage point <screen|app> [<target>|x,y] ["caption"] [--as Claude]   (flowstage point --clear hides the cursor)');
  const dir = projectDir(args, 99);
  const url = await serverFor(dir, args);
  const me = (await roster(url)).find((p) => p.id === agentId(args));
  if (args.clear || at === '--clear') { await presence(url, args, { cursor: null }); console.log(c.green('✓') + ' cursor hidden'); return; }
  const hash = me?.hash || '#/canvas';
  const xy = where && /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(where) ? where.split(',').map(Number) : null;
  const cursor = { view: hashView(hash), at, target: xy ? undefined : where || undefined, x: xy ? xy[0] : undefined, y: xy ? xy[1] : undefined, say: say.join(' ') || undefined };
  await presence(url, args, { hash, view: hashView(hash), cursor });
  console.log(`${c.green('✓')} ${agentName(args)} points at ${at}${where ? ' › ' + where : ''} on ${hash}${me ? '' : c.dim(' (go somewhere first to choose the tab; using the canvas)')}`);
}

/** Comment ops through the server (live for everyone), or straight into comments.json when none runs. */
async function sendOps(dir, args, ops) {
  const url = await serverFor(dir, args, { required: false });
  if (url) {
    const r = await (await fetch(url + '/__fs/comments', { method: 'POST', body: JSON.stringify({ ops }) })).json();
    if (!r.ok) throw new Error(r.error);
    return readStore(r.store);
  }
  const store = await readComments(dir);
  applyOps(store, ops);
  await writeComments(dir, store);
  return store;
}
async function findComment(dir, ref) {
  const store = await readComments(dir);
  const c0 = /^#?\d+$/.test(ref || '') ? store.comments[Number(String(ref).replace('#', '')) - 1] : store.comments.find((x) => x.id === ref);
  if (!c0) throw new Error(`No comment ${ref} (flowstage comments lists them, #number or id)`);
  return c0;
}
const newOpId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** Leave a comment pinned to an element (or x,y) of a screen, or of a flow step. */
async function commentCmd(args) {
  const dir = projectDir(args, 99);
  const pos = args._.slice(1);
  let anchor, text;
  if (args.flow && pos.length === 1) {
    // Just the text: a note on step n as a whole (--step), or on the whole flow.
    const m = await readManifest(dir);
    if (!(m.flows || []).some((f) => f.id === args.flow)) throw new Error(`No flow "${args.flow}" in ${MANIFEST}.`);
    text = pos[0];
    anchor = args.step != null ? { view: 'flow', flow: args.flow, step: Number(args.step), scope: 'step' } : { view: 'flow', flow: args.flow, scope: 'flow' };
  } else if (args.flow) {
    const [where, ...t] = pos; text = t.join(' ');
    anchor = { view: 'flow', flow: args.flow, step: Number(args.step || 0), surface: typeof args.on === 'string' ? args.on : undefined };
    const xy = /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(where || '') ? where.split(',').map(Number) : null;
    if (xy) { anchor.x = xy[0]; anchor.y = xy[1]; } else anchor.target = where;
  } else {
    const [screen, where, ...t] = pos; text = t.join(' ');
    const m = await readManifest(dir);
    if (!(m.screens || []).some((x) => x.id === screen)) throw new Error(`No screen "${screen}" in ${MANIFEST}. flowstage comment <screen> <target|x,y> "text"  or  --flow <id> --step <n> [--on <app>] <target|x,y> "text"`);
    anchor = { view: 'canvas', screen };
    const xy = /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(where || '') ? where.split(',').map(Number) : null;
    if (xy) { anchor.x = xy[0]; anchor.y = xy[1]; } else anchor.target = where;
  }
  if (!text || (!anchor.scope && !anchor.target && anchor.x == null)) throw new Error('flowstage comment <screen> <target|x,y> "text"  (or --flow <id> --step <n> [--on <app>] <target|x,y> "text")');
  const comment = { id: newOpId('c'), anchor, text, author: agentName(args), kind: 'agent', created: new Date().toISOString() };
  const store = await sendOps(dir, args, [{ op: 'add', comment }]);
  console.log(`${c.green('✓')} #${store.comments.findIndex((x) => x.id === comment.id) + 1} ${placeOf(anchor, await readManifest(dir))} ${c.dim(comment.id)}`);
}
async function replyCmd(args) {
  const dir = projectDir(args, 99);
  const [, ref, ...t] = args._;
  if (!ref || !t.length) throw new Error('flowstage reply <#n|id> "text" [--as Claude]');
  const c0 = await findComment(dir, ref);
  await sendOps(dir, args, [{ op: 'reply', parent: c0.id, reply: { id: newOpId('r'), text: t.join(' '), author: agentName(args), kind: 'agent', created: new Date().toISOString() } }]);
  console.log(`${c.green('✓')} replied to ${ref}`);
}
async function resolveCmd(args) {
  const dir = projectDir(args, 99);
  const [, ref] = args._;
  if (!ref) throw new Error('flowstage resolve <#n|id> [--reopen]');
  const c0 = await findComment(dir, ref);
  await sendOps(dir, args, [{ op: 'resolve', id: c0.id, resolved: !args.reopen, by: agentName(args), at: new Date().toISOString() }]);
  console.log(`${c.green('✓')} ${args.reopen ? 'reopened' : 'resolved'} ${ref}`);
}

// ---------- tasks: comments people left for the agent ("make this orange") ----------
const OPEN_TASK = (x) => x.task && !x.resolved && x.task.status !== 'done';
function describeContext(x) {
  const k = x.context;
  if (!k) return [];
  const lines = [];
  if (k.kind === 'design-lint') return [['lint', 'Recheck the listed findings in the Lint sidebar']];
  if (k.kind === 'flow') return [['flow', `the whole flow “${k.flow}”: ${k.steps.join(' · ')}`]];
  if (k.kind === 'signoff') {
    // "Changes requested" in a review: the note is the brief; it may be about the app (the screen's code) or its manifest entry.
    lines.push(['review', c.yellow(`Changes requested on the ${k.of} “${k.title || k.id}” (${k.of} id ${k.id}). The note above says what; then they review it again.`)]);
    if (k.of === 'screen' && k.entry) lines.push(['screen', `path ${k.entry.path ?? '?'}${k.entry.device ? ' · ' + k.entry.device : ''}${k.entry.tweaks ? ' · tweaks ' + JSON.stringify(k.entry.tweaks) : ''}`]);
    if (k.of === 'flow' && k.entry?.steps) lines.push(['steps', k.entry.steps.map((st, i) => `${i + 1}. ${st.title || '(untitled)'}`).join(' · ')]);
    return lines;
  }
  if (k.kind === 'design' || k.kind === 'edits') {
    // Made in Design mode: a preview the person tuned over the app. Write each change into the code the app is built with.
    lines.push(['design', c.yellow('Design changes, a preview not in the code yet. Write them into the source in its own language and styling') + c.dim(' (var(--x) = use that token; text = the copy)')]);
    for (const e of k.edits || []) {
      lines.push(['layer', `${e.layer && e.layer !== e.element ? e.layer + c.dim('  ') : ''}${e.element}${e.target ? `  [data-fs="${e.target}"]` : ''}${e.within?.length ? c.dim('  in ' + e.within.join(' › ')) : ''}${e.place ? c.dim('  · ' + e.place) : ''}`]);
      if (e.variant != null) lines.push(['variant', `Variant ${e.variant}${e.screen ? ' · ' + e.screen : ''}`]);
      lines.push(['selector', e.selector]);
      if (e.source) lines.push(['source', `${e.source.framework}${e.source.components?.length ? ' · ' + e.source.components.map((n) => `<${n}>`).join(' in ') : ''}${e.source.file ? ' · ' + e.source.file : ''}`]);
      for (const x of e.changes || []) lines.push(['  change', `${x.prop}: ${c.dim(String(x.from))} → ${c.bold(String(x.to))}${x.token ? c.dim(`  (token ${x.token})`) : ''}`]);
    }
    return lines;
  }
  if (k.kind === 'components') {
    if (k.request === 'gallery') lines.push(['components', 'Add a components gallery route to the app and configure it in flowstage.json. See docs/manifest.md#components.']);
    if (k.request === 'from-screens') lines.push(['components', c.yellow('Make reusable components from the screens already in this project. Extract repeated UI into the app’s own components, add a gallery route where each opens by name, set components.gallery and components.names, then run flowstage check.')]);
    return lines;
  }
  if (k.kind === 'docs') {
    if (k.request === 'from-screens') lines.push(['docs', c.yellow('Write short Markdown docs under docs/ from the screens already in this project: the tokens, components and patterns they share. Base them on the real screens and code, then run flowstage check.')]);
    return lines;
  }
  if (k.kind === 'a11y') {
    lines.push(['a11y', c.yellow('Accessibility fixes. Keep the look: use existing colour tokens, grow hit areas with padding rather than bigger icons, and prefer visible labels over aria-label. Re-run `flowstage a11y --screen ' + (k.screen || '<id>') + '` before marking done.')]);
    return lines;
  }
  if (k.kind === 'tokens') {
    if (k.figmaSync) {
      lines.push(['figma', c.yellow(`Sync the design tokens from Figma${k.figmaFile ? ` (file ${k.figmaFile})` : ''} with the Figma MCP tool get_variable_defs.`)]);
      if (k.output) lines.push(['write', `a W3C DTCG token file at ${k.output}`]);
      lines.push(['check', 'flowstage check, then look at the Tokens page']);
      return lines;
    }
    if (k.figmaDrift) {
      lines.push(['figma', c.yellow('Figma drift on the Tokens page. Bring the code tokens in line with Figma, or say which side is right where you can not tell.')]);
      if (k.file) lines.push(['figma file', k.file]);
      lines.push(['check', 'flowstage tokens --live, then flowstage check']);
      return lines;
    }
    if (Array.isArray(k.findings)) return [['check', 'flowstage tokens lint, then flowstage check']];
    if (k.fromScreens) {
      lines.push(['tokens', c.yellow('Make the design tokens from the screens already in this project. Read the app’s CSS and the screens in flowstage.json, write a W3C DTCG token file under tokens/ for colour, typography, spacing, radii, shadows and motion, point tokens.files at it, then run flowstage tokens --live and flowstage check.')]);
      return lines;
    }
    // Suggested on the Tokens page: make each change in the token source files (or the CSS, for code-only tokens).
    lines.push(['tokens', c.yellow('Token changes suggested on the Tokens page. Make them in the token source files, in their own format; keep aliases as aliases.')]);
    if (k.files?.length) lines.push(['files', k.files.join(' · ')]);
    lines.push(['check', 'flowstage tokens --live, then flowstage check']);
    return lines;
  }
  if (k.kind === 'tweak') {
    // A tweak request (Tweaks panel or Design mode): the text above is the whole brief; this is the gist.
    lines.push(['tweak', c.yellow(k.request === 'suggest' ? 'Suggest tweaks: reply with a list, add nothing yet' : `Add a tweak${k.key ? ` (suggested key ${k.key})` : ''}${k.type && k.type !== 'auto' ? `, type ${k.type}` : ''}${k.group ? `, group ${k.group}` : ''}`)]);
    if (k.tag || k.target) lines.push(['element', `<${k.tag || '?'}>${k.text ? ` “${String(k.text).slice(0, 70)}”` : ''}${k.target ? `  [data-fs="${k.target}"]` : ''}${k.within?.length ? c.dim('  in ' + k.within.join(' › ')) : ''}`]);
    if (k.selector) lines.push(['selector', k.selector]);
    if (k.source) lines.push(['source', `${k.source.framework}${k.source.components?.length ? ' · ' + k.source.components.map((n) => `<${n}>`).join(' in ') : ''}${k.source.file ? ' · ' + k.source.file : ''}`]);
    return lines;
  }
  if (k.kind === 'step') {
    lines.push(['step', `${k.step}. ${k.title || '(untitled)'}${k.who ? c.dim(' · ' + k.who) : ''}${k.on ? c.dim(' on ' + k.on) : ''}`]);
    if (k.say) lines.push(['caption', k.say]);
    if (k.actions?.length) lines.push(['does', k.actions.map((a) => JSON.stringify(a)).join(' then ')]);
    return lines;
  }
  const label = k.target ? `[data-fs="${k.target}"]` : k.id ? '#' + k.id : '';
  lines.push(['element', `<${k.tag}>${k.text ? ` “${k.text.slice(0, 70)}”` : ''}${label ? '  ' + label : ''}${k.within?.length ? c.dim('  in ' + k.within.join(' › ')) : ''}`]);
  if (k.selector) lines.push(['selector', k.selector]);
  if (k.styles && Object.keys(k.styles).length) lines.push(['styles', Object.entries(k.styles).map(([a, b]) => `${a.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase())}: ${b}`).join(' · ')]);
  if (k.source) lines.push(['source', `${k.source.framework}${k.source.components?.length ? ' · ' + k.source.components.map((n) => `<${n}>`).join(' in ') : ''}${k.source.file ? ' · ' + k.source.file : ''}`]);
  if (k.rect) lines.push(['box', `${Math.round(k.rect.x)},${Math.round(k.rect.y)} ${Math.round(k.rect.w)}×${Math.round(k.rect.h)} device px${k.path ? ' · app at ' + k.path : ''}`]);
  return lines;
}

/** The agent's to-do list: comments addressed to it, with what was under each pin. */
async function tasksCmd(args) {
  const dir = projectDir(args, 1);
  const store = await readComments(dir);
  const m = await readManifest(dir).catch(() => ({}));
  const me = args.mine ? agentName(args) : null;
  const list = store.comments.filter((x) => taskFor(x, me) && (args.all || OPEN_TASK(x)));
  // Tasks on a branch-backed iteration page (B5) are edited in that branch's folder, not here.
  const branchOf = new Map();
  const board = readBoard(dir, screenIds(m)).board;
  const api = createBranches({ dir, getManifest: () => m });
  for (const pg of board?.pages || []) {
    if (!pg.branch?.slug || !list.some((x) => x.anchor?.page === pg.id)) continue;
    const st = await api.status(pg.branch.slug).catch(() => null);
    if (st && !st.missing) branchOf.set(pg.id, { branch: st.branch, worktree: st.path, project: st.project });
  }
  if (args.json) {
    console.log(JSON.stringify(list.map((x) => ({ number: store.comments.indexOf(x) + 1, place: placeOf(x.anchor, m), hash: hashOf(x.anchor), ...(branchOf.has(x.anchor?.page) && { branch: branchOf.get(x.anchor.page) }), ...x })), null, 2));
    return;
  }
  if (!list.length) {
    const done = store.comments.filter((x) => x.task && x.task.status === 'done' && !x.resolved).length;
    console.log(c.dim(`No tasks for the agent${done ? ` (${done} done, waiting for review)` : ''}. People make one with “Send to agent” on a comment, or by starting it with @agent.`));
    return;
  }
  printTasks(store, list, m, branchOf);
}

/** The tasks, one block each: where, who said what, what is under the pin, how to see it. */
function printTasks(store, list, m, branchOf = new Map()) {
  for (const x of list) {
    const n = store.comments.indexOf(x) + 1;
    const st = x.resolved ? 'accepted' : isSent(x) ? 'sent' : x.task.status;
    const tone = st === 'question' ? c.yellow : st === 'done' || st === 'accepted' ? c.green : c.magenta;
    console.log(`${c.bold('#' + n)} ${tone('✦ ' + (st === 'sent' ? 'Sent · to do' : TASK_LABEL[st] || st))}  ${placeOf(x.anchor, m)}${x.task.to !== 'agent' ? c.dim(' · for ' + x.task.to) : ''}${x.device ? c.dim(` · ${x.device}${x.theme ? ' · ' + x.theme : ''}`) : ''}`);
    console.log(`   ${c.cyan(x.author || 'Someone')}: ${x.text.replace(/\n/g, '\n   ')}`);
    for (const r of x.replies || []) console.log(`   ${c.dim('↳')} ${c.cyan(r.author || 'Someone')}: ${r.text.replace(/\n/g, '\n     ')}`);
    const br = branchOf.get(x.anchor?.page);
    if (br) console.log(`   ${c.dim('edit in'.padEnd(8))} ${c.yellow(br.project)} ${c.dim(`(branch ${br.branch}: commit there; this page shows it)`)}`);
    for (const [k, v] of describeContext(x)) console.log(`   ${c.dim(k.padEnd(8))} ${v}`);
    if (!x.context && !x.anchor.scope) console.log(`   ${c.dim('at'.padEnd(8))} ${x.anchor.target ? 'on ' + x.anchor.target : `${x.anchor.x},${x.anchor.y}`} ${c.dim('(no element info: the app had no bridge, or a picture)')}`);
    if (x.tweaks && Object.keys(x.tweaks).length) console.log(`   ${c.dim('tweaks'.padEnd(8))} ${Object.entries(x.tweaks).map(([a, b]) => `${a}=${JSON.stringify(b)}`).join(' ')}`);
    console.log(`   ${c.dim('see'.padEnd(8))} flowstage shot '${hashOf(x.anchor)}' --out <scratch>/task-${n}.png`);
    console.log(c.dim(`   id ${x.id}`));
  }
  console.log(c.dim(`\nFor each: flowstage task start #n → change the code → check it → flowstage task done #n "what changed"   (unclear? flowstage task ask #n "question")`));
}

/**
 * Wait for the person to press "Send to agent" in the browser, then print what they sent and exit.
 * An agent runs this in the background: its exit is the wake-up call. Already sent and not started: returns now.
 * While it waits, people see the agent as listening, so Send says "sent" rather than "tell your agent".
 */
async function waitCmd(args) {
  const dir = projectDir(args);
  const url = await serverFor(dir, args);
  const m = await readManifest(dir).catch(() => ({}));
  const me = args.mine ? agentName(args) : null;
  const load = async () => readStore((await (await fetch(url + '/__fs/comments', { cache: 'no-store' })).json()).store);
  const ready = (st) => st.comments.filter((x) => isSent(x) && taskFor(x, me));
  const finish = async (st, list) => {
    await presence(url, args, { listening: false }).catch(() => {});
    if (args.json) console.log(JSON.stringify(list.map((x) => ({ number: st.comments.indexOf(x) + 1, place: placeOf(x.anchor, m), hash: hashOf(x.anchor), ...x })), null, 2));
    else {
      console.log(`${c.magenta('✦')} ${list.length} sent to you${list.length > 1 ? ', oldest first' : ''}:\n`);
      printTasks(st, list, m);
      console.log(c.dim(`\nWhen they're done (or asked about): run flowstage wait again to keep listening.`));
    }
    process.exit(0);
  };
  let st = await load();
  if (ready(st).length) return finish(st, ready(st));
  await presence(url, args, { listening: true, cursor: null });
  const beat = setInterval(() => presence(url, args, { listening: true }).catch(() => {}), 60000);
  const stop = () => { clearInterval(beat); presence(url, args, { listening: false }).catch(() => {}).finally(() => process.exit(130)); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const mins = Number(args.timeout) || 0;
  if (mins > 0) setTimeout(async () => { clearInterval(beat); await presence(url, args, { listening: false }).catch(() => {}); console.log(c.dim(`Nothing sent in ${mins} min.`)); process.exit(2); }, mins * 60000);
  if (!args.json) console.log(c.dim(`listening on ${url} as ${agentName(args)}: waiting for “Send to agent”…`));
  const res = await fetch(url + '/__fs/events');
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!/^event: comments$/m.test(block)) continue;
      st = await load().catch(() => st);
      const list = ready(st);
      if (list.length) { clearInterval(beat); return finish(st, list); }
    }
  }
  throw new Error('The dev server went away while waiting.');
}

/** Move a task along: start (people see the agent on it), ask (a question back), done (with what changed), reopen. */
async function taskCmd(args) {
  const dir = projectDir(args, 99);
  const [, verb, ref, ...t] = args._;
  const verbs = { start: 'working', ask: 'question', done: 'done', reopen: 'open' };
  if (!verbs[verb] || !ref) throw new Error('flowstage task start|ask|done|reopen <#n|id> ["text"]   (ask and done need the text)');
  const text = t.join(' ').trim();
  if ((verb === 'ask' || verb === 'done') && !text) throw new Error(verb === 'ask' ? 'flowstage task ask <#n> "your question"' : 'flowstage task done <#n> "what you changed"');
  const c0 = await findComment(dir, ref);
  const at = new Date().toISOString(), by = agentName(args);
  const ops = [];
  if (text) ops.push({ op: 'reply', parent: c0.id, reply: { id: newOpId('r'), text, author: by, kind: 'agent', created: at } });
  if (c0.task) ops.push({ op: 'task', id: c0.id, status: verbs[verb], by, at });
  else if (verb === 'done') ops.push({ op: 'resolve', id: c0.id, resolved: true, by, at });
  if (verb === 'reopen' && c0.resolved) ops.push({ op: 'resolve', id: c0.id, resolved: false, by, at });
  const store = await sendOps(dir, args, ops);
  const n = store.comments.findIndex((x) => x.id === c0.id) + 1;
  // Live: show the agent's cursor on the thing it is working on, and take it away when it is done.
  const url = await serverFor(dir, args, { required: false });
  if (url) {
    const a = c0.anchor, hash = hashOf(a);
    const at2 = a.view === 'flow' ? a.surface : a.screen || a.surface;
    const cursor = verb === 'start' && at2 ? { view: hashView(hash), at: at2, target: a.target || undefined, x: a.target ? undefined : a.x, y: a.target ? undefined : a.y, say: `Working on #${n}` } : null;
    await presence(url, args, verb === 'start' ? { hash, view: hashView(hash), cursor } : { cursor: null }).catch(() => {});
  }
  const word = { start: 'working on', ask: 'asked about', done: 'done with', reopen: 'reopened' }[verb];
  console.log(`${c.green('✓')} ${word} #${n}${c0.task ? '' : c.dim(' (a plain comment, not a task)')}${verb === 'done' ? c.dim(' · the person reviews it: “Looks good” accepts it, a reply sends it back') : ''}`);
}

/** A live stream of what happens: comments, replies, resolutions, people arriving and leaving. One line each (--json: JSON lines). */
async function watchCmd(args) {
  const dir = projectDir(args);
  const url = await serverFor(dir, args);
  const m = await readManifest(dir).catch(() => ({}));
  const present = !args.quiet;
  const out = (o, human) => console.log(args.json ? JSON.stringify({ at: new Date().toISOString(), ...o }) : human);
  const byId = (st) => new Map(st.comments.map((x) => [x.id, x]));
  let last = byId((await (await fetch(url + '/__fs/comments')).json()).store);
  const sayTimers = new Map();
  const known = new Map((await roster(url)).map((p) => [p.id, p]));
  if (present) {
    await presence(url, args, { hash: '#/canvas', view: 'canvas/', cursor: null });
    setInterval(() => presence(url, args, {}).catch(() => {}), 60000).unref();
    const leave = () => fetch(url + '/__fs/presence', { method: 'POST', body: JSON.stringify({ id: agentId(args), leave: true }) }).catch(() => {}).finally(() => process.exit(0));
    process.on('SIGINT', leave); process.on('SIGTERM', leave);
  }
  out({ event: 'watching', url, as: present ? agentName(args) : null, comments: last.size, people: [...known.values()].map((p) => p.name) },
    c.dim(`watching ${url}${present ? ` as ${agentName(args)}` : ''} · ${last.size} comments · ${known.size} here · Ctrl+C to stop`));
  const ctl = new AbortController();
  const res = await fetch(url + '/__fs/events', { signal: ctl.signal });
  const dec = new TextDecoder();
  let buf = '';
  const onComments = async () => {
    const now = byId((await (await fetch(url + '/__fs/comments')).json()).store);
    const n = [...now.keys()];
    for (const [id, x] of now) {
      const before = last.get(id);
      const num = n.indexOf(id) + 1;
      const where = placeOf(x.anchor, m);
      if (!before && isSignoff(x)) out({ event: 'signoff', id, number: num, author: x.author, status: x.signoff.status, of: x.signoff.of, target: x.anchor.flow || x.anchor.screen, note: x.text || null, task: !!x.task, place: where }, `${c.green('review')}  #${num} ${c.bold(x.author || 'Someone')}: ${where} → ${SIGNOFF_LABEL[x.signoff.status]}${x.text ? ': ' + x.text : ''}`);
      else if (!before && x.task) out({ event: 'task', id, number: num, author: x.author, text: x.text, to: x.task.to, anchor: x.anchor, context: x.context || null, place: where, hash: hashOf(x.anchor) }, `${c.magenta('task')}    #${num} ${c.bold(x.author || 'Someone')} on ${where}: ${x.text}${x.context?.target ? c.dim(' · on ' + x.context.target) : ''}`);
      else if (!before) out({ event: 'comment', id, number: num, author: x.author, text: x.text, anchor: x.anchor, place: where }, `${c.yellow('comment')} #${num} ${c.bold(x.author || 'Someone')} on ${where}: ${x.text}`);
      else {
        for (const r of x.replies || []) if (!(before.replies || []).some((y) => y.id === r.id)) out({ event: 'reply', id, number: num, author: r.author, text: r.text, place: where }, `${c.yellow('reply')}   #${num} ${c.bold(r.author || 'Someone')}: ${r.text}`);
        if (!!before.resolved !== !!x.resolved) out({ event: x.resolved ? 'resolved' : 'reopened', id, number: num, by: x.resolvedBy || null, place: where }, `${c.green(x.resolved ? 'resolved' : 'reopened')} #${num}${x.resolvedBy ? ' by ' + x.resolvedBy : ''}`);
        if (x.task && before.task && before.task.status !== x.task.status) out({ event: 'task-status', id, number: num, status: x.task.status, by: x.task.by || null, place: where }, `${c.magenta('task')}    #${num} → ${TASK_LABEL[x.task.status]}${x.task.by ? c.dim(' by ' + x.task.by) : ''}`);
        if (before.text !== x.text) out({ event: 'edited', id, number: num, text: x.text }, `${c.dim('edited')}  #${num}: ${x.text}`);
      }
    }
    for (const id of last.keys()) if (!now.has(id)) out({ event: 'deleted', id }, `${c.dim('deleted')} ${id}`);
    last = now;
  };
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const ev = (block.match(/^event: (.*)$/m) || [])[1];
      const data = (block.match(/^data: (.*)$/m) || [])[1];
      if (ev === 'comments') await onComments().catch(() => {});
      else if (ev === 'presence') {
        const p = JSON.parse(data);
        if (p.id === agentId(args) && present) continue;
        const prev = known.get(p.id);
        known.set(p.id, p);
        if (!prev) out({ event: 'join', id: p.id, name: p.name, kind: p.kind || (p.guest ? 'guest' : 'person'), hash: p.hash }, `${c.cyan('join')}    ${p.name}${p.kind === 'agent' ? ' (agent)' : ''} on ${p.hash || '#/'}`);
        else if (prev.hash !== p.hash && p.hash) out({ event: 'moved', id: p.id, name: p.name, hash: p.hash }, c.dim(`moved   ${p.name} → ${p.hash}`));
        // Cursor chat (press / in the browser): reported once they stop typing, with what the cursor is on.
        const said = p.cursor?.say || '';
        if (said && said !== (prev?.cursor?.say || '') && p.kind !== 'agent') {
          clearTimeout(sayTimers.get(p.id));
          sayTimers.set(p.id, setTimeout(() => {
            const cur = known.get(p.id)?.cursor;
            if (!cur?.say) return;
            const on = cur.key ? `${cur.key} at ${Math.round(cur.x)},${Math.round(cur.y)}` : '';
            out({ event: 'say', id: p.id, name: p.name, text: cur.say, view: cur.view, on: cur.key || null, x: cur.x, y: cur.y }, `${c.bold('says')}    ${p.name}: "${cur.say}"${on ? c.dim(' · ' + on) : ''}`);
          }, 1200));
        }
      } else if (ev === 'leave') {
        const id = JSON.parse(data).id;
        const p = known.get(id); known.delete(id);
        if (p) out({ event: 'leave', id, name: p.name }, c.dim(`leave   ${p.name}`));
      } else if (ev === 'manifest') out({ event: 'manifest' }, c.dim('flowstage.json changed'));
    }
  }
}

// ---------- main ----------
const HELP = `${c.bold('flowstage')}: Prototype · Canvas · Flow for any app that runs in a browser

  flowstage diff <screen> [dir] --from <ref> [--to <ref>|working] [--out dir]
      Compare captures of an app.serve screen across revisions (requires Chrome).
  flowstage dev [dir] [--port <n>] [--open] [--no-app] [--no-cover] [--host [--key code | --no-key] [--proxy-port <n>] [--app-tunnel <url>]]
      Serve the host for <dir>/flowstage.json on the project's saved port (picked once, from 4401); start app.command if it is set.
      --host lets people on your network (or a tunnel) join, with live cursors, presence and follow.
      With --host, an app.url on localhost reaches guests through Flowstage on its own port (port + 1000, or --proxy-port <n>),
      behind the same code, HMR included. Through a tunnel: tunnel that port too and pass --app-tunnel <its https URL>.
      Open on device (top right in the browser) switches the network on later and shows a QR code for a phone.
  flowstage import <folder> [--dry-run] [--json] [--app <path>] [--port N]
  flowstage import <git-url> [--into <dir>] [--branch <name>]
  flowstage screens find [dir] [--json] [--write]
  flowstage trust <project>
  flowstage install <project> [--yes] [--ignore-scripts]
  flowstage init [dir] [--stack html|react|<other>] [--name "My app"] [--design-system] [--kit wireframe|flows|devices]
      Scaffold a project (html and react have templates; other stacks get a manifest only).
      --design-system: a design-system repo with Tokens, Components and Docs pages, and no screens or flows.
  flowstage check [dir]
      Validate flowstage.json.
  flowstage home [--port 4400] [--open]
      Your projects in one place (like a file browser): open, start, stop, host, publish, folders. Each project runs on its own saved port.
  flowstage desktop [--install [--dock]]
      Open Projects in your default browser on macOS, or install Flowstage.app in ~/Applications.
  flowstage projects [--json] · flowstage add <dir> · flowstage scan [folder] [--add] · flowstage remove <dir|id>
      The list of projects on this computer (~/.flowstage/projects.json): what's there, running, on which port.
  flowstage install-skill [--agent claude,codex,opencode,cursor,gemini,copilot,windsurf|all] [--copy] [--force] [--remove] [--dock]
      Put the agent skill where your agents find it (default: every agent installed here). Links to this folder; copies from npx.
      On macOS, an interactive install offers to add Flowstage to the Dock. --dock opts in for scripted installs.
  flowstage where · flowstage --version
      The folder this Flowstage runs from (docs/manifest.md, examples/ are in it) · its version.
  flowstage export-image [dir] [--page id] [--section id] [--format png|pdf] [--scale 2] [--theme name] [--out file]
      Export a Canvas page or section as an image or PDF.
  flowstage setup-browser [--yes] [--channel stable] | --remove
      Install or remove the managed Chrome headless shell for screenshots and video.
  flowstage shot [#/canvas | #/flow/<id>?step=3 | url] [--out file.png] [--size 1600x1000] [--wait 5000] [--clicks x,y;x,y] [--hover selector] [--eval js]
      Screenshot the running host in headless Chrome (real time) and list console errors.
  flowstage tokens [dir] [--json] [--live]
      The design tokens from the project's token files (W3C DTCG, Tokens Studio, Style Dictionary; "tokens" in flowstage.json,
      or found in tokens/), with their modes. --live also reads the app's CSS custom properties in each theme (needs Chrome)
      and matches them: by name, then colours by value; what is only in code and only in files is listed.
  flowstage tokens export [dir] --format dtcg|css [--out file]
      Write the tokens as one DTCG file (modes kept) or as CSS custom properties (:root plus [data-fs-theme] per mode).
  flowstage tokens lint [dir] [--json] [--fix-task]
      Find hard-coded styles that match tokens. --fix-task sends the findings as one agent task.
  flowstage components [dir] [--json]
      Every named component in the app and the screens that use it, read from each screen's live React, Vue or
      Svelte tree (needs Chrome). Renames in components.renames are applied; canvas-rendered apps report unavailable.
  flowstage a11y [dir] [--screen id[,id]] [--theme name|all] [--json] [--fix-task]
      Accessibility checks per screen in headless Chrome (WCAG 2.2): text contrast (4.5:1, large text 3:1), tap
      targets under 24×24 (and under 44×44 on touch devices, as a warning), controls and links without a name, images
      without alt, fields with only a placeholder. Exits 1 on any failure. --fix-task sends one agent task per screen.
  flowstage figma import <file-url> [--frames ids] [--into dir] [--stack react|html|vue|next]
      Add Figma frames to a board and queue tasks to build the screens.
  flowstage figma login|logout|status|pull|sync [dir]
      Connect a Figma file (configure "figma" in flowstage.json). login reads a personal access token from stdin and
      saves it in ~/.flowstage/credentials.json (mode 0600); FIGMA_TOKEN wins. The token stays on this computer's
      server: it is never written to the project, exports, published copies, logs or the browser. pull reads the
      Variables API (Enterprise-only) or figma.tokens.file; sync asks the agent, through the Figma MCP, to write that
      file as DTCG. On a 403 the Tokens page offers the export-file and agent routes.
  flowstage video <flow-id> [dir] [--out file] [--size 1920x1080] [--format mp4|webm|gif] [--speed 1] [--theme light|dark] [--iteration 2] [--background preset|hex] [--no-card] [--port <n>] [--all]
      Record a flow as a video for people who won't open Flowstage: headless Chrome plays it in Present, ffmpeg encodes it
      (mp4 with a chapter per step; gif ≤ 960 wide). Starts its own server on localhost (or --port: use a running one).
      --all: one file per flow into --out (default flowstage-videos/). No ffmpeg: a folder of frames with a player page.
  flowstage export [dir] [--out folder] [--app <build folder>] [--pictures | --no-pictures] [--zip [file.zip]] [--no-comments] [--force]
      Write a shared copy: plain files for any static host (Prototype, Canvas, Flow, comments).
  flowstage serve [folder] [--port 4500] [--open]
      Serve a shared copy locally, to look at it before sharing.
  flowstage publish [dir] --to cloudflare|netlify|vercel|github|gitlab [--code <code> | --open | --new-code] [--name <site>] [--pictures] [--app <build>]
      Put the shared copy online and print its link and access code. Comments people leave there save on the host
      (cloudflare, netlify, vercel). github and gitlab can't check a code, so the copy is encrypted with it (12 characters, or your own
      --code "passphrase"); --open skips that. Uses the host's own CLI (npx) with your login.
  flowstage unpublish [dir] [--to host] --yes
      Take a published link down (github: deletes gh-pages; gitlab: replaces the copy with a "no longer published" page).
      Cloudflare/netlify/vercel hold live data: it prints how to delete them, then --forget drops them from the list.
  flowstage comments pull [dir]
      Bring the comments left on your published links into comments.json (and send your replies back). flowstage dev does it every 2 minutes.
  flowstage comments [dir] [--all] [--json]
      List the comments on a project (open ones; --all includes resolved).
  flowstage comments import <file.json …> [--dir project]
      Merge comments sent back from a shared copy into comments.json.
  flowstage status [dir] [--json]
      The review status of every screen and flow (Draft, In review, Approved, Changes requested), who set it and when,
      and "changed since approved" when its flowstage.json entry changed after the approval.

  For agents (talk to the running dev server; --as <name> (default: the agent harness's name), --dir <project>, --url/--port):
  flowstage who [--json]                                   who is here, where, what their cursor is on
  flowstage go '#/flow/<id>?step=3'                        go there (people following you come along)
  flowstage targets <screen> [--json]                      the element names on a screen (to point at or pin to)
  flowstage point <screen|app> [<target>|x,y] ["caption"]  point at an element with a caption (--clear hides it)
  flowstage comment <screen> <target|x,y> "text"           comment on a screen (--flow <id> --step <n> [--on <app>] for a step)
  flowstage reply <#n|id> "text" · flowstage resolve <#n|id> [--reopen]
  flowstage comment --flow <id> [--step <n>] "text"       a note on a whole step, or the whole flow (no pin)
  flowstage tasks [dir] [--all] [--json]                   comments people left for the agent, with the element under each pin
  flowstage task start|ask|done|reopen <#n> ["text"]       move a task along (done "what changed", ask "question")
  flowstage watch [--json] [--quiet]                       stream comments, replies and people as they happen
  flowstage wait [dir] [--json] [--timeout <min>]          wait for "Send to agent", print what was sent, exit
`;

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
if (cmd === 'version' || (!cmd && (args.version || args.v))) { console.log(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version); process.exit(0); }
async function tokensCmdRun(a) {
  const { startServer } = await import('./video-cmd.mjs');
  const { launchChrome, connect, firstPage, sleep } = await import('./cdp.mjs');
  return tokensCmd(a, { c, readManifest, startServer, launchChrome, findChrome, connect, firstPage, sleep, sendOps });
}
async function a11yCmdRun(a) {
  const { startServer } = await import('./video-cmd.mjs');
  const { launchChrome, connect, firstPage } = await import('./cdp.mjs');
  const { a11yCmd } = await import('./a11y.mjs');
  return a11yCmd(a, { c, readManifest, startServer, launchChrome, findChrome, connect, firstPage, sendOps });
}
async function componentsCmdRun(a) {
  const { startServer } = await import('./video-cmd.mjs');
  const { launchChrome, connect, firstPage } = await import('./cdp.mjs');
  return componentsCmd(a, { c, readManifest, startServer, launchChrome, findChrome, connect, firstPage });
}
const run = { diff: () => diffCmd(process.argv.slice(3), { readManifest, tweakDefaults }), desktop: desktopCmd, home: (a) => homeCmd(a, { c, checkManifest }), projects: (a) => projectsCmd(a, { c }), add: (a) => addCmd(a, { c }), scan: (a) => scanCmd(a, { c }), remove: (a) => removeCmd(a, { c }), where: whereCmd, 'setup-browser': (a) => setupBrowser(a, { warm: warmBrowser }), 'export-image': (a) => exportImageCmd(a, { readManifest }), dev, init, check, import: importCmd, trust: trustCmd, install: installCmd, screens: screensCmd, shot, export: exportCmd, serve: serveCmd, comments: commentsCmd, status: statusCmd, publish: (a) => publishCmd(a, { exportProject, readManifest, readComments, writeComments, c }), unpublish: (a) => unpublishCmd(a, { readManifest, c }), tasks: tasksCmd, task: taskCmd, wait: waitCmd, who: whoCmd, targets: targetsCmd, go: goCmd, point: pointCmd, comment: commentCmd, reply: replyCmd, resolve: resolveCmd, watch: watchCmd, video: (a) => videoCmd(a, { c, readManifest }), tokens: tokensCmdRun, components: componentsCmdRun, a11y: a11yCmdRun, figma: (a) => figmaCmd(a, { c, readManifest, readComments, checkManifest, sendOps }), 'install-skill': installSkill }[cmd];
if (!run) { console.log(HELP); process.exit(cmd ? 1 : 0); }
run(args).catch((e) => { console.error(c.red(e.message || e)); process.exit(e.exitCode || 1); });
