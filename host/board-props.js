// Properties for board objects: a FigCraft-style right panel (section headers, 24 px fields, a
// draggable lead to scrub numbers, two-column pairs) that changes with the selected object.
// Screens, sections, stickies, text, images, shapes and connectors each get the fields they have;
// a mixed selection keeps only what applies to all of them. Everything edits the board store.
import { h } from './util.js';
import { I } from './design-icons.js';
import { propFields } from './component-set.js';
import { configure } from './component-studio.js';
import { SECTION_COLORS } from './section-core.js';
import { HEADS, LINES, LINE_STYLES, SHAPES } from './connector-core.js';
import { TEXT_SIZES } from './annotation-core.js';
import { removeItems, updateBoardItems } from './board-core.js';

const NOTE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M3.5 2.5h9v8l-3 3h-6z"/><path d="M12.5 10.5h-3v3"/></svg>';
const KIND = {
  flow: ['User flow', I.frame], component: ['Component', I.grid], screen: ['Screen', I.frame], section: ['Section', I.frame], sticky: ['Sticky note', NOTE_ICON],
  text: ['Text', I.text], image: ['Image', I.image], shape: ['Shape', I.vector], connector: ['Connector', I.vector],
};
const SHAPE_NAME = { rect: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond' };
const cap = (s) => String(s).replace(/^\w/, (c) => c.toUpperCase());
const titleOf = (item, screenTitle) => item.name || item.title || (item.type === 'screen' ? screenTitle(item.screen) : null)
  || (item.type === 'sticky' || item.type === 'text' || item.type === 'shape') && String(item.text || '').split('\n')[0].slice(0, 30)
  || (item.type === 'image' && item.alt) || (item.type === 'connector' && item.label) || KIND[item.type]?.[0] || 'Object';
const hasBox = (item) => item.type !== 'connector';

export function createBoardProps(ctx, opts) {
  const host = document.getElementById('props');
  const el = h('div', { class: 'ds bp-panel' });
  let open = false;

  const page = () => {
    const board = opts.model();
    return board?.pages?.find((p) => p.id === opts.pageId()) || null;
  };
  const selected = () => {
    const ids = opts.selection();
    return (page()?.items || []).filter((item) => ids.has(item.id));
  };

  // ---------- controls ----------
  function commitItem(next) {
    const before = opts.model();
    const board = updateBoardItems(before, [next], opts.pageId());
    if (board !== before) opts.commit(before, board);
  }
  const patch = (item, changes) => commitItem({ ...item, ...changes });
  const unset = (item, key) => { const next = { ...item }; delete next[key]; commitItem(next); };

  /** A text or number field. Numbers scrub when the lead is dragged sideways (Shift ×10). */
  function field({ label, value, type = 'text', placeholder, readOnly, min, onCommit, lead = type === 'number', leadText }) {
    const input = h('input', { class: 'ds-in', type: type === 'number' ? 'number' : 'text', value: value ?? '',
      placeholder: placeholder || '', readonly: readOnly, min: min ?? null, 'aria-label': label });
    const wrap = h('div', { class: 'ds-f', title: label }, lead ? h('span', { class: 'ds-lead' + (type === 'number' && !readOnly ? ' scrub' : '') }, leadText ?? (type === 'number' ? '#' : '')) : null, input);
    const apply = () => {
      if (readOnly) return;
      let v = input.value.trim();
      if (type === 'number') {
        if (v === '') return;
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) { input.value = value ?? ''; return; }
        if (min != null && n < min) v = String(min); else v = String(n);
        input.value = v;
      }
      onCommit(v);
    };
    input.addEventListener('change', apply);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    if (type === 'number' && !readOnly) {
      const handle = wrap.querySelector('.ds-lead');
      let start = null;
      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        start = { x: e.clientX, value: Number(input.value) || 0 };
        handle.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      handle.addEventListener('pointermove', (e) => {
        if (!start) return;
        const step = Math.round((e.clientX - start.x) * (e.shiftKey ? 10 : 1));
        input.value = String(start.value + step);
      });
      const done = () => { if (!start) return; start = null; input.dispatchEvent(new Event('change')); };
      handle.addEventListener('pointerup', done);
      handle.addEventListener('pointercancel', () => { start = null; });
    }
    return wrap;
  }

  function row(label, ...controls) {
    return h('div', { class: 'bp-row' }, h('span', { class: 'bp-lab' }, label), h('div', { class: 'bp-control' }, ...controls));
  }

  function pair(a, b) { return h('div', { class: 'bp-pair' }, a, b); }

  function section(title, ...rows) {
    return h('div', { class: 'ds-sec' }, h('div', { class: 'ds-sec-head' }, h('b', null, title)), ...rows.filter(Boolean));
  }

  function seg(label, options, value, onPick) {
    return row(label, h('div', { class: 'ds-seg bp-seg', role: 'group', 'aria-label': label }, ...options.map(([v, text]) => h('button', {
      class: v === value ? 'on' : '', 'aria-pressed': String(v === value), onclick: () => onPick(v), title: text }, text))));
  }

  function select(label, options, value, onPick) {
    const sel = h('select', { class: 'ds-sel', 'aria-label': label, onchange: (e) => onPick(e.target.value) },
      ...options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
    return row(label, sel);
  }

  function swatches(label, tones, value, onPick, none = false) {
    return row(label, h('div', { class: 'bp-swatches', role: 'group', 'aria-label': label },
      ...tones.map((tone) => h('button', { class: 'bp-sw' + (tone === value ? ' on' : ''), 'data-tone': tone, title: cap(tone),
        'aria-pressed': String(tone === value), onclick: () => onPick(tone) })),
      none ? h('button', { class: 'bp-sw none' + (value === 'none' || !value ? ' on' : ''), title: 'No fill', 'aria-pressed': String(value === 'none' || !value),
        onclick: () => onPick('none') }) : null));
  }

  function textarea(label, value, onCommit, placeholder = '') {
    const area = h('textarea', { class: 'ds-in ds-text', rows: '3', 'aria-label': label, placeholder });
    area.value = value || '';
    area.addEventListener('change', () => onCommit(area.value));
    area.addEventListener('keydown', (e) => { if (e.key === 'Escape') area.blur(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) area.blur(); e.stopPropagation(); });
    return h('div', { class: 'ds-f area tall' }, area);
  }

  function action(label, run, { danger = false, title = '' } = {}) {
    return h('button', { class: 'bp-act' + (danger ? ' danger' : ''), title: title || label, onclick: run }, label);
  }

  // ---------- paint ----------
  function paint() {
    if (!open) return;
    const items = selected();
    const scroll = el.querySelector('.ds-body')?.scrollTop || 0;
    const component=opts.component?.();
    if (component) {
      const active=el.contains(document.activeElement) && document.activeElement.dataset.fs;
      const head=header([{name:component.title,type:'component'}]);
      const controls=propFields(component.controls,component.values,(k,v)=>{component.set(k,v);ctx.tweaksPanel?.refresh();});
      const states=component.states;
      const fields=h('div',{class:'ds-body'},section('Properties',
        ...controls, !controls.length && h('p',{class:'bp-hint'},'This component has no editable props.'),
        controls.length && h('div',{class:'cs-actions'},
          states && action(states.open()?'Collapse states':'Show all states',()=>states.expand(!states.open())),
          action('Reset properties',()=>{component.reset();ctx.tweaksPanel?.refresh();}))));
      el.replaceChildren(...[ctx.rightTabs?.('props'),head,fields].filter(Boolean));
      fields.scrollTop=scroll;
      if (active) el.querySelector('[data-fs="'+active+'"]')?.focus({preventScroll:true});
      return;
    }
    el.replaceChildren(...[ctx.rightTabs?.('props'), header(items), body(items)].filter(Boolean));
    const bodyEl = el.querySelector('.ds-body');
    if (bodyEl && scroll) bodyEl.scrollTop = scroll;
  }

  function header(items) {
    const one = items[0];
    const [kind, icon] = KIND[one?.type] || ['Canvas', I.layers];
    const title = items.length > 1 ? `${items.length} objects selected` : one?.type === 'flow' ? opts.itemTitle(one.id) : one ? titleOf(one, opts.screenTitle) : (page()?.name || 'Properties');
    const sub = items.length === 1 ? kind : items.length > 1 ? [...new Set(items.map((i) => KIND[i.type]?.[0]))].slice(0, 3).join(' · ') : 'Page';
    return h('div', { class: 'ds-layerhead' },
      h('span', { class: 'bp-head-ico', html: items.length === 1 ? icon : I.layers }),
      h('div', { class: 'ds-lh-text' }, h('b', null, title), h('span', null, sub)),
      h('button', { class: 'btn icon ghost bp-close', title: 'Close properties', 'aria-label': 'Close properties', onclick: () => setOpen(false) }, '×'));
  }

  function body(items) {
    if (!items.length) return h('div', { class: 'ds-body' }, pageSection());
    if (items.length > 1) return h('div', { class: 'ds-body' }, multiSection(items));
    return h('div', { class: 'ds-body' }, ...singleSections(items[0]));
  }

  function pageSection() {
    const p = page();
    return section('Page',
      row('Name', h('div', { class: 'ds-f' }, h('input', { class: 'ds-in', value: p?.name || '', readonly: true }))),
      row('Kind', h('div', { class: 'ds-f' }, h('input', { class: 'ds-in', value: cap(p?.kind || 'board'), readonly: true }))),
      row('Objects', h('div', { class: 'bp-counts' }, `${p?.items.filter((i) => i.type !== 'connector').length || 0} items · ${p?.items.filter((i) => i.type === 'connector').length || 0} connectors`)),
      h('p', { class: 'bp-hint' }, 'Select a screen, section, sticky note, image, shape or connector to see its properties.'));
  }

  function layerSection(item) {
    const rows = [
      row('Name', field({ label: 'Name', value: item.name || '', placeholder: item.type === 'flow' ? opts.itemTitle(item.id) : titleOf(item, opts.screenTitle),
        onCommit: (v) => v ? patch(item, { name: v }) : unset(item, 'name') })),
      row('Layer', h('div', { class: 'bp-actions' },
        h('button', { class: 'btn ghost bp-act', title: 'Bring to front', onclick: () => patch(item, { z: maxZ() + 1 }) }, 'Front'),
        h('button', { class: 'btn ghost bp-act', title: 'Send to back', onclick: () => patch(item, { z: minZ() - 1 }) }, 'Back'))),
      row('State', h('div', { class: 'bp-actions' },
        h('button', { class: 'btn ghost bp-act' + (item.locked ? ' on' : ''), 'aria-pressed': String(!!item.locked), onclick: () => patch(item, { locked: !item.locked }) }, item.locked ? 'Locked' : 'Lock'),
        h('button', { class: 'btn ghost bp-act' + (item.hidden ? ' on' : ''), 'aria-pressed': String(!!item.hidden), onclick: () => patch(item, { hidden: !item.hidden }) }, item.hidden ? 'Hidden' : 'Hide'))),
      row('', action('Delete', () => opts.deleteSelection?.(), { danger: true })),
    ];
    return section('Layer', ...rows);
  }

  const maxZ = () => Math.max(0, ...(page()?.items || []).map((i) => i.z || 0));
  const minZ = () => Math.min(0, ...(page()?.items || []).map((i) => i.z || 0));

  function geometrySection(item) {
    const rows = [];
    if (item.type === 'screen') {
      const sc = opts.screenById(item.screen);
      const d = opts.deviceOf(item.screen);
      rows.push(pair(field({ label: 'X', leadText: 'X', value: item.x, type: 'number', onCommit: (v) => patch(item, { x: Number(v) }) }),
        field({ label: 'Y', leadText: 'Y', value: item.y, type: 'number', onCommit: (v) => patch(item, { y: Number(v) }) })));
      rows.push(pair(field({ label: 'Width', leadText: 'W', value: d?.w, type: 'number', readOnly: true }), field({ label: 'Height', leadText: 'H', value: d?.h, type: 'number', readOnly: true })));
      rows.push(row('Device', h('div', { class: 'ds-f' }, h('input', { class: 'ds-in', value: d?.label || sc?.device || '', readonly: true }))));
      return section('Position & size', ...rows.map((x) => h('div', { class: 'bp-pad' }, x)));
    }
    if (item.type === 'connector') return null;
    rows.push(pair(field({ label: 'X', leadText: 'X', value: item.x, type: 'number', onCommit: (v) => patch(item, { x: Number(v) }) }),
      field({ label: 'Y', leadText: 'Y', value: item.y, type: 'number', onCommit: (v) => patch(item, { y: Number(v) }) })));
    if (item.type === 'flow') return section('Position', ...rows.map((x) => h('div', { class: 'bp-pad' }, x)));
    const w = field({ label: 'W', leadText: 'W', value: item.w, type: 'number', min: 1, onCommit: (v) => patch(item, { w: Number(v) }) });
    const hgt = item.type === 'text'
      ? field({ label: 'H', leadText: 'H', value: 'auto', readOnly: true })
      : field({ label: 'H', leadText: 'H', value: item.h, type: 'number', min: 1, onCommit: (v) => patch(item, { h: Number(v) }) });
    rows.push(pair(w, hgt));
    return section('Position & size', ...rows.map((x) => h('div', { class: 'bp-pad' }, x)));
  }

  function appearanceSection(item) {
    if (item.type === 'section') {
      return section('Appearance', swatches('Color', SECTION_COLORS, item.color || 'gray', (v) => patch(item, { color: v })));
    }
    if (item.type === 'sticky') {
      return section('Appearance', swatches('Color', SECTION_COLORS, item.color || 'yellow', (v) => patch(item, { color: v })));
    }
    if (item.type === 'text') {
      return section('Appearance',
        seg('Size', TEXT_SIZES.map((s) => [s, s.toUpperCase()]), item.size || 'm', (v) => patch(item, { size: v })),
        swatches('Color', SECTION_COLORS, item.color || 'gray', (v) => patch(item, { color: v })));
    }
    if (item.type === 'shape') {
      return section('Appearance',
        seg('Shape', SHAPES.map((s) => [s, SHAPE_NAME[s]]), item.shape, (v) => patch(item, { shape: v })),
        swatches('Fill', SECTION_COLORS, item.fill || 'gray', (v) => patch(item, { fill: v }), true),
        swatches('Stroke', SECTION_COLORS, item.stroke || 'gray', (v) => patch(item, { stroke: v }), true));
    }
    return null;
  }

  function contentSection(item) {
    if (item.type === 'component') {
      const story=ctx.components.story(item.story);
      const controls=story && !item.locked && ctx.board.editable() && !ctx.guest ? ctx.components.controls(story) : [];
      const states=opts.instanceSet?.(item.id);
      return section('Component',
      ...propFields(controls,item.args || {},(k,v)=>patch(item,{args:{...item.args,[k]:v}})),
      states && row('',action(states.open()?'Collapse states':'Show all states',()=>states.expand(!states.open()))),
      row('Source', h('span', {class:'bp-end'}, item.story)),
      !item.locked && ctx.board.editable() && !ctx.guest && row('', action('Configure instance',()=>configure(ctx,item,changes=>patch(item,changes)))));
    }
    if (item.type === 'sticky' || item.type === 'text') {
      return section('Content', row('Text', textarea('Text', item.text, (v) => v ? patch(item, { text: v }) : unset(item, 'text'))));
    }
    if (item.type === 'shape') {
      return section('Content', row('Label', textarea('Label', item.text, (v) => v ? patch(item, { text: v }) : unset(item, 'text'))));
    }
    if (item.type === 'image') {
      return section('Image',
        row('Alt text', field({ label: 'Alt text', value: item.alt || '', placeholder: 'Describe the image', onCommit: (v) => v ? patch(item, { alt: v }) : unset(item, 'alt') })),
        row('Source', h('div', { class: 'ds-f' }, h('input', { class: 'ds-in bp-mono', value: item.src || '', readonly: true }))));
    }
    if (item.type === 'flow') {
      const flow = opts.flow(item.flow);
      return section('User flow',
        row('Flow', h('span', { class: 'bp-end bp-mono' }, item.flow)),
        row('Steps', h('div', { class: 'bp-counts' }, String(flow?.steps?.length || 0))),
        h('p', { class: 'bp-hint' }, 'The steps come from flowstage.json and update with it.'),
        flow && row('', action('View in Flow', () => opts.openFlow(item.flow))));
    }
    if (item.type === 'section') {
      return section('Section',
        row('Title', field({ label: 'Title', value: item.title || '', placeholder: 'Section', onCommit: (v) => v ? patch(item, { title: v }) : unset(item, 'title') })),
        row('Note', textarea('Note', item.note, (v) => v ? patch(item, { note: v }) : unset(item, 'note'), 'Markdown note shown under the title')),
        row('Members', h('div', { class: 'bp-counts' }, `${(page()?.items || []).filter((i) => i.parent === item.id).length} objects`)),
        row('', action('Fit to contents', () => opts.fitSection?.(item.id))));
    }
    if (item.type === 'connector') {
      const nameOf = (end) => end?.item ? opts.itemTitle(end.item, true) : end ? `${Math.round(end.x)}, ${Math.round(end.y)}` : '—';
      return section('Connector',
        row('From', h('span', { class: 'bp-end' }, nameOf(item.from))),
        row('To', h('span', { class: 'bp-end' }, nameOf(item.to))),
        seg('Line', [[LINES[1], 'Elbow'], [LINES[0], 'Straight']], item.line || 'elbow', (v) => patch(item, { line: v })),
        seg('Style', LINE_STYLES.map((s) => [s, cap(s)]), item.style || 'solid', (v) => patch(item, { style: v })),
        seg('End', HEADS.map((s) => [s, s === 'arrow' ? 'Arrow' : 'None']), item.head || 'arrow', (v) => patch(item, { head: v })),
        row('Label', field({ label: 'Label', value: item.label || '', placeholder: 'Optional', onCommit: (v) => v ? patch(item, { label: v }) : unset(item, 'label') })));
    }
    return null;
  }

  function screenSection(item) {
    const sc = opts.screenById(item.screen);
    if (!sc) return null;
    const notes = textarea('Notes', sc.notes, async (v) => {
      const value = v.replace(/\s+$/, ''), previous = sc.notes;
      if (value) sc.notes = value; else delete sc.notes;
      const r = await fetch('__fs/screen-notes', { method: 'POST', body: JSON.stringify({ screen: sc.id, notes: value }) })
        .then((x) => x.json()).catch(() => ({ error: 'Could not save the note.' }));
      if (r.error) { if (previous) sc.notes = previous; else delete sc.notes; ctx.toast?.(r.error, 'error'); }
    }, 'Notes shown under the screen on the Canvas');
    return section('Screen',
      row('Screen', h('span', { class: 'bp-end bp-mono' }, sc.id)),
      row('Path', h('span', { class: 'bp-end bp-mono' }, sc.path || '—')),
      row('Notes', notes),
      row('', action('Open in Prototype', () => opts.openScreen(sc.id))));
  }

  function singleSections(item) {
    const sections = [layerSection(item), geometrySection(item), appearanceSection(item), contentSection(item), screenSection(item)];
    if (item.parent) {
      const parent = page()?.items.find((i) => i.id === item.parent);
      if (parent) sections.splice(1, 0, section('In section', row('Section', action(parent.title || parent.name || 'Section', () => opts.selectItem?.(parent.id), { title: 'Select this section' }))));
    }
    return sections.filter(Boolean);
  }

  function multiSection(items) {
    const boxes = items.filter(hasBox);
    const common = (key) => {
      const values = new Set(boxes.map((i) => i[key]));
      return values.size === 1 ? [...values][0] : '';
    };
    const applyAll = (changes) => {
      const before = opts.model();
      const next = items.map((i) => ({ ...i, ...changes }));
      const board = updateBoardItems(before, next, opts.pageId());
      if (board !== before) opts.commit(before, board);
    };
    return section('Selection',
      row('Objects', h('div', { class: 'bp-counts' }, `${items.length} selected`)),
      boxes.length ? pair(field({ label: 'X', leadText: 'X', value: common('x'), type: 'number', placeholder: 'Mixed', onCommit: (v) => applyAll({ x: Number(v) }) }),
        field({ label: 'Y', leadText: 'Y', value: common('y'), type: 'number', placeholder: 'Mixed', onCommit: (v) => applyAll({ y: Number(v) }) })) : null,
      row('State', h('div', { class: 'bp-actions' },
        action('Lock', () => applyAll({ locked: true })), action('Hide', () => applyAll({ hidden: true })),
        action('Front', () => applyAll({ z: maxZ() + 1 })), action('Back', () => applyAll({ z: minZ() - 1 })))),
      row('', action('Delete all', () => opts.deleteSelection?.(), { danger: true })),
      h('p', { class: 'bp-hint' }, 'Select one object to edit its own properties.'));
  }

  function setOpen(v) {
    open = !!v;
    host.classList.toggle('open', open);
    if (open) paint();
    opts.onOpenChange?.();
  }

  host.replaceChildren(el);
  const api = { el, setOpen, isOpen: () => open, toggle: () => setOpen(!open), update: paint, destroy() { open = false; host.classList.remove('open'); host.replaceChildren(); } };
  return api;
}
