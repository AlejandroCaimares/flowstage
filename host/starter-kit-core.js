import { checkBoard, makeId, openPage, updateBoardItems } from './board-core.js';

export const STARTER_KITS = [
  { id: 'wireframe', name: 'Wireframe kit' }, { id: 'flows', name: 'Common flows' }, { id: 'devices', name: 'Device sets' },
];

export function checkStarterKit(items) {
  const { errs } = checkBoard({ version: 1, pages: [{ id: '$page', name: 'Starter kit', items }] }, []);
  if (errs.length) throw new Error(errs[0]);
  const ids = new Set(items.map((item) => item.id));
  for (const item of items) {
    if (item.type === 'screen' || item.type === 'connector') throw new Error('Starter kits use standalone board items.');
    for (const { target } of item.hotspots || []) {
      if (target.type !== 'page' || target.id !== '$page' || !ids.has(target.item)) throw new Error('Starter kit links must point to another item in the kit.');
    }
  }
  return items;
}

export function insertStarterKit(board, pageId, items, centre) {
  checkStarterKit(items);
  const page = openPage(board, pageId);
  if (!page || page.id !== pageId || (page.kind && page.kind !== 'board')) throw new Error('Choose a board page to insert a kit.');
  if (!items.length) return board;
  const taken = new Set(board.pages.flatMap((p) => p.items.map((item) => item.id)));
  const ids = new Map(items.map(({ id }) => {
    const next = makeId(taken, 'kit', id);
    taken.add(next);
    return [id, next];
  }));
  const x0 = Math.min(...items.map((i) => i.x)), x1 = Math.max(...items.map((i) => i.x + i.w));
  const y0 = Math.min(...items.map((i) => i.y)), y1 = Math.max(...items.map((i) => i.y + (i.h || 24)));
  const dx = Math.round(centre.x - (x0 + x1) / 2), dy = Math.round(centre.y - (y0 + y1) / 2);
  return updateBoardItems(board, items.map((i) => ({
    ...i, id: ids.get(i.id), x: i.x + dx, y: i.y + dy,
    ...(i.parent ? { parent: ids.get(i.parent) } : {}),
    ...(i.hotspots ? { hotspots: i.hotspots.map((spot) => ({ ...spot, target: { type: 'page', id: pageId, item: ids.get(spot.target.item) } })) } : {}),
  })), pageId);
}
