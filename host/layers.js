// The Canvas layers panel (A5), in Design mode's Layers style: sections with their members, then the loose items,
// front first. A screen opens into its own live layer tree (the same one Design mode shows), as deep as you go;
// clicking a layer inside a screen opens Design on it. Board rows: click selects and zooms; two clicks rename;
// eye and lock toggle hidden and locked; drag reorders z. Locked items can be selected only here. Board changes go
// through the board store, so they are undoable and saved.
import { replacePage } from './board-core.js';
import { h } from './util.js';
import { sectionOrder, sectionTitle } from './section-core.js';
import { zOrder } from './snap-core.js';
import { SECTION_ICON } from './section-ui.js';
import { STICKY_ICON } from './annotation-ui.js';
import { SHAPE_ICON, CONNECTOR_ICON } from './shape-ui.js';

export const LAYERS_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="m8 2 6 3-6 3-6-3z"/><path d="m2 8 6 3 6-3M2 11l6 3 6-3"/></svg>';
const LOCK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const UNLOCK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>';
const KIND = { flow: 'User flow', component:'Component', screen: 'Screen', section: 'Section', sticky: 'Sticky', text: 'Text', image: 'Image', shape: 'Shape', connector: 'Connector' };

const plain = (text) => String(text || '').split('\n').find((l) => l.trim())?.replace(/[*_`#>[\]]/g, '').trim() || '';

/** What a board item is called in the panel and to screen readers. */
export function layerName(item, screenTitle, flowTitle) {
  if (item.name) return item.name;
  if (item.type === 'screen') return screenTitle(item.screen) || item.screen;
  if (item.type === 'flow') return flowTitle?.(item.flow) || item.flow;
  if (item.type === 'section') return sectionTitle(item);
  if (item.type === 'image') return item.alt || 'Image';
  if (item.type === 'connector') return item.label || 'Connector';
  return plain(item.text).slice(0, 60) || KIND[item.type] || item.type;
}

/**
 * opts: model() → board; selected() → Set of ids; select(id); commit(before, next); editable(); screenTitle(id);
 * icons (Design's icon set); screenTree(itemId, { open, closed }) → Promise<tree | { message }>;
 * pickInScreen(itemId, nodeId).
 */
export function createLayers(side, opts) {
  const I = opts.icons;
  const icon = { screen: I.frame, section: SECTION_ICON, sticky: STICKY_ICON, text: I.text, image: I.image, shape: SHAPE_ICON, connector: CONNECTOR_ICON };
  let dragging = null, renaming = null, lastClick = {};
  const collapsed = new Set();         // sections folded
  const expanded = new Set();          // screens opened into their layer tree
  const trees = new Map();             // screen item id → { data | message, open:Set, closed:Set, busy }

  function update(id, changes) {
    const before = opts.model();
    const page = opts.page(before);
    const item = page.items.find((i) => i.id === id);
    if (!item) return;
    const next = { ...item, ...changes };
    for (const [k, v] of Object.entries(changes)) if (v === undefined || v === false || v === '') delete next[k];
    opts.commit(before, replacePage(before, { ...page, items: page.items.map((i) => i.id === id ? next : i) }));
  }
  /** Reorder one group's z: `ids` front first. */
  function reorder(ids) {
    const before = opts.model();
    const page = opts.page(before);
    const z = zOrder(ids);
    opts.commit(before, replacePage(before, { ...page, items: page.items.map((i) => z.has(i.id) ? { ...i, z: z.get(i.id) } : i) }));
  }

  async function loadTree(id) {
    const t = trees.get(id) || { open: new Set(), closed: new Set() };
    trees.set(id, t);
    if (t.busy) { t.again = true; return; }
    t.busy = true;
    const r = await opts.screenTree(id, { open: [...t.open], closed: [...t.closed] });
    t.busy = false;
    t.data = r && r.root ? r : null;
    t.message = r && !r.root ? r.message : r ? null : 'Its layers can’t be read.';
    paint();
    if (t.again) { t.again = false; loadTree(id); }
  }
  function toggleScreen(id) {
    if (expanded.has(id)) expanded.delete(id);
    else { expanded.add(id); if (!trees.get(id)?.data) { trees.set(id, { ...(trees.get(id) || { open: new Set(), closed: new Set() }), message: 'Reading layers…' }); loadTree(id); } }
    paint();
  }

  const chev = (open, onclick) => h('button', { type: 'button', class: 'ds-chev' + (open ? ' open' : ''), tabindex: '-1', title: open ? 'Collapse' : 'Expand', html: I.chevron, onclick: (e) => { e.stopPropagation(); onclick(); } });
  const noChev = () => h('span', { class: 'ds-chev none' });

  function boardRow(item, depth, group) {
    const sel = opts.selected().has(item.id);
    const name = layerName(item, opts.screenTitle, opts.flowTitle);
    const label = h('span', { class: 'ds-name', title: name }, name);
    const can = opts.editable();
    const isSection = item.type === 'section', isScreen = item.type === 'screen';
    const open = isSection ? !collapsed.has(item.id) : expanded.has(item.id);
    const toggle = (key, on, off, title) => h('button', { type: 'button', class: 'ds-ib ds-eye ly-toggle' + (item[key] ? ' on' : ''), tabindex: '-1',
      title, 'aria-label': `${title} ${name}`, 'aria-pressed': String(!!item[key]), disabled: !can,
      html: item[key] ? on : off, onclick: (e) => { e.stopPropagation(); update(item.id, { [key]: !item[key] }); } });
    const el = h('div', {
      class: 'ds-row ly-row' + (sel ? ' on' : '') + (item.hidden ? ' hidden' : '') + (item.locked ? ' locked' : '') + (isSection ? ' root' : ''),
      role: 'treeitem', 'aria-level': String(depth + 1), 'aria-selected': String(sel), id: 'ly-' + item.id,
      'aria-expanded': isSection || isScreen ? String(open) : null,
      'data-id': item.id, 'data-kind': item.type, draggable: String(can && !isSection && item.type !== 'connector'),
      style: `padding-left:${6 + depth * 14}px`,
      // Two clicks on the same item rename it. Not dblclick: the first click selects, which repaints the rows.
      onclick: () => {
        const now = Date.now(), again = lastClick.id === item.id && now - lastClick.t < 450;
        lastClick = { id: item.id, t: again ? 0 : now };
        if (again && can) {
          const current = tree.querySelector(`.ly-row[data-id="${CSS.escape(item.id)}"] .ds-name`);
          if (current) rename(item, current);
        } else opts.select(item.id);
      },
    }, isSection ? chev(open, () => { if (open) collapsed.add(item.id); else collapsed.delete(item.id); paint(); })
      : isScreen ? chev(open, () => toggleScreen(item.id)) : noChev(),
    h('i', { class: 'ds-kind ly-kind k-' + item.type, title: KIND[item.type], html: icon[item.type] || I.frame }),
    label,
    toggle('locked', LOCK, UNLOCK, item.locked ? 'Unlock' : 'Lock'),
    toggle('hidden', I.eyeOff, I.eye, item.hidden ? 'Show' : 'Hide'));
    if (opts.context) el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      opts.context(item.id, e.clientX, e.clientY);
    });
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

  /** A screen's own layers, under its row: Design mode's tree, without its root (the screen row is the root). */
  function screenLayers(item, depth) {
    const t = trees.get(item.id);
    if (!t?.data) return [h('p', { class: 'ds-empty ly-note', style: `padding-left:${6 + depth * 14}px` }, t?.message || 'Reading layers…')];
    const rows = [];
    const walk = (n, d) => {
      const hasKids = n.kids > 0, isOpen = !!n.children;
      const row = h('div', { class: 'ds-row ly-el' + (n.id === t.data.sel ? ' on' : '') + (n.hidden ? ' hidden' : ''), role: 'treeitem', 'aria-level': String(d + 1),
        'aria-selected': String(n.id === t.data.sel), 'aria-expanded': hasKids ? String(isOpen) : null, 'data-node': n.id, style: `padding-left:${6 + d * 14}px`,
        title: 'Open in Design', onclick: () => opts.pickInScreen(item.id, n.id) },
      hasKids ? chev(isOpen, () => { if (isOpen) { t.closed.add(n.id); t.open.delete(n.id); } else { t.open.add(n.id); t.closed.delete(n.id); } loadTree(item.id); }) : noChev(),
      h('i', { class: 'ds-kind k-' + n.kind, html: I[n.kind] || I.frame }),
      h('span', { class: 'ds-name' }, n.name || 'layer'),
      n.edited ? h('span', { class: 'ds-dot', title: 'Has design changes (preview, not in code)' }) : null);
      rows.push(row);
      if (isOpen) n.children.forEach((c) => walk(c, d + 1));
    };
    (t.data.root.children || []).forEach((c) => walk(c, depth));
    if (!rows.length) rows.push(h('p', { class: 'ds-empty ly-note', style: `padding-left:${6 + depth * 14}px` }, 'No layers.'));
    return rows;
  }

  function rename(item, label) {
    if (renaming) return;
    const input = h('input', { class: 'ly-input', value: item.name || '', placeholder: layerName({ ...item, name: '' }, opts.screenTitle, opts.flowTitle), 'aria-label': 'Layer name' });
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
  const tree = h('div', { class: 'ds-tree ly-tree', role: 'tree', 'aria-label': 'Board layers', tabindex: '0' });
  tree.addEventListener('keydown', (e) => {
    const rows = [...tree.querySelectorAll('.ly-row')];
    const at = rows.findIndex((r) => r.classList.contains('on'));
    const go = (i) => { const r = rows[Math.max(0, Math.min(rows.length - 1, i))]; if (r) opts.select(r.dataset.id); };
    const id = rows[at]?.dataset.id, kind = rows[at]?.dataset.kind;
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && kind === 'screen' && (e.key === 'ArrowRight') !== expanded.has(id)) toggleScreen(id);
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && kind === 'section') { if (e.key === 'ArrowLeft') collapsed.add(id); else collapsed.delete(id); paint(); }
    else if (e.key === 'Enter' && at >= 0 && opts.editable()) rename(opts.page(opts.model()).items.find((i) => i.id === id), rows[at].querySelector('.ds-name'));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  const title = h('b', null, 'Layers');
  const header = h('header', null, h('i', { class: 'ds-ico', html: I.layers }), title, h('div', { class: 'grow' }));
  const empty = h('p', { class: 'ds-empty' }, 'Nothing on this page yet.');
  // A Tokens, Components or Docs page has no board items: it hands over its own tree ({ title, el }) and the panel is named after it.
  const pageHost = h('div', { class: 'ds-tree ly-tree ly-page', hidden: true });
  side.append(h('div', { class: 'ds-layers' }, opts.pages, header, empty, tree, pageHost));

  function paint() {
    if (renaming) return;
    const pt = opts.pageTree?.();
    title.textContent = pt ? pt.title : 'Layers';
    header.querySelector('.ly-tools')?.remove();
    if (pt?.tools) { pt.tools.classList.add('ly-tools'); header.append(pt.tools); }
    pageHost.hidden = !pt;
    if (pt) { const keep = pageHost.scrollTop; pageHost.replaceChildren(pt.el); empty.hidden = true; tree.hidden = true; pageHost.scrollTop = keep; return; }
    const top = tree.scrollTop;
    const items = opts.page(opts.model())?.items || [];
    empty.hidden = !!items.length;
    tree.hidden = !items.length;
    const front = (a, b) => (b.z ?? 0) - (a.z ?? 0) || items.indexOf(b) - items.indexOf(a);
    const sections = items.filter((i) => i.type === 'section').sort(sectionOrder).reverse();
    const sectionIds = new Set(sections.map((s) => s.id));
    groups.clear();
    const rows = [];
    const addItem = (item, depth, group) => {
      rows.push(boardRow(item, depth, group));
      if (item.type === 'screen' && expanded.has(item.id)) rows.push(...screenLayers(item, depth + 1));
    };
    for (const s of sections) {
      rows.push(boardRow(s, 0, 'sections'));
      const members = items.filter((i) => i.parent === s.id && !sectionIds.has(i.id)).sort(front);
      groups.set(s.id, members.map((i) => i.id));
      if (!collapsed.has(s.id)) for (const m of members) addItem(m, 1, s.id);
    }
    const loose = items.filter((i) => i.type !== 'section' && !sectionIds.has(i.parent)).sort(front);
    groups.set('loose', loose.map((i) => i.id));
    if (loose.length && sections.length) rows.push(h('div', { class: 'ly-group', role: 'presentation' }, 'Not in a section'));
    for (const i of loose) addItem(i, 0, 'loose');
    tree.replaceChildren(...rows);
    const sel = tree.querySelector('.ly-row.on');
    if (sel) tree.setAttribute('aria-activedescendant', sel.id); else tree.removeAttribute('aria-activedescendant');
    tree.scrollTop = top;
    sel?.scrollIntoView({ block: 'nearest' });
  }

  return { paint, cancel: () => renaming?.(false),
    refreshScreen: (id) => { if (expanded.has(id)) loadTree(id); },
    /** Open a screen into its layer tree (Design selected something in it). */
    expand: (id) => { if (!expanded.has(id)) toggleScreen(id); } };
}
