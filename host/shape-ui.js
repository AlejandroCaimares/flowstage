// Shapes and connectors: drawing them, and the small floating bar for a selected connector.
import { esc, h, md } from './util.js';
import { HEADS, LINES, LINE_STYLES, connectorEnds, midpoint, pathData, routeConnector, CONNECTOR_DEFAULTS } from './connector-core.js';

export const SHAPE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><rect x="2.5" y="2.5" width="7" height="7" rx="1"/><circle cx="10.5" cy="10.5" r="3"/></svg>';
export const CONNECTOR_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12.5h4v-9h7"/><path d="m11 1.5 2.5 2-2.5 2"/></svg>';

const NS = 'http://www.w3.org/2000/svg';
const OUTLINES = {
  rect: '<rect x="1" y="1" width="98" height="98" rx="6" ry="6"/>',
  ellipse: '<ellipse cx="50" cy="50" rx="49" ry="49"/>',
  diamond: '<polygon points="50,1 99,50 50,99 1,50"/>',
};

/** A shape item's inside: the outline as SVG (scales with the box) and its text. */
export function paintShape(el, item) {
  el.dataset.shape = item.shape;
  el.dataset.fill = item.fill || 'none';
  el.dataset.stroke = item.stroke || 'gray';
  el.replaceChildren(
    h('div', { class: 'cv-shape-outline', html: `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${OUTLINES[item.shape] || OUTLINES.rect}</svg>` }),
    h('div', { class: 'cv-annotation-text cv-shape-text', html: md(item.text || '') }));
}

/** Draw every connector into the layer. boxOf(id) gives an item's live box. */
export function drawConnectors(layer, connectors, boxOf, selected) {
  const parts = [`<defs><marker id="cv-con-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="cv-con-head"/></marker><marker id="cv-con-head-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="cv-con-head-sel"/></marker></defs>`];
  const mids = new Map();
  for (const c of connectors) {
    if (c.hidden) continue;
    const ends = connectorEnds(c, boxOf);
    if (!ends) continue;
    const opts = { ...CONNECTOR_DEFAULTS, ...c };
    const points = routeConnector(ends.from, ends.to, opts.line);
    const d = pathData(points);
    const sel = selected === c.id;
    const mid = midpoint(points);
    mids.set(c.id, mid);
    const head = opts.head === 'arrow' ? ` marker-end="url(#${sel ? 'cv-con-head-sel' : 'cv-con-head'})"` : '';
    parts.push(`<g class="cv-con${sel ? ' sel' : ''}${opts.style === 'dashed' ? ' dashed' : ''}" data-connector="${esc(c.id)}">`
      + `<path class="cv-con-hit" d="${d}"/><path class="cv-con-line" d="${d}"${head}/>`
      + (c.label ? `<foreignObject x="${Math.round(mid.x - 120)}" y="${Math.round(mid.y - 16)}" width="240" height="32"><div xmlns="http://www.w3.org/1999/xhtml" class="cv-con-label"><span>${esc(c.label)}</span></div></foreignObject>` : '')
      + '</g>');
  }
  layer.innerHTML = parts.join('');
  return mids;
}

/** The preview line while a connector is being drawn. */
export function previewConnector(layer, from, to) {
  layer.querySelector('.cv-con-draft')?.remove();
  if (!from) return;
  const g = document.createElementNS(NS, 'path');
  g.setAttribute('class', 'cv-con-draft');
  g.setAttribute('d', pathData(routeConnector(from, to, 'straight')));
  layer.append(g);
}

const LABELS = { straight: 'Straight', elbow: 'Elbow', solid: 'Solid', dashed: 'Dashed', arrow: 'Arrow', none: 'No head' };

/** A small bar over a selected connector: line, style, head and Label. */
export function connectorToolbar(viewport, onChange, onLabel) {
  const group = (key, values) => h('div', { class: 'seg', role: 'group', 'aria-label': key },
    values.map((value) => h('button', { type: 'button', 'data-key': key, 'data-value': value, onclick: () => onChange({ [key]: value }) }, LABELS[value])));
  const label = h('button', { type: 'button', class: 'btn ghost', onclick: () => onLabel() }, 'Label');
  const bar = h('div', { class: 'cv-con-tools', role: 'toolbar', 'aria-label': 'Connector tools', hidden: true },
    group('line', LINES), group('style', LINE_STYLES), group('head', HEADS), label);
  bar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  viewport.append(bar);
  return {
    update(at, item) {
      bar.hidden = !at;
      if (!at) return;
      const opts = { ...CONNECTOR_DEFAULTS, ...item };
      for (const b of bar.querySelectorAll('[data-key]')) {
        const on = opts[b.dataset.key] === b.dataset.value;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const x = Math.max(8, Math.min(viewport.clientWidth - bar.offsetWidth - 8, at.x - bar.offsetWidth / 2));
      const y = at.y - bar.offsetHeight - 22 >= 60 ? at.y - bar.offsetHeight - 22 : at.y + 22;
      Object.assign(bar.style, { left: x + 'px', top: y + 'px' });
    },
  };
}
