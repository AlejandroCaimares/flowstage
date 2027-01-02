// flowstage video <flow-id> [dir]: record a flow from flowstage.json as a video file, headless.
// Chrome's screencast sends a frame each time the page changes (with its time); ffmpeg turns the frames into a video
// where every frame lasts until the next one, so the holds between steps keep their real length.
// The pure parts (options, concat list, chapters, ffmpeg discovery) are in video.mjs.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findChrome, BROWSER_NAMES } from './browsers.mjs';
import { ownPort } from './net.mjs';
import { launchChrome, firstPage, connect, sleep } from './cdp.mjs';
import { backgroundTextColor, parseBackground } from '../host/present-background-core.js';
import {
  videoOptions, findFlow, flowLines, findFfmpeg, ffmpegHint, concatList, frameDurations, chaptersMeta, encodeArgs,
  playerHtml, fmtDuration, safeName, PRIVACY, GIF_WARN_BYTES,
} from './video.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'flowstage.mjs');
const MANIFEST = 'flowstage.json';
const CARD_MS = 2000;
const TAIL_MS = 1200;
const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');
export const mb = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** A failed step: the recording stops and nothing is written. */
class FlowFailed extends Error {}

/**
 * A Flowstage server of its own for the project: localhost only, a free port, no projects list, no server.json
 * (so a dev server you have running keeps its place), no cover picture. Resolves { url, stop() }.
 */
export async function startServer(dir, { verbose } = {}) {
  const env = { ...process.env, FLOWSTAGE_NO_REGISTRY: '1', FLOWSTAGE_NO_WELCOME: '1', FLOWSTAGE_ISOLATED: '1' };
  delete env.FLOWSTAGE_PORT;
  const port = await ownPort(); // never a low one: Chrome refuses to open some of those, such as 5060
  const group = process.platform !== 'win32'; // its own process group, so stopping it stops the app it started too
  const child = spawn(process.execPath, [CLI, 'dev', dir, '--port', String(port), '--no-cover'], { env, detached: group, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    const kill = (sig) => { try { if (group) process.kill(-child.pid, sig); else child.kill(sig); } catch {} };
    kill('SIGTERM');
    if (await Promise.race([gone.then(() => true), sleep(4000).then(() => false)])) return;
    kill('SIGKILL');
    await Promise.race([gone, sleep(2000)]);
  };
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The Flowstage server did not start in 3 minutes.\n${log.slice(-2000)}`)), 180000);
    const onData = (d) => {
      const s = stripAnsi(d);
      log += s;
      if (verbose) process.stdout.write(s.replace(/^/gm, '  server │ '));
      const m = /Flowstage\s+(http:\/\/localhost:\d+)/.exec(log);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`The Flowstage server stopped (${code}).\n${log.slice(-2000)}`)); });
  }).catch(async (e) => { await stop(); throw e; });
  return { url, stop };
}

/** The opening card and a style that hides the present controls; built in the page so the screencast films it. */
function overlayScript({ card, project, flow, background }) {
  const plain = (s) => String(s || '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const surfaces = (flow.surfaces || []).map((s) => s.label || s.id).filter(Boolean);
  const meta = [`${flow.steps.length} step${flow.steps.length === 1 ? '' : 's'}`, surfaces.length > 1 ? surfaces.join(' · ') : null].filter(Boolean).join('  ·  ');
  const data = JSON.stringify({ card, ink: backgroundTextColor(background), project: plain(project), title: plain(flow.title || flow.id), blurb: plain(flow.blurb), meta });
  return `(() => {
    const D = ${data};
    if (!document.getElementById('fs-rec-style')) {
      const st = document.createElement('style');
      st.id = 'fs-rec-style';
      st.textContent = \`.present-hint, .present-hud, .fs-player, .fs-toast { display: none !important; }
        .fs-rec-card { position: fixed; inset: 0; z-index: 100000; display: grid; place-items: center; background: var(--present-background, var(--present-bg-dark)); transition: opacity .45s ease; }
        .fs-rec-card.out { opacity: 0; }
        .fs-rec-card .in { max-width: min(78vw, 1100px); display: flex; flex-direction: column; gap: min(1.6vw, 22px); }
        .fs-rec-card .proj { display: flex; align-items: center; gap: 12px; opacity: .76; font-size: min(1.5vw, 22px); font-weight: 600; letter-spacing: .02em; }
        .fs-rec-card .proj img { width: min(2.6vw, 40px); height: min(2.6vw, 40px); border-radius: 9px; object-fit: contain; }
        .fs-rec-card h1 { margin: 0; font-size: min(4.4vw, 72px); line-height: 1.08; font-weight: 700; letter-spacing: -.02em; }
        .fs-rec-card p { margin: 0; font-size: min(1.75vw, 28px); line-height: 1.45; opacity: .88; }
        .fs-rec-card .meta { font-size: min(1.25vw, 18px); opacity: .78; font-weight: 600; font-variant-numeric: tabular-nums; }
        .fs-rec-card .rule { width: min(5vw, 72px); height: 4px; border-radius: 2px; background: var(--accent); }\`;
      document.head.append(st);
    }
    document.querySelector('.fs-rec-card')?.remove();
    if (!D.card) return true;
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const c = el('div', 'fs-rec-card'), inn = el('div', 'in'), proj = el('div', 'proj');
    c.style.color = D.ink;
    const icon = document.querySelector('link[rel=icon]')?.href;
    if (icon && !/flowstage\\.svg$/.test(icon)) { const img = el('img'); img.src = icon; img.alt = ''; proj.append(img); }
    proj.append(el('span', null, D.project));
    inn.append(proj, el('div', 'rule'), el('h1', null, D.title));
    if (D.blurb) inn.append(el('p', null, D.blurb));
    inn.append(el('div', 'meta', D.meta));
    c.append(inn);
    document.body.append(c);
    return document.fonts ? document.fonts.ready.then(() => true) : true;
  })()`;
}

const STATE = `(() => { const s = window.__fsFlow; return s ? { id: s.id, ready: s.ready, playing: s.playing, ended: s.ended, done: s.done, busy: s.busy, total: s.total, error: s.error, starts: s.starts } : null; })()`;

/** Record one flow into frames (JPEG files in tmp). Throws FlowFailed when a step fails. */
async function recordFlow(page, { base, flow, project, opts, tmp, c }) {
  const { send, on, evaluate } = page;
  const frames = [];
  let recording = false;
  const problems = [];
  on('Page.screencastFrame', (p) => {
    send('Page.screencastFrameAck', { sessionId: p.sessionId }); // unacknowledged frames stop the stream
    if (!recording) return;
    const file = path.join(tmp, `f${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(p.data, 'base64'));
    frames.push({ file, t: p.metadata.timestamp });
  });
  on('Runtime.exceptionThrown', (p) => problems.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));

  const q = new URLSearchParams({ present: '1', bg: opts.background.replace(/^#/, '') });
  if (opts.theme) q.set('theme', opts.theme);
  if (opts.iteration) q.set('iteration', String(opts.iteration));
  await send('Page.navigate', { url: `${base}/#/flow/${encodeURIComponent(flow.id)}?${q}` });

  // The player is ready once it has loaded the app in every device and gone to the start.
  let st = null;
  for (const until = Date.now() + 90000; Date.now() < until;) {
    st = await evaluate(STATE).catch(() => null);
    if (st && st.id === flow.id && st.ready) break;
    await sleep(250);
  }
  if (!st || !st.ready) throw new FlowFailed(`The flow did not load in 90 s.${problems.length ? ' ' + problems[0] : ''}`);
  if (st.error) throw new FlowFailed(`Step ${st.error.step}: ${st.error.message}`);
  await evaluate(overlayScript({ card: opts.card, project, flow, background: opts.background }));
  await sleep(700); // late fonts and images in the app

  await send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: opts.size.w, maxHeight: opts.size.h, everyNthFrame: 1 });
  recording = true;
  if (opts.card) {
    await sleep(CARD_MS);
    await evaluate(`document.querySelector('.fs-rec-card')?.classList.add('out')`);
    await sleep(500);
    await evaluate(`document.querySelector('.fs-rec-card')?.remove()`);
  } else await sleep(300);
  await evaluate('window.__fsFlow.play()');

  const total = flow.steps.length;
  const limitMs = Math.max(180000, total * 30000), limit = Date.now() + limitMs;
  let started = false, last = -1;
  for (;;) {
    await sleep(200);
    st = await evaluate(STATE).catch(() => null);
    if (!st) throw new FlowFailed('The page stopped answering.');
    if (st.error) throw new FlowFailed(`Step ${st.error.step}: ${st.error.message}`);
    if (st.playing) started = true;
    const at = st.busy >= 0 ? st.busy + 1 : st.done;
    if (at !== last && process.stdout.isTTY) { last = at; process.stdout.write(c.dim(`\r  recording ${flow.id}: step ${at}/${total}   `)); }
    if (st.ended && started) break;
    if (started && !st.playing && !st.ended) throw new FlowFailed(`Playback stopped at step ${st.done} of ${total}.`);
    if (Date.now() > limit) throw new FlowFailed(`The flow did not finish in ${Math.round(limitMs / 60000)} min (stuck at step ${at}).`);
  }
  if (process.stdout.isTTY) process.stdout.write('\r' + ' '.repeat(60) + '\r');
  await sleep(TAIL_MS); // the finger fades, the last step stays a moment
  const end = Date.now() / 1000;
  recording = false;
  await send('Page.stopScreencast');
  if (!frames.length) throw new FlowFailed('Chrome sent no frames.');
  return { frames, end, starts: st.starts || [] };
}

const run = (file, args) => new Promise((resolve, reject) => execFile(file, args, { maxBuffer: 32e6 }, (e, stdout, stderr) => (e ? reject(new Error(String(stderr || e.message).trim())) : resolve(stdout))));

/** Turn the frames into the output file (ffmpeg), or into a folder with a player page (no ffmpeg). */
async function writeOutput(rec, { flow, project, opts, out, ffmpeg, tmp }) {
  const { frames, end, starts } = rec;
  const t0 = frames[0].t;
  const duration = (end - t0) / opts.speed;
  if (!ffmpeg) {
    const folder = out.replace(/\.(mp4|webm|gif)$/i, '') + '-frames';
    await fsp.rm(folder, { recursive: true, force: true });
    await fsp.mkdir(path.join(folder, 'frames'), { recursive: true });
    const d = frameDurations(frames, end, opts.speed);
    const list = [];
    for (const [i, f] of frames.entries()) {
      const name = path.basename(f.file);
      await fsp.rename(f.file, path.join(folder, 'frames', name)).catch(() => fsp.copyFile(f.file, path.join(folder, 'frames', name)));
      list.push({ name, ms: d[i] * 1000 });
    }
    const chapters = flow.steps.map((s, i) => (typeof starts[i] === 'number' ? { ms: Math.max(0, Math.round((starts[i] - t0 * 1000) / opts.speed)), title: s.title || `Step ${i + 1}` } : null)).filter(Boolean);
    await fsp.writeFile(path.join(folder, 'index.html'), playerHtml({ title: `${project}: ${flow.title || flow.id}`, frames: list, chapters, size: opts.size }));
    return { file: path.join(folder, 'index.html'), duration, size: await dirSize(folder), chapters: chapters.length, folder: true };
  }
  const list = path.join(tmp, 'list.txt');
  await fsp.writeFile(list, concatList(frames, end, opts.speed));
  let meta = null, chapters = 0;
  if (opts.format === 'mp4') {
    meta = path.join(tmp, 'chapters.txt');
    const text = chaptersMeta({ title: `${project}: ${flow.title || flow.id}`, intro: flow.title || flow.id, steps: flow.steps, starts, t0, end, speed: opts.speed });
    chapters = (text.match(/\[CHAPTER\]/g) || []).length;
    await fsp.writeFile(meta, text);
  }
  await fsp.mkdir(path.dirname(out), { recursive: true });
  const part = out + '.part.' + opts.format; // written whole, then renamed: a failed encode leaves no file
  try {
    await run(ffmpeg, encodeArgs({ format: opts.format, list, out: part, meta, duration }));
    await fsp.rename(part, out);
  } catch (e) { await fsp.rm(part, { force: true }); throw new Error(`ffmpeg failed: ${e.message}`); }
  return { file: out, duration, size: (await fsp.stat(out)).size, chapters };
}

export async function dirSize(d) {
  let n = 0;
  for (const e of await fsp.readdir(d, { withFileTypes: true })) n += e.isDirectory() ? await dirSize(path.join(d, e.name)) : (await fsp.stat(path.join(d, e.name))).size;
  return n;
}

export async function videoCmd(args, { c, readManifest }) {
  const opts = videoOptions(args, { isProject: (p) => fs.existsSync(path.join(p, MANIFEST)) });
  let base = null, manifest;
  if (opts.port) {
    base = `http://localhost:${opts.port}`;
    try { manifest = await (await fetch(base + '/__fs/manifest', { signal: AbortSignal.timeout(3000) })).json(); }
    catch { throw new Error(`No Flowstage server answers at ${base}. Start one (flowstage dev) or leave out --port.`); }
    if (manifest.__error) throw new Error(manifest.__error);
  } else {
    if (!fs.existsSync(path.join(opts.dir, MANIFEST))) throw new Error(`No ${MANIFEST} in ${opts.dir}.`);
    manifest = await readManifest(opts.dir);
  }
  opts.background ??= parseBackground(manifest.present?.background) || 'dark';
  const project = manifest.name || path.basename(opts.dir);
  let flows;
  if (opts.all) flows = manifest.flows || [];
  else {
    const f = opts.flowId && findFlow(manifest, opts.flowId);
    if (!f) {
      console.error(opts.flowId ? c.red(`No flow "${opts.flowId}" in ${project}.`) : c.red('Which flow? flowstage video <flow-id> [dir]'));
      console.error(`Flows in ${project}:\n${flowLines(manifest).join('\n')}`);
      process.exit(1);
    }
    flows = [f];
  }
  if (!flows.length) { console.error(c.red(`No flows in ${project}.`)); process.exit(1); }
  for (const f of flows) if (!(f.steps || []).length) throw new Error(`The flow "${f.id}" has no steps.`);
  if (opts.iteration && !(manifest.screens || []).some((sc) => sc.variant === opts.iteration)) {
    throw new Error(`--iteration ${opts.iteration}: ${project} has no screen for that variant.`);
  }
  if (opts.theme && manifest.themes && !manifest.themes.includes(opts.theme)) throw new Error(`--theme ${opts.theme}: ${project} has the themes ${manifest.themes.join(', ')}.`);

  const chrome = findChrome();
  if (!chrome) throw new Error(`No ${BROWSER_NAMES} found; install one, set CHROME_PATH, or run flowstage setup-browser.`);
  const ffmpeg = args['no-ffmpeg'] ? null : findFfmpeg(); // --no-ffmpeg: the frames and player page even with ffmpeg here
  if (!ffmpeg && !args['no-ffmpeg']) {
    console.log(c.yellow('ffmpeg is not installed, so no video file can be made.') + ` Install it: ${c.bold(ffmpegHint())}`);
    console.log(c.dim('  Recording anyway: you get a folder of frames with an index.html that plays them back (opens offline in any browser).'));
  }
  if (opts.size.w > 1920) console.log(c.yellow('  warn ') + `${opts.size.w}x${opts.size.h} is above 1920 wide: the screencast may drop frames and the motion can stutter.`);

  let server = null, browser = null, tmpRoot = null, root = null, page = null;
  const cleanup = async () => {
    page?.close(); root?.close();
    await Promise.all([browser?.close(), server?.stop()]);
    if (tmpRoot) await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  };
  const onSignal = () => { cleanup().finally(() => process.exit(130)); };
  process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
  const made = [], failed = [];
  try {
    if (!base) {
      console.log(c.dim(`  starting a Flowstage server for ${project}…`));
      server = await startServer(opts.dir, { verbose: !!args.verbose });
      base = server.url;
    }
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-video-'));
    browser = await launchChrome(chrome, { size: opts.size, prefix: 'flowstage-video-chrome-' });
    if (flows.length > 1) {
      const version = await (await fetch(`http://127.0.0.1:${browser.port}/json/version`)).json();
      root = await connect(version.webSocketDebuggerUrl);
    }
    // Each flow plays in a fresh incognito-like context: what one flow saved in the app (localStorage) can't change the next.
    const newPage = async () => {
      // A single flow already has a fresh browser profile. Only --all needs separate contexts.
      let ctxId, wsUrl;
      if (root) {
        const context = await root.send('Target.createBrowserContext');
        if (context.error) throw new Error(context.error.message);
        ctxId = context.result.browserContextId;
        const target = await root.send('Target.createTarget', { url: 'about:blank', browserContextId: ctxId });
        if (target.error) throw new Error(target.error.message);
        wsUrl = `ws://127.0.0.1:${browser.port}/devtools/page/${target.result.targetId}`;
      } else {
        wsUrl = (await firstPage(browser.port)).webSocketDebuggerUrl;
      }
      const p = await connect(wsUrl);
      await p.send('Page.enable'); await p.send('Runtime.enable');
      await p.send('Emulation.setDeviceMetricsOverride', { width: opts.size.w, height: opts.size.h, deviceScaleFactor: 1, mobile: false });
      p.dispose = async () => { p.close(); if (ctxId) await root.send('Target.disposeBrowserContext', { browserContextId: ctxId }); };
      return p;
    };
    for (const flow of flows) {
      const out = opts.all ? path.join(opts.out, `${safeName(flow.id)}.${opts.format}`) : opts.out;
      const tmp = path.join(tmpRoot, safeName(flow.id));
      await fsp.mkdir(tmp, { recursive: true });
      console.log(`  ${c.bold(flow.title || flow.id)} ${c.dim(`(${flow.id}, ${flow.steps.length} steps)`)}`);
      let rec;
      page = await newPage();
      try { rec = await recordFlow(page, { base, flow, project, opts, tmp, c }); }
      catch (e) {
        if (process.stdout.isTTY) process.stdout.write('\r' + ' '.repeat(60) + '\r');
        if (!(e instanceof FlowFailed)) throw e;
        console.error(c.red(`  ✗ ${flow.id}: ${e.message}`) + c.dim('  (nothing written)'));
        failed.push(flow.id);
        continue;
      } finally { await page.dispose(); page = null; }
      const r = await writeOutput(rec, { flow, project, opts, out, ffmpeg, tmp });
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      made.push(r);
      console.log(`  ${c.green('✓')} ${r.file}`);
      console.log(c.dim(`    ${fmtDuration(r.duration)} · ${mb(r.size)} · ${rec.frames.length} frames${r.chapters ? ` · ${r.chapters} chapters` : ''}${opts.speed !== 1 ? ` · ${opts.speed}× speed` : ''}`));
      if (opts.format === 'gif' && !r.folder && r.size > GIF_WARN_BYTES) console.log(c.yellow('    warn ') + `The GIF is ${mb(r.size)}: many chats and trackers refuse files over 15 MB. Try --speed 2, a smaller --size, or --format mp4.`);
    }
  } finally {
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    await cleanup();
  }
  if (made.length) console.log(`\n  ${PRIVACY}\n`);
  if (failed.length) process.exit(1);
}
