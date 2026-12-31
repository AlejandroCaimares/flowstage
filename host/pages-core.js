import { makeId, replacePage } from './board-core.js';

export const canvasPageHash = (id, params = {}) => '#/canvas?' + new URLSearchParams({ ...params, page: id });

function insertPage(board, name, fields, after) {
  const id = makeId(new Set(board.pages.map((page) => page.id)), 'page', name);
  const page = { id, name, kind: 'board', ...fields };
  const pages = [...board.pages];
  const index = pages.findIndex((p) => p.id === after);
  pages.splice(index < 0 ? pages.length : index + 1, 0, page);
  return { board: { ...board, pages }, page };
}

/** Design-system page kinds: a project keeps one of each. */
export const SINGLE_KINDS = ['tokens', 'components', 'docs'];
export const hasKind = (board, kind) => board.pages.some((p) => p.kind === kind && !p.archived);

/**
 * One page per design-system kind. Keeps the first live page of each kind and archives the rest.
 * Returns the same board when nothing needed fixing, plus the pages it archived so the owner can be told.
 */
export function dedupeKindPages(board) {
  const seen = new Set();
  const archived = [];
  const pages = board.pages.map((page) => {
    if (!SINGLE_KINDS.includes(page.kind) || page.archived) return page;
    if (!seen.has(page.kind)) { seen.add(page.kind); return page; }
    archived.push(page);
    return { ...page, archived: true };
  });
  return archived.length ? { board: { ...board, pages }, archived } : { board, archived };
}

export function addPage(board, kind = 'board') {
  if (SINGLE_KINDS.includes(kind) && hasKind(board, kind)) return { board, page: board.pages.find((p) => p.kind === kind && !p.archived) };
  const names = new Set(board.pages.map((p) => p.name));
  const base = { tokens: 'Tokens', components: 'Components', docs: 'Docs', code: 'Code', flows: 'User flows' }[kind];
  if (base) {
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
    // User flows are items on an ordinary board page.
    return insertPage(board, name, { ...(kind !== 'flows' && { kind }), items: [] });
  }
  let n = board.pages.length + 1;
  while (names.has(`Page ${n}`)) n++;
  return insertPage(board, `Page ${n}`, { items: [] });
}

export function renamePage(board, id, value) {
  const page = board.pages.find((p) => p.id === id);
  const name = value.trim();
  return page && name && name !== page.name ? replacePage(board, { ...page, name }) : board;
}

export function reorderPage(board, id, target, after) {
  const page = board.pages.find((p) => p.id === id);
  if (!page || id === target) return board;
  const pages = board.pages.filter((p) => p !== page);
  const index = pages.findIndex((p) => p.id === target && !!p.archived === !!page.archived);
  if (index < 0) return board;
  pages.splice(index + Number(after), 0, page);
  return pages.every((p, i) => p === board.pages[i]) ? board : { ...board, pages };
}

export function deletePage(board, id) {
  if (board.pages.length === 1 || !board.pages.some((p) => p.id === id)) return board;
  return { ...board, pages: board.pages.filter((p) => p.id !== id) };
}

/**
 * What an iteration copies. The whole page, or for a selection of screens: those screens, the sections they're in,
 * the other items inside those sections (stickies, text, shapes…), and connectors whose ends all come along.
 */
export function iterationItems(page, selected) {
  if (!selected) return page.items;
  const sections = new Set(page.items.filter((item) => item.type === 'screen' && selected.has(item.id) && item.parent).map((item) => item.parent));
  const items = page.items.filter((item) => {
    if (item.type === 'screen') return selected.has(item.id);
    if (item.type === 'section') return sections.has(item.id);
    if (item.type === 'connector') return true;
    return sections.has(item.parent);
  });
  const ids = new Set(items.map((item) => item.id));
  return items.filter((item) => item.type !== 'connector' ||
    [item.from, item.to].every((end) => end.item === undefined || ids.has(end.item)));
}

export function duplicatePage(board, source, { items = source.items, screens = new Map(), iteration } = {}) {
  const taken = new Set(board.pages.flatMap((page) => page.items.map((item) => item.id)));
  const ids = new Map(items.map((item) => [item.id, makeId(taken, item.type, item.id)]));
  const copied = items.map((item) => {
    const next = { ...item, id: ids.get(item.id) };
    if (item.parent) next.parent = ids.get(item.parent);
    if (item.type === 'screen') next.screen = screens.get(item.screen) ?? item.screen;
    if (item.type === 'connector') {
      for (const key of ['from', 'to']) {
        const end = item[key];
        next[key] = end.item === undefined ? { ...end } : { ...end, item: ids.get(end.item) };
      }
    }
    return next;
  });
  const name = iteration ? `${source.name} · Iteration ${iteration.n}` : `Copy of ${source.name}`;
  return insertPage(board, name, { items: copied, ...(iteration && { iteration }) }, source.id);
}

export function setIterationStatus(board, page, status) {
  if (!page.iteration || page.archived || page.iteration.promoted) return board;
  return { ...board, pages: board.pages.map((p) => {
    if (p.id === page.id) return { ...p, iteration: { ...p.iteration, status } };
    if (status !== 'final' || p.iteration?.of !== page.iteration.of || p.archived || p.iteration.promoted) return p;
    return { ...p, iteration: { ...p.iteration, status: 'dropped' } };
  }) };
}
