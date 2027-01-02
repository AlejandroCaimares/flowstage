// Flow capture: a flow's devices side by side at full size, played step by step for the server to photograph (bin/flow-shots.mjs).
// #/capture?flow=<id>&theme=light&tweaks=<json>. Sets window.__fsFlowShots = { ready, w, h, rects, step(n) }.
import { h, sleep, waitFor } from './util.js';
import { createFrame } from './frame.js';
import { lookAt } from './look.js';
import { actionsOf, pointFor, stepRunner, surfacesOf, touchOf } from './flow-run.js';

export function mountFlowCapture(root, ctx, route) {
  document.body.classList.add('capture');
  const m = ctx.manifest, p = route.params;
  const flow = (m.flows || []).find((f) => f.id === p.get('flow'));
  if (!flow) { window.__fsFlowShots = { ready: true, error: `No flow "${p.get('flow')}"` }; return { unmount() {} }; }
  const theme = p.get('theme') || ctx.prefs.theme;
  let tweaks = ctx.prefs.tweaks;
  try { if (p.get('tweaks')) tweaks = JSON.parse(p.get('tweaks')); } catch {}
  tweaks = { ...tweaks, ...(flow.tweaks || {}) };
  document.documentElement.dataset.appTheme = theme;

  const surfaces = surfacesOf(flow, m);
  const wrap = h('div', { class: 'cap-wrap' });
  root.append(wrap);
  let x = 0;
  const rects = {};
  const frames = surfaces.map((s) => {
    const f = createFrame({ device: ctx.device(s.device), theme, bezel: false, readyTimeout: m.app.readyTimeout, keyboard: !!m.defaults?.keyboard });
    wrap.append(h('div', { style: `position:absolute;left:${x}px;top:0;width:${f.outerW}px;height:${f.outerH}px` }, f.el));
    rects[s.id] = { x, y: 0, w: f.outerW, h: f.outerH };
    x += f.outerW + 40;
    return f;
  });
  const frameFor = (id) => frames[Math.max(0, surfaces.findIndex((s) => s.id === id))];
  const start = (f) => surfaces[frames.indexOf(f)].path ?? m.app.start;
  // instant: no transitions, so a picture never catches the app halfway.
  const envFor = (f) => ctx.env(f.device, { theme, tweaks, instant: true });
  const urlFor = (path, f) => ctx.url(path, f.device, null, null, { theme, tweaks });
  const act = stepRunner({ frames: () => frames, frameFor, start, urlFor, envFor, tweak: (key, value) => { tweaks = { ...tweaks, [key]: value }; } });

  async function settle() {
    if (m.app.waitForPaint) await waitFor(() => frames.every((f) => f.painted), 45000);
    await sleep(m.canvas?.settle ?? 800);
  }

  window.__fsFlowShots = { ready: false };
  (async () => {
    try {
      await Promise.all(frames.map(async (f) => {
        await f.load(urlFor(start(f), f), envFor(f));
        if (f.bridge) await waitFor(() => f.info, 1000);
      }));
      await settle();
      window.__fsFlowShots = {
        ready: true, rects, w: x - 40, h: Math.max(...frames.map((f) => f.outerH)),
        /** Do step n. Resolves with the place it touched, in the picture of the device before the step. */
        async step(n) {
          const step = flow.steps[n - 1];
          let spot = null;
          for (const a of actionsOf(step)) {
            const f = frameFor(a.on || step.on), at = spot ? null : await pointFor(f, touchOf(a));
            if (at) spot = { x: Math.round(at.x + f.screenOffset.x), y: Math.round(at.y + f.screenOffset.y), surface: surfaces[frames.indexOf(f)].id };
            await act(a, step, false);
          }
          await settle();
          return { spot };
        },
        /** What a device shows now. */
        look: (id) => lookAt(frameFor(id)),
      };
    } catch (error) { window.__fsFlowShots = { ready: true, error: String(error?.message || error) }; }
  })();
  return { unmount() { for (const f of frames) f.destroy(); delete window.__fsFlowShots; document.body.classList.remove('capture'); } };
}
