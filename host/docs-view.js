// Phase C7: the Docs page of a design system. The project's docs/**/*.md, one card per file, rendered by the small
// safe Markdown renderer in docs-core.js. Like the Tokens and Components pages it replaces the board for its page.
import { renderMarkdown } from './docs-core.js';
import { h } from './util.js';

const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'doc';

export function createDocsView(ctx, { pageId }) {
  const status = h('p', { class: 'dc-status', role: 'status' });
  const refreshBtn = h('button', { class: 'btn ghost', onclick: () => load(true) }, 'Refresh');
  const nav = h('nav', { class: 'tk-nav dc-nav', 'aria-label': 'Documents' });
  const main = h('div', { class: 'tk-main dc-main' });
  const el = h('div', { class: 'tk-view dc-view', hidden: true, role: 'region', 'aria-label': 'Documentation' },
    h('header', { class: 'tk-head' },
      h('div', { class: 'tk-title' }, h('h1', null, 'Docs'), status),
      ctx.static ? null : h('div', { class: 'tk-tools' }, refreshBtn)),
    h('div', { class: 'tk-body' }, nav, main));

  let active = false, generation = 0, currentPage, docs = [], focusPath = null, cards = new Map();

  function paintEmpty(title, copy, retry = false) {
    status.textContent = '';
    nav.hidden = true;
    main.replaceChildren(h('div', { class: 'tk-empty' },
      h('h2', null, title), h('p', null, copy),
      retry ? h('button', { class: 'btn', onclick: () => load(true) }, 'Retry') : null));
  }

  function cardOf(doc, index) {
    const body = h('div', { class: 'dc-doc', html: renderMarkdown(doc.markdown, { skipTitle: true }) });
    const more = h('button', { class: 'dc-more', type: 'button', hidden: true, 'aria-expanded': 'false' }, 'Show full document');
    const article = h('article', { class: 'dc-card', 'data-doc': doc.path, id: 'dc-' + slug(doc.path) + '-' + index },
      h('header', { class: 'dc-card-head' },
        h('h2', null, doc.title),
        h('span', { class: 'dc-path', title: doc.path }, doc.path)),
      h('div', { class: 'dc-card-body' }, body),
      more);
    more.addEventListener('click', () => {
      const open = article.classList.toggle('open');
      more.textContent = open ? 'Show less' : 'Show full document';
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) article.scrollIntoView({ block: 'nearest' });
    });
    // The fade and the button exist only when the document is taller than its card.
    requestAnimationFrame(() => {
      if (body.scrollHeight > body.clientHeight + 4) more.hidden = false;
    });
    cards.set(doc.path, article);
    return article;
  }

  function paint() {
    status.textContent = docs.length ? `${docs.length} ${docs.length === 1 ? 'document' : 'documents'} from docs/` : '';
    nav.hidden = !docs.length;
    if (!docs.length) return paintEmpty('No docs yet', 'Add Markdown files under docs/. Each file becomes a card here.');
    nav.replaceChildren(h('div', { class: 'tk-nav-title' }, docs.length === 1 ? 'Document' : 'Documents'));
    main.replaceChildren();
    cards = new Map();
    for (const [index, doc] of docs.entries()) {
      const card = cardOf(doc, index);
      nav.append(h('button', { class: 'tk-nav-item dc-nav-item', type: 'button', title: doc.path,
        onclick: () => card.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, doc.title));
      main.append(card);
    }
    if (focusPath) {
      cards.get(focusPath)?.scrollIntoView({ block: 'start' });
      focusPath = null;
    }
  }

  async function load() {
    const id = ++generation;
    status.textContent = 'Loading docs…';
    refreshBtn.disabled = true;
    const url = ctx.static ? '__fs/docs.json' : '__fs/docs';
    const result = await fetch(url, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    refreshBtn.disabled = false;
    if (!active || id !== generation) return;
    if (!result || !Array.isArray(result.docs)) {
      if (ctx.static) return paintEmpty('Open the project to view docs', 'A static copy made by flowstage export includes them.');
      return paintEmpty('Could not load docs', 'The project’s docs/ folder could not be read.', true);
    }
    docs = result.docs;
    if (result.problems?.length) status.title = result.problems.join('\n');
    paint();
  }

  return {
    el,
    open(params) {
      if (params?.has('focus')) focusPath = params.get('focus');
      if (active && currentPage === pageId()) return;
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
      nav.replaceChildren();
      main.replaceChildren();
      docs = [];
      cards = new Map();
    },
    reload: load,
    onDocs: () => { if (active) void load(); },
    onTheme() {},
  };
}
