#!/usr/bin/env node
// Flowstage: Prototype · Canvas · Flow for any app that renders in a browser.
// Zero dependencies. See README.md and docs/manifest.md.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createShooter } from './shots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST_DIR = path.join(ROOT, 'host');
const BRIDGE = path.join(ROOT, 'bridge', 'flowstage-bridge.js');
const MANIFEST = 'flowstage.json';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

// ---------- args ----------
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};

// ---------- manifest ----------
async function readManifest(dir) {
  const file = path.join(dir, MANIFEST);
  const text = await fsp.readFile(file, 'utf8');
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
}

/** Problems a person or an agent should fix, as strings. Empty = fine. */
function checkManifest(m) {
  const errs = [], warns = [];
  if (!m || typeof m !== 'object') return { errs: ['Manifest is not an object'], warns };
  if (!m.app || (!m.app.url && !m.app.serve)) errs.push('app.url (a running dev server) or app.serve (a folder to serve) is required');
  const screens = new Map((m.screens || []).map((s) => [s.id, s]));
  (m.screens || []).forEach((s, i) => {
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
  const ACTIONS = ['goto', 'tap', 'type', 'drag', 'scroll', 'cmd', 'wait', 'tweak', 'reset', 'point'];
  (m.flows || []).forEach((f) => {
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
function injectBridge(html) {
  if (/flowstage-bridge|__fs\/bridge/.test(html)) return html;
  const tag = '<script src="/__fs/bridge.js"></script>';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (h) => `${h}\n${tag}`);
  return tag + html;
}

async function sendFile(res, file, { inject = false, noCache = true } = {}) {
  const ext = path.extname(file).toLowerCase();
  let body = await fsp.readFile(file);
  if (inject && ext === '.html') body = Buffer.from(injectBridge(body.toString('utf8')));
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': noCache ? 'no-store' : 'max-age=60',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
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

// ---------- dev ----------
async function waitForUrl(url, ms = 90000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { const r = await fetch(url, { redirect: 'manual' }); if (r.status < 500) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const tryPort = (p, left) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && left > 0) tryPort(p + 1, left - 1); else reject(e);
      });
      server.listen(p, '127.0.0.1', () => resolve(p));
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
  let appUrl = null;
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
  let t1, t2;
  fs.watch(dir, (ev, name) => {
    if (name !== MANIFEST) return;
    clearTimeout(t1);
    t1 = setTimeout(async () => {
      try { manifest = await readManifest(dir); console.log(c.dim('manifest changed')); report(manifest); broadcast('manifest'); }
      catch (e) { console.log(c.red(e.message)); broadcast('error', { message: e.message }); }
    }, 120);
  });

  const staticDir = manifest.app && manifest.app.serve ? path.resolve(dir, manifest.app.serve) : null;
  // "app.watch": a build output to watch when the app runs elsewhere (a wasm or dist folder): same as a static edit.
  const watchDir = staticDir || (manifest.app && manifest.app.watch ? path.resolve(dir, manifest.app.watch) : null);
  if (watchDir) {
    try {
      fs.watch(watchDir, { recursive: true }, () => {
        clearTimeout(t2); t2 = setTimeout(async () => { if (shooter) await shooter.clear(); broadcast('app'); }, 150);
      });
    } catch {}
  }
  const assetsDir = path.join(dir, '.flowstage');
  let shooter = null; // canvas pictures (canvas.render "image"), made once the host has a URL

  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      const p = u.pathname;
      if (p === '/__fs/manifest') {
        const m = await readManifest(dir).catch((e) => ({ __error: e.message }));
        if (!m.__error) { m.__check = checkManifest(m); if (m.app && appUrl) m.app.url = appUrl; }
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(m));
      }
      if (p === '/__fs/bridge.js') return sendFile(res, BRIDGE);
      // Writes from the host UI: tweak defaults and recorded flows go into flowstage.json.
      if (req.method === 'POST' && (p === '/__fs/tweak-defaults' || p === '/__fs/flows')) {
        const body = JSON.parse(await new Promise((r) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => r(s || '{}')); }));
        const m = await readManifest(dir);
        let result = {};
        if (p === '/__fs/tweak-defaults') {
          for (const t of m.tweaks || []) if (t.key && body.values && t.key in body.values) t.default = body.values[t.key];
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
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (p.startsWith('/__fs/logo/')) return serveDir(res, dir, p.slice('/__fs/logo/'.length)); // flowstage.json "logo": a file next to it
      if (p.startsWith('/__fs/assets/')) return serveDir(res, assetsDir, p.slice('/__fs/assets/'.length));
      // Canvas pictures: /__fs/shot.png|.json?screen=id&theme=light&tweaks={…} (waits while the picture is taken).
      if (p === '/__fs/shot.png' || p === '/__fs/shot.json') {
        if (!shooter) { res.writeHead(503); return res.end('No Chrome found for canvas pictures; set CHROME_PATH.'); }
        const m = await readManifest(dir);
        const screen = (m.screens || []).find((x) => x.id === u.searchParams.get('screen'));
        if (!screen) { res.writeHead(404); return res.end('no such screen'); }
        let tw = {};
        try { tw = JSON.parse(u.searchParams.get('tweaks') || '{}'); } catch {}
        const file = await shooter.get(screen, u.searchParams.get('theme') || 'light', tw);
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
        return serveDir(res, staticDir, p.slice('/app/'.length), { inject: true });
      }
      return serveDir(res, HOST_DIR, p === '/' ? 'index.html' : p.slice(1));
    } catch (e) {
      res.writeHead(500); res.end(String(e && e.stack || e));
    }
  });
  setInterval(() => broadcast('ping'), 25000).unref();

  const port = await listen(server, Number(args.port || process.env.FLOWSTAGE_PORT || 4400));
  const hostUrl = `http://localhost:${port}`;
  const chromePath = findChrome();
  if (chromePath) {
    shooter = createShooter({ chrome: chromePath, hostUrl: () => hostUrl, cacheDir: path.join(assetsDir, 'shots'), concurrency: manifest.canvas?.concurrency || 3 });
    process.on('exit', () => shooter.stop()); // stop() below exits after killing the app
  }

  // The app's own dev server, if the manifest says how to start it.
  // "{port}" in app.url / app.command = a free port Flowstage picks (from app.port, default 5180).
  let child = null;
  const a = { ...(manifest.app || {}) };
  if (/\{port\}/.test((a.url || '') + (a.command || ''))) {
    const p = args['app-port'] ? Number(args['app-port']) : await freePort(Number(a.port || 5180));
    a.url = (a.url || 'http://localhost:{port}').replaceAll('{port}', p);
    if (a.command) a.command = a.command.replaceAll('{port}', p);
  }
  appUrl = a.url || null;
  if (a.command && !args['no-app']) {
    const already = a.url ? await waitForUrl(a.url, 600) : false;
    if (already) console.log(c.yellow(`something already answers at ${a.url}; using it. If that is not this app, use "{port}" in app.url and app.command.`));
    else {
      console.log(c.dim(`starting app: ${a.command}`));
      child = spawn(a.command, { cwd: path.resolve(dir, a.cwd || '.'), shell: true, env: { ...process.env, FLOWSTAGE: '1', FORCE_COLOR: '1' } });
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
  if (args.open) { try { execFileSync('open', [hostUrl]); } catch {} }

  const stop = () => { if (child) child.kill('SIGTERM'); process.exit(0); };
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

async function init(args) {
  const dir = path.resolve(args._[1] || '.');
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
/** Link skill/ into ~/.claude/skills/flowstage so Claude Code finds it; the skill locates this repo through that link. */
async function installSkill(args) {
  const home = process.env.HOME || process.env.USERPROFILE;
  const skills = path.resolve(args.dir || path.join(home, '.claude', 'skills'));
  const link = path.join(skills, 'flowstage');
  const target = path.join(ROOT, 'skill');
  await fsp.mkdir(skills, { recursive: true });
  let cur = null;
  try { cur = await fsp.lstat(link); } catch {}
  if (cur) {
    if (cur.isSymbolicLink() && path.resolve(skills, await fsp.readlink(link)) === target) { console.log(c.green('  ok  ') + `${link} already points here`); return; }
    if (!args.force) throw new Error(`${link} exists and points elsewhere. Re-run with --force to replace it.`);
    await fsp.rm(link, { recursive: true, force: true });
  }
  await fsp.symlink(target, link, 'dir');
  console.log(c.green('  link ') + `${link} -> ${target}`);
  console.log(c.dim('\nStart a new Claude Code session to load the skill.'));
}

// ---------- check ----------
async function check(args) {
  const dir = path.resolve(args._[1] || '.');
  const m = await readManifest(dir);
  const { errs, warns } = checkManifest(m);
  warns.forEach((w) => console.log(c.yellow('warn  ') + w));
  errs.forEach((e) => console.log(c.red('error ') + e));
  const n = (k) => (m[k] || []).length;
  console.log(`${errs.length ? c.red('✗') : c.green('✓')} ${n('screens')} screens · ${n('flows')} flows · ${n('tweaks')} tweaks`);
  process.exit(errs.length ? 1 : 0);
}

// ---------- shot ----------
function findChrome() {
  const cands = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return cands.find((p) => fs.existsSync(p));
}

/**
 * Real-time screenshot over the DevTools protocol (virtual time stalls on the live-reload stream).
 * Prints console errors and page exceptions so an agent can check its own work.
 */
async function shot(args) {
  const chrome = findChrome();
  if (!chrome) { console.error('No Chrome found; set CHROME_PATH.'); process.exit(1); }
  let target = args._[1] || '#/canvas';
  if (target.startsWith('#') || target.startsWith('/')) target = `http://localhost:${args.port || 4400}/${target.replace(/^\//, '')}`;
  const out = path.resolve(args.out || 'flowstage-shot.png');
  const [w, h] = String(args.size || '1600x1000').split('x').map(Number);
  const wait = Number(args.wait || 5000);
  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'flowstage-chrome-'));
  const proc = spawn(chrome, [
    '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`, `--window-size=${w},${h}`, 'about:blank',
  ], { stdio: 'ignore' });
  const kill = () => { try { proc.kill('SIGKILL'); } catch {} fs.rm(profile, { recursive: true, force: true }, () => {}); };
  try {
    let list;
    for (let i = 0; i < 60; i++) {
      try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.find((t) => t.type === 'page')) break; } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    const page = list && list.find((t) => t.type === 'page');
    if (!page) throw new Error('Chrome did not start');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const waiting = new Map(); const problems = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(`console.${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description).join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push('log: ' + m.params.entry.text + (m.params.entry.url ? ` (${m.params.entry.url})` : ''));
    };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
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
    ws.close();
    console.log(out);
    if (problems.length) { console.log(c.yellow(`${problems.length} console problem(s):`)); [...new Set(problems)].slice(0, 30).forEach((p) => console.log('  ' + p)); }
  } finally { kill(); }
}

// ---------- main ----------
const HELP = `${c.bold('flowstage')}: Prototype · Canvas · Flow for any app that runs in a browser

  flowstage dev [dir] [--port 4400] [--open] [--no-app]
      Serve the host for <dir>/flowstage.json; start app.command if it is set.
  flowstage init [dir] [--stack html|react|<other>] [--name "My app"]
      Scaffold a project (html and react have templates; other stacks get a manifest only).
  flowstage check [dir]
      Validate flowstage.json.
  flowstage install-skill [--force]
      Link the Claude Code skill into ~/.claude/skills/flowstage (re-run after moving this folder).
  flowstage shot [#/canvas | #/flow/<id>?step=3 | url] [--out file.png] [--size 1600x1000] [--wait 5000] [--clicks x,y;x,y] [--hover selector] [--eval js]
      Screenshot the running host in headless Chrome (real time) and list console errors.
`;

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const run = { dev, init, check, shot, 'install-skill': installSkill }[cmd];
if (!run) { console.log(HELP); process.exit(cmd ? 1 : 0); }
run(args).catch((e) => { console.error(c.red(e.message || e)); process.exit(1); });
