import { insertStarterKit, STARTER_KITS } from './starter-kit-core.js';
import { downloadBoardImage, imageExportActions } from './export-image.js';
import { openFindScreens } from './find-screens.js';
import { h } from './util.js';
import { contextMenu } from './context-menu.js';
import { confirmVariationCancellation } from './variations.js';
import { pendingVariation } from './variations-core.js';
import { closeMenu, menu } from './menu.js';
import { updateBoardItems } from './board-core.js';
import { newId } from './comments-core.js';
import { addPage, deletePage, hasKind, duplicatePage, renamePage, reorderPage, setIterationStatus } from './pages-core.js';
import { promoteTaskText, promotionKey, promotionPlan } from './variants-core.js';

const PLUS = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M7 3v8M3 7h8"/></svg>';
const MORE = '<svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><circle cx="3" cy="7" r="1"/><circle cx="7" cy="7" r="1"/><circle cx="11" cy="7" r="1"/></svg>';
const KIND_ICONS = {
  code: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/></svg>',
  board: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="2.5" y="3.5" width="11" height="9" rx="1.6"/><path d="M2.5 6h11" stroke-linecap="round"/></svg>',
  tokens: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M8 2.2 13.8 8 8 13.8 2.2 8z"/><path d="M8 5.4 10.6 8 8 10.6 5.4 8z"/></svg>',
  components: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="2.3" y="2.3" width="4.6" height="4.6" rx="1"/><rect x="9.1" y="2.3" width="4.6" height="4.6" rx="1"/><rect x="2.3" y="9.1" width="4.6" height="4.6" rx="1"/><path d="M11.4 9.1v4.6M9.1 11.4h4.6" stroke-linecap="round"/></svg>',
  docs: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M4 2.5h5.2L12 5.3V13a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z"/><path d="M9 2.5v3h3M5.8 8h4.4M5.8 10.4h4.4" stroke-linecap="round"/></svg>',
};
const kindLabel = (kind, text) => h('span', { class: 'fs-kind' }, h('span', { class: 'fs-kind-ico', html: KIND_ICONS[kind] }), text);
const STATUS = { exploring: 'Exploring', final: 'Final', dropped: 'Dropped' };
const BRANCH = () => h('span', { class: 'cv-branch-ico', 'aria-hidden': 'true', html: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="4" cy="3.5" r="1.8"/><circle cx="4" cy="12.5" r="1.8"/><circle cx="12" cy="5.5" r="1.8"/><path d="M4 5.3v5.4M12 7.3c0 3-5 2.4-7.4 4"/></svg>' });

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

/** A dialog with any content and one primary action; run(close) returns false to keep it open. */
function branchDialog(title, body, action, run, danger = false) {
  const error = h('p', { class: 'cv-branch-error', role: 'alert', hidden: true });
  const primary = h('button', { class: 'btn ' + (danger ? 'vr-danger' : 'primary') }, action);
  const dialog = h('dialog', { class: 'cv-page-dialog cv-branch-dialog', 'aria-label': title, onclose: () => dialog.remove() },
    h('h2', null, title), ...body, error,
    h('div', { class: 'cv-page-dialog-actions' }, h('button', { class: 'btn', autofocus: true, onclick: () => dialog.close() }, 'Cancel'), primary));
  primary.addEventListener('click', async () => {
    primary.disabled = true;
    error.hidden = true;
    try { const msg = await run(); if (typeof msg === 'string') { error.textContent = msg; error.hidden = false; } else dialog.close(); }
    finally { primary.disabled = false; }
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
const postBranch = (body) => fetch('__fs/branch', { method: 'POST', body: JSON.stringify(body) })
  .then(async (r) => ({ ok: r.ok, status: r.status, ...(await r.json().catch(() => ({ error: 'No answer from Flowstage.' }))) }))
  .catch(() => ({ ok: false, error: 'No answer from Flowstage.' }));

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
    if (!ctx.static && !ctx.guest && (page.kind ?? 'board') === 'board') {
      actions.push(...imageExportActions((format) => downloadBoardImage(ctx, { page: page.id, format })));
    }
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
    if ((page.kind ?? 'board') === 'board' && opts.items(page, board).some((i) => i.type === 'screen')) add('Duplicate as iteration', () => duplicateIteration(getPage(page.id), false));
    const group = board.pages.filter((p) => !!p.archived === !!page.archived);
    const index = group.indexOf(page);
    const move = (target, after) => {
      const before = opts.model();
      commit(before, reorderPage(before, page.id, target.id, after));
    };
    if (index > 0) add('Move up', () => move(group[index - 1], false));
    if (index + 1 < group.length) add('Move down', () => move(group[index + 1], true));
    const request = ctx.comments.all().find((c) => c.id === page.iteration?.request && pendingVariation(c));
    // Branch-backed iteration (B5): the page's screens come from a git branch of the project.
    if (page.branch && !ctx.static) {
      add('Make final (merge branch)…', () => branchMerge(page));
      add('Drop branch…', () => branchDrop(page));
    } else if (page.iteration && !page.iteration.promoted && !page.archived && !request && !ctx.static) {
      add('Back with a branch…', () => branchCreate(page));
    }
    if (page.iteration && !page.branch && !page.iteration.promoted && !page.archived && !request) {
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

  function setBranch(pageId, branch, status) {
    const before = opts.model();
    let next = { ...before, pages: before.pages.map((p) => {
      if (p.id !== pageId) return p;
      const { branch: _old, ...rest } = p;
      return branch ? { ...rest, branch } : rest;
    }) };
    const live = next.pages.find((p) => p.id === pageId);
    if (status && live?.iteration) next = setIterationStatus(next, live, status);
    commit(before, next);
  }
  function branchCreate(page) {
    dialog = branchDialog('Back this iteration with a branch?', [
      h('p', null, `Flowstage makes a branch of the project from its last commit, in a separate folder, and this page shows the app from that branch. Edit there (or ask the agent); the original screens stay as they are.`),
      h('p', { class: 'muted' }, 'Uncommitted changes must be committed first. Nothing is pushed.'),
    ], 'Create branch', async () => {
      const taken = opts.model().pages.map((p) => p.branch?.slug).filter(Boolean);
      const r = await postBranch({ action: 'create', name: page.name, taken });
      if (!r.ok) return r.error;
      setBranch(page.id, { slug: r.slug });
      opts.open(page.id);
      await opts.refreshBranches?.();
      ctx.toast(`${r.branch} is ready in ${r.path}`, 'info', 6000);
    });
  }
  async function branchMerge(page) {
    const slug = page.branch.slug;
    const d = await postBranch({ action: 'diff', slug });
    if (!d.ok) { ctx.toast(d.error, 'error'); return; }
    const changes = d.stat ? h('pre', { class: 'cv-branch-stat' }, d.stat) : h('p', { class: 'muted' }, 'The branch has no commits beyond the current branch yet.');
    dialog = branchDialog('Make this iteration final?', [
      h('p', null, `Merge ${d.branch} (${d.ahead} ${d.ahead === 1 ? 'commit' : 'commits'}) into the current branch: a fast-forward if possible, otherwise a merge commit. Nothing is pushed.`),
      d.changed ? h('p', { class: 'cv-branch-warn' }, `The branch has ${d.changed} uncommitted ${d.changed === 1 ? 'change' : 'changes'}. Commit them first, or they won't be merged.`) : null,
      changes,
    ].filter(Boolean), 'Merge', async () => {
      const r = await postBranch({ action: 'merge', slug });
      if (!r.ok) return r.error + (r.detail ? `\n\n${r.detail}` : '');
      setBranch(page.id, null, 'final');
      await opts.refreshBranches?.();
      ctx.toast(r.how === 'nothing to merge' ? 'Nothing to merge; the branch is removed.' : `Merged into ${r.into} (${r.how}).`, 'info', 6000);
    });
  }
  function branchDrop(page) {
    const slug = page.branch.slug;
    const discard = h('input', { type: 'checkbox' });
    const confirmRow = h('label', { class: 'cv-branch-discard', hidden: true }, discard, h('span'));
    let force = false;
    dialog = branchDialog('Drop this branch?', [
      h('p', null, `Removes the branch's folder and deletes branch flowstage/${slug}. The page stays, marked dropped, showing the original screens.`),
      confirmRow,
    ], 'Drop branch', async () => {
      const r = await postBranch({ action: 'drop', slug, force: force && discard.checked });
      if (!r.ok) {
        if (r.status === 409 && (r.dirty || r.unmerged)) {
          force = true;
          const parts = [r.dirty ? `${r.dirty} uncommitted ${r.dirty === 1 ? 'change' : 'changes'}` : '', r.unmerged ? `${r.unmerged} ${r.unmerged === 1 ? 'commit' : 'commits'}` : ''].filter(Boolean);
          confirmRow.lastChild.textContent = `Discard ${parts.join(' and ')}`;
          confirmRow.hidden = false;
          return discard.checked ? null : r.error;
        }
        return r.error;
      }
      setBranch(page.id, null, 'dropped');
      await opts.refreshBranches?.();
    }, true);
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
    const b = page.branch && opts.branch?.(page.branch.slug);
    const branchChip = page.branch ? h('span', { class: 'chip cv-branch-chip', title: b?.path ? `${b.branch} in ${b.path}` : `flowstage/${page.branch.slug}` },
      BRANCH(), b?.missing ? 'folder missing' : b?.app && b.app.state !== 'ready' && b.app.state !== 'stopped' ? b.app.state
        : `${b?.ahead ?? 0} ahead${b?.changed ? ` · ${b.changed} changed` : ''}`) : null;
    const kind = page.kind || 'board';
    const row = h('div', { class: 'cv-page-row' + (current ? ' on' : '') + (kind !== 'board' ? ' kind-' + kind : ''), 'data-page': page.id },
      kind !== 'board' ? h('span', { class: 'cv-page-kind', title: { tokens: 'Tokens page', components: 'Components page', docs: 'Docs page', code: 'Code page' }[kind], html: KIND_ICONS[kind] }) : null,
      button, branchChip, status ? h('span', { class: 'chip' }, status) : null);
    row.addEventListener('contextmenu', (e) => {
      if (!editable() || ctx.guest) return;
      e.preventDefault();
      e.stopPropagation();
      contextMenu({ x: e.clientX, y: e.clientY, label: `Actions for ${page.name}`,
        items: pageActions(board, page, button, row).map((action) => ({ label: action.label, run: action.run })) });
    });
    if (editable() && !ctx.guest) {
      const more = menu({ title: `Actions for ${page.name}`, class: 'ds-ib cv-page-more', items: pageActions(board, page, button, row),
        onPick: (_, item) => { if (editable()) item.run(); } });
      more.replaceChildren(h('span', { html: MORE }));
      more.setAttribute('aria-label', `Actions for ${page.name}`);
      row.append(more);
      dragPage(row, page);
    }
    return row;
  }

  function chooseKit() {
    const pageId = opts.active();
    const selection = h('select', { 'aria-label': 'Starter kit', 'data-fs': 'board-starter-kit' },
      ...STARTER_KITS.map(({ id, name }) => h('option', { value: id }, name)));
    dialog = branchDialog('Starter kit', [selection], 'Insert kit', async () => {
      try {
        const response = await fetch('__fs/starter-kit', { method: 'POST', body: JSON.stringify({ name: selection.value }) });
        const { items, error } = await response.json();
        if (!response.ok) return error || 'Could not load the starter kit.';
        if (!editable() || opts.active() !== pageId) return 'Open the destination board page and try again.';
        const before = opts.model();
        commit(before, insertStarterKit(before, pageId, items, opts.centre()));
      } catch (error) { return error.message; }
    });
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
    // + : a board page, or a Tokens, Components or Docs page (Phase C) that shows the project's design system.
    let add = null;
    if (editable() && !ctx.guest) {
      add = menu({ title: 'Add page', class: 'ds-ib cv-page-add', value: null, items: [
        { value: 'board', label: kindLabel('board', 'Board page'), action: true },
        ...[['tokens', 'Tokens page'], ['components', 'Components page'], ['docs', 'Docs page'], ['code', 'Code page']]
          .filter(([kind]) => !hasKind(board, kind))
          .map(([kind, text]) => ({ value: kind, label: kindLabel(kind, text), action: true })),
        ...(!ctx.guest && (board.pages.find((p) => p.id === active)?.kind ?? 'board') === 'board'
          ? [{ value: 'kit', label: 'Starter kit…', action: true }] : []),
      ], onPick: (kind) => {
        if (kind === 'kit') { chooseKit(); return; }
        const before = opts.model();
        const next = addPage(before, kind);
        commit(before, next.board);
        opts.open(next.page.id);
      } });
      add.replaceChildren(h('span', { html: PLUS }));
      add.setAttribute('aria-label', 'Add page');
    }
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
    const find = !ctx.static && !ctx.guest && !ctx.present && !ctx.manifest.type && h('button', {
      class: 'btn', onclick: () => openFindScreens(ctx),
    }, 'Find screens');
    panel.replaceChildren(h('header', null, h('b', null, 'Pages'), h('div', { class: 'grow' }), add), list,
      find && h('div', { class: 'fs-find-action' }, find) || document.createDocumentFragment());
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
