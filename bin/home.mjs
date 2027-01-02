// flowstage home: every project on this computer in one place. Each project still runs as its own
// `flowstage dev` on its own saved port; home starts and stops them, and shows what's running, hosted and published.
// Also: flowstage projects / add / scan / remove (the list in ~/.flowstage/projects.json).
import { figmaPackage } from './figma-package.mjs';
import { cloudImporter, publicReferences } from './figma-cloud.mjs';
import { figmaAuthorization, connectToken } from './figma.mjs';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MANIFEST, HOME_PORT, homeDir, logDir, tilde, untilde, readList, updateList, findProject, addProject, removeProject, setProject,
  addLocation, removeLocation, defaultLocations, scan, suggestLocations, statusOf, serverOf, coverOf, portBusy, nextPort, ensureLocationFor, discover,
  SKIP_DIRS,
} from './projects.mjs';
import { attachFigmaLink } from './figma-link.mjs';
import { createFromPlugin } from './figma-create.mjs';
import { figUploads } from './fig-upload.mjs';
import { importFigmaProject } from './figma-import.mjs';
import { figmaImportInput } from '../host/figma-import-core.js';
import { importFolder, importGit } from './import.mjs';
import { installArgs, projectCommands, runCommand } from './git-import-core.mjs';
import { MIME, answersOnIPv6, readBody, lanAddresses } from './net.mjs';
import { HOSTS, loginCmd, LOGIN_MARK } from './publish.mjs';
import { addSystem, connectProject, readSystems, removeSystem } from './design-systems.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
const UI = path.join(ROOT, 'home');
const LOGO = path.join(ROOT, 'host', 'flowstage.svg');
const isMac = process.platform === 'darwin';

// ---------- projects home owns the dev servers it started (and only those) ----------
const startedFile = () => path.join(homeDir(), 'started.json');
const readStarted = () => { try { return JSON.parse(fs.readFileSync(startedFile(), 'utf8')); } catch { return {}; } };
const writeStarted = (o) => { fs.mkdirSync(homeDir(), { recursive: true }); fs.writeFileSync(startedFile(), JSON.stringify(o, null, 2) + '\n'); };
/** Started by home, and still the process serving the project (pid in server.json = the group we spawned). */
function ownedPid(p) {
  const pid = readStarted()[p.id];
  const srv = serverOf(p.path);
  return pid && srv && srv.pid === pid ? pid : null;
}

const boots = {};   // id -> { port, log, startedAt, error }
const jobs = {};    // id -> publish job


/** What is listening on a port (best effort; macOS and Linux have lsof). */
function whoListens(port) {
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
    const pid = Number((out.match(/^p(\d+)/m) || [])[1]);
    const command = (out.match(/^c(.+)$/m) || [])[1] || null;
    let cwd = null;
    if (pid) { try { cwd = (execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).match(/^n(.+)$/m) || [])[1] || null; } catch {} }
    return { pid: pid || null, command, cwd: cwd ? tilde(cwd) : null };
  } catch { return null; }
}


/** Start a project's own dev server, detached, logging to ~/.flowstage/logs/<id>.log. */
async function startProject(p, { port, host = false, consent = false, pairing } = {}) {
  await fsp.mkdir(logDir(), { recursive: true });
  const logFile = path.join(logDir(), `${p.id}.log`);
  const fd = fs.openSync(logFile, 'w');
  const argv = [CLI, 'dev', p.path, '--port', String(port)];
  if (consent) argv.push('--yes');
  if (host) {
    const key = p.key || crypto.randomBytes(4).toString('hex');
    if (!p.key) await setProject(p.id, { key });
    argv.push('--host', '--key', key);
  }
  const child = spawn(process.execPath, argv, { cwd: p.path, detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, ...(pairing && { FLOWSTAGE_FIGMA_PAIR:pairing }), FORCE_COLOR: '0', NO_COLOR: '1' } });
  fs.closeSync(fd);
  child.unref();
  writeStarted({ ...readStarted(), [p.id]: child.pid });
  boots[p.id] = { port, logFile, pid: child.pid, startedAt: Date.now(), host };
  child.on('exit', (code) => { if (boots[p.id]?.pid === child.pid) boots[p.id].exit = code; });
  return boots[p.id];
}

async function stopProject(p) {
  const pid = ownedPid(p);
  if (!pid) return false;
  try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} }
  for (let i = 0; i < 40 && serverOf(p.path); i++) await new Promise((r) => setTimeout(r, 100));
  const s = readStarted(); delete s[p.id]; writeStarted(s);
  delete boots[p.id];
  return true;
}

/** Where a start is, read from the dev server's own log and server.json. */
function bootState(p, m) {
  const b = boots[p.id];
  const srv = serverOf(p.path);
  let log = '';
  try { log = b ? fs.readFileSync(b.logFile, 'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '') : ''; } catch {}
  const hasApp = !!(m.app?.command || m.app?.argv?.length);
  const host = !!srv || /Flowstage\s+http/.test(log);
  const appDone = !hasApp || /app ready at|app not answering|already answers at|app exited/.test(log);
  const failed = b && b.exit != null && !srv;
  const steps = [
    { label: 'Read flowstage.json', detail: `${(m.screens || []).length} screens · ${(m.flows || []).length} flows`, done: true },
    { label: `Host on :${srv?.port || b?.port || p.port}`, detail: b && b.port !== p.port ? `saved port is :${p.port}` : 'saved port', done: host },
    { label: 'App dev server', detail: hasApp ? (/app not answering/.test(log) ? 'not answering yet' : String(m.app.command || m.app.argv.join(" ")).slice(0, 48)) : m.app?.serve ? 'static · /app/' : 'none', done: host && appDone },
  ];
  return {
    steps, ready: !!srv && appDone, url: srv ? `http://localhost:${srv.port}/` : null,
    error: failed ? (log.split('\n').reverse().find((l) => /error|EADDRINUSE|No flowstage\.json/i.test(l)) || `exited (${b.exit})`) : null,
    log: log.split('\n').filter(Boolean).slice(-6),
  };
}

// ---------- folders: what is on disk under each location ----------
function subdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name))
      .map((e) => path.join(dir, e.name));
  } catch { return []; }
}
function folderTree(locations, projects) {
  const projectDirs = new Set(projects.map((p) => p.path));
  const inProject = (d) => projects.some((p) => d === p.path || d.startsWith(p.path + path.sep));
  const under = (d) => locations.find((l) => d === l || d.startsWith(l + path.sep));
  const set = new Set(locations);
  const add = (d) => { if (!projectDirs.has(d) && !inProject(d) && under(d)) set.add(d); };
  for (const l of locations) subdirs(l).forEach(add);
  for (const p of projects) {
    const loc = under(p.path);
    if (!loc) continue;
    for (let d = path.dirname(p.path); d.length >= loc.length; d = path.dirname(d)) { add(d); subdirs(d).forEach(add); if (d === loc) break; }
  }
  return [...set].sort();
}

// ---------- the API ----------
async function state() {
  const list = await readList();
  if (!list.locations.length && defaultLocations().length) { for (const l of defaultLocations()) await addLocation(l); return state(); }
  const projects = await Promise.all(list.projects.map(statusOf));
  const started = readStarted();
  for (const s of projects) {
    s.owned = !!(started[s.id] && s.pid === started[s.id]);
    s.location = list.locations.find((l) => s.path.startsWith(l + path.sep)) || null;
    s.folder = path.dirname(s.path);
    s.starting = !!boots[s.id] && !s.running && boots[s.id].exit == null;
  }
  return {
    home: { port: list.homePort || HOME_PORT, lan: lanAddresses(), platform: process.platform, list: homeDir() },
    locations: list.locations,
    hidden: list.hidden || [],
    welcomed: list.welcomed || null,
    folders: folderTree(list.locations, list.projects).map((d) => ({ path: d, display: tilde(d), name: list.locations.includes(d) ? tilde(d) : path.basename(d), parent: list.locations.includes(d) ? null : path.dirname(d) })),
    projects,
  };
}

const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const readJson = async (req) => { const b = await readBody(req, 1e6); return b ? JSON.parse(b) : {}; };

function insideLocations(list, dir) { return list.locations.some((l) => dir === l || dir.startsWith(l + path.sep)); }
const badName = (n) => !n || /[\/\\:\0]/.test(n) || n.startsWith('.') || n.length > 120;

function pickFolder(prompt = 'Choose a folder') {
  if (!isMac) throw new Error('Picking a folder needs macOS; type the path instead.');
  try {
    const out = execFileSync('osascript', ['-e', `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)})`], { encoding: 'utf8', timeout: 300000 });
    return out.trim().replace(/\/$/, '') || null;
  } catch { return null; } // cancelled
}
function reveal(p) {
  if (isMac) spawn('open', ['-R', p], { stdio: 'ignore', detached: true }).unref();
  else spawn('xdg-open', [path.dirname(p)], { stdio: 'ignore', detached: true }).unref();
}
function gitTop(dir) { try { return fs.realpathSync(execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return null; } }

async function api(req, res, url, homePort, checkManifest) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const list = await readList();
  const proj = parts[0] === 'projects' && parts[1] && parts[1] !== 'add' ? findProject(list, parts[1]) : null;
  const body = req.method === 'POST' ? await readJson(req) : {};
  const sub = parts[2];

  if (req.method === 'GET' && parts[0] === 'state') return json(res, 200, await state());

  // Images for the cards.
  if (req.method === 'GET' && proj && (sub === 'logo' || sub === 'cover')) {
    let file = null;
    if (sub === 'cover') file = coverOf(proj.path);
    else {
      try { const m = JSON.parse(fs.readFileSync(path.join(proj.path, MANIFEST), 'utf8')); if (typeof m.logo === 'string' && !/^(<|data:|https?:)/.test(m.logo)) file = path.resolve(proj.path, m.logo); } catch {}
      if (file && !file.startsWith(proj.path + path.sep)) file = null;
    }
    if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(file).pipe(res);
  }

  if (parts[0] === 'projects' && parts[1] && !proj && parts[1] !== 'add') return json(res, 404, { error: 'No such project.' });

  // ---- one project ----
  if (proj) {
    const m = (() => { try { return JSON.parse(fs.readFileSync(path.join(proj.path, MANIFEST), 'utf8')); } catch { return null; } })();
    if (sub === 'boot' && req.method === 'GET') return json(res, 200, m ? bootState(proj, m) : { error: 'flowstage.json is missing.' });
    if (sub === 'job' && req.method === 'GET') return json(res, 200, jobs[proj.id] ? { ...jobs[proj.id], pid: undefined } : {});
    if (req.method !== 'POST') return json(res, 405, { error: 'POST' });
    const commands = m ? projectCommands(m).join('\n') || 'Open the imported app' : '';
    if (proj.trusted === false && (['start', 'host'].includes(sub) || (sub === 'cover' && !serverOf(proj.path))) &&
      body.command !== commands) return json(res, 409, { confirm: true, command: commands });
    switch (sub) {
      case 'trust':
        await setProject(proj.id, { trusted: true });
        return json(res, 200, { ok: true });
      case 'install': {
        const ignoreScripts = body.ignoreScripts === true;
        const [executable, ...argv] = installArgs(proj.packageManager, ignoreScripts);
        const command = [executable, ...argv].join(' ') + (ignoreScripts && executable === 'yarn' ? ' (scripts disabled)' : '');
        if (body.command !== command) return json(res, 409, { confirm: true, command });
        await runCommand(executable, argv, { cwd: proj.path, env: { ...process.env,
          ...(ignoreScripts && executable === 'yarn' ? { YARN_ENABLE_SCRIPTS: 'false', YARN_IGNORE_SCRIPTS: 'true' } : {}),
        } });
        await setProject(proj.id, { ignoreScripts });
        return json(res, 200, { ok: true });
      }
      case 'start': {
        if (!m) return json(res, 409, { missing: true, error: `Nothing at ${tilde(proj.path)}.` });
        const srv = serverOf(proj.path);
        if (srv) return json(res, 200, { running: true, url: `http://localhost:${srv.port}/` });
        if (boots[proj.id] && boots[proj.id].exit == null && Date.now() - boots[proj.id].startedAt < 60000) return json(res, 200, { starting: true, port: boots[proj.id].port });
        let port = proj.port;
        if (body.port) {
          port = Number(body.port);
          if (body.save) { await setProject(proj.id, { port }); proj.port = port; }
        } else if (await portBusy(port)) {
          return json(res, 409, { conflict: { port, alt: await nextPort(list, { from: port + 1 }), who: whoListens(port) } });
        }
        await addProject(proj.path, { touch: true });
        await startProject(proj, { port, host: !!body.host, consent: proj.trusted === false });
        return json(res, 200, { starting: true, port });
      }
      case 'stop': {
        if (!serverOf(proj.path)) return json(res, 200, { ok: true });
        if (!ownedPid(proj)) return json(res, 409, { error: `${m?.name || 'It'} was started in a terminal: stop it there (Ctrl+C).` });
        await stopProject(proj);
        return json(res, 200, { ok: true });
      }
      case 'host': {
        const srv = serverOf(proj.path);
        if (srv && !ownedPid(proj)) return json(res, 409, { error: 'It was started in a terminal: run flowstage dev --host there, or stop it and turn this on here.' });
        if (srv) await stopProject(proj);
        if (!body.on && !srv) return json(res, 200, { ok: true });
        const fresh = findProject(await readList(), proj.id);
        await startProject(fresh, { port: fresh.port, host: !!body.on, consent: proj.trusted === false });
        return json(res, 200, { starting: true, port: fresh.port, key: body.on ? fresh.key || findProject(await readList(), proj.id).key : null });
      }
      case 'cover': {
        // Retake the card picture: through its running dev server, or start it in the background for a moment.
        if (!m) return json(res, 409, { error: 'flowstage.json is missing.' });
        const ask = async (port) => { const r = await fetch(`http://localhost:${port}/__fs/cover`, { method: 'POST', body: '{}', signal: AbortSignal.timeout(90000) }); return r.json().catch(() => ({ error: `HTTP ${r.status}` })); };
        let srv = serverOf(proj.path);
        if (srv) return json(res, 200, await ask(srv.port));
        if (await portBusy(proj.port)) return json(res, 409, { error: `Its port :${proj.port} is taken: open it once to pick another.` });
        await startProject(proj, { port: proj.port, consent: proj.trusted === false });
        for (let i = 0; i < 300 && !(srv = serverOf(proj.path)); i++) await new Promise((r) => setTimeout(r, 100));
        for (let i = 0; i < 600 && srv && !bootState(proj, m).ready && !bootState(proj, m).error; i++) await new Promise((r) => setTimeout(r, 100));
        const out = srv ? await ask(srv.port).catch((e) => ({ error: e.message })) : { error: 'It did not start.' };
        await stopProject(proj);
        return json(res, out.ok ? 200 : 500, out);
      }
      case 'remove': await removeProject(proj.id); return json(res, 200, { ok: true });
      case 'reveal': reveal(proj.path); return json(res, 200, { ok: true });
      case 'locate': {
        const dir = body.path ? untilde(body.path) : pickFolder(`Where is ${proj.name || path.basename(proj.path)} now?`);
        if (!dir) return json(res, 200, { cancelled: true });
        if (!fs.existsSync(path.join(dir, MANIFEST))) return json(res, 400, { error: `No ${MANIFEST} in ${tilde(dir)}.` });
        if (list.projects.some((x) => x.path === dir && x.id !== proj.id)) return json(res, 400, { error: 'That folder is on the list already.' });
        await setProject(proj.id, { path: dir });
        return json(res, 200, { ok: true, path: tilde(dir) });
      }
      case 'move': {
        const to = untilde(body.to || '');
        if (!insideLocations(list, to) || !fs.statSync(to, { throwIfNoEntry: false })?.isDirectory()) return json(res, 400, { error: 'Pick a folder inside one of your locations.' });
        if (to === path.dirname(proj.path)) return json(res, 400, { error: 'It is in that folder already.' });
        if (to === proj.path || to.startsWith(proj.path + path.sep)) return json(res, 400, { error: 'A project can\'t go inside itself.' });
        const dest = path.join(to, path.basename(proj.path));
        if (fs.existsSync(dest)) return json(res, 409, { error: `${tilde(dest)} exists already.` });
        const srv = serverOf(proj.path);
        if (srv && !ownedPid(proj)) return json(res, 409, { error: 'It is running in a terminal: stop it there first.' });
        const warnings = [];
        const top = gitTop(proj.path), real = fs.realpathSync(proj.path);
        if (top && top !== real) warnings.push(`It is inside the git repo ${tilde(top)}: moving it takes it out of that repo.`);
        if (srv) warnings.push(`It stops, moves, and starts again on :${proj.port}.`);
        if (warnings.length && !body.confirm) return json(res, 200, { confirm: true, warnings, from: tilde(proj.path), to: tilde(dest) });
        const wasHosting = !!srv?.hosting;
        if (srv) await stopProject(proj);
        try { await fsp.rename(proj.path, dest); }
        catch (e) { return json(res, 500, { error: e.code === 'EXDEV' ? 'That folder is on another disk: move it in Finder, then use Locate.' : e.message }); }
        await setProject(proj.id, { path: dest });
        if (srv) await startProject({ ...proj, path: dest }, { port: proj.port, host: wasHosting });
        return json(res, 200, { ok: true, path: tilde(dest) });
      }
      case 'publish': {
        const to = String(body.to || '');
        if (body.action === 'cancel') { const j = jobs[proj.id]; if (j?.running) { try { process.kill(-j.pid, 'SIGTERM'); } catch {} j.error = 'Cancelled.'; } return json(res, 200, { ok: true }); }
        if (!HOSTS.includes(to)) return json(res, 400, { error: 'Unknown host.' });
        if (jobs[proj.id]?.running) return json(res, 409, { error: 'Publishing already.' });
        let cmd, argv;
        try {
          if (body.action === 'login') [cmd, argv] = loginCmd(to);
          else {
            cmd = process.execPath;
            argv = [CLI, 'publish', proj.path, '--to', to];
            if (body.open || to === 'github' || to === 'gitlab') argv.push('--open');
            if (body.repo) argv.push('--repo', String(body.repo));
          }
        } catch (e) { return json(res, 400, { error: e.message }); }
        const job = jobs[proj.id] = { to, kind: body.action === 'login' ? 'login' : 'publish', running: true, log: [] };
        const child = spawn(cmd, argv, { cwd: proj.path, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
        job.pid = child.pid;
        const take = (d) => { for (const line of String(d).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split(/\r?\n/)) { if (!line.trim()) continue; if (line.startsWith(LOGIN_MARK)) { job.needsLogin = true; continue; } const u = line.match(/https:\/\/\S+/); if (u && job.kind === 'login' && !job.loginUrl) job.loginUrl = u[0]; job.log.push(line.slice(0, 300)); } if (job.log.length > 60) job.log.splice(0, job.log.length - 60); };
        child.stdout.on('data', take); child.stderr.on('data', take);
        child.on('error', (e) => { job.running = false; job.error = e.message; });
        child.on('close', (code) => { job.running = false; job.ok = code === 0 && !job.error; if (code !== 0 && !job.error) job.error = [...job.log].reverse().find((l) => /error|failed|log in/i.test(l)) || `exit ${code}`; });
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: 'Unknown action.' });
  }

  if (req.method === 'GET' && parts[0] === 'design-systems') return json(res, 200, await readSystems());
  if (req.method === 'GET' && parts[0] === 'discover') { const found = await discover(list, { skip: [ROOT] }); return json(res, 200, { found: found.map((f) => ({ ...f, display: tilde(f.path) })) }); }
  if (req.method !== 'POST') return json(res, 404, { error: 'Not found.' });
  switch (parts[0]) {
    case 'import-figma': {
      const parent = untilde(body.parent || ''), name = String(body.name || '').trim();
      if (!insideLocations(list, parent)) return json(res, 400, { error: 'New projects go inside one of your locations.' });
      if (badName(name)) return json(res, 400, { error: 'Use a name without / or :.' });
      const dir = path.join(parent, name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'figma-project');
      let created = false;
      try {
        figmaImportInput(body.url, body.frames, body.stack);
        await fsp.mkdir(dir);
        created = true;
        const result = await importFigmaProject({ url: body.url, frames: body.frames, stack: body.stack, into: dir, name, checkManifest });
        const project = await addProject(dir);
        return json(res, 200, { id: project.id, ...result });
      } catch (error) {
        if (created) await fsp.rmdir(dir).catch(() => {});
        return json(res, error.code === 'EEXIST' ? 409 : 400, { error: error.message });
      }
    }
    case 'import-git': {
      try {
        const result = await importGit(body.url, { branch: body.branch || undefined, validate: checkManifest });
        return json(res, 200, result);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    case 'import-folder': {
      if (typeof body.path !== 'string' || !body.path.trim()) return json(res, 400, { error: 'Choose a folder.' });
      try {
        const result = await importFolder(body.path, { app: body.app, designSystem: body.designSystem === true, dryRun: body.dryRun === true, validate: checkManifest });
        return json(res, result.exists ? 409 : 200, result);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    case 'pick-folder': return json(res, 200, { path: pickFolder(body.prompt) });
    case 'welcomed': await updateList((l) => { l.welcomed = l.welcomed || new Date().toISOString(); return l; }); return json(res, 200, { ok: true });
    case 'discover': {
      // Projects in your locations that aren't on the list. add: put them on it; ignore: stop suggesting them.
      // Flowstage's own examples (in its install folder) are not your projects.
      const found = await discover(list, { skip: [ROOT] });
      const pick = Array.isArray(body.paths) ? found.filter((f) => body.paths.includes(f.path)) : found;
      if (body.ignore) { await updateList((l) => { l.ignoredFound = [...new Set([...(l.ignoredFound || []), ...pick.map((f) => f.path)])]; return l; }); return json(res, 200, { ok: true }); }
      if (body.add) { for (const f of pick) { try { await addProject(f.path); } catch {} } return json(res, 200, { ok: true, added: pick.length }); }
      return json(res, 200, { found: found.map((f) => ({ ...f, display: tilde(f.path) })) });
    }
    case 'reveal': { const d = untilde(body.path || ''); if (!insideLocations(list, d)) return json(res, 400, { error: 'Not in a location.' }); reveal(d); return json(res, 200, { ok: true }); }
    case 'folders': {
      // Hide / show a folder (only the view: nothing on disk changes).
      if (parts[1] === 'hide') {
        const d = untilde(body.path || '');
        if (!insideLocations(list, d)) return json(res, 400, { error: 'Not in a location.' });
        await updateList((l) => { const set = new Set(l.hidden || []); body.hidden === false ? set.delete(d) : set.add(d); l.hidden = [...set].sort(); return l; });
        return json(res, 200, { ok: true });
      }
      // Move an empty folder to the Trash (it can come back from there). Never a location, never one with a project in it.
      if (parts[1] === 'trash') {
        const d = untilde(body.path || '');
        if (list.locations.includes(d)) return json(res, 400, { error: 'That is a location: use Remove location instead.' });
        if (!insideLocations(list, d) || !fs.statSync(d, { throwIfNoEntry: false })?.isDirectory()) return json(res, 400, { error: 'Not a folder in your locations.' });
        if (list.projects.some((p) => p.path === d || p.path.startsWith(d + path.sep)) || (await scan(d, { depth: 6 })).length) return json(res, 409, { error: 'It has projects in it: move them out first, or hide the folder.' });
        const files = fs.readdirSync(d).filter((f) => f !== '.DS_Store');
        if (files.length && !body.confirm) return json(res, 200, { confirm: true, count: files.length });
        if (!isMac) return json(res, 400, { error: 'Moving to the Trash needs macOS: delete it in your file manager.' });
        try { execFileSync('osascript', ['-e', `tell application "Finder" to delete (POSIX file ${JSON.stringify(d)} as alias)`], { stdio: 'ignore', timeout: 20000 }); }
        catch { return json(res, 500, { error: 'Finder could not move it to the Trash.' }); }
        await updateList((l) => { l.hidden = (l.hidden || []).filter((h) => h !== d && !h.startsWith(d + path.sep)); return l; });
        return json(res, 200, { ok: true });
      }
      const parent = untilde(body.parent || ''), name = String(body.name || '').trim();
      if (!insideLocations(list, parent)) return json(res, 400, { error: 'New folders go inside one of your locations.' });
      if (badName(name)) return json(res, 400, { error: 'Use a name without / or : that doesn\'t start with a dot.' });
      const d = path.join(parent, name);
      if (fs.existsSync(d)) return json(res, 409, { error: `${tilde(d)} exists already.` });
      await fsp.mkdir(d);
      return json(res, 200, { ok: true, path: d });
    }
    case 'locations': {
      if (parts[1] === 'suggest') return json(res, 200, { suggestions: (await suggestLocations(list)).map((s) => ({ ...s, display: tilde(s.path), found: s.found.map(tilde) })) });
      const dir = untilde(body.path || '');
      if (parts[1] === 'scan') {
        const found = await scan(dir, { depth: 4 });
        let p = null; const ports = [];
        const tmp = { ...list, projects: [...list.projects] };
        for (const f of found) {
          const have = list.projects.find((x) => x.path === f.path);
          if (have) { ports.push(have.port); continue; }
          p = await nextPort(tmp); tmp.projects.push({ port: p }); ports.push(p);
        }
        return json(res, 200, { path: dir, display: tilde(dir), found: found.map((f, i) => ({ ...f, display: tilde(f.path), rel: path.relative(dir, f.path), port: ports[i], added: list.projects.some((x) => x.path === f.path) })) });
      }
      if (parts[1] === 'remove') { await removeLocation(dir); return json(res, 200, { ok: true }); }
      await addLocation(dir);
      for (const f of body.add || []) { try { await addProject(untilde(f)); } catch {} }
      return json(res, 200, { ok: true, path: dir });
    }
    case 'projects': {
      if (parts[1] === 'add') {
        const dirs = (body.paths || [body.path]).filter(Boolean).map(untilde);
        const added = [];
        for (const d of dirs) { try { added.push((await addProject(d)).id); await ensureLocationFor(d); } catch (e) { return json(res, 400, { error: e.message }); } }
        return json(res, 200, { ok: true, added });
      }
      break;
    }
    case 'design-systems': {
      try {
        if (parts[1] === 'remove') { await removeSystem(String(body.id || '')); return json(res, 200, { ok: true }); }
        return json(res, 200, { ok: true, system: await addSystem({ name: body.name, kind: body.kind, ref: body.ref }) });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    case 'init': {
      const parent = untilde(body.parent || ''), name = String(body.name || '').trim(), stack = body.stack === 'react' ? 'react' : 'html';
      if (!insideLocations(list, parent)) return json(res, 400, { error: 'New projects go inside one of your locations.' });
      if (badName(name)) return json(res, 400, { error: 'Use a name without / or :.' });
      const dir = path.join(parent, name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'prototype');
      if (fs.existsSync(dir)) return json(res, 409, { error: `${tilde(dir)} exists already.` });
      try { execFileSync(process.execPath, [CLI, 'init', dir, '--stack', stack, '--name', name], { stdio: 'ignore', timeout: 60000 }); }
      catch { return json(res, 500, { error: 'flowstage init failed.' }); }
      let connected = null;
      if (body.designSystem) {
        const system = (await readSystems()).systems.find((x) => x.id === body.designSystem);
        if (!system) return json(res, 400, { error: 'That design system is not in your list.' });
        try { connected = await connectProject(dir, system); }
        catch (e) { return json(res, 500, { error: `The project was created, but connecting ${system.name} failed: ${String(e.stderr || e.message).split('\n')[0]}` }); }
      }
      const p = await addProject(dir);
      return json(res, 200, { ok: true, id: p.id, ...(connected && { copied: connected.copied.length }) });
    }
  }
  return json(res, 404, { error: 'Not found.' });
}

export async function homeServer({ port = HOME_PORT, checkManifest, cloud = cloudImporter(), references=publicReferences(), saveFigma=connectToken } = {}) {
  const uploads = figUploads();
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      // Only this page may call the API: the Host must be this machine (no DNS rebinding), and a cross-site page can't post.
      const hostOk = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
      if(hostOk && req.method==='GET' && url.pathname==='/figma/plugin.zip') {
        const archive=await figmaPackage();
        res.writeHead(200,{'Content-Type':'application/zip','Cache-Control':'no-store',
          'Content-Disposition':'attachment; filename="Flowstage-Figma.zip"','Content-Length':archive.length});
        return res.end(archive);
      }
      if(hostOk && req.method==='GET' && url.pathname==='/figma/callback') {
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Referrer-Policy','no-referrer');
        try {
          await auth.finish(url.searchParams);
          res.end('Connected to Figma. Close this tab and return to Flowstage.');
        } catch { res.writeHead(400); res.end('Figma connection failed. Return to Home and try again.'); }
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        const origin = req.headers.origin;
        const sameOrigin = !origin || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) && origin.endsWith(':' + server.address().port);
        // The file itself, not JSON. A page elsewhere can't send this type without asking first, and is refused.
        if (hostOk && sameOrigin && req.method==='POST' && url.pathname==='/api/design/fig' && req.headers['content-type']==='application/octet-stream') {
          res.setHeader('Cache-Control','no-store');
          try { return json(res,200,await uploads.receive(req,url.searchParams.get('name'))); }
          catch(error) { return json(res,400,{error:error.message}); }
        }
        if (!hostOk || !sameOrigin || (req.method === 'POST' && !/application\/json/.test(req.headers['content-type'] || ''))) return json(res, 403, { error: 'Forbidden.' });
        if (req.method==='POST' && url.pathname.startsWith('/api/design/')) {
          res.setHeader('Cache-Control','no-store');
          try {
            const body=await readJson(req);
            switch(url.pathname) {
              case '/api/design/cover': return json(res,200,await references.preview(body.url));
              case '/api/design/reference': {
                const dir=await references.create(body,(await readList()).locations);
                return json(res,200,{id:(await addProject(dir)).id});
              }
              case '/api/design/status': return json(res,200,await auth.status());
              case '/api/design/token': {
                await saveFigma(body.token,figmaImportInput(body.url).file);
                return json(res,200,await auth.status());
              }
              case '/api/design/connect': return json(res,200,auth.start());
              case '/api/design/preview': return json(res,200,await cloud.preview(body.url));
              case '/api/design/create': {
                const {dir,...result}=await cloud.create(body,(await readList()).locations);
                return json(res,200,{id:(await addProject(dir)).id,...result});
              }
              case '/api/design/fig-create': {
                const {dir,...result}=await uploads.create(body,(await readList()).locations);
                return json(res,200,{id:(await addProject(dir)).id,...result});
              }
              default: return json(res,404,{error:'Unknown design action.'});
            }
          } catch(error) { return json(res,400,{error:error.message}); }
        }
        if (req.method==='POST' && url.pathname==='/api/figma-link') {
          const {key}=await readJson(req);
          if(!/^[a-f0-9]{48}$/.test(key)) return json(res,400,{error:'Invalid import session.'});
          const link=issue({project:'home',key});
          if(!link.resumed) return json(res,409,{error:'This import is already open.'});
          return json(res,200,{ok:true});
        }
        if (req.method==='POST' && url.pathname==='/api/figma-create') {
          req.setEncoding('utf8');
          const input=JSON.parse(await readBody(req,129*1024*1024));
          const dir=await createFromPlugin(input,(await readList()).locations);
          const project=await addProject(dir);
          const pairing=crypto.randomBytes(24).toString('hex');
          await startProject(project,{port:project.port,pairing});
          return json(res,200,{id:project.id,port:project.port,pairing});
        }
        return await api(req, res, url, server.address().port, checkManifest);
      }
      if (!hostOk) { res.writeHead(403); return res.end(); }
      const file = url.pathname === '/figma-wire.js' ? path.join(ROOT,'host','figma-wire.js') : url.pathname === '/flowstage.svg' ? LOGO
        : path.join(UI, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^([/\\])+/, ''));
      if (url.pathname !== '/figma-wire.js' && file !== LOGO && !file.startsWith(UI)) { res.writeHead(403); return res.end(); }
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      fs.createReadStream(file).pipe(res);
    } catch (e) { try { json(res, 500, { error: e.message }); } catch {} }
  });
  let auth;
  const issue=attachFigmaLink(server,{id:'home',name:'Flowstage Home'});
  if (port && await answersOnIPv6(port)) throw Object.assign(new Error(`Port ${port} is taken.`), { code: 'EADDRINUSE' });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  auth=figmaAuthorization(server.address().port);
  return server;
}

// ---------- commands ----------
export async function homeCmd(args, { c, checkManifest }) {
  const list = await readList();
  const port = Number(args.port || list.homePort || HOME_PORT);
  // One home per computer: if it's up, just say where.
  if (await isHome(port)) { console.log(`Flowstage home is already running: ${c.cyan(`http://localhost:${port}`)}`); if (args.open) open(`http://localhost:${port}`); return; }
  let server;
  try { server = await homeServer({ port, checkManifest }); }
  catch (e) {
    if (e.code !== 'EADDRINUSE' || args.port) throw e.code === 'EADDRINUSE' ? new Error(`Port ${port} is taken by something else. Run flowstage home --port <another>.`) : e;
    // Its usual port is taken by something else: take the next free one and remember it (switchers find it there).
    const alt = await nextPort(list, { from: port + 1 });
    console.log(c.yellow(`  :${port} is taken by something else; home moves to :${alt}.`));
    server = await homeServer({ port: alt, checkManifest });
    await updateList((l) => { l.homePort = alt; return l; });
  }
  const at = server.address().port;
  writeHomeFile(at);
  const st = await state();
  console.log(`\n  ${c.bold('Flowstage')} · projects  ${c.cyan(`http://localhost:${at}`)}`);
  console.log(c.dim(`  ${st.projects.length} project${st.projects.length === 1 ? '' : 's'} · ${st.projects.filter((p) => p.running).length} running · locations: ${st.locations.map(tilde).join(', ') || 'none yet'}\n`));
  if (args.open) open(`http://localhost:${at}`);
}
const homeFile = () => path.join(homeDir(), 'home.json');
/** Is Flowstage home answering on this port? (Not just anything: a dev server on the port answers too.) */
export async function isHome(port) {
  try {
    const r = await fetch(`http://localhost:${port}/api/state`, { signal: AbortSignal.timeout(1000), headers: { origin: `http://localhost:${port}` } });
    if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) return false;
    const o = await r.json();
    return !!(o && o.home && Array.isArray(o.projects)) && o.home.list === homeDir(); // this computer user's list, not someone else's home
  } catch { return false; }
}
function writeHomeFile(port) {
  fs.mkdirSync(homeDir(), { recursive: true });
  fs.writeFileSync(homeFile(), JSON.stringify({ port, pid: process.pid }) + '\n');
  process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(homeFile(), 'utf8')).pid === process.pid) fs.unlinkSync(homeFile()); } catch {} });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
}
export function open(u) { try { execFileSync(isMac ? 'open' : 'xdg-open', [u], { stdio: 'ignore' }); } catch {} }

/** The home's address, starting it in the background when it isn't running (the project switcher's "All projects"). */
export async function startHome() {
  const port = (await readList()).homePort || HOME_PORT;
  if (await isHome(port)) return `http://localhost:${port}/`;
  // Not running: start it (it moves to a free port, and saves it, when its port is taken by something else).
  await fsp.mkdir(logDir(), { recursive: true });
  const fd = fs.openSync(path.join(logDir(), 'home.log'), 'w');
  const child = spawn(process.execPath, [CLI, 'home'], { detached: true, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  child.unref();
  for (let i = 0; i < 50; i++) {
    const now = (await readList()).homePort || HOME_PORT;
    if (await isHome(now)) return `http://localhost:${now}/`;
    await new Promise((r) => setTimeout(r, 150));
  }
  let why = '';
  try { why = fs.readFileSync(path.join(logDir(), 'home.log'), 'utf8').replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').pop(); } catch {}
  throw new Error(`flowstage home did not start${why ? `: ${why}` : ''}. Run flowstage home in a terminal to see why.`);
}

/** For a project's own host: the other projects, for its switcher. */
export async function projectsApi(currentDir) {
  const list = await readList();
  const all = await Promise.all(list.projects.map(statusOf));
  const cur = path.resolve(currentDir);
  return {
    home: `http://localhost:${list.homePort || HOME_PORT}/`,
    current: all.find((p) => p.path === cur)?.id || null,
    projects: all.filter((p) => !p.missing)
      .sort((a, b) => String(b.opened || '').localeCompare(String(a.opened || '')))
      .slice(0, 12)
      .map((p) => ({ id: p.id, name: p.name, port: p.livePort || p.port, running: p.running, display: p.display, logo: p.logo && /^(<svg|data:|https?:)/.test(p.logo) ? p.logo : p.logo && p.logo.length <= 3 ? p.logo : null, hasLogoFile: !!(p.logo && !/^(<|data:|https?:)/.test(p.logo) && p.logo.length > 3) })),
  };
}

export async function projectsCmd(args, { c }) {
  const st = await state();
  if (args.json) { console.log(JSON.stringify(st.projects.map((p) => ({ id: p.id, name: p.name, path: p.path, port: p.port, running: p.running, livePort: p.livePort || null, hosting: !!p.hosting, missing: !!p.missing, comments: p.comments || 0, tasks: p.tasks || 0, published: p.published || [] })), null, 2)); return; }
  if (!st.projects.length) { console.log(`No projects yet. ${c.bold('flowstage scan ~/Projects --add')} finds them, or run ${c.bold('flowstage dev')} in one.`); return; }
  for (const p of st.projects.sort((a, b) => a.port - b.port)) {
    const status = p.missing ? c.yellow('missing') : p.running ? c.green(`running :${p.livePort}`) + (p.hosting ? c.cyan(' hosted') : '') : c.dim('stopped');
    console.log(`  ${c.bold(':' + p.port)}  ${(p.name || '').padEnd(24)} ${status.padEnd(28)} ${c.dim(p.display)}${p.tasks ? c.magenta(`  ${p.tasks} task${p.tasks === 1 ? '' : 's'}`) : ''}`);
  }
  console.log(c.dim(`\n  flowstage home  opens them all in the browser`));
}

export async function addCmd(args, { c }) {
  const dir = path.resolve(args._[1] || '.');
  const p = await addProject(dir);
  console.log(`${c.green('✓')} ${tilde(dir)} · port :${p.port}`);
}

export async function scanCmd(args, { c }) {
  const dir = untilde(args._[1] || defaultLocations()[0] || '.');
  const found = await scan(dir, { depth: Number(args.depth || 4) });
  if (!found.length) { console.log(`No ${MANIFEST} under ${tilde(dir)}.`); return; }
  const list = await readList();
  for (const f of found) {
    const have = list.projects.find((x) => x.path === f.path);
    if (args.add && !have) { const p = await addProject(f.path); console.log(`  ${c.green('+')} :${p.port}  ${f.name.padEnd(24)} ${c.dim(tilde(f.path))}`); }
    else console.log(`  ${have ? c.dim(':' + have.port) : c.yellow('new ')}  ${f.name.padEnd(24)} ${c.dim(tilde(f.path))}`);
  }
  if (args.add) await addLocation(dir).catch(() => {});
  else if (found.some((f) => !list.projects.some((x) => x.path === f.path))) console.log(c.dim(`\n  Add them: flowstage scan ${tilde(dir)} --add`));
}

export async function removeCmd(args, { c }) {
  const gone = await removeProject(args._[1] || '.');
  if (!gone) throw new Error('Not on the list.');
  console.log(`${c.green('✓')} removed ${tilde(gone.path)} from the list (nothing on disk changed)`);
}
