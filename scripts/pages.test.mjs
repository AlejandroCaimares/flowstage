import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addAnnotations, addSection, boardHistory, checkBoard, moveSelection, removeItems, serializeBoard, setSection, unplacedScreens } from '../host/board-core.js';
import { addPage, canvasPageHash, dedupeKindPages, hasKind, deletePage, duplicatePage, renamePage, reorderPage, setIterationStatus } from '../host/pages-core.js';
import { iterationItems as pickIterationItems } from '../host/pages-core.js';
import { checkVariants, cleanVariants, createIteration, nextVariant, promoteTaskText, promotionKey, promotionPlan, variantId, variantNumbers } from '../host/variants-core.js';
import { saveVariants } from '../bin/variants.mjs';
import { saveBoard } from '../bin/board.mjs';
import { videoOptions } from '../bin/video.mjs';

const section = { id: 'section', type: 'section', x: 0, y: 0, w: 900, h: 900 };
const menu = { id: 'menu-card', type: 'screen', screen: 'menu', x: 10, y: 20, parent: section.id };
const cart = { id: 'cart-card', type: 'screen', screen: 'cart', x: 300, y: 20, parent: section.id };
const sticky = { id: 'sticky', type: 'sticky', x: 20, y: 400, w: 100, h: 100, parent: section.id };
const arrow = { id: 'arrow', type: 'connector', from: { item: menu.id, side: 'right' }, to: { item: sticky.id } };
const cartArrow = { id: 'cart-arrow', type: 'connector', from: { item: cart.id }, to: { x: 30, y: 400 } };
const source = { id: 'main', name: 'Board', items: [section, menu, cart, sticky, arrow, cartArrow] };
const board = { version: 1, pages: [source] };
const manifest = { screens: [
  { id: 'menu', title: 'Menu', path: '#/menu?version={variant}', device: 'iphone-16', notes: 'Keep', tweaks: { soldOut: true }, links: [{ to: 'cart', target: 'cart' }] },
  { id: 'cart', title: 'Cart', path: '#/cart' },
] };

test('page add, rename, reorder, duplicate and delete are independent board snapshots', () => {
  const history = boardHistory(), snapshots = [board];
  const edit = (next) => { history.record(snapshots.at(-1)); snapshots.push(next); return next; };
  const one = addPage(board);
  edit(one.board);
  assert.equal(one.page.kind, 'board');
  const named = edit(renamePage(one.board, one.page.id, '  Research  '));
  assert.equal(named.pages[1].name, 'Research');
  const moved = edit(reorderPage(named, one.page.id, source.id, false));
  assert.equal(moved.pages[0].id, one.page.id);
  const copy = duplicatePage(moved, source);
  edit(copy.board);
  assert.equal(copy.board.pages[2], copy.page);
  let value = edit(deletePage(copy.board, source.id));
  assert.equal(value.pages.length, 2);
  for (const previous of snapshots.slice(0, -1).reverse()) { value = history.undo(value); assert.equal(value, previous); }
  for (const next of snapshots.slice(1)) { value = history.redo(value); assert.equal(value, next); }
  assert.equal(deletePage(board, source.id), board);
  assert.equal(renamePage(board, source.id, ' '), board);
  assert.equal(canvasPageHash('a / b'), '#/canvas?page=a+%2F+b');
});

test('duplicating a page copies each placement, remaps parents and connector ends, and shares screen definitions', () => {
  const { page, board: copied } = duplicatePage(board, source);
  const [group, menuCopy, cartCopy, note, link, free] = page.items;
  assert.notEqual(page.id, source.id);
  assert.equal(page.name, 'Copy of Board');
  assert.equal(menuCopy.screen, menu.screen);
  assert.equal(menuCopy.parent, group.id);
  assert.equal(cartCopy.parent, group.id);
  assert.equal(note.parent, group.id);
  assert.deepEqual(link.from, { item: menuCopy.id, side: 'right' });
  assert.deepEqual(link.to, { item: note.id });
  assert.deepEqual(free.to, cartArrow.to);
  assert.deepEqual(checkBoard(copied, ['menu', 'cart']), { errs: [], warns: [] });
  assert.deepEqual(JSON.parse(serializeBoard(copied)), copied);
});

test('item edits address the open page and unplaced excludes screens on any page', () => {
  const added = addPage(board);
  const id = added.page.id;
  const wrapping = addSection(added.board, { x: 5, y: 10, w: 500, h: 500 }, [], id);
  const renamed = setSection(wrapping.board, wrapping.id, { title: 'Research' }, id);
  const note = addAnnotations(renamed, [{ type: 'sticky', x: 10, y: 12, w: 15, h: 15 }], [{}], id);
  const item = note.board.pages[1].items[1];
  assert.equal(item.parent, wrapping.id);
  const moved = moveSelection(note.board, [[item, item]], new Set([item.id]), 9, 0, id);
  assert.equal(moved.pages[0], source);
  assert.equal(moved.pages[1].items[1].x, 19);
  assert.equal(removeItems(moved, new Set(note.ids), id).pages[1].items[0].title, 'Research');
  assert.deepEqual(unplacedScreens(note.board, new Map([['menu', 390], ['cart', 390], ['new', 390]])).map((i) => i.screen), ['new']);
});

test('iteration numbers use the next free slot per root screen and never create nested variants', () => {
  assert.equal(variantId('we@re', 2), 'we@re@2');
  assert.equal(nextVariant('menu', new Set(['menu@2', 'menu@4'])), 3);
  const a = createIteration(board, source, manifest, new Set([menu.id]));
  const [menu2] = a.manifest.screens.slice(2);
  assert.deepEqual(menu2, { ...manifest.screens[0], id: 'menu@2', title: 'Menu · v2', variant: 2, variantOf: 'menu' });
  assert.equal(a.page.name, 'Board · Iteration 2');
  assert.deepEqual(a.page.iteration, { of: source.id, n: 2, status: 'exploring' });
  assert.deepEqual(a.page.items.map((i) => i.type), ['section', 'screen', 'sticky', 'connector']);
  const b = createIteration(a.board, source, a.manifest);
  assert.equal(b.page.iteration.n, 3);
  assert.deepEqual(b.page.items.filter((i) => i.type === 'screen').map((i) => i.screen), ['menu@3', 'cart@2']);
  assert.equal(b.manifest.screens.find((sc) => sc.id === 'menu@3').links[0].to, 'cart@2');
  const nested = createIteration(b.board, a.page, b.manifest);
  assert.equal(nested.manifest.screens.at(-1).variantOf, 'menu');
  assert.deepEqual(variantNumbers(nested.manifest.screens), [2, 3, 4]);
  assert.deepEqual(checkVariants(nested.manifest.screens), []);
});

test('variant validation flags duplicates, missing references, nested variants, invalid numbers and mismatched IDs', () => {
  const errors = checkVariants([
    { id: 'menu' }, { id: 'menu' },
    { id: 'menu@2', variantOf: 'menu', variant: 2 },
    { id: 'menu@2@3', variantOf: 'menu@2', variant: 3 },
    { id: 'missing@2', variantOf: 'missing', variant: 2 },
    { id: 'missing-fields', variant: 2 },
    { id: 'v1', variantOf: 'menu', variant: 1 },
    { id: 'v2.5', variantOf: 'menu', variant: 2.5 },
    { id: 'v2', variantOf: 'menu', variant: '2' },
    { id: 'oops', variantOf: 'menu', variant: 3 },
  ]).join('\n');
  for (const pattern of [/duplicate screen id "menu"/, /menu@2@3.*base screen/, /missing@2.*existing screen/,
    /missing-fields.*variantOf/, /v1.*integer/, /v2\.5.*integer/, /v2".*integer/, /oops.*menu@3/]) assert.match(errors, pattern);
});

test('final drops only siblings and cleanup archives their layouts after building the promotion brief', () => {
  const a = createIteration(board, source, manifest);
  const b = createIteration(a.board, source, a.manifest, new Set([menu.id]));
  const c = createIteration(b.board, a.page, b.manifest);
  const chosen = setIterationStatus(c.board, b.page, 'final');
  const selected = chosen.pages.find((p) => p.id === b.page.id);
  assert.equal(chosen.pages.find((p) => p.id === a.page.id).iteration.status, 'dropped');
  assert.equal(chosen.pages.find((p) => p.id === c.page.id).iteration.status, 'exploring');
  const plan = promotionPlan(chosen, selected, c.manifest.screens);
  assert.equal(promotionKey(plan), '[["menu@3"],["cart@2","menu@2"]]');
  assert.equal(promoteTaskText(selected, plan), [
    'Make “Board · Iteration 3” the default.',
    '- Make variant 3 (menu@3) the default rendering for menu.',
    'Delete the code for these dropped versions:',
    '- menu@2',
    '- cart@2',
    'Remove the variant branches that are no longer needed. Keep any branches still used by other iterations.',
    'Run flowstage check and review the base screens. Reply with what changed so I can approve it and clean up the variants.',
  ].join('\n'));
  const result = cleanVariants(chosen, selected, { ...c.manifest, cover: 'menu@3', grids: [{ screen: 'menu@2' }] }, plan);
  assert.equal(result.board.pages.length, 4);
  const archived = result.board.pages.find((p) => p.id === a.page.id);
  assert.equal(archived.archived, true);
  assert.deepEqual(archived.items.map((i) => i.id), a.page.items.map((i) => i.id));
  assert.deepEqual(archived.items.filter((i) => i.type === 'screen').map((i) => i.screen), ['menu', 'cart']);
  assert.equal(result.board.pages.find((p) => p.id === selected.id).iteration.promoted, true);
  assert.equal(result.manifest.cover, 'menu');
  assert.equal(result.manifest.grids[0].screen, 'menu');
  assert.deepEqual(result.manifest.screens.map((sc) => sc.id), ['menu', 'cart', 'menu@4', 'cart@3']);
  assert.deepEqual(checkBoard(result.board, result.manifest.screens.map((sc) => sc.id)), { errs: [], warns: [] });
});

test('video accepts an iteration number and rejects invalid or missing flag values', () => {
  const opts = (iteration) => videoOptions({ _: ['video', 'test'], iteration });
  assert.equal(opts('2').iteration, 2);
  assert.equal(opts(undefined).iteration, null);
  for (const value of ['1', '2.5', 'abc', true]) assert.throws(() => opts(value), /--iteration/);
});

test('the manifest writer rejects stale layouts and cleanup until the matching promotion is accepted', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'flowstage-variants-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = 'flowstage.json';
  const dest = path.join(dir, file);
  const raw = { ...manifest, extension: { preserve: true } };
  writeFileSync(dest, JSON.stringify(raw));
  const added = saveVariants(dir, file, { action: 'duplicate', page: 'main', board, base: null, selected: [menu.id] }, []);
  assert.equal(added.status, 200);
  const bytes = readFileSync(dest, 'utf8');
  assert.deepEqual(JSON.parse(bytes).extension, raw.extension);
  assert.equal(saveVariants(dir, file, { action: 'duplicate', page: 'main', board, base: null }, []).status, 409);
  assert.equal(readFileSync(dest, 'utf8'), bytes);
  const changed = setIterationStatus(added.board, added.board.pages.find((p) => p.id === added.page), 'final');
  const saved = saveBoard(dir, ['menu', 'cart', 'menu@2'], changed, added.base);
  const request = { action: 'cleanup', page: added.page, base: saved.base };
  assert.equal(saveVariants(dir, file, request, []).status, 409);
  assert.equal(readFileSync(dest, 'utf8'), bytes);
  const plan = promotionPlan(changed, changed.pages.find((p) => p.id === added.page), JSON.parse(bytes).screens);
  const task = { context: { kind: 'promote-iteration', page: added.page, versions: promotionKey(plan) }, task: { status: 'done' }, resolved: true };
  const cleaned = saveVariants(dir, file, request, [task]);
  assert.equal(cleaned.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(dest, 'utf8')), raw);
  assert.ok(cleaned.board.pages.find((p) => p.id === added.page).iteration.promoted);
});

test('copying an unplaced screen places only its variant on the new page', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'flowstage-unplaced-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'flowstage.json'), JSON.stringify(manifest));
  const blank = { version: 1, pages: [{ id: 'main', name: 'Board', items: [] }] };
  const added = saveVariants(dir, 'flowstage.json', {
    action: 'duplicate', page: 'main', board: blank, base: null,
    selected: [menu.id], unplaced: [{ ...menu, parent: undefined }],
  }, []);
  assert.equal(added.status, 200);
  assert.deepEqual(added.board.pages[0].items, []);
  assert.equal(added.board.pages[1].items[0].screen, 'menu@2');
});

test('an iteration of selected screens copies only the sections they are in, and what sits inside them', () => {
  const page = { id: 'p', name: 'Board', items: [
    { id: 'sec-a', type: 'section', x: 0, y: 0, w: 900, h: 600, title: 'A' },
    { id: 'sec-b', type: 'section', x: 0, y: 800, w: 900, h: 600, title: 'B' },
    { id: 'sec-empty', type: 'section', x: 0, y: 1600, w: 300, h: 300, title: 'Empty' },
    { id: 's-menu', type: 'screen', screen: 'menu', x: 40, y: 40, parent: 'sec-a' },
    { id: 's-cart', type: 'screen', screen: 'cart', x: 40, y: 840, parent: 'sec-b' },
    { id: 's-loose', type: 'screen', screen: 'loose', x: 2000, y: 0 },
    { id: 'st-in-a', type: 'sticky', x: 500, y: 40, w: 240, h: 240, text: 'note A', parent: 'sec-a' },
    { id: 'st-in-b', type: 'sticky', x: 500, y: 840, w: 240, h: 240, text: 'note B', parent: 'sec-b' },
    { id: 'st-loose', type: 'sticky', x: 3000, y: 0, w: 240, h: 240, text: 'loose' },
    { id: 'c-keep', type: 'connector', from: { item: 's-menu' }, to: { item: 'st-in-a' } },
    { id: 'c-drop', type: 'connector', from: { item: 's-menu' }, to: { item: 's-cart' } },
  ] };
  const ids = (sel) => pickIterationItems(page, new Set(sel)).map((i) => i.id);
  assert.deepEqual(ids(['s-menu']), ['sec-a', 's-menu', 'st-in-a', 'c-keep']);
  assert.deepEqual(ids(['s-loose']), ['s-loose']);
  assert.deepEqual(ids(['s-menu', 's-cart']), ['sec-a', 'sec-b', 's-menu', 's-cart', 'st-in-a', 'st-in-b', 'c-keep', 'c-drop']);
  assert.equal(pickIterationItems(page, null), page.items, 'no selection copies the whole page');
});

test('a project keeps one Tokens, Components and Docs page: add is a no-op, load archives extras', () => {
  const one = addPage(board, 'tokens');
  assert.equal(hasKind(one.board, 'tokens'), true);
  const again = addPage(one.board, 'tokens');
  assert.equal(again.board, one.board);
  assert.equal(again.page.id, one.page.id);
  const crowded = { version: 1, pages: [source,
    { id: 't1', name: 'Tokens', kind: 'tokens', items: [] }, { id: 't2', name: 'Tokens 2', kind: 'tokens', items: [] },
    { id: 'd1', name: 'Docs', kind: 'docs', items: [] }, { id: 'c1', name: 'Components', kind: 'components', archived: true, items: [] },
    { id: 'c2', name: 'Components 2', kind: 'components', items: [] }, { id: 't3', name: 'Tokens 3', kind: 'tokens', items: [] }] };
  const fixed = dedupeKindPages(crowded);
  assert.deepEqual(fixed.archived.map((p) => p.id), ['t2', 't3']);
  assert.equal(fixed.board.pages.find((p) => p.id === 't1').archived, undefined);
  assert.equal(fixed.board.pages.find((p) => p.id === 't2').archived, true);
  assert.equal(fixed.board.pages.find((p) => p.id === 'c2').archived, undefined);
  assert.equal(dedupeKindPages(fixed.board).board, fixed.board);
  assert.deepEqual(checkBoard(fixed.board, ['menu', 'cart']).errs, []);
});
