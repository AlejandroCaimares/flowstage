// Flow: press play and watch a finger drive the real app, step by step. Several devices can share a flow.
import { I } from './design-icons.js';
import { h, md, sleep, waitFor, fitScale } from './util.js';
import { createFrame, scaled } from './frame.js';
import { reorderable } from './reorder.js';
import { variantNumbers } from './variants-core.js';
import { menu } from './menu.js';

const ACTIONS = ['goto', 'tap', 'type', 'drag', 'scroll', 'cmd', 'wait', 'tweak', 'reset', 'point'];
const CANCEL = Symbol('cancel');
const PANEL_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="2.5" width="13" height="11" rx="2.2"/><path d="M10 2.5v11"/></svg>';

/** A step's actions: "do" (one or a list), or action keys written on the step itself. */
export function actionsOf(step) {
  if (Array.isArray(step.do)) return step.do;
  if (step.do) return [step.do];
  const own = {};
  for (const k of Object.keys(step)) if (ACTIONS.includes(k) || ['text', 'to', 'args', 'by', 'value', 'then', 'finger', 'duration'].includes(k)) own[k] = step[k];
  return ACTIONS.some((k) => k in own) ? [own] : [];
}

export function mountFlow(root, ctx, route) {
  const m = ctx.manifest;
  const flows = m.flows || [];
  const stageWrap = h('div', { class: 'stage flow-stage', 'data-mp-key': 'stage' });
  const stageRow = h('div', { class: 'stage-row' });
  const caption = h('div', { class: 'caption' });
  // The player bar: the transport, where you are and the flow picker, on stage while the Flows panel is closed (and in Present).
  const player = h('div', { class: 'fs-player', role: 'region', 'aria-label': 'Flow player', hidden: true });
  stageWrap.append(stageRow, caption, player);
  const side = h('aside', { class: 'side right' });
  root.append(stageWrap, side);
  let collapsed = !!ctx.prefs.flowsCollapsed;
  side.classList.toggle('gone', collapsed);
  function setCollapsed(v) { collapsed = v; ctx.prefs.flowsCollapsed = v; ctx.savePrefs(); side.classList.toggle('gone', v); ctx.renderTopbar(); paintPlayer(); fit(); }
  // Recording a video (record.js) hides the bar, so the devices get its room back.
  const showPlayer = () => (collapsed || ctx.present) && !document.documentElement.classList.contains('fs-recording');
  const onRecording = () => fit();
  window.addEventListener('fs-recording', onRecording);

  if (!flows.length) {
    stageRow.append(h('div', { class: 'cv-empty' }, h('b', null, 'No flows yet'),
      h('p', null, 'Add "flows" to flowstage.json (each step: a title, a caption and what the finger does), or use Record in the Prototype tab.')));
    return {
      unmount() { window.removeEventListener('fs-recording', onRecording); },
      sidebar: () => ({ name: 'Flows', open: !collapsed }),
      toggleSidebar() { collapsed = !collapsed; side.classList.toggle('gone', collapsed); ctx.renderTopbar(); },
      onBoard: () => ctx.dockLayers?.paint(),
    };
  }

  let flow = flows.find((f) => encodeURIComponent(f.id) === route.arg) || flows.find((f) => f.id === route.arg) || flows[0];
  let frames = [];
  let surfaces = [];
  let re = null;
  let done = 0; // steps that have happened; the step on screen is done - 1
  let busy = -1; // the step running now
  let playing = false;
  let playAll = false;
  let token = 0;
  let flowTweaks = {};
  const variants = variantNumbers(m.screens || []);
  const readIteration = (p) => variants.find((n) => String(n) === p.get('iteration')) ?? null;
  let iteration = readIteration(route.params);
  const open = new Set([flow.id]);

  // window.__fsFlow: the player's state for scripts that drive the host headless (flowstage video).
  // { id, total, done, busy, playing, ready, ended, error: { step, message } | null, starts: [Date.now() each step began
  // while playing], play() }. A "fs-flow" event on window carries the same object each time it changes.
  let failed = null, ready = false, starts = [];
  function publish() {
    const state = { id: flow.id, total: flow.steps.length, done, busy, playing, ready, ended: ready && !playing && busy < 0 && done >= flow.steps.length,
      error: failed, starts: [...starts], play: () => { failed = null; starts = []; play(); } };
    window.__fsFlow = state;
    window.dispatchEvent(new CustomEvent('fs-flow', { detail: state }));
  }

  const speed = () => ctx.prefs.speed || 1;
  const holdOf = (st) => (st.hold ?? m.flowDefaults?.hold ?? 1800) / speed();

  // ---------- frames ----------
  function surfaceDefs(f) {
    return f.surfaces && f.surfaces.length ? f.surfaces : [{ id: 'main', path: f.start ?? m.app.start }];
  }
  function tweaksFor() { return { ...ctx.prefs.tweaks, ...flowTweaks }; }
  function envFor(fr) {
    fr.envExtra = { tweaks: tweaksFor(), instant: false, variant: iteration };
    return ctx.env(fr.device, fr.envExtra);
  }
  function urlFor(p, fr) { return ctx.url(p, fr.device, flowTweaks, iteration); }

  let builtBare = false; // frames were built without the device body (present, frame off)
  const bareNow = () => ctx.present && ctx.prefs.presentFrame === false;
  function build() {
    frames.forEach((f) => f.destroy());
    builtBare = bareNow();
    stageRow.innerHTML = '';
    ctx.live.clear();
    surfaces = surfaceDefs(flow);
    frames = surfaces.map((s) => {
      const d = ctx.device(s.device);
      const chrome = !ctx.deviceMode && !(builtBare && d.kind === 'desktop');
      const f = createFrame({ device: d, theme: ctx.prefs.theme, bezel: !builtBare, chrome, readyTimeout: m.app.readyTimeout, keyboard: !!m.defaults?.keyboard, onEvent: (fr, msg) => { if (msg.event === 'state' || msg.event === 'ready') paintLabels(); } });
      ctx.live.add(f);
      f.surfaceId = s.id;
      f.labelEl = h('div', { class: 'frame-label' });
      f.box = scaled(f, 1, () => { ctx.comments.rescale(); ctx.design.rescale(); });
      // Comment pins belong to this flow, after this many steps, on this device. Shown while the flow rests there.
      const still = () => !playing && busy < 0 && !busyUI;
      f.screen.append(ctx.comments.layer({ w: d.w, h: d.h, device: d.id, key: 'flow:' + s.id,
        epoch: () => `${flow.id}:${done}:${f.bridge ? 1 : 0}`,
        resolve: (t) => (f.bridge ? f.rpc('rect', { target: t, timeout: 1500 }).then((r) => r && { x: r.x + r.w / 2, y: r.y + r.h / 2 }) : null),
        inspect: (x, y) => (f.bridge ? f.rpc('inspect', { x, y }, 1500) : null),
        where: 'Pause the flow to comment on a step.',
        anchor: () => (still() ? { view: 'flow', flow: flow.id, step: done, surface: s.id, ...(iteration && { iteration }) } : null),
        match: (c) => still() && c.anchor.view === 'flow' && !c.anchor.scope && c.anchor.flow === flow.id && (c.anchor.iteration ?? null) === iteration && (c.anchor.step || 0) === done && (c.anchor.surface || surfaces[0].id) === s.id }));
      f.screen.append(ctx.design.layer(f, { wheel: true, enabled: still, why: 'Pause the flow to design this step.', name: () => `${s.label || s.id}${done ? ` · after step ${done}` : ""}`,
        anchor: () => ({ view: 'flow', flow: flow.id, step: done, surface: s.id, ...(iteration && { iteration }) }) }));
      f.wrap = h('div', { class: 'surface' }, f.labelEl, f.box);
      stageRow.append(f.wrap);
      return f;
    });
    // Left-to-right order of the devices in this flow (drag a label, or ‹ ›), remembered per flow.
    re = reorderable(stageRow, frames.map((f) => ({ id: f.surfaceId, wrap: f.wrap })), (ctx.prefs.flowOrder || {})[flow.id], (order) => {
      ctx.prefs.flowOrder = { ...(ctx.prefs.flowOrder || {}), [flow.id]: order };
      ctx.savePrefs();
    });
    paintLabels();
    fit();
  }

  function fit() {
    if (!frames.length) return;
    if (ctx.deviceMode) { frames.forEach((f) => f.box.setScale(1)); stageWrap.style.setProperty('--cap', '0px'); return; } // a real device: full screen, the caption floats
    // Room below the devices for the caption, and the player bar under it when it shows (styles.css: .has-player .caption).
    // Present: no labels, a thin margin, and the devices may grow past 1:1 to fill the screen.
    const p = ctx.present;
    const pad = p ? 24 : 56, gap = 56, labelH = p ? 0 : 34, capH = (ctx.prefs.captions ? 96 : 0) + (showPlayer() ? 72 : 0);
    const W = stageWrap.clientWidth - pad * 2 - gap * (frames.length - 1);
    const H = stageWrap.clientHeight - pad * 2 - labelH - capH;
    const s = fitScale(frames, W, H, p ? Infinity : 1);
    frames.forEach((f) => f.box.setScale(s));
    stageWrap.style.setProperty('--cap', capH + 'px');
  }

  function paintLabels() {
    const cur = flow.steps[Math.max(busy, done - 1)];
    const on = cur ? cur.on || surfaces[0].id : null;
    frames.forEach((f, i) => {
      const s = surfaces[i];
      f.wrap.classList.toggle('active', surfaces.length > 1 && s.id === on);
      if (ctx.deviceMode) f.wrap.hidden = s.id !== (on || surfaces[0].id); // a phone shows the device the step is on
      const c = re ? re.controls(s.id) : {};
      f.labelEl.innerHTML = '';
      f.labelEl.append(...[
        c.grip,
        h('span', { class: 'dot ' + (f.bridge ? 'ok' : 'url'), title: f.bridge ? 'Bridge connected' : 'No bridge: URL states only' }),
        h('b', null, s.label || (surfaces.length > 1 ? s.id : f.device.label)),
        surfaces.length > 1 ? h('span', { class: 'muted' }, f.device.label) : null,
        f.state ? h('span', { class: 'state' }, f.state) : null,
        c.left, c.right].filter(Boolean));
    });
    if (re) re.paint();
  }

  const frameFor = (id) => frames[Math.max(0, surfaces.findIndex((s) => s.id === id))];

  // ---------- engine ----------
  const check = (tk) => { if (tk !== token) throw CANCEL; };

  async function resetAll(tk) {
    flowTweaks = { ...(flow.tweaks || {}) };
    await Promise.all(frames.map(async (f, i) => {
      f.finger.reset();
      if (f.bridge && f.env?.variant === iteration && f.info?.reset && flow.reset !== 'reload') {
        f.sendEnv(envFor(f));
        const ok = await f.rpc('reset').catch(() => false);
        if (ok) return;
      }
      await f.load(urlFor(surfaces[i].path ?? m.app.start, f), envFor(f));
      // Apps that register commands after load (wasm, async boot) get a moment to do it.
      if (f.bridge) await waitFor(() => f.info, 1000);
    }));
    check(tk);
  }

  async function pointFor(f, target) {
    if (target == null) return null;
    if (typeof target === 'object' && typeof target.x === 'number') return { x: target.x + (target.w || 0) / 2, y: target.y + (target.h || 0) / 2 };
    if (!f.bridge) return null;
    const r = await f.rpc('rect', { target, timeout: 3000 }).catch(() => null);
    return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
  }

  async function act(a, step, animate, tk) {
    const f = frameFor(a.on || step.on);
    const fingerOn = animate && ctx.prefs.finger !== false && !a.noFinger && !ctx.deviceMode; // a real phone shows the app, not a finger
    const move = 650 / speed();
    const kind = ACTIONS.find((k) => k in a);
    const touch = async (target) => {
      if (!fingerOn) return;
      const p = await pointFor(f, target); check(tk);
      if (!p) return;
      await f.finger.moveTo(p.x, p.y, move); check(tk);
      await f.finger.press(140 / speed()); check(tk);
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
          check(tk);
          if (p0 && p1) {
            await f.finger.moveTo(p0.x, p0.y, move); f.finger.down(); await sleep(220 / speed()); check(tk);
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
          const at = typeof a.scroll === 'string' ? await pointFor(f, a.scroll) : null; check(tk);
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
        check(tk);
        await f.rpc('cmd', { name: a.cmd, args: a.args || {}, instant: !animate }, 30000);
        f.finger.release();
        break;
      case 'wait':
        if (animate) await sleep(a.wait / speed());
        break;
      case 'tweak':
        flowTweaks[a.tweak] = a.value;
        for (const fr of frames) { fr.env = envFor(fr); if (fr.bridge) await fr.rpc('tweak', { key: a.tweak, value: a.value }).catch(() => {}); }
        break;
      case 'reset':
        await f.load(urlFor(surfaces[frames.indexOf(f)].path ?? m.app.start, f), envFor(f));
        break;
    }
    check(tk);
    // Let the app settle: route changes, re-renders.
    await sleep(animate ? 120 : 40);
  }

  async function runStep(i, animate, tk) {
    const st = flow.steps[i];
    busy = i;
    if (animate && playing) starts[i] = Date.now();
    paintSide(); paintCaption(); publish();
    for (const a of actionsOf(st)) await act(a, st, animate, tk);
    busy = -1;
  }

  async function jumpTo(n, { animateLast = false } = {}) {
    const tk = ++token;
    playing = false;
    n = Math.max(0, Math.min(n, flow.steps.length));
    setBusyUI(true);
    try {
      await resetAll(tk);
      const upto = animateLast ? n - 1 : n;
      for (let i = 0; i < upto; i++) await runStep(i, false, tk);
      done = upto;
      if (animateLast && n > 0) { await sleep(250); check(tk); await runStep(n - 1, true, tk); done = n; frames.forEach((f) => f.finger.hide(1400)); }
    } catch (e) { if (e !== CANCEL) fail(e); }
    finally { if (tk === token) { busy = -1; setBusyUI(false); paint(); } }
  }

  async function play() {
    const tk = ++token;
    playing = true; paint();
    try {
      if (done >= flow.steps.length) { await resetAll(tk); done = 0; paint(); }
      await sleep(350); check(tk);
      while (done < flow.steps.length) {
        await runStep(done, true, tk);
        done++; paint();
        await sleep(holdOf(flow.steps[done - 1])); check(tk);
      }
      frames.forEach((f) => f.finger.hide(600));
      const next = playAll ? flows[flows.indexOf(flow) + 1] : null;
      if (next) { await sleep(800); check(tk); await select(next, { autoplay: true }); return; }
      playing = false; playAll = false; paint();
    } catch (e) {
      if (e !== CANCEL) { playing = false; fail(e); paint(); }
    }
  }

  function pause() { token++; playing = false; busy = -1; frames.forEach((f) => f.finger.release()); paint(); }

  async function next() {
    if (done >= flow.steps.length) return;
    const tk = ++token; playing = false;
    try { await runStep(done, true, tk); done++; frames.forEach((f) => f.finger.hide(1600)); } catch (e) { if (e !== CANCEL) fail(e); }
    paint();
  }

  function fail(e) {
    console.error(e);
    ctx.toast(`Step ${busy + 1}: ${e.message}`, 'error', 6000);
    failed = { step: busy + 1, message: String(e && e.message || e) };
    busy = -1;
    publish();
  }

  async function select(f, { autoplay = false, step = 0 } = {}) {
    token++;
    playing = false;
    const rebuild = JSON.stringify(surfaceDefs(f)) !== JSON.stringify(surfaceDefs(flow)) || !frames.length;
    flow = f; open.add(f.id); done = 0; failed = null; starts = [];
    syncHash();
    if (rebuild) build();
    paint();
    await jumpTo(step);
    if (autoplay) play();
  }

  // ---------- UI ----------
  let busyUI = false;
  function setBusyUI(v) { busyUI = v; side.classList.toggle('busy', v); ctx.comments.paint(); }

  function syncHash() {
    const q = new URLSearchParams();
    if (done) q.set('step', String(done));
    if (iteration) q.set('iteration', String(iteration));
    ctx.setHash(`#/flow/${encodeURIComponent(flow.id)}${q.toString() ? '?' + q : ''}`);
  }

  function paint() { paintSide(); paintCaption(); paintLabels(); syncHash(); ctx.comments.paint(); publish(); }

  function paintCaption() {
    const i = busy >= 0 ? busy : done - 1;
    const st = flow.steps[i];
    caption.innerHTML = '';
    caption.hidden = !ctx.prefs.captions;
    if (!st) {
      caption.append(h('div', { class: 'cap-in idle' }, h('b', null, flow.title), flow.blurb ? h('p', null, flow.blurb) : null));
      return;
    }
    caption.append(h('div', { class: 'cap-in' },
      h('div', { class: 'cap-top' }, h('span', { class: 'num' }, `${i + 1}/${flow.steps.length}`), st.who ? h('span', { class: 'chip' }, st.who) : null, h('b', null, st.title || '')),
      st.say ? h('p', { html: md(st.say) }) : null));
  }

  // A comment button on a flow (the whole flow) or a step: opens its comments and a composer beside it.
  function noteBtn(anchor, context, count, tasks, label) {
    const b = h('button', { class: 'cm-note' + (count ? ' has' : '') + (tasks ? ' task' : ''), 'data-cm-scope': anchor.scope === 'flow' ? `flow:${anchor.flow}` : `step:${anchor.flow}:${anchor.step}`, title: label, 'aria-label': label,
      html: ctx.comments.icon + (count ? `<b>${count}</b>` : '') });
    b.addEventListener('click', (e) => { e.stopPropagation(); ctx.comments.note(b, anchor, context); });
    return b;
  }
  const flowContext = (f) => ({ kind: 'flow', flow: f.title || f.id, steps: f.steps.map((st, i) => `${i + 1}. ${st.title || '(untitled)'}`) });
  const stepContext = (f, st, i) => ({ kind: 'step', flow: f.title || f.id, step: i + 1, title: st.title || null, who: st.who || null, on: st.on || null, say: st.say || null, actions: actionsOf(st) });

  /** Restart, back, play/pause, next: one set of handlers for the Flows panel and the player bar. */
  function transportButtons() {
    return [
      h('button', { class: 'btn icon', title: 'Restart (Home)', 'aria-label': 'Restart', onclick: () => jumpTo(0), html: '&#x23EE;' }),
      h('button', { class: 'btn icon', title: 'Back one step (←)', 'aria-label': 'Back one step', onclick: () => jumpTo(done - 1), disabled: done === 0, html: '&#x2190;' }),
      h('button', { class: 'btn play', title: 'Play / pause (Space)', onclick: () => (playing ? pause() : play()) }, playing ? 'Pause' : done >= flow.steps.length ? 'Replay' : 'Play'),
      h('button', { class: 'btn icon', title: 'Next step (→)', 'aria-label': 'Next step', onclick: next, disabled: done >= flow.steps.length, html: '&#x2192;' })];
  }
  /** 0.5× 1× 2×: ctx.prefs.speed, shared by the panel and the bar (paintSide repaints both). */
  function speedSeg() {
    const sp = speed();
    return h('div', { class: 'seg', role: 'group', 'aria-label': 'Speed' }, ...[0.5, 1, 2].map((v) => h('button', { class: v === sp ? 'on' : '', 'aria-pressed': String(v === sp), onclick: () => { ctx.prefs.speed = v; ctx.savePrefs(); paintSide(); } }, v + '×')));
  }

  function iterationPicker() {
    if (!variants.length) return null;
    const pick = menu({ title: 'Iteration', class: 'flow-iteration', value: iteration,
      items: [{ value: null, label: 'Base' }, ...variants.map((n) => ({ value: n, label: `Variant ${n}` }))],
      onPick: (value) => {
        if (value === iteration) return;
        iteration = value;
        jumpTo(done);
      } });
    pick.setAttribute('aria-label', 'Iteration');
    return h('div', { class: 'flow-iteration-picker' }, h('span', null, 'Iteration'), pick);
  }

  function toggleOption(key) {
    ctx.prefs[key] = ctx.prefs[key] === false;
    ctx.savePrefs();
    if (key === 'captions') { fit(); paintCaption(); }
    if (key === 'finger' && !ctx.prefs.finger) frames.forEach((f) => f.finger.reset());
    paintSide();
    ctx.renderTopbar();
  }

  function paintSide() {
    side.innerHTML = '';
    const transport = h('div', { class: 'transport' }, ...transportButtons());
    const tg = (label, key) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: ctx.prefs[key] !== false, onchange: () => toggleOption(key) }), label);
    side.append(
      h('div', { class: 'side-head' }, h('b', null, 'Flows'), h('div', { class: 'grow' }), h('span', { class: 'muted' }, `${flows.length}`)),
      transport,
      ...(variants.length ? [iterationPicker()] : []),
      h('div', { class: 'opts' }, speedSeg(),
        tg('Finger', 'finger'),
        tg('Captions', 'captions'),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: playAll, onchange: (e) => { playAll = e.target.checked; paintPlayer(); } }), 'Play all')),
    );
    // How far the review has got: each part narrows the list to it (the flow on stage always stays).
    const sum = ctx.signoff?.summary('flow');
    if (sum) side.append(h('div', { class: 'so-side' }, sum));
    const groups = new Map();
    for (const f of flows) { if (ctx.signoff && f !== flow && !ctx.signoff.matches('flow', f.id)) continue; const g = f.group || 'Flows'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(f); }
    const list = h('div', { class: 'flow-list' });
    for (const [g, items] of groups) {
      list.append(h('h5', null, g));
      for (const f of items) {
        const active = f === flow;
        const item = h('div', { class: 'flow' + (active ? ' on' : '') });
        const running = active && playing;
        const icon = running
          ? '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1.5" width="3" height="9" rx="1"/><rect x="7" y="1.5" width="3" height="9" rx="1"/></svg>'
          : '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M3 1.8v8.4a.6.6 0 0 0 .9.5l6.8-4.2a.6.6 0 0 0 0-1L3.9 1.3a.6.6 0 0 0-.9.5z"/></svg>';
        item.append(h('div', { class: 'flow-head' },
          h('button', { class: 'flow-title', onclick: () => (active ? (open.has(f.id) ? open.delete(f.id) : open.add(f.id), paintSide()) : select(f)) },
            h('span', null, f.title || f.id), active ? null : ctx.signoff?.dot('flow', f.id), h('span', { class: 'muted' }, `${f.steps.length}`)),
          // The flow on stage: its review status, to change it.
          active && ctx.signoff ? ctx.signoff.pill('flow', f.id, { compact: true }) : null,
          noteBtn({ view: 'flow', flow: f.id, scope: 'flow' }, flowContext(f),
            ctx.comments.countScope(`flow:${f.id}`), ctx.comments.tasksWhere((a) => a.scope === 'flow' && a.flow === f.id), `Comment on the whole flow “${f.title || f.id}”`),
          h('button', { class: 'flow-play' + (running ? ' on' : ''), title: running ? 'Pause' : active && done > 0 && done < f.steps.length ? 'Resume' : 'Play this flow', 'aria-label': (running ? 'Pause ' : 'Play ') + (f.title || f.id),
            onclick: () => (active ? (playing ? pause() : play()) : select(f, { autoplay: true })), html: icon })));
        if (active && open.has(f.id)) {
          if (f.blurb) item.append(h('p', { class: 'blurb', html: md(f.blurb) }));
          const ol = h('ol', { class: 'steps' });
          f.steps.forEach((st, i) => {
            const state = i === busy ? 'run' : i < done ? 'done' : 'todo';
            const cur = i === (busy >= 0 ? busy : done - 1);
            ol.append(h('li', { class: `${state}${cur ? ' cur' : ''}`, onclick: () => jumpTo(i + 1, { animateLast: true }) },
              h('span', { class: 'n' }, String(i + 1)),
              h('div', null,
                h('div', { class: 'st-top' }, st.who ? h('span', { class: 'chip' }, st.who) : null, h('span', null, st.title || '(untitled)')),
                cur && st.say ? h('p', { html: md(st.say) }) : null),
              noteBtn({ view: 'flow', flow: f.id, step: i + 1, scope: 'step' }, stepContext(f, st, i),
                ctx.comments.countWhere((a) => a.view === 'flow' && a.flow === f.id && a.scope !== 'flow' && (a.step || 0) === i + 1),
                ctx.comments.tasksWhere((a) => a.view === 'flow' && a.flow === f.id && a.scope !== 'flow' && (a.step || 0) === i + 1), `Comment on step ${i + 1}`)));
          });
          item.append(ol);
        }
        list.append(item);
      }
    }
    side.append(list);
    paintPlayer(); // the bar repaints with the panel: playing, steps, speed
  }

  function paintPlayer() {
    const on = showPlayer();
    stageWrap.classList.toggle('has-player', on);
    player.hidden = !on;
    if (!on) return;
    const n = flow.steps.length;
    const i = busy >= 0 ? busy : done - 1;
    const st = flow.steps[i];
    // The flow picker: the custom dropdown, grouped like the panel. Its label shows the group too.
    const pick = menu({ items: flows.map((f) => ({ value: f.id, label: f.title || f.id, detail: `${f.steps.length} steps`, group: f.group || 'Flows' })),
      value: flow.id, class: 'pl-flow', title: 'Choose a flow', onPick: (id) => { const f = flows.find((x) => x.id === id); if (f && f !== flow) select(f); } });
    pick.querySelector('.fs-menu-cur').replaceChildren(...[flow.group ? h('span', { class: 'pl-group' }, flow.group) : null, h('b', null, flow.title || flow.id)].filter(Boolean));
    const segs = h('div', { class: 'pl-segs' }, ...flow.steps.map((s2, k) => h('button', {
      class: 'pl-seg' + (k < done ? ' done' : '') + (k === busy ? ' run' : '') + (k === i ? ' cur' : ''),
      title: `${k + 1}. ${s2.title || '(untitled)'}`, 'aria-label': `Go to step ${k + 1}: ${s2.title || 'untitled'}`,
      onclick: () => jumpTo(k + 1, { animateLast: true }) })));
    player.replaceChildren(segs, h('div', { class: 'pl-row' },
      pick,
      ctx.present ? null : iterationPicker(),
      ctx.signoff && !ctx.present ? ctx.signoff.pill('flow', flow.id, { compact: true }) : null,
      h('div', { class: 'pl-transport' }, ...transportButtons()),
      h('div', { class: 'pl-step' },
        h('span', { class: 'pl-num' }, `Step ${Math.max(0, i + 1)} / ${n}`),
        h('span', { class: 'pl-title' }, st ? st.title || '' : done ? '' : 'Ready')),
      playAll ? h('span', { class: 'chip info pl-all' }, `Flow ${flows.indexOf(flow) + 1} of ${flows.length}`) : null,
      speedSeg(),
      ctx.present ? null : ctx.recorder?.button({ compact: true }), // in Present it sits with the present controls
      h('button', { class: 'btn icon ghost pl-panel', title: 'Show the sidebar (L)', 'aria-label': 'Show the Flows panel', onclick: () => setCollapsed(false), html: PANEL_ICON })));
  }

  const ro = new ResizeObserver(() => fit());
  ro.observe(stageWrap);
  build();
  paint();
  const startStep = Number(route.params.get('step') || 0);
  if (route.params.get('speed')) ctx.prefs.speed = Number(route.params.get('speed'));
  jumpTo(startStep).then(() => { ready = true; publish(); if (route.params.get('play') === '1') play(); });

  return {
    unmount() { token++; ro.disconnect(); window.removeEventListener('fs-recording', onRecording); if (window.__fsFlow?.id === flow.id) delete window.__fsFlow; frames.forEach((f) => f.destroy()); },
    reload() { jumpTo(done); },
    onTheme(theme) { frames.forEach((f) => f.setTheme(theme)); jumpTo(done); },
    onTweak() { jumpTo(done); },
    sidebar: () => ({ name: 'Flows', open: !collapsed, right: true }),
    toolbarItems: () => ['finger', 'captions'].map((key) => ({
      id: 'flow-' + key, label: key === 'finger' ? 'Finger' : 'Captions', icon: I[key],
      pressed: ctx.prefs[key] !== false, onclick: () => toggleOption(key),
    })),
    onBoard: () => ctx.dockLayers?.paint(),
    /** Record (record.js): back to step 1 during the count, then this flow played to its end (not "Play all"). */
    recordable: () => ({ id: flow.id, prepare: () => jumpTo(0), play: async () => { const all = playAll; playAll = false; try { await play(); } finally { playAll = all; } }, stop: pause }),
    toggleSidebar: () => setCollapsed(!collapsed),
    /** Present on or off, or its frame toggled: rebuild (and replay to this step) only when the device body comes or goes. */
    onPresent() {
      paintPlayer();
      if (bareNow() === builtBare) return fit();
      build();
      jumpTo(done);
    },
    onKey(e) {
      if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); }
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') jumpTo(done - 1);
      else if (e.key === 'Home') jumpTo(0);
    },
    // One step ahead (someone you follow pressed next, or is playing): play that step, with the finger. Further: jump.
    onParams(q) {
      const s = Number(q.get('step') || 0), version = readIteration(q);
      if (version !== iteration) { iteration = version; jumpTo(s); }
      else if (s === done + 1 && busy < 0 && !busyUI) next();
      else if (s !== done && !busyUI) jumpTo(s);
      else ctx.comments.paint();
    },
    onCommentMode(on) { if (on && playing) pause(); },
    onComments() { paintSide(); },
    /** A comment on a step or the whole flow is being opened: show the Flows panel with that flow open. */
    reveal(a) {
      if (collapsed) setCollapsed(false);
      const f = flows.find((x) => x.id === a.flow);
      if (f && !open.has(f.id)) { open.add(f.id); paintSide(); }
    },
  };
}
