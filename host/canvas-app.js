// Canvas, "render": "app": the app draws its own board, live, in one frame (canvas.path).
// For canvas renderers (Compose/wasm, Flutter) that already lay every screen out in one instance:
// one app running instead of one per screen, so the board is live and smooth.
// The board talks back through the bridge: Flowstage.emit('open', { screen }) opens a screen in Prototype.
// Flowstage sends it tweaks as usual, plus canvasNotes / canvasArrows (the toolbar) and the command "boardFit" (F key).
// The app draws its own zoom controls.
import { h } from './util.js';
import { createFrame } from './frame.js';

export const CV_ICONS = {
  arrows: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="3.5" cy="12" r="1.1"/><path d="M4.8 11.3C8 10.5 6.5 5 12 4.5"/><path d="M9.8 3l2.4 1.5-1.8 2.2"/></svg>',
  notes: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5h10v7.5l-3.5 3.5H3z"/><path d="M9.5 13.5V10H13"/><path d="M5.5 5.5h5M5.5 8h3"/></svg>',
  retake: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13 2.5v3h-3"/></svg>',
};

export function mountAppBoard(root, ctx) {
  const m = ctx.manifest;
  const cfg = m.canvas || {};
  const screens = m.screens || [];
  const ids = new Set(screens.map((s) => s.id));
  // The board takes the platform (and fonts) of the screens' device, at the size of the stage.
  const base = ctx.device(screens[0]?.device);
  const stage = h('div', { class: 'cv-appboard' });
  root.append(stage);

  let frame = null;
  const size = () => ({ w: Math.max(320, stage.clientWidth), h: Math.max(320, stage.clientHeight) });
  const device = () => ({ ...base, ...size(), kind: 'desktop', chrome: false, safeTop: 0, safeBottom: 0 });
  const extra = () => ({ board: true, tweaks: { ...ctx.prefs.tweaks, canvasNotes: ctx.prefs.canvasNotes !== false, canvasArrows: ctx.prefs.canvasArrows !== false } });

  function onEvent(f, msg) {
    if (msg.event === 'app' && msg.name === 'open' && msg.data?.screen) {
      const s = String(msg.data.screen);
      const v = msg.data.version;
      const id = v != null && ids.has(`v${v}-${s}`) ? `v${v}-${s}` : s;
      if (ids.has(id)) ctx.go('#/prototype?screen=' + encodeURIComponent(id) + '&solo=auto');
    }
  }

  function load() {
    if (frame) frame.destroy();
    const d = device();
    frame = createFrame({ device: d, theme: ctx.prefs.theme, chrome: false, readyTimeout: m.app.readyTimeout, onEvent });
    frame.el.classList.add('cv-appboard-frame');
    stage.append(frame.el);
    frame.load(ctx.url(cfg.path, d), ctx.env(d, extra()));
  }

  const send = () => frame && frame.sendEnv(ctx.env(frame.device, extra()));
  const tweak = (key, value) => frame?.bridge && frame.rpc('tweak', { key, value }).catch(() => {});

  // ---------- toolbar ----------
  const tgl = (label, key, icon) => h('button', { class: 'tb-btn' + (ctx.prefs[key] !== false ? ' on' : ''), 'data-tb': label, 'aria-label': label, onclick: (e) => {
    ctx.prefs[key] = ctx.prefs[key] === false; ctx.savePrefs();
    e.currentTarget.classList.toggle('on', ctx.prefs[key] !== false);
    e.currentTarget.setAttribute('aria-pressed', String(ctx.prefs[key] !== false));
    tweak(key, ctx.prefs[key] !== false);
  }, html: icon, 'aria-pressed': String(ctx.prefs[key] !== false) });
  root.append(h('div', { class: 'cv-tools cv-view', title: 'Cmd-scroll to zoom · double-click opens a screen in Prototype' },
    tgl('Arrows', 'canvasArrows', CV_ICONS.arrows), tgl('Notes', 'canvasNotes', CV_ICONS.notes),
    h('span', { class: 'sep' }),
    h('span', { class: 'muted cv-hint' }, `${screens.length} screens, live`)));
  const fit = () => frame?.bridge && frame.rpc('cmd', { name: 'boardFit' }).catch(() => {});

  // The app keeps its own pan and zoom: resize the frame in place rather than reload it.
  const ro = new ResizeObserver(() => {
    if (!frame) return;
    const { w, h: hh } = size();
    frame.screen.style.width = w + 'px'; frame.screen.style.height = hh + 'px';
    frame.iframe.width = w; frame.iframe.height = hh;
  });
  ro.observe(stage);

  requestAnimationFrame(load);

  return {
    unmount() { ro.disconnect(); frame?.destroy(); },
    reload: load,
    onTheme(theme) { frame?.setTheme(theme); send(); },
    onTweak() { send(); },
    onShots() {},
    onKey(e) { if (e.key === 'f' || e.key === 'F') fit(); },
    onParams() {},
  };
}
