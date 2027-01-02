import { openReferenceBuild, canBuildFigma } from './figma-import-ui.js';
// Flowstage host: loads flowstage.json, owns shared state (device, theme, tweaks), routes between views.
import { h, debounce, paletteShortcut } from './util.js';
import { optValue } from './grid-core.js';
import { parseComponentDevice, isComponentId } from './components-core.js';
import { componentCatalog } from './components-data.js';
import { deviceTable } from './devices.js';
import { mountPrototype } from './prototype.js';
import { STICKY_ICON, TEXT_ICON } from './annotation-ui.js';
import { SHAPE_ICON, CONNECTOR_ICON } from './shape-ui.js';
import { SECTION_ICON } from './section-ui.js';
import { createBoardStore } from './board-store.js';
import { mountFlow } from './flow.js';
import { tweaksPanel, requestTweak } from './tweaks.js';
import { createChat } from './chat.js';
import { createComments } from './comments.js';
import { createSignoff } from './signoff.js';
import { connectRoom } from './room.js';
import { createShare, SHARE_ICON } from './share.js';
import { menu } from './menu.js';
import { createMultiplayer } from './multiplayer.js';
import { createDesign } from './design.js';
import { createWhereUsed } from './where-used.js';
import { createSwitcher, CHEVRON } from './switcher.js';
import { createGitPanel } from './git-panel.js';
import { createRecorder } from './record.js';
import { backgroundCss, backgroundTextColor, presentBackground } from './present-background-core.js';
import { backgroundControl } from './present-background.js';
import { createDockLayers } from './dock-layers.js';
import { refreshPageLayouts } from './page-layout.js';

const stroke = (paths) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const MORE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.2" cy="8" r="1.35"/><circle cx="8" cy="8" r="1.35"/><circle cx="12.8" cy="8" r="1.35"/></svg>';
const LINT_ICON = stroke('<path d="M2.5 4h6M2.5 8h4M2.5 12h4"/><path d="m9 10.8 1.9 1.9 3.3-4"/>');
const RELOAD_ICON = stroke('<path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.7L13.3 6"/><path d="M13.4 2.8V6h-3.2"/>');
const FIGMA_ICON = stroke('<path d="M8 .8H5.6a2.4 2.4 0 0 0 0 4.8H8zM8 .8h2.4a2.4 2.4 0 0 1 0 4.8H8zM8 5.6H5.6a2.4 2.4 0 0 0 0 4.8H8zM8 10.4H5.6A2.4 2.4 0 1 0 8 12.8z"/><circle cx="10.4" cy="8" r="2.4"/>').replace('1.4', '1.2');

// Prototype and Flow are where most visits start. Other routes load on first use.
const views = { prototype: mountPrototype, flow: mountFlow };
const loaders = {
  canvas: async () => (await import('./canvas.js')).mountCanvas,
  capture: async () => (await import('./capture.js')).mountCapture,
  grid: async () => (await import('./grid.js')).mountGrid,
  compare: async () => (await import('./compare.js')).mountCompare,
  device: async () => (await import('./device.js')).mountDevice,
};
const $ = (s) => document.querySelector(s);

const ctx = {
  manifest: null,
  devices: {},
  prefs: {},
  live: new Set(), // frames in the current view, for env/tweak broadcasts
  view: null,
  // A shared copy made by `flowstage export`: plain files, no server behind it.
  static: !!document.querySelector('meta[name="flowstage-static"]'),
  liveComments: !!document.querySelector('meta[name="flowstage-live-comments"]'), // a published link whose host saves comments
  liveRoom: !!document.querySelector('meta[name="flowstage-live-room"]'), // …and has a live room (Cloudflare): cursors, presence
};

ctx.components = componentCatalog(ctx);

/** A panel whose code loads the first time it is used: `use(fn)` runs fn on it, `now` is the panel once it is here. */
function lazy(load) {
  let loading = null;
  const it = {
    now: null,
    use: (fn) => (loading ||= load()).then((panel) => fn(it.now = panel), (error) => {
      loading = null;
      ctx.toast(`Could not load that. ${error.message}`, 'error');
    }),
  };
  return it;
}

// ---------- URLs ----------
function fill(s, vars) {
  return String(s).replace(/\{([\w.-]+)\}/g, (all, k) => (vars[k] !== undefined ? encodeURIComponent(String(vars[k])) : all));
}

/** The app URL for a path: "#/x", "?a=1", "/route", "page.html" or a full URL. Placeholders: {theme} {device} {kind} {variant} {<tweak key>}. */
ctx.url = (p, device, tweaks, variant = null, settings = ctx.prefs) => {
  const m = ctx.manifest;
  const d = device || ctx.device();
  // A branch-backed iteration page (B5) loads the app from its branch: the branch is the variant, so no variant flag.
  const branch = ctx.appOverride;
  if (branch) variant = null;
  const vars = { theme: settings.theme, device: d.id, kind: d.kind, variant: '', ...settings.tweaks, ...(tweaks || {}), ...(variant != null && { variant }) };
  const path = fill(p == null ? (m.app.start ?? '') : p, vars);
  if (/^https?:\/\//.test(path)) return path;
  // Relative to the host page, so a shared copy works in any folder of any static host.
  const appRoot = branch?.root || new URL('app/', document.baseURI).href;
  const entry = new URL(branch?.url || (m.app.serve ? appRoot + (m.app.entry || '') : m.app.url), location.href);
  if (path.startsWith('#')) { entry.hash = path; return entry.href; }
  if (path.startsWith('?')) { const [q, hash] = path.split('#'); entry.search = q; entry.hash = hash ? '#' + hash : ''; return entry.href; }
  if (path.startsWith('/')) return (branch?.root || (m.app.serve && !branch) ? appRoot.slice(0, -1) : entry.origin) + path;
  return new URL(path, entry).href;
};

/** True when a path's placeholders use this key, so changing it means reloading. */
ctx.usesKey = (p, key) => p != null && new RegExp(`\\{${key}\\}`).test(p);

/** A device by id; with none, the manifest's default device (the per-app picker lives in Prototype). */
ctx.device = (id) => parseComponentDevice(id) || ctx.realDevice || ctx.devices[id] || ctx.devices[ctx.manifest.defaults?.device] || ctx.devices['iphone-16'];

ctx.env = (device, extra) => {
  const d = device || ctx.device();
  return {
    // A real device (#/device) has no drawn status bar, but its own notch and home indicator: those are its safe areas.
    device: { id: d.id, kind: d.kind, os: d.os, w: d.w, h: d.h, safeTop: d.chrome === false && !d.real ? 0 : d.safeTop || 0, safeBottom: d.chrome === false && !d.real ? 0 : d.safeBottom || 0 },
    theme: ctx.prefs.theme, tweaks: { ...ctx.prefs.tweaks }, variant: null, ...extra,
  };
};

// ---------- prefs ----------
function prefsKey() {
  const id = ctx.manifest.name || location.port;
  return 'flowstage:' + id + (ctx.manifest.__handoff ? ':' + ctx.manifest.__exported : '');
}
function loadPrefs() {
  const m = ctx.manifest;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(prefsKey()) || '{}'); } catch {}
  const defaults = Object.fromEntries((m.tweaks || []).filter((t) => t.key && t.type !== 'button').map((t) => [t.key, t.default ?? defaultFor(t)]));
  const themes = m.themes || ['light'];
  ctx.prefs = {
    device: saved.device && ctx.devices[saved.device] ? saved.device : m.defaults?.device || 'iphone-16',
    // ?theme=dark on the route (flowstage video --theme) wins over the saved one.
    theme: themes.includes(route().params.get('theme')) ? route().params.get('theme') : themes.includes(saved.theme) ? saved.theme : m.defaults?.theme || themes[0],
    tweaks: { ...defaults, ...pick(saved.tweaks || {}, Object.keys(defaults)) },
    finger: saved.finger ?? true,
    captions: saved.captions ?? true,
    speed: saved.speed || 1,
    zoom: saved.zoom || {},
    protoSolo: saved.protoSolo ?? null,
    protoShown: saved.protoShown || null,
    appDevice: saved.appDevice || {},
    allSizes: saved.allSizes || {},
    tweaksOpen: saved.tweaksOpen ?? false,
    askAgent: saved.askAgent ?? false, // new comments start as tasks for the agent
    hideComments: saved.hideComments ?? false, // Shift+C: no comment pins on the screens
    threadSide: ctx.prefs.threadSide ?? saved.threadSide ?? false, // comment threads open in the sidebar, not beside the pin
    presentBackground: ctx.prefs.presentBackground ?? saved.presentBackground,
    presentFrame: saved.presentFrame ?? true, // Present mode: the device body around the app, or the app alone
    paletteRecent: saved.paletteRecent,
    canvasLayers: ctx.prefs.canvasLayers ?? saved.canvasLayers,
    componentSize: ctx.prefs.componentSize ?? saved.componentSize ?? "fit",
    componentSizes: ctx.prefs.componentSizes ?? saved.componentSizes ?? {},
    componentGroup: ctx.prefs.componentGroup ?? saved.componentGroup ?? "type",
    componentLayers: ctx.prefs.componentLayers ?? saved.componentLayers,
    canvasPage: ctx.prefs.canvasPage ?? saved.canvasPage,
    dockMode: ctx.prefs.dockMode ?? saved.dockMode, // left dock: the tab's own panel or Layers (dock-layers.js)
    pageLayout: ctx.prefs.pageLayout ?? saved.pageLayout, // Tokens / Components / Docs: list, grid or board (page-layout.js)
    pageZoom: ctx.prefs.pageZoom ?? saved.pageZoom,
    tokenExamples: ctx.prefs.tokenExamples ?? saved.tokenExamples, // which Tokens sections show their Example (tokens-view.js)
    pageSnap: ctx.prefs.pageSnap ?? saved.pageSnap, // board frames snap to each other (page-layout.js); false = free placement
    pageSizes: ctx.prefs.pageSizes ?? saved.pageSizes, // widths of stretched frames on the board, per page kind (page-layout.js)
  };
}
function defaultFor(t) {
  if (t.type === 'toggle') return false;
  if (t.options && t.options.length) return optValue(t.options[0]);
  if (t.type === 'number' || t.type === 'range') return t.min ?? 0;
  return '';
}
const pick = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));
ctx.savePrefs = debounce(() => localStorage.setItem(prefsKey(), JSON.stringify(ctx.prefs)), 150);

// ---------- shared changes ----------
ctx.setTheme = (theme) => {
  ctx.prefs.theme = theme; ctx.savePrefs();
  document.documentElement.dataset.appTheme = theme;
  renderTopbar();
  ctx.view?.onTheme?.(theme);
  ctx.design?.onTheme();
  ctx.lint?.onTheme();
};

/** A tweak changed (from the panel, a flow step or a flow's start). */
ctx.setTweak = (key, value, { quiet } = {}) => {
  ctx.prefs.tweaks[key] = value; ctx.savePrefs();
  const t = (ctx.manifest.tweaks || []).find((x) => x.key === key);
  if (!quiet) tweaks?.refresh();
  if (key === 'brand' && ctx.present) { paintPresentBackground(); bgControl?.paint(); }
  if (key === 'layersDock') { ctx.dockLayers?.refresh(); return Promise.resolve(); }
  if (key === 'pageBoard' || key === 'tokenRows') { refreshPageLayouts(); return Promise.resolve(); }
  return ctx.view?.onTweak?.(key, value, t) ?? Promise.resolve();
};

/** A button tweak: run its command once, in its surface ("on") or the first frame that has it; "everywhere": true runs it in all. */
ctx.runCommand = async (name, args, { on, everywhere } = {}) => {
  const has = (f) => f.bridge && (f.info?.commands || []).includes(name);
  let targets = [...ctx.live].filter(has);
  if (on) targets = targets.filter((f) => f.surfaceId === on);
  else if (!everywhere) targets = targets.slice(0, 1);
  if (!targets.length) return toast(`No frame registered the command “${name}”${on ? ` on “${on}”` : ''}.`, 'error');
  return Promise.all(targets.map((f) => f.rpc('cmd', { name, args }).catch((e) => toast(e.message, 'error'))));
};

ctx.broadcastEnv = () => { for (const f of ctx.live) f.sendEnv(ctx.env(f.device, f.envExtra)); };

// ---------- toast ----------
export function toast(msg, kind = 'info', ms = 3200) {
  const t = h('div', { class: `fs-toast ${kind}` }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}
ctx.toast = toast;
ctx.renderTopbar = () => renderTopbar();
ctx.remount = () => mountView(route());

// ---------- present ----------
// Present: real fullscreen when the browser allows it, and in any case a layout with none of Flowstage's chrome,
// the device(s) scaled to fill the window. Views follow through onPresent(on) (fit, or rebuild for frame on/off).
const PRESENTABLE = ['canvas', 'prototype', 'flow'];
const PRESENT_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="9" rx="1.8"/><path d="M6.6 5.2v3.6L9.8 7z" fill="currentColor"/><path d="M5.5 14h5" stroke-linecap="round"/></svg>';
ctx.present = false;
let hud = null, hint = null, wakeT = 0, bgControl = null;

/** Show the player bar and the present controls; they fade after 2 s without the mouse (not while pointed at). */
function wake() {
  const root = document.documentElement;
  root.classList.add('present-awake');
  clearTimeout(wakeT);
  const nap = () => {
    if (bgControl?.isOpen() || document.querySelector('.fs-player:hover, .present-hud:hover, .rec-live:hover, .fs-menu')) { wakeT = setTimeout(nap, 2000); return; }
    root.classList.remove('present-awake');
  };
  wakeT = setTimeout(nap, 2000);
}
ctx.wake = () => ctx.present && wake();

function requestFs() {
  const el = document.documentElement;
  if (document.fullscreenElement || !el.requestFullscreen) return;
  // Refused (no user gesture, an iframe without allowfullscreen…): the in-page layout is still on; say how to try again.
  el.requestFullscreen().catch(() => showHint());
}

function showHint() {
  hint?.remove();
  hint = h('div', { class: 'present-hint' }, 'Press ', h('kbd', null, 'F'), ' for full screen · ', h('kbd', null, 'Esc'), ' to exit');
  document.body.append(hint);
  const el = hint;
  setTimeout(() => el.classList.add('out'), 3600);
  setTimeout(() => { el.remove(); if (hint === el) hint = null; }, 4000);
}

function backgroundState() {
  const hasBrand = (ctx.manifest.tweaks || []).some((tweak) => tweak.key === 'brand' && tweak.type === 'color');
  return presentBackground({
    link: route().params.get('bg'), preferred: ctx.prefs.presentBackground, project: ctx.manifest.present?.background,
    brand: hasBrand ? ctx.prefs.tweaks.brand : null,
  });
}

function paintPresentBackground() {
  const root = document.documentElement;
  if (!ctx.present) {
    root.style.removeProperty('--present-background');
    root.classList.remove('present-light-stage');
    return;
  }
  const { value } = backgroundState();
  root.style.setProperty('--present-background', backgroundCss(value));
  root.classList.toggle('present-light-stage', backgroundTextColor(value) === '#000000');
}

function chooseBackground(choice) {
  const url = new URL(location.href);
  const index = url.hash.indexOf('?');
  if (index >= 0) {
    const params = new URLSearchParams(url.hash.slice(index + 1));
    if (params.has('bg')) {
      params.delete('bg');
      url.hash = url.hash.slice(0, index) + (params.size ? '?' + params : '');
      history.replaceState(null, '', url);
    }
  }
  ctx.prefs.presentBackground = choice;
  ctx.savePrefs();
  paintPresentBackground();
}

async function saveBackground(background) {
  const response = await fetch('__fs/present-background', { method: 'POST', body: JSON.stringify({ background }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not save the project default.');
  ctx.manifest.present = { ...ctx.manifest.present, background: result.background };
  paintPresentBackground();
  bgControl?.paint();
}

function paintHud() {
  bgControl?.close();
  bgControl = null;
  if (!ctx.present) { hud?.remove(); hud = null; return; }
  if (!hud) { hud = h('div', { class: 'present-hud' }); document.body.append(hud); }
  hud.innerHTML = '';
  const framed = ctx.prefs.presentFrame !== false;
  bgControl = backgroundControl({
    state: backgroundState, choose: chooseBackground, wake,
    save: ctx.static || ctx.guest ? null : saveBackground,
  });
  hud.append(...[
    // Record a video of this (record.js); where the browser can't, the same place says how to record instead.
    ctx.recorder?.button({ tip: true }),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Device frame' },
      h('button', { class: framed ? 'on' : '', 'aria-pressed': String(framed), onclick: () => setPresentFrame(true) }, 'Frame'),
      h('button', { class: framed ? '' : 'on', 'aria-pressed': String(!framed), onclick: () => setPresentFrame(false) }, 'No frame')),
    bgControl.el,
    document.fullscreenElement ? null : h('button', { class: 'btn ghost', title: 'Full screen (F)', onclick: requestFs }, 'Full screen'),
    h('button', { class: 'btn ghost', title: 'Exit present (Esc)', onclick: () => setPresent(false) }, 'Exit'),
  ].filter(Boolean));
}

function setPresentFrame(v) {
  if ((ctx.prefs.presentFrame !== false) === v) return;
  ctx.prefs.presentFrame = v; ctx.savePrefs();
  document.documentElement.classList.toggle('present-bare', !v);
  paintHud();
  ctx.view?.onPresent?.(true);
}

/** The classes, the controls and the hint, without asking the view (it may not be mounted yet). */
function presentChrome(withHint) {
  const root = document.documentElement;
  root.classList.toggle('present', ctx.present);
  root.classList.toggle('present-bare', ctx.present && ctx.prefs.presentFrame === false);
  paintPresentBackground();
  paintHud();
  if (ctx.present) { wake(); if (withHint) showHint(); }
  else { clearTimeout(wakeT); root.classList.remove('present-awake'); hint?.remove(); hint = null; }
}

function setPresent(on, { fullscreen = true } = {}) {
  on = !!on && PRESENTABLE.includes(current?.name);
  if (on === ctx.present) return;
  if (on) {
    ctx.palette?.close();
    // Nothing that steals clicks or opens a panel nobody can see: the app stays fully interactive.
    setHand(false); ctx.design?.setOpen(false); ctx.comments?.setPinning(false); ctx.signoff?.close();
    ctx.present = true;
    presentChrome(!fullscreen);
    if (fullscreen) requestFs();
  } else leavePresent();
  ctx.view?.onPresent?.(on);
  renderTopbar();
}

function leavePresent() {
  ctx.present = false;
  presentChrome(false);
  ctx.recorder?.onPresentOff();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

ctx.setPresent = setPresent;

// Leaving browser fullscreen (Esc is the browser's, it never reaches the page) leaves present too.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && ctx.present) setPresent(false);
  else paintHud();
});
addEventListener('mousemove', () => ctx.present && wake(), { passive: true });
addEventListener('fs-hostmove', () => ctx.present && wake()); // the same, from inside an app frame (the bridge)

// ---------- routing ----------
function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q] = raw.split('?');
  const parts = p.split('/').filter(Boolean);
  const name = Object.hasOwn(views, parts[0]) || Object.hasOwn(loaders, parts[0]) ? parts[0] : 'prototype'; // runs before the manifest loads too (welcomeOnce)
  return { name, arg: parts.slice(1).join('/'), params: new URLSearchParams(q || '') };
}
ctx.go = (hash, replace) => {
  if (replace) history.replaceState(null, '', hash); else location.hash = hash;
  if (replace) onRoute();
};
/** Update the hash without remounting the view. */
ctx.setHash = (hash) => {
  if (ctx.design?.isDev()) {
    const [path, query] = hash.split('?');
    const params = new URLSearchParams(query);
    params.set('dev', '1');
    hash = path + '?' + params;
  }
  if (ctx.present) {
    const current = route().params;
    const [base, query] = hash.split('?');
    const params = new URLSearchParams(query);
    for (const key of ['present', 'bg', 'theme']) if (current.has(key) && !params.has(key)) params.set(key, current.get(key));
    hash = base + (params.size ? '?' + params : '');
  }
  if (location.hash !== hash) history.replaceState(null, '', hash);
};

let current = null;
function onRoute() {
  ctx.palette?.close();
  const r = route();
  const same = current && current.name === r.name && current.arg === r.arg && ctx.view?.onParams;
  // ?present=1 opens straight into the present layout. No user gesture here, so no real fullscreen: a hint offers F.
  if (r.params.get('present') === '1' && !ctx.present && PRESENTABLE.includes(r.name)) {
    if (same) setPresent(true, { fullscreen: false });
    else { ctx.present = true; presentChrome(true); } // the view below mounts already presenting
  }
  if (ctx.present) { paintPresentBackground(); bgControl?.paint(); }
  if (ctx.design?.isDev()) ctx.design.setDev(false);
  if (same && !r.params.has('dev')) { ctx.view.onParams(r.params); return; }
  mountView(r);
}

async function mountView(r) {
  if (ctx.present && !PRESENTABLE.includes(r.name)) leavePresent();
  ctx.view?.unmount?.();
  ctx.comments?.reset();
  ctx.signoff?.reset();
  ctx.design?.reset();
  ctx.live.clear();
  ctx.view = null;
  const host = $('#view');
  host.innerHTML = '';
  host.className = 'view view-' + r.name;
  current = r;
  document.documentElement.dataset.view = r.name;
  ctx.route = r;
  renderTopbar();
  $('#dock-left > .side')?.remove();
  const componentRoute = ['capture', 'grid', 'compare'].includes(r.name) &&
    [...r.params.values()].some(isComponentId);
  try {
    if (!views[r.name]) views[r.name] = await loaders[r.name]();
    if (current !== r) return; // Navigated away while the module loaded.
    if (componentRoute && !ctx.components.data) {
      await ctx.components.load();
      if (current !== r) return;
    }
  } catch (error) {
    if (current === r) host.textContent = `Could not load ${r.name}. ${error.message}`;
    return;
  }
  ctx.view = views[r.name](host, ctx, r);
  const side = host.querySelector(':scope > aside.side');
  if (side) $('#dock-left').append(side);
  // Prototype and Flow share the dock. Canvas manages its own Layers panel.
  if (side && r.name !== 'canvas') ctx.dockLayers?.attach(side); else ctx.dockLayers?.detach();
  if (!ctx.present && r.params.get('dev') === '1' && canInspect(r.name)) ctx.design.setDev(true, r.params);
  renderTopbar();
  ctx.chat?.onRoute();
}

// ---------- top bar ----------
let tweaks = null;
function canInspect(name) {
  return ['prototype', 'canvas', 'flow'].includes(name) && ctx.view?.designTool?.() !== false &&
    ctx.manifest.canvas?.render !== 'app' && ctx.manifest.type !== 'design-system';
}
function renderTopbar() {
  const m = ctx.manifest;
  const bar = $('#topbar');
  bar.innerHTML = '';
  const name = current?.name;
  const tab = (id, label) => h('a', { class: 'tab' + (name === id ? ' on' : ''), href: '#/' + id + (ctx.design?.isDev() ? '?dev=1' : '') }, label);
  const themes = m.themes || [];
  const real = !ctx.guest && name !== 'capture';
  // Everyday actions stay in reach; the rest sits behind one button.
  const more = [
    ...(themes.length > 1 ? themes.map((t) => ({ value: 'theme:' + t, label: cap(t), group: 'Theme' })) : []),
    ctx.lint && name !== 'capture' ? { value: 'lint', label: ctx.lint.open() ? 'Close lint' : 'Lint', action: true, icon: LINT_ICON, run: toggleLint } : null,
    { value: 'reload', label: 'Reload frames', detail: 'R', action: true, icon: RELOAD_ICON, run: () => ctx.view?.reload?.() },
  ].filter(Boolean);
  const moreBtn = menu({ items: more, value: 'theme:' + ctx.prefs.theme, class: 'btn icon ghost more-btn' + (ctx.lint?.open() ? ' on' : ''), align: 'right',
    onPick: (value, item) => (item.run ? item.run() : ctx.setTheme(value.slice(6))) });
  moreBtn.setAttribute('aria-label', 'More');
  moreBtn.setAttribute('aria-haspopup', 'menu');
  moreBtn.dataset.fs = 'more';
  moreBtn.dataset.tb = 'More';
  moreBtn.innerHTML = MORE_ICON;
  // Icons only; each one is named by its tooltip (data-tb). One floating button per job; Share and Present sit together: both show the work to people.
  const groups = [
    real && ctx.git ? ctx.git.button() : [],
    [
    !ctx.static && real && ctx.comments && canBuildFigma(ctx) ?
      h('button',{class:'btn primary','data-fs':'build-figma-reference',onclick:()=>openReferenceBuild(ctx)},'Build with agent') : null,
    ],
    [
    ctx.share?.canFigma() && name !== 'capture' ? h('button', { class: 'btn icon ghost fg-btn', 'data-fs': 'figma', onclick: () => ctx.share.toggleFigma(), html: FIGMA_ICON + '<i></i>' }) : null,
    ],
    [
    hasTweaks() && name !== 'capture' && !ctx.design?.isDev() ? h('button', { class: 'btn icon ghost tw-btn' + (tweaksOpen ? ' on' : ''), 'data-fs': 'tool-tweaks', 'data-tb': 'Tweaks  T', 'aria-label': 'Tweaks', 'aria-pressed': String(tweaksOpen), onclick: () => toggleTool('tweaks'), html: TB_ICONS.tweaks }) : null,
    ],
    [
    // Share: export a copy for other people (only where there is a dev server to write it).
    ctx.share && real ? h('button', { class: 'btn icon ghost sh-btn' + (ctx.share.isOpen() ? ' on' : ''), 'data-tb': 'Share', 'aria-label': 'Share', 'aria-expanded': String(ctx.share.isOpen()), onclick: (e) => { ctx.share.toggle(e.currentTarget); renderTopbar(); }, html: SHARE_ICON }) : null,
    PRESENTABLE.includes(name) ? h('button', { class: 'btn icon ghost pr-btn', 'data-tb': 'Present  P', 'aria-label': 'Present', onclick: () => setPresent(true), html: PRESENT_ICON }) : null,
    ],
    [moreBtn],
  ].map((group) => group.filter(Boolean)).filter((group) => group.length);
  const people = ctx.mp && name !== 'capture' ? ctx.mp.pill() : null;
  bar.append(...[
    h('nav', { class: 'float tabs' }, tab('prototype', 'Prototype'), tab('canvas', 'Canvas'), tab('flow', 'Flow')),
    // The project's name: on your own dev server it opens the switcher (the other projects on this computer).
    ctx.switcher && !ctx.guest && name !== 'capture'
      ? h('button', { class: 'float brand sw-brand', title: 'Switch project (⌘⇧P: all projects)', onclick: (e) => ctx.switcher.toggle(e.currentTarget) }, logoEl(m.logo), h('b', null, m.name || 'Flowstage'), h('span', { class: 'sw-caret', html: CHEVRON }))
      : h('div', { class: 'float brand' }, logoEl(m.logo), h('b', null, m.name || 'Flowstage')),
    h('div', { class: 'grow' }),
    people,
    h('div', { class: 'control-groups' }, ...groups.map((group) => h('div', { class: 'float controls' }, ...group))),
  ].filter(Boolean));
  
  paintFigma();
  renderToolbar();
  updateDock();
  fitBrand();
}
/** The design file's connection, always in view: not connected, linked, live, or with changes waiting. */
let figmaState = null;
ctx.setFigma = (next) => { figmaState = next; paintFigma(); fitBrand(); };
function paintFigma() {
  const b = $('#topbar .fg-btn');
  if (!b) return;
  const { linked, waiting, open, status } = figmaState || {}, file = !!ctx.manifest.figma?.file;
  const label = waiting ? 'Figma: review changes' : linked ? 'Figma: connected' : open ? 'Figma: connecting' : file ? 'Figma: file linked' : 'Connect to Figma';
  b.className = 'btn icon ghost fg-btn' + (waiting ? ' waiting' : linked ? ' live' : '') + (open ? ' on' : '');
  b.dataset.tb = label;
  b.setAttribute('aria-label', label + (open && !linked && status ? '. ' + status : ''));
  b.setAttribute('aria-expanded', String(!!open));
}
function toggleLint() {
  if (!ctx.lint.open()) {
    ctx.view?.closeProps?.();
    ctx.comments.setOpen(false);
    ctx.design.setOpen(false);
    setTweaksOpen(false);
  }
  ctx.lint.toggle();
}
/** The floating tool bar at the bottom: Cursor, Design, Comments. Tweaks is in the top bar. One tool is active at a time; Cursor means none. */
const TB_ICONS = {
  cursor: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M3.5 2.5l9 4.2-3.9 1.4-1.4 3.9z"/></svg>',
  hand: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 8.2V3.6a1 1 0 0 1 2 0v3.2"/><path d="M7.2 6.6V2.7a1 1 0 0 1 2 0v4"/><path d="M9.2 6.7V3.6a1 1 0 0 1 2 0v5"/><path d="M11.2 6.8a1 1 0 0 1 2 0v3.1A4.1 4.1 0 0 1 9.1 14H8.4a3.6 3.6 0 0 1-2.9-1.5L3 9.3a1 1 0 0 1 1.6-1.2l.6.7"/></svg>',
  tweaks: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/></svg>',
};
const PROPS_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><rect x="1.5" y="2.5" width="13" height="11" rx="2.2"/><path d="M9.5 2.5v11M11 5.5h2M11 8h2M11 10.5h1.2"/></svg>';
/** What is on, as a set: the Cursor is on whenever Design and the comment cursor are off, so it can sit beside an open panel. */
/** The hand: dragging pans the board and the screens do not react to clicks. Not remembered between visits. */
function setHand(v) {
  v = !!v;
  if (ctx.hand === v) return;
  ctx.hand = v;
  document.documentElement.classList.toggle('hand', v);
  renderToolbar();
}
function toolsOn() {
  const design = !!ctx.design?.isOpen(), pin = !!ctx.comments?.isPinning(), hand = !!ctx.hand;
  const annotation = ctx.view?.annotationToolOn?.();
  return { sticky: annotation === 'sticky', text: annotation === 'text', shape: annotation === 'shape', connector: annotation === 'connector', cursor: !annotation && !design && !pin && !hand && !ctx.view?.sectionToolOn?.(), section: !!ctx.view?.sectionToolOn?.(), hand, design, props: !!ctx.view?.propsOpen?.(), comments: !!ctx.comments?.isOpen('people'), agent: !!ctx.comments?.isOpen('agent'), tweaks: tweaksOpen };
}
function setTool(id) {
  if (id === 'design' && !ctx.design?.enabled()) return;
  if (id === 'tweaks' && !hasTweaks()) return;
  ctx.view?.setSectionTool?.(false);
  ctx.view?.setAnnotationTool?.(null);
  if (['cursor', 'section', 'sticky', 'text', 'shape', 'connector'].includes(id)) { setHand(false); ctx.design?.setOpen(false); ctx.comments?.setPinning(false); } // panels stay open
  else if (id === 'hand') { ctx.design?.setOpen(false); ctx.comments?.setPinning(false); setHand(true); }
  else if (id === 'design') { setHand(false); ctx.view?.closeProps?.(); ctx.design.setOpen(true); }
  else if (id === 'props') { setHand(false); ctx.design?.setOpen(false); setTweaksOpen(false); ctx.comments?.setOpen(false, 'people', false); ctx.view?.toggleProps?.(); }
  else if (id === 'comments' || id === 'agent') { setHand(false); ctx.view?.closeProps?.(); ctx.design?.setOpen(false); setTweaksOpen(false); ctx.comments.setOpen(true, id === 'agent' ? 'agent' : 'people', id !== 'agent' || !ctx.chat?.available() || ctx.chat.ready()); }
  else if (id === 'tweaks') { ctx.view?.closeProps?.(); ctx.design?.setOpen(false); setTweaksOpen(true); }
  if (id === 'section') ctx.view?.setSectionTool?.(true);
  if (['sticky', 'text', 'shape', 'connector'].includes(id)) ctx.view?.setAnnotationTool?.(id);
  renderToolbar();
}
/** The right dock's switch: Properties and Design share one panel slot, like States and Layers on the left. */
ctx.rightTabs = (active) => {
  const both = ctx.view?.propsSupported?.() && ctx.design?.enabled() && ctx.view?.designTool?.() !== false;
  const tab = (id, label) => h('button', { type: 'button', class: 'dl-tab', 'aria-pressed': String(active === id), onclick: () => {
    if (active === id) return;
    // Instant, like States | Layers: no slide or fade between the two panels.
    const dock = $('#dock');
    dock.classList.add('swap');
    setTool(id);
    requestAnimationFrame(() => requestAnimationFrame(() => dock.classList.remove('swap')));
  } }, label);
  return both ? h('div', { class: 'dl-tabs rt-tabs', role: 'group', 'aria-label': 'Right panel' }, tab('props', 'Properties'), tab('design', 'Design')) : null;
};
ctx.openProperties = () => { if (!ctx.view?.propsOpen?.()) setTool('props'); };
function toggleTool(id) {
  if (['section', 'sticky', 'text', 'shape', 'connector'].includes(id)) return setTool(toolsOn()[id] ? 'cursor' : id);
  ctx.view?.setSectionTool?.(false);
  ctx.view?.setAnnotationTool?.(null);
  if (id === 'hand') return setTool(toolsOn().hand ? 'cursor' : 'hand');
  if (id === 'props') return setTool('props');
  if (id === 'comments' || id === 'agent') {
    ctx.design?.setOpen(false); setTweaksOpen(false);
    ctx.comments.toggle(id === 'agent' ? 'agent' : 'people', id !== 'agent' || !ctx.chat?.available() || ctx.chat.ready()); // normal cursor → comment cursor → closed
    return renderToolbar();
  }
  if (toolsOn()[id]) { if (id === 'design') ctx.design.setOpen(false); else setTweaksOpen(false); renderToolbar(); }
  else setTool(id);
}
/** Point at a part of a screen and ask about that. */
function aimAtPart() {
  if (!ctx.chat?.available()) return;
  if (!ctx.chat.ready()) return setTool('agent');
  if (ctx.comments.isAiming()) return ctx.comments.setAiming(false);
  if (ctx.comments.isOpen('agent')) { ctx.comments.setPinning(!ctx.comments.isPinning('agent')); return renderToolbar(); }
  setHand(false);
  ctx.view?.setSectionTool?.(false);
  ctx.view?.setAnnotationTool?.(null);
  ctx.design?.setOpen(false);
  ctx.comments.setAiming(true);
}
/** Ask for a change: the message box takes the toolbar's place, or (sidebar open) gets the caret there. */
function askForChange() {
  if (!ctx.chat?.available()) return;
  if (!ctx.chat.ready()) return setTool('agent'); // choose an agent first
  if (ctx.comments.isAsking()) return ctx.comments.setAsking(false);
  setHand(false);
  ctx.view?.setSectionTool?.(false);
  ctx.view?.setAnnotationTool?.(null);
  ctx.design?.setOpen(false);
  if (ctx.comments.isOpen('agent')) ctx.chat.point();
  else ctx.comments.setAsking(true);
  renderToolbar();
}
function renderToolbar() {
  const bar = $('#toolbar');
  if (!bar) return;
  bar.innerHTML = '';
  const name = current?.name;
  if (name === 'capture') return;
  const on = toolsOn();
  ctx.view?.onToolChange?.();
  if (ctx.design?.isDev()) {
    bar.append(h('kbd', null, '⌥'), ' + hover to measure　', h('kbd', null, 'Esc'), ' Parent　', h('kbd', null, 'Enter'), ' Child');
    return;
  }
  const nComments = ctx.comments ? ctx.comments.count('people') : 0;
  const nAgent = ctx.comments ? ctx.comments.count('agent') : 0;
  const nDesign = ctx.design ? ctx.design.count() : 0;
  // Views contribute actions between navigation and the shared review tools.
  const tool = (id, label, key, icon, count, countTitle) => h('button', { class: 'tb-btn' + (id === 'cursor' ? ' tb-cursor' : id === 'agent' && ctx.chat?.ready() ? ' tb-logo' : '') + (on[id] ? ' on' : ''), 'aria-pressed': String(!!on[id]), 'aria-label': key ? `${label} (${key})` : label, 'data-tb': label, 'data-tbk': key, 'data-fs': ['sticky', 'text', 'shape', 'connector'].includes(id) ? 'board-' + id : 'tool-' + id, onclick: () => (id === 'cursor' ? setTool('cursor') : toggleTool(id)),
    html: `${icon}${count ? `<span class="tb-count" title="${countTitle}">${count > 99 ? '99+' : count}</span>` : ''}` });
  const editableBoard = ctx.view?.sectionTool?.();
  const navigation = [
    tool('cursor', 'Cursor', 'V', TB_ICONS.cursor),
    tool('hand', 'Hand', 'H', TB_ICONS.hand),
  ];
  const actions = [
    ctx.view?.propsSupported?.() ? tool('props', 'Properties', 'I', PROPS_ICON) : null,
    editableBoard ? tool('section', 'Draw section', '', SECTION_ICON) : null,
    editableBoard ? tool('sticky', 'Sticky note', 'N', STICKY_ICON) : null,
    editableBoard ? tool('text', 'Board text', '', TEXT_ICON) : null,
    editableBoard ? tool('shape', 'Shape', 'O', SHAPE_ICON) : null,
    editableBoard ? tool('connector', 'Connector', 'X', CONNECTOR_ICON) : null,
    ...(ctx.view?.toolbarItems?.() || []).map((x) => h('button', {
      class: 'tb-btn' + (x.primary ? ' tb-primary' : '') + (x.pressed ? ' on' : ''),
      'aria-pressed': x.pressed == null ? null : String(x.pressed),
      'aria-label': x.key ? `${x.label} (${x.key})` : x.label, 'data-tb': x.label, 'data-tbk': x.key || '',
      'data-fs': x.id, onclick: x.onclick, html: x.icon + (x.dot ? '<span class="tb-dot"></span>' : ''),
    })),
  ];
  const review = [
    ctx.design?.enabled() && ctx.view?.designTool?.() !== false ? tool('design', 'Design', 'D', ctx.design.icon, nDesign, `${nDesign} design ${nDesign === 1 ? 'change' : 'changes'} not in your code yet`) : null,
    canInspect(name) ? h('button', { class: 'tb-btn dev-entry', 'data-fs': 'dev-mode', 'data-tb': 'Dev Mode',
      'aria-label': 'Dev Mode', onclick: () => { ctx.view?.setSectionTool?.(false); ctx.view?.setAnnotationTool?.(null); ctx.design.setDev(true); } }, '</>') : null,
    ctx.comments ? tool('comments', 'Comments', 'C', ctx.comments.icon, nComments, `${nComments} open ${nComments === 1 ? 'comment' : 'comments'}`) : null,
    ctx.comments && !ctx.static ? tool('agent', 'Agent chat', 'A', (ctx.chat?.ready() && ctx.chat.logo()) || ctx.comments.agentIcon, nAgent, `${nAgent} open ${nAgent === 1 ? 'task' : 'tasks'} for the agent`) : null,
    ctx.comments ? h('button', { class: 'tb-btn tb-eye' + (ctx.comments.hidden() ? ' pins-off' : ''), 'aria-label': 'Pins (Shift+C)', 'data-tb': ctx.comments.hidden() ? 'Show pins' : 'Hide pins', 'data-tbk': '⇧C', 'aria-pressed': String(ctx.comments.hidden()),
      onclick: () => ctx.comments.toggleHidden(), html: ctx.comments.hidden() ? ctx.comments.eyeOff : ctx.comments.eye || ctx.comments.icon }) : null,
  ];
  const ask = [
    ctx.chat?.available() ? h('button', { class: 'tb-btn', 'data-fs': 'ask-target', 'data-tb': 'Change a part of a screen', 'data-tbk': 'E', 'aria-label': 'Change a part of a screen (E)', onclick: aimAtPart, html: ctx.comments.aimIcon }) : null,
    ctx.chat?.available() ? h('button', { class: 'tb-ask' + (ctx.chat.running() ? ' busy' : ''), 'data-fs': 'ask-open', 'data-tb': ctx.chat.running() ? `${ctx.chat.agentName()} is working. Ask for something else` : 'Ask for a change', 'data-tbk': 'Q', 'aria-label': 'Ask for a change (Q)', onclick: askForChange },
      h('i', { html: ctx.comments.agentIcon }), h('span', null, 'Ask for a change')) : null,
  ];
  for (const group of [navigation, actions, review, ask]) {
    const buttons = group.filter(Boolean);
    if (!buttons.length) continue;
    if (bar.childElementCount) bar.append(h('span', { class: 'tb-sep' }));
    bar.append(...buttons);
  }
}

/** The logo sits centered over the stage; when panels and avatars crowd the header it slides into the free gap, then drops its name, then hides. */
function fitBrand() {
  const run = () => {
    const b = $('#topbar .brand');
    if (!b) return;
    b.classList.remove('compact', 'gone');
    b.style.setProperty('--brand-dx', '0px');
    const others = [...b.parentElement.children].filter((x) => x !== b && !x.classList.contains('grow') && x.offsetWidth).map((x) => x.getBoundingClientRect());
    const fit = () => {
      const r = b.getBoundingClientRect(), mid = (r.left + r.right) / 2;
      const lo = Math.max(0, ...others.filter((o) => (o.left + o.right) / 2 < mid).map((o) => o.right)) + 10;
      const hi = Math.min(innerWidth, ...others.filter((o) => (o.left + o.right) / 2 >= mid).map((o) => o.left)) - 10;
      if (hi - lo < r.width) return false;
      const dx = Math.min(Math.max(r.left, lo), hi - r.width) - r.left;
      b.style.setProperty('--brand-dx', `${Math.round(dx)}px`);
      return true;
    };
    if (fit()) return;
    b.classList.add('compact');
    if (!fit()) b.classList.add('gone');
  };
  requestAnimationFrame(run);
  clearTimeout(fitBrand.t); fitBrand.t = setTimeout(run, 360); // after the logo slides with the panels
}
addEventListener('resize', () => fitBrand());
/** Whether two manifests differ only in their screens' notes. */
function notesOnly(a, b) {
  const strip = (m) => JSON.stringify({ ...m, screens: (m.screens || []).map(({ notes, ...s }) => s) });
  return strip(a) === strip(b);
}
// Keep the same focusable control through header repaints and sidebar transitions.
const panelBtn = h('button', {
  class: 'float panel-btn', 'data-fs': 'toggle-sidebar', hidden: true,
  'aria-controls': 'dock-left', 'aria-keyshortcuts': 'L', onclick: () => ctx.view.toggleSidebar(),
});
$('#dock-left').append(panelBtn);

function updateDock() {
  const left = $('#dock-left > .side');
  const side = ctx.view?.sidebar?.();
  panelBtn.hidden = !side;
  if (side) {
    const name = left?.classList.contains('dl-on') ? 'Layers' : side.name;
    panelBtn.title = `${side.open ? 'Hide' : 'Show'} ${name} (L)`;
    panelBtn.setAttribute('aria-label', panelBtn.title);
    panelBtn.setAttribute('aria-expanded', String(side.open));
  }
  const designing = !!ctx.design?.isOpen();
  const occupied = tweaksOpen || ctx.comments?.isOpen() || designing || ctx.view?.propsOpen?.();
  if (occupied) ctx.lint?.close();
  document.documentElement.style.setProperty('--dock-w', occupied || ctx.lint?.open() ? '352px' : '0px');
  // Designing, the Layers panel takes the left (States / Flows step aside).
  document.documentElement.style.setProperty('--dock-l', left && !left.classList.contains('gone') ? '352px' : '0px');
}
/** The project mark: "logo" in flowstage.json is an image path (next to the manifest), a URL / data URL, inline <svg>, or a short emoji/letter. */
function logoSrc(v) {
  if (!v || typeof v !== 'string') return null;
  v = v.trim();
  if (/^<svg[\s>]/i.test(v)) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(v);
  if (/^(https?:|data:)/i.test(v)) return v;
  if (/\.(svg|png|jpe?g|webp|gif|ico)$/i.test(v)) return '__fs/logo/' + v.split('/').map(encodeURIComponent).join('/');
  return null;
}
function logoEl(v) {
  const src = logoSrc(v);
  if (src) return h('img', { class: 'logo img', src, alt: '' });
  if (v && typeof v === 'string') return h('span', { class: 'logo text' }, v.trim().slice(0, 2));
  return h('span', { class: 'logo' });
}
function setFavicon(v) {
  const link = document.querySelector('link[rel=icon]');
  if (link) link.href = logoSrc(v) || 'flowstage.svg';
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
let tweaksOpen = false;
/** The Tweaks panel has something to show: tweaks, or (on your own dev server) the way to ask the agent for one. */
const hasTweaks = () => !!ctx.view?.componentTweaks?.() || (ctx.manifest.tweaks || []).length > 0 || (!ctx.static && !ctx.guest);
function setTweaksOpen(open) {
  tweaksOpen = open && hasTweaks();
  if (tweaksOpen) { ctx.comments?.setOpen(false); ctx.design?.setOpen(false); } // one panel on the right at a time
  $('#tweaks').classList.toggle('open', tweaksOpen);
  ctx.prefs.tweaksOpen = tweaksOpen; ctx.savePrefs();
  if (tweaksOpen) tweaks.refresh();
  renderTopbar();
}
function toggleTweaks() { setTweaksOpen(!tweaksOpen); }

function renderErrors() {
  const box = $('#errors');
  const ck = ctx.manifest.__check || { errs: [] };
  box.innerHTML = '';
  if (ctx.manifest.__error) { box.append(h('div', null, ctx.manifest.__error)); box.hidden = false; return; }
  box.hidden = !ck.errs.length;
  ck.errs.forEach((e) => box.append(h('div', null, e)));
}

// ---------- boot ----------
ctx.reloadProject = async () => {
  if (!(await loadManifest())) return;
  await ctx.board.refresh();
  tweaks.rebuild();
  mountView(route());
};

async function loadManifest() {
  const m = await (await fetch(ctx.static ? '__fs/manifest.json' : '__fs/manifest', { cache: 'no-store' })).json();
  if (m.__error) { ctx.manifest = { name: 'Flowstage', app: {}, __error: m.__error }; renderErrors(); return false; }
  if (ctx.static && !location.hash && m.__handoff?.hash) history.replaceState(null, '', m.__handoff.hash);
  ctx.manifest = m;
  ctx.components.invalidate();
  ctx.devices = deviceTable(m);
  loadPrefs();
  document.title = `${m.name || 'Flowstage'} · Flowstage`;
  setFavicon(m.logo);
  document.documentElement.dataset.appTheme = ctx.prefs.theme;
  if (ctx.present) { paintPresentBackground(); bgControl?.paint(); }
  renderErrors();
  ctx.whereUsed?.invalidate();
  return true;
}

/** The very first time Flowstage is opened on this computer, show the projects home on the way in (it hands straight back). */
async function welcomeOnce() {
  if (ctx.static || window.top !== window || route().name === 'capture') return false;
  if (navigator.webdriver || /HeadlessChrome/.test(navigator.userAgent) || /[?&]fs-no-welcome/.test(location.search)) return false; // shots, agents, tests
  try {
    const w = await (await fetch('__fs/welcome', { cache: 'no-store' })).json();
    if (w.home && w.id) { location.replace(`${w.home}#/welcome/${w.id}?back=${encodeURIComponent(location.href)}`); return true; }
  } catch {}
  return false;
}

async function boot() {
  if (await welcomeOnce()) return;
  if (!(await loadManifest())) return;
  ctx.board = createBoardStore(ctx);
  ctx.dockLayers = createDockLayers(ctx);
  await ctx.board.refresh(true);
  ctx.whereUsed = createWhereUsed(ctx);
  // A design system has no screens to show on Prototype: open on its pages instead.
  if (ctx.manifest?.type === 'design-system' && !location.hash.replace(/^#+/, '')) history.replaceState(null, '', '#/canvas');
  tweaks = tweaksPanel(ctx, () => toggleTweaks());
  ctx.tweaksPanel = tweaks;
  ctx.openTweaks = () => setTweaksOpen(true);
  $('#tweaks').append(tweaks.el);
  // Tweak requests go to the agent like "Send to agent" (Tweaks panel, Design mode's "Make this a tweak").
  ctx.requestTweak = (o) => requestTweak(ctx, o);
  ctx.revealTweak = (c) => { if (!hasTweaks()) return null; setTweaksOpen(true); renderToolbar(); return tweaks.rowFor(c); };
  ctx.comments = createComments(ctx);
  if (!ctx.static) {
    const lint = lazy(async () => {
      const made = (await import('./lint.js')).createLint(ctx, renderTopbar);
      $('#dock').append(made.panel);
      return made;
    });
    ctx.lint = {
      open: () => !!lint.now?.open(),
      close: () => lint.now?.close(),
      onTheme: () => lint.now?.onTheme(),
      toggle: () => lint.use((panel) => panel.toggle()),
    };
  }
  tweaks.rebuild(); // now it can ask the agent
  $('#comments').append(ctx.comments.panel);
  $('#agent').append(ctx.comments.agentPanel);
  ctx.onAsking = (on) => {
    document.documentElement.classList.toggle('asking', on);
    ctx.chat?.onAsking(on);
    renderToolbar();
  };
  ctx.onAiming = (on) => { document.documentElement.classList.toggle('aiming', on); renderToolbar(); };
  let agentOpen = false;
  ctx.onCommentsOpen = (open) => {
    $('#comments').classList.toggle('open', ctx.comments.isOpen('people'));
    $('#agent').classList.toggle('open', ctx.comments.isOpen('agent'));
    if (ctx.comments.isPinning()) setHand(false);
    if (open && tweaksOpen) setTweaksOpen(false);
    if (open) ctx.design?.setOpen(false);
    renderTopbar();
    const was = agentOpen;
    agentOpen = ctx.comments.isOpen('agent');
    if (agentOpen && !was) ctx.chat?.onOpen();
    if (!agentOpen && was) ctx.chat?.onClose();
  };
  // Write to Claude or Codex from the Agent panel (this computer only).
  if (!ctx.static && route().name !== 'capture' && route().name !== 'device') ctx.chat = createChat(ctx, $('#agent'));
  // Review status per screen and flow, recorded as comments (signoff-core.js).
  ctx.signoff = createSignoff(ctx);
  ctx.comments.load();
  // Design mode: select any layer of a live screen and change it; a preview until the agent writes it into the code.
  ctx.design = createDesign(ctx);
  panelBtn.innerHTML = ctx.design.icons.chevron;
  $('#design').append(ctx.design.panel);
  ctx.onDesignTree = (f) => { ctx.dockLayers?.designTree(f); ctx.view?.designTree?.(f); };
  let sideOpenedForDesign = false;
  ctx.onDesignOpen = (open) => {
    // Layers is part of designing: a collapsed left panel opens with Design and closes again after it.
    const side = ctx.view?.sidebar?.();
    if (open && side && !side.open) { ctx.view.toggleSidebar(); sideOpenedForDesign = true; }
    else if (!open && sideOpenedForDesign) { sideOpenedForDesign = false; if (ctx.view?.sidebar?.()?.open) ctx.view.toggleSidebar(); }
    $('#design').classList.toggle('open', open);
    ctx.dockLayers?.paint();
    if (open && tweaksOpen) setTweaksOpen(false);
    if (open) setHand(false);
    renderTopbar();
    ctx.view?.onResize?.();
  };
  ctx.design.load();
  if (!ctx.static) ctx.share = createShare(ctx);
  if (!ctx.static) ctx.switcher = createSwitcher(ctx);
  if (!ctx.static && !ctx.guest) ctx.git = createGitPanel(ctx);
  if (!ctx.static) {
    // The sheet loads when it is opened, or when a phone drives this window.
    const sheet = lazy(async () => {
      const made = (await import('./device.js')).createDeviceSheet(ctx);
      await made.init();
      return made;
    });
    let mirror = null;
    ctx.deviceSheet = {
      isOpen: () => !!sheet.now?.isOpen(),
      toggle: (btn) => sheet.use((s) => { s.toggle(btn); renderTopbar(); }),
      onPresence: () => sheet.now?.onPresence(),
      onMirror(m) {
        mirror = m;
        if (sheet.now) sheet.now.onMirror(m);
        else if (m.drive === 'phone') sheet.use((s) => s.onMirror(mirror));
      },
    };
    fetch('__fs/mirror', { cache: 'no-store' }).then((r) => r.json()).then((m) => { if (!mirror) ctx.deviceSheet.onMirror(m); }).catch(() => {});
  }
  // Multiplayer needs the dev server, or a published link with a live room; the capture page (canvas pictures) never joins.
  if (ctx.static && ctx.liveRoom && route().name !== 'capture') {
    ctx.room = connectRoom({
      onOpen: () => ctx.mp?.resend(),
      onMessage: (m) => {
        if (m.t === 'roster') ctx.mp?.onRoster(m.list || []);
        else if (m.t === 'presence') { ctx.mp?.upsert(m.p); peopleChanged(); }
        else if (m.t === 'leave') { ctx.mp?.remove(m.id); peopleChanged(); }
        else if (m.t === 'comments') ctx.comments.reload();
      },
    });
  }
  if ((!ctx.static || ctx.room) && route().name !== 'capture') ctx.mp = createMultiplayer(ctx);
  // Record in the browser (getDisplayMedia + MediaRecorder): any view that can present, any browser that can capture.
  if (route().name !== 'capture') ctx.recorder = createRecorder(ctx);
  // A guest on a hosted server: hide what writes the project (Record, Save as defaults, Share, Retake).
  ctx.onGuest = () => { if (ctx.present) paintHud(); tweaks.rebuild(); ctx.design?.setOpen(false); ctx.comments.afterPop(() => mountView(route())); };
  window.addEventListener('hashchange', onRoute);
  onRoute();
  if (ctx.prefs.tweaksOpen) setTweaksOpen(true);

  // The capture page loads what it is told to; live reload would only pull a picture out from under the camera.
  if (!ctx.static && route().name !== 'capture') listen();
  const palette = lazy(async () => (await import('./palette.js')).createPalette(ctx,
    { setTool, setPresent, canPresent: () => PRESENTABLE.includes(current?.name), hasTweaks }));
  ctx.palette = { open: () => palette.use((p) => { if (!ctx.present) p.open(); }), close: () => palette.now?.close() };
  // Fetched once the page is idle, so the first Cmd+K opens at once and what is typed next lands in it.
  if (route().name !== 'capture') (window.requestIdleCallback || setTimeout)(() => palette.use(() => {}));
  window.addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
    // A comment popover is open: letters are for it, not shortcuts (C would close it, R reload the app).
    if (document.querySelector('.cm-pop')) return;
    // Recording: Esc or Shift+R stops it (Esc must not leave present mid-take). The result sheet: no shortcuts under it.
    if (ctx.recorder?.sheetOpen() || bgControl?.isOpen()) return;
    if (paletteShortcut(e)) {
      if (e.defaultPrevented || e.isComposing || ctx.present || current?.name === 'capture') return;
      e.preventDefault();
      if (!e.repeat) { ctx.signoff?.close(); ctx.palette.open(); }
      return;
    }
    if (current?.name === 'device') return; // a tablet's keyboard types into the app, except for the palette chord
    if (e.metaKey || e.ctrlKey) {
      if (!ctx.present && !e.altKey && e.key.toLowerCase() === 'z') ctx.view?.onUndo?.(e);
      else if (!ctx.present) ctx.view?.onModifiedKey?.(e);
      return;
    }
    if (ctx.recorder?.active()) {
      if (e.key === 'Escape' || ((e.key === 'r' || e.key === 'R') && e.shiftKey)) { e.preventDefault(); ctx.recorder.stop(); return; }
    } else if ((e.key === 'r' || e.key === 'R') && e.shiftKey && PRESENTABLE.includes(current?.name) && ctx.recorder) { e.preventDefault(); ctx.recorder.start(); return; }
    if (ctx.present) {
      wake();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') { e.preventDefault(); setPresent(false); }
      else if (e.key === 'f' || e.key === 'F') requestFs();
      else if (e.key === 'r' || e.key === 'R') ctx.view?.reload?.();
      // Tabs, tools and panels stay put: the chrome they would open is hidden.
      else if (!/^[1-3acdhstvACDHSTV/]$/.test(e.key)) ctx.view?.onKey?.(e);
      return;
    }
    if ((e.key === 'p' || e.key === 'P') && PRESENTABLE.includes(route().name)) setPresent(true);
    else if (e.key === 'Escape' && ctx.hand) setTool('cursor');
    else if (e.key === 'v' || e.key === 'V') setTool('cursor');
    else if (e.key === 'h' || e.key === 'H') toggleTool('hand');
    else if (e.key.toLowerCase() === 'l' && !e.shiftKey && !e.altKey && !e.repeat && !panelBtn.hidden && !ctx.design.isOpen()) ctx.view.toggleSidebar();
    else if (e.key === 't' || e.key === 'T') toggleTool('tweaks');
    else if ((e.key === 'a' || e.key === 'A') && ctx.comments && !ctx.static) { e.preventDefault(); toggleTool('agent'); } // not typed into the message box it opens
    else if ((e.key === 'q' || e.key === 'Q') && ctx.chat?.available() && route().name !== 'capture') { e.preventDefault(); askForChange(); }
    else if (e.key.toLowerCase() === 'e' && !e.shiftKey && !e.altKey && !e.repeat && ctx.chat?.available() && route().name !== 'capture') { e.preventDefault(); aimAtPart(); }
    else if ((e.key === 'c' || e.key === 'C') && e.shiftKey) ctx.comments.toggleHidden();
    else if (e.key === 'c' || e.key === 'C') toggleTool('comments');
    else if ((e.key === 'd' || e.key === 'D') && ctx.design?.enabled() && route().name !== 'capture') toggleTool('design');
    else if ((e.key === 'i' || e.key === 'I') && ctx.view?.propsSupported?.()) toggleTool('props');
    else if (e.key === 'r' || e.key === 'R') ctx.view?.reload?.();
    else if (e.key === '1') ctx.go('#/prototype');
    else if (e.key === '2') ctx.go('#/canvas');
    else if (e.key === '3') ctx.go('#/flow');
    else ctx.view?.onKey?.(e);
  });
}

// The header lists people; repaint it when someone arrives, leaves, renames or moves tab (not on every cursor move).
let peopleKey = '';
function peopleChanged() {
  const k = ctx.mp ? ctx.mp.key() : '';
  if (k !== peopleKey) { peopleKey = k; renderTopbar(); ctx.comments?.onPeople?.(); }
}

/** Someone moved: a phone on #/device follows the desktop; the desktop's device sheet lists phones (and follows one that drives). */
function onPresence() { ctx.view?.onPresence?.(); ctx.deviceSheet?.onPresence(); }

/** Live reload from the dev server: manifest, app files, canvas pictures, comments, people. */
function listen() {
  const es = new EventSource('__fs/events');
  es.addEventListener('manifest', async () => {
    const before = ctx.manifest;
    if (!(await loadManifest())) return;
    // Only screens' notes changed (edited under a card on the Canvas): repaint them, don't reload every screen.
    if (before && notesOnly(before, ctx.manifest) && ctx.view?.onNotes) { ctx.view.onNotes(); return; }
    await ctx.board.refresh();
    tweaks.rebuild();
    // Mid-comment: the view (and the popover with it) waits until the comment is sent or closed.
    if (ctx.comments.busy()) toast('flowstage.json changed. It reloads when you finish this comment.');
    ctx.comments.afterPop(() => { mountView(route()); toast('flowstage.json reloaded'); });
  });
  es.addEventListener('board', () => ctx.board.refresh());
  es.addEventListener('open', () => ctx.board.refresh());
  es.addEventListener('app', () => { ctx.whereUsed?.reset?.(); ctx.view?.reload?.({ soft: true }); });
  es.addEventListener('branches', () => ctx.view?.onBranches?.());
  // Files saved here change what is not committed, too.
  for (const event of ['git', 'open', 'app', 'manifest', 'board', 'comments', 'docs', 'tokens']) es.addEventListener(event, () => ctx.git?.refresh());
  es.addEventListener('tokens', () => { ctx.view?.onTokens?.(); ctx.design?.onTokens(); });
  es.addEventListener('docs', () => { ctx.view?.onDocs?.(); });
  es.addEventListener('tokenedits', () => ctx.view?.onTokenEdits?.());
  es.addEventListener('shots', () => ctx.view?.onShots?.());
  es.addEventListener('comments', () => ctx.comments.reload());
  es.addEventListener('chat', (e) => ctx.chat?.onEvent(JSON.parse(e.data)));
  es.addEventListener('open', () => ctx.chat?.reload()); // what was said while the connection was down
  es.addEventListener('edits', (e) => { try { ctx.design?.onServer(JSON.parse(e.data)); } catch {} });
  es.addEventListener('publish', () => ctx.share?.onPublish?.());
  es.addEventListener('roster', (e) => { ctx.mp?.onRoster(JSON.parse(e.data)); onPresence(); });
  es.addEventListener('presence', (e) => { ctx.mp?.upsert(JSON.parse(e.data)); peopleChanged(); onPresence(); });
  es.addEventListener('mirror', (e) => { const m = JSON.parse(e.data); ctx.deviceSheet?.onMirror(m); ctx.view?.onMirror?.(m); });
  es.addEventListener('leave', (e) => { ctx.mp?.remove(JSON.parse(e.data).id); peopleChanged(); });
  es.addEventListener('error', (e) => { try { const d = JSON.parse(e.data); toast(d.message, 'error', 6000); } catch {} });
}

boot();
