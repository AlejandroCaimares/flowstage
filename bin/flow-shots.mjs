// Pictures of user flows for the Canvas: a flow is played once (host route #/capture?flow=) and each step photographed.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { connect, sameClock, sleep } from './cdp.mjs';
import { flowSteps } from '../host/flow-board-core.js';

const RUNS = 2; // flows played at once
const SMALL = 0.3; // the small picture's scale, for a Canvas seen from afar

/** launch() → a running browser from launchChrome. onIdle() runs when no flow is being played. */
export function createFlowShooter({ launch, hostUrl, cacheDir, timeout = 60000, onIdle = () => {} }) {
  const jobs = new Map(); // key -> { done: Map<n, result>, waiting: Set<fn>, promise }
  let queue = [], running = 0, generation = 0;

  const keyOf = (flow, manifest, theme, tweaks) => crypto.createHash('sha1')
    .update(JSON.stringify({ v: 1, flow, start: manifest.app?.start, theme, tweaks })).digest('hex').slice(0, 20);
  const fileOf = (id, key, n) => path.join(cacheDir, `flow-${String(id).replace(/[^\w-]/g, '_')}-${n}-${key}.png`);
  const infoOf = (file) => file.replace(/\.png$/, '.json');
  const smallOf = (file) => file.replace(/\.png$/, '.small.png');

  async function play({ flow, manifest, theme, tweaks, key, version }, tell) {
    const b = await launch();
    // A profile of its own: devices of one flow share the app's storage and channels, and two flows must not.
    const root = await connect((await (await fetch(`http://127.0.0.1:${b.port}/json/version`)).json()).webSocketDebuggerUrl);
    let context, page;
    try {
      context = (await root.send('Target.createBrowserContext')).result?.browserContextId;
      const made = context && await root.send('Target.createTarget', { url: 'about:blank', browserContextId: context, newWindow: true, width: 1200, height: 1200 });
      const id = made?.result?.targetId;
      if (!id) throw new Error('Chrome opened no tab');
      page = await connect(`ws://127.0.0.1:${b.port}/devtools/page/${id}`);
      const { send } = page;
      const evaluate = async (expression, limit = timeout) => {
        let timer;
        const reply = await Promise.race([send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), limit); })]).finally(() => clearTimeout(timer));
        const failed = reply.error?.message || reply.result?.exceptionDetails?.exception?.description?.split('\n')[0];
        if (failed) throw new Error(failed.replace(/^Error: /, ''));
        return reply.result?.result?.value;
      };
      await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1200, deviceScaleFactor: 2, mobile: false });
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await sameClock(send);
      await send('Page.navigate', { url: `${hostUrl()}/#/capture?${new URLSearchParams({ flow: flow.id, theme, tweaks: JSON.stringify(tweaks || {}) })}` });
      let stage;
      for (const until = Date.now() + timeout; ;) {
        stage = await evaluate('window.__fsFlowShots?.ready ? { error: __fsFlowShots.error, rects: __fsFlowShots.rects, w: __fsFlowShots.w, h: __fsFlowShots.h } : null').catch(() => null);
        if (stage) break;
        if (Date.now() > until) throw new Error('The flow did not open');
        await sleep(80);
      }
      if (stage.error) throw new Error(stage.error);
      await send('Emulation.setDeviceMetricsOverride', { width: Math.max(64, Math.ceil(stage.w)), height: Math.max(64, Math.ceil(stage.h)), deviceScaleFactor: 2, mobile: false });
      await fsp.mkdir(cacheDir, { recursive: true });

      const shoot = async (rect, scale) => {
        const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h, scale } });
        if (!shot.result?.data) throw new Error(shot.error?.message || 'Chrome returned no screenshot');
        return shot.result.data;
      };
      const shown = new Map(flowSteps(flow, manifest).map((entry) => [entry.n, entry.surface.id]));
      for (let n = 0; n <= flow.steps.length; n++) {
        const info = n ? await evaluate(`__fsFlowShots.step(${n})`) : { spot: null };
        if (version !== generation) throw new Error('Canvas pictures were cleared');
        if (!shown.has(n)) continue;
        const rect = stage.rects[shown.get(n)];
        await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))).then(() => true)');
        // Two shots that disagree mean a late paint, as for screens.
        let data = await shoot(rect, 1);
        for (let i = 0; i < 2; i++) {
          const again = await shoot(rect, 1);
          if (again === data) break;
          data = again;
        }
        const small = await shoot(rect, SMALL), look = await evaluate(`__fsFlowShots.look(${JSON.stringify(shown.get(n))})`).catch(() => null) || undefined;
        const file = fileOf(flow.id, key, n), part = `${file}.${crypto.randomUUID()}`;
        await fsp.writeFile(smallOf(file), Buffer.from(small, 'base64'));
        await fsp.writeFile(infoOf(file), JSON.stringify({ spot: info.spot, look }));
        await fsp.writeFile(part, Buffer.from(data, 'base64'));
        if (version !== generation) { await fsp.rm(part, { force: true }); throw new Error('Canvas pictures were cleared'); }
        fs.renameSync(part, file); // last: its presence means the entry is complete
        tell(n, { file, small: smallOf(file), spot: info.spot, look });
      }
    } finally {
      page?.close();
      if (context) await root.send('Target.disposeBrowserContext', { browserContextId: context });
      root.close();
    }
  }

  function pump() {
    while (running < RUNS && queue.length) {
      const job = queue.shift();
      running++;
      job.started = true;
      play(job, (n, result) => { job.done.set(n, result); for (const tell of job.waiting) tell(n, result); })
        .then(() => job.resolve(), job.reject)
        .finally(() => { running--; if (jobs.get(job.key) === job) jobs.delete(job.key); pump(); if (!running) onIdle(); });
    }
  }

  async function cached(flow, manifest, key) {
    const found = new Map();
    for (const { n } of flowSteps(flow, manifest)) {
      const file = fileOf(flow.id, key, n);
      if (!fs.existsSync(file)) return null;
      const info = await fsp.readFile(infoOf(file), 'utf8').then(JSON.parse).catch(() => ({}));
      found.set(n, { file, small: smallOf(file), spot: info.spot || null, look: info.look });
    }
    return found;
  }

  /**
   * Every step's picture. tell(n, { file, small, spot }) runs as each is ready; rejects when a step cannot be played
   * (steps told before that are good).
   */
  async function flow(flow, manifest, theme, tweaks, tell, signal) {
    const key = keyOf(flow, manifest, theme, tweaks);
    const hit = await cached(flow, manifest, key);
    if (signal?.aborted) return;
    if (hit) { for (const [n, result] of hit) tell(n, result); return; }
    let job = jobs.get(key);
    if (!job) {
      job = { flow, manifest, theme, tweaks, key, version: generation, done: new Map(), waiting: new Set() };
      job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
      job.promise.catch(() => {});
      jobs.set(key, job);
      queue.push(job);
    }
    for (const [n, result] of job.done) tell(n, result);
    job.waiting.add(tell);
    let leave;
    const left = new Promise((resolve) => { leave = resolve; });
    signal?.addEventListener('abort', leave, { once: true });
    pump();
    try { await Promise.race([job.promise, left]); }
    finally {
      job.waiting.delete(tell);
      signal?.removeEventListener('abort', leave);
      // Nobody is waiting for it any more, and it has not begun.
      if (!job.waiting.size && !job.started) { queue = queue.filter((other) => other !== job); jobs.delete(key); }
    }
  }

  return {
    flow,
    /** The file for one step, if it has been taken. */
    file(flow, manifest, theme, tweaks, n, small) {
      const file = fileOf(flow.id, keyOf(flow, manifest, theme, tweaks), n);
      return fs.existsSync(file) ? (small ? smallOf(file) : file) : null;
    },
    busy: () => running > 0 || queue.length > 0,
    /** The app changed: whatever is being played shows the old one. */
    clear() {
      generation++;
      for (const job of queue) job.reject(new Error('Canvas pictures were cleared'));
      queue = [];
      jobs.clear();
    },
  };
}
