// The board file and layout operations shared by the editor and CLI.
import { validHotspots } from './hotspot-core.js';
import { responsiveDevice, validDeviceOverride } from './responsive-core.js';
import { moveTargets, SECTION_COLORS, sectionAt, sectionOrder } from './section-core.js';
import { isAssetPath, TEXT_SIZES } from './annotation-core.js';
import { attachedTo, HEADS, LINES, LINE_STYLES, SHAPE_FILLS, SHAPES, shiftFreeEnds, validEnd } from './connector-core.js';
export const BOARD_FILE = 'flowstage.board.json';

const itemFields = {
  screen: ['screen', 'device'],
  section: ['w', 'h', 'title', 'note', 'color'],
  sticky: ['w', 'h', 'text', 'color', 'author'],
  text: ['w', 'text', 'size', 'color'],
  component: ['w', 'h', 'story', 'args', 'theme'],
  flow: ['flow'],
  image: ['w', 'h', 'src', 'alt', 'hotspots'],
  shape: ['w', 'h', 'shape', 'fill', 'stroke', 'text'],
  connector: ['from', 'to', 'label', 'line', 'style', 'head'],
};
const common = ['z', 'parent', 'locked', 'hidden', 'name'];
export const knownBoardItem = (item) => item && Object.hasOwn(itemFields, item.type) &&
  Object.keys(item).every((key) => ['id', 'type', 'x', 'y', ...common, ...itemFields[item.type]].includes(key));
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = (value) => typeof value === 'string' && value.trim().length > 0;
export const openPage = (board, pageId) => board?.pages.find((page) => page.id === pageId) ?? board?.pages[0];

export function replacePage(board, page) {
  return { ...board, pages: board.pages.map((p) => p.id === page.id ? page : p) };
}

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
  if (board.patterns !== undefined) {
    const keys = new Set();
    if (!Array.isArray(board.patterns)) add('patterns','expected a list');
    else for (const p of board.patterns) {
      if (!object(p) || !id(p.id) || keys.has(p.id) || !id(p.name) || !Array.isArray(p.instances) || !p.instances.length ||
        p.instances.some(item=>item?.type!=='component' || 'id' in item || 'parent' in item) ||
        checkBoard({version:1,pages:[{id:'preview',name:'Preview',items:p.instances.map((item,i)=>({...item,id:'item-'+i}))}]},[]).errs.length) {
        add('patterns','expected a unique id, name and component instances');
      } else keys.add(p.id);
    }
  }
  for (const [p, page] of board.pages.entries()) {
    const at = `pages[${p}]`;
    if (!object(page)) { add(at, 'expected an object'); continue; }
    unique(page.id, pageIds, at + '.id');
    if (typeof page.name !== 'string') add(at + '.name', 'expected text');
    if (page.kind !== undefined && !['board', 'tokens', 'components', 'docs', 'code'].includes(page.kind)) add(at + '.kind', 'expected "board", "tokens", "components", "docs" or "code"');
    if (page.archived !== undefined && typeof page.archived !== 'boolean') add(at + '.archived', 'expected true or false');
    if (page.iteration !== undefined) {
      const it = page.iteration;
      if (!object(it) || !id(it.of) || it.of === page.id || !Number.isSafeInteger(it.n) || it.n < 2 ||
          !['exploring', 'final', 'dropped'].includes(it.status) || (it.promoted !== undefined && typeof it.promoted !== 'boolean') ||
          (it.request !== undefined && !id(it.request))) {
        add(at + '.iteration', 'expected a source page id, an iteration number ≥ 2 and an iteration status');
      }
    }
    if (page.branch !== undefined && (!object(page.branch) || typeof page.branch.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page.branch.slug) || !page.iteration)) {
      add(at + '.branch', 'expected { "slug": "<a-z0-9->" } on an iteration page');
    }
    if (!Array.isArray(page.items)) { add(at + '.items', 'expected an array'); continue; }
    const sections = new Set(page.items.filter((item) => item?.type === 'section').map((item) => item.id));
    const onPage = new Set(page.items.filter((item) => object(item) && item.type !== 'connector').map((item) => item.id));
    for (const [i, item] of page.items.entries()) {
      const where = `${at}.items[${i}]`;
      if (!object(item)) { add(where, 'expected an object'); continue; }
      unique(item.id, itemIds, where + '.id');
      if (typeof item.type !== 'string' || !Object.hasOwn(itemFields, item.type)) {
        add(where + '.type', `unknown item type ${JSON.stringify(item.type)}`);
        continue;
      }
      if (item.type === 'connector') {
        // A connector has no box: its ends are items on this page or free points.
        for (const key of ['from', 'to']) {
          if (!validEnd(item[key])) add(where + '.' + key, 'expected { "item": id, "side"?: top|right|bottom|left } or { "x", "y" }');
          else if (item[key].item !== undefined && !onPage.has(item[key].item)) add(where + '.' + key, `unknown item "${item[key].item}" on this page`);
        }
        for (const [key, allowed] of [['line', LINES], ['style', LINE_STYLES], ['head', HEADS]]) {
          if (item[key] !== undefined && !allowed.includes(item[key])) add(where + '.' + key, `expected one of ${allowed.join(', ')}`);
        }
        if (item.label !== undefined && typeof item.label !== 'string') add(where + '.label', 'expected text');
        if (item.parent !== undefined) add(where + '.parent', 'connectors do not belong to sections');
        continue;
      }
      for (const key of ['x', 'y']) {
        if (!Number.isInteger(item[key])) add(where + '.' + key, 'expected finite integer board pixels');
      }
      if (item.type === 'shape') {
        if (!SHAPES.includes(item.shape)) add(where + '.shape', `expected one of ${SHAPES.join(', ')}`);
        for (const key of ['fill', 'stroke']) {
          if (item[key] !== undefined && !SHAPE_FILLS.includes(item[key])) add(where + '.' + key, `expected one of ${SHAPE_FILLS.join(', ')}`);
        }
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
      if (item.type === 'section' && sections.has(item.parent) && item.parent !== item.id) {
        warns.push(`${BOARD_FILE} item "${item.id}" has a section parent; it will be cleared on the next save`);
      }
      if (item.type === 'sticky' && item.author !== undefined && typeof item.author !== 'string') {
        add(where + '.author', 'expected text');
      }
      if (['section', 'sticky', 'text'].includes(item.type) && item.color !== undefined && !SECTION_COLORS.includes(item.color)) {
        add(where + '.color', `expected one of ${SECTION_COLORS.join(', ')}`);
      }
      if (item.type === 'text') {
        if (item.text === undefined) add(where + '.text', 'expected text');
        if (!TEXT_SIZES.includes(item.size)) add(where + '.size', `expected one of ${TEXT_SIZES.join(', ')}`);
        if ('h' in item) add(where + '.h', 'text height comes from its contents');
      }
      if (item.hotspots !== undefined && (item.type !== 'image' || !validHotspots(item.hotspots))) {
        add(where + '.hotspots', 'expected image hotspots with unique ids, relative rectangles and a screen, page or HTTP(S) target');
      }
      if (item.type === 'component') {
        if (!id(item.story)) add(where + '.story', 'expected a catalog id');
        if (item.theme !== undefined && !id(item.theme)) add(where + '.theme', 'expected a theme name');
        if (item.args !== undefined && (!object(item.args) || Object.values(item.args).some(v => !['string','number','boolean'].includes(typeof v)))) add(where + '.args', 'expected scalar component values');
      }
      if (item.type === 'image') {
        if (!isAssetPath(item.src)) add(where + '.src', 'expected a hashed path in flowstage-assets/');
        if (typeof item.alt !== 'string') add(where + '.alt', 'expected text');
      }
      if (item.type !== 'screen' && item.device !== undefined) add(where + '.device', 'device overrides belong to screens');
      if (item.type === 'screen') {
        if (item.device !== undefined && !validDeviceOverride(item.device)) add(where + '.device', 'expected a preset device id or { "width": 240–3840 }');
        if ('w' in item || 'h' in item) add(where, 'screen sizes come from the device');
        if (!id(item.screen)) add(where + '.screen', 'expected a screen id');
        else if (!screens.has(item.screen)) warns.push(`${BOARD_FILE} item "${item.id}" refers to missing screen "${item.screen}"`);
      } else if (item.type === 'flow') {
        if ('w' in item || 'h' in item) add(where, 'a flow is as big as its steps');
        if (!id(item.flow)) add(where + '.flow', 'expected a flow id');
      } else {
        for (const key of item.type === 'text' ? ['w'] : ['w', 'h']) {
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
    const fields = Object.entries(ordered(page, ['id', 'name', 'kind', 'iteration', 'branch', 'archived'])).map(([key, value]) => `      ${JSON.stringify(key)}: ${indent(value, 6)}`);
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
export function makeId(taken, prefix, label) {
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
  return { version: 1, pages: [{ id: 'main', name: 'Board', kind: 'board', items }] };
}

export function pruneBoard(board, screenIds) {
  const ids = new Set(screenIds);
  return { ...board, pages: board.pages.map((page) => {
    const gone = new Set(page.items.filter((item) => item.type === 'screen' && !ids.has(item.screen)).map((item) => item.id));
    // A screen removed from the manifest takes its connectors with it.
    return { ...page, items: page.items.filter((item) => !gone.has(item.id) && !attachedTo(item, gone)).map((item) => {
      if (item.type !== 'section' || !item.parent) return item;
      const { parent, ...section } = item;
      return section;
    }) };
  }) };
}

export function unplacedScreens(board, sizes, gap = 120) {
  const items = openPage(board).items;
  const taken = new Set(board.pages.flatMap((page) => page.items.map((item) => item.id)));
  const placed = new Set(board.pages.flatMap((page) => page.items.filter((item) => item.type === 'screen').map((item) => item.screen)));
  const boxed = items.filter((item) => item.type !== 'connector');
  let x = boxed.length ? Math.max(...boxed.map((item) => item.x + (item.type === 'screen' ? (item.device ? responsiveDevice(item.device).w : sizes.get(item.screen) || 0) : item.w || 0))) + gap : 40;
  const y = boxed.length ? Math.min(...boxed.map((item) => item.y)) : 40;
  return [...sizes].filter(([screen]) => !placed.has(screen)).map(([screen, w]) => {
    const item = { id: makeId(taken, 's', screen), type: 'screen', screen, x: Math.round(x), y };
    x += w + gap;
    return item;
  });
}

/** Apply a single edit to a page, retaining the order of existing items. */
export function updateBoardItems(board, updates, pageId) {
  const page = openPage(board, pageId);
  const pending = new Map(updates.map((item) => [item.id, item]));
  const items = page.items.map((item) => {
    const next = pending.get(item.id);
    if (!next) return item;
    pending.delete(item.id);
    return next;
  });
  if (!pending.size && items.every((item, index) => item === page.items[index])) return board;
  return replacePage(board, { ...page, items: [...items, ...pending.values()] });
}

export function setSection(board, id, changes, pageId) {
  const item = openPage(board, pageId).items.find((item) => item.id === id && item.type === 'section' && !item.locked);
  if (!item || Object.keys(changes).every((key) => item[key] === changes[key])) return board;
  return updateBoardItems(board, [{ ...item, ...changes }], pageId);
}

export function addSection(board, bounds, members = [], pageId) {
  const taken = new Set(board.pages.flatMap((page) => page.items.map((item) => item.id)));
  const id = makeId(taken, 'sec', 'new');
  const section = { id, type: 'section', ...bounds, title: 'Section' };
  const children = members.filter((item) => item.type !== 'section' && !item.locked && !item.hidden);
  return { id, board: updateBoardItems(board, [...children.map((item) => ({ ...item, parent: id })), section], pageId) };
}

/** Add one gesture's annotations and assign their initial section membership. */
export function addAnnotations(board, drafts, bounds, pageId) {
  const taken = new Set(board.pages.flatMap((page) => page.items.map((item) => item.id)));
  const sections = openPage(board, pageId).items.filter((item) => item.type === 'section').sort(sectionOrder);
  const items = drafts.map((draft, index) => {
    const prefix = { component: 'cmp', sticky: 'st', text: 'txt', image: 'img', shape: 'shp', connector: 'con' }[draft.type];
    const id = makeId(taken, prefix, 'new');
    const parent = draft.type !== 'connector' && sectionAt(sections, { ...draft, ...bounds[index] });
    return { id, ...draft, ...(parent ? { parent: parent.id } : {}) };
  });
  return { ids: items.map((item) => item.id), board: updateBoardItems(board, items, pageId) };
}

/** Apply a drop (including keyboard movement) to directly moved items and whole sections. */
export function moveSelection(board, entries, selection, dx, dy, pageId) {
  if (!dx && !dy) return board;
  const items = entries.map(([item]) => item);
  const moving = moveTargets(items, selection);
  const sectionIds = new Set(moving.filter((item) => item.type === 'section').map((item) => item.id));
  const sections = openPage(board, pageId).items.filter((item) => item.type === 'section')
    .map((item) => sectionIds.has(item.id) ? { ...item, x: item.x + dx, y: item.y + dy } : item)
    .sort(sectionOrder);
  const sizes = new Map(entries.map(([item, box]) => [item.id, box]));
  return updateBoardItems(board, moving.map((item) => {
    if (item.type === 'connector') return shiftFreeEnds(item, dx, dy);
    const next = { ...item, x: item.x + dx, y: item.y + dy };
    if (item.type === 'section' || sectionIds.has(item.parent)) return next;
    const { x, y, w, h } = sizes.get(item.id);
    const parent = sectionAt(sections, { x: x + dx, y: y + dy, w, h });
    if (parent) next.parent = parent.id;
    else delete next.parent;
    return next;
  }), pageId);
}

export function moveItems(board, items, dx, dy, pageId) {
  if (!dx && !dy) return board;
  return updateBoardItems(board, items.filter((item) => !item.locked).map((item) => (item.type === 'connector'
    ? shiftFreeEnds(item, dx, dy) : { ...item, x: item.x + dx, y: item.y + dy })), pageId);
}

/** Remove items. Section members stay and lose their parent; connectors attached to a removed item go with it. */
export function removeItems(board, ids, pageId) {
  const page = openPage(board, pageId);
  const removed = new Set(page.items.filter((item) => ids.has(item.id) && (item.type !== 'screen' || item.device) && !item.locked).map((item) => item.id));
  for (const item of page.items) {
    if (item.type === 'screen' && item.device && !item.locked && removed.has(item.parent)) removed.add(item.id);
  }
  if (!removed.size) return board;
  const items = page.items.filter((item) => !removed.has(item.id) && !attachedTo(item, removed)).map((item) => {
    if (!removed.has(item.parent)) return item;
    const { parent, ...orphan } = item;
    return orphan;
  });
  return replacePage(board, { ...page, items });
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
