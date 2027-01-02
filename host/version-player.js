// Play a flow in two versions at once: the app as it was on the left, as it became on the right, each really running on a server of its
// own (bin/versions.mjs). Both go step by step together: a step only one of them has is played there while the other waits.
import { h, sleep } from './util.js';
import { createFrame, scaled } from './frame.js';
import { deviceTable } from './devices.js';
import { appAddress, fillPath } from './app-url.js';
import { actionsOf, resetFrames, stepRunner, surfacesOf } from './flow-run.js';
import { flowRows, flowsIn } from './version-board-core.js';

const CANCEL = Symbol('cancel'), IS = { new: 'New', gone: 'Removed', changed: 'Changed', same: 'Same' };
const GROUPS = [['changed', 'Changed'], ['new', 'New'], ['gone', 'Removed'], ['same', 'Same steps']];
const icon = { play: '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M3 1.8v8.4a.6.6 0 0 0 .9.5l6.8-4.2a.6.6 0 0 0 0-1L3.9 1.3a.6.6 0 0 0-.9.5z"/></svg>', pause: '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="1"/><rect x="7" y="1.5" width="3" height="9" rx="1"/></svg>' };

/** canvas(): { before, after } as bin/versions.mjs tells them; told(): what the pictures said about the flows, by id; moved(): it may be at another step. → { el, open(flow id, row), go(flow id, row), … } */
export function versionPlayer(ctx, { trees, label, theme, signal, canvas, told, moved }) {
  const over = new AbortController(), here = AbortSignal.any([over.signal, signal]), speed = () => ctx.prefs.speed || 1;
  let id = null, rows = [], marks = true, token = 0, playing = false;
  const sides = Object.fromEntries(['before', 'after'].filter((k) => trees[k]).map((k, i) => [k, side(k, label[trees.before ? i : 1])])), all = Object.values(sides);
  const segs = h('div', { class: 'pl-segs' }), row = h('div', { class: 'pl-row' }), bar = h('div', { class: 'vp-bar', role: 'region', 'aria-label': 'Play both' }, segs, row);
  const panes = h('div', { class: 'vp-panes' }, ...all.map((s) => s.el)), el = h('div', { class: 'vp' }, panes, bar);
  const check = (mine) => { if (mine !== token || here.aborted) throw CANCEL; };

  /** Both apps, from one request that stays open: that is what keeps them running. → { before, after }: promises of { url, app, tweaks }. */
  let request = null;
  const running = () => (request ??= (async () => {
    const r = await fetch(`__fs/git/live?${new URLSearchParams({ ...(trees.before ? { from: trees.before } : {}), to: trees.after })}`, { signal: here });
    if (!r.ok) throw new Error((await r.json()).error);
    const say = {}, apps = Object.fromEntries(['before', 'after'].map((k) => [k, new Promise((yes, no) => { say[k] = (x) => (x.error ? no(new Error(x.error)) : yes(x)); })])), reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    for (const p of Object.values(apps)) p.catch(() => {});
    (async () => {
      for (let rest = ''; ;) { const { value, done } = await reader.read(); if (done) break; const list = (rest + value).split('\n'); rest = list.pop(); for (const x of list.map((y) => JSON.parse(y))) say[x.side](x); }
    })().catch(() => {}).then(() => { request = null; for (const k of ['before', 'after']) { say[k]({ error: 'This version stopped.' }); if (sides[k]) sides[k].version = null; } });
    return apps;
  })().catch((e) => { request = null; throw e; }));
  /** One version: its app, its devices, and how far it got. at: the last row it did, or -1. */
  function side(key, name) {
    const s = { key, name, at: -1, busy: -1, playing: false, token: 0, frames: [], surfaces: [], version: null, wrong: '', flow: null };
    const head = h('header'), stage = h('div', { class: 'vp-stage' }), note = h('div', { class: 'vp-note', role: 'status' });
    s.el = h('section', { class: 'vp-side', 'data-side': key, 'aria-label': name }, head, stage, note);
    const still = (mine) => { if (mine !== s.token || here.aborted) throw CANCEL; };
    let tweaks = {}, devices = {};
    const model = () => canvas()?.[key]?.manifest;
    const address = (path, f) => {
      const { url, app } = s.version, root = `${url}/app/`, d = f.device;
      return appAddress(fillPath(path ?? app.start ?? '', { theme, device: d.id, kind: d.kind, variant: '', ...tweaks }), { entry: app.serve ? root + (app.entry || '') : app.url, root: app.serve ? root : null });
    };
    const env = (f) => { const d = f.device; return { device: { id: d.id, kind: d.kind, os: d.os, w: d.w, h: d.h, safeTop: d.chrome === false ? 0 : d.safeTop || 0, safeBottom: d.chrome === false ? 0 : d.safeBottom || 0 }, theme, tweaks: { ...tweaks }, variant: null, instant: false }; };
    const startOf = (f) => s.surfaces[s.frames.indexOf(f)].path ?? s.version.app.start;
    const act = stepRunner({ frames: () => s.frames, frameFor: (x) => s.frames[Math.max(0, s.surfaces.findIndex((y) => y.id === x))], start: startOf, urlFor: address, envFor: env, speed, finger: () => ctx.prefs.finger !== false, tweak: (k, value) => { tweaks[k] = value; } });

    /** The app of this version, which runs as long as this page does. */
    const connect = async () => { s.version ??= await (await running())[key]; };
    const reset = async (mine) => {
      tweaks = { ...s.version.tweaks, ...(s.flow.tweaks || {}) };
      await resetFrames(s.frames, { envFor: env, byApp: s.flow.reset !== 'reload', check: () => still(mine), load: (f) => f.load(address(startOf(f), f), env(f)) });
    };
    /** Do one row. Nothing to do when this version has no such step. */
    async function one(i, animate, mine) {
      const step = rows[i]?.[key];
      s.busy = i;
      if (animate) paint();
      if (step?.n) for (const a of actionsOf(step.step)) await act(a, step.step, animate, () => still(mine));
      still(mine);
      s.busy = -1; s.at = i;
    }
    // A step that was cut off left the app halfway: start over before the next one (cut).
    s.stop = () => { if (s.busy >= 0) s.cut = true; s.token++; s.playing = false; s.busy = -1; for (const f of s.frames) f.finger.release(); };
    const go = async (work) => {
      const mine = ++s.token;
      s.wrong = '';
      try { await connect(); still(mine); if (s.flow) await work(mine); } catch (e) {
        if (e === CANCEL || here.aborted) throw CANCEL;
        s.stop(); s.wrong = s.at >= 0 && rows[s.at + 1] ? `“${rows[s.at + 1].title}” could not be played. ${e.message}` : e.message; paint(); throw CANCEL;
      }
    };
    /** Right after row i, without playing what comes before it. */
    s.jump = (i, animate = false) => go(async (mine) => {
      s.loading = true; paint();
      try {
        if (!s.frames.length) build();
        await reset(mine);
        s.at = -1; s.cut = false;
        for (let n = 0; n <= (animate ? i - 1 : i); n++) await one(n, false, mine);
      } finally { if (mine === s.token) s.loading = false; }
      if (animate) { await sleep(250); await one(i, true, mine); }
      paint();
    });
    s.step = async (i) => { if (s.cut) await s.jump(i - 1); await go(async (mine) => { await one(i, true, mine); paint(); }); };
    /** On its own: play this version to the end. */
    s.play = async () => {
      const run = s.run = {};
      s.playing = true; paint();
      try {
        if (s.at >= rows.length - 1) { await s.jump(0); s.playing = true; }
        while (s.at < rows.length - 1 && s.playing && s.run === run) {
          await s.step(s.at + 1);
          const mine = s.token;
          if (rows[s.at][key]) await sleep(hold(s, s.at));
          if (s.token !== mine) throw CANCEL;
        }
      } finally { if (s.run === run) { s.playing = false; for (const f of s.frames) f.finger.hide(900); } paint(); }
    };
    function build() {
      const m = model();
      devices = deviceTable(m);
      s.surfaces = surfacesOf(s.flow, { app: s.version.app });
      s.frames = s.surfaces.map((x) => {
        const d = devices[x.device] || devices[m.defaults?.device] || devices['iphone-16'], f = createFrame({ device: d, theme, apart: true, readyTimeout: s.version.app.readyTimeout, keyboard: !!m.defaults?.keyboard });
        f.box = scaled(f, 0.5); f.marks = h('div', { class: 'vp-marks' }); f.screen.append(f.marks);
        stage.append(h('div', { class: 'surface' }, f.box));
        return f;
      });
      fit();
    }
    s.open = () => {
      s.stop(); for (const f of s.frames) f.destroy();
      s.frames = []; stage.replaceChildren(); s.at = -1; s.wrong = '';
      s.flow = model()?.flows?.find((f) => f.id === id) || null;
    };
    s.room = () => ({ w: stage.clientWidth - 32, h: stage.clientHeight - 14 - (parseFloat(getComputedStyle(el).getPropertyValue('--bar')) || 0) });
    s.paint = () => {
      const i = s.busy >= 0 ? s.busy : s.at, now = rows[i], step = now?.[key], last = rows.slice(0, i + 1).filter((r) => r[key]).length, total = rows.filter((r) => r[key]).length, own = (fs, text, title, run, off) => h('button', { class: 'btn icon ghost', 'data-fs': `${key}-${fs}`, title, 'aria-label': `${title}: ${name}`, disabled: off, onclick: run, ...(fs === 'play' ? { html: text } : {}) }, fs === 'play' ? null : text);
      const held = head.contains(document.activeElement) ? document.activeElement.dataset.fs : '';
      head.replaceChildren(...[h('b', null, name), !s.flow ? null : h('span', { class: 'vp-step', title: step?.step.say || null }, step ? `${last}/${total} · ${step.step.title || now.title}` : now ? '–' : ''),
        now && trees.before && now.is !== 'same' && step ? h('span', { class: `vp-is ${now.is}` }, IS[now.is]) : null,
        ...(s.flow && trees.before ? [h('span', { class: 'vp-own', role: 'group', 'aria-label': `Only ${name}` }, own('back', '←', 'Back one step', () => alone(s, () => s.jump(near(s, -1))), near(s, -1) < 0), own('play', s.playing ? icon.pause : icon.play, s.playing ? 'Pause' : 'Play only this', () => (s.playing ? (s.playing = false, paint()) : alone(s, s.play))), own('next', '→', 'Next step', () => alone(s, async () => { const to = near(s, 1); while (s.at < to) await s.step(s.at + 1); }), near(s, 1) < 0))] : [])].filter(Boolean));
      if (held) head.querySelector(`[data-fs="${held}"]`)?.focus();
      const absent = s.flow && now && !step;
      s.el.classList.toggle('absent', !!absent && !s.wrong);
      note.hidden = !(s.wrong || !s.flow || absent || s.loading || !s.version);
      note.replaceChildren(...(s.wrong ? [h('b', null, 'This stopped'), h('span', null, s.wrong)] : !s.flow ? [h('b', null, key === 'before' ? 'This flow is new' : 'This flow was removed'), h('span', null, key === 'before' ? 'There was none before.' : 'It is only in the version before.')]
        : !s.version || s.loading ? [h('i', { class: 'git-spin' }), h('span', null, s.version ? 'Getting there…' : 'Starting this version…')] : absent ? [h('b', null, now.is === 'new' ? 'No such step yet' : 'This step was removed'), h('span', null, `“${now.title}” is only in ${label[now.is === 'new' ? 1 : 0]}.`)] : []));
      // What looks different once the step is done.
      for (const f of s.frames) {
        const on = marks && key === 'after' && trees.before && s.busy < 0 && !s.loading && now?.is === 'changed' && now.where && step.surface.id === s.surfaces[s.frames.indexOf(f)].id, d = f.device, top = d.kind === 'desktop' && d.chrome !== false ? 38 : 0;
        f.marks.replaceChildren(...(!on || d.over ? [] : (now.where.length ? now.where : [{ x: 0, y: top / (d.h + top), w: 1, h: d.h / (d.h + top), all: true }]).map((r) => { const b = h('i', { class: r.all ? 'all' : '' }); Object.assign(b.style, { left: r.x * d.w + 'px', top: r.y * (d.h + top) - top + 'px', width: r.w * d.w + 'px', height: r.h * (d.h + top) + 'px' }); return b; })));
      }
    };
    return s;
  }
  const hold = (s, i) => (rows[i]?.[s.key]?.step.hold ?? canvas()?.[s.key]?.manifest.flowDefaults?.hold ?? 1800) / speed();
  /** The next or the previous row that this version has, or -1. */
  function near(s, by) { let i = s.at + by; while (rows[i] && !rows[i][s.key]) i += by; return rows[i] ? i : -1; }
  const quiet = (p) => p.catch((e) => { if (e !== CANCEL) console.error(e); });
  /** One version on its own: playing both stops. */
  function alone(s, run) { if (playing) halt(); s.stop(); paint(); return quiet(Promise.resolve(run())); }

  // ---------- both ----------
  const live = () => all.filter((s) => s.flow), at = () => Math.max(...live().map((s) => s.at));
  function halt() { token++; playing = false; for (const s of all) s.stop(); }
  const together = (run) => Promise.all(live().map((s) => run(s)));
  /** Both right after row i; animate: play that row. */
  async function jump(i, animate) { halt(); paint(); await quiet(together((s) => s.jump(Math.max(0, Math.min(i, rows.length - 1)), animate))); paint(); }
  /** Bring the one that is behind to where the other is. */
  const meet = async () => { const to = at(); await together((s) => (s.at === to && s.busy < 0 && !s.cut ? null : s.jump(Math.max(0, to)))); };
  async function play() {
    halt(); const mine = token;
    playing = true; paint();
    try {
      if (at() >= rows.length - 1) await together((s) => s.jump(0)); else await meet();
      check(mine); await sleep(350); check(mine);
      while (playing && at() < rows.length - 1) {
        const i = at() + 1;
        await together((s) => s.step(i)); check(mine); paint();
        await sleep(Math.max(...live().filter((s) => rows[i][s.key]).map((s) => hold(s, i)))); check(mine);
      }
    } catch (e) { if (e !== CANCEL) console.error(e); }
    if (mine === token) { playing = false; for (const s of all) for (const f of s.frames) f.finger.hide(900); }
    paint();
  }
  /** The step that is being played is played to its end. */
  function pause() { playing = false; paint(); }
  async function next() {
    if (at() >= rows.length - 1) return;
    halt(); const mine = token; paint();
    await quiet((async () => { await meet(); check(mine); const i = at() + 1; await together((s) => s.step(i)); })());
    paint();
  }
  /** To the next step that differs. Its own action is played, so it can be seen. */
  function nextChange() { const i = at(), list = rows.map((r, n) => (r.is === 'same' ? -1 : n)).filter((n) => n >= 0), to = list.find((n) => n > i) ?? list[0]; if (to !== undefined) jump(to, true); }

  function paint() {
    if (!id || here.aborted) return;
    for (const s of all) s.paint();
    const busy = Math.max(...live().map((s) => s.busy)), now = busy >= 0 ? busy : at(), held = bar.contains(document.activeElement) ? document.activeElement.dataset.fs : '', compare = !!trees.before;
    segs.replaceChildren(...rows.map((r, n) => h('button', { class: `pl-seg ${compare ? r.is : ''}${n < now ? ' done' : ''}${n === now ? ' cur' : ''}${n === busy ? ' run' : ''}`, 'data-fs': 'both-row-' + n, title: `${n + 1}. ${r.title}${compare && r.is !== 'same' ? ` · ${IS[r.is]}` : ''}`, 'aria-label': `Go to ${r.title}${compare ? `, ${IS[r.is].toLowerCase()}` : ''}`, 'aria-current': n === now ? 'step' : null, onclick: () => jump(n, n > 0) })));
    const list = flowsIn(canvas().before, canvas().after, told()), said = (is) => rows.filter((r) => r.is === is).length, button = (fs, title, run, off, more) => h('button', { class: 'btn icon', 'data-fs': fs, title, 'aria-label': title, onclick: run, disabled: off, ...more });
    const known = told().get(id), some = !compare ? [] : !live().length || live().length < 2 ? [h('span', { class: live()[0]?.key === 'after' ? 'new' : 'gone' }, live()[0]?.key === 'after' ? 'New flow' : 'Removed flow')] : [['new', 'new'], ['gone', 'removed'], ['changed', 'changed']].filter(([is]) => said(is)).map(([is, word]) => h('span', { class: is }, `${said(is)} ${word}`)), apart = live().length > 1 && !playing && live()[0].at !== live()[1].at;
    row.replaceChildren(...[
      h('select', { class: 'git-into vp-pick', 'data-fs': 'both-flow', 'aria-label': 'Flow', onchange: (e) => open(e.target.value) }, ...(compare ? GROUPS : [['new', 'Flows']]).filter(([is]) => list.some((f) => f.is === is)).map(([is, name]) => h('optgroup', { label: name }, ...list.filter((f) => f.is === is).map((f) => h('option', { value: f.id, selected: f.id === id }, f.title))))),
      h('div', { class: 'pl-transport' }, button('both-restart', 'Restart both (Home)', () => jump(0), false, { html: '&#x23EE;' }), button('both-back', 'Both back one step (←)', () => jump(at() - 1), at() < 1, { html: '&#x2190;' }),
        h('button', { class: 'btn play', 'data-fs': 'both-play', title: 'Play or pause both (Space)', onclick: () => (playing ? pause() : play()) }, playing ? 'Pause' : at() >= rows.length - 1 ? 'Replay both' : 'Play both'), button('both-next', 'Both to the next step (→)', next, at() >= rows.length - 1, { html: '&#x2192;' })),
      h('div', { class: 'vp-says' }, h('b', null, rows[now]?.title || ''), h('small', null, ...(apart ? ['They are at different steps. Playing both brings them together.'] : [...some, !compare || live().length < 2 || known?.is === 'error' ? null : !known?.steps ? 'Still looking for what looks different…' : some.length ? null : 'Every step looks the same'].filter(Boolean)))),
      compare && rows.some((r) => r.is !== 'same') && live().length > 1 ? h('button', { class: 'btn', 'data-fs': 'both-change', title: 'Go to the next step that differs (N)', onclick: nextChange }, 'Next change') : null,
      compare ? h('button', { class: 'btn ghost vp-mark' + (marks ? ' on' : ''), 'data-fs': 'both-marks', 'aria-pressed': String(marks), title: 'Outline what looks different', onclick: () => { marks = !marks; paint(); } }, 'Outlines') : null,
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Speed' }, ...[0.5, 1, 2].map((v) => h('button', { class: v === speed() ? 'on' : '', 'aria-pressed': String(v === speed()), 'data-fs': 'both-speed-' + v, onclick: () => { ctx.prefs.speed = v; ctx.savePrefs(); paint(); } }, v + '×'))),
    ].filter(Boolean));
    if (held) bar.querySelector(`[data-fs="${held}"]`)?.focus();
    moved?.();
  }

  /** Both at one size, so a larger button is a larger button. */
  function fit() {
    const each = all.filter((s) => s.frames.length);
    if (!each.length || !el.clientWidth) return;
    const sum = (x) => x.reduce((a, b) => a + b, 0), scale = (s, down) => {
      const { w, h: high } = s.room(), wide = s.frames.map((f) => f.outerW), tall = s.frames.map((f) => f.outerH), gaps = 28 * (s.frames.length - 1);
      return down ? Math.min(w / Math.max(...wide), (high - gaps) / sum(tall)) : Math.min((w - gaps) / sum(wide), high / Math.max(...tall));
    };
    // Several devices: beside each other or under each other, whichever is larger. The same in both.
    const [flat, stacked] = [false, true].map((down) => Math.min(1, ...each.map((s) => scale(s, down)))), size = Math.max(flat, stacked);
    panes.classList.toggle('down', stacked > flat);
    for (const s of each) for (const f of s.frames) { f.box.setScale(Math.max(0.05, size)); f.marks.style.setProperty('--z', size); }
  }
  new ResizeObserver(fit).observe(panes);

  function keys(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.target.closest?.('select, input, textarea') || (e.key === ' ' && e.target.closest?.('button'))) return false;
    const run = { ' ': () => (playing ? pause() : play()), ArrowRight: next, ArrowLeft: () => at() > 0 && jump(at() - 1), Home: () => jump(0), n: nextChange, N: nextChange }[e.key];
    if (!run) return false;
    e.preventDefault(); run(); return true;
  }
  window.addEventListener('keydown', (e) => {
    if (!el.isConnected || el.hidden) return;
    // A key pressed inside an app comes here from its bridge: it is for this player, not for the workspace behind it.
    if (!e.isTrusted) e.stopImmediatePropagation();
    keys(e);
  }, { capture: true, signal: here });
  here.addEventListener('abort', () => { for (const s of all) { s.stop(); for (const f of s.frames) f.destroy(); } }, { once: true });

  async function open(flow, to = 0, animate = false) {
    halt(); id = flow;
    rows = flowRows(id, canvas().before, canvas().after, told().get(id)?.steps);
    for (const s of all) s.open();
    paint();
    await jump(to, animate);
  }
  return {
    el, open, go: (flow, to) => (flow === id ? jump(to, to > 0) : open(flow, to, to > 0)), flow: () => id, row: () => Math.max(0, at()),
    /** The pictures said more about what differs. */
    refresh() { if (!id) return; const more = flowRows(id, canvas().before, canvas().after, told().get(id)?.steps); if (more.length === rows.length) { rows = more; paint(); } },
    pause: () => { halt(); paint(); },
    /** The page is shown: make it fit. */
    shown: fit,
    close: () => over.abort(),
  };
}
