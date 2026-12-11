import { h } from './util.js';
import { confirmVariationCancellation } from './variations.js';
import { pendingVariation } from './variations-core.js';
import { closeMenu, menu } from './menu.js';
import { updateBoardItems } from './board-core.js';
import { newId } from './comments-core.js';
import { addPage, deletePage, duplicatePage, renamePage, reorderPage, setIterationStatus } from './pages-core.js';
import { promoteTaskText, promotionKey, promotionPlan } from './variants-core.js';

const PLUS = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M7 3v8M3 7h8"/></svg>';
const MORE = '<svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><circle cx="3" cy="7" r="1"/><circle cx="7" cy="7" r="1"/><circle cx="11" cy="7" r="1"/></svg>';
const STATUS = { exploring: 'Exploring', final: 'Final', dropped: 'Dropped' };

export function confirmPageAction(title, copy, action, run) {
  const close = () => dialog.close();
  const dialog = h('dialog', { class: 'cv-page-dialog', 'aria-label': title, onclose: () => dialog.remove() },
    h('h2', null, title), h('p', null, copy),
    h('div', { class: 'cv-page-dialog-actions' },
      h('button', { class: 'btn', autofocus: true, onclick: close }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => { close(); run(); } }, action)));
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function confirmMarkFinal(ctx, page) {
  return confirmPageAction('Mark this iteration final?',
    `“${page.name}” will be final. Other open iterations of the same page will be dropped.`, 'Mark final', () => {
      const before = ctx.board.value();
      const live = before?.pages.find((candidate) => candidate.id === page.id);
      if (live) ctx.board.commit(before, setIterationStatus(before, live, 'final'));
    });
}

export function createPages(ctx, opts) {
  const panel = h('section', { class: 'cv-pages', 'aria-label': 'Pages' });
  const switcher = h('span', { class: 'cv-page-nav' });
  let key, editing, dialog, busy = false;
  const editable = () => ctx.board.editable() && !ctx.present && !busy;
  const getPage = (id) => opts.model()?.pages.find((p) => p.id === id);
  const tasksFor = (page, plan) => ctx.comments.all().filter((c) => c.context?.kind === 'promote-iteration' &&
    c.context.page === page.id && c.context.versions === promotionKey(plan));
  const commit = (before, next) => ctx.board.commit(before, next);

  function confirm(title, copy, action, run) {
    dialog = confirmPageAction(title, copy, action, run);
  }

  function rename(page, button) {
    if (!editable() || editing) return;
    const input = h('input', { class: 'fs-input cv-page-name', 'aria-label': 'Page name', value: page.name });
    button.replaceWith(input);
    editing = input;
    const finish = (save) => {
      if (!editing) return;
      editing = null;
      if (save) {
        const before = opts.model();
        commit(before, renamePage(before, page.id, input.value));
      }
      key = null;
      paint();
      [...panel.querySelectorAll('.cv-page-row')].find((row) => row.dataset.page === page.id)?.querySelector('.cv-page-name')?.focus();
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); finish(e.key === 'Enter'); }
    });
    input.focus();
    input.select();
  }

  async function writeVariants(action, page, selected) {
    if (!editable()) return;
    const before = opts.model();
    busy = true;
    paint();
    try {
      const unplaced = action === 'duplicate' ? opts.unplaced(before, page) : [];
      const id = await ctx.board.variants(before, {
        action, page: page.id, ...(selected && { selected }), ...(unplaced.length && { unplaced }),
      });
      if (!id) return;
      opts.link(id, action === 'duplicate');
      await ctx.reloadProject();
    } finally {
      busy = false;
      paint();
    }
  }

  function duplicateIteration(page = getPage(opts.active()), selection = true) {
    if (!page || !editable()) return;
    const screens = opts.items(page).filter((i) => i.type === 'screen');
    if (!screens.length) { ctx.toast('Add a screen to the page before making an iteration.'); return; }
    const selected = selection ? opts.selected() : new Set();
    const picked = screens.filter((i) => selected.has(i.id));
    void writeVariants('duplicate', page, picked.length ? picked.map((i) => i.id) : null);
  }

  async function promote(page, plan) {
    if (!editable() || tasksFor(page, plan).length) return;
    const author = ctx.comments.author() || null;
    const at = new Date().toISOString();
    const comment = {
      id: newId(), anchor: { view: 'canvas', page: page.id, screen: plan.final[0].id },
      author, created: at, text: promoteTaskText(page, plan),
      context: { kind: 'promote-iteration', page: page.id, versions: promotionKey(plan) },
      task: { to: 'agent' },
    };
    busy = true;
    try {
      const ok = await ctx.comments.apply([{ op: 'add', comment }, { op: 'send', id: comment.id, to: 'agent', by: author, at }]);
      if (ok) ctx.comments.sentToast(1, 'Promotion sent to the agent', ctx.mp?.listening?.() || []);
    } finally { busy = false; paint(); }
  }

  function pageActions(board, page, button, at) {
    const actions = [];
    const add = (label, run) => actions.push({ value: actions.length, action: true, label, run });
    add('Rename', () => rename(page, button));
    add('Duplicate', () => {
      const before = opts.model();
      const source = getPage(page.id);
      if (!source) return;
      const extras = opts.unplaced(before, source);
      const withPlacements = extras.length ? updateBoardItems(before, extras, source.id) : before;
      const copy = duplicatePage(withPlacements, source, { items: [...source.items, ...extras] });
      commit(before, copy.board);
      opts.open(copy.page.id);
    });
    if (opts.items(page, board).some((i) => i.type === 'screen')) add('Duplicate as iteration', () => duplicateIteration(getPage(page.id), false));
    const group = board.pages.filter((p) => !!p.archived === !!page.archived);
    const index = group.indexOf(page);
    const move = (target, after) => {
      const before = opts.model();
      commit(before, reorderPage(before, page.id, target.id, after));
    };
    if (index > 0) add('Move up', () => move(group[index - 1], false));
    if (index + 1 < group.length) add('Move down', () => move(group[index + 1], true));
    const request = ctx.comments.all().find((c) => c.id === page.iteration?.request && pendingVariation(c));
    if (page.iteration && !page.iteration.promoted && !page.archived && !request) {
      const status = (value) => {
        const before = opts.model();
        const live = getPage(page.id);
        if (live) commit(before, setIterationStatus(before, live, value));
      };
      if (page.iteration.status !== 'final') add('Mark final', () => { dialog = confirmMarkFinal(ctx, page); });
      if (page.iteration.status !== 'dropped') add('Mark dropped', () => status('dropped'));
      if (page.iteration.status === 'final') {
        const plan = promotionPlan(board, page, ctx.manifest.screens || []);
        const task = tasksFor(page, plan).at(-1);
        if (task) {
          add('View promotion task', () => ctx.comments.openThread(task.id, at));
          if (task.resolved && task.task?.status === 'done') add('Clean up variants', () => confirm('Clean up variants?',
            'The final page will show the base screens. Dropped pages will move to Archive, and their layouts will be kept.',
            'Clean up variants', () => writeVariants('cleanup', page)));
        } else if (plan.final.length) add('Promote to base…', () => confirm('Promote to base?',
          'The agent will make this version the default and remove code for dropped versions. You can review the changes before cleaning up.',
          'Send to agent', () => promote(page, plan)));
      }
    }
    if (request) add('Cancel request…', () => confirmVariationCancellation(ctx, request, opts.model));
    else if (board.pages.length > 1) add('Delete…', () => {
      const count = getPage(page.id)?.items.length ?? 0;
      confirm('Delete this page?', `“${page.name}” and its ${count} board ${count === 1 ? 'item' : 'items'} will be removed.`, 'Delete page', () => {
        const before = opts.model();
        commit(before, deletePage(before, page.id));
      });
    });
    return actions;
  }

  function dragPage(row, page) {
    let gesture, moved = false;
    function clearTarget() {
      if (gesture?.target) delete gesture.target.dataset.drop;
    }
    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !editable() || e.target.closest('.cv-page-more, input')) return;
      moved = false;
      gesture = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
      e.target.setPointerCapture(e.pointerId);
    });
    row.addEventListener('pointermove', (e) => {
      if (gesture?.pointer !== e.pointerId) return;
      if (!moved && Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) < 5) return;
      moved = true;
      clearTarget();
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.cv-page-row');
      const target = getPage(hit?.dataset.page);
      gesture.target = target && target.id !== page.id && !!target.archived === !!page.archived ? hit : null;
      if (!gesture.target) return;
      gesture.after = e.clientY > hit.getBoundingClientRect().top + hit.offsetHeight / 2;
      hit.dataset.drop = gesture.after ? 'after' : 'before';
    });
    function finish(e) {
      if (gesture?.pointer !== e.pointerId) return;
      const { target, after } = gesture;
      clearTarget();
      gesture = null;
      if (target && e.type === 'pointerup' && editable()) {
        const before = opts.model();
        commit(before, reorderPage(before, page.id, target.dataset.page, after));
      }
    }
    row.addEventListener('pointerup', finish);
    row.addEventListener('lostpointercapture', finish);
    row.addEventListener('click', (e) => {
      if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
    }, true);
  }

  function row(board, page) {
    const current = page.id === opts.active();
    const status = STATUS[page.iteration?.status];
    const button = h('button', { class: 'cv-page-name', 'aria-current': current ? 'page' : null, title: page.name,
      onclick: () => opts.open(page.id), ondblclick: () => {
        const live = [...panel.querySelectorAll('.cv-page-row')].find((r) => r.dataset.page === page.id)?.querySelector('.cv-page-name');
        if (live) rename(getPage(page.id) || page, live);
      } }, page.name);
    const row = h('div', { class: 'cv-page-row' + (current ? ' on' : ''), 'data-page': page.id },
      button, status ? h('span', { class: 'chip' }, status) : null);
    if (editable()) {
      const more = menu({ title: `Actions for ${page.name}`, class: 'ds-ib cv-page-more', items: pageActions(board, page, button, row),
        onPick: (_, item) => { if (editable()) item.run(); } });
      more.replaceChildren(h('span', { html: MORE }));
      more.setAttribute('aria-label', `Actions for ${page.name}`);
      row.append(more);
      dragPage(row, page);
    }
    return row;
  }

  function paint() {
    const board = opts.model();
    if (!board || editing) return;
    const pages = [...board.pages.filter((p) => !p.archived), ...board.pages.filter((p) => p.archived)];
    const active = opts.active();
    const nextKey = JSON.stringify([pages.map(({ id, name, archived, iteration }) => [id, name, archived, iteration]),
      board.pages.map((page) => opts.items(page, board).filter((i) => i.type === 'screen').map((i) => i.screen)),
      active, editable(), ctx.comments.all().filter((c) => c.context?.kind === 'promote-iteration').map((c) => [c.id, c.resolved, c.task?.status])]);
    if (key === nextKey) return;
    key = nextKey;
    if (panel.querySelector('[aria-expanded="true"]') || switcher.querySelector('[aria-expanded="true"]')) closeMenu();
    const add = editable() ? h('button', { class: 'ds-ib', title: 'Add page', 'aria-label': 'Add page', html: PLUS, onclick: () => {
      const before = opts.model();
      const next = addPage(before);
      commit(before, next.board);
      opts.open(next.page.id);
    } }) : null;
    const list = h('div', { class: 'cv-page-list' });
    let archive = false;
    for (const page of pages) {
      if (page.archived && !archive) {
        archive = true;
        list.append(h('div', { class: 'ly-group' }, 'Archive'));
      }
      list.append(row(board, page));
    }
    const top = panel.querySelector('.cv-page-list')?.scrollTop || 0;
    panel.replaceChildren(h('header', null, h('b', null, 'Pages'), h('div', { class: 'grow' }), add), list);
    list.scrollTop = top;
    const pick = menu({ title: 'Switch page', class: 'cv-page-switcher', value: active,
      items: pages.map((p) => ({ value: p.id, label: p.name, group: p.archived ? 'Archive' : undefined, detail: STATUS[p.iteration?.status] })),
      onPick: opts.open });
    pick.setAttribute('aria-label', 'Switch page');
    switcher.replaceChildren(pick);
  }

  return { panel, switcher, paint, duplicateIteration, close() {
    if (panel.querySelector('[aria-expanded="true"]') || switcher.querySelector('[aria-expanded="true"]')) closeMenu();
    dialog?.close();
  } };
}
