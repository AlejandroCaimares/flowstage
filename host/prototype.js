import { clipItems } from './clip.js';
import { paintFigmaWaiting } from './figma-import-ui.js';
// Prototype: the live app in its device(s). States list on the left, Record to turn clicks into a flow.
import { I } from './design-icons.js';
import { h, md, fitScale } from './util.js';
import { menu } from './menu.js';
import { variationMenu } from './variations.js';
import { a11yItems } from './a11y.js';
import { createFrame, scaled } from './frame.js';
import { followsScreen } from './live-frames-core.js';
import { applyOrder, reorderable } from './reorder.js';
import { compareItems } from './compare-entry.js';
import { gridHash } from './grid-core.js';

export function mountPrototype(root, ctx, route) {
  const m = ctx.manifest;
  const screens = m.screens || [];
  const side = h('aside', { class: 'side left' });
  const stage = h('div', { class: 'stage', 'data-mp-key': 'stage' });
  root.append(side, stage);

  // Surfaces: one device by default; prototype.surfaces shows several apps side by side (e.g. web + phone).
  const defs = (m.prototype && m.prototype.surfaces) || [{ id: 'main', path: m.app.start }];
  const surfaces = defs.map((s) => ({ ...s, current: null, tweaks: null }));
  // Every experience is selectable: a screen on a device no surface covers (a kiosk iPad, a web dashboard) gets a surface of its own.
  // A Figma import has a size for every screen. Those are pages of one app: a single device takes the size of the screen it shows.
  const follows = followsScreen(m);
  if (follows) Object.assign(surfaces[0], { follows, device: (screens.find((x) => x.path === surfaces[0].path) || screens.find((x) => x.device)).device });
  else for (const sc of screens) {
    if (sc.variantOf || !sc.device || sc.surface || surfaces.some((x) => x.device === sc.device)) continue;
    if (sc.device === m.defaults?.device && surfaces.some((x) => !x.device)) continue;
    const d = ctx.device(sc.device);
    surfaces.push({ id: sc.device, label: d.label, device: sc.device, path: sc.path, derived: true, current: null, tweaks: null });
  }
  // The order apps sit in, left to right (drag a device by its label, or ‹ ›). Remembered.
  const sortSurfaces = () => { const o = applyOrder(surfaces.map((x) => x.id), ctx.prefs.protoOrder); surfaces.sort((a, b) => o.indexOf(a.id) - o.indexOf(b.id)); };
  sortSurfaces();
  let frames = [];
  let re = null;
  let switchEl = null;
  // #/prototype/<screen> reads like ?screen=<screen> (short present links: #/prototype/menu?present=1).
  if (route.arg && !route.params.has('screen') && screens.some((x) => x.id === route.arg)) route.params.set('screen', route.arg);
  let selected = route.params.get('screen');
  let builtBare = false; // frames were built without the device body (present, frame off)
  const multi = () => surfaces.length > 1;
  const ids = (list) => surfaces.filter((x) => list.includes(x.id)).map((x) => x.id); // in surface order
  // Which apps are on stage: one, some or all of them, side by side.
  let shownIds = (() => {
    const saved = (ctx.prefs.protoShown || []).filter((id) => surfaces.some((x) => x.id === id));
    if (saved.length) return ids(saved);
    if (ctx.prefs.protoSolo && surfaces.some((x) => x.id === ctx.prefs.protoSolo)) return [ctx.prefs.protoSolo];
    return surfaces.map((x) => x.id);
  })();
  // On a real device (#/device) one app fills the screen: the first of those shown.
  const shown = () => { const l = surfaces.filter((x) => shownIds.includes(x.id)); return ctx.deviceMode ? l.slice(0, 1) : l; };

  function envFor(f) {
    const { tweaks, variant } = f.surface;
    f.envExtra = { variant: variant ?? null, ...(tweaks && { tweaks: { ...ctx.prefs.tweaks, ...tweaks } }) };
    return ctx.env(f.device, f.envExtra);
  }
  function loadFrame(f) {
    const s = f.surface;
    return f.load(ctx.url(s.current, f.device, s.tweaks, s.variant), envFor(f));
  }
  let recording = null; // { steps: [], start: [{id, path, device}] }
  let collapsed = !!ctx.prefs.statesCollapsed;
  function setCollapsed(v) { collapsed = v; ctx.prefs.statesCollapsed = v; ctx.savePrefs(); paintSide(); ctx.renderTopbar(); }

  // ---------- devices: each app picks its own, from the sizes that fit it ----------
  const KINDS = [['phone', 'Phones'], ['tablet', 'Tablets'], ['desktop', 'Web']];
  const baseDevice = (s) => s.device || m.defaults?.device || 'iphone-16';
  function deviceOf(s) {
    // Phone drives (Open on device): the app the phone shows takes the phone's size.
    if (ctx.peerDevice && (!ctx.peerDevice.surface || ctx.peerDevice.surface === s.id)) return ctx.peerDevice;
    const pick = (ctx.prefs.appDevice || {})[s.id];
    return ctx.device(pick && ctx.devices[pick] ? pick : baseDevice(s));
  }
  /** Device kinds an app is made for: "fits" in the manifest, everything if "responsive", else from its own device. */
  function fitsOf(s) {
    if (s.responsive || (s.id === 'main' && m.prototype && m.prototype.responsive)) return ['phone', 'tablet', 'desktop'];
    if (s.fits) return s.fits;
    return ctx.device(baseDevice(s)).kind === 'desktop' ? ['desktop'] : ['phone', 'tablet'];
  }
  function setAppDevice(s, id) {
    const map = (ctx.prefs.appDevice = { ...(ctx.prefs.appDevice || {}) });
    if (id === baseDevice(s)) delete map[s.id]; else map[s.id] = id;
    ctx.savePrefs();
    build();
  }
  function devicePicker(f) {
    const s = f.surface;
    const every = !!(ctx.prefs.allSizes || {})[s.id];
    const kinds = every ? KINDS.map((k) => k[0]) : fitsOf(s);
    const cur = f.device.id, base = baseDevice(s);
    const list = Object.values(ctx.devices);
    const items = [];
    for (const [k, g] of KINDS) {
      if (!(kinds.includes(k) || ctx.devices[cur].kind === k)) continue;
      for (const d of list) if (d.kind === k && !(s.follows && m.devices?.[d.id] && d.id !== cur) && (kinds.includes(k) || d.id === cur))
        items.push({ value: d.id, label: d.label, detail: `${d.w} × ${d.h}${d.id === base ? ' · default' : ''}`, group: g });
    }
    items.push({ value: every ? '__fit' : '__every', label: every ? 'Only sizes that fit this app' : 'Show every size…', action: true });
    return menu({ items, value: cur, class: 'dev', title: `Device for ${s.label || s.id}`, onPick: (v) => {
      if (v === '__every' || v === '__fit') {
        ctx.prefs.allSizes = { ...(ctx.prefs.allSizes || {}), [s.id]: v === '__every' }; ctx.savePrefs();
        paintLabels();
        if (v === '__every') setTimeout(() => f.labelEl.querySelector('.fs-menu-btn')?.open?.(), 0);
        return;
      }
      setAppDevice(s, v);
    } });
  }

  // ---------- where a frame is now (for comment pins) ----------
  /** The URL the app is on now: read live when same-origin (the app moves on as people click), else the last one loaded. */
  function hrefOf(f) {
    try { const u = f.iframe.contentWindow.location.href; if (u && u !== 'about:blank') return u; } catch {}
    return f.href || f.url || ''; // another origin: what the bridge last said, else the last URL loaded
  }
  const norm = (u) => { try { const x = new URL(u, location.href); return x.origin + x.pathname.replace(/\/index\.html$/, '/') + x.search + (x.hash === '#' ? '' : x.hash); } catch { return u; } };
  /** The listed screen a frame shows, if its URL is one (the selected screen wins a tie: variants can share a URL). */
  function screenOf(f) {
    const now = norm(hrefOf(f));
    const hit = (sc) => sc && (sc.variant ?? null) === (f.surface.variant ?? null) && norm(ctx.url(sc.path, f.device, sc.tweaks, sc.variant)) === now;
    const sel = screens.find((x) => x.id === selected);
    if (hit(sel) && appOf(sel) === f.surface) return sel;
    return screens.find((sc) => appOf(sc) === f.surface && hit(sc)) || null;
  }
  /** The frame's state as a path ctx.url turns back into the same URL. */
  function pathOf(f) {
    const href = hrefOf(f), root = ctx.url('/', f.device).replace(/\/$/, '');
    return href.startsWith(root) ? href.slice(root.length) : href;
  }
  // Apps move between states on their own; pins follow.
  let lastHrefs = '';
  const watch = setInterval(() => {
    const now = frames.map(hrefOf).join('|');
    if (now !== lastHrefs) {
      lastHrefs = now; ctx.comments.paint();
      // A link inside the app led to a screen of another size.
      const f = follows && !recording && frames[0], sc = f && screenOf(f);
      if (sc?.device && ctx.device(sc.device).w + 'x' + ctx.device(sc.device).h !== ctx.device(baseDevice(f.surface)).w + 'x' + ctx.device(baseDevice(f.surface)).h) openScreen(sc);
    }
  }, 700);

  function onEvent(f, msg) {
    if (msg.event === 'ready') ctx.comments.paint();
    if (msg.event === 'ready') {
      paintLabels();
      if (recording) f.rpc('record', { on: true }).catch(() => {});
    } else if (msg.event === 'state') paintLabels();
    else if (msg.event === 'record' && recording) {
      const s = f.surface;
      if (msg.rect) f.flash(msg.rect);
      const a = msg.action;
      const title = a.type != null ? `Types “${a.text}”` : `Taps “${msg.label}”`;
      recording.steps.push({ on: shown().length > 1 ? s.id : undefined, title, do: a });
      paintSide();
    }
  }

  const bareNow = () => ctx.present && ctx.prefs.presentFrame === false;
  function build() {
    frames.forEach((f) => f.destroy());
    builtBare = bareNow();
    stage.innerHTML = '';
    ctx.live.clear();
    const row = h('div', { class: 'stage-row' });
    const sc = selected && screens.find((x) => x.id === selected);
    frames = shown().map((s) => {
      const d = deviceOf(s);
      const f = createFrame({ device: d, theme: ctx.prefs.theme, onEvent, readyTimeout: m.app.readyTimeout, chrome: builtBare && d.kind === 'desktop' ? false : d.chrome, bezel: !builtBare, keyboard: !!m.defaults?.keyboard });
      ctx.live.add(f);
      f.surface = s;
      f.surfaceId = s.id;
      const box = scaled(f, 1, () => { ctx.comments.rescale(); ctx.design.rescale(); });
      // Comment pins on the screen: a listed screen's pins wherever it shows, else this app's own state.
      f.screen.append(ctx.comments.layer({ w: d.w, h: d.h, device: d.id, radius: f.screen.style.borderRadius, key: 'app:' + s.id,
        shows: () => screenOf(f)?.id, epoch: () => hrefOf(f) + (f.bridge ? '|b' : ''),
        resolve: (t) => (f.bridge ? f.rpc('rect', { target: t, timeout: 1500 }).then((r) => r && { x: r.x + r.w / 2, y: r.y + r.h / 2 }) : null),
        inspect: (x, y, how) => (f.bridge ? f.rpc('inspect', { x, y, ...how }, 1500) : null),
        anchor: () => { const sc2 = screenOf(f); return sc2 ? { view: 'prototype', screen: sc2.id, surface: s.id } : { view: 'prototype', surface: s.id, path: pathOf(f) }; },
        match: (c) => { const a = c.anchor; if (a.view === 'flow') return false; const sc2 = screenOf(f); return sc2 ? a.screen === sc2.id : !a.screen && a.surface === s.id && a.path === pathOf(f); } }));
      // Design mode: select and change layers on this screen (a preview over the app).
      f.screen.append(ctx.design.layer(f, { wheel: true, screen: () => screenOf(f)?.id, name: () => screenOf(f)?.title || s.label || s.id,
        anchor: () => { const sc2 = screenOf(f); return sc2 ? { view: 'prototype', screen: sc2.id, surface: s.id } : { view: 'prototype', surface: s.id, path: pathOf(f) }; } }));
      const label = h('div', { class: 'frame-label' });
      f.labelEl = label;
      row.append(h('div', { class: 'surface' }, label, box));
      f.box = box;
      if (s.current == null) s.current = sc && appOf(sc) === s ? sc.path : s.path ?? m.app.start;
      return f;
    });
    stage.append(row);
    re = reorderable(row, frames.map((f) => ({ id: f.surfaceId, wrap: f.box.parentElement })), shownIds, (order) => {
      // Slot the new order of the apps on stage back into the full order (apps off stage keep their places).
      const all = surfaces.map((x) => x.id);
      let n = 0;
      ctx.prefs.protoOrder = all.map((id) => (order.includes(id) ? order[n++] : id));
      ctx.savePrefs();
      sortSurfaces();
      shownIds = ids(shownIds);
      if (switchEl) { const next = viewSwitch(); switchEl.replaceWith(next); switchEl = next; }
      syncHash();
    });
    switchEl = multi() && !ctx.deviceMode ? viewSwitch() : null;
    if (switchEl) stage.append(switchEl);
    fit();
    frames.forEach(loadFrame);
    paintLabels();
    fit(); // labels are measured now
  }

  /** All | each app as a pill: click = only that app, + = add it side by side, × = take it away. */
  function viewSwitch() {
    const KIND = { phone: 'Phone', tablet: 'Tablet', desktop: 'Web' };
    const allOn = shownIds.length === surfaces.length;
    // Split-screen icons: + puts an app next to the others, − takes it out of the comparison.
    const split = (sign) => `<svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><rect x="1.5" y="2.5" width="15" height="11" rx="2.2"/><path d="M9 2.5v11"/>${sign === '+' ? '<path d="M12.75 6.2v3.6M10.95 8h3.6"/>' : '<path d="M10.95 8h3.6"/>'}</svg>`;
    const pills = surfaces.map((s) => {
      const on = shownIds.includes(s.id);
      const name = s.label || s.id;
      return h('div', { class: 'app-pill' + (on ? ' on' : '') },
        h('button', { class: 'main', 'data-tip': on && shownIds.length === 1 ? `Showing ${name}` : `Show only ${name}`, 'aria-label': `Show only ${name}`, onclick: () => setShown([s.id]) },
          name, h('small', null, KIND[deviceOf(s).kind] || '')),
        on
          ? (shownIds.length > 1 ? h('button', { class: 'mini', 'data-tip': 'Remove from comparison', 'aria-label': `Remove ${name} from comparison`, onclick: () => setShown(shownIds.filter((x) => x !== s.id)), html: split('-') }) : null)
          : h('button', { class: 'mini add', 'data-tip': 'Compare side by side', 'aria-label': `Compare ${name} side by side`, onclick: () => setShown([...shownIds, s.id]), html: split('+') }));
    });
    return h('div', { class: 'view-switch' },
      h('div', { class: 'apps' },
        h('button', { class: 'all' + (allOn ? ' on' : ''), 'data-tip': 'Compare every app side by side', onclick: () => setShown(surfaces.map((x) => x.id)) }, 'All'),
        ...pills));
  }

  function setShown(list) {
    const next = ids(list);
    if (!next.length || next.join() === shownIds.join()) return;
    shownIds = next;
    ctx.prefs.protoShown = next; ctx.savePrefs();
    syncHash();
    build();
  }

  function syncHash() {
    const q = new URLSearchParams();
    if (selected) q.set('screen', selected);
    if (multi() && shownIds.length < surfaces.length) q.set('apps', shownIds.join(','));
    ctx.setHash('#/prototype' + (q.toString() ? '?' + q : ''));
  }

  function fit() {
    if (!frames.length) return;
    if (ctx.deviceMode) return frames.forEach((f) => f.box.setScale(1)); // a real device: the app at its own size
    // Present: no labels or app switch, a thin margin, and the device may grow past 1:1 to fill the screen.
    const p = ctx.present;
    const pad = p ? 24 : 64, gap = 56, labelH = p ? 0 : 38 + (multi() ? 44 : 0);
    const W = stage.clientWidth - pad * 2 - gap * (frames.length - 1);
    const H = stage.clientHeight - pad * 2 - labelH;
    const s = fitScale(frames, W, H, p ? Infinity : 1);
    frames.forEach((f) => f.box.setScale(s));
  }

  let labelsDirty = false;
  function paintLabels() {
    frames.forEach((f) => {
      const s = f.surface;
      const c = re ? re.controls(s.id) : {};
      paintFigmaWaiting(ctx, screenOf(f), f);
      f.labelEl.innerHTML = '';
      f.labelEl.append(...[
        c.grip,
        h('span', { class: 'dot ' + (f.bridge ? 'ok' : 'url'), title: f.bridge ? 'Bridge connected' : 'No bridge: URL states only' }),
        multi() || s.label ? h('b', null, s.label || s.id) : null,
        devicePicker(f),
        f.state ? h('span', { class: 'state' }, f.state) : null,
        gridBtn(f),
        signoffPill(f),
        !recording && !ctx.deviceMode ? variationMenu(ctx, { screen: screenOf(f), frame: f }, screenOf(f) && !ctx.present ? [...clipItems(ctx, screenOf(f)), ...compareItems(ctx, screenOf(f), () => null), ...a11yItems(ctx, { screen: screenOf(f), frame: f })] : []) : null,
        c.left, c.right,
      ].filter(Boolean));
    });
    if (re) re.paint();
  }

  /** The screen in this frame across tweak values, side by side (the state grid). */
  function gridBtn(f) {
    const sc = screenOf(f) || (selected && appOf(screens.find((x) => x.id === selected) || {}) === f.surface ? screens.find((x) => x.id === selected) : null);
    if (!sc || ctx.present) return null;
    return h('button', { class: 'fl-grid', title: `See “${sc.title || sc.id}” across tweak values, side by side (state grid)`, onclick: () => ctx.go(gridHash({ screen: sc.id })),
      html: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg><span>Grid</span>' });
  }

  /** The review status of the listed screen in this frame (the same screen as Grid). */
  function signoffPill(f) {
    const sc = screenOf(f) || (selected && appOf(screens.find((x) => x.id === selected) || {}) === f.surface ? screens.find((x) => x.id === selected) : null);
    return sc && !ctx.present && ctx.signoff ? ctx.signoff.pill('screen', sc.id, { compact: true }) : null;
  }

  // ---------- side ----------
  function paintSide() {
    // Leave the content in place during the closing animation.
    side.classList.toggle('gone', collapsed && !recording);
    if (collapsed && !recording) return;
    side.replaceChildren();
    if (recording) return paintRecorder();
    const tabbed = !!ctx.dockLayers?.enabled();
    side.append(h('div', { class: 'side-head' + (tabbed ? ' tabbed' : '') }, tabbed ? null : h('b', null, 'States'),
      tabbed ? null : h('div', { class: 'grow' }),
      ctx.static || ctx.guest ? null : h('button', { class: 'btn rec' + (tabbed ? ' wide' : ''), title: 'Click through the prototype; each tap becomes a flow step', onclick: startRec }, h('i'), tabbed ? 'Record a state' : 'Record')));
    if (!screens.length) {
      side.append(h('p', { class: 'empty' }, 'No screens yet. Add "screens" to flowstage.json: each one is a state of the app the URL can open.'));
      return;
    }
    // How far the review has got: each part narrows the list to it.
    const sum = ctx.signoff?.summary('screen');
    if (sum) side.append(h('div', { class: 'so-side' }, sum));
    const sections = (m.canvas && m.canvas.sections) || [];
    const listed = new Set(sections.flatMap((x) => x.screens || []));
    const groups = sections.map((x) => [x.title, x.screens || []]);
    const rest = screens.filter((s) => !listed.has(s.id)).map((s) => s.id);
    if (rest.length) groups.push([sections.length ? 'Other' : 'Screens', rest]);
    for (const [title, ids] of groups) {
      const inList = ids.filter((id) => !ctx.signoff || ctx.signoff.matches('screen', id) || id === selected);
      if (!inList.length) continue;
      side.append(h('h5', null, title));
      const ul = h('ul', { class: 'states' });
      inList.forEach((id) => {
        const sc = screens.find((s) => s.id === id);
        if (!sc) return;
        ul.append(h('li', { class: id === selected ? 'on' : '', onclick: () => openScreen(sc) },
          h('span', { class: 'n' }, String(screens.indexOf(sc) + 1)),
          h('span', null, sc.title || sc.id),
          ctx.signoff?.dot('screen', sc.id),
          ctx.comments.badge(ctx.comments.countWhere((a) => a.view !== 'flow' && a.screen === sc.id)),
          multi() ? h('span', { class: 'chip' }, appOf(sc).label || appOf(sc).id) : null));
      });
      side.append(ul);
    }
    const sc = screens.find((s) => s.id === selected);
    if (sc && sc.notes) side.append(h('div', { class: 'notes', html: md(sc.notes) }));
  }

  /** The app a screen shows in: the one it names, else the one on its device, else the one on the default device, else the first. */
  function appOf(sc) {
    let s = sc.surface ? surfaces.find((x) => x.id === sc.surface) : null;
    if (!s && sc.device) s = surfaces.find((x) => baseDevice(x) === sc.device);
    return s || surfaces.find((x) => !x.device) || surfaces[0];
  }

  /** Load a screen into its app. focus: show only that app. Otherwise its app joins the stage if it isn't there. */
  function openScreen(sc, { focus = false, tweaks = null } = {}) {
    const s = appOf(sc);
    // Only the selected screen runs a variant. A surface left in the comparison returns to base.
    for (const other of surfaces) {
      if (other === s || !other.variant) continue;
      other.variant = null;
      const f = frames.find((frame) => frame.surface === other);
      if (f) loadFrame(f);
    }
    selected = sc.id;
    s.variant = sc.variant ?? null;
    s.current = sc.path;
    // tweaks: values that win over the screen's own (a cell opened from the state grid).
    s.tweaks = tweaks ? { ...(sc.tweaks || {}), ...tweaks } : sc.tweaks || null;
    const resized = s.follows && sc.device && sc.device !== s.device;
    if (resized) s.device = sc.device;
    let next = shownIds;
    if (focus || ctx.deviceMode) next = [s.id];
    else if (!shownIds.includes(s.id)) next = shownIds.length === 1 ? [s.id] : ids([...shownIds, s.id]);
    const rebuild = next.join() !== shownIds.join();
    if (rebuild) { shownIds = next; ctx.prefs.protoShown = next; ctx.savePrefs(); }
    syncHash();
    if (rebuild || resized) build();
    else { const f = frames.find((x) => x.surface === s); if (f) loadFrame(f); }
    paintSide();
  }

  /** Present: ← / → walk the listed screens in manifest order. */
  function stepScreen(dir) {
    if (!screens.length) return;
    const i = screens.findIndex((x) => x.id === selected);
    const n = i < 0 ? (dir > 0 ? 0 : screens.length - 1) : Math.max(0, Math.min(screens.length - 1, i + dir));
    if (n !== i) { openScreen(screens[n]); ctx.dockLayers?.paint(); }
  }

  // ---------- recorder ----------
  function startRec() {
    ctx.dockLayers?.showSidebar();
    collapsed = false;
    recording = { steps: [], start: frames.map((f) => ({ id: f.surface.id, path: f.surface.current, device: f.device.id })) };
    // Start from a clean copy of the current state, so the flow replays the same way. Recording turns on at "ready".
    const hadBridge = frames.some((f) => f.bridge);
    frames.forEach(loadFrame);
    if (!hadBridge) ctx.toast('Recording needs the bridge in the app (flowstage-bridge.js).', 'error', 5000);
    paintSide(); ctx.renderTopbar();
  }

  function stopRec() {
    frames.forEach((f) => f.bridge && f.rpc('record', { on: false }).catch(() => {}));
    recording = null;
    paintSide(); ctx.renderTopbar();
  }

  function paintRecorder() {
    const r = recording;
    const name = h('input', { class: 'fs-input', placeholder: 'Flow name', value: r.name || '' , oninput: (e) => (r.name = e.target.value) });
    const group = h('input', { class: 'fs-input', placeholder: 'Group (e.g. Happy path)', value: r.group || 'Recorded', oninput: (e) => (r.group = e.target.value) });
    side.append(
      h('div', { class: 'side-head rec-on' }, h('i', { class: 'recdot' }), h('b', null, 'Recording'), h('div', { class: 'grow' }),
        h('button', { class: 'btn ghost', onclick: stopRec }, 'Cancel')),
      h('p', { class: 'muted pad' }, 'Use the prototype. Each tap and each typed field becomes a step. Rename steps here; ask the agent to write the captions.'),
      h('div', { class: 'pad col' }, name, group),
    );
    const ol = h('ol', { class: 'rec-steps' });
    r.steps.forEach((st, i) => {
      const t = h('input', { class: 'fs-input slim', value: st.title, oninput: (e) => (st.title = e.target.value) });
      ol.append(h('li', null, h('span', { class: 'n' }, String(i + 1)), t,
        h('button', { class: 'btn icon ghost', title: 'Remove', html: '&times;', onclick: () => { r.steps.splice(i, 1); paintSide(); } })));
    });
    if (!r.steps.length) ol.append(h('li', { class: 'muted' }, 'Waiting for the first tap…'));
    side.append(ol, h('div', { class: 'pad' }, h('button', { class: 'btn primary block', disabled: !r.steps.length, onclick: save }, 'Save flow to flowstage.json')));
  }

  async function save() {
    const r = recording;
    const title = (r.name || 'Recorded flow').trim();
    const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recorded';
    const flow = {
      id, group: r.group || 'Recorded', title,
      blurb: 'Recorded in Flowstage. Captions to write.',
      surfaces: r.start.map((s) => ({ id: s.id, path: s.path, device: s.device })),
      steps: [{ title: 'Starts here', say: '', hold: 1200 }, ...r.steps.map((s) => ({ ...s, say: '' }))],
    };
    const res = await fetch('__fs/flows', { method: 'POST', body: JSON.stringify({ flow }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) return ctx.toast('Could not save the flow', 'error');
    recording = null;
    frames.forEach((f) => f.bridge && f.rpc('record', { on: false }).catch(() => {}));
    ctx.toast(`Saved flow “${title}”. Open it in the Flow tab.`);
    paintSide(); ctx.renderTopbar();
  }

  /** ?screen=id opens a screen; ?apps=a,b picks the apps on stage; ?solo=auto shows only the screen's own app (solo=all|<id> also work). */
  function applyParams(p) {
    const want = p.get('solo');
    if (p.get('apps')) { const l = ids(p.get('apps').split(',')); if (l.length) shownIds = l; }
    else if (want === 'all') shownIds = surfaces.map((x) => x.id);
    else if (want && want !== 'auto' && surfaces.some((x) => x.id === want)) shownIds = [want];
    ctx.prefs.protoShown = shownIds; ctx.savePrefs();
    const sc = screens.find((x) => x.id === p.get('screen'));
    const at = p.get('app') && surfaces.find((x) => x.id === p.get('app'));
    let tw = null;
    try { tw = p.get('tweaks') ? JSON.parse(p.get('tweaks')) : null; } catch {}
    if (sc) { openScreen(sc, { focus: want === 'auto', tweaks: tw }); if (!frames.length) build(); }
    else if (at && p.has('path')) {
      // ?app=<surface>&path=<path>: that app, in any state (comments left on a state that is not a listed screen).
      selected = null; at.current = p.get('path'); at.tweaks = null; at.variant = null;
      shownIds = [at.id]; ctx.prefs.protoShown = shownIds; ctx.savePrefs();
      build(); paintSide();
    }
    else {
      selected = null;
      for (const s of surfaces) {
        if (s.variant) { s.variant = null; s.current = null; s.tweaks = null; }
      }
      syncHash(); build(); paintSide();
    }
  }

  const ro = new ResizeObserver(fit);
  ro.observe(stage);
  applyParams(route.params);

  return {
    unmount() { ro.disconnect(); clearInterval(watch); frames.forEach((f) => f.destroy()); },
    reload() { frames.forEach(loadFrame); },
    onTheme(theme) {
      frames.forEach((f) => {
        f.setTheme(theme);
        if (ctx.usesKey(f.surface.current, 'theme') || !f.bridge) loadFrame(f);
        else f.sendEnv(envFor(f));
      });
    },
    async onTweak(key, value, t) {
      await Promise.all(frames.map((f) => {
        if ((t && t.reload) || ctx.usesKey(f.surface.current, key) || !f.bridge) return loadFrame(f);
        f.env = envFor(f);
        return f.rpc('tweak', { key, value }).catch(() => {});
      }));
    },
    variationTarget() {
      if (recording || ctx.deviceMode) return null;
      const frame = frames.find((f) => selected && screenOf(f)?.id === selected) || frames.find((f) => screenOf(f));
      return frame ? { screen: screenOf(frame), frame } : null;
    },
    toolbarItems() {
      if (recording) return [];
      const actions = screens.length > 1 ? [
        { id: 'previous-screen', label: 'Previous screen', icon: I.previous, onclick: () => stepScreen(-1) },
        { id: 'next-screen', label: 'Next screen', icon: I.next, onclick: () => stepScreen(1) },
      ] : [];
      if (!ctx.static && !ctx.guest) actions.push({ id: 'record-flow', label: 'Record a flow', icon: I.record, onclick: startRec });
      return actions;
    },
    selectedScreen: () => selected,
    onParams(p) { applyParams(p); ctx.dockLayers?.paint(); },
    onBoard: () => ctx.dockLayers?.paint(),
    onComments() { if (!recording) paintSide(); paintLabels(); },
    // Multiplayer: the apps on stage and the state each one is in (apps move on as people click).
    mpState: () => ({ shown: ctx.deviceMode ? shown().map((x) => x.id) : shownIds, paths: Object.fromEntries(frames.map((f) => [f.surfaceId, pathOf(f)])) }),
    mpApply(s) {
      if (!s) return;
      const want = ids(s.shown || []);
      if (want.length && want.join() !== shownIds.join() && !ctx.deviceMode) { shownIds = want; ctx.prefs.protoShown = want; ctx.savePrefs(); build(); paintSide(); }
      for (const f of frames) {
        const pth = s.paths?.[f.surfaceId];
        if (pth != null && pth !== pathOf(f)) { f.surface.current = pth; f.navigate(ctx.url(pth, f.device, f.surface.tweaks, f.surface.variant)); }
      }
    },
    onKey(e) {
      if (ctx.present && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault(); stepScreen(e.key === 'ArrowRight' ? 1 : -1);
      }
    },
    /** Present on or off, or its frame toggled: rebuild only when the device body comes or goes (the apps keep their place). */
    onPresent() {
      if (bareNow() === builtBare) return fit();
      for (const f of frames) f.surface.current = pathOf(f);
      build();
    },
    sidebar: () => recording ? null : ({ name: 'States', open: !collapsed }),
    toggleSidebar: () => setCollapsed(!collapsed),
    repaintSidebar: () => paintSide(),
  };
}
