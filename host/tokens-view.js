// Phase C2: the Tokens page. The project's design tokens, laid out like a design-system doc: a section list on the left,
// colours (ramps and semantic rows with every mode side by side), typography specimens, spacing and radius drawings,
// shadows, motion and the rest; a detail panel on the right with the CSS variable, values per mode, the alias chain,
// sources and the screens that use the token.
//
// Sources: token files (served by /__fs/tokens, or __fs/tokens.json in a static copy) and the app's own CSS custom
// properties, read in a hidden frame through the bridge, in each theme. Properties no file claims become tokens too.
import { h } from './util.js';
import { createFrame } from './frame.js';
import { TOKEN_SECTIONS, buildModel, contrast, groupTokens, lengthPx, liveTokenFiles, matchLive, sameValue, shadowCss, tokenSection, typographyCss } from './tokens-core.js';

const COPY = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>';
const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const SEARCH = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.25"/><path d="m10 10 3.5 3.5"/></svg>';
const FILTERS = [['all', 'All'], ['differs', 'Differs'], ['code', 'Only in code'], ['files', 'Only in files']];

const label = (seg) => String(seg).replace(/[-_]/g, ' ');
/** "from tokens/brew.tokens.json and the app's CSS", or "from 3 files and the app's CSS". */
const summary = (sources) => {
  const files = sources.filter((s) => s !== 'app CSS'), app = sources.includes('app CSS');
  const f = files.length === 1 ? files[0] : files.length ? `${files.length} files` : '';
  return f || app ? 'from ' + [f, app ? 'the app’s CSS' : ''].filter(Boolean).join(' and ') : 'no sources yet';
};
const show = (v) => (v == null ? '—' : Array.isArray(v) ? v.map(show).join(' , ') : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(' · ') : String(v));
/** A font stack → its first family, "+N" for the rest. */
const family = (f) => { const list = String(f ?? '').split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean); return list.length > 1 ? `${list[0]} +${list.length - 1}` : list[0] || '—'; };
/** A short value for a row; the detail panel shows the full one. */
function brief(t) {
  const v = t.value;
  if (t.type === 'typography' && v && typeof v === 'object') {
    const x = typographyCss(v);
    return [x.fontSize && x.lineHeight ? `${x.fontSize} / ${x.lineHeight}` : x.fontSize, x.fontWeight, x.letterSpacing, family(x.fontFamily)].filter(Boolean).join(' · ');
  }
  if (t.type === 'fontFamily') return family(v);
  if (t.type === 'shadow' || (v && typeof v === 'object' && 'offsetY' in v)) return shadowCss(v);
  if (t.type === 'cubicBezier' && Array.isArray(v)) return `cubic-bezier(${v.join(', ')})`;
  return show(v);
}

/**
 * opts: screens() → the manifest's screens; device(id); openScreen(id) (Canvas focus); pageOf() → the tokens page.
 * Returns { el, open(params), refresh(), close() }.
 */
export function createTokensView(ctx, opts) {
  const state = {
    model: null, live: null, match: null, tokens: [], modes: [], files: [], problems: [], loading: true,
    query: '', filter: 'all', selected: null, usage: null, scanning: null, error: null,
  };
  const el = h('div', { class: 'tk-view', role: 'region', 'aria-label': 'Design tokens' });
  const nav = h('nav', { class: 'tk-nav', 'aria-label': 'Token sections' });
  const main = h('div', { class: 'tk-main' });
  const detail = h('aside', { class: 'tk-detail', 'aria-label': 'Token details', hidden: true });
  const head = h('header', { class: 'tk-head' });
  const body = h('div', { class: 'tk-body' }, nav, main, detail);
  el.append(head, body);
  const hidden = h('div', { class: 'tk-probe', 'aria-hidden': 'true' });
  el.append(hidden);
  let probe = null, alive = true;

  // ---------- data ----------
  async function loadModel() {
    const url = ctx.static ? '__fs/tokens.json' : '__fs/tokens';
    const data = await fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return data || { files: [], modes: [], tokens: [], problems: [] };
  }

  function probeFrame() {
    if (probe) return probe;
    const sc = (opts.screens() || [])[0];
    if (!sc) return null;
    const device = opts.device(sc.device);
    probe = { sc, device, frame: createFrame({ device, theme: ctx.prefs.theme, bezel: false, chrome: false, interactive: false, readyTimeout: ctx.manifest.app?.readyTimeout }) };
    hidden.append(probe.frame.el);
    return probe;
  }
  // The app as it ships: the screen's own tweaks only, not this browser's Tweaks panel (a "brand" tweak would recolour it).
  async function loadIn(frame, sc, device, theme) {
    const env = ctx.env(device, { ...(frame.envExtra || {}), tweaks: { ...(sc.tweaks || {}) }, theme });
    const bridged = await frame.load(ctx.url(sc.path, device, sc.tweaks, sc.variant, { ...ctx.prefs, tweaks: {}, theme }), env);
    return bridged || frame.bridge;
  }

  /** The app's custom properties in each theme: { '--name': { light, dark } }, or null without a bridge. */
  async function readLive() {
    const p = probeFrame();
    if (!p) return null;
    const themes = ctx.manifest.themes?.length ? ctx.manifest.themes : [ctx.prefs.theme || 'light'];
    const out = {};
    for (const theme of themes) {
      if (!(await loadIn(p.frame, p.sc, p.device, theme))) return null;
      const vars = await p.frame.rpc('cssVars', {}, 4000).catch(() => null);
      if (!vars) return null;
      for (const [name, value] of Object.entries(vars)) (out[name] ||= {})[theme] = value;
    }
    return out;
  }

  function combine() {
    const base = state.model;
    const tokens = base.tokens.map((t) => ({ ...t, origin: 'files' }));
    let modes = [...base.modes];
    if (state.live) {
      const model = { tokens: new Map(tokens.map((t) => [t.path, t])), modes };
      const match = matchLive(model, state.live, { prefix: base.cssPrefix });
      state.match = match;
      for (const m of match.matched) {
        const t = model.tokens.get(m.path);
        t.css = m.name; t.inCode = true; t.differs = !m.same; t.live = state.live[m.name];
      }
      const extra = buildModel(liveTokenFiles(state.live, { skip: new Set(match.matched.map((m) => m.name)), prefix: base.cssPrefix }));
      for (const t of extra.tokens.values()) {
        if (model.tokens.has(t.path)) continue;
        tokens.push({ ...t, origin: 'code', inCode: true, live: state.live[t.css] });
      }
      modes = [...new Set([...modes, ...extra.modes])];
    }
    // A theme order the project knows (light before dark), then the rest.
    const order = ctx.manifest.themes?.length ? ctx.manifest.themes : ['light', 'dark'];
    state.modes = modes.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    state.tokens = tokens;
    ctx.tokenList = tokens; // the Cmd+K palette searches these
  }

  async function refresh() {
    state.loading = true;
    paint();
    state.model = await loadModel();
    state.files = state.model.files;
    state.problems = state.model.problems || [];
    combine();
    state.loading = false;
    paint();
    // The app's CSS, after the files are on screen (it takes a moment).
    const live = await readLive().catch(() => null);
    if (!alive) return;
    state.live = live;
    state.liveRead = true;
    combine();
    paint();
  }

  /** Load every screen once in the hidden frame and ask which of the tokens' custom properties it uses. */
  async function scanUsage() {
    const screens = opts.screens() || [];
    const names = state.tokens.map((t) => t.css).filter(Boolean);
    if (!screens.length || !names.length || state.scanning) return;
    const usage = {};
    state.scanning = { done: 0, total: screens.length };
    paint();
    const scan = { frame: createFrame({ device: opts.device(screens[0].device), theme: ctx.prefs.theme, bezel: false, chrome: false, interactive: false, readyTimeout: ctx.manifest.app?.readyTimeout }) };
    hidden.append(scan.frame.el);
    try {
      for (const sc of screens) {
        if (!alive) return;
        const device = opts.device(sc.device);
        if (device.id !== scan.frame.device.id) {
          scan.frame.destroy();
          scan.frame = createFrame({ device, theme: ctx.prefs.theme, bezel: false, chrome: false, interactive: false, readyTimeout: ctx.manifest.app?.readyTimeout });
          hidden.append(scan.frame.el);
        }
        if (await loadIn(scan.frame, sc, device, ctx.prefs.theme)) {
          const used = await scan.frame.rpc('varUsage', { names }, 6000).catch(() => []);
          for (const n of used || []) (usage[n] ||= []).push(sc.id);
        }
        state.scanning.done++;
        paintHead();
      }
    } finally { scan.frame.destroy(); }
    state.usage = usage;
    ctx.tokenUsage = usage;
    state.scanning = null;
    paint();
  }

  // ---------- filtering ----------
  const statusOf = (t) => (t.differs ? 'differs' : t.origin === 'code' ? 'code' : state.live && !t.inCode ? 'files' : null);
  function visible() {
    const q = state.query.trim().toLowerCase();
    return state.tokens.filter((t) => {
      if (state.filter !== 'all' && statusOf(t) !== state.filter) return false;
      if (!q) return true;
      return t.path.toLowerCase().includes(q) || (t.css || '').toLowerCase().includes(q) ||
        show(t.value).toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q);
    });
  }

  // ---------- painting ----------
  function badge(t) {
    const s = statusOf(t);
    if (!s) return null;
    const text = { differs: 'Differs', code: 'Only in code', files: 'Only in files' }[s];
    const why = { differs: 'The app’s CSS value differs from the token file', code: 'A custom property in the app’s CSS that no token file defines', files: 'In the token files, but the app’s CSS doesn’t use it' }[s];
    return h('span', { class: 'tk-badge tk-' + s, title: why }, text);
  }
  const swatch = (value, size = '') => {
    const sw = h('span', { class: 'tk-swatch' + (size ? ' ' + size : ''), title: show(value) });
    if (value != null) sw.style.setProperty('--sw', String(value));
    else sw.classList.add('none');
    return sw;
  };
  const valueIn = (t, mode) => (t.live && t.origin === 'code' ? t.live[mode] ?? t.modes?.[mode] ?? t.value : t.modes?.[mode] ?? t.value);
  const name = (t, group) => {
    const rest = group && t.path.startsWith(group + '.') ? t.path.slice(group.length + 1) : t.path;
    return h('span', { class: 'tk-name' }, h('b', null, label(rest)), h('small', null, t.css || t.path));
  };

  function select(path, scroll = false) {
    state.selected = path;
    for (const r of main.querySelectorAll('[data-token]')) r.classList.toggle('on', r.dataset.token === path);
    paintDetail();
    if (scroll) main.querySelector(`[data-token="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'center' });
  }
  const rowAttrs = (t, cls) => ({
    class: cls + (state.selected === t.path ? ' on' : ''), 'data-token': t.path, role: 'button', tabindex: '0',
    'aria-label': `${t.path} ${show(t.value)}`, onclick: () => select(t.path),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(t.path); } },
  });

  /** One status for a whole group (shown once on its heading), or null when tokens differ. */
  const groupStatus = (g) => { const s = g.tokens.map(statusOf); return s.every((x) => x === s[0]) ? s[0] : null; };

  function colourGroup(g) {
    let modes = state.modes.length ? state.modes : [null];
    if (g.ramp) {
      // One strip unless the modes really differ.
      if (modes.length > 1 && g.tokens.every((t) => modes.every((m) => sameValue(String(valueIn(t, m) ?? ''), String(valueIn(t, modes[0]) ?? ''))))) modes = [null];
      const shared = groupStatus(g);
      return h('div', { class: 'tk-ramp' }, ...modes.map((mode) => h('div', { class: 'tk-ramp-row' + (mode ? '' : ' single') },
        mode ? h('span', { class: 'tk-ramp-mode' }, mode) : null,
        h('div', { class: 'tk-ramp-strip' }, ...g.tokens.map((t) => {
          const v = valueIn(t, mode);
          const cell = h('div', rowAttrs(t, 'tk-ramp-cell'), swatch(v, 'tall'), h('b', null, t.path.split('.').at(-1)), h('small', null, show(v)));
          const b = !shared && badge(t); if (b) cell.append(b);
          return cell;
        })))));
    }
    const shared = groupStatus(g);
    return h('div', { class: 'tk-table tk-colours', style: `--modes:${modes.length}` },
      h('div', { class: 'tk-th' }, h('span', null, 'Name'), ...modes.map((m) => h('span', { class: 'tk-col' }, m || 'Value')), h('span', null, 'Value')),
      ...g.tokens.map((t) => h('div', rowAttrs(t, 'tk-tr'), name(t, g.key),
        ...modes.map((m) => h('span', { class: 'tk-col' }, swatch(valueIn(t, m)))),
        h('span', { class: 'tk-val' }, h('code', null, show(t.value)), t.aliasOf ? h('span', { class: 'tk-alias', title: 'Alias of ' + t.aliasOf.join(' → ') }, '→ ' + t.aliasOf[0]) : null, shared ? null : badge(t)))));
  }

  function previewOf(t, section) {
    const v = t.value;
    if (section === 'type') {
      const style = t.type === 'typography' ? typographyCss(v) : t.type === 'fontFamily' ? { fontFamily: v } : t.type === 'fontWeight' ? { fontWeight: v } : lengthPx(v) != null ? { fontSize: v } : {};
      const sample = h('span', { class: 'tk-specimen' }, t.type === 'fontFamily' ? 'Aa Bb Cc 0123' : 'The quick brown fox jumps over the lazy dog');
      for (const [k, x] of Object.entries(style)) if (x != null) sample.style[k] = String(x);
      return sample;
    }
    if (section === 'spacing') {
      const px = lengthPx(v);
      return px == null ? null : h('span', { class: 'tk-bar', style: `width:${Math.max(2, Math.min(px, 480))}px` });
    }
    if (section === 'radius') {
      const s = h('span', { class: 'tk-radius' });
      s.style.borderRadius = String(v);
      return s;
    }
    if (section === 'shadow') {
      const s = h('span', { class: 'tk-shadow' });
      s.style.boxShadow = shadowCss(v);
      return s;
    }
    if (section === 'border') {
      const s = h('span', { class: 'tk-border' });
      if (typeof v === 'object' && v) s.style.border = `${v.width ?? '1px'} ${v.style ?? 'solid'} ${v.color ?? 'currentColor'}`;
      else if (lengthPx(v) != null) s.style.borderWidth = String(v);
      return s;
    }
    if (section === 'motion') {
      const s = h('span', { class: 'tk-motion' }, h('i'));
      if (t.type === 'cubicBezier' || /ease|bezier/.test(String(v))) s.style.setProperty('--ease', Array.isArray(v) ? `cubic-bezier(${v.join(',')})` : String(v));
      else if (/^\d*\.?\d+m?s$/.test(String(v).trim())) s.style.setProperty('--dur', String(v));
      return s;
    }
    return null;
  }

  function listGroup(g, section) {
    const shared = groupStatus(g);
    return h('div', { class: 'tk-table tk-list tk-sec-' + section },
      ...g.tokens.map((t) => h('div', rowAttrs(t, 'tk-tr'), name(t, g.key),
        h('span', { class: 'tk-preview' }, previewOf(t, section)),
        h('span', { class: 'tk-val' }, h('code', { title: show(t.value) }, brief(t)), t.aliasOf ? h('span', { class: 'tk-alias' }, '→ ' + t.aliasOf[0]) : null, shared ? null : badge(t)))));
  }

  function paintHead() {
    const counts = Object.fromEntries(FILTERS.map(([k]) => [k, k === 'all' ? state.tokens.length : state.tokens.filter((t) => statusOf(t) === k).length]));
    const sources = [...state.files, ...(state.tokens.some((t) => t.origin === 'code') || state.match?.matched.length ? ['app CSS'] : [])];
    const search = h('input', { class: 'tk-search', type: 'search', placeholder: 'Search tokens', 'aria-label': 'Search tokens', value: state.query,
      oninput: (e) => { state.query = e.target.value; paintMain(); } });
    const seg = h('div', { class: 'seg tk-filters', role: 'group', 'aria-label': 'Show' }, ...FILTERS.map(([k, text]) => h('button', {
      class: state.filter === k ? 'on' : '', 'aria-pressed': String(state.filter === k), disabled: k !== 'all' && !counts[k],
      onclick: () => { state.filter = k; paint(); } }, text, counts[k] && k !== 'all' ? h('span', { class: 'tk-count' }, counts[k]) : null)));
    const scan = state.scanning
      ? h('span', { class: 'tk-scan muted', role: 'status' }, `Looking at screens… ${state.scanning.done}/${state.scanning.total}`)
      : h('button', { class: 'btn ghost', title: 'Load each screen once and see which tokens it uses', onclick: scanUsage, disabled: !state.tokens.some((t) => t.css) }, state.usage ? 'Rescan usage' : 'Find where tokens are used');
    head.replaceChildren(
      h('div', { class: 'tk-title' }, h('h1', null, 'Tokens'),
        h('p', { class: 'muted', title: sources.join('\n') }, state.loading ? 'Reading tokens…'
          : `${state.tokens.length} tokens${state.modes.length ? ` · ${state.modes.join(' / ')}` : ''} · ${summary(sources)}${!state.liveRead ? ' · reading the app’s CSS…' : ''}`)),
      h('div', { class: 'tk-tools' }, h('label', { class: 'tk-searchbox' }, h('span', { html: SEARCH, 'aria-hidden': 'true' }), search), seg, scan));
    if (document.activeElement?.classList?.contains('tk-search')) { const s = head.querySelector('.tk-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }

  function paintMain() {
    const list = visible();
    const sections = TOKEN_SECTIONS.map(([key, title]) => [key, title, list.filter((t) => tokenSection(t) === key)]).filter(([, , ts]) => ts.length);
    nav.replaceChildren(h('b', { class: 'tk-nav-title' }, 'Sections'), ...sections.map(([key, title, ts]) => h('a', { href: '#', class: 'tk-nav-item', onclick: (e) => {
      e.preventDefault(); main.querySelector(`#tk-sec-${key}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    } }, h('span', null, title), h('span', { class: 'tk-count' }, ts.length))));
    const top = main.scrollTop;
    const blocks = [];
    if (state.problems.length) {
      blocks.push(h('details', { class: 'tk-problems' }, h('summary', null, `${state.problems.length} ${state.problems.length === 1 ? 'problem' : 'problems'} in the token files`),
        h('ul', null, ...state.problems.map((p) => h('li', null, p)))));
    }
    if (!state.loading && !state.tokens.length) {
      blocks.push(h('div', { class: 'tk-empty' },
        h('h2', null, 'No tokens yet'),
        h('p', null, 'Add token files to the project (W3C DTCG, Tokens Studio, Style Dictionary, Figma’s variables export, Material Theme Builder, or CSS custom properties) in tokens/, or point flowstage.json at them:'),
        h('pre', null, '"tokens": { "files": ["tokens/**/*.json"] }'),
        h('p', { class: 'muted' }, state.liveRead ? 'The app’s CSS has no custom properties on :root either.' : 'Reading the app’s CSS…')));
    }
    if (!state.loading && state.tokens.length && !list.length) blocks.push(h('p', { class: 'tk-none muted' }, 'No tokens match.'));
    for (const [key, title, ts] of sections) {
      const groups = groupTokens(ts);
      blocks.push(h('section', { class: 'tk-section', id: 'tk-sec-' + key, 'aria-labelledby': 'tk-h-' + key },
        h('h2', { id: 'tk-h-' + key }, title, h('span', { class: 'tk-count' }, ts.length)),
        ...groups.map((g) => h('div', { class: 'tk-group' },
          groups.length > 1 || g.key.includes('.') || groupStatus(g) ? h('h3', null, g.title, h('small', null, g.key), groupStatus(g) ? badge(g.tokens[0]) : null) : null,
          key === 'color' ? colourGroup(g) : listGroup(g, key)))));
    }
    main.replaceChildren(...blocks);
    main.scrollTop = top;
  }

  function copyBtn(text, what) {
    return h('button', { class: 'tk-copy', title: `Copy ${what}`, 'aria-label': `Copy ${what}`, html: COPY, onclick: async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(text); ctx.toast(`Copied ${text}`, 'info', 1600); } catch { ctx.toast('Could not copy.', 'error'); }
    } });
  }

  function paintDetail() {
    const t = state.tokens.find((x) => x.path === state.selected);
    detail.hidden = !t;
    el.classList.toggle('tk-has-detail', !!t);
    if (!t) { detail.replaceChildren(); return; }
    const section = tokenSection(t);
    const modes = state.modes.length ? state.modes : [null];
    const rows = [];
    rows.push(h('div', { class: 'tk-d-head' }, h('div', null, h('small', { class: 'muted' }, TOKEN_SECTIONS.find(([k]) => k === section)?.[1]), h('h2', null, t.path)),
      h('button', { class: 'tk-copy', 'aria-label': 'Close', title: 'Close (Esc)', html: CLOSE, onclick: () => select(null) })));
    if (t.description) rows.push(h('p', { class: 'tk-d-desc' }, t.description));
    const badgeEl = badge(t);
    if (badgeEl) rows.push(h('p', null, badgeEl));
    const field = (k, v, copy) => h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, k), h('span', { class: 'tk-d-v' }, v), copy || null);
    if (t.css) rows.push(field('CSS variable', h('code', null, t.css), copyBtn(`var(${t.css})`, 'the CSS variable')));
    rows.push(field('Type', t.type || '—'));
    rows.push(h('h3', null, modes.length > 1 ? 'Values' : 'Value'));
    for (const mode of modes) {
      const v = valueIn(t, mode);
      const liveV = t.live && mode ? t.live[mode] : null;
      rows.push(h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, mode || 'Value'),
        h('span', { class: 'tk-d-v' }, section === 'color' ? swatch(v) : null, h('code', null, section === 'shadow' ? shadowCss(v) : show(v)),
          liveV != null && t.origin !== 'code' && !sameValue(String(liveV), String(v ?? ''), 1) ? h('span', { class: 'tk-badge tk-differs', title: 'The app’s CSS has this value' }, 'app: ' + liveV) : null),
        copyBtn(show(v), 'the value')));
    }
    if (section === 'color' && modes.length) {
      const bg = state.tokens.find((x) => /(^|\.)(bg|background|surface|canvas)$/.test(x.path));
      if (bg && bg.path !== t.path) {
        const r = contrast(String(valueIn(t, modes[0]) ?? ''), String(valueIn(bg, modes[0]) ?? ''));
        if (r) rows.push(field(`Contrast on ${bg.path}`, h('span', null, `${r}:1`, h('span', { class: 'tk-badge ' + (r >= 4.5 ? 'tk-ok' : r >= 3 ? 'tk-files' : 'tk-differs') }, r >= 4.5 ? 'AA text' : r >= 3 ? 'AA large' : 'Low'))));
      }
    }
    if (t.aliasOf) {
      rows.push(h('h3', null, 'Alias of'));
      rows.push(h('div', { class: 'tk-d-chain' }, ...t.aliasOf.flatMap((p, i) => [i ? h('span', { class: 'muted' }, '→') : null, h('button', { class: 'chip', onclick: () => select(p, true) }, p)])));
    }
    const usedBy = state.tokens.filter((x) => x.aliasOf?.[0] === t.path);
    if (usedBy.length) {
      rows.push(h('h3', null, 'Referenced by'));
      rows.push(h('div', { class: 'tk-d-chain' }, ...usedBy.map((x) => h('button', { class: 'chip', onclick: () => select(x.path, true) }, x.path))));
    }
    rows.push(h('h3', null, 'Sources'));
    const src = [...(t.source || []).filter((s) => s.kind === 'file').map((s) => s.file + (s.set ? ` · ${s.set}` : '')), ...(t.inCode ? ['app CSS'] : [])];
    rows.push(h('ul', { class: 'tk-d-list' }, ...[...new Set(src)].map((s) => h('li', null, s))));
    rows.push(h('h3', null, 'Used on'));
    if (!t.css) rows.push(h('p', { class: 'muted' }, 'The app’s CSS doesn’t use this token as a custom property, so its use can’t be traced.'));
    else if (!state.usage) rows.push(h('button', { class: 'btn ghost', onclick: scanUsage, disabled: !!state.scanning }, state.scanning ? 'Looking at screens…' : 'Find where it’s used'));
    else {
      const ids = state.usage[t.css] || [];
      const byId = new Map((opts.screens() || []).map((s) => [s.id, s]));
      rows.push(ids.length ? h('ul', { class: 'tk-d-list' }, ...ids.map((id) => h('li', null, h('button', { class: 'tk-link', onclick: () => opts.openScreen(id) }, byId.get(id)?.title || id))))
        : h('p', { class: 'muted' }, 'No screen uses it.'));
    }
    detail.replaceChildren(...rows);
  }

  function paint() {
    if (!alive) return;
    paintHead();
    paintMain();
    paintDetail();
  }

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.selected) { e.stopPropagation(); select(null); }
    if (e.key === '/' && !e.target.closest('input, textarea')) { e.preventDefault(); head.querySelector('.tk-search')?.focus(); }
  });

  return {
    el,
    open(params) {
      const token = params?.get?.('token');
      if (!state.model) refresh().then(() => token && select(token, true));
      else if (token) select(token, true);
    },
    refresh,
    tokens: () => state.tokens,
    close() { alive = false; probe?.frame.destroy(); probe = null; },
  };
}
