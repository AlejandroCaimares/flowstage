// Canvas pictures: one headless Chrome photographs each screen (host route #/capture) and caches the PNG.
// The board uses pictures between live mounts, and exports can bake them into the copy.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { launchChrome, connect, sleep } from './cdp.mjs';

export function createShooter({ chrome, hostUrl, cacheDir, concurrency = 3, timeout = 60000 }) {
  let browser = null;
  let launching = null, launchFailure = null, idle;
  const jobs = new Map(); // key -> Promise<file>
  const queue = [];
  let running = 0, generation = 0;

  async function launch() {
    if (browser) return browser;
    if (launching) return launching;
    if (launchFailure && Date.now() < launchFailure.retryAt) throw launchFailure.error;
    launching = (async () => {
      const b = await launchChrome(chrome, { prefix: 'flowstage-shots-', basePort: 9800 });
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
      if (cap.signIn) throw Object.assign(new Error('This route needs sign-in.'), { signIn: true });
      const shoot = async () => {
        await send('Page.bringToFront').catch(() => {});
        // Two frames after coming to the front, so the tab has painted as the visible one.
        await send('Runtime.evaluate', { expression: 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))', awaitPromise: true }).catch(() => {});
        return send('Page.captureScreenshot', { format: 'png', clip: { x: cap.rect.x, y: cap.rect.y, width: cap.rect.w, height: cap.rect.h, scale: 1 } });
      };
      // Two shots that disagree mean a glitchy paint: take it again (up to three times) and keep the last agreeing pair.
      let s = await shoot();
      for (let attempt = 0; attempt < 2 && s.result?.data; attempt++) {
        const again = await shoot();
        if (again.result?.data === s.result.data) break;
        s = again;
      }
      if (!s.result?.data) throw new Error(s.error?.message || 'Chrome returned no screenshot');
      if (version !== generation) throw new Error('Canvas pictures were cleared');
      await fsp.mkdir(path.dirname(file), { recursive: true });
      const staging = await fsp.mkdtemp(path.join(path.dirname(file), '.shot-'));
      try {
        const png = path.join(staging, 'shot.png'), json = path.join(staging, 'shot.json');
        await fsp.writeFile(json, JSON.stringify({ rects: cap.rects || {}, targets: cap.targets || null, w: cap.rect.w, h: cap.rect.h }));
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
          if (!running && browser) idle = setTimeout(stop, 30000).unref();
        });
    }
  }

  /** The PNG for a screen (taken now if it isn't cached). over: values that win over the screen's own tweaks (state grid). */
  function picturePath(screen, theme, tweaks, over, device, fit) {
    // v: what a picture's .json holds (2: it lists the screen's element names too). No over: the same key as before.
    const identity=screen.builtHash ? {id:screen.id,builtHash:screen.builtHash,args:screen.args,base:screen.base,revision:screen.revision} : screen;
    const key = crypto.createHash('sha1').update(JSON.stringify({ v: 2, screen:identity, theme, tweaks, over, device, ...(fit && {fit:true,fitV:2}) })).digest('hex').slice(0, 20);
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
    for (const job of queue.splice(0)) job.reject(new Error('Canvas pictures were cleared'));
    jobs.clear();
    if (!preserveComponents) await fsp.rm(cacheDir+'-components',{recursive:true,force:true});
    const retired = cacheDir + '.retired-' + crypto.randomUUID();
    try { fs.renameSync(cacheDir, retired); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    await fsp.rm(retired, { recursive: true, force: true });
  }

  return { get, clear, stop };
}
