import { h } from './util.js';
import { menu } from './menu.js';
import { canvasPageHash } from './pages-core.js';
import { DIRECTION_LIMIT, KEEP_OPTIONS, pendingVariation, variationResult } from './variations-core.js';

const MORE = '<svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><circle cx="3" cy="7" r="1"/><circle cx="7" cy="7" r="1"/><circle cx="11" cy="7" r="1"/></svg>';
const SUGGESTIONS = ['Make the layout denser', 'Make the visuals bigger', 'Try stronger contrast'];
export const canMakeVariations = (ctx) => ctx.board.editable() && !ctx.present;

function variationDialog(title, content, action, run, { enabled = () => true, onKey, danger = false } = {}) {
  const cancel = h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Cancel');
  const submit = h('button', { class: 'btn ' + (danger ? 'vr-danger' : 'primary'), type: 'submit' }, action);
  const error = h('div', { class: 'vr-error', role: 'alert', hidden: true });
  function report(message) { error.textContent = message; error.hidden = false; }
  const form = h('form', null, h('h2', { id: 'vr-title' }, title), ...content, error,
    h('footer', null, cancel, submit));
  let busy = false;
  const dialog = h('dialog', { class: 'vr-dialog', 'aria-labelledby': 'vr-title',
    onclose: () => dialog.remove(), oncancel: (e) => { if (busy) e.preventDefault(); },
    onkeydown: (e) => { onKey?.(e, form); e.stopPropagation(); },
  }, form);
  function update() { submit.disabled = busy || !enabled(); }
  form.addEventListener('input', update);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !enabled()) return;
    busy = cancel.disabled = true;
    update();
    error.hidden = true;
    try {
      if (await run(report)) dialog.close();
    } catch (err) {
      report(err.message || 'Could not save the request.');
    } finally { busy = cancel.disabled = false; update(); }
  });
  document.body.append(dialog);
  update();
  dialog.showModal();
  return update;
}

export function openVariations(ctx, { screen, frame, page, board }) {
  if (!canMakeVariations(ctx) || !screen) return;
  const base = ctx.manifest.screens.find(({ id }) => id === screen.variantOf) ?? screen;
  const source = ctx.design.sourceHint(frame) || ctx.comments.all().findLast((c) =>
    c.anchor.screen === screen.id && c.context?.source)?.context.source;
  const direction = h('textarea', {
    'data-fs': 'variations-direction', 'aria-label': 'Direction', autofocus: true,
    placeholder: 'Try a denser list with bigger photos', maxlength: DIRECTION_LIMIT, rows: 4,
  });
  const count = h('div', { class: 'seg' }, ...[2, 3, 4].map((n) =>
    h('label', null, h('input', { type: 'radio', name: 'count', value: n, checked: n === 3 }), h('span', null, n))));
  const keep = Object.entries(KEEP_OPTIONS).map(([key, label]) => ({
    key, label, input: h('input', { type: 'checkbox', checked: key !== 'layout' }),
  }));
  const name = base.title || base.id;
  const update = variationDialog('Make variations', [
    h('p', { class: 'vr-intro' }, `Explore new versions of ${name} with the agent.`),
    direction,
    h('div', { class: 'vr-suggestions', 'aria-label': 'Suggested directions' }, ...SUGGESTIONS.map((text) =>
      h('button', { class: 'chip', type: 'button', onclick: () => {
        direction.value = text;
        direction.focus();
        update();
      } }, text))),
    h('div', { class: 'vr-options' },
      h('fieldset', { class: 'vr-count' }, h('legend', null, 'How many'), count),
      h('fieldset', null, h('legend', null, 'Keep'),
        ...keep.map(({ label, input }) => h('label', null, input, label)))),
  ], 'Send to agent', async (report) => {
    const id = await ctx.board.variants(board?.() ?? ctx.board.value(), {
      action: 'make-variations', page, screen: screen.id, count: Number(count.querySelector('input:checked').value), brief: direction.value,
      keep: keep.filter(({ input }) => input.checked).map(({ key }) => key), source, author: ctx.comments.author(),
    }, report);
    if (!id) return false;
    ctx.setHash(canvasPageHash(id));
    await ctx.reloadProject();
    return true;
  }, {
    enabled: () => !!direction.value.trim(),
    onKey(e, form) {
      if (e.target !== direction || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      form.requestSubmit();
    },
  });
}

/** One "Screen actions" menu per card: Make variations, plus any extra items (Compare with …) given by the caller. */
export function variationMenu(ctx, target, extra = []) {
  if (!target.screen) return null;
  const items = [...extra, ...(canMakeVariations(ctx) ? [{ value: 'variations', label: 'Make variations…', action: true }] : [])];
  if (!items.length) return null;
  const button = menu({
    class: 'vr-menu', align: 'right', title: 'Screen actions', value: null, items,
    onPick: (value, item) => { button.focus(); if (value === 'variations') openVariations(ctx, target); else item?.run?.(); },
  });
  button.setAttribute('aria-label', 'Screen actions');
  button.dataset.fs = 'screen-actions';
  button.replaceChildren(h('span', { html: MORE }));
  button.addEventListener('click', (e) => e.stopPropagation());
  return button;
}

export function confirmVariationCancellation(ctx, task, board) {
  if (!canMakeVariations(ctx) || !pendingVariation(task)) return;
  variationDialog('Cancel this request?', [
    h('p', { class: 'vr-intro' }, `The ${task.context.variants.length} variations, their page, and the task will be removed. Any app edits already made will stay in the code.`),
  ], 'Cancel request', async (report) => {
    const id = await ctx.board.variants(board(), {
      action: 'cancel-variations', page: task.context.page, request: task.id,
    }, report);
    if (!id) return false;
    ctx.setHash(canvasPageHash(id));
    await ctx.reloadProject();
    return true;
  }, { danger: true });
}

export function paintVariationCard(ctx, entry, task, board) {
  const { el, screen } = entry;
  let status = el.querySelector('.vr-status');
  const pending = pendingVariation(task);
  const summary = variationResult(task, screen.id);
  const key = JSON.stringify([task?.id, pending, summary, ctx.guest, ctx.static]);
  if (status?.dataset.key === key) return;
  el.classList.toggle('vr-waiting', pending);
  if (!pending && !summary) { status?.remove(); return; }
  if (!status) {
    status = h('div', { class: 'vr-status' });
    el.querySelector('.cv-frame').after(status);
  }
  status.dataset.key = key;
  if (task.anchor.screen === screen.id) status.dataset.cmThread = task.id;
  else delete status.dataset.cmThread;
  status.classList.toggle('vr-result', !pending);
  status.replaceChildren(
    pending ? h('span', { role: 'status' }, 'Waiting for the agent')
      : h('div', { role: 'status' }, h('b', null, `v${screen.variant}`), ' ', summary),
    pending && canMakeVariations(ctx) ? h('button', {
      class: 'vr-cancel', 'data-fs': 'cancel-variations',
      onclick: (e) => {
        e.stopPropagation();
        confirmVariationCancellation(ctx, ctx.comments.all().find(({ id }) => id === task.id), board);
      },
    }, 'Cancel request') : '',
  );
}
