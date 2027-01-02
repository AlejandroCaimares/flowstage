// Headless Chrome over the DevTools protocol, shared by `flowstage shot`, `flowstage video` and canvas pictures.
// Real time only: virtual time stalls on the dev server's live-reload stream and breaks frames and network.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

// Browsers still open when this process ends. Nothing can be waited for by then, so they are ended and cleared away in one go.
const open = new Map(); // profile folder → its Chrome
process.on('exit', () => {
  for (const proc of open.values()) { try { proc.kill('SIGKILL'); } catch {} }
  for (const profile of open.keys()) {
    // Chrome's helpers outlive it for a moment, and would write the folder back. They carry its name.
    if (process.platform !== 'win32') spawnSync('pkill', ['-9', '-f', profile], { stdio: 'ignore' });
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 }); } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      if (!fs.existsSync(profile)) break;
    }
  }
});

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Start a headless Chromium with a throwaway profile. Resolves once its DevTools endpoint answers.
 * Returns { proc, port, profile, close() }; close() kills it and removes the profile (retrying while Chrome lets go of it).
 */
export async function launchChrome(chrome, { size, prefix = 'flowstage-chrome-', args = [], startTimeout = 12000 } = {}) {
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  const proc = spawn(chrome, [
    '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, ...(size ? [`--window-size=${size.w},${size.h}`] : []), ...args, 'about:blank',
  ], { stdio: 'ignore' });
  open.set(profile, proc);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    const gone = proc.exitCode !== null || proc.signalCode !== null ? Promise.resolve() : new Promise((r) => proc.once('exit', r));
    try { proc.kill('SIGKILL'); } catch {}
    // unref: once Chrome is gone, this timer must not keep a finished command waiting.
    await Promise.race([gone, new Promise((r) => setTimeout(r, 3000).unref())]);
    // Chrome's helpers can still be writing to the profile for a moment after the main process exits.
    await fsp.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).then(() => open.delete(profile), () => {});
  };
  for (let i = 0; i < Math.ceil(startTimeout / 150); i++) {
    if (proc.exitCode !== null) break;
    // Chrome picks a free port and writes it here, so two browsers started together never share one.
    const port = Number((await fsp.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0]);
    try { if (port && (await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return { proc, port, profile, close }; } catch {}
    await sleep(150);
  }
  await close();
  throw new Error('Chrome did not start');
}

/** The first page target of a launched Chrome (the about:blank it opened with). */
export async function firstPage(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(150);
  }
  throw new Error('Chrome did not open a page');
}

/**
 * A DevTools session on one target. send(method, params) resolves with the reply ({ result } or { error });
 * on(method, fn) receives events; evaluate(expr) returns the value of an expression (promises awaited).
 */
export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('Could not connect to Chrome')); });
  let id = 0;
  const waiting = new Map();
  const handlers = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
    if (m.method) for (const fn of handlers.get(m.method) || []) fn(m.params);
  };
  ws.onclose = () => { for (const r of waiting.values()) r({ error: { message: 'connection closed' } }); waiting.clear(); };
  const send = (method, params = {}) => new Promise((r) => {
    if (ws.readyState !== WebSocket.OPEN) return r({ error: { message: 'connection closed' } });
    const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  });
  const on = (method, fn) => { if (!handlers.has(method)) handlers.set(method, []); handlers.get(method).push(fn); };
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
  return { send, on, evaluate, close: () => { try { ws.close(); } catch {} } };
}

/**
 * A clock that starts at the same moment on every page, for pictures that are compared: 15 January 2027, 9:41. Without it an app
 * that shows the time looks different each time. Only in a server started with FLOWSTAGE_CLOCK=1 (bin/versions.mjs).
 * __fsLook: the page also tells what it shows (host/look.js).
 */
export const sameClock = async (send) => {
  if (process.env.FLOWSTAGE_CLOCK !== '1') return;
  await send('Page.enable'); // without it Chrome takes the script and never runs it
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { globalThis.__fsLook = true; const Real = Date, off = new Real(2027, 0, 15, 9, 41).getTime() - Real.now(), now = () => Real.now() + off;
    globalThis.Date = new Proxy(Real, { construct: (T, a, N) => Reflect.construct(T, a.length ? a : [now()], N), apply: () => new Real(now()).toString(), get: (T, k) => (k === 'now' ? now : Reflect.get(T, k)) });
    Real.prototype.constructor = globalThis.Date; })()` });
};
