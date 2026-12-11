// The board file and layout operations shared by the editor and CLI.
export const BOARD_FILE = 'flowstage.board.json';

const itemFields = {
  screen: ['screen'],
  section: ['w', 'h', 'title', 'note', 'color'],
  sticky: ['w', 'h', 'text', 'color'],
};
const common = ['z', 'parent', 'locked', 'hidden', 'name'];
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = (value) => typeof value === 'string' && value.trim().length > 0;
const firstPage = (board) => board.pages[0];

export function checkBoard(board, screenIds) {
  const errs = [], warns = [];
  const add = (where, message) => errs.push(`${BOARD_FILE} ${where}: ${message}`);
  if (!object(board)) return { errs: [`${BOARD_FILE}: expected an object`], warns };
  if (board.version !== 1) add('version', 'expected 1');
  if (!Array.isArray(board.pages) || !board.pages.length) {
    add('pages', 'expected at least one page');
    return { errs, warns };
  }
  const screens = new Set(screenIds), pageIds = new Set(), itemIds = new Set();
  function unique(value, ids, where) {
    if (!id(value)) add(where, 'expected a non-empty id');
    else if (ids.has(value)) add(where, `duplicate id "${value}"`);
    else ids.add(value);
  }
  for (const [p, page] of board.pages.entries()) {
    const at = `pages[${p}]`;
    if (!object(page)) { add(at, 'expected an object'); continue; }
    unique(page.id, pageIds, at + '.id');
    if (typeof page.name !== 'string') add(at + '.name', 'expected text');
    if (!Array.isArray(page.items)) { add(at + '.items', 'expected an array'); continue; }
    const sections = new Set(page.items.filter((item) => item?.type === 'section').map((item) => item.id));
    for (const [i, item] of page.items.entries()) {
      const where = `${at}.items[${i}]`;
      if (!object(item)) { add(where, 'expected an object'); continue; }
      unique(item.id, itemIds, where + '.id');
      if (typeof item.type !== 'string' || !Object.hasOwn(itemFields, item.type)) {
        add(where + '.type', `unknown item type ${JSON.stringify(item.type)}`);
        continue;
      }
      for (const key of ['x', 'y']) {
        if (!Number.isInteger(item[key])) add(where + '.' + key, 'expected finite integer board pixels');
      }
      if (item.z !== undefined && !Number.isFinite(item.z)) add(where + '.z', 'expected a finite number');
      if (item.parent !== undefined && (!id(item.parent) || !sections.has(item.parent) || item.parent === item.id)) {
        add(where + '.parent', 'expected another section id on this page');
      }
      for (const key of ['locked', 'hidden']) {
        if (item[key] !== undefined && typeof item[key] !== 'boolean') add(where + '.' + key, 'expected true or false');
      }
      for (const key of ['name', 'title', 'note', 'text', 'color']) {
        if (item[key] !== undefined && typeof item[key] !== 'string') add(where + '.' + key, 'expected text');
      }
      if (item.type === 'screen') {
        if ('w' in item || 'h' in item) add(where, 'screen sizes come from the device');
        if (!id(item.screen)) add(where + '.screen', 'expected a screen id');
        else if (!screens.has(item.screen)) warns.push(`${BOARD_FILE} item "${item.id}" refers to missing screen "${item.screen}"`);
      } else {
        for (const key of ['w', 'h']) {
          if (!Number.isInteger(item[key]) || item[key] <= 0) add(where + '.' + key, 'expected positive integer board pixels');
        }
      }
    }
  }
  return { errs, warns };
}

// One compact item per line keeps coordinate edits local in git. Extension fields round trip.
function ordered(value, keys) {
  const entries = [...keys, ...Object.keys(value).filter((key) => !keys.includes(key)).sort()];
  return Object.fromEntries(entries.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]]));
}

export function serializeBoard(board) {
  const indent = (value, spaces) => JSON.stringify(value, null, 2).replace(/\n/g, '\n' + ' '.repeat(spaces));
  const pageText = board.pages.map(({ items, ...page }) => {
    const fields = Object.entries(ordered(page, ['id', 'name'])).map(([key, value]) => `      ${JSON.stringify(key)}: ${indent(value, 6)}`);
    const lines = items.map((item) => '        ' + JSON.stringify(ordered(item, ['id', 'type', 'x', 'y', ...itemFields[item.type], ...common])));
    fields.push(lines.length ? `      "items": [\n${lines.join(',\n')}\n      ]` : '      "items": []');
    return `    {\n${fields.join(',\n')}\n    }`;
  });
  const { pages, ...metadata } = board;
  const fields = Object.entries(ordered(metadata, ['version'])).map(([key, value]) => `  ${JSON.stringify(key)}: ${indent(value, 2)}`);
  fields.push(`  "pages": [\n${pageText.join(',\n')}\n  ]`);
  return `{\n${fields.join(',\n')}\n}\n`;
}

/** IDs for generated layouts are deterministic and readable, including repeated screen placements. */
function makeId(taken, prefix, label) {
  const slug = String(label).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  const stem = slug ? prefix + '-' + slug : prefix;
  let candidate = stem;
  for (let n = 2; taken.has(candidate); n++) candidate = stem + '-' + n;
  taken.add(candidate);
  return candidate;
}

export function adoptLayout(rows) {
  const items = [], taken = new Set();
  for (const [i, row] of rows.entries()) {
    const section = row.section && makeId(taken, 'sec', i + 1);
    if (section) {
      const { x, y, w, h, title, note } = row.section;
      items.push({ id: section, type: 'section', x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)), title, note });
    }
    for (const { screen, x, y } of row.cards) {
      items.push({ id: makeId(taken, 's', screen), type: 'screen', screen, x: Math.round(x), y: Math.round(y), ...(section ? { parent: section } : {}) });
    }
  }
  return { version: 1, pages: [{ id: 'main', name: 'Board', items }] };
}

export function pruneBoard(board, screenIds) {
  const ids = new Set(screenIds);
  return { ...board, pages: board.pages.map((page) => ({ ...page, items: page.items.filter((item) => item.type !== 'screen' || ids.has(item.screen)) })) };
}

export function unplacedScreens(board, sizes, gap = 120) {
  const items = firstPage(board).items;
  const taken = new Set(board.pages.flatMap((page) => page.items.map((item) => item.id)));
  const placed = new Set(items.filter((item) => item.type === 'screen').map((item) => item.screen));
  let x = items.length ? Math.max(...items.map((item) => item.x + (item.type === 'screen' ? sizes.get(item.screen) || 0 : item.w))) + gap : 40;
  const y = items.length ? Math.min(...items.map((item) => item.y)) : 40;
  return [...sizes].filter(([screen]) => !placed.has(screen)).map(([screen, w]) => {
    const item = { id: makeId(taken, 's', screen), type: 'screen', screen, x: Math.round(x), y };
    x += w + gap;
    return item;
  });
}

export function moveItems(board, items, dx, dy) {
  if (!dx && !dy) return board;
  const moving = new Map(items.filter((item) => !item.locked).map((item) => [item.id, item]));
  if (!moving.size) return board;
  const update = (item) => ({ ...item, x: item.x + dx, y: item.y + dy });
  const [page, ...rest] = board.pages;
  const updated = page.items.map((item) => {
    if (!moving.delete(item.id)) return item;
    return update(item);
  });
  return { ...board, pages: [{ ...page, items: [...updated, ...[...moving.values()].map(update)] }, ...rest] };
}

export function removeItems(board, ids) {
  const [page, ...rest] = board.pages;
  const removed = new Set(page.items.filter((item) => ids.has(item.id) && item.type !== 'screen' && !item.locked).map((item) => item.id));
  if (!removed.size) return board;
  const items = page.items.filter((item) => !removed.has(item.id)).map((item) => {
    if (!removed.has(item.parent)) return item;
    const { parent, ...orphan } = item;
    return orphan;
  });
  return { ...board, pages: [{ ...page, items }, ...rest] };
}

export function boardHistory(limit = 100) {
  const past = [], future = [];
  return {
    record(previous) {
      past.push(previous);
      if (past.length > limit) past.shift();
      future.length = 0;
    },
    undo(current) {
      if (!past.length) return current;
      future.push(current);
      return past.pop();
    },
    redo(current) {
      if (!future.length) return current;
      past.push(current);
      return future.pop();
    },
    clear() { past.length = future.length = 0; },
  };
}
