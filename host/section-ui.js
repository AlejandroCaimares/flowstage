import { h } from './util.js';
import { SECTION_COLORS } from './section-core.js';

export const SECTION_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M2.5 5.5h11v8h-11zM2.5 2.5h5"/></svg>';

export function sectionOverlay(viewport, onColor, onFit) {
  const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((edge) =>
    h('span', { class: 'cv-section-handle', 'data-edge': edge }));
  const size = h('span', { class: 'cv-section-size', hidden: true });
  const swatches = SECTION_COLORS.map((color) => {
    const name = color[0].toUpperCase() + color.slice(1);
    return h('button', { type: 'button', class: 'cv-section-swatch', 'data-tone': color,
      'aria-label': name, title: name, onclick: () => onColor(color) });
  });
  const fit = h('button', { type: 'button', class: 'btn ghost', onclick: onFit }, 'Fit to contents');
  const toolbar = h('div', { class: 'cv-section-tools', role: 'toolbar', 'aria-label': 'Section tools' }, swatches, fit);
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
      position(overlay, box);
      for (const swatch of swatches) swatch.setAttribute('aria-pressed', String(swatch.dataset.tone === (item.color || 'gray')));
      toolbar.hidden = !!resizing;
      fit.disabled = !hasContents;
      size.hidden = !resizing;
      if (resizing) size.textContent = `${resizing.w} × ${resizing.h}`;
      const nearHeader = box.y < 132;
      toolbar.style.bottom = nearHeader ? 'auto' : '';
      toolbar.style.top = nearHeader ? '16px' : '';
      const x = Math.min(viewport.clientWidth - toolbar.offsetWidth - 8, box.x);
      toolbar.style.left = Math.max(8, x) - box.x + 'px';
    },
    draw(box) {
      preview.hidden = !box;
      if (box) position(preview, box);
    },
  };
}
