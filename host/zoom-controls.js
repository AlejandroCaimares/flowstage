// Shared zoom bar for stages, boards and grids. The percentage also resets the view.
import { h } from './util.js';

/** One bar button with the toolbar's hover tooltip (data-tb = the name, data-tbk = the key). */
function barButton({ name, key = '', cls = 'btn icon ghost', onclick, html, text }) {
  return h('button', { type: 'button', class: cls, 'data-tb': name, 'data-fs': name.toLowerCase().replaceAll(' ', '-'), 'data-tbk': key, 'aria-label': key ? `${name} (${key})` : name,
    onclick, ...(html != null && { html }) }, text ?? null);
}

export function zoomControls({ out, inn, fit, fitKey = 'F' }) {
  const label = barButton({ name: 'Fit to view', cls: 'btn ghost zl', onclick: fit });
  const el = h('div', { class: 'cv-tools zoom-bar', role: 'group', 'aria-label': 'Zoom' },
    barButton({ name: 'Zoom out', key: '-', onclick: out, text: '−' }),
    label,
    barButton({ name: 'Zoom in', key: '+', onclick: inn, text: '+' }),
    h('span', { class: 'sep' }),
    barButton({ name: 'Fit', key: fitKey, onclick: fit,
      html: '<svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"><path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4"/></svg>' }));
  return { el, label };
}
