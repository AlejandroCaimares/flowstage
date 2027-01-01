import { h, paletteShortcut } from './util.js';
import { closeMenu } from './menu.js';
import { restoreFrameFocus } from './frame.js';
import { canvasPageHash } from './pages-core.js';
import { adoptLayout, openPage } from './board-core.js';
import { sectionTitle } from './section-core.js';
import { paletteResults, rememberPick } from './palette-core.js';
import { canMakeVariations, openVariations } from './variations.js';
import { whereNow } from './tweaks.js';

const SEARCH = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><circle cx="7" cy="7" r="4.25"/><path d="m10 10 3.5 3.5"/></svg>';
const pageOf = (ctx, board = ctx.board.value()) => openPage(board, ctx.view?.paletteCanvas?.page?.() ?? ctx.prefs.canvasPage);

function pages(ctx) {
  if (ctx.manifest.canvas?.render === 'app') return [];
  return (ctx.board.value()?.pages || [{ id: 'main', name: 'Board' }]).map((page) => ({
    id: 'page:' + page.id, group: 'Pages', label: 'Go to page ' + page.name,
    detail: page.archived ? 'Archive' : '',
    run: () => ctx.go(canvasPageHash(page.id)),
  }));
}

function screens(ctx) {
  const focus = ctx.view?.paletteCanvas?.focus;
  return (ctx.manifest.screens || []).filter(({ id }) => !focus || ctx.view.paletteCanvas.hasScreen(id)).map(({ id, title }) => ({
    id: 'screen:' + id, group: 'Screens', label: title || id, detail: title && title !== id ? id : '',
    run: () => focus ? focus(id) : ctx.go('#/prototype?' + new URLSearchParams({ screen: id })),
  }));
}

function sections(ctx) {
  const cfg = ctx.manifest.canvas;
  if (cfg?.render === 'app') return [];
  // Use the same generated IDs as Canvas before the board adopts its layout.
  const board = ctx.board.value() ?? adoptLayout((cfg?.sections || []).map(({ title }) => ({
    section: { title, x: 0, y: 0, w: 1, h: 1 }, cards: [],
  })));
  const page = pageOf(ctx, board);
  return (page?.items || []).filter((item) => item.type === 'section' && !item.hidden).map((item) => ({
    id: 'section:' + item.id, group: 'Sections', label: sectionTitle(item),
    run: () => {
      const hash = canvasPageHash(page.id, { section: item.id });
      ctx.go(hash, location.hash === hash);
    },
  }));
}

function flows(ctx) {
  return (ctx.manifest.flows || []).map(({ id, title }) => ({
    id: 'flow:' + id, group: 'Flows', label: title || id,
    run: () => ctx.go('#/flow/' + encodeURIComponent(id)),
  }));
}

const plain = (text) => String(text || '').split('\n').find((line) => line.trim())?.replace(/[*_`#>\[\]]/g, '').trim() || '';

/** Stickies and board text, by what they say. Off the Canvas, picking one opens the Canvas first. */
/** Design tokens (Phase C): "brand primary" → the Tokens page, that token selected. */
function tokens(ctx) {
  if (!ctx.tokenList && !ctx.tokenListLoading && !ctx.manifest.canvas?.render) {
    ctx.tokenListLoading = fetch(ctx.static ? '__fs/tokens.json' : '__fs/tokens').then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && !ctx.tokenList) ctx.tokenList = d.tokens; }).catch(() => {});
  }
  const page = ctx.board.value()?.pages.find((p) => p.kind === 'tokens');
  return (ctx.tokenList || []).map((t) => ({
    // The detail also has the path with spaces, so "brand primary" finds color.brand.primary.
    id: 'token:' + t.path, group: 'Tokens', label: t.path, detail: [t.path.replace(/[.\-_/]+/g, ' '), t.css, typeof t.value === 'string' ? t.value : ''].filter(Boolean).join(' '),
    run: () => {
      if (!page) { ctx.toast('Add a Tokens page first: the + beside Pages in Layers.', 'info', 5000); return; }
      ctx.go('#/canvas?' + new URLSearchParams({ token: t.path, page: page.id }));
    },
  }));
}

function notes(ctx) {
  if (ctx.manifest.canvas?.render === 'app') return [];
  const page = pageOf(ctx);
  const items = (page?.items || []).filter((item) => (item.type === 'sticky' || item.type === 'text') && !item.hidden && plain(item.text));
  return items.map((item) => ({
    id: 'note:' + item.id, group: item.type === 'sticky' ? 'Stickies' : 'Text', label: plain(item.text).slice(0, 90),
    run: () => ctx.go(canvasPageHash(page.id, { item: item.id }), true),
  }));
}

function actions(ctx, { setTool, setPresent, canPresent, hasTweaks }) {
  const canvas = ctx.view?.paletteCanvas;
  const editable = canvas && ctx.board.editable();
  const result = [];
  const add = (id, label, key, run) => result.push({ id: 'action:' + id, group: 'Actions', label, key, run });
  if (canvas) {
    add('fit', 'Fit', 'F', canvas.fit);
    if (editable) {
      if (canvas.duplicateIteration) add('iteration', 'Duplicate as iteration', '', canvas.duplicateIteration);
      add('tidy', 'Tidy up', 'Ctrl+Alt+T', canvas.tidy);
      add('section', 'New section', '', () => setTool('section'));
      add('sticky', 'New sticky', 'N', () => setTool('sticky'));
      add('text', 'New text', '', () => setTool('text'));
    }
    add('notes', 'Toggle Notes', '', canvas.toggleNotes);
    add('arrows', 'Toggle Arrows', '', canvas.toggleArrows);
  }
  const target = canMakeVariations(ctx) && ctx.view?.variationTarget?.();
  if (target?.screen) result.push({
    id: 'action:variations', group: 'Actions', label: 'Make variations…',
    detail: target.screen.title || target.screen.id, run: () => openVariations(ctx, target),
  });
  add('prototype', 'Open Prototype', '1', () => ctx.go('#/prototype'));
  add('canvas', 'Open Canvas', '2', () => ctx.go('#/canvas'));
  add('flow', 'Open Flow', '3', () => ctx.go('#/flow'));
  if (canPresent()) add('present', 'Present', 'P', () => setPresent(true));
  if (ctx.comments) add('comments', 'Comments', 'C', () => setTool('comments'));
  if (hasTweaks()) add('tweaks', 'Tweaks', 'T', () => setTool('tweaks'));
  return result;
}

// Providers return available items with a stable id, group, label, run, and optional detail/key.
export const paletteProviders = [screens, pages, sections, flows, notes, tokens, actions];

function highlighted(text, ranges = []) {
  const parts = [];
  let offset = 0;
  for (const [start, end] of ranges) {
    parts.push(text.slice(offset, start), h('mark', null, text.slice(start, end)));
    offset = end;
  }
  parts.push(text.slice(offset));
  return parts;
}

export function createPalette(ctx, tools) {
  const input = h('input', {
    type: 'text', role: 'combobox', 'aria-label': 'Search commands',
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'palette-options',
    placeholder: 'Search screens, pages, flows, and actions', autocomplete: 'off', spellcheck: 'false',
  });
  const list = h('div', { id: 'palette-options', class: 'palette-options', role: 'listbox', 'aria-label': 'Results' });
  const empty = h('p', { class: 'palette-empty', role: 'status', hidden: true }, 'No results');
  const dialog = h('dialog', { class: 'palette', 'aria-label': 'Command palette' },
    h('div', { class: 'palette-search' }, h('span', { html: SEARCH, 'aria-hidden': 'true' }), input),
    list, empty,
    h('div', { class: 'palette-help', 'aria-hidden': 'true' },
      h('span', null, h('kbd', null, '↑ ↓'), ' Navigate'),
      h('span', null, h('kbd', null, '↵'), ' Run'),
      h('span', null, h('kbd', null, 'Esc'), ' Close')));
  document.body.append(dialog);

  let previousFocus, items, rows = [], active = -1;
  const isOpen = () => dialog.open;
  function close(restoreAppFocus = false) {
    if (!isOpen()) return;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    dialog.close();
    const returnTo = previousFocus?.isConnected ? previousFocus : document.querySelector('.tabs .on');
    if (returnTo !== document.activeElement) returnTo?.focus({ preventScroll: true });
    if (document.activeElement === input) input.blur();
    if (restoreAppFocus && returnTo?.tagName === 'IFRAME') restoreFrameFocus(returnTo);
    previousFocus = null;
  }

  function run(index) {
    const item = rows[index]?.item;
    if (!item) return;
    close();
    if (!item.transient) {
      ctx.prefs.paletteRecent = rememberPick(ctx.prefs.paletteRecent, item.id);
      ctx.savePrefs();
    }
    item.run();
  }

  function activate(index, scroll = true) {
    rows[active]?.el.setAttribute('aria-selected', 'false');
    active = Math.min(Math.max(index, 0), rows.length - 1);
    const el = rows[active]?.el;
    if (el) {
      el.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', el.id);
      if (scroll) el.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function render() {
    const query = input.value.trim();
    const groups = paletteResults(items, query, ctx.prefs.paletteRecent);
    if (!groups.length && query && !ctx.static && ctx.comments) {
      const item = {
        label: 'Ask the agent: ' + query, icon: ctx.comments.agentIcon, transient: true,
        run: () => {
          if (ctx.chat?.available()) { tools.setTool('agent'); ctx.chat.ask(query); return; }
          const { anchor } = whereNow(ctx);
          tools.setTool('agent');
          ctx.comments.composeForAgent(query, anchor);
        },
      };
      groups.push({ rows: [{ item }] });
    }

    rows = [];
    active = -1;
    list.replaceChildren(...groups.map(({ label, rows: matches }, groupIndex) => {
      const headingId = 'palette-group-' + groupIndex;
      const options = matches.map(({ item, labelRanges, detailRanges }) => {
        const index = rows.length;
        const el = h('div', {
          id: 'palette-option-' + index, class: 'palette-option', role: 'option', 'aria-selected': 'false',
          onpointermove: () => activate(index, false),
          onmousedown: (e) => e.preventDefault(),
          onclick: () => run(index),
        }, item.icon ? h('span', { html: item.icon, 'aria-hidden': 'true' }) : null,
        h('span', { class: 'palette-label' }, highlighted(item.label, labelRanges)),
        item.detail ? h('span', { class: 'palette-detail' }, highlighted(item.detail, detailRanges)) : null,
        item.key ? h('kbd', null, item.key) : null);
        rows.push({ item, el });
        return el;
      });
      return label
        ? h('div', { class: 'palette-group', role: 'group', 'aria-labelledby': headingId },
          h('div', { class: 'palette-group-label', id: headingId }, label), options)
        : options[0];
    }));
    list.hidden = !rows.length;
    empty.hidden = !!rows.length;
    list.scrollTop = 0;
    activate(0, false);
  }

  let searchSession = 0;
  async function libraryResults() {
    const pages = ctx.board.value()?.pages || [];
    const docs = pages.find(p=>p.kind==='docs' && !p.archived);
    const components = pages.find(p=>p.kind==='components' && !p.archived);
    const [catalog,files] = await Promise.all([
      components ? ctx.components.load() : null,
      docs ? fetch(ctx.static ? '__fs/docs.json':'__fs/docs').then(r=>r.json()).catch(()=>null) : null,
      ctx.tokenListLoading,
    ]);
    const out = [];
    for (const s of catalog?.stories || []) out.push({id:'component:'+s.id, group:'Components', label:s.title, detail:s.group,
      run:()=>ctx.go(canvasPageHash(components.id,{focus:s.id}))});
    for (const d of files?.docs || []) out.push({id:'doc:'+d.path,group:'Docs',label:d.title,detail:d.path,
      body:d.markdown.toLowerCase(),run:()=>ctx.go(canvasPageHash(docs.id,{focus:d.path}))});
    return out;
  }

  function open() {
    if (isOpen()) return;
    previousFocus = document.activeElement;
    closeMenu();
    items = paletteProviders.flatMap((provider) => provider(ctx, tools));
    const session = ++searchSession;
    libraryResults().then(extra=>{
      if (!dialog.open || session !== searchSession) return;
      items = [...items.filter(i=>i.group!=='Tokens'),...tokens(ctx),...extra];
      render();
    });
    input.value = '';
    input.setAttribute('aria-expanded', 'true');
    dialog.showModal();
    input.focus();
    render();
  }

  input.addEventListener('input', render);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(true); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(true); });
  dialog.addEventListener('keydown', (e) => {
    // This also keeps Escape away from underlying panels with their own handlers.
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (paletteShortcut(e) && e.repeat) { e.preventDefault(); return; }
    if (paletteShortcut(e) || e.key === 'Escape') close(true);
    else if (e.key === 'Tab') input.focus();
    else if (e.key === 'Enter') run(active);
    else if (e.key === 'ArrowDown') activate(active + 1);
    else if (e.key === 'ArrowUp') activate(active - 1);
    else if (e.key === 'Home' && !e.shiftKey && !e.metaKey && !e.ctrlKey) activate(0);
    else if (e.key === 'End' && !e.shiftKey && !e.metaKey && !e.ctrlKey) activate(rows.length - 1);
    else return;
    e.preventDefault();
  });

  return { open, close };
}

