// Canvas pictures: one headless Chrome photographs each screen (host route #/capture) and caches the PNG.
// For apps that are heavy to keep live by the dozen (Compose/Flutter canvas renderers, big SPAs):
// the canvas shows pictures and pans smoothly; double-click still opens the live app.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createShooter({ chrome, hostUrl, cacheDir, concurrency = 3, timeout = 60000 }) {
  let browser = null;
  let launching = null;
  const jobs = new Map(); // key -> Promise<file>
  const queue = [];
  let running = 0;

  async function launch() {
    if (browser) return browser;
    if (launching) return launching;
    launching = (async () => {
      const port = 9800 + Math.floor(Math.random() * 150);
      const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-shots-'));
      const proc = spawn(chrome, [
        '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`, 'about:blank',
      ], { stdio: 'ignore' });
      proc.on('exit', () => { if (browser && browser.proc === proc) browser = null; });
      for (let i = 0; i < 80; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch {}
        await sleep(150);
      }
      browser = { proc, port, profile };
      return browser;
    })();
    try { return await launching; } finally { launching = null; }
  }

  function stop() {
    if (!browser) return;
    try { browser.proc.kill('SIGKILL'); } catch {}
    fs.rm(browser.profile, { recursive: true, force: true }, () => {});
    browser = null;
  }

  async function capture(screenId, theme, tweaks, over, file) {
    const b = await launch();
    const url = `${hostUrl()}/#/capture?screen=${encodeURIComponent(screenId)}&theme=${encodeURIComponent(theme)}&tweaks=${encodeURIComponent(JSON.stringify(tweaks || {}))}${over ? `&over=${encodeURIComponent(JSON.stringify(over))}` : ''}`;
    const t = await (await fetch(`http://127.0.0.1:${b.port}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 2400, deviceScaleFactor: 2, mobile: false });
      await send('Page.navigate', { url });
      const until = Date.now() + timeout;
      let cap = null;
      while (Date.now() < until) {
        const r = await send('Runtime.evaluate', { expression: 'window.__fsCapture || null', returnByValue: true });
        cap = r.result?.result?.value;
        if (cap && cap.ready) break;
        await sleep(250);
      }
      if (!cap || !cap.ready) throw new Error(`timed out taking a picture of "${screenId}"`);
      if (cap.error) throw new Error(cap.error);
      const s = await send('Page.captureScreenshot', { format: 'png', clip: { x: cap.rect.x, y: cap.rect.y, width: cap.rect.w, height: cap.rect.h, scale: 1 } });
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file.replace(/\.png$/, '.json'), JSON.stringify({ rects: cap.rects || {}, targets: cap.targets || null, w: cap.rect.w, h: cap.rect.h }));
      await fsp.writeFile(file, Buffer.from(s.result.data, 'base64'));
    } finally {
      try { ws.close(); } catch {}
      fetch(`http://127.0.0.1:${b.port}/json/close/${t.id}`).catch(() => {});
    }
  }

  function pump() {
    while (running < concurrency && queue.length) {
      const job = queue.shift();
      running++;
      capture(job.id, job.theme, job.tweaks, job.over, job.file)
        .then(() => job.resolve(job.file), job.reject)
        .finally(() => { running--; pump(); });
    }
  }

  /** The PNG for a screen (taken now if it isn't cached). over: values that win over the screen's own tweaks (state grid). */
  function get(screen, theme, tweaks, over) {
    // v: what a picture's .json holds (2: it lists the screen's element names too). No over: the same key as before.
    const key = crypto.createHash('sha1').update(JSON.stringify({ v: 2, screen, theme, tweaks, over })).digest('hex').slice(0, 20);
    const file = path.join(cacheDir, `${screen.id.replace(/[^\w-]/g, '_')}-${key}.png`);
    if (fs.existsSync(file)) return Promise.resolve(file);
    if (jobs.has(key)) return jobs.get(key);
    const pr = new Promise((resolve, reject) => queue.push({ id: screen.id, theme, tweaks, over, file, resolve, reject }));
    jobs.set(key, pr);
    pr.catch(() => {}).finally(() => jobs.delete(key));
    pump();
    return pr;
  }

  /** Forget every picture (the app changed): the next request takes them again. */
  async function clear() {
    queue.length = 0;
    await fsp.rm(cacheDir, { recursive: true, force: true });
  }

  return { get, clear, stop };
}
