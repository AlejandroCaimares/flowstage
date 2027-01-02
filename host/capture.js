// Capture: one screen alone, for the server to photograph (canvas "render": "image").
// #/capture?screen=<id>&theme=light&tweaks=<json>[&over=<json>]. Sets window.__fsCapture = { ready, rect, rects } when done.
import { h, sleep, waitFor } from './util.js';
import { authPath, localRoute } from './routes-path-core.js';
import { fitPreview, resizePreview } from './component-size.js';
import { createFrame } from './frame.js';
import { lookAt } from './look.js';
import { mountSheet } from './capture-sheet.js';
import { mountFlowCapture } from './flow-capture.js';

export function mountCapture(root, ctx, route) {
  if (route.params.has('sheet')) return mountSheet(root, ctx);
  if (route.params.has('flow')) return mountFlowCapture(root, ctx, route);
  document.body.classList.add('capture');
  const m = ctx.manifest;
  const p = route.params;
  const component = ctx.components.story(p.get('screen'));
  const candidate = p.get('candidate');
  const sc = component || (m.screens || []).find((s) => s.id === p.get('screen')) ||
    (localRoute(candidate) && { path: candidate });
  window.__fsCapture = { ready: false };
  if (!sc) { window.__fsCapture = { ready: true, error: `No screen "${p.get('screen')}"` }; return { unmount() {} }; }

  const theme = p.get('theme') || ctx.prefs.theme;
  let tweaks = component ? {} : ctx.prefs.tweaks;
  try { if (p.get('tweaks')) tweaks = JSON.parse(p.get('tweaks')); } catch {}
  // over: values that win over the screen's own (a state grid's cell).
  let over = null;
  try { if (p.get('over')) over = JSON.parse(p.get('over')); } catch {}
  const exact = p.get('exact') === '1';
  if (!exact) tweaks = { ...tweaks, ...(sc.tweaks || {}), ...(over || {}) };
  document.documentElement.dataset.appTheme = theme;
  const d = ctx.device(p.get('device') || sc.device);
  const f = createFrame({ device: d, theme, bezel: false, chrome: !component, interactive: false, readyTimeout: m.app?.readyTimeout });
  const wrap = h('div', { class: 'cap-wrap', style: `width:${f.picW}px;height:${f.picH}px` }, f.el);
  if (d.over) { f.el.style.left = d.over[0] + 'px'; f.el.style.top = d.over[1] + 'px'; }
  root.append(wrap);

  (async () => {
    try {
      f.painted = f.settled = false;
      const settings = { theme, tweaks };
      const url = component ? ctx.components.url(component, d, tweaks, settings, true) : ctx.url(sc.path, d, null, sc.variant, settings);
      await f.load(url, ctx.env(d, { frozen: true, tweaks, variant: sc.variant ?? null, theme }));
      if (component && p.get('fit')==='1') await fitPreview(f,device=>resizePreview(f,device,wrap));
      // Canvas renderers say when they have drawn (Flowstage.painted()); "app.waitForPaint": true waits for it.
      if (!component && m.app.waitForPaint) await waitFor(() => f.painted, 45000);
      // Late fonts, images, map tiles. An app that waited for those itself says so: Flowstage.painted({ settled: true }).
      const settle = Date.now() + (m.canvas?.settle ?? 800);
      while (!f.settled && Date.now() < settle) await sleep(40);
      if (candidate) {
        try {
          const url = new URL(f.iframe.contentWindow.location.href);
          if (authPath(url.pathname + url.hash) && !authPath(candidate)) {
            window.__fsCapture = { ready: true, signIn: true };
            return;
          }
        } catch { /* A cross-origin app can only be checked for server redirects. */ }
      }
      // Named link targets, for the arrows (coordinates need nothing).
      const rects = {};
      for (const l of sc.links || []) {
        if (l.target == null || typeof l.target === 'object' || !f.bridge) continue;
        const r = await f.rpc('rect', { target: l.target, timeout: 1500 }).catch(() => null);
        if (r) rects[l.target] = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
      }
      // Every name on the screen (flowstage targets), when the bridge is new enough to list them.
      const targets = f.bridge ? await f.rpc('targets', {}, 3000).catch(() => null) : null;
      const b = wrap.getBoundingClientRect(), look = await lookAt(f);
      window.__fsCapture = { ready: true, rect: { x: b.left, y: b.top, w: b.width, h: b.height }, rects, targets, ...(look ? { look } : {}) };
    } catch (e) {
      window.__fsCapture = { ready: true, error: String(e && e.message || e) };
    }
  })();
  return { unmount() { f.destroy(); document.body.classList.remove('capture'); } };
}
