import { h } from './util.js';
import { codeTokens, sourceMethod, sourceTree } from './code-core.js';

const chunk = 300;

async function getCode(file) {
  const response = await fetch('__fs/code' + (file ? '?' + new URLSearchParams({ file }) : ''), { cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Source is unavailable.');
  return data;
}

export function createCodeView(ctx) {
  const title = h('h1', null, 'Code');
  const status = h('p', { class: 'muted', role: 'status' });
  const nav = h('nav', { class: 'fs-code-tree', 'aria-label': 'Project files' });
  const source = h('div', { class: 'fs-code-source', 'aria-label': 'Read-only source' });
  const body = h('div', { class: 'fs-code-body' }, nav, source);
  const el = h('div', { class: 'tk-view fs-code-view', hidden: true },
    h('header', { class: 'tk-head' }, h('div', { class: 'tk-title' }, title, status)), body);
  let active, generation = 0, query, tree, treeError, opened, selected, data, candidateList, start;
  let matches = new Set();
  const fileLinks = new Map();

  function hash(file, line) {
    const params = new URLSearchParams();
    if (query?.has('page')) params.set('page', query.get('page'));
    if (query?.has('code')) params.set('code', '1');
    if (file) params.set('file', file);
    if (line) params.set('line', String(line));
    return '#/canvas?' + params;
  }

  function paintTree() {
    fileLinks.clear();
    function rows(children) {
      return [...children.entries()].sort(([an, a], [bn, b]) => Number(b instanceof Map) - Number(a instanceof Map) || an.localeCompare(bn))
        .map(([name, child]) => {
          if (child instanceof Map) return h('details', null, h('summary', null, name), h('div', null, ...rows(child)));
          const link = h('a', { href: hash(child), title: child }, name);
          fileLinks.set(child, link);
          return link;
        });
    }
    nav.replaceChildren(...(tree ? rows(tree) : [h('p', { class: 'muted' }, treeError || 'Reading file tree…')]));
    markTree();
  }

  function markTree() {
    for (const link of nav.querySelectorAll('[aria-current]')) link.removeAttribute('aria-current');
    const link = fileLinks.get(opened);
    if (!link) return;
    link.setAttribute('aria-current', 'page');
    for (let parent = link.closest('details'); parent; parent = parent.parentElement.closest('details')) parent.open = true;
  }

  function paintFile() {
    if (!opened) {
      source.replaceChildren(h('p', { class: 'muted' }, 'Choose a file to read.'));
      return;
    }
    const match = candidateList?.find((candidate) => candidate.file === opened && candidate.line === selected);
    status.textContent = match ? sourceMethod[match.method] : 'Read-only';
    const head = h('h2', null, opened);
    const alternatives = candidateList?.filter((candidate) => candidate !== match) || [];
    const other = alternatives.length ? h('details', { class: 'fs-code-matches' }, h('summary', null, 'Other matches'),
      ...alternatives.map(({ file, line, method }) => h('a', { href: hash(file, line) }, `${file}:${line} · ${sourceMethod[method]}`))) : null;
    if (!data || !Object.hasOwn(data, 'text')) {
      const message = data?.error || (data?.large ? 'This file is larger than 512 KB.' :
        data?.binary ? 'This file contains binary data.' : 'Reading file…');
      source.replaceChildren(head, other || document.createDocumentFragment(), h('p', { class: 'muted' }, message));
      return;
    }
    const lines = data.text.split(/\r?\n/);
    const code = h('div', { class: 'fs-code-lines', tabindex: 0 });
    const counter = h('span', { class: 'muted', role: 'status' });
    const search = h('input', { class: 'fs-input', type: 'search', 'aria-label': 'Search in file', placeholder: 'Search in file' });
    let indexes = [], index = -1, previous, next;
    // Keep each render bounded even for files with thousands of short lines.
    function render(scroll = false) {
      const windowLines = lines.slice(start, start + chunk).map((line, n) => {
        const number = start + n + 1;
        return h('div', { class: 'fs-code-line' + (number === selected ? ' on' : ''), 'data-line': number },
          h('a', { href: hash(opened, number), 'aria-label': `Line ${number}` }, number),
          h('code', { class: matches.has(number) ? 'match' : '' },
            ...codeTokens(line, opened).map((token) => token.kind ? h('span', { class: 'fs-syntax-' + token.kind }, token.text) : token.text)));
      });
      code.replaceChildren(...windowLines);
      previous.disabled = start === 0;
      next.disabled = start + chunk >= lines.length;
      if (scroll) code.querySelector('.fs-code-line.on')?.scrollIntoView({ block: 'center' });
    }
    function showMatch(delta) {
      if (!indexes.length) return;
      index = (index + delta + indexes.length) % indexes.length;
      selected = indexes[index];
      start = Math.floor((selected - 1) / chunk) * chunk;
      counter.textContent = `${index + 1} of ${indexes.length}`;
      ctx.setHash(hash(opened, selected));
      render(true);
    }
    search.addEventListener('input', () => {
      const input = search.value.toLowerCase();
      indexes = input ? lines.flatMap((line, n) => line.toLowerCase().includes(input) ? [n + 1] : []) : [];
      matches = new Set(indexes);
      index = -1;
      counter.textContent = input && !indexes.length ? 'No matches' : '';
      if (indexes.length) showMatch(1); else render();
    });
    search.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      showMatch(event.shiftKey ? -1 : 1);
    });
    previous = h('button', { class: 'btn', onclick: () => { start = Math.max(0, start - chunk); render(); code.scrollTop = 0; } }, 'Earlier lines');
    next = h('button', { class: 'btn', onclick: () => { start += chunk; render(); code.scrollTop = 0; } }, 'Later lines');
    const tools = h('div', { class: 'fs-code-tools' }, head, search,
      h('button', { class: 'btn', onclick: () => showMatch(-1), 'aria-label': 'Previous result' }, '↑'),
      h('button', { class: 'btn', onclick: () => showMatch(1), 'aria-label': 'Next result' }, '↓'), counter);
    source.replaceChildren(tools, other || document.createDocumentFragment(), code,
      h('div', { class: 'fs-code-tools' }, previous, next));
    render(true);
  }

  async function open(params) {
    query = params;
    const enabled = !ctx.static && !ctx.guest;
    el.hidden = false;
    active = true;
    if (!enabled) {
      status.textContent = 'Source is available on this machine only.';
      body.hidden = true;
      return;
    }
    body.hidden = false;
    const file = params?.get('file') || '';
    const requested = Number(params?.get('line'));
    const line = Number.isSafeInteger(requested) && requested > 0 ? requested : 0;
    if (file === opened && line === selected && data) return;
    selected = line;
    start = Math.floor(Math.max(0, line - 1) / chunk) * chunk;
    candidateList = ctx.codeCandidates || [];
    const id = ++generation;
    if (!tree) {
      paintTree();
      void getCode().then((result) => {
        if (!active || generation !== id) return;
        tree = sourceTree(result.files);
        paintTree();
        if (result.truncated) nav.prepend(h('p', { class: 'muted' }, 'Showing the first available files.'));
      }).catch((error) => {
        if (active && generation === id) { treeError = error.message; paintTree(); }
      });
    }
    status.textContent = 'Read-only';
    if (opened !== file) { opened = file; data = null; }
    matches = new Set();
    markTree();
    if (data || !file) { paintFile(); return; }
    paintFile();
    try {
      const result = await getCode(file);
      if (!active || id !== generation) return;
      data = result;
      if (data.text !== undefined) {
        const length = data.text.split('\n').length;
        if (selected > length) { selected = length; start = Math.floor((length - 1) / chunk) * chunk; }
      }
    } catch (error) { if (active && id === generation) data = { error: error.message }; }
    if (active && id === generation) paintFile();
  }

  return { el, open, close() { el.hidden = true; active = false; generation++; opened = null; data = null; tree = null; } };
}
