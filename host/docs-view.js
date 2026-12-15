// Phase C7: the Docs page of a design system. The project's docs/**/*.md, one card per file, rendered by the small
// safe Markdown renderer in docs-core.js. Like the Tokens and Components pages it replaces the board for its page.
import { embeds, editGuide } from './doc-embeds.js';
import { renderMarkdown } from './docs-core.js';
import { h } from './util.js';
import { contextMenu } from './context-menu.js';
import { newId } from './comments-core.js';
import { openLibraryConnect, uploadFiles } from './connect-view.js';
import { SOURCE_ICONS, emptyState } from './empty-state.js';
import { loadLibrary, openPullDialog } from './library-view.js';
import { pageLayout } from './page-layout.js';
import { pageComments } from './page-comments.js';
import { DOC, pageTree } from './page-tree.js';

const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'doc';

export function createDocsView(ctx, { pageId }) {
  const status = h('p', { class: 'dc-status', role: 'status' });
  const main = h('div', { class: 'tk-main dc-main' });
  const el = h('div', { class: 'tk-view dc-view', hidden: true, role: 'region', 'aria-label': 'Documentation' },
    h('header', { class: 'tk-head' },
      h('div', { class: 'tk-title' }, h('h1', null, 'Docs'), status)),
    h('div', { class: 'tk-body' }, main));
  const layout = pageLayout(ctx, el, { capture: readingPlace, change: findPlace });
  const warning = h('div', { class: 'pgl-notice', role: 'status', hidden: true });
  el.append(warning);
  const treeOpen = new Set(['root']);
  pageComments(ctx, el, { view: 'docs', pageId }); // the comment cursor works on this page
  el.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.dc-card, input, textarea, select, button, a, .fs-menu')) return;
    e.preventDefault();
    contextMenu({ x: e.clientX, y: e.clientY, label: 'Docs page', items: [
      { label: 'Refresh docs', hint: 'R', run: () => void load(true) },
    ] });
  });

  let active = false, generation = 0, currentPage, docs = [], focusPath = null, cards = new Map(), library = null;

  let currentDoc;
  const expanded = new Set();
  function remember(card) {
    currentDoc = card.dataset.doc;
    for (const c of cards.values()) c.classList.toggle('on', c === card);
    ctx.refreshLayers?.(); // the Layers panel marks the document you are on
  }

  // Anchor to the visible paragraph, even when an edit inserts lines above it.
  function readingPlace() {
    const box = el.querySelector('.tk-body').getBoundingClientRect();
    const middle = (box.top + box.bottom) / 2;
    const visible = [...cards.values()].filter((card) => {
      const r = card.getBoundingClientRect();
      return r.bottom > box.top && r.top < box.bottom && r.right > box.left && r.left < box.right;
    });
    const card = visible.find((c) => c.dataset.doc === currentDoc) || visible[0] || cards.get(currentDoc);
    if (!card) return null;
    const blocks = [...card.querySelectorAll('.dc-doc > *')];
    const index = card.classList.contains('open') ? blocks.findIndex((b) => b.getBoundingClientRect().bottom >= middle) : -1;
    const offset = blocks[index]?.getBoundingClientRect().top - box.top;
    return { path: card.dataset.doc, offset, index, text: blocks[index]?.textContent, order: [...cards.values()].indexOf(card) };
  }
  function findPlace(place) {
    if (!place || !cards.size) return null;
    const card = cards.get(place.path) || [...cards.values()][Math.min(place.order, cards.size - 1)];
    remember(card);
    if (card.dataset.doc !== place.path || place.index < 0) return card.querySelector('.dc-card-head');
    const blocks = [...card.querySelectorAll('.dc-doc > *')];
    return blocks[place.index]?.textContent === place.text ? blocks[place.index]
      : blocks.find((b) => b.textContent === place.text) || blocks[place.index] || card;
  }

  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); ctx.toast(`Copied ${what}`, 'info', 1600); } catch { ctx.toast('Could not copy.', 'error'); }
  };
  function docMenu(doc, e) {
    e.preventDefault();
    e.stopPropagation();
    const card = cards.get(doc.path);
    const open = !!card?.classList.contains('open');
    contextMenu({ x: e.clientX, y: e.clientY, label: doc.title, items: [
      { label: open ? 'Show less' : 'Show full document', run: () => card?.querySelector('.dc-more')?.click() },
      { sep: true },
      !ctx.static && !ctx.guest && {label:'Edit Markdown',run:()=>editGuide(ctx,doc,load)},
      {label:'Copy document link',run:()=>copy(new URL('#/canvas?'+new URLSearchParams({page:pageId(),focus:doc.path}),location.href).href,'the document link')},
      { label: 'Copy path', hint: doc.path, run: () => copy(doc.path, 'the path') },
      { label: 'Copy Markdown', run: () => copy(doc.markdown, 'the Markdown') },
      { sep: true },
      { label: 'Refresh docs', run: () => void load(true) },
    ] });
  }

  function paintEmpty(title, copy, retry = false) {
    status.textContent = '';
    main.replaceChildren(h('div', { class: 'tk-empty' },
      h('h2', null, title), h('p', null, copy),
      retry ? h('button', { class: 'btn', onclick: () => load(true) }, 'Retry') : null));
  }

  const screensTask = () => ctx.comments?.all?.().findLast((c) => c.context?.kind === 'docs' && c.context.request === 'from-screens' && c.anchor.page === pageId() && !c.resolved);
  const projectScreens = () => (ctx.manifest.screens || []).filter((s) => !s.external);
  /** One task: write docs from the screens and the code they are built with. */
  async function addFromScreensTask() {
    if (!ctx.comments || ctx.static || ctx.guest || screensTask()) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const c = { id: newId(), anchor: { view: 'docs', page: pageId() }, author, created: at,
      context: { kind: 'docs', request: 'from-screens' }, task: { to: 'agent' },
      text: 'Write design-system docs from the screens already in this project. Add short Markdown files under docs/ covering the app’s tokens, components and the patterns the screens share, based on the real screens and code. Keep them accurate and easy to scan, then run flowstage check.' };
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    if (!ok) { ctx.toast('Could not send the docs task.', 'error'); return; }
    ctx.comments.sentToast?.(1, 'Docs task sent', ctx.mp?.listening?.() || []);
    if (active) paintDocsEmpty();
  }
  /** Pull the library's docs, then read them again. */
  function pullDocs() {
    if (!library?.diff || ctx.static || ctx.guest) return;
    openPullDialog(library, { onPull: async () => {
      const r = await fetch('__fs/library/pull', { method: 'POST' }).then((x) => x.json()).catch(() => null);
      if (!r?.ok) return r?.error || 'Could not pull.';
      library = await loadLibrary();
      await load();
      return true;
    } });
  }
  function connectLibrary() {
    openLibraryConnect({ onConnected: async (r) => {
      await load();
      ctx.toast(`Connected to ${r?.system?.name || 'the design system'}${r?.copied?.length ? ` · ${r.copied.length} files copied` : ''}`);
    } });
  }
  async function addDocFiles() {
    const r = await uploadFiles({ accept: '.md,text/markdown', endpoint: '__fs/docs/upload' });
    if (!r) return;
    if (r.error) { ctx.toast(r.error, 'error'); return; }
    await load();
    ctx.toast(`Added ${r.written} document${r.written === 1 ? '' : 's'}`);
  }
  function paintDocsEmpty() {
    status.textContent = '';
    const screens = projectScreens(), task = screensTask();
    const openTask = (e) => ctx.comments?.openThread?.(task.id, e.currentTarget);
    const actions = [
      { icon: SOURCE_ICONS.files, label: 'Add Markdown files', detail: 'Pick .md files to copy into docs/.', onclick: addDocFiles },
      library?.connected
        ? { icon: SOURCE_ICONS.library, label: `From ${library.system?.name || 'your library'}`, detail: library.error || library.missing || (library.upToDate ? 'Up to date.' : 'Pull the docs that ship with the connected design system.'), onclick: pullDocs, disabled: !!(library.error || library.missing || library.upToDate) }
        : { icon: SOURCE_ICONS.library, label: 'Connect a design system', detail: 'Pick one on this computer, or add it by folder or URL.', onclick: connectLibrary },
      screens.length
        ? { icon: SOURCE_ICONS.screens, primary: !task, pending: !!task, label: task ? 'Waiting for the agent' : 'Write them from the screens', detail: task ? 'The task is in your Comments panel.' : `Describe the tokens, components and patterns on ${screens.length} screen${screens.length === 1 ? '' : 's'}.`, onclick: task ? openTask : addFromScreensTask }
        : null,
    ];
    main.replaceChildren(emptyState({
      tag: 'Docs', title: 'No docs yet',
      copy: 'Import docs from a source you already have, or write them from the screens in this project.',
      actions,
      footer: h('div', { class: 'tk-empty-foot' }, h('p', { class: 'muted' }, 'Flowstage renders every Markdown file under docs/, one card each.')),
    }));
  }

  function cardOf(doc, index) {
    const body = h('div', { class: 'dc-doc', html: renderMarkdown(doc.markdown, { skipTitle: true }) });
    const base = 'https://project.invalid/docs/' + doc.path.split('/').map(encodeURIComponent).join('/');
    // A picture written as a path ("../icons/logo.svg") is a file of the project: the dev server serves images from it.
    if (!ctx.static) for (const img of body.querySelectorAll('img')) {
      const src = img.getAttribute('src') || '';
      if (!src || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) continue;
      let rel;
      try { rel = decodeURIComponent(new URL(src, base).pathname.slice(1)); } catch { continue; }
      if (rel && !rel.split('/').includes('..')) img.setAttribute('src', '__fs/project-image/' + rel.split('/').map(encodeURIComponent).join('/'));
    }
    for (const link of body.querySelectorAll('a[href]')) {
      const href = link.getAttribute('href');
      if (!/^(?:[^?#]+\.md(?:[?#]|$)|#)/i.test(href) || /^(?:[a-z]+:|\/\/)/i.test(href)) continue;
      link.addEventListener('click', (event) => {
        event.preventDefault();
        let path, fragment;
        try {
          const url = new URL(href, base);
          fragment = decodeURIComponent(url.hash.slice(1));
          if (url.pathname.startsWith('/docs/')) path = decodeURIComponent(url.pathname.slice(6));
        } catch {}
        const target = cards.get(path);
        if (!target) return ctx.toast('Document missing. Check the Markdown path in docs/' + doc.path, 'error');
        remember(target);
        const heading = fragment && [...target.querySelectorAll('.dc-doc :is(h1,h2,h3,h4,h5,h6)')].find(el=>slug(el.textContent)===slug(fragment));
        if (heading && !target.classList.contains('open')) target.querySelector('.dc-more').click();
        requestAnimationFrame(()=>layout.focus(heading || target.querySelector('.dc-card-head')));
      });
    }
    const more = h('button', { class: 'dc-more', type: 'button', hidden: true, 'aria-expanded': 'false' }, 'Show full document');
    const article = h('article', { class: 'dc-card', 'data-doc': doc.path, id: 'dc-' + slug(doc.path) + '-' + index },
      h('header', { class: 'dc-card-head' },
        h('h2', null, doc.title),
        h('span', { class: 'dc-path', title: doc.path }, doc.path)),
      h('div', { class: 'dc-card-body' }, body),
      more);
    article.addEventListener('pointerdown', () => remember(article));
    article.addEventListener('focusin', () => remember(article));
    function show(open) {
      article.classList.toggle('open', open);
      more.textContent = open ? 'Show less' : 'Show full document';
      more.setAttribute('aria-expanded', String(open));
      more.hidden = !open && body.scrollHeight <= body.clientHeight + 4;
    }
    more.addEventListener('click', () => {
      if (expanded.has(doc.path)) expanded.delete(doc.path);
      else expanded.add(doc.path);
      show(expanded.has(doc.path));
      if (!expanded.has(doc.path)) layout.reveal(article.querySelector('.dc-card-head'));
    });
    const measure = () => show(expanded.has(doc.path));
    void embeds(ctx, body, measure);
    requestAnimationFrame(measure);
    for (const img of body.querySelectorAll('img')) img.addEventListener('load', measure);
    article.addEventListener('contextmenu', (e) => docMenu(doc, e));
    cards.set(doc.path, article);
    return article;
  }

  function paint(place) {
    cards = new Map();
    for (const path of expanded) if (!docs.some((d) => d.path === path)) expanded.delete(path);
    status.textContent = docs.length ? `${docs.length} ${docs.length === 1 ? 'document' : 'documents'} from docs/` : '';
    if (!docs.length) return paintDocsEmpty();
    main.replaceChildren();
    for (const [index, doc] of docs.entries()) {
      const card = cardOf(doc, index);
      main.append(card);
    }
    const target = cards.get(focusPath);
    focusPath = null;
    if (target) remember(target);
    requestAnimationFrame(() => {
      if (target) layout.focus(target.querySelector('.dc-card-head'));
      else {
        const block = findPlace(place);
        if (layout.mode() === 'list' && block && Number.isFinite(place.offset) && block.closest('.dc-doc')) {
          main.scrollTop += block.getBoundingClientRect().top - main.getBoundingClientRect().top - place.offset;
        } else layout.reveal(block);
      }
    });
  }

  async function load() {
    const id = ++generation;
    status.textContent = 'Loading docs…';
    if (!docs.length) { warning.textContent = status.textContent; warning.hidden = false; }
    const url = ctx.static ? '__fs/docs.json' : '__fs/docs';
    const result = await fetch(url, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!active || id !== generation) return;
    warning.hidden = true;
    if (!result || !Array.isArray(result.docs)) {
      if (docs.length) {
        status.textContent = 'Showing the last loaded documents';
        warning.hidden = false;
        warning.replaceChildren('Docs could not refresh. ', h('button', { class: 'btn', onclick: load }, 'Retry'));
        return;
      }
      if (ctx.static) return paintEmpty('Open the project to view docs', 'A static copy made by flowstage export includes them.');
      return paintEmpty('Could not load docs', 'The project’s docs/ folder could not be read.', true);
    }
    const place = readingPlace();
    docs = result.docs;
    library = docs.length || ctx.static || !ctx.manifest?.library ? null : await loadLibrary();
    if (result.problems?.length) {
      warning.hidden = false;
      warning.textContent = result.problems.join(' · ');
    }
    paint(place);
    ctx.refreshLayers?.(); // the documents are in the tree now
  }

  return {
    el,
    open(params) {
      if (el.dataset.layout !== layout.mode()) layout.sync();
      if (params?.has('focus')) focusPath = params.get('focus');
      if (active && currentPage === pageId()) {
        const target = cards.get(focusPath);
        focusPath = null;
        if (target) { remember(target); layout.focus(target.querySelector('.dc-card-head')); }
        return;
      }
      active = true;
      currentPage = pageId();
      el.hidden = false;
      void load();
    },
    close() {
      if (!active) return;
      active = false;
      el.hidden = true;
      generation++;
      focusPath = null;
      main.replaceChildren();
      docs = [];
      cards = new Map();
    },
    board: layout,
    /** The Layers panel: the documents, in their folders. */
    layerTree() {
      if (!active) return null;
      const byFolder = new Map([[null, []]]);
      for (const c of main.querySelectorAll(':scope > .dc-card')) {
        const parts = (c.dataset.doc || '').split('/'), folder = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
        if (!byFolder.has(folder)) byFolder.set(folder, []);
        const kids = [...c.querySelectorAll('.dc-doc h1, .dc-doc h2, .dc-doc h3')].map((hd) => ({ title: hd.textContent.trim(), el: hd })).filter((k) => k.title);
        byFolder.get(folder).push({ id: c.dataset.doc, title: c.querySelector('h2')?.textContent || c.dataset.doc, el: c, kids });
      }
      const groups = [...byFolder].filter(([, leaves]) => leaves.length).map(([folder, leaves]) => ({ id: 'f:' + folder, title: folder == null ? null : folder.split('/').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' / '), leaves }));
      return pageTree(ctx, treeOpen, { title: 'Docs', leafIcon: DOC, groups, selectedId: currentDoc, focus: (target) => {
        const card = target?.closest?.('.dc-card');
        if (card) remember(card);
        // A heading further down a clamped card: open the card first.
        if (card && target !== card && !card.classList.contains('open')) card.querySelector('.dc-more')?.click();
        requestAnimationFrame(() => layout.focus(target, { maxZoom: 0.9 }));
      }, fit: () => layout.fit(), tools: layout.viewToggle() });
    },
    reload: load,
    onDocs: () => { if (active) void load(); },
    onTheme() {},
  };
}
