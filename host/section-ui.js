import { h } from './util.js';
import { TEXT_SIZES } from './annotation-core.js';
import { SECTION_COLORS } from './section-core.js';

export const SECTION_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M2.5 5.5h11v8h-11zM2.5 2.5h5"/></svg>';

const SHAPE_KINDS = { rect: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond' };

export function sectionOverlay(viewport, onColor, onFit, onSize, onShape = () => {}, onComponents = () => {}, onExport = null, onHotspot = () => {}) {
  const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((edge) =>
    h('span', { class: 'cv-section-handle', 'data-edge': edge }));
  const size = h('span', { class: 'cv-section-size', hidden: true });
  const swatches = SECTION_COLORS.map((color) => {
    const name = color[0].toUpperCase() + color.slice(1);
    return h('button', { type: 'button', class: 'cv-section-swatch', 'data-tone': color,
      'aria-label': name, title: name, 'data-fs': 'board-color-' + color, onclick: () => onColor(color) });
  });
  const fit = h('button', { type: 'button', class: 'btn ghost', title: 'Fit to contents', 'aria-label': 'Fit section to contents', onclick: onFit }, 'Fit');
  const sizes = TEXT_SIZES.map((size) => h('button', { type: 'button', class: 'btn ghost cv-text-size',
    'aria-label': `Text size ${size.toUpperCase()}`, 'data-fs': 'board-text-size-' + size, onclick: () => onSize(size) }, size.toUpperCase()));
  const kinds = Object.entries(SHAPE_KINDS).map(([kind, name]) => h('button', { type: 'button', class: 'btn ghost cv-shape-kind',
    'data-kind': kind, 'aria-label': name, title: name, onclick: () => onShape(kind) }, name));
  const noFill = h('button', { type: 'button', class: 'btn ghost cv-shape-nofill', 'aria-label': 'No fill', title: 'No fill', onclick: () => onColor('none') }, 'No fill');
  const components = h('button', { type: 'button', class: 'btn ghost cv-section-components', 'data-fs': 'board-components',
    title: 'Components used by this section’s screens', onclick: () => onComponents(current, components) }, 'Components');
  const exports = onExport ? ['png', 'pdf'].map((format) => h('button', {
    type: 'button', class: 'btn ghost', 'data-fs': 'board-export-' + format,
    onclick: () => onExport(current, format),
  }, 'Export as ' + format.toUpperCase())) : [];
  const addHotspot = h('button', { type: 'button', class: 'btn ghost', 'data-fs': 'add-image-hotspot',
    onclick: () => onHotspot(current, true) }, 'Add hotspot');
  const manageHotspots = h('button', { type: 'button', class: 'btn ghost', 'data-fs': 'manage-image-hotspots',
    onclick: () => onHotspot(current, false) }, 'Manage hotspots');
  let current = null;
  const toolbar = h('div', { class: 'cv-section-tools', role: 'toolbar', 'aria-label': 'Section tools' }, kinds, sizes, swatches, noFill, fit, components, ...exports, addHotspot, manageHotspots);
  toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  const overlay = h('div', { class: 'cv-section-overlay', hidden: true }, handles, size, toolbar);
  const preview = h('div', { class: 'cv-section-draft', hidden: true });
  viewport.append(overlay, preview);
  function position(el, box) {
    Object.assign(el.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
  }
  return {
    update(box, item, resizing, hasContents) {
      overlay.hidden = !box;
      if (!box) return;
      current = item;
      position(overlay, box);
      const isImage = item.type === 'image';
      addHotspot.hidden = !isImage;
      manageHotspots.hidden = !isImage || !item.hotspots?.length;
      for (const button of swatches) button.hidden = isImage;
      const isText = item.type === 'text', isShape = item.type === 'shape';
      overlay.dataset.type = item.type;
      for (const handle of handles) handle.hidden = isText && !['e', 'w'].includes(handle.dataset.edge);
      const tone = isShape ? item.fill : item.color || (item.type === 'section' ? 'gray' : item.type === 'sticky' ? 'yellow' : '');
      for (const swatch of swatches) { swatch.hidden = item.type === 'image'; swatch.setAttribute('aria-pressed', String(swatch.dataset.tone === tone)); }
      for (const kind of kinds) { kind.hidden = !isShape; kind.setAttribute('aria-pressed', String(kind.dataset.kind === item.shape)); }
      noFill.hidden = !isShape;
      noFill.setAttribute('aria-pressed', String(isShape && (item.fill || 'none') === 'none'));
      sizes.forEach((button, index) => {
        button.hidden = !isText;
        button.setAttribute('aria-pressed', String(TEXT_SIZES[index] === item.size));
      });
      fit.hidden = item.type !== 'section';
      components.hidden = item.type !== 'section';
      for (const button of exports) button.hidden = item.type !== 'section';
      fit.disabled = !hasContents;
      toolbar.setAttribute('aria-label', { component: 'Component tools', section: 'Section tools', sticky: 'Sticky tools', text: 'Text tools', image: 'Image tools', shape: 'Shape tools' }[item.type]);
      toolbar.hidden = !!resizing || item.type === 'component';
      size.hidden = !resizing;
      if (resizing) size.textContent = isText ? `${resizing.w} px` : `${resizing.w} × ${resizing.h}`;
      const section = item.type === 'section';
      const gap = section ? 37 : 12;
      const above = box.y - gap - toolbar.offsetHeight >= 68;
      toolbar.style.bottom = above ? `calc(100% + ${gap}px)` : 'auto';
      toolbar.style.top = above ? '' : section ? Math.max(16, 68 - box.y) + 'px' : `calc(100% + ${gap}px)`;
      const x = Math.min(viewport.clientWidth - toolbar.offsetWidth - 8, box.x);
      toolbar.style.left = Math.max(8, x) - box.x + 'px';
    },
    draw(box) {
      preview.hidden = !box;
      if (box) position(preview, box);
    },
  };
}
