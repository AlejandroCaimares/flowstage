// Runs a flow's steps on live device frames. The Flow player and the Canvas's step pictures (flow-capture.js) share it.
import { sleep, waitFor } from './util.js';

const ACTIONS = ['goto', 'tap', 'type', 'drag', 'scroll', 'cmd', 'wait', 'tweak', 'reset', 'point'];

/** A step's actions: "do" (one or a list), or action keys written on the step itself. */
export function actionsOf(step) {
  if (Array.isArray(step.do)) return step.do;
  if (step.do) return [step.do];
  const own = {};
  for (const k of Object.keys(step)) if (ACTIONS.includes(k) || ['text', 'to', 'args', 'by', 'value', 'then', 'finger', 'duration'].includes(k)) own[k] = step[k];
  return ACTIONS.some((k) => k in own) ? [own] : [];
}

/** The devices a flow runs on. */
export const surfacesOf = (flow, manifest) => flow.surfaces?.length ? flow.surfaces : [{ id: 'main', path: flow.start ?? manifest.app.start }];

/** What an action touches: an element's name, a point, or null. */
export const touchOf = (a) => a.tap ?? a.point ?? a.type ?? a.drag ?? a.finger ?? (typeof a.scroll === 'string' ? a.scroll : null);

/** The middle of a target, in device pixels. */
export async function pointFor(f, target) {
  if (target == null) return null;
  if (typeof target === 'object' && typeof target.x === 'number') return { x: target.x + (target.w || 0) / 2, y: target.y + (target.h || 0) / 2 };
  if (!f.bridge) return null;
  const r = await f.rpc('rect', { target, timeout: 3000 }).catch(() => null);
  return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
}

/**
 * Every device back at the flow's start: through the app's onReset when it has one, else by loading it again.
 * load(frame) opens its start; envFor(frame); byApp: may the app do it; same(frame): its page is the one this flow needs.
 */
export async function resetFrames(frames, { load, envFor, byApp = true, same = () => true, check = () => {} }) {
  const fresh = await Promise.all(frames.map(async (f) => {
    f.finger.reset();
    if (f.bridge && same(f) && f.info?.reset && byApp) {
      f.sendEnv(envFor(f));
      const ok = await f.rpc('reset').catch(() => false);
      if (ok) return null;
    }
    const first = !f.url;
    await load(f);
    // Apps that register commands after load (wasm, async boot) get a moment to do it.
    if (f.bridge) await waitFor(() => f.info, 1000);
    // So does an onReset registered once the app has rendered. Only the first load waits: after it we know.
    if (f.bridge && byApp && first) await waitFor(() => f.info?.reset, 400);
    return f;
  }));
  check();
  // A page load keeps what the app saved (a half-finished order in localStorage). Reset it once every device is up,
  // so none of them brings the old state back.
  await Promise.all(fresh.map((f) => (f?.bridge && f.info?.reset && byApp ? f.rpc('reset').catch(() => false) : null)));
  check();
}

/**
 * opts: frames() → the flow's frames; frameFor(surface id); start(frame) → the path it opens; urlFor(path, frame); envFor(frame);
 * tweak(key, value) keeps a tweak a step sets; finger() → is one drawn; speed().
 * Returns act(action, step, animate, check): check() throws when the run was cancelled.
 */
export function stepRunner({ frames, frameFor, start, urlFor, envFor, tweak, finger = () => false, speed = () => 1 }) {
  return async function act(a, step, animate, check = () => {}) {
    const f = frameFor(a.on || step.on);
    const fingerOn = animate && finger() && !a.noFinger;
    const move = 650 / speed();
    const kind = ACTIONS.find((k) => k in a);
    const touch = async (target) => {
      if (!fingerOn) return;
      const p = await pointFor(f, target); check();
      if (!p) return;
      await f.finger.moveTo(p.x, p.y, move); check();
      await f.finger.press(140 / speed()); check();
    };
    switch (kind) {
      case 'goto':
        await f.navigate(urlFor(a.goto, f));
        break;
      case 'tap':
        await touch(a.tap);
        if (f.bridge) await f.rpc('tap', { target: a.tap, instant: !animate });
        else if (a.then) await f.navigate(urlFor(a.then, f));
        f.finger.release();
        if (a.then && f.bridge) await f.navigate(urlFor(a.then, f));
        break;
      case 'point':
        if (fingerOn) { const p = await pointFor(f, a.point); if (p) await f.finger.moveTo(p.x, p.y, move); }
        break;
      case 'type':
        await touch(a.type); f.finger.release();
        if (f.bridge) await f.rpc('type', { target: a.type, text: a.text || '', delay: a.delay, append: a.append, instant: !animate }, 30000);
        break;
      case 'drag': {
        const dur = (a.duration || 800) / speed();
        if (fingerOn) {
          const p0 = await pointFor(f, a.drag);
          let p1 = a.to && a.to.dx != null && p0 ? { x: p0.x + (a.to.dx || 0), y: p0.y + (a.to.dy || 0) } : await pointFor(f, a.to);
          check();
          if (p0 && p1) {
            await f.finger.moveTo(p0.x, p0.y, move); f.finger.down(); await sleep(220 / speed()); check();
            await Promise.all([f.finger.moveTo(p1.x, p1.y, dur), f.bridge ? f.rpc('drag', { from: a.drag, to: a.to, duration: dur, instant: false }) : null]);
            f.finger.release();
            break;
          }
        }
        if (f.bridge) await f.rpc('drag', { from: a.drag, to: a.to, duration: dur, instant: !animate });
        break;
      }
      case 'scroll': {
        const by = a.by || 300;
        if (fingerOn) {
          // A scroll on a named target puts the finger on that target (a drawer, a list); a bare scroll uses the frame.
          const at = typeof a.scroll === 'string' ? await pointFor(f, a.scroll) : null; check();
          const x = at ? at.x : f.device.w * 0.6, y = at ? at.y + (by > 0 ? 80 : -80) : f.device.h * (by > 0 ? 0.7 : 0.35);
          await f.finger.moveTo(x, y, move); f.finger.down();
          await Promise.all([f.finger.moveTo(x, y - Math.sign(by) * Math.min(260, Math.abs(by)), 450 / speed()), f.bridge ? f.rpc('scroll', { target: a.scroll === true ? null : a.scroll, by, instant: false }) : null]);
          f.finger.release();
        } else if (f.bridge) await f.rpc('scroll', { target: a.scroll === true ? null : a.scroll, by, instant: !animate });
        break;
      }
      case 'cmd':
        if (a.finger) { await touch(a.finger); }
        if (!f.bridge) throw new Error(`“${a.cmd}” needs the bridge in the app`);
        if (!(f.info?.commands || []).includes(a.cmd)) await waitFor(() => (f.info?.commands || []).includes(a.cmd), 6000);
        check();
        await f.rpc('cmd', { name: a.cmd, args: a.args || {}, instant: !animate }, 30000);
        f.finger.release();
        break;
      case 'wait':
        if (animate) await sleep(a.wait / speed());
        break;
      case 'tweak':
        tweak(a.tweak, a.value);
        for (const fr of frames()) { fr.env = envFor(fr); if (fr.bridge) await fr.rpc('tweak', { key: a.tweak, value: a.value }).catch(() => {}); }
        break;
      case 'reset':
        await f.load(urlFor(start(f), f), envFor(f));
        break;
    }
    check();
    // Let the app settle: route changes, re-renders.
    await sleep(animate ? 120 : 40);
  };
}
