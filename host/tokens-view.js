// Phase C2: the Tokens page. The project's design tokens, laid out like a design-system doc: a section list on the left,
// colours (ramps and semantic rows with every mode side by side), typography specimens, spacing and radius drawings,
// shadows, motion and the rest; a detail panel on the right with the CSS variable, values per mode, the alias chain,
// sources and the screens that use the token.
//
// Sources: token files (served by /__fs/tokens, or __fs/tokens.json in a static copy) and the app's own CSS custom
// properties, read in a hidden frame through the bridge, in each theme. Properties no file claims become tokens too.
import { h } from './util.js';
import { menu } from './menu.js';
import { contextMenu } from './context-menu.js';
import { createFrame } from './frame.js';
import { TOKEN_SECTIONS, toCSS, toDTCG, applyTokenEdits, blurCss, buildModel, collectionsOf, contrast, effectKind, groupEffects, groupTokens, shadowLayers, lengthPx, liveTokenFiles, matchLive, sameValue, shadowCss, tokenSection, tokenTaskText, typographyCss, upsertTokenEdit, describeTokenEdit } from './tokens-core.js';
import { suggestionTray, tokenForm } from './tokens-edit.js';
import { pageLayout } from './page-layout.js';
import { pageComments } from './page-comments.js';
import { exampleOf, otherPreview } from './token-visuals.js';
import { newId } from './comments-core.js';
import { FIGMA_DEFAULT_TOKEN_FILE, figmaSyncTaskText, pendingFigmaSync } from './figma-core.js';
import { driftRowId, exportTaskText, pickSummary, syncTaskText } from './sync-core.js';
import { exportDesignMd, importDesignMd, loadDesignMd, openDesignMdImport } from './design-md-view.js';
import { openFigmaConnect, openLibraryConnect, uploadFiles } from './connect-view.js';
import { SOURCE_ICONS, emptyState } from './empty-state.js';
import { libraryChip, loadLibrary, openPullDialog } from './library-view.js';
import { directionPicker, openExportDialog, openSyncDialog } from './tokens-sync.js';

const COPY = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>';
const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const SEARCH = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.25"/><path d="m10 10 3.5 3.5"/></svg>';
const ico = (d) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const SECTION_ICON = {
  color: ico('<circle cx="6" cy="6.5" r="3.5"/><circle cx="10" cy="6.5" r="3.5"/><circle cx="8" cy="10" r="3.5"/>'),
  type: ico('<path d="M3 4.5V3h10v1.5M8 3v10M6 13h4"/>'),
  spacing: ico('<path d="M2.5 3v10M13.5 3v10M5 8h6M5 8l1.5-1.5M5 8l1.5 1.5M11 8l-1.5-1.5M11 8l-1.5 1.5"/>'),
  effect: ico('<rect x="2.5" y="2.5" width="8" height="8" rx="2"/><path d="M13.5 6v5.5a2 2 0 0 1-2 2H6"/>'),
  motion: ico('<path d="M2.5 12.5c4 0 4-9 11-9"/><circle cx="2.5" cy="12.5" r=".6" fill="currentColor"/>'),
  radius: ico('<path d="M3 13V8a5 5 0 0 1 5-5h5"/>'),
  border: ico('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5" stroke-dasharray="2.2 1.6"/>'),
  icon: ico('<path d="M8 2.2l1.7 3.6 3.8.5-2.8 2.6.7 3.8L8 10.9l-3.4 1.8.7-3.8-2.8-2.6 3.8-.5z"/>'),
  other: ico('<circle cx="4" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12" cy="8" r="1"/>'),
};
const FILTERS = [['all', 'All'], ['suggested', 'Suggested'], ['differs', 'Differs'], ['drift', 'Drift'], ['code', 'Only in code'], ['files', 'Only in files']];
const PLUS = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>';
const FIGMA_ICO = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.1 1.9h1.9v4.2H6.1a2.1 2.1 0 1 1 0-4.2zM8 1.9h1.9a2.1 2.1 0 1 1 0 4.2H8zM6.1 6.1h1.9v4.2H6.1a2.1 2.1 0 1 1 0-4.2zM8 6.1h1.9a2.1 2.1 0 1 1-1.9 2.1zM6.1 10.3h1.9v2.1a2.1 2.1 0 1 1-1.9-2.1z"/></svg>';
const MD_ICO = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1.4"/><path d="M4.3 10.4V5.9l1.8 1.9 1.8-1.9v4.5M9.8 5.9v4.5M8.6 9l1.2 1.5L11 9"/></svg>';
const TOKENS_ICO = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 2.2h4.2L12.5 7v6.8H3.5z"/><path d="M7.6 2.2V7h4.9M5.4 9.2h4M5.4 11.3h4"/></svg>';
const CSS_ICO = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.4 2.8 4.1 13.2M11.9 2.8l-1.3 10.4M2.6 6h11M2.4 10h11"/></svg>';
const IMPORT_ICO = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 10V2.8M5.2 5.6 8 2.8l2.8 2.8M3 12.6h10"/></svg>';
const EXPORT_ICO = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.6v7.2M5.2 7.2 8 10l2.8-2.8M3 12.6h10"/></svg>';

const label = (seg) => String(seg).replace(/[-_]/g, ' ');
const KIND = { primitive: ['Primitives', 'Raw values. Other tokens point at these.'], semantic: ['Semantic', 'Named by purpose; they point at primitives.'],
  component: ['Component', 'Tokens for one component.'], code: ['In the app’s CSS', 'Custom properties no token file defines.'] };
const title2 = (s) => String(s).replace(/^\w/, (c) => c.toUpperCase());
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
/** "from tokens/brew.tokens.json, Figma and the app's CSS", or "from 3 files, Figma and the app's CSS". */
const summary = (sources) => {
  const files = sources.filter((s) => s !== 'app CSS' && s !== 'Figma');
  const named = [...(files.length === 1 ? files : files.length ? [`${files.length} files`] : []),
    ...(sources.includes('Figma') ? ['Figma'] : []), ...(sources.includes('app CSS') ? ['the app’s CSS'] : [])];
  return named.length ? 'from ' + named.join(named.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, named.length > 2 ? ' and $1' : ' and $1') : 'no sources yet';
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
  if (t.type === 'shadow' || (v && typeof v === 'object' && 'offsetY' in v)) {
    const layers = shadowLayers(v);
    return layers.length > 1 ? `${layers.length} layers · ${shadowCss(v)}` : shadowCss(v);
  }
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
    query: '', filter: 'all', searchOpen: false, reveal: null, selected: null, usage: null, scanning: null, error: null,
    edits: [], note: '', editing: null, trayOpen: false,
    data: null, brands: [], brand: null, collections: [], collectionsOn: false, icons: [], iconSize: 24,
    figma: null, figmaDrift: new Map(), figmaMessage: null, figmaInfo: null, figmaBusy: false, figmaTask: null, syncTask: null,
    picks: new Map(), sent: new Set(), mcp: null, library: null, designMd: null,
  };
  const brandKey = () => 'fs.tokens.brand:' + (ctx.manifest?.name || location.pathname);
  const sectionKey = () => 'fs.tokens.section:' + (ctx.manifest?.name || location.pathname);
  state.section = store.get(sectionKey()) || 'color';
  const canEdit = () => !ctx.static && !ctx.guest;
  /** The tokens with the pending suggestions applied (what the page shows). */
  const myEdits = () => state.edits.filter((e) => !e.brand || e.brand === state.brand);
  const shown = () => applyTokenEdits(state.tokens, myEdits()).map((t) => (t.collection || t.edit !== 'create' ? t : { ...t, collection: t.pending?.to?.collection || state.collections.find((c) => c.kind === 'semantic')?.name || state.collections[0]?.name }));
  const el = h('div', { class: 'tk-view', role: 'region', 'aria-label': 'Design tokens' });
  const notice = h('div', { class: 'pgl-notice', role: 'status', hidden: true });
  const tray = h('div', { class: 'tk-tray-slot' });
  const nav = h('nav', { class: 'tk-nav', 'aria-label': 'Token sections' });
  const main = h('div', { class: 'tk-main' });
  const detail = h('aside', { class: 'tk-detail', 'aria-label': 'Token details', hidden: true });
  const head = h('header', { class: 'tk-head' });
  const body = h('div', { class: 'tk-body' }, nav, main, detail);
  el.append(head, notice, body, tray);
  el.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, [data-token], button, a, .fs-menu')) return;
    e.preventDefault();
    const drift = !!state.figma?.drift?.length;
    const items = [];
    if (canEdit()) items.push({ label: 'New token', hint: '+', run: () => { state.editing = 'new'; paintDetail(true); } });
    items.push({ label: state.usage ? 'Rescan where tokens are used' : 'Find where tokens are used', hint: state.scanning ? '…' : '', disabled: !!state.scanning || !state.tokens.some((t) => t.css), run: () => void scanUsage() });
    if (drift) items.push({ sep: true }, { label: state.figmaTask ? 'Drift sent' : 'Send drift to agent', disabled: !!state.figmaTask, run: () => sendDrift() });
    if (canEdit() && state.figmaInfo?.configured) items.push({ sep: true }, { label: state.figmaBusy ? 'Refreshing…' : 'Refresh Figma', disabled: state.figmaBusy, run: () => refreshFigma() });
    if (items.length) contextMenu({ x: e.clientX, y: e.clientY, label: 'Tokens page', items });
  });
  detail.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, button, a, .fs-menu')) return;
    const t = !state.selected?.startsWith('icon:') ? shown().find((x) => x.path === state.selected) : null;
    if (t) tokenMenu(t, e);
  });
  const layout = pageLayout(ctx, el, {
    capture: () => main.querySelector('[data-token].on')?.closest('.tk-section')?.id.slice(7),
    change(section) {
      if (layout.all() && state.selected && innerWidth < 900) state.searchOpen = false;
      if (section) { state.section = section; store.set(sectionKey(), section); }
      paintHead();
      paintSearchBar();
      paintMain();
      return main.querySelector('[data-token].on') || main.querySelector('#tk-sec-' + CSS.escape(state.section)) || main.querySelector('.tk-page-head');
    },
  });
  pageComments(ctx, el, { view: 'tokens', pageId: opts.pageId }); // the comment cursor works on this page
  const searchBar = h('div', { class: 'tk-searchbar', role: 'search', hidden: true }); // the Board's search: opened from the toolbar
  el.append(searchBar);
  const hidden = h('div', { class: 'tk-probe', 'aria-hidden': 'true' });
  el.append(hidden);
  let probe = null, alive = true;

  // ---------- suggested changes ----------
  async function loadEdits() {
    if (ctx.static) return;
    const data = await fetch('__fs/token-edits', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    state.edits = Array.isArray(data?.edits) ? data.edits : [];
    tidy();
  }
  async function saveEdits() {
    paint();
    if (!canEdit()) return;
    const ok = await fetch('__fs/token-edits', { method: 'POST', body: JSON.stringify({ edits: state.edits }) }).then((r) => r.ok).catch(() => false);
    if (!ok) ctx.toast('Could not save the suggestion.', 'error');
  }
  /** Sent suggestions go once their task is accepted; a deleted task frees them again. */
  function tidy() {
    if (!ctx.comments?.loaded?.()) return false;
    let changed = false;
    state.edits = state.edits.filter((e) => {
      if (!e.task) return true;
      const c = ctx.comments.find(e.task);
      if (!c) { delete e.task; changed = true; return true; }
      if (c.resolved) { changed = true; return false; }
      return true;
    });
    return changed;
  }
  function suggest(edit) {
    const token = state.tokens.find((t) => t.path === edit.path);
    const src = token?.source?.find((s) => s.kind === 'file');
    const brandFile = token?.source?.some((s) => s.brand) ? state.brand : null;
    const collFile = edit.op === 'create' && edit.to?.collection ? state.tokens.find((t) => t.collection === edit.to.collection && t.source?.[0]?.kind === 'file')?.source[0] : null;
    const full = { ...edit, ...(src && { file: src.file }), ...(collFile && { file: collFile.file }), ...(brandFile && { brand: brandFile }), ...(collFile?.brand && { brand: state.brand }), ...(token?.css && { css: token.css }),
      ...(edit.op === 'delete' && state.usage && token?.css && { usedOn: state.usage[token.css] || [] }),
      by: ctx.comments?.author?.() || null, at: new Date().toISOString() };
    state.edits = upsertTokenEdit(state.edits, full);
    state.editing = null;
    state.selected = edit.op === 'delete' ? edit.path : edit.to?.path || edit.path;
    saveEdits();
  }
  function undo(path) {
    state.edits = state.edits.filter((e) => e.path !== path && (e.to?.path || e.path) !== path);
    state.editing = null;
    saveEdits();
  }
  async function sendToAgent(note) {
    const list = state.edits.filter((e) => !e.task);
    if (!list.length || !ctx.comments) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const files = [...new Set(list.map((e) => e.file).filter(Boolean))];
    const c = {
      id: newId(), anchor: { view: 'tokens', ...(opts.pageId?.() && { page: opts.pageId() }) }, author, created: at,
      text: tokenTaskText(list, note), context: { kind: 'tokens', edits: list, files }, task: { to: 'agent' },
    };
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    if (!ok) { ctx.toast('Could not send it to the agent.', 'error'); return; }
    for (const e of list) e.task = c.id;
    state.note = '';
    await saveEdits();
    ctx.comments.sentToast?.(1, `${list.length} token ${list.length === 1 ? 'change' : 'changes'} sent`, ctx.mp?.listening?.() || []);
  }

  // ---------- Figma drift and sync ----------
  /** The owner's picks (direction per drift row) as one task; the Figma side names the detected MCP. */
  async function sendSync(rows = state.figma?.drift || []) {
    const fig = state.figma;
    if (!rows.length || !ctx.comments || !canEdit()) return false;
    const picked = rows.filter((r) => state.picks.has(driftRowId(r)));
    const text = syncTaskText(picked, state.picks, { file: fig?.file, route: state.mcp?.figma, source: fig?.source, modes: ctx.manifest?.figma?.tokens?.modes || null });
    if (!text) return false;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const c = {
      id: newId(), anchor: { view: 'tokens', ...(opts.pageId?.() && { page: opts.pageId() }) }, author, created: at, text,
      context: { kind: 'tokens', figmaSync: true, direction: picked.map((r) => ({ path: r.path, mode: r.mode, status: r.status, to: state.picks.get(driftRowId(r)) === 'code' ? 'figma' : 'code' })),
        file: fig?.file, figmaSource: fig?.source, ...(state.mcp?.figma && { mcp: state.mcp.figma.kind }) },
      task: { to: 'agent' },
    };
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    if (!ok) { ctx.toast('Could not send the sync task to the agent.', 'error'); return false; }
    const s = pickSummary(picked, state.picks);
    for (const r of picked) { state.sent.add(driftRowId(r)); state.picks.delete(driftRowId(r)); }
    state.figmaTask = c.id;
    paint();
    ctx.comments.sentToast?.(1, `Sync sent: ${s.text}`, ctx.mp?.listening?.() || []);
    return true;
  }
  /** Every drift row, a direction for each. */
  function reviewDrift() {
    const rows = state.figma?.drift || [];
    if (!rows.length) return;
    openSyncDialog({
      rows, picks: state.picks, route: state.mcp?.figma, file: state.figma?.file,
      value: (row, side) => { const v = side === 'code' ? row.code : row.figma; return h('span', { class: 'tk-sync-val' }, tokenSection(row) === 'color' && v ? swatch(v, 'sm') : null, h('code', { title: show(v) }, show(v))); },
      sent: state.sent,
      onChange: () => { paintHead(); paintDetail(); },
      onSend: () => sendSync(rows),
    });
  }
  /** DESIGN.md: Export writes it from the tokens; Import shows what an edited file changes and writes what is ticked. */
  async function designMdExport() {
    const r = await exportDesignMd();
    if (!r?.ok) { ctx.toast(r?.error || 'Could not write DESIGN.md.', 'error'); return; }
    state.designMd = await loadDesignMd();
    paintHead();
    ctx.toast(r.changed ? `Wrote ${r.file}: ${r.tokens} tokens.` : `${r.file} was already up to date.`);
  }
  function designMdImport() {
    const st = state.designMd;
    if (!st?.exists) { ctx.toast('There is no DESIGN.md yet. Export one first, or add it to the project folder.'); return; }
    openDesignMdImport(st, { onImport: async (keys) => {
      const r = await importDesignMd(keys);
      if (!r?.ok) return r?.error || 'Could not import.';
      if (!await reloadFiles()) return true;
      state.designMd = await loadDesignMd();
      state.library = ctx.static || !ctx.manifest?.library ? null : await loadLibrary();
      paint();
      ctx.toast(`Imported ${r.changed + r.added} from DESIGN.md${r.skipped?.length ? `; skipped ${r.skipped.length}: ${r.skipped[0]}` : ''}`);
      return true;
    } });
  }
  /** Pull updates from the connected design system: a diff first, then the copy. */
  function pullLibrary() {
    const lib = state.library;
    if (!lib?.diff || !canEdit()) return;
    openPullDialog(lib, { onPull: async () => {
      const r = await fetch('__fs/library/pull', { method: 'POST' }).then((x) => x.json()).catch(() => null);
      if (!r?.ok) return r?.error || 'Could not pull.';
      state.library = await loadLibrary();
      if (!await reloadFiles()) return true;
      paint();
      ctx.toast(`Pulled from ${lib.system?.name || 'the design system'}: ${r.touched} token change${r.touched === 1 ? '' : 's'}${r.skipped?.length ? `; kept your edits in ${r.skipped.join(', ')}` : ''}.`);
      return true;
    } });
  }
  /** Export to Figma: every token to a Figma file (existing, or a new one), one task for the agent. */
  function exportToFigma() {
    if (!canEdit() || !state.tokens.length || !ctx.comments) return;
    const file = ctx.manifest?.figma?.file || '';
    // Token files only: not the app's own CSS properties, and not suggestions that are not in the files yet.
    const tokens = state.tokens.filter((t) => t.origin === 'files' && !t.edit);
    if (!tokens.length) return;
    openExportDialog({
      tokens, modes: state.modes, route: state.mcp?.figma, file, name: ctx.manifest?.name || '',
      onSend: async (target) => {
        const text = exportTaskText(tokens, { modes: state.modes, target, route: state.mcp?.figma, project: ctx.manifest?.name || '' });
        if (!text) return false;
        const author = ctx.comments.author() || null, at = new Date().toISOString();
        const c = {
          id: newId(), anchor: { view: 'tokens', ...(opts.pageId?.() && { page: opts.pageId() }) }, author, created: at, text,
          context: { kind: 'tokens', figmaExport: true, ...(target.file && { figmaFile: target.file }), ...(state.mcp?.figma && { mcp: state.mcp.figma.kind }) },
          task: { to: 'agent' },
        };
        const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
        if (ok) ctx.comments.sentToast?.(1, `Export sent: ${tokens.length} tokens to ${target.create ? 'a new Figma file' : 'Figma'}`, ctx.mp?.listening?.() || []);
        return ok;
      },
    });
  }
  /** The agent route: it writes figma.tokens.file as DTCG through the Figma MCP. */
  const pendingSync = () => pendingFigmaSync(ctx.comments?.all() || [], ctx.manifest.figma || {})?.id;
  async function syncFromFigma() {
    const cfg = ctx.manifest?.figma || {};
    if (!ctx.comments || !canEdit() || state.syncTask) return;
    const output = cfg.tokens?.file || FIGMA_DEFAULT_TOKEN_FILE;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const c = {
      id: newId(), anchor: { view: 'tokens', ...(opts.pageId?.() && { page: opts.pageId() }) }, author, created: at,
      text: figmaSyncTaskText({ file: cfg.file || null, output, collections: cfg.tokens?.collections || [], modes: cfg.tokens?.modes || {} }),
      context: { kind: 'tokens', figmaSync: true, output, ...(cfg.file && { figmaFile: cfg.file }) }, task: { to: 'agent' },
    };
    state.syncTask = c.id;
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    if (!ok) { state.syncTask = null; ctx.toast('Could not send the Figma sync task.', 'error'); return; }
    paint();
    ctx.comments.sentToast?.(1, 'Figma sync task sent', ctx.mp?.listening?.() || []);
  }
  /** Re-read the REST variables or the export file now. */
  async function refreshFigma() {
    if (state.figmaBusy || !canEdit()) return;
    state.figmaBusy = true;
    paintHead();
    const r = await fetch('__fs/figma/refresh', { method: 'POST' }).then((x) => x.json()).catch(() => null);
    state.figmaBusy = false;
    if (!r?.ok) { ctx.toast(r?.message || 'Could not refresh from Figma.', 'error'); paint(); return; }
    if (!await reloadFiles()) return;
    paint();
    ctx.toast(r.source === 'file' ? `Read ${state.figmaInfo?.tokensFile || 'the Figma export'} again` : r.lastModified ? `Figma variables updated (${r.lastModified})` : 'Figma variables updated', 'info');
  }

  // ---------- data ----------
  async function loadModel() {
    const url = ctx.static ? '__fs/tokens.json' : '__fs/tokens';
    const data = await fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return Array.isArray(data?.tokens) && Array.isArray(data?.modes) ? data : null;
  }

  async function reloadFiles() {
    const data = await loadModel();
    state.error = !data;
    if (!data) { paint(); return false; }
    state.data = data;
    pickBrand(state.brand);
    return true;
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

  /** One brand at a time: the brand's tokens, themes and collections become the model. */
  function pickBrand(name) {
    const d = state.data;
    state.brands = (d.brands || []).map((b) => b.name);
    const b = d.brands?.find((x) => x.name === name) || d.brands?.[0];
    state.brand = b?.name || null;
    state.model = b ? { ...d, tokens: b.tokens, modes: b.modes, problems: b.problems, collections: b.collections, collectionsOn: b.collectionsOn } : d;
    state.files = d.files || [];
    state.icons = d.icons || [];
    state.problems = state.model.problems || [];
    state.syncTask = pendingSync();
    state.figmaInfo = d.figmaInfo || null;
    state.figmaMessage = d.figmaMessage || null;
    const fig = d.figma || b?.figma ? { ...(d.figma || {}), ...(b?.figma?.drift && { drift: b.figma.drift }) } : null;
    state.figma = fig?.drift?.length || fig?.file ? fig : null;
    state.mcp = d.mcp || null;
    const live = new Set((state.figma?.drift || []).map(driftRowId));
    for (const id of [...state.picks.keys()]) if (!live.has(id)) state.picks.delete(id);
    for (const id of [...state.sent]) if (!live.has(id)) state.sent.delete(id);
    state.figmaDrift = new Map();
    for (const row of state.figma?.drift || []) {
      const rows = state.figmaDrift.get(row.path) || [];
      rows.push(row);
      state.figmaDrift.set(row.path, rows);
    }
    combine();
  }
  function setBrand(name) {
    store.set(brandKey(), name);
    pickBrand(name);
    if (state.selected && !shown().some((t) => t.path === state.selected)) state.selected = null;
    paint();
  }

  function combine() {
    const base = state.model;
    // The app's CSS shows one brand; compare it with the first (the one a project ships by default).
    const compare = !state.brands.length || state.brand === state.brands[0];
    const tokens = base.tokens.map((t) => ({ ...t, origin: t.origin === 'figma' ? 'figma' : 'files' }));
    let modes = [...base.modes];
    // The app's themes are named by the project (light, dark); the files may say Light, Dark. Same theme, one column.
    const liveAs = (name) => modes.find((m) => m.toLowerCase().replace(/[\s_-]+/g, '') === name.toLowerCase().replace(/[\s_-]+/g, '')) || name;
    const live = state.live && Object.fromEntries(Object.entries(state.live).map(([n, v]) => [n, Object.fromEntries(Object.entries(v).map(([th, x]) => [liveAs(th), x]))]));
    if (live) {
      const model = { tokens: new Map(tokens.map((t) => [t.path, t])), modes };
      const match = matchLive(model, live, { prefix: base.cssPrefix });
      state.match = match;
      for (const m of match.matched) {
        const t = model.tokens.get(m.path);
        t.css = m.name; t.inCode = true; t.differs = compare && !m.same; t.live = compare ? live[m.name] : null;
      }
      const extra = buildModel(liveTokenFiles(live, { skip: new Set(match.matched.map((m) => m.name)), prefix: base.cssPrefix }));
      for (const t of extra.tokens.values()) {
        if (model.tokens.has(t.path)) continue;
        tokens.push({ ...t, origin: 'code', inCode: true, live: live[t.css] });
      }
      modes = [...new Set([...modes, ...extra.modes])];
    }
    // A theme order the project knows (light before dark), then the rest.
    const order = ctx.manifest.themes?.length ? ctx.manifest.themes : ['light', 'dark'];
    state.modes = modes.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    state.tokens = tokens;
    const cols = base.collections?.length ? base.collections : collectionsOf(tokens.filter((t) => t.origin !== 'code')).collections;
    state.collections = [...cols, ...(tokens.some((t) => t.origin === 'code') && !cols.some((c) => c.kind === 'code') ? [{ name: 'App CSS', kind: 'code', count: tokens.filter((t) => t.origin === 'code').length }] : [])];
    state.collectionsOn = !!base.collectionsOn;
    ctx.tokenList = tokens; // the Cmd+K palette searches these
  }

  let generation = 0;
  async function refresh() {
    const id = ++generation;
    state.loading = true;
    paint();
    await loadEdits();
    const model = await loadModel();
    if (!alive || id !== generation) return;
    state.error = !model;
    state.data = model || state.data || { files: [], modes: [], tokens: [], problems: [] };
    state.library = ctx.static || !ctx.manifest?.library ? null : await loadLibrary();
    state.designMd = ctx.static ? null : await loadDesignMd();
    if (!alive || id !== generation) return;
    pickBrand(store.get(brandKey()));
    state.loading = false;
    paint();
    // The app's CSS, after the files are on screen (it takes a moment).
    const live = await readLive().catch(() => null);
    if (!alive || id !== generation) return;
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
    let skipped = 0;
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
          const used = await scan.frame.rpc('varUsage', { names }, 6000).catch(() => null);
          if (!used) skipped++;
          for (const n of used || []) (usage[n] ||= []).push(sc.id);
        } else skipped++;
        state.scanning.done++;
        paintHead();
      }
    } finally { scan.frame.destroy(); }
    state.skipped = skipped;
    state.usage = usage;
    ctx.tokenUsage = usage;
    state.scanning = null;
    paint();
  }

  // ---------- filtering ----------
  // Primitives are meant to be used through semantic tokens, so "only in files" says nothing about them.
  const primitive = (t) => state.collectionsOn && state.collections.find((c) => c.name === t.collection)?.kind === 'primitive';
  const driftOf = (t) => state.figmaDrift.get(t.path) || null;
  const statusOf = (t) => (t.differs ? 'differs' : t.origin === 'code' ? 'code' : t.origin === 'suggested' ? null : state.live && !t.inCode && !primitive(t) ? 'files' : null);
  function visible() {
    const q = state.query.trim().toLowerCase();
    return shown().filter((t) => {
      if (state.filter === 'suggested') { if (!t.edit) return false; }
      else if (state.filter === 'drift') { if (!driftOf(t)) return false; }
      else if (state.filter !== 'all' && statusOf(t) !== state.filter) return false;
      if (!q) return true;
      return label(t.path).replaceAll('.', ' ').toLowerCase().includes(q) || t.path.toLowerCase().includes(q) || (t.css || '').toLowerCase().includes(q) ||
        show(t.value).toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q);
    });
  }

  // ---------- painting ----------
  function badge(t) {
    if (t.edit) {
      const sent = t.pending?.task;
      const text = { create: 'New', update: 'Edited', rename: 'Renamed', delete: 'Removed' }[t.edit];
      return h('span', { class: 'tk-badge tk-sug tk-sug-' + t.edit + (sent ? ' sent' : ''), title: sent ? 'Suggested and sent to the agent' : 'Suggested: not in the files yet' }, sent ? `${text} · sent` : text);
    }
    const drift = driftOf(t);
    if (drift) {
      const only = drift.every((d) => d.status === 'figma-only') ? 'figma-only' : drift.every((d) => d.status === 'code-only') ? 'code-only' : 'drift';
      const text = { drift: 'Drift', 'figma-only': 'Figma only', 'code-only': 'Code only' }[only];
      const why = drift.map((d) => `${d.mode || 'Value'}: code ${show(d.code)} · Figma ${show(d.figma)}`).join('\n');
      return h('span', { class: 'tk-badge tk-' + only, title: 'Figma compares per mode with the C3 colour tolerance\n' + why }, text);
    }
    if (state.library?.diff?.overrides?.includes(t.path)) return h('span', { class: 'tk-override', title: `Changed in this project. A pull from ${state.library.system?.name || 'the design system'} keeps it.` }, 'Override');
    const s = statusOf(t);
    if (!s) return null;
    const text = { differs: 'Differs', code: 'Only in code', files: 'Only in files' }[s];
    const why = { differs: 'The app’s CSS value differs from the token file', code: 'A custom property in the app’s CSS that no token file defines', files: 'In the token files, but the app’s CSS doesn’t use it' }[s];
    return h('span', { class: 'tk-badge tk-' + s, title: why }, text);
  }
  /** The value before a suggested edit, struck through. */
  const was = (t) => (t.edit === 'update' && t.was && show(t.was.value) !== show(t.value) ? h('s', { class: 'tk-was', title: 'Before' }, brief({ ...t, value: t.was.value })) : null);
  const swatch = (value, size = '') => {
    const sw = h('span', { class: 'tk-swatch' + (size ? ' ' + size : ''), title: show(value) });
    if (value != null) sw.style.setProperty('--sw', String(value));
    else sw.classList.add('none');
    return sw;
  };
  /** The chain a token follows in a mode: its dark file can point at a different primitive than the base. */
  const chainIn = (t, mode) => (mode && t.modeAliasOf?.[mode]) || t.aliasOf || null;
  /** A token's path without the leading "color.", for the pill that names the primitive ("gray.0"). */
  const shortPath = (p) => p.replace(/^color\./, '');
  /** Every token that points at a token, in any mode: path → [paths]. Rebuilt with each paint. */
  let usedBy = new Map();
  function indexUsage() {
    usedBy = new Map();
    for (const t of shown()) {
      const seen = new Set();
      for (const chain of [t.aliasOf, ...Object.values(t.modeAliasOf || {})]) {
        const p = chain?.[0];
        if (!p || seen.has(p)) continue;
        seen.add(p);
        if (!usedBy.has(p)) usedBy.set(p, []);
        usedBy.get(p).push(t.path);
      }
    }
  }
  const valueIn = (t, mode) => (t.live && t.origin === 'code' ? t.live[mode] ?? t.modes?.[mode] ?? t.value : t.modes?.[mode] ?? t.value);
  const name = (t, group) => {
    const rest = group && t.path.startsWith(group + '.') ? t.path.slice(group.length + 1) : t.path;
    return h('span', { class: 'tk-name' }, h('b', null, label(rest)), h('small', null, t.css || t.path));
  };

  function select(path, scroll = false) {
    state.selected = path;
    if (path && state.searchOpen && innerWidth < 900) toggleSearch(false);
    state.editing = null;
    // A token in another category opens that category's page.
    const t = path && !path.startsWith('icon:') ? shown().find((x) => x.path === path) : null;
    const key = t ? tokenSection(t) : path?.startsWith('icon:') ? 'icon' : null;
    if (key && !across() && key !== currentSection(sectionsOf(visible()))) { state.section = key; store.set(sectionKey(), key); paintMain(); }
    for (const r of main.querySelectorAll('[data-token]')) r.classList.toggle('on', r.dataset.token === path);
    state.reveal = path;
    paintDetail();
    ctx.refreshLayers?.();
    if (scroll && layout.mode() !== 'board') main.querySelector(`[data-token="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'center' });
  }
  const copyText = async (text, what) => {
    try { await navigator.clipboard.writeText(text); ctx.toast(`Copied ${what || text}`, 'info', 1600); }
    catch { ctx.toast('Could not copy.', 'error'); }
  };
  /** Right-click a token: the actions its detail panel offers, at the pointer. */
  function tokenMenu(t, e) {
    e.preventDefault();
    e.stopPropagation();
    select(t.path);
    const drift = driftOf(t);
    const sent = !!t.pending?.task;
    const items = [
      { label: 'Copy value', hint: show(t.value), run: () => copyText(show(t.value), 'the value') },
      t.css ? { label: 'Copy CSS variable', hint: t.css, run: () => copyText(`var(${t.css})`, 'the CSS variable') } : null,
      { label: 'Copy token path', hint: t.path, run: () => copyText(t.path, 'the path') },
      { sep: true },
    ];
    if (canEdit() && t.edit !== 'delete' && !sent) items.push({ label: 'Edit token', run: () => { state.editing = t.path; paintDetail(true); } });
    if (canEdit() && t.edit && !sent) items.push({ label: t.edit === 'delete' ? 'Keep it' : t.edit === 'create' ? 'Remove suggestion' : 'Undo changes', run: () => undo(t.pending.path) });
    if (canEdit() && !t.edit && t.origin !== 'suggested') items.push({ label: 'Suggest removing', danger: true, run: () => suggest({ op: 'delete', path: t.path, from: { value: t.value, modes: t.modes } }) });
    if (sent) items.push({ label: 'Sent to the agent', disabled: true });
    if (drift) {
      items.push({ sep: true });
      items.push({ label: 'Show only drift', checked: state.filter === 'drift', run: () => { state.filter = 'drift'; paint(); } });
      if (canEdit()) items.push({ label: state.figmaTask ? 'Drift sent' : 'Send drift to agent', disabled: !!state.figmaTask, run: () => sendDrift() });
    }
    if (t.css) items.push({ sep: true }, { label: state.usage ? 'Open where-used' : 'Find where it’s used', run: () => {
      if (state.usage) { select(t.path); requestAnimationFrame(() => detail.querySelector('.tk-d-list')?.scrollIntoView({ block: 'nearest' })); }
      else void scanUsage();
    } });
    contextMenu({ x: e.clientX, y: e.clientY, label: t.path, items });
  }

  const rowAttrs = (t, cls) => ({
    class: cls + (state.selected === t.path ? ' on' : '') + (t.edit ? ' tk-e-' + t.edit : ''), 'data-token': t.path, role: 'button', tabindex: '0',
    'aria-label': `${t.path} ${show(t.value)}`, onclick: () => select(t.path), ondblclick: (e) => layout.focus(e.currentTarget, { maxZoom: 1.1 }),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(t.path); } },
    oncontextmenu: (e) => tokenMenu(t, e),
  });

  /** One status for a whole group (shown once on its heading), or null when tokens differ. */
  const groupStatus = (g) => { if (g.tokens.some((t) => t.edit)) return null; const s = g.tokens.map(statusOf); return s.every((x) => x === s[0]) ? s[0] : null; };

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
          const uses = usedBy.get(t.path)?.length || 0;
          const cell = h('div', { ...rowAttrs(t, 'tk-ramp-cell'), title: uses ? `${t.path}: used by ${uses} ${uses === 1 ? 'token' : 'tokens'}` : t.path },
            swatch(v, 'tall'), h('b', null, t.path.split('.').at(-1), uses ? h('i', { class: 'tk-used', 'aria-label': `used by ${uses}` }, uses) : null), h('small', null, show(v)));
          const b = !shared && badge(t); if (b) cell.append(b);
          return cell;
        })))));
    }
    const shared = groupStatus(g);
    // Each mode gets its own value: the swatch, the primitive it points at (click to open it) and the resulting colour.
    const cell = (t, m) => {
      const chain = chainIn(t, m);
      return h('span', { class: 'tk-modecell' }, swatch(valueIn(t, m)),
        h('span', { class: 'tk-modetext' },
          chain ? h('button', { type: 'button', class: 'tk-aliaslink', title: 'Alias of ' + chain.join(' → '), onclick: (e) => { e.stopPropagation(); select(chain[0], true); } }, shortPath(chain[0])) : null,
          h('code', null, show(valueIn(t, m)))));
    };
    return h('div', { class: 'tk-table tk-colours', style: `--modes:${modes.length}` },
      h('div', { class: 'tk-th' }, h('span', null, 'Name'), ...modes.map((m) => h('span', { class: 'tk-col' }, m || 'Value'))),
      ...g.tokens.map((t) => h('div', rowAttrs(t, 'tk-tr'), h('span', { class: 'tk-namecell' }, name(t, g.key), was(t), shared ? null : badge(t)),
        ...modes.map((m) => cell(t, m)))));
  }

  function previewOf(t, section, g) {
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
      s.style.borderTopLeftRadius = String(v); // one corner is enough to read a radius, and a big one no longer fills the row
      return s;
    }
    if (section === 'other') return otherPreview(t, g);
    if (section === 'effect') return effectPreview(t, v);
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

  /** Figma's four effects, each drawn the way it reads: a lifted card, a sunken well, a blurred shape, frosted glass. */
  function effectPreview(t, v) {
    const kind = effectKind({ ...t, value: v });
    if (kind === 'layer-blur') return h('span', { class: 'tk-fx tk-fx-blur' }, h('i', { style: `filter:${blurCss(v)}` }));
    if (kind === 'background-blur') return h('span', { class: 'tk-fx tk-fx-glass' }, h('i', { style: `-webkit-backdrop-filter:${blurCss(v)};backdrop-filter:${blurCss(v)}` }));
    const s = h('span', { class: 'tk-fx ' + (kind === 'inner-shadow' ? 'tk-fx-inner' : 'tk-fx-drop') });
    s.style.boxShadow = shadowCss(v);
    return s;
  }

  function listGroup(g, section) {
    const shared = groupStatus(g);
    return h('div', { class: 'tk-table tk-list tk-sec-' + section },
      h('div', { class: 'tk-th' }, h('span', null, 'Name'), h('span', null, 'Preview'), h('span', null, 'Value')),
      ...g.tokens.map((t) => h('div', rowAttrs(t, 'tk-tr'), name(t, g.key),
        h('span', { class: 'tk-preview' }, previewOf(t, section, g)),
        h('span', { class: 'tk-val' }, was(t), h('code', { title: show(t.value) }, brief(t)), t.aliasOf ? h('span', { class: 'tk-alias' }, '→ ' + t.aliasOf[0]) : null, shared ? null : badge(t)))));
  }

  /** The search or a filter changed: on the board, show what is left and update the toolbar's Search button. */
  function filtered() {
    if (layout.mode() !== 'board') return;
    ctx.renderTopbar?.();
    requestAnimationFrame(() => requestAnimationFrame(() => layout.fit()));
  }
  /** The search box, the filter chips and the usage scan: in the header (list) and in the floating search bar (board). */
  function controls() {
    const all = shown();
    const counts = Object.fromEntries(FILTERS.map(([k]) => [k, k === 'all' ? all.length
      : k === 'suggested' ? all.filter((t) => t.edit).length
      : k === 'drift' ? all.filter((t) => driftOf(t)).length
      : all.filter((t) => statusOf(t) === k).length]));
    const search = h('input', { class: 'tk-search', type: 'search', placeholder: 'Search tokens', 'aria-label': 'Search tokens', value: state.query,
      oninput: (e) => { state.query = e.target.value; paintMain(); filtered(); } });
    const seg = h('div', { class: 'seg tk-filters', role: 'group', 'aria-label': 'Show' }, ...FILTERS.map(([k, text]) => h('button', {
      class: state.filter === k ? 'on' : '', 'aria-pressed': String(state.filter === k), disabled: k !== 'all' && !counts[k],
      onclick: () => { state.filter = k; paint(); filtered(); } }, text, counts[k] && k !== 'all' ? h('span', { class: 'tk-count' }, counts[k]) : null)));
    const scan = !opts.screens()?.length ? null : state.scanning
      ? h('span', { class: 'tk-scan muted', role: 'status' }, `Looking at screens… ${state.scanning.done}/${state.scanning.total}`)
      : h('button', { class: 'btn ghost', title: 'Load each screen once and see which tokens it uses', onclick: scanUsage, disabled: !state.tokens.some((t) => t.css) }, state.usage ? 'Rescan usage' : 'Find where tokens are used');
    // On the board the chips would crowd the floating bar: the same filters, as one dropdown.
    const filterMenu = menu({ title: 'Show', class: 'tk-filter-menu', value: state.filter, align: 'right',
      items: FILTERS.filter(([k]) => k === 'all' || k === state.filter || counts[k]).map(([k, text]) => ({ value: k, label: text, detail: k === 'all' ? String(counts.all) : String(counts[k]) })),
      onPick: (k) => { state.filter = k; paint(); filtered(); } });
    filterMenu.querySelector('.fs-menu-cur').textContent = state.filter === 'all' ? 'Filter' : FILTERS.find(([k]) => k === state.filter)?.[1] || 'Filter';
    filterMenu.classList.toggle('on', state.filter !== 'all');
    return { search, seg, scan, filterMenu };
  }

  /** Developer handoff (#33): download the tokens on screen as DTCG or CSS. */
  function downloadTokens(v) {
    const model = { modes: state.modes, tokens: new Map(state.tokens.map((t) => [t.path, { ...t, modes: t.modes || {} }])) };
    const name = (ctx.manifest.name || 'tokens').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tokens';
    const brand = state.brands.length > 1 && state.brand ? '-' + state.brand.toLowerCase().replace(/[^a-z0-9]+/g, '-') : '';
    const [text, file, type] = v === 'css'
      ? [toCSS(model, { prefix: state.model?.cssPrefix || '' }), `${name}${brand}.css`, 'text/css']
      : [JSON.stringify(toDTCG(model), null, 2) + '\n', `${name}${brand}.tokens.json`, 'application/json'];
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: file });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    ctx.toast(`${state.tokens.length} tokens → ${file}`);
  }

  /**
   * The Board has no header, so everything the header offers about the design system is one menu in the Layers panel:
   * Figma (export, review, refresh, sync), DESIGN.md, downloads, the connected library, and the brand. The same handlers.
   */
  function designSystemMenu() {
    const has = state.tokens.length > 0, edit = canEdit();
    const dmd = state.designMd, lib = state.library, drift = (state.figma?.drift || []).filter((r) => !state.sent.has(driftRowId(r))).length;
    const items = [];
    if (edit && has) items.push({ value: 'export-figma', group: 'Figma', label: 'Export to Figma…', detail: 'Every token, as variables' });
    if (edit && state.figma?.drift?.length) items.push({ value: 'review', group: 'Figma', label: 'Code ↔ Figma differences', detail: drift ? `${drift} to review` : 'sent' });
    if (edit && state.figmaInfo?.configured) {
      items.push({ value: 'refresh', group: 'Figma', label: state.figmaBusy ? 'Refreshing…' : 'Refresh from Figma', detail: 'Read the file again' });
      items.push({ value: 'sync', group: 'Figma', label: state.syncTask ? 'Sync task sent' : 'Sync from Figma (via agent)', detail: 'The agent writes the token file' });
    }
    if (edit && has) {
      items.push({ value: 'dmd-import', group: 'DESIGN.md', label: 'Import from DESIGN.md', detail: dmd?.exists ? (dmd.edited ? `${dmd.diff.changed.length + dmd.diff.added.length} changes waiting` : dmd.inSync ? 'In sync' : 'Differs') : 'No file yet' });
      items.push({ value: 'dmd-export', group: 'DESIGN.md', label: 'Export to DESIGN.md', detail: dmd?.exists ? 'Rewrite the token part' : 'Write it from the tokens' });
    }
    if (has) {
      items.push({ value: 'dtcg', group: 'Download', label: 'W3C design tokens (.tokens.json)' });
      items.push({ value: 'css', group: 'Download', label: 'CSS custom properties (.css)' });
    }
    if (lib?.connected) {
      const ok = !lib.error && !lib.missing;
      items.push({ value: 'pull', group: 'Library', label: `Connected to ${lib.system?.name || 'design system'}`, detail: lib.error || lib.missing || (lib.upToDate ? 'Up to date' : edit ? 'Pull updates' : 'Updates available') });
      if (!ok) items.at(-1).value = 'noop';
    }
    if (state.brands.length > 1) for (const b of state.brands) items.push({ value: 'brand:' + b, group: 'Brand', label: b, detail: b === state.brand ? 'current' : '' });
    if (!items.length) return null;
    const m = menu({ title: 'Design system: Figma, DESIGN.md, downloads, library', class: 'ly-dsmenu', value: null, items, align: 'right', onPick: (v) => {
      if (v === 'export-figma') exportToFigma();
      else if (v === 'review') reviewDrift();
      else if (v === 'refresh') { if (!state.figmaBusy) refreshFigma(); }
      else if (v === 'sync') { if (!state.syncTask) syncFromFigma(); }
      else if (v === 'dmd-import') designMdImport();
      else if (v === 'dmd-export') designMdExport();
      else if (v === 'dtcg' || v === 'css') downloadTokens(v);
      else if (v === 'pull') { if (edit && !state.library?.upToDate) pullLibrary(); }
      else if (v?.startsWith('brand:')) setBrand(v.slice(6));
    } });
    m.querySelector('.fs-menu-cur').textContent = 'Design system';
    return m;
  }

  function paintHead() {
    const sources = [...state.files, ...(state.figma ? ['Figma'] : []), ...(state.tokens.some((t) => t.origin === 'code') || state.match?.matched.length ? ['app CSS'] : [])];
    const { search, seg, scan } = controls();
    const brandSwitch = state.brands.length > 1 ? (state.brands.length <= 4
      ? h('div', { class: 'seg tk-brands', role: 'group', 'aria-label': 'Brand' }, ...state.brands.map((b) => h('button', { class: b === state.brand ? 'on' : '', 'aria-pressed': String(b === state.brand), onclick: () => setBrand(b) }, b)))
      : h('label', { class: 'tk-brand-pick' }, h('span', { class: 'muted' }, 'Brand'), h('select', { class: 'fs-input', 'aria-label': 'Brand', onchange: (e) => setBrand(e.target.value) }, ...state.brands.map((b) => h('option', { value: b, selected: b === state.brand }, b))))) : null;
    const figmaConfigured = !!state.figmaInfo?.configured;
    // Figma's actions live in one menu on the Figma chip, so the toolbar stays one row.
    let figmaMenu = null;
    if (canEdit() && figmaConfigured) {
      figmaMenu = menu({ title: `Figma${state.figma?.file ? ': ' + state.figma.file : ''}${state.figma?.stale ? ' (cached; Figma could not be reached)' : ''}`, class: 'tk-figma-menu', items: [
        { value: 'refresh', label: state.figmaBusy ? 'Refreshing…' : 'Refresh from Figma', detail: 'Read the file again now' },
        { value: 'sync', label: state.syncTask ? 'Sync task sent' : 'Sync from Figma (via agent)', detail: 'The agent writes the token file through the Figma MCP' },
      ], value: 'figma', onPick: (v) => { if (v === 'refresh' && !state.figmaBusy) refreshFigma(); if (v === 'sync' && !state.syncTask) syncFromFigma(); } });
      figmaMenu.querySelector('.fs-menu-cur').textContent = state.figmaBusy ? 'Figma · refreshing…' : 'Figma';
    }
    const driftN = (state.figma?.drift || []).filter((r) => !state.sent.has(driftRowId(r))).length;
    const pickedN = pickSummary(state.figma?.drift || [], state.picks).total;
    const sendDriftBtn = canEdit() && state.figma?.drift?.length
      ? h('button', { class: 'btn tk-figma-drift', title: `${new Set(state.figma.drift.map((d) => d.path)).size} tokens differ between code and Figma. Pick a direction for each.`, onclick: reviewDrift },
        'Code ↔ Figma', h('span', { class: 'tk-count' }, pickedN ? `${pickedN}/${driftN}` : driftN || 'sent')) : null;
    // Every destination in one menu: Figma, DESIGN.md, or a file to download. Import from DESIGN.md sits below the divider.
    function exportMenu() {
      const has = state.tokens.length > 0, edit = canEdit(), dmd = state.designMd;
      const items = [];
      if (edit && has) items.push(
        { value: 'figma', icon: FIGMA_ICO, group: 'Send to', label: 'Figma', detail: 'Every token, as variables · the agent does it' },
        { value: 'design-md', icon: MD_ICO, label: 'DESIGN.md', detail: dmd?.exists ? 'Rewrite the token part; your text stays' : 'Write the project’s token doc' },
        { value: 'dtcg', icon: TOKENS_ICO, group: 'Download', label: 'Design tokens', detail: 'W3C DTCG · .tokens.json' },
        { value: 'css', icon: CSS_ICO, label: 'CSS variables', detail: 'Custom properties, one block per theme' });
      if (!items.length) return null;
      const m = menu({ title: 'Export the design system', class: 'tk-export', menuClass: 'tk-export-menu', value: null, align: 'right', items, onPick: (v) => {
        if (v === 'figma') exportToFigma();
        else if (v === 'design-md') designMdExport();
        else if (v === 'dtcg' || v === 'css') downloadTokens(v);
      } });
      m.querySelector('.fs-menu-cur').innerHTML = EXPORT_ICO + '<span>Export</span>';
      return m;
    }
    // Bringing tokens in: DESIGN.md, and Figma when it is connected.
    function importMenu() {
      if (!canEdit()) return null;
      const dmd = state.designMd;
      const items = [{ value: 'design-md', icon: MD_ICO, group: 'From', label: 'DESIGN.md', detail: dmd?.exists ? (dmd.edited ? `${dmd.diff.changed.length + dmd.diff.added.length} changes waiting` : dmd.inSync ? 'In sync' : 'Differs') : 'No file yet' }];
      if (figmaConfigured) items.push(
        { value: 'refresh', icon: FIGMA_ICO, label: state.figmaBusy ? 'Figma · refreshing…' : 'Figma · refresh', detail: 'Read the file again now' },
        { value: 'sync', icon: FIGMA_ICO, label: state.syncTask ? 'Figma · sync task sent' : 'Figma · sync via agent', detail: 'The agent writes the token file' });
      const m = menu({ title: 'Import tokens', class: 'tk-export', menuClass: 'tk-export-menu', value: null, align: 'right', items, onPick: (v) => {
        if (v === 'design-md') designMdImport();
        else if (v === 'refresh') { if (!state.figmaBusy) refreshFigma(); }
        else if (v === 'sync') { if (!state.syncTask) syncFromFigma(); }
      } });
      m.querySelector('.fs-menu-cur').innerHTML = IMPORT_ICO + '<span>Import</span>';
      return m;
    }
    const actions = h('div', { class: 'tk-actions' }, scan, sendDriftBtn, importMenu(), exportMenu(),
      canEdit() ? h('button', { class: 'btn primary tk-new', onclick: () => { state.editing = 'new'; paintDetail(true); } }, h('span', { html: PLUS, 'aria-hidden': 'true' }), 'New token') : null);
    head.replaceChildren(
      h('div', { class: 'tk-title' }, h('div', { class: 'tk-title-row' }, h('h1', null, 'Tokens'),
        figmaMenu || (state.figma ? h('span', { class: 'tk-figma-chip', title: `Source: ${state.figma.file}${state.figma.stale ? ' (cached; Figma could not be reached)' : ''}` }, 'Figma') : null),
        libraryChip(state.library, { editable: canEdit(), onPull: pullLibrary }), brandSwitch),
        h('p', { class: 'muted', title: sources.join('\n') }, state.loading ? 'Reading tokens…'
          : `${state.tokens.length} tokens${state.brands.length > 1 ? ` · ${state.brands.length} brands` : ''}${state.modes.length ? ` · ${state.modes.length > 2 ? state.modes.length + ' themes' : state.modes.join(' / ')}` : ''} · ${summary(sources)}${!state.liveRead ? ' · reading the app’s CSS…' : ''}`)),
      h('div', { class: 'tk-tools' }, h('label', { class: 'tk-searchbox' }, h('span', { html: SEARCH, 'aria-hidden': 'true' }), search), seg, actions));
    if (document.activeElement?.classList?.contains('tk-search')) { const s = head.querySelector('.tk-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }

  const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  const jump = (id) => main.querySelector('#' + CSS.escape(id))?.scrollIntoView({ behavior: smooth(), block: 'start' });

  /** A section's groups: effects by kind (drop, inner, layer blur, background blur), the rest by their parent path. */
  const groupsOf = (key, ts) => (key === 'effect' ? groupEffects(ts) : groupTokens(ts));
  /** Every category with its tokens (Icons also counts the project's SVG files). */
  const sectionsOf = (list, icons = iconsShown()) => TOKEN_SECTIONS.map(([key, title]) => [key, title, list.filter((t) => tokenSection(t) === key)])
    .filter(([key, , ts]) => ts.length || (key === 'icon' && icons.length));
  /** "Text / muted" for color.text.muted inside Colours: the path below the section's first segment. */
  const groupLabel = (g, key) => (key === 'effect' || !g.key ? g.title : g.key.split('.').slice(g.key.split('.').length > 1 ? 1 : 0).map((x) => label(x).replace(/^\w/, (c) => c.toUpperCase())).join(' / '));
  /** Search and the filters look across every category; otherwise the page shows one category. */
  const across = () => !!state.query.trim() || state.filter !== 'all' || layout.all();
  const iconsShown = () => { const q = state.query.trim().toLowerCase(); return state.filter !== 'all' ? [] : (state.icons || []).filter((i) => !q || i.name.toLowerCase().includes(q) || i.file.toLowerCase().includes(q)); };
  function currentSection(secs) {
    if (!secs.length) return null;
    return secs.some(([k]) => k === state.section) ? state.section : secs[0][0];
  }
  function goSection(key) {
    state.section = key;
    store.set(sectionKey(), key);
    main.scrollTop = 0;
    // The detail panel belongs to the page it was opened on.
    const sel = state.selected;
    const selKey = sel?.startsWith('icon:') ? 'icon' : sel ? tokenSection(shown().find((t) => t.path === sel) || { path: sel }) : null;
    if (sel && selKey !== key && !state.editing) { state.selected = null; paintDetail(); }
    paintMain();
  }

  function navLink(text, count, id, cls = 'tk-nav-sub', extra = null) {
    return h('a', { href: '#', class: cls, title: text, onclick: (e) => { e.preventDefault(); jump(id); } }, extra, h('span', null, text), h('span', { class: 'tk-count' }, count));
  }
  /** The left nav: the categories; under the open one, its collections and groups. */
  function paintNav(list, secs) {
    const cur = across() ? null : currentSection(secs);
    nav.replaceChildren(h('b', { class: 'tk-nav-title' }, across() ? 'Results' : 'Tokens'), ...secs.map(([key, title, ts]) => {
      const n = ts.length + (key === 'icon' ? iconsShown().length : 0);
      const on = key === cur;
      const item = h('div', { class: 'tk-nav-sec' + (on ? ' open' : '') },
        h('a', { href: '#', class: 'tk-nav-item' + (on ? ' on' : ''), 'aria-current': on ? 'page' : null, onclick: (e) => { e.preventDefault(); across() ? jump('tk-sec-' + key) : goSection(key); } },
          h('span', { class: 'tk-nav-ico', html: SECTION_ICON[key] || SECTION_ICON.other, 'aria-hidden': 'true' }), h('span', null, title), h('span', { class: 'tk-count' }, n)));
      if (!on) return item;
      const sub = [];
      if (key === 'icon') {
        const sets = [...new Set(iconsShown().map((i) => i.set))];
        if (sets.length > 1) for (const set of sets) sub.push(navLink(set || 'Icons', iconsShown().filter((i) => i.set === set).length, `tk-icons-${slug(set)}`));
      } else if (state.collectionsOn) {
        for (const c of state.collections) {
          const cts = ts.filter((t) => (t.collection || 'Tokens') === c.name);
          if (!cts.length) continue;
          sub.push(navLink(title2(c.name), cts.length, `tk-col-${key}-${slug(c.name)}`, 'tk-nav-colsub', h('span', { class: 'tk-kind-dot tk-kind-' + (c.kind || 'none'), 'aria-hidden': 'true' })));
          const groups = groupsOf(key, cts);
          if (groups.length > 1) sub.push(h('div', { class: 'tk-nav-groups' }, ...groups.map((g) => navLink(groupLabel(g, key), g.tokens.length, `tk-g-${key}-${slug(c.name)}-${slug(g.key)}`))));
        }
      } else {
        const groups = groupsOf(key, ts);
        if (groups.length > 1) sub.push(...groups.map((g) => navLink(groupLabel(g, key), g.tokens.length, `tk-g-${key}--${slug(g.key)}`)));
      }
      if (sub.length) item.append(h('div', { class: 'tk-nav-groups top' }, ...sub));
      return item;
    }));
  }

  // The Example chip on a section's title shows or hides a worked example under each of its groups (remembered per section).
  const HAS_EXAMPLE = new Set(['spacing', 'effect', 'radius', 'border', 'other']);
  const exampleOn = (key) => !!ctx.prefs.tokenExamples?.[key];
  const exampleChip = (key) => (HAS_EXAMPLE.has(key) ? h('button', { type: 'button', class: 'tk-chip' + (exampleOn(key) ? ' on' : ''), 'aria-pressed': String(exampleOn(key)),
    title: 'Show or hide a worked example for this section',
    onclick: (e) => { e.stopPropagation(); ctx.prefs.tokenExamples = { ...(ctx.prefs.tokenExamples || {}), [key]: !exampleOn(key) }; ctx.savePrefs(); paintMain(); } }, 'Example') : null);

  /** The groups of one category within one collection (or the whole category). */
  function groupBlocks(key, ts, coll = '') {
    const groups = groupsOf(key, ts);
    return groups.map((g) => h('div', { class: 'tk-group', id: `tk-g-${key}-${slug(coll)}-${slug(g.key)}` },
      groups.length > 1 || g.key.includes('.') || groupStatus(g) || key === 'effect'
        ? h('h3', { class: 'tk-group-title' }, groupLabel(g, key), key === 'effect' ? null : h('small', null, g.key), groupStatus(g) ? badge(g.tokens[0]) : null) : null,
      key === 'color' ? colourGroup(g) : listGroup(g, key),
      exampleOn(key) ? exampleOf(key, g) : null));
  }
  /** One category: its collections (primitives first) and their groups. */
  function categoryBody(key, ts) {
    const out = [];
    if (key === 'icon') { if (ts.length) out.push(...groupBlocks(key, ts)); out.push(...iconBlocks()); return out; }
    if (!state.collectionsOn) return groupBlocks(key, ts);
    // One collection in this category (Spacing is all "Foundations"): no frame around it.
    if (new Set(ts.map((t) => t.collection || 'Tokens')).size < 2) return groupBlocks(key, ts);
    for (const c of state.collections) {
      const cts = ts.filter((t) => (t.collection || 'Tokens') === c.name);
      if (!cts.length) continue;
      const [kindName, kindWhy] = KIND[c.kind] || [];
      out.push(h('div', { class: 'tk-collection', id: `tk-col-${key}-${slug(c.name)}` },
        h('header', { class: 'tk-col-head' },
          h('div', null, h('h2', null, title2(c.name), h('span', { class: 'tk-count' }, cts.length)), kindWhy ? h('p', { class: 'muted' }, kindWhy) : null),
          kindName ? h('span', { class: 'tk-kind tk-kind-' + c.kind }, kindName) : null),
        ...groupBlocks(key, cts, c.name)));
    }
    return out;
  }
  const SECTION_ABOUT = {
    color: 'Every colour, by collection. Each theme is a column.', type: 'Families, weights and text styles, drawn as they look.',
    spacing: 'Space and sizes, drawn to scale.', effect: 'Drop shadows, inner shadows, layer blur and background blur.',
    motion: 'Durations and easing curves.', radius: 'Corner radii.', border: 'Border widths and styles.',
    icon: 'The project’s icons and icon tokens.', other: 'Tokens that fit no other category.',
  };

  // ---------- the empty page: every place tokens can come from ----------
  const fromScreensTask = () => ctx.comments?.all?.().findLast((c) => c.context?.kind === 'tokens' && c.context?.fromScreens &&
    (!opts.pageId?.() || c.anchor?.page === opts.pageId?.()) && !c.resolved);
  const convertTask = () => ctx.comments?.all?.().findLast((c) => c.context?.kind === 'tokens' && c.context?.convert &&
    (!opts.pageId?.() || c.anchor?.page === opts.pageId?.()) && !c.resolved);
  /** A .ts/.js token module was uploaded: ask the agent to turn it into a DTCG token file Flowstage can read. */
  async function sendConvertTask(files) {
    if (!ctx.comments) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const paths = files.map((name) => 'tokens/' + name);
    const c = {
      id: newId(), anchor: { view: 'tokens', ...(opts.pageId?.() && { page: opts.pageId() }) }, author, created: at,
      text: `Convert the uploaded token source ${paths.join(', ')} into design tokens. Read the file, then write a W3C DTCG token file under tokens/ (or update the existing one) with $value and $type leaves, aliases kept as {path.to.token}. Set tokens.files in flowstage.json when needed, then run flowstage tokens --live and flowstage check.`,
      context: { kind: 'tokens', convert: true, files: paths }, task: { to: 'agent' },
    };
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    if (!ok) { ctx.toast('Could not send the conversion task.', 'error'); return; }
    ctx.comments.sentToast?.(1, 'Conversion task sent', ctx.mp?.listening?.() || []);
  }
  /** One task: read the app and its screens, then write a token file. */
  async function makeTokensFromScreens() {
    if (!ctx.comments || fromScreensTask()) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const c = {
      id: newId(), anchor: { view: 'tokens', ...(opts.pageId?.() && { page: opts.pageId() }) }, author, created: at,
      text: 'Make the design tokens from the screens already in this project. Read the app’s CSS and the screens in flowstage.json, then write a W3C DTCG token file under tokens/ for colour, typography, spacing, radii, shadows and motion, with semantic aliases where they help. Set tokens.files in flowstage.json, then run flowstage tokens --live and flowstage check.',
      context: { kind: 'tokens', fromScreens: true }, task: { to: 'agent' },
    };
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    if (!ok) { ctx.toast('Could not send the token task.', 'error'); return; }
    ctx.comments.sentToast?.(1, 'Token task sent', ctx.mp?.listening?.() || []);
    paint();
  }
  function tokenEmptyState() {
    const screens = opts.screens?.() || [];
    const task = fromScreensTask(), conv = convertTask(), dmd = state.designMd, lib = state.library;
    const figma = !!state.figmaInfo?.configured;
    const openThread = (id) => (e) => ctx.comments?.openThread?.(id, e.currentTarget);
    const openTask = openThread(task?.id);
    const connectFigma = () => openFigmaConnect({ onConnected: async (r) => {
      if (ctx.manifest) ctx.manifest.figma = { ...(ctx.manifest.figma || {}), ...(r?.figma || { file: r?.file }) };
      await refresh();
      if (!state.tokens.length) { syncFromFigma(); ctx.toast('Figma connected · sync task sent'); }
      else ctx.toast('Figma connected');
    } });
    const connectLibrary = () => openLibraryConnect({ onConnected: async (r) => {
      await refresh();
      ctx.toast(`Connected to ${r?.system?.name || 'the design system'}${r?.copied?.length ? ` · ${r.copied.length} files copied` : ''}`);
    } });
    const addTokenFiles = async () => {
      const r = await uploadFiles({ accept: '.json,.css,.ts,.js,application/json,text/css', endpoint: '__fs/tokens/upload' });
      if (!r) return;
      if (r.error) { ctx.toast(r.error, 'error'); return; }
      if (r.convert?.length) await sendConvertTask(r.convert);
      await refresh();
      ctx.toast(`Added ${r.written} token file${r.written === 1 ? '' : 's'}${r.convert?.length ? ' · conversion task sent' : ''}`);
    };
    const addDesignMd = async () => {
      const r = await uploadFiles({ accept: '.md,text/markdown', endpoint: '__fs/design-md/upload' });
      if (!r) return;
      if (r.error) { ctx.toast(r.error, 'error'); return; }
      state.designMd = await loadDesignMd();
      paintHead();
      if (state.designMd?.exists) designMdImport();
      else ctx.toast(`Saved ${r.file}. No readable token sections found.`, 'error');
    };
    const actions = [
      conv
        ? { icon: SOURCE_ICONS.files, pending: true, label: 'Converting token source', detail: conv.context?.files?.join(', ') || 'Waiting for the agent.', onclick: openThread(conv.id) }
        : { icon: SOURCE_ICONS.files, label: 'Add token files', detail: 'Pick .json, .css, .ts or .js. Code token modules go to the agent to convert.', onclick: addTokenFiles },
      figma
        ? { icon: SOURCE_ICONS.figma, label: 'Figma variables', detail: state.figmaBusy ? 'Reading Figma…' : 'Read the file set in flowstage.json.', onclick: refreshFigma, disabled: state.figmaBusy }
        : { icon: SOURCE_ICONS.figma, label: 'Connect Figma', detail: 'Paste a Figma file link and bring its variables in.', onclick: connectFigma },
      dmd?.exists
        ? { icon: SOURCE_ICONS.markdown, label: 'DESIGN.md', detail: 'Review and import the tokens it defines.', onclick: designMdImport }
        : { icon: SOURCE_ICONS.markdown, label: 'Add DESIGN.md', detail: 'Pick a Markdown file; its colours, type, radii and spacing become tokens.', onclick: addDesignMd },
      lib?.connected
        ? { icon: SOURCE_ICONS.library, label: `From ${lib.system?.name || 'your library'}`, detail: lib.error || lib.missing || (lib.upToDate ? 'Up to date.' : 'Pull the tokens and docs from the connected design system.'), onclick: pullLibrary, disabled: !!(lib.error || lib.missing || lib.upToDate) }
        : { icon: SOURCE_ICONS.library, label: 'Connect a design system', detail: 'Pick one on this computer, or add it by folder or URL.', onclick: connectLibrary },
      screens.length
        ? { icon: SOURCE_ICONS.screens, primary: !task, pending: !!task, label: task ? 'Waiting for the agent' : 'Make them from the screens', detail: task ? 'The task is in your Comments panel.' : `Read the app’s CSS and ${screens.length} screen${screens.length === 1 ? '' : 's'} to write a token file.`, onclick: task ? openTask : makeTokensFromScreens }
        : null,
    ];
    const cssNote = screens.length && state.liveRead && !state.live
      ? h('p', { class: 'muted' }, 'No CSS custom properties found on :root. Check the app and its Flowstage bridge to read live CSS.') : null;
    return emptyState({
      tag: 'Tokens', title: 'No tokens yet',
      copy: 'Import them from a source you already have, or make them from the screens in this project.',
      actions,
      footer: h('div', { class: 'tk-empty-foot' }, cssNote,
        h('p', { class: 'muted' }, 'Token files go in tokens/. Point flowstage.json at them:'),
        h('pre', null, '"tokens": { "files": ["tokens/**/*.json"] }')),
    });
  }

  function paintMain() {
    indexUsage();
    const list = visible();
    if (state.selected && !state.editing && !state.selected.startsWith('icon:') && !list.some((t) => t.path === state.selected)) {
      state.selected = null;
      paintDetail();
    }
    const secs = sectionsOf(list);
    paintNav(list, secs);
    const top = main.scrollTop;
    const blocks = [];
    if (state.figmaMessage) {
      blocks.push(h('div', { class: 'tk-figma-note' },
        h('div', null, h('b', null, 'Figma'), h('span', { class: 'muted' }, state.figma?.stale ? ' · showing the cached file' : '')),
        h('p', null, state.figmaMessage),
        canEdit() ? h('div', { class: 'tk-figma-note-actions' },
          h('button', { class: 'btn', onclick: syncFromFigma, disabled: !!state.syncTask }, state.syncTask ? 'Sync task sent' : 'Sync from Figma (via agent)'),
          h('button', { class: 'btn ghost', onclick: refreshFigma, disabled: state.figmaBusy }, state.figmaBusy ? 'Refreshing…' : 'Refresh Figma')) : null));
    }
    if (state.problems.length) {
      blocks.push(h('details', { class: 'tk-problems' }, h('summary', null, `${state.problems.length} ${state.problems.length === 1 ? 'problem' : 'problems'} in the token files`),
        h('ul', null, ...state.problems.map((p) => h('li', null, p)))));
    }
    if (!state.error && !state.figmaMessage && !state.loading && !state.tokens.length && !(state.icons || []).length) {
      blocks.push(tokenEmptyState());
    }
    if (!state.loading && (state.tokens.length || state.icons?.length) && !secs.length) blocks.push(h('p', { class: 'tk-none muted' }, 'No tokens match. ',
      h('button', { class: 'btn', onclick: () => { state.query = ''; state.filter = 'all'; paint(); filtered(); } }, 'Clear search and filters')));
    if (across()) {
      for (const [key, title, ts] of secs) blocks.push(h('section', { class: 'tk-section', id: 'tk-sec-' + key },
        h('h2', { class: 'tk-sec-title' }, h('span', { class: 'tk-nav-ico', html: SECTION_ICON[key] || SECTION_ICON.other, 'aria-hidden': 'true' }), title, h('span', { class: 'tk-count' }, ts.length + (key === 'icon' ? iconsShown().length : 0)), exampleChip(key)),
        ...categoryBody(key, ts)));
    } else {
      const key = currentSection(secs);
      const sec = secs.find(([k]) => k === key);
      if (sec) {
        const [, title, ts] = sec;
        const n = ts.length + (key === 'icon' ? iconsShown().length : 0);
        blocks.push(h('header', { class: 'tk-page-head' }, h('h2', null, title, h('span', { class: 'tk-count' }, n), exampleChip(key)), h('p', { class: 'muted' }, SECTION_ABOUT[key] || '')),
          ...categoryBody(key, ts));
      }
    }
    main.replaceChildren(...blocks);
    main.scrollTop = top;
    ctx.refreshLayers?.();
  }

  // ---------- icons ----------
  const iconSrc = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  function iconBlocks() {
    const icons = iconsShown();
    if (!icons.length) return [];
    const sets = [...new Set(icons.map((i) => i.set))];
    const sizes = h('div', { class: 'seg tk-icon-sizes', role: 'group', 'aria-label': 'Icon size' }, ...[16, 20, 24, 32, 48].map((n) => h('button', {
      class: state.iconSize === n ? 'on' : '', 'aria-pressed': String(state.iconSize === n), onclick: () => { state.iconSize = n; paintMain(); } }, n)));
    return [h('div', { class: 'tk-icon-bar' }, h('span', { class: 'muted' }, `${icons.length} icon${icons.length === 1 ? '' : 's'} from ${sets.length > 1 ? sets.length + ' sets' : 'the project'}`), sizes),
      ...sets.map((set) => h('div', { class: 'tk-group', id: `tk-icons-${slug(set)}` },
        sets.length > 1 ? h('h3', { class: 'tk-group-title' }, set || 'Icons', h('small', null, icons.filter((i) => i.set === set).length)) : null,
        h('div', { class: 'tk-icons', style: `--icon:${state.iconSize}px` }, ...icons.filter((i) => i.set === set).map((i) => h('button', {
          class: 'tk-icon' + (state.selected === 'icon:' + i.file ? ' on' : ''), 'data-token': 'icon:' + i.file, title: i.file, onclick: () => select('icon:' + i.file),
        }, h('span', { class: 'tk-icon-art' }, h('img', { src: iconSrc(i.svg), alt: '', width: state.iconSize, height: state.iconSize, loading: 'lazy' })), h('small', null, i.name))))))];
  }
  function iconDetail(file) {
    const i = (state.icons || []).find((x) => x.file === file);
    if (!i) return null;
    return [
      h('div', { class: 'tk-d-head' }, h('div', null, h('small', { class: 'muted' }, 'Icon'), h('h2', null, i.name)),
        h('button', { class: 'tk-copy', 'aria-label': 'Close', title: 'Close (Esc)', html: CLOSE, onclick: () => select(null) })),
      h('div', { class: 'tk-icon-stage' }, ...[16, 24, 48].map((n) => h('img', { src: iconSrc(i.svg), alt: `${i.name} at ${n}px`, width: n, height: n }))),
      h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, 'File'), h('span', { class: 'tk-d-v' }, h('code', null, i.file)), copyBtn(i.file, 'the path')),
      i.set ? h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, 'Set'), h('span', { class: 'tk-d-v' }, i.set)) : null,
      h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, 'Size'), h('span', { class: 'tk-d-v' }, `${(new Blob([i.svg]).size / 1024).toFixed(1)} KB`), copyBtn(i.svg, 'the SVG')),
    ];
  }

  function copyBtn(text, what) {
    return h('button', { class: 'tk-copy', title: `Copy ${what}`, 'aria-label': `Copy ${what}`, html: COPY, onclick: async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(text); ctx.toast(`Copied ${text}`, 'info', 1600); } catch { ctx.toast('Could not copy.', 'error'); }
    } });
  }

  /** Save from the form: a change is always described against the token as it is in the files. */
  function saveForm(edit, t) {
    if (edit.op === 'create') return suggest(edit);
    const origPath = t.pending?.path || t.path;
    const original = state.tokens.find((x) => x.path === origPath);
    const prior = state.edits.find((e) => e.path === origPath);
    const to = { ...(prior?.to || {}), ...edit.to, ...((prior?.to?.modes || edit.to.modes) && { modes: { ...(prior?.to?.modes || {}), ...(edit.to.modes || {}) } }) };
    if (prior?.op === 'create') return suggest({ ...prior, to: { ...to, path: edit.to.path || prior.to?.path || prior.path } });
    const from = { path: original.path, type: original.type, value: original.value, modes: original.modes, description: original.description || '' };
    return suggest({ op: 'update', path: origPath, from, to });
  }

  function paintDetail(force = false) {
    // Don't throw away what someone is typing when something else repaints.
    if (!force && state.editing && detail.querySelector('form.tk-form')?.dataset.for === String(state.editing)) return;
    if (state.editing) {
      const t = state.editing === 'new' ? null : shown().find((x) => x.path === state.editing);
      const near = shown().find((x) => x.path === state.selected);
      const group = near ? near.path.split('.').slice(0, -1).join('.') : 'color';
      detail.hidden = false;
      el.classList.add('tk-has-detail', 'tk-editing-wide');
      const form = tokenForm({
        token: t, modes: state.modes, tokens: shown(), collections: state.collectionsOn ? state.collections.filter((c) => c.kind !== 'code') : [],
        brand: state.brands.length > 1 ? state.brand : null,
        defaults: { path: group ? group + '.' : '', type: near?.type || 'color', collection: near?.collection },
        onSave: (edit) => saveForm(edit, t),
        onCancel: () => { state.editing = null; paintDetail(); },
      });
      form.dataset.for = String(state.editing);
      detail.replaceChildren(form);
      return;
    }
    el.classList.remove('tk-editing-wide');
    if (state.selected?.startsWith('icon:')) {
      const rows = iconDetail(state.selected.slice(5));
      detail.hidden = !rows;
      el.classList.toggle('tk-has-detail', !!rows);
      detail.replaceChildren(...(rows || []).filter(Boolean));
      return;
    }
    const t = shown().find((x) => x.path === state.selected);
    detail.hidden = !t;
    el.classList.toggle('tk-has-detail', !!t);
    if (!t) { detail.replaceChildren(); return; }
    const section = tokenSection(t);
    const modes = state.modes.length ? state.modes : [null];
    const rows = [];
    rows.push(h('div', { class: 'tk-d-head' }, h('div', null, h('small', { class: 'muted' }, TOKEN_SECTIONS.find(([k]) => k === section)?.[1]), h('h2', null, t.path)),
      h('button', { class: 'tk-copy', 'aria-label': 'Close', title: 'Close (Esc)', html: CLOSE, onclick: () => select(null) })));
    if (canEdit()) {
      const sent = !!t.pending?.task;
      rows.push(h('div', { class: 'tk-d-actions' },
        t.edit !== 'delete' && !sent ? h('button', { class: 'btn', onclick: () => { state.editing = t.path; paintDetail(true); } }, 'Edit') : null,
        t.edit && !sent ? h('button', { class: 'btn ghost', onclick: () => undo(t.pending.path) }, t.edit === 'delete' ? 'Keep it' : t.edit === 'create' ? 'Remove suggestion' : 'Undo changes') : null,
        !t.edit && t.origin !== 'suggested' ? h('button', { class: 'btn ghost tk-danger', onclick: () => suggest({ op: 'delete', path: t.path, from: { value: t.value, modes: t.modes } }) }, 'Suggest removing') : null,
        sent ? h('span', { class: 'muted' }, 'Sent to the agent') : null));
      if (t.edit === 'update' || t.edit === 'rename') {
        rows.push(h('div', { class: 'tk-d-diff' }, h('b', null, 'Suggested'), ...describeTokenEdit(t.pending).split(': ').slice(1).join(': ').split('; ').map((p) => h('span', null, p))));
      }
    }
    if (t.description) rows.push(h('p', { class: 'tk-d-desc' }, t.description));
    const badgeEl = badge(t);
    if (badgeEl) rows.push(h('p', null, badgeEl));
    const field = (k, v, copy) => h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, k), h('span', { class: 'tk-d-v' }, v), copy || null);
    if (!t.css) rows.push(field('Reference', h('code', null, `{${t.path}}`), copyBtn(`{${t.path}}`, 'the token reference')));
    if (t.css) rows.push(field('CSS variable', h('code', null, t.css), copyBtn(`var(${t.css})`, 'the CSS variable')));
    rows.push(field('Type', section === 'effect' ? { 'drop-shadow': 'Drop shadow', 'inner-shadow': 'Inner shadow', 'layer-blur': 'Layer blur', 'background-blur': 'Background blur' }[effectKind(t)] : t.type || '—'));
    if (state.collectionsOn && t.collection) {
      const c = state.collections.find((x) => x.name === t.collection);
      rows.push(field('Collection', h('span', null, title2(t.collection), c?.kind && KIND[c.kind] ? h('span', { class: 'tk-kind tk-kind-' + c.kind }, KIND[c.kind][0]) : null)));
    }
    if (state.brand && t.source?.some((s) => s.brand)) rows.push(field('Brand', h('span', null, state.brand, h('span', { class: 'muted' }, ' · differs per brand'))));
    rows.push(h('h3', null, modes.length > 1 ? 'Values' : 'Value'));
    for (const mode of modes) {
      const v = valueIn(t, mode);
      const liveV = t.live && mode ? t.live[mode] : null;
      rows.push(h('div', { class: 'tk-d-row' }, h('span', { class: 'muted' }, mode || 'Value'),
        h('span', { class: 'tk-d-v' }, section === 'color' ? swatch(v) : null, h('code', null, section === 'effect' ? brief({ ...t, value: v }) : show(v)),
          liveV != null && t.origin !== 'code' && !t.edit && !sameValue(String(liveV), String(v ?? ''), 1) ? h('span', { class: 'tk-badge tk-differs', title: 'The app’s CSS has this value' }, 'app: ' + liveV) : null),
        copyBtn(show(v), 'the value')));
    }
    if (t.origin === 'figma') rows.push(h('p', { class: 'tk-d-figma' }, h('span', { class: 'tk-badge tk-figma-only' }, 'Figma only'), h('span', { class: 'muted' }, ' Not in the code token files.')));
    const figmaRows = driftOf(t);
    if (figmaRows) {
      rows.push(h('h3', null, 'Figma drift'));
      rows.push(h('div', { class: 'tk-figma-diff' }, ...figmaRows.map((d) => h('div', { class: 'tk-figma-row' + (d.status !== 'differs' ? ' tk-figma-' + d.status : '') },
        h('div', { class: 'tk-figma-head' }, h('span', { class: 'tk-figma-mode' }, d.mode || 'Value'),
          state.sent.has(driftRowId(d)) ? h('span', { class: 'tk-badge tk-ok' }, 'Sent') : h('span', { class: 'tk-badge tk-' + (d.status === 'differs' ? 'drift' : d.status) }, d.status === 'differs' ? 'Differs' : d.status === 'figma-only' ? 'Figma only' : 'Code only')),
        h('div', { class: 'tk-figma-side' + (state.picks.get(driftRowId(d)) === 'code' ? ' win' : state.picks.get(driftRowId(d)) === 'figma' ? ' lose' : '') }, h('small', { class: 'muted' }, 'Code'), section === 'color' && d.code ? swatch(d.code) : null, h('code', null, show(d.code))),
        h('div', { class: 'tk-figma-side' + (state.picks.get(driftRowId(d)) === 'figma' ? ' win' : state.picks.get(driftRowId(d)) === 'code' ? ' lose' : '') }, h('small', { class: 'muted' }, 'Figma'), section === 'color' && d.figma ? swatch(d.figma) : null, h('code', null, show(d.figma))),
        canEdit() && !state.sent.has(driftRowId(d)) ? directionPicker(d, state.picks.get(driftRowId(d)) || null, (dir) => {
          if (dir) state.picks.set(driftRowId(d), dir); else state.picks.delete(driftRowId(d));
          paintHead(); paintDetail(true);
        }, { compact: true }) : null))));
      if (canEdit()) {
        const mine = pickSummary(figmaRows, state.picks);
        rows.push(h('div', { class: 'tk-d-actions' },
          h('button', { class: 'btn' + (mine.total ? ' primary' : ''), disabled: !mine.total, onclick: () => sendSync(figmaRows) }, mine.total ? `Send ${mine.text}` : 'Pick a side to send'),
          h('button', { class: 'btn ghost', onclick: reviewDrift }, 'Review all')));
      }
    }
    if (section === 'effect') rows.push(effectDetail(t));
    if (section === 'color' && modes.length) {
      const bg = shown().find((x) => /(^|\.)(bg|background|surface|canvas)$/.test(x.path));
      if (bg && bg.path !== t.path) {
        const r = contrast(String(valueIn(t, modes[0]) ?? ''), String(valueIn(bg, modes[0]) ?? ''));
        if (r) rows.push(field(`Contrast on ${bg.path}`, h('span', null, `${r}:1`, h('span', { class: 'tk-badge ' + (r >= 4.5 ? 'tk-ok' : r >= 3 ? 'tk-files' : 'tk-differs') }, r >= 4.5 ? 'AA text' : r >= 3 ? 'AA large' : 'Low'))));
      }
    }
    if (t.aliasOf || t.modeAliasOf) {
      rows.push(h('h3', null, 'Alias of'));
      for (const mode of modes) {
        const chain = chainIn(t, mode);
        if (!chain) continue;
        rows.push(h('div', { class: 'tk-d-modechain' }, modes.length > 1 ? h('span', { class: 'muted' }, mode) : null,
          h('div', { class: 'tk-d-chain' }, ...chain.flatMap((p, i) => [i ? h('span', { class: 'muted' }, '→') : null, h('button', { class: 'chip', onclick: () => select(p, true) }, p)]))));
      }
    }
    const refs = usedBy.get(t.path) || [];
    if (refs.length) {
      rows.push(h('h3', null, `Referenced by ${refs.length}`));
      rows.push(h('div', { class: 'tk-d-chain' }, ...refs.map((p) => h('button', { class: 'chip', onclick: () => select(p, true) }, p))));
    }
    rows.push(h('h3', null, 'Sources'));
    const src = [...(t.source || []).filter((s) => s.kind === 'file').map((s) => s.file + (s.set ? ` · ${s.set}` : '')),
      ...(t.source || []).filter((s) => s.kind === 'figma').map((s) => `Figma · ${s.file}${s.collection ? ` · ${s.collection}` : ''}`),
      ...(t.inCode ? ['app CSS'] : [])];
    rows.push(h('ul', { class: 'tk-d-list' }, ...[...new Set(src)].map((s) => h('li', null, s))));
    rows.push(h('h3', null, 'Used on'));
    if (!opts.screens()?.length) rows.push(h('p', { class: 'muted' }, 'Usage needs app screens.'));
    else if (!state.live) rows.push(h('p', { class: 'muted' }, state.liveRead ? 'Usage unavailable. Check the app and its Flowstage bridge.' : 'Reading app CSS…'));
    else if (!t.css) rows.push(h('p', { class: 'muted' }, 'The app’s CSS doesn’t use this token as a custom property, so its use can’t be traced.'));
    else if (!state.usage) rows.push(h('button', { class: 'btn ghost', onclick: scanUsage, disabled: !!state.scanning }, state.scanning ? 'Looking at screens…' : 'Find where it’s used'));
    else {
      const ids = state.usage[t.css] || [];
      const byId = new Map((opts.screens() || []).map((s) => [s.id, s]));
      rows.push(ids.length ? h('ul', { class: 'tk-d-list' }, ...ids.map((id) => h('li', null, h('button', { class: 'tk-link', onclick: () => opts.openScreen(id) }, byId.get(id)?.title || id))))
        : h('p', { class: 'muted' }, state.skipped ? 'No matches on readable screens.' : 'No screen uses it.'));
      if (state.skipped) rows.push(h('button', { class: 'btn', disabled: !!state.scanning, onclick: scanUsage }, state.scanning ? 'Scanning…' : `Retry scan (${state.skipped} unread)`));
    }
    detail.replaceChildren(...rows);
  }

  /** A shadow's layers, one row each (offset, blur, spread, colour), with a big preview. */
  function effectDetail(t) {
    const kind = effectKind(t);
    const big = h('div', { class: 'tk-fx-stage' }, effectPreview(t, t.value));
    if (kind === 'layer-blur' || kind === 'background-blur') return h('div', null, big);
    const layers = shadowLayers(t.value);
    return h('div', null, big, h('h3', null, layers.length > 1 ? `${layers.length} layers` : 'Layer'),
      h('div', { class: 'tk-layers' }, h('div', { class: 'tk-layer tk-layer-head' }, ...['', 'X', 'Y', 'Blur', 'Spread', 'Colour'].map((x) => h('span', null, x))),
        ...layers.map((l) => h('div', { class: 'tk-layer' }, h('span', { class: 'tk-layer-kind', title: l.inset ? 'Inner shadow' : 'Drop shadow' }, l.inset ? 'Inner' : 'Drop'),
          h('code', null, l.x), h('code', null, l.y), h('code', null, l.blur), h('code', null, l.spread), h('span', { class: 'tk-layer-c' }, swatch(l.color, 'sm'), h('code', null, l.color))))));
  }

  function paintTray() {
    const t = canEdit() ? suggestionTray(state.edits, {
      note: state.note, onNote: (v) => { state.note = v; }, expanded: state.trayOpen, onExpand: (v) => { state.trayOpen = v; },
      canSend: !!ctx.comments, sent: (id) => { const c = ctx.comments?.find(id); return c?.task?.status === 'done' ? 'done' : 'open'; },
      onSend: (note) => sendToAgent(note), onOpen: (path) => select(path, true), onUndo: (path) => undo(path),
      onDiscard: () => {
        const n = state.edits.filter((e) => !e.task).length;
        if (!n || !confirm(`Discard ${n} suggested ${n === 1 ? 'change' : 'changes'}?`)) return;
        state.edits = state.edits.filter((e) => e.task);
        state.note = '';
        saveEdits();
      },
    }) : null;
    tray.replaceChildren(...(t ? [t] : []));
    el.classList.toggle('tk-has-tray', !!t);
  }

  // ---------- search (Board): a floating bar from the toolbar ----------
  function paintSearchBar() {
    searchBar.hidden = !state.searchOpen || layout.mode() !== 'board';
    if (searchBar.hidden) return;
    const typing = searchBar.contains(document.activeElement) && document.activeElement.classList.contains('tk-search');
    const { search, filterMenu, scan } = controls();
    searchBar.replaceChildren(h('label', { class: 'tk-searchbox' }, h('span', { html: SEARCH, 'aria-hidden': 'true' }), search), filterMenu, scan,
      h('button', { type: 'button', class: 'tk-copy', title: 'Close (Esc)', 'aria-label': 'Close search', html: CLOSE, onclick: () => toggleSearch(false) }));
    if (typing || state.focusSearch) { search.focus(); state.focusSearch = false; }
  }
  function toggleSearch(on = !state.searchOpen) {
    state.searchOpen = on; state.focusSearch = on;
    paintSearchBar();
    ctx.renderTopbar?.(); // the toolbar's Search button shows whether it is open
  }
  const TB_SEARCH = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.25"/><path d="m10 10 3.5 3.5"/></svg>';
  const TB_NEW = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>';
  el.addEventListener('fs-layout', () => { paintSearchBar(); ctx.renderTopbar?.(); ctx.refreshLayers?.(); });

  // ---------- the Layers panel: this page as a tree (Tokens › sections › collections › groups › tokens) ----------
  const treeOpen = new Set(['root']);
  const CHEV = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2l3 3-3 3"/></svg>';
  const ROOT_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M8 2.2 13.8 8 8 13.8 2.2 8z"/><path d="M8 5.4 10.6 8 8 10.6 5.4 8z"/></svg>';
  function treeRow({ id, depth, text, count, icon, pick, selected, kids }) {
    const open = treeOpen.has(id);
    const toggle = (e) => { e.stopPropagation(); if (open) treeOpen.delete(id); else treeOpen.add(id); ctx.refreshLayers?.(); };
    return h('div', { class: 'lt-row' + (selected ? ' on' : ''), role: 'treeitem', 'aria-level': String(depth + 1), 'aria-expanded': kids ? String(open) : null, 'aria-selected': String(!!selected), 'data-node': id,
      style: `padding-left:${8 + depth * 14}px`, onclick: () => { if (kids && !open) treeOpen.add(id); pick?.(); ctx.refreshLayers?.(); } },
    kids ? h('button', { type: 'button', class: 'lt-chev' + (open ? ' open' : ''), tabindex: '-1', 'aria-label': open ? 'Collapse' : 'Expand', html: CHEV, onclick: toggle }) : h('span', { class: 'lt-chev none' }),
    icon ? (typeof icon === 'string' ? h('i', { class: 'lt-ico', html: icon }) : icon) : null,
    h('span', { class: 'lt-name', title: text }, text),
    count != null ? h('span', { class: 'lt-count' }, String(count)) : null);
  }
  /** Zoom the board to something on the page; in the list, go to its section and scroll to it. */
  function focusOn(selector, sectionKey, opts2) {
    if (layout.mode() !== 'board' && sectionKey && !across()) goSection(sectionKey);
    requestAnimationFrame(() => { const t = main.querySelector(selector); if (t) layout.focus(t, opts2); });
  }
  function pickToken(path) {
    select(path, true);
    requestAnimationFrame(() => { const t = main.querySelector(`[data-token="${CSS.escape(path)}"]`); if (t && layout.mode() === 'board') layout.focus(t, { maxZoom: 1.1 }); });
  }
  /** Which tree rows hold a token, so selecting it on the page opens the way to it in the Layers panel. */
  function openToToken(path) {
    const t = shown().find((x) => x.path === path);
    if (!t) return;
    const key = tokenSection(t), ts = visible().filter((x) => tokenSection(x) === key);
    treeOpen.add('root'); treeOpen.add('s:' + key);
    const coll = (t.collection || 'Tokens');
    const useColls = state.collectionsOn && new Set(ts.map((x) => x.collection || 'Tokens')).size > 1;
    if (useColls) treeOpen.add(`c:${key}:${coll}`);
    const g = groupsOf(key, useColls ? ts.filter((x) => (x.collection || 'Tokens') === coll) : ts).find((x) => x.tokens.some((y) => y.path === path));
    if (g) treeOpen.add(`g:${key}:${useColls ? coll : ''}:${g.key}`);
  }
  function layerTree() {
    if (!state.model) return null;
    if (state.reveal) { openToToken(state.reveal); state.reveal = null; }
    const list = visible(), secs = sectionsOf(list), rows = [];
    const total = secs.reduce((n, [key, , ts]) => n + ts.length + (key === 'icon' ? iconsShown().length : 0), 0);
    rows.push(treeRow({ id: 'root', depth: 0, text: 'Tokens', count: total, icon: ROOT_ICON, kids: true, pick: () => layout.fit() }));
    const mode0 = state.modes[0] ?? null;
    const tokenRow = (t, g, depth) => treeRow({ id: t.path, depth,
      text: label(g && t.path.startsWith(g.key + '.') ? t.path.slice(g.key.length + 1) : t.path),
      icon: tokenSection(t) === 'color' ? swatch(valueIn(t, mode0)) : h('i', { class: 'lt-dot' }), selected: state.selected === t.path, pick: () => pickToken(t.path) });
    if (treeOpen.has('root')) for (const [key, title, ts] of secs) {
      const sid = 's:' + key;
      rows.push(treeRow({ id: sid, depth: 1, text: title, count: ts.length + (key === 'icon' ? iconsShown().length : 0), icon: SECTION_ICON[key] || SECTION_ICON.other, kids: true, pick: () => focusOn('#tk-sec-' + key, key) }));
      if (!treeOpen.has(sid)) continue;
      if (key === 'icon') {
        for (const i of iconsShown()) rows.push(treeRow({ id: 'icon:' + i.file, depth: 2, text: i.name, icon: h('i', { class: 'lt-dot' }), selected: state.selected === 'icon:' + i.file, pick: () => select('icon:' + i.file, true) }));
        continue;
      }
      const colls = state.collectionsOn ? state.collections.filter((c) => ts.some((t) => (t.collection || 'Tokens') === c.name)) : [];
      const groupRows = (cts, coll, depth) => {
        for (const g of groupsOf(key, cts)) {
          const gid = `g:${key}:${coll}:${g.key}`;
          rows.push(treeRow({ id: gid, depth, text: groupLabel(g, key), count: g.tokens.length, icon: '<span class="lt-hash">#</span>', kids: true, pick: () => focusOn(`#tk-g-${key}-${slug(coll)}-${slug(g.key)}`, key) }));
          if (treeOpen.has(gid)) for (const t of g.tokens) rows.push(tokenRow(t, g, depth + 1));
        }
      };
      if (colls.length > 1) {
        for (const c of colls) {
          const cid = `c:${key}:${c.name}`, cts = ts.filter((t) => (t.collection || 'Tokens') === c.name);
          rows.push(treeRow({ id: cid, depth: 2, text: title2(c.name), count: cts.length, icon: h('i', { class: 'tk-kind-dot tk-kind-' + (c.kind || 'none') }), kids: true, pick: () => focusOn(`#tk-col-${key}-${slug(c.name)}`, key) }));
          if (treeOpen.has(cid)) groupRows(cts, c.name, 3);
        }
      } else groupRows(ts, '', 2);
    }
    const ds = layout.mode() === 'board' ? designSystemMenu() : null;
    return { title: 'Tokens', tools: h('div', { class: 'ly-toolrow' }, ds, layout.viewToggle()), el: h('div', { class: 'lt-tree', role: 'tree', 'aria-label': 'Tokens' }, ...rows) };
  }
  /** New token and Search live in the bottom toolbar while the page is a board. */
  function toolbarItems() {
    if (layout.mode() !== 'board') return [];
    return [
      canEdit() ? { label: 'New token', primary: true, icon: TB_NEW, onclick: () => { state.editing = 'new'; paintDetail(true); } } : null,
      { label: 'Search tokens', key: '/', icon: TB_SEARCH, pressed: state.searchOpen, dot: !!(state.query.trim() || state.filter !== 'all'), onclick: () => toggleSearch() },
    ].filter(Boolean);
  }

  function paint() {
    if (!alive) return;
    notice.hidden = !state.error && (!state.loading || !!state.tokens.length);
    if (state.error) notice.replaceChildren(state.tokens.length ? 'Could not refresh token files. ' : 'Could not load token files. ',
      h('button', { class: 'btn', disabled: state.loading, onclick: refresh }, 'Retry'));
    else notice.textContent = 'Reading tokens…';
    paintHead();
    paintSearchBar();
    paintMain();
    paintDetail();
    paintTray();
  }

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.searchOpen && e.target.closest('.tk-searchbar')) { e.stopPropagation(); toggleSearch(false); return; }
    if (e.key === 'Escape' && state.selected) { e.stopPropagation(); select(null); }
    if (e.key === '/' && !e.target.closest('input, textarea')) { e.preventDefault(); if (layout.mode() === 'board') toggleSearch(true); else head.querySelector('.tk-search')?.focus(); }
  });

  return {
    el,
    open(params) {
      if (el.dataset.layout !== layout.mode()) layout.sync();
      const token = params?.get?.('token');
      const section = params?.get?.('section');
      if (section && TOKEN_SECTIONS.some(([k]) => k === section)) { state.section = section; store.set(sectionKey(), section); if (state.model) paintMain(); }
      if (!state.model) refresh().then(() => token && select(token, true));
      else if (token) select(token, true);
    },
    refresh,
    board: layout,
    layerTree,
    toolbarItems,
    tokens: () => state.tokens,
    /** Someone else (or another tab) changed the suggestions. */
    async editsChanged() { await loadEdits(); paint(); },
    /** Comments changed: an accepted task clears its suggestions. */
    onComments() {
      const task = pendingSync();
      if (state.syncTask !== task) { state.syncTask = task; paint(); }
      if (tidy()) saveEdits(); else paintTray();
    },
    close() { alive = false; probe?.frame.destroy(); probe = null; },
  };
}
