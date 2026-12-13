// Item versions are canonical JSON so they work on LAN HTTP as well as in a secure context.
const canonical = (value) => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
export const itemVersion = (item) => item == null ? null : JSON.stringify(canonical(item));
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const metadata = ({ pages, ...board }) => ({ ...board, pages: pages.map(({ items, ...page }) => page) });

export function boardChanges(before, after) {
  if (!before || !after || !equal(metadata(before), metadata(after))) return null;
  const changes = [];
  for (const [index, page] of before.pages.entries()) {
    const next = after.pages[index];
    const oldItems = new Map(page.items.map((item) => [item.id, item]));
    const newItems = new Map(next.items.map((item) => [item.id, item]));
    const appendOrder = [...oldItems.keys()].filter((id) => newItems.has(id))
      .concat([...newItems.keys()].filter((id) => !oldItems.has(id)));
    if (!equal(appendOrder, [...newItems.keys()])) return null;
    for (const id of new Set([...newItems.keys(), ...oldItems.keys()])) {
      const version = itemVersion(oldItems.get(id));
      const item = newItems.get(id) || null;
      if (version !== itemVersion(item)) changes.push({ page: page.id, id, version, item });
    }
  }
  return changes;
}

export function mergeBoardChanges(board, changes) {
  const conflicts = [];
  const pages = new Map(board.pages.map((page) => [page.id, new Map(page.items.map((item) => [item.id, item]))]));
  for (const { page, id, version, item } of changes) {
    const items = pages.get(page);
    if (!items || itemVersion(items.get(id)) !== version) conflicts.push(id);
    else if (item === null) items.delete(id);
    else items.set(id, item);
  }
  if (conflicts.length) return { conflicts, board };
  return { conflicts, board: { ...board, pages: board.pages.map((page) => ({ ...page, items: [...pages.get(page.id).values()] })) } };
}

// Reconcile a just-rejected edit against the latest board. Replay fields whose
// old values still match. Report competing field edits without overwriting them.
export function replayBoardChanges(before, after, latest) {
  const changes = boardChanges(before, after);
  if (!latest) return { board: after, conflicts: [] };
  if (!changes) return { board: latest, conflicts: ['board'] };
  const replay = [], conflicts = [];
  for (const change of changes) {
    const page = latest.pages.find((p) => p.id === change.page);
    const current = page?.items.find((item) => item.id === change.id) || null;
    const version = itemVersion(current);
    if (!page) { conflicts.push(change.id); continue; }
    if (version === itemVersion(change.item)) continue;
    if (version === change.version) { replay.push(change); continue; }
    const previous = change.version && JSON.parse(change.version);
    if (!previous || !current || !change.item || current.type !== previous.type || current.locked && !previous.locked) {
      conflicts.push(change.id);
      continue;
    }
    const next = { ...current };
    for (const field of new Set([...Object.keys(previous), ...Object.keys(change.item)])) {
      if (equal(previous[field], change.item[field]) || equal(current[field], change.item[field])) continue;
      if (!equal(previous[field], current[field])) { conflicts.push(change.id); continue; }
      if (Object.hasOwn(change.item, field)) Object.defineProperty(next, field, { value: change.item[field], writable: true, configurable: true, enumerable: true });
      else delete next[field];
    }
    replay.push({ ...change, version, item: next });
  }
  return { board: mergeBoardChanges(latest, replay).board, conflicts: [...new Set(conflicts)] };
}
