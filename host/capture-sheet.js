// Capture sheet: many screens side by side at thumbnail size, for the server to photograph in one shot (bin/shots.mjs).
// #/capture?sheet=1 sets window.__fsSheet. One tab stays open and draws sheet after sheet, so the host loads once.
import { h, sleep, waitFor } from './util.js';
import { createFrame } from './frame.js';
import { PAINT_AREA, SHEET, packSheet, thumbScale } from './capture-sheet-core.js';

const base64 = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

export function mountSheet(root, ctx) {
  document.body.classList.add('capture');
  const m = ctx.manifest;
  const wrap = h('div', { class: 'cap-wrap', style: `width:${SHEET}px;height:${SHEET}px;overflow:hidden` });
  root.append(wrap);
  let items = [];

  function clear() {
    for (const { f, box } of items) { f.destroy(); box.remove(); }
    items = [];
  }

  async function load({ f, job }) {
    const tweaks = { ...(job.tweaks || {}), ...(job.screen.tweaks || {}) };
    const url = ctx.url(job.screen.path, f.device, null, job.screen.variant, { theme: job.theme, tweaks });
    await f.load(url, ctx.env(f.device, { frozen: true, tweaks, variant: job.screen.variant ?? null, theme: job.theme }));
    if (m.app.waitForPaint) await waitFor(() => f.painted, 45000);
    const settle = Date.now() + (m.canvas?.settle ?? 800);
    while (!f.settled && Date.now() < settle) await sleep(20);
    const rects = {};
    if (f.bridge) for (const l of job.screen.links || []) {
      if (l.target == null || typeof l.target === 'object') continue;
      const r = await f.rpc('rect', { target: l.target, timeout: 1500 }).catch(() => null);
      if (r) rects[l.target] = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    }
    const targets = f.bridge ? await f.rpc('targets', {}, 3000).catch(() => null) : null;
    return { rects, targets, w: f.outerW, h: f.outerH };
  }

  window.__fsSheet = {
    /** Mount as many of these jobs as fit and start loading them. Returns the indexes it took. */
    plan(jobs, limit) {
      clear();
      const frames = jobs.map((job) => {
        const f = createFrame({ device: ctx.device(job.screen.device), theme: job.theme, bezel: false, interactive: false, defer: true, readyTimeout: m.app?.readyTimeout });
        const scale = thumbScale(f.outerW, f.outerH) / 2;
        return { f, job, scale, area: f.outerW * f.outerH, w: Math.max(1, Math.ceil(f.outerW * scale)), h: Math.max(1, Math.ceil(f.outerH * scale)) };
      });
      const taken = [];
      packSheet(frames, { limit, budget: PAINT_AREA }).forEach((at, i) => {
        const it = frames[i];
        if (!at) return it.f.destroy();
        it.f.el.style.transform = `scale(${it.scale})`;
        it.f.el.style.transformOrigin = '0 0';
        it.box = h('div', { style: `position:absolute;overflow:hidden;left:${at.x}px;top:${at.y}px;width:${it.w}px;height:${it.h}px` }, it.f.el);
        wrap.append(it.box);
        it.done = load(it).catch((e) => ({ error: String(e?.message || e) }));
        items.push(Object.assign(it, at));
        taken.push(i);
      });
      return taken;
    },
    /** What each mounted screen had to say, once all are drawn. */
    async ready() {
      const info = await Promise.all(items.map((it) => it.done));
      return { info, height: Math.max(...items.map((it) => it.y + it.h)) };
    },
    /** Cut the sheet's PNG (base64) into one WebP per screen. */
    async slice(png) {
      const sheet = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
      const out = await Promise.all(items.map(async (it) => {
        const w = it.w * 2, h = it.h * 2;
        const canvas = new OffscreenCanvas(w, h);
        canvas.getContext('2d').drawImage(sheet, it.x * 2, it.y * 2, w, h, 0, 0, w, h);
        return { webp: await base64(await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })), pw: w, ph: h };
      }));
      sheet.close();
      clear();
      return out;
    },
  };
  return { unmount() { clear(); delete window.__fsSheet; document.body.classList.remove('capture'); } };
}
