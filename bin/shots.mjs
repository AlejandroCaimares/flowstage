// Canvas pictures: one headless Chrome photographs each screen (host route #/capture) and caches the PNG.
// The board uses pictures between live mounts, and exports can bake them into the copy.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { launchChrome, connect, sleep, sameClock } from './cdp.mjs';
import { SHEET } from '../host/capture-sheet-core.js';
import { createFlowShooter } from './flow-shots.mjs';
import { difference } from './version-changes.mjs';

// Blurs and glass paint several times faster on the Mac's GPU than in software. A later switch wins in Chrome.
const GPU = process.platform === 'darwin' ? ['--use-angle=metal'] : [];

// Thumbnails are drawn many to a sheet (host/capture-sheet.js), each sheet in a tab that stays open.
const SHEET_LIMIT = 40, SHEET_LIMIT_HEAVY = 4; // heavy: apps that draw themselves (WebGL, wasm)
const SHEET_TABS = Math.max(2, Math.min(6, Math.floor(os.availableParallelism() / 2)));

export function createShooter({ chrome, hostUrl, cacheDir, concurrency = 3, timeout = 60000, manifestStamp = () => '', heavy = () => false }) {
  let browser = null;
  let launching = null, launchFailure = null, idle;
  const jobs = new Map(); // key -> Promise<file>
  const queue = [];
  let running = 0, generation = 0;
  // One tab at a time is in front: two that pull at once give each other torn pictures.
  let front = Promise.resolve();
  const inFront = (take) => { const mine = front.then(take); front = mine.catch(() => {}); return mine; };
  const thumbJobs = new Map(); // key -> { screen, theme, tweaks, file, waiting: Set<fn> }
  let thumbQueue = [], sheets = 0;
  const tabs = []; // idle sheet tabs: { send, evaluate, close, browser, stamp }
  const flows = createFlowShooter({ launch: () => { clearTimeout(idle); return launch(); }, hostUrl, cacheDir, timeout, onIdle: () => rest() });
  const previous = cacheDir + '-previous'; // thumbnails from before the app last changed, shown until new ones are taken

  async function launch() {
    if (browser) return browser;
    if (launching) return launching;
    if (launchFailure && Date.now() < launchFailure.retryAt) throw launchFailure.error;
    launching = (async () => {
      const b = await launchChrome(chrome, { prefix: 'flowstage-shots-', args: GPU });
      b.proc.on('exit', () => { if (browser && browser.proc === b.proc) browser = null; });
      browser = b;
      return browser;
    })();
    try { return await launching; }
    catch (error) { launchFailure = { error, retryAt: Date.now() + 5000 }; throw error; }
    finally { launching = null; }
  }

  async function stop() {
    clearTimeout(idle);
    if (!browser && launching) await launching.catch(() => {});
    const current = browser;
    browser = null;
    for (const tab of tabs.splice(0)) tab.close();
    await current?.close();
  }

  async function capture(screenId, theme, tweaks, over, file, device, version = generation, candidate, fit) {
    const b = await launch();
    const query = new URLSearchParams({ screen: screenId, theme, tweaks: JSON.stringify(tweaks || {}) });
    if (fit) query.set('fit','1');
    if (candidate) query.set('candidate', candidate);
    if (over) query.set('over', JSON.stringify(over));
    if (device) {
      query.set('device', device);
      query.set('exact', '1');
    }
    const url = `${hostUrl()}/#/capture?${query}`;
    const t = await (await fetch(`http://127.0.0.1:${b.port}/json/new?about:blank`, { method: 'PUT' })).json();
    const { send, close } = await connect(t.webSocketDebuggerUrl);
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 2400, deviceScaleFactor: 2, mobile: false });
      // Pictures are taken in parallel tabs of one window. A tab that is not in front paints stale or tiled frames
      // (a screen drawn over and over down the picture), so each tab is told it has focus and is brought to the front to shoot.
      await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
      await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }).catch(() => {}); // Clear where a screen is.
      await sameClock(send);
      await send('Page.navigate', { url });
      const until = Date.now() + timeout;
      let cap = null;
      while (Date.now() < until) {
        const r = await send('Runtime.evaluate', { expression: 'window.__fsCapture || null', returnByValue: true });
        cap = r.result?.result?.value;
        if (cap && cap.ready) break;
        await sleep(80);
      }
      if (!cap || !cap.ready) throw new Error(`timed out taking a picture of "${screenId}"`);
      if (cap.error) throw new Error(cap.error);
      if (cap.signIn) throw Object.assign(new Error('This route needs sign-in.'), { signIn: true });
      // Chrome paints the whole window for each picture, so the window shrinks (or grows) to the screen first.
      const edge = (from, size) => Math.max(64, Math.ceil(from + size));
      await send('Emulation.setDeviceMetricsOverride', { width: edge(cap.rect.x, cap.rect.w), height: edge(cap.rect.y, cap.rect.h), deviceScaleFactor: 2, mobile: false });
      const shoot = () => inFront(async () => {
        await send('Page.bringToFront').catch(() => {});
        // Two frames after coming to the front, so the tab has painted as the visible one.
        await send('Runtime.evaluate', { expression: 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))', awaitPromise: true }).catch(() => {});
        return send('Page.captureScreenshot', { format: 'png', clip: { x: cap.rect.x, y: cap.rect.y, width: cap.rect.w, height: cap.rect.h, scale: 1 } });
      });
      // Two shots that disagree mean a glitchy paint: take it again (up to four times) and keep the last agreeing pair.
      // Something that moves, such as a spinner, is never quite the same: looking the same is enough.
      let s = await shoot();
      for (let attempt = 0; attempt < 3 && s.result?.data; attempt++) {
        const again = await shoot();
        if (again.result?.data && (again.result.data === s.result.data || !difference(Buffer.from(s.result.data, 'base64'), Buffer.from(again.result.data, 'base64')))) break;
        s = again;
      }
      if (!s.result?.data) throw new Error(s.error?.message || 'Chrome returned no screenshot');
      if (version !== generation) throw new Error('Canvas pictures were cleared');
      await fsp.mkdir(path.dirname(file), { recursive: true });
      const staging = await fsp.mkdtemp(path.join(path.dirname(file), '.shot-'));
      try {
        const png = path.join(staging, 'shot.png'), json = path.join(staging, 'shot.json');
        await fsp.writeFile(json, JSON.stringify({ rects: cap.rects || {}, targets: cap.targets || null, w: cap.rect.w, h: cap.rect.h, look: cap.look }));
        await fsp.writeFile(png, Buffer.from(s.result.data, 'base64'));
        if (version !== generation) throw new Error('Canvas pictures were cleared');
        // Publish the PNG last. Its presence means the cache entry is complete.
        fs.renameSync(json, file.replace(/\.png$/, '.json'));
        fs.renameSync(png, file);
      } finally {
        await fsp.rm(staging, { recursive: true, force: true });
      }
      return cap.rect;
    } finally {
      close();
      fetch(`http://127.0.0.1:${b.port}/json/close/${t.id}`).catch(() => {});
    }
  }

  function pump() {
    while (running < concurrency && queue.length) {
      clearTimeout(idle);
      const job = queue.shift();
      running++;
      capture(job.id, job.theme, job.tweaks, job.over, job.file, job.device, job.generation, job.candidate, job.fit)
        .then(rect => {
          if (job.fit && job.generation===generation) {
            // Reuse the measured picture when the board returns with its cached dimensions.
            const alias=picturePath(job.screen,job.theme,job.tweaks,job.over,`component-preview@${rect.w}x${rect.h}`,false).file;
            try {
              fs.linkSync(job.file.replace(/\.png$/,'.json'),alias.replace(/\.png$/,'.json'));
              fs.linkSync(job.file,alias);
            } catch (error) {
              if (error.code==='EEXIST' && !fs.existsSync(alias)) {
                try {fs.linkSync(job.file,alias);} catch {}
              }
            }
          }
          job.resolve(job.file);
        }, job.reject)
        .finally(() => {
          running--;
          pump();
          rest();
        });
    }
  }

  function rest() {
    clearTimeout(idle);
    if (!running && !sheets && !flows.busy() && browser) idle = setTimeout(stop, 30000).unref();
  }

  // ---------- thumbnails ----------
  const thumbFile = (screen, theme, tweaks) => picturePath(screen, theme, tweaks).file.replace(/\.png$/, '.webp');
  const thumbInfo = (file) => file.replace(/\.webp$/, '.thumb.json');

  async function openSheet() {
    const b = await launch();
    const stamp = manifestStamp();
    for (let tab; (tab = tabs.pop());) {
      if (tab.browser === b && tab.stamp === stamp) return tab;
      tab.close();
    }
    // Its own window: a tab behind another one paints late or not at all.
    const version = await (await fetch(`http://127.0.0.1:${b.port}/json/version`)).json();
    const root = await connect(version.webSocketDebuggerUrl);
    const made = await root.send('Target.createTarget', { url: 'about:blank', newWindow: true, width: SHEET, height: SHEET });
    root.close();
    const id = made.result?.targetId;
    if (!id) throw new Error(made.error?.message || 'Chrome opened no tab');
    const { send, evaluate, close } = await connect(`ws://127.0.0.1:${b.port}/devtools/page/${id}`);
    const tab = { send, evaluate, browser: b, stamp, close() { close(); fetch(`http://127.0.0.1:${b.port}/json/close/${id}`).catch(() => {}); } };
    await send('Emulation.setDeviceMetricsOverride', { width: SHEET, height: SHEET, deviceScaleFactor: 2, mobile: false });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await sameClock(send);
    await send('Page.navigate', { url: `${hostUrl()}/#/capture?sheet=1` });
    for (const until = Date.now() + 15000; !(await evaluate('!!window.__fsSheet'));) {
      if (Date.now() > until) { tab.close(); throw new Error('The capture page did not open'); }
      await sleep(30);
    }
    return tab;
  }

  /** Photograph the next sheet of queued thumbnails. */
  async function sheet(alone) {
    let tab = null, taken = [], watchdog;
    const version = generation;
    try {
      tab = await openSheet();
      const limit = alone ? 1 : heavy() ? SHEET_LIMIT_HEAVY : SHEET_LIMIT;
      const offered = alone ? [alone] : thumbQueue.splice(0, limit * 2);
      if (!offered.length) { tabs.push(tab); tab = null; return; }
      taken = offered;
      const work = (async () => {
        const jobs = offered.map(({ screen, theme, tweaks }) => ({ screen, theme, tweaks }));
        const picks = await tab.evaluate(`window.__fsSheet.plan(${JSON.stringify(jobs)}, ${limit})`);
        if (!picks?.length) throw new Error('The capture page took no screens');
        taken = picks.map((i) => offered[i]);
        const left = offered.filter((job) => !taken.includes(job));
        if (left.length && version === generation) { thumbQueue.unshift(...left); pumpThumbs(); }
        const drawn = await tab.evaluate('window.__fsSheet.ready()');
        if (!drawn) throw new Error('The capture page closed');
        const shoot = async () => {
          await tab.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
          return (await tab.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true,
            clip: { x: 0, y: 0, width: SHEET, height: Math.min(SHEET, drawn.height), scale: 1 } })).result?.data;
        };
        // As for full pictures: two shots that disagree mean a late paint.
        let shot = await shoot();
        for (let i = 0; i < 2 && shot; i++) {
          const again = await shoot();
          if (again === shot) break;
          shot = again;
        }
        if (!shot) throw new Error('Chrome returned no screenshot');
        const cut = await tab.evaluate(`window.__fsSheet.slice(${JSON.stringify(shot)})`);
        if (!cut) throw new Error('The sheet could not be cut');
        return { info: drawn.info, cut };
      })();
      work.catch(() => {});
      const { info, cut } = await Promise.race([work, new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error('timed out taking thumbnails')), timeout); })]);
      if (version !== generation) return;
      tabs.push(tab); tab = null;
      await fsp.mkdir(cacheDir, { recursive: true });
      await Promise.all(taken.map(async (job, i) => {
        if (info[i].error) return settle(job, { error: info[i].error });
        const { rects, targets, w, h } = info[i];
        const thumb = { info: { rects, targets, w, h, pw: cut[i].pw, ph: cut[i].ph }, webp: cut[i].webp };
        const part = `${job.file}.${crypto.randomUUID()}`;
        await fsp.writeFile(thumbInfo(job.file), JSON.stringify(thumb.info));
        await fsp.writeFile(part, Buffer.from(thumb.webp, 'base64'));
        if (version !== generation) return fsp.rm(part, { force: true });
        fs.renameSync(part, job.file); // last: its presence means the entry is complete
        settle(job, thumb);
      }));
    } catch (error) {
      if (version !== generation) return;
      // One screen can take a whole sheet down with it: try each by itself before giving up on it.
      const open = taken.filter((job) => thumbJobs.get(job.key) === job);
      if (alone || taken.length < 2 || !browser) for (const job of open) settle(job, { error: error.message });
      else for (const job of open) { job.alone = true; thumbQueue.push(job); }
    } finally {
      clearTimeout(watchdog);
      tab?.close();
    }
  }

  function settle(job, result) {
    if (thumbJobs.get(job.key) === job) thumbJobs.delete(job.key);
    for (const tell of job.waiting) tell(result);
  }

  function pumpThumbs() {
    while (sheets < SHEET_TABS && thumbQueue.length) {
      clearTimeout(idle);
      const alone = thumbQueue[0].alone ? thumbQueue.shift() : null;
      sheets++;
      sheet(alone).catch(() => {}).finally(() => { sheets--; pumpThumbs(); rest(); });
      // One sheet's worth of screens needs one tab: open more only for what is left over.
      if (!alone && thumbQueue.length <= SHEET_LIMIT * sheets) break;
    }
  }

  const readThumb = async (file) => {
    const [webp, info] = await Promise.all([fsp.readFile(file, 'base64'), fsp.readFile(thumbInfo(file), 'utf8')]);
    return { webp, info: JSON.parse(info) };
  };

  /**
   * Thumbnails for these screens, first ones first. tell(id, { webp, info, stale? } | { error }) runs as each arrives:
   * cached ones at once, a picture from before the last change (stale) while its new one is taken.
   */
  async function thumbs(screens, theme, tweaks, tell, signal) {
    const version = generation, missing = [];
    for (let i = 0; i < screens.length && !signal?.aborted; i += 64) {
      await Promise.all(screens.slice(i, i + 64).map(async (screen) => {
        const file = thumbFile(screen, theme, tweaks);
        const hit = await readThumb(file).catch(() => null);
        if (hit) return tell(screen.id, hit);
        missing.push({ screen, file });
        const old = await readThumb(path.join(previous, path.basename(file))).catch(() => null);
        if (old) tell(screen.id, { ...old, stale: true });
      }));
    }
    if (signal?.aborted || !missing.length) return;
    if (version !== generation) return thumbs(missing.map((x) => x.screen), theme, tweaks, tell, signal);
    const order = new Map(screens.map((screen, i) => [screen.id, i]));
    missing.sort((a, b) => order.get(a.screen.id) - order.get(b.screen.id));
    const mine = [];
    const all = Promise.all(missing.map(({ screen, file }) => new Promise((resolve) => {
      const key = path.basename(file);
      let job = thumbJobs.get(key);
      if (!job) thumbJobs.set(key, job = { key, screen, theme, tweaks, file, waiting: new Set() });
      const done = (result) => { tell(screen.id, result); resolve(); };
      job.waiting.add(done);
      mine.push({ job, done, resolve });
    })));
    // The newest request says what is on screen now, so its jobs go first.
    const wanted = new Set(mine.map(({ job }) => job));
    const waiting = new Set(thumbQueue);
    const fresh = mine.map(({ job }) => job).filter((job) => waiting.has(job) || !job.queued);
    for (const job of fresh) job.queued = true;
    thumbQueue = [...fresh, ...thumbQueue.filter((job) => !wanted.has(job))];
    const leave = () => {
      for (const { job, done, resolve } of mine) { job.waiting.delete(done); resolve(); }
      // Nobody is waiting for these any more; ones already on a sheet finish into the cache.
      thumbQueue = thumbQueue.filter((job) => job.waiting.size || (thumbJobs.delete(job.key), false));
    };
    signal?.addEventListener('abort', leave, { once: true });
    pumpThumbs();
    await all;
    signal?.removeEventListener('abort', leave);
  }

  /** One screen's thumbnail file (exports bake them in). */
  async function thumb(screen, theme, tweaks) {
    let error;
    await thumbs([screen], theme, tweaks, (_, result) => { error = result.error; });
    if (error) throw new Error(error);
    return thumbFile(screen, theme, tweaks);
  }

  /** The PNG for a screen (taken now if it isn't cached). over: values that win over the screen's own tweaks (state grid). */
  function picturePath(screen, theme, tweaks, over, device, fit) {
    // v: what a picture's .json holds (2: it lists the screen's element names too). No over: the same key as before.
    const identity=screen.builtHash ? {id:screen.id,builtHash:screen.builtHash,args:screen.args,base:screen.base,revision:screen.revision} : screen;
    const key = crypto.createHash('sha1').update(JSON.stringify({ v: 2, screen:identity, theme, tweaks, over, device, ...(fit && {fit:true,fitV:4}) })).digest('hex').slice(0, 20);
    const file = path.join(screen.builtHash ? cacheDir+'-components' : cacheDir, `${screen.id.replace(/[^\w-]/g, '_')}-${key}.png`);
    return {key,file};
  }
  function get(screen, theme, tweaks, over, device, fit) {
    const {key,file}=picturePath(screen,theme,tweaks,over,device,fit);
    if (fs.existsSync(file)) return Promise.resolve(file);
    if (jobs.has(key)) return jobs.get(key);
    const pr = new Promise((resolve, reject) => queue.push({ screen, id: screen.id, theme, tweaks, over, device, fit, file, resolve, reject, generation, candidate: screen.candidate }));
    jobs.set(key, pr);
    pr.catch(() => {}).finally(() => { if (jobs.get(key) === pr) jobs.delete(key); });
    pump();
    return pr;
  }

  /** Forget every picture (the app changed): the next request takes them again. */
  async function clear({preserveComponents=false}={}) {
    generation++;
    flows.clear();
    for (const job of queue.splice(0)) job.reject(new Error('Canvas pictures were cleared'));
    jobs.clear();
    thumbQueue = [];
    const dropped = [...thumbJobs.values()];
    thumbJobs.clear();
    for (const job of dropped) for (const tell of job.waiting) tell({ error: 'Canvas pictures were cleared', cleared: true });
    if (!preserveComponents) await fsp.rm(cacheDir+'-components',{recursive:true,force:true});
    const retired = cacheDir + '.retired-' + crypto.randomUUID();
    try { fs.renameSync(cacheDir, retired); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    // Keep the thumbnails: a Canvas opened before the new ones are taken shows these instead of blanks.
    const kept = (await fsp.readdir(retired)).filter((name) => /\.(webp|thumb\.json)$/.test(name));
    if (kept.length) {
      await fsp.mkdir(previous, { recursive: true });
      await Promise.all(kept.map((name) => fsp.rename(path.join(retired, name), path.join(previous, name)).catch(() => {})));
    }
    await fsp.rm(retired, { recursive: true, force: true });
  }

  return { get, thumb, thumbs, flows, clear, stop };
}
