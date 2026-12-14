// The zoom controls every tab shares: − 100% + Fit. Canvas, the state grid, Design (on Prototype and Flow) and the Tokens, Components
// and Docs boards all build theirs here, so they look and behave the same: same buttons, same hover tooltips (name and key), same
// click on the percentage to fit. Put the returned elements in a `.cv-tools` bar.
import { h } from './util.js';

/** One bar button with the toolbar's hover tooltip (data-tb = the name, data-tbk = the key). */
export function barButton({ name, key = '', cls = 'btn icon ghost', onclick, html, text, pressed }) {
  return h('button', { type: 'button', class: cls, 'data-tb': name, 'data-tbk': key, 'aria-label': key ? `${name} (${key})` : name,
    ...(pressed != null && { 'aria-pressed': String(!!pressed) }), onclick, ...(html != null && { html }) }, text ?? null);
}

/**
 * out(), inn(), fit(): what the three buttons do. fitKey: the key shown in Fit's tooltip.
 * Returns { els: [out, label, in, fit], label } — set label.textContent to the zoom, "100%".
 */
export function zoomControls({ out, inn, fit, fitKey = 'F' }) {
  const label = h('span', { class: 'zl', title: 'Fit', onclick: fit });
  return {
    label,
    els: [
      barButton({ name: 'Zoom out', key: '-', onclick: out, text: '−' }),
      label,
      barButton({ name: 'Zoom in', key: '+', onclick: inn, text: '+' }),
      barButton({ name: 'Fit', key: fitKey, cls: 'btn ghost', onclick: fit, text: 'Fit' }),
    ],
  };
}
