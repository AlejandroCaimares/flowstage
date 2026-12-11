// The Canvas layers panel (A5): sections with their members, then the loose items, front first.
// Click selects and zooms; double-click renames; eye and lock toggle hidden and locked; drag reorders z.
// Locked items can be selected only here. Every change goes through the board store, so it is undoable and saved.
import { h } from './util.js';
import { sectionOrder, sectionTitle } from './section-core.js';
import { zOrder } from './snap-core.js';

export const LAYERS_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="m8 2 6 3-6 3-6-3z"/><path d="m2 8 6 3 6-3M2 11l6 3 6-3"/></svg>';
const EYE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const EYE_OFF = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M2 2l12 12M6.6 4c.45-.1.92-.15 1.4-.15 4.1 0 6.5 4.15 6.5 4.15a12 12 0 0 1-1.8 2.3M4.3 5.4A11.6 11.6 0 0 0 1.5 8s2.4 4.5 6.5 4.5c1 0 1.9-.25 2.7-.65"/></svg>';
const LOCK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const UNLOCK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>';
const KIND = { screen: 'Screen', section: 'Section', sticky: 'Sticky', text: 'Text', image: 'Image', shape: 'Shape', connector: 'Connector' };

const plain = (text) => String(text || '').split('\n').find((l) => l.trim())?.replace(/[*_`#>[\]]/g, '').trim() || '';

/** What a board item is called in the panel and to screen readers. */
export function layerName(item, screenTitle) {
  if (item.name) return item.name;
  if (item.type === 'screen') return screenTitle(item.screen) || item.screen;
  if (item.type === 'section') return sectionTitle(item);
  if (item.type === 'image') return item.alt || 'Image';
  if (item.type === 'connector') return item.label || 'Connector';
  return plain(item.text).slice(0, 60) || KIND[item.type] || item.type;
}

/**
 * opts: model() → board; selected() → Set of ids; select(id), focus(id); commit(before, next); editable();
 * screenTitle(id); close().
 */
export function createLayers(side, opts) {
  let dragging = null, renaming = null, lastClick = {};

  function update(id, changes) {
    const before = opts.model();
    const page = before.pages[0];
    const item = page.items.find((i) => i.id === id);
    if (!item) return;
    const next = { ...item, ...changes };
    for (const [k, v] of Object.entries(changes)) if (v === undefined || v === false || v === '') delete next[k];
    opts.commit(before, { ...before, pages: [{ ...page, items: page.items.map((i) => (i.id === id ? next : i)) }, ...before.pages.slice(1)] });
  }

  /** Reorder one group's z: `ids` front first. */
  function reorder(ids) {
    const before = opts.model();
    const page = before.pages[0];
    const z = zOrder(ids);
    const items = page.items.map((i) => (z.has(i.id) ? { ...i, z: z.get(i.id) } : i));
    opts.commit(before, { ...before, pages: [{ ...page, items }, ...before.pages.slice(1)] });
  }

  function row(item, level, group) {
    const sel = opts.selected().has(item.id);
    const name = layerName(item, opts.screenTitle);
    const label = h('span', { class: 'ly-name', title: name }, name);
    const can = opts.editable();
    const toggle = (key, on, off, title) => h('button', { type: 'button', class: 'ly-toggle' + (item[key] ? ' on' : ''), tabindex: '-1',
      title, 'aria-label': `${title} ${name}`, 'aria-pressed': String(!!item[key]), disabled: !can,
      html: item[key] ? on : off, onclick: (e) => { e.stopPropagation(); update(item.id, { [key]: !item[key] }); } });
    const el = h('div', {
      class: 'ly-row' + (sel ? ' sel' : '') + (item.hidden ? ' off' : '') + (item.locked ? ' locked' : ''),
      role: 'treeitem', 'aria-level': String(level), 'aria-selected': String(sel), id: 'ly-' + item.id,
      'data-id': item.id, 'data-kind': item.type, draggable: String(can && item.type !== 'section' && item.type !== 'connector'),
      style: `--level:${level}`,
      // Two clicks on the same item rename it. Not dblclick: the first click selects, which repaints the rows.
      onclick: () => {
        const now = Date.now(), again = lastClick.id === item.id && now - lastClick.t < 450;
        lastClick = { id: item.id, t: again ? 0 : now };
        if (again && can) {
          const current = tree.querySelector(`.ly-row[data-id="${CSS.escape(item.id)}"] .ly-name`);
          if (current) rename(item, current);
        } else opts.select(item.id);
      },
    }, h('span', { class: 'ly-kind' }, KIND[item.type] || item.type), label,
      toggle('hidden', EYE_OFF, EYE, item.hidden ? 'Show' : 'Hide'),
      toggle('locked', LOCK, UNLOCK, item.locked ? 'Unlock' : 'Lock'));
    if (item.type === 'section') el.setAttribute('aria-expanded', 'true');
    el.addEventListener('dragstart', (e) => { dragging = { id: item.id, group }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.id); });
    el.addEventListener('dragover', (e) => { if (dragging && dragging.group === group && dragging.id !== item.id) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drop');
      if (!dragging || dragging.group !== group) return;
      const ids = groups.get(group).filter((id) => id !== dragging.id);
      ids.splice(ids.indexOf(item.id), 0, dragging.id);
      dragging = null;
      reorder(ids);
    });
    el.addEventListener('dragend', () => { dragging = null; });
    return el;
  }

  function rename(item, label) {
    if (renaming) return;
    const input = h('input', { class: 'ly-input', value: item.name || '', placeholder: layerName({ ...item, name: '' }, opts.screenTitle), 'aria-label': 'Layer name' });
    renaming = (commit) => {
      renaming = null;
      input.replaceWith(label);
      if (commit && input.value.trim() !== (item.name || '')) update(item.id, { name: input.value.trim() });
    };
    label.replaceWith(input);
    input.addEventListener('blur', () => renaming?.(true), { once: true });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); renaming?.(e.key === 'Enter'); }
    });
    input.focus();
    input.select();
  }

  const groups = new Map();
  const tree = h('div', { class: 'ly-tree', role: 'tree', 'aria-label': 'Board layers', tabindex: '0' });
  tree.addEventListener('keydown', (e) => {
    const rows = [...tree.querySelectorAll('.ly-row')];
    const at = rows.findIndex((r) => r.classList.contains('sel'));
    const go = (i) => { const r = rows[Math.max(0, Math.min(rows.length - 1, i))]; if (r) opts.select(r.dataset.id); };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === 'Enter' && at >= 0 && opts.editable()) rename(opts.model().pages[0].items.find((i) => i.id === rows[at].dataset.id), rows[at].querySelector('.ly-name'));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  function paint() {
    if (renaming) return;
    side.innerHTML = '';
    side.append(h('div', { class: 'side-head' }, h('b', null, 'Layers'), h('div', { class: 'grow' }),
      h('button', { class: 'btn icon ghost', title: 'Close (L)', onclick: () => opts.close(), html: '&times;' })));
    const items = opts.model()?.pages[0]?.items || [];
    if (!items.length) { side.append(h('p', { class: 'empty' }, 'Nothing on the board yet.')); return; }
    const front = (a, b) => (b.z ?? 0) - (a.z ?? 0) || items.indexOf(b) - items.indexOf(a);
    const sections = items.filter((i) => i.type === 'section').sort(sectionOrder).reverse();
    const sectionIds = new Set(sections.map((s) => s.id));
    groups.clear();
    tree.replaceChildren();
    for (const s of sections) {
      tree.append(row(s, 1, 'sections'));
      const members = items.filter((i) => i.parent === s.id && !sectionIds.has(i.id)).sort(front);
      groups.set(s.id, members.map((i) => i.id));
      for (const m of members) tree.append(row(m, 2, s.id));
    }
    const loose = items.filter((i) => i.type !== 'section' && !sectionIds.has(i.parent)).sort(front);
    groups.set('loose', loose.map((i) => i.id));
    if (loose.length && sections.length) tree.append(h('div', { class: 'ly-group', role: 'presentation' }, 'Not in a section'));
    for (const i of loose) tree.append(row(i, 1, 'loose'));
    const sel = tree.querySelector('.ly-row.sel');
    if (sel) tree.setAttribute('aria-activedescendant', sel.id); else tree.removeAttribute('aria-activedescendant');
    side.append(tree);
    sel?.scrollIntoView({ block: 'nearest' });
  }

  return { paint, cancel: () => renaming?.(false) };
}
