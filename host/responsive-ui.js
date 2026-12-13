import { h } from './util.js';
import { makeId, openPage, updateBoardItems } from './board-core.js';
import { RESPONSIVE_PRESETS, responsiveDevice, responsiveDrafts } from './responsive-core.js';

export function openResponsiveSet(ctx, { screen, model, pageId, origin, focus }) {
  const choices = RESPONSIVE_PRESETS.map(([id, label]) => {
    const input = h('input', { type: 'checkbox', value: id, checked: true, 'data-fs': 'responsive-' + label.toLowerCase() });
    return { input, label: h('label', null, input, `${label} · ${responsiveDevice(id).w} px`) };
  });
  const custom = h('input', { type: 'text', placeholder: '600, 1024', 'data-fs': 'responsive-custom' });
  const error = h('p', { role: 'alert', class: 'cv-branch-error', hidden: true });
  const dialog = h('dialog', { class: 'cv-page-dialog', 'aria-label': 'Responsive set', onclose: () => dialog.remove() });
  const form = h('form', { class: 'cv-responsive-form', onsubmit: (event) => {
    event.preventDefault();
    const before = model();
    if (!ctx.board.editable() || !before.pages.some((p) => p.id === pageId)) { dialog.close(); return; }
    try {
      const widths = custom.value.trim() ? custom.value.trim().split(/[,\s]+/).map((value) => ({ width: /^\d+$/.test(value) ? Number(value) : NaN })) : [];
      const devices = [...choices.filter(({ input }) => input.checked).map(({ input }) => input.value), ...widths];
      const taken = new Set(before.pages.flatMap((p) => p.items.map((i) => i.id)));
      const allocate = (prefix, label) => { const id = makeId(taken, prefix, label); taken.add(id); return id; };
      const page = openPage(before, pageId);
      const point = origin(page);
      const { section, screens } = responsiveDrafts(screen.id, screen.title || screen.id, devices, point, allocate);
      ctx.board.commit(before, updateBoardItems(before, [section, ...screens], pageId));
      dialog.close();
      focus(section.id);
    } catch (problem) { error.textContent = problem.message; error.hidden = false; }
  } },
  h('h2', null, 'Responsive set'), h('fieldset', null, h('legend', null, 'Devices'), ...choices.map(({ label }) => label)),
  h('label', null, 'Custom widths in px', custom), error,
  h('div', { class: 'cv-page-dialog-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Cancel'),
    h('button', { class: 'btn primary', type: 'submit', 'data-fs': 'add-responsive-set' }, 'Add set')));
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
