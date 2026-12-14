// The page as a tree in the Layers panel, for the pages that are not a board: a Docs page (folders and documents) and a Components
// page (groups and stories). Tokens has its own, deeper tree (tokens-view.js) but uses the same rows and styles (.lt-*).
import { h } from './util.js';

const CHEV = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2l3 3-3 3"/></svg>';
export const FOLDER = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2 4.2c0-.7.5-1.2 1.2-1.2h3l1.4 1.6h4.2c.7 0 1.2.5 1.2 1.2v5.6c0 .7-.5 1.2-1.2 1.2H3.2C2.5 12.6 2 12.1 2 11.4z"/></svg>';
export const DOC = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M4 2.5h5.2L12 5.3V13a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z"/><path d="M9 2.5v3h3"/></svg>';
export const COMPONENT = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M8 2.2 13.8 8 8 13.8 2.2 8z"/></svg>';

/**
 * One row. `open` is a Set of expanded ids, shared by the page so the tree keeps its shape between repaints.
 * { id, depth, text, count, icon, pick, selected, kids }  (kids: the row has children and a chevron)
 */
export function treeRow(ctx, open, { id, depth, text, count, icon, pick, selected, kids }) {
  const isOpen = open.has(id);
  const toggle = (e) => { e.stopPropagation(); if (isOpen) open.delete(id); else open.add(id); ctx.refreshLayers?.(); };
  return h('div', { class: 'lt-row' + (selected ? ' on' : ''), role: 'treeitem', 'aria-level': String(depth + 1), 'aria-expanded': kids ? String(isOpen) : null, 'aria-selected': String(!!selected), 'data-node': id,
    style: `padding-left:${8 + depth * 14}px`, onclick: () => { if (kids && !isOpen) open.add(id); pick?.(); ctx.refreshLayers?.(); } },
  kids ? h('button', { type: 'button', class: 'lt-chev' + (isOpen ? ' open' : ''), tabindex: '-1', 'aria-label': isOpen ? 'Collapse' : 'Expand', html: CHEV, onclick: toggle }) : h('span', { class: 'lt-chev none' }),
  icon ? (typeof icon === 'string' ? h('i', { class: 'lt-ico', html: icon }) : icon) : null,
  h('span', { class: 'lt-name', title: text }, text),
  count != null ? h('span', { class: 'lt-count' }, String(count)) : null);
}

/**
 * A two-level tree: a root row for the page, then groups of leaves (folders of documents, groups of stories).
 * groups: [{ id, title, leaves: [{ id, title, el }] }]; a group with title null holds leaves that sit directly under the root.
 * focus(el): bring that element into view. Returns { title, el } for the Layers panel, or null when the page is empty.
 */
export function pageTree(ctx, open, { title, leafIcon, groups, focus, fit, selectedId, tools }) {
  const total = groups.reduce((n, g) => n + g.leaves.length, 0);
  if (!total) return null;
  open.add('root');
  const rows = [treeRow(ctx, open, { id: 'root', depth: 0, text: title, count: total, icon: FOLDER, kids: true, pick: fit })];
  // A leaf can have `kids` of its own (a document's headings): one more level, opened with the leaf's chevron.
  const leaf = (l, depth) => {
    const out = [treeRow(ctx, open, { id: l.id, depth, text: l.title, icon: leafIcon, selected: selectedId === l.id, kids: !!l.kids?.length, pick: () => focus(l.el, l) })];
    if (l.kids?.length && open.has(l.id)) l.kids.forEach((k, i) => out.push(treeRow(ctx, open, { id: `${l.id}#${i}`, depth: depth + 1, text: k.title, icon: '<span class="lt-hash">#</span>', pick: () => focus(k.el, k) })));
    return out;
  };
  if (open.has('root')) for (const g of groups) {
    if (g.title == null) { for (const l of g.leaves) rows.push(...leaf(l, 1)); continue; }
    rows.push(treeRow(ctx, open, { id: g.id, depth: 1, text: g.title, count: g.leaves.length, icon: FOLDER, kids: true, pick: () => g.el && focus(g.el, g) }));
    if (open.has(g.id)) for (const l of g.leaves) rows.push(...leaf(l, 2));
  }
  return { title, tools, el: h('div', { class: 'lt-tree', role: 'tree', 'aria-label': title }, ...rows) };
}
