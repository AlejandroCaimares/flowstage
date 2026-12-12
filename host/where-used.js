// The live where-used map: read each screen's named-component tree through the bridge, keep it in memory,
// and update a screen when its frame reloads. Pure merging and matching live in where-used-core.js.
import { createFrame, onAnyEvent, onAnyReady } from './frame.js';
import { buildWhereUsed, componentsForScreens, findComponent, findStoryUses } from './where-used-core.js';
import { h } from './util.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createWhereUsed(ctx) {
  const records = new Map();
  const listeners = new Set();
  let cached = null;
  let scanning = null;

  const screens = () => (ctx.manifest.screens || []).map((screen) => ({ id: screen.id, title: screen.title || screen.id }));
  const canvasOwned = () => ctx.manifest.canvas?.render === 'app';

  function notify() {
    cached = null;
    const index = model();
    for (const fn of listeners) {
      try { fn(index); } catch (error) { console.error(error); }
    }
    ctx.design?.onWhereUsed?.();
  }

  function record(screenId, result) {
    records.set(screenId, { screen: screenId, at: Date.now(), ...result });
    notify();
  }

  async function read(frame) {
    try {
      const tree = await frame.rpc('componentTree', {}, 8000);
      if (!tree || typeof tree !== 'object') return { framework: null, tree: [] };
      return { framework: tree.framework || null, tree: Array.isArray(tree.components) ? tree.components : [], partial: !!tree.partial };
    } catch (error) {
      return { error: error.message || String(error) };
    }
  }

  function scanFrame(frame) {
    if (frame.screenId == null) return Promise.resolve();
    if (frame._whereUsedReading) return frame._whereUsedReading;
    frame._whereUsedReading = (async () => {
      await wait(140); // let the framework commit the first render after load
      if (!frame.iframe?.isConnected) return;
      const result = frame.bridge ? await read(frame) : { unavailable: true };
      if (frame.iframe?.isConnected) record(frame.screenId, result);
    })().finally(() => { frame._whereUsedReading = null; });
    return frame._whereUsedReading;
  }

  // Once per screen: the Canvas swaps live frames in and out while panning, and a code reload clears the index
  // (invalidate), so a screen that was read fine needn't be walked again. Read in idle time, off the pan.
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200));
  onAnyReady((frame) => {
    if (frame.screenId == null) return;
    const known = records.get(frame.screenId);
    if (known && !known.error && !known.unavailable) return;
    idle(() => scanFrame(frame));
  });
  // Apps that call Flowstage.painted() after a first frame: read once more if the ready read found nothing yet.
  onAnyEvent((frame, message) => {
    if (message.event !== 'painted' || frame.screenId == null) return;
    const known = records.get(frame.screenId);
    if (!known || known.error || !(known.tree || []).length) scanFrame(frame);
  });

  /** Read every screen not read yet (or all of them with force), through hidden probe frames. */
  function ensure({ force = false } = {}) {
    if (canvasOwned()) return Promise.resolve(model());
    if (scanning) return scanning;
    const wanted = (ctx.manifest.screens || []).filter((screen) => force || !records.has(screen.id));
    if (!wanted.length) return Promise.resolve(model());
    scanning = (async () => {
      const box = h('div', { class: 'wu-probes', 'aria-hidden': 'true' });
      box.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:900px;visibility:hidden;pointer-events:none;overflow:hidden';
      document.body.append(box);
      let next = 0;
      const worker = async () => {
        while (next < wanted.length && box.isConnected) {
          const screen = wanted[next++];
          const device = ctx.device(screen.device);
          const frame = createFrame({ device, theme: ctx.prefs.theme, chrome: false, interactive: false, defer: false,
            readyTimeout: Math.min(3000, ctx.manifest.app?.readyTimeout || 1800) });
          frame.envExtra = { frozen: false, variant: screen.variant ?? null };
          box.append(frame.el);
          let result;
          try {
            const bridged = await frame.load(ctx.url(screen.path, device, screen.tweaks, screen.variant),
              ctx.env(device, { ...frame.envExtra, tweaks: { ...ctx.prefs.tweaks, ...(screen.tweaks || {}) } }));
            if (!bridged || !frame.bridge) result = { unavailable: true };
            else { await wait(160); result = await read(frame); }
          } catch (error) {
            result = { error: error.message || String(error) };
          }
          frame.destroy();
          record(screen.id, result);
        }
      };
      try { await Promise.all(Array.from({ length: Math.min(3, wanted.length) }, worker)); }
      finally { box.remove(); scanning = null; notify(); }
      return model();
    })();
    return scanning;
  }

  function model() {
    if (!cached) cached = buildWhereUsed({ screens: screens(), records: [...records.values()], renames: ctx.manifest.components?.renames, canvas: canvasOwned() });
    return cached;
  }

  return {
    index: model,
    status: () => {
      const index = model();
      return { available: index.available, reason: index.reason, complete: index.complete, scanned: index.scanned, total: index.total, framework: index.framework, canvas: index.canvas };
    },
    ready: () => model().complete,
    ensure,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    invalidate() { cached = null; },
    /** The app's code changed: every screen is read again as its frame reloads (or on the next ensure). */
    reset() { records.clear(); cached = null; },
    storyUses: (story) => findStoryUses(model(), story),
    component: (name) => findComponent(model(), name),
    componentUses(name, { excludeScreen } = {}) {
      const component = findComponent(model(), name);
      if (!component) return null;
      const index = model();
      const screens = component.screens.filter((id) => id !== excludeScreen)
        .map((id) => index.screens.find((screen) => screen.id === id) || { id, title: id });
      return { name: component.name, screens, all: component.screens.length };
    },
    componentsForScreens: (ids) => componentsForScreens(model(), ids),
  };
}
