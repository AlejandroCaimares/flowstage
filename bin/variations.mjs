import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { BOARD_FILE, checkBoard, pruneBoard, serializeBoard } from '../host/board-core.js';
import { applyOps, readStore } from '../host/comments-core.js';
import { checkVariants } from '../host/variants-core.js';
import {
  cancelVariationPage, DIRECTION_LIMIT, initialVariationBoard, KEEP_OPTIONS, makeVariationPage, variationTaskText,
} from '../host/variations-core.js';
import { readBoard } from './board.mjs';

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (err) { if (err.code !== 'ENOENT') throw err; return null; }
}

// Stage every replacement before renaming, in the same server turn. Keep originals
// ready to restore if a later rename fails, including files that did not yet exist.
function replaceFiles(files) {
  const writes = files.map(([file, before, after]) => {
    const temp = path.join(path.dirname(file), '.' + path.basename(file) + '.' + randomUUID());
    return { file, before, after, temp: temp + '.tmp', backup: temp + '.previous.tmp' };
  });
  const committed = [];
  try {
    for (const write of writes) {
      fs.writeFileSync(write.temp, write.after, { flag: 'wx' });
      if (write.before !== null) fs.writeFileSync(write.backup, write.before, { flag: 'wx' });
    }
    if (writes.some(({ file, before }) => read(file) !== before)) return false;
    for (const write of writes) {
      fs.renameSync(write.temp, write.file);
      committed.push(write);
    }
    return true;
  } catch (err) {
    for (const { before, backup, file } of committed.reverse()) {
      if (before === null) fs.unlinkSync(file);
      else fs.renameSync(backup, file);
    }
    throw err;
  } finally {
    for (const { temp, backup } of writes) {
      fs.rmSync(temp, { force: true });
      fs.rmSync(backup, { force: true });
    }
  }
}

function sourceHint(source) {
  if (!source || typeof source !== 'object') return null;
  const str = (value) => typeof value === 'string' ? value.slice(0, 500) : '';
  const { framework, file, components } = source;
  const names = Array.isArray(components) ? components.slice(0, 12).map(str).filter(Boolean) : [];
  return file || names.length ? { framework: str(framework), file: str(file), components: names } : null;
}

export function saveVariations(dir, manifestName, commentsName, body) {
  const fail = (status, error) => ({ status, error });
  const make = body?.action === 'make-variations';
  if ((!make && body?.action !== 'cancel-variations') || !(body.base === null || typeof body.base === 'string')) {
    return fail(400, 'Choose a variation action and a board.');
  }
  const brief = typeof body.brief === 'string' ? body.brief.trim() : '';
  if (make && (typeof body.screen !== 'string' || ![2, 3, 4].includes(body.count) || !brief ||
      brief.length > DIRECTION_LIMIT || !Array.isArray(body.keep) || body.keep.some((key) => !Object.hasOwn(KEEP_OPTIONS, key)))) {
    return fail(400, 'Choose a screen, two to four variations, and a direction.');
  }

  const manifestFile = path.join(dir, manifestName);
  const manifestText = fs.readFileSync(manifestFile, 'utf8');
  const manifest = JSON.parse(manifestText);
  if (manifest.canvas?.render === 'app') return fail(400, 'This Canvas is owned by the app.');
  const screens = manifest.screens || [];
  const invalid = checkVariants(screens)[0];
  if (invalid) return fail(400, invalid);
  const screenIds = screens.map(({ id }) => id);
  const current = readBoard(dir, screenIds);
  if (current.base !== body.base) return fail(409, 'The board changed. Open the page and try again.');
  if (current.errs.length) return fail(400, current.errs[0]);
  const selected = screens.find((screen) => screen.id === body.screen);
  if (make && !selected) return fail(404, 'That screen is no longer in the project.');
  const value = current.board ?? (make ? body.board ?? initialVariationBoard(manifest) : null);
  const error = checkBoard(value, screenIds).errs[0];
  if (error) return fail(400, error);
  const board = pruneBoard(value, screenIds);
  const commentsFile = path.join(dir, commentsName);
  const commentsText = read(commentsFile);
  const store = readStore(commentsText);
  let next;

  if (make) {
    const screen = screens.find(({ id }) => id === selected.variantOf) ?? selected;
    const hasScreen = (page) => page.items.some((item) => item.screen === selected.id);
    const source = board.pages.find((page) => page.id === body.page && hasScreen(page)) ??
      board.pages.find(hasScreen) ?? board.pages[0];
    const id = 'c' + randomUUID();
    next = makeVariationPage(board, source, manifest, screen, { count: body.count, brief }, id);
    const context = {
      kind: 'variations', page: next.page.id, screen: screen.id, path: screen.path, brief, keep: [...new Set(body.keep)],
      variants: next.variants.map(({ id, variant }) => ({ id, variant })),
      source: sourceHint(body.source), appFolder: manifest.app?.serve,
    };
    const at = new Date().toISOString();
    const author = typeof body.author === 'string' ? body.author.slice(0, 60).trim() || 'Someone' : 'Someone';
    const comment = {
      id, author, created: at, anchor: { view: 'canvas', page: next.page.id, screen: next.variants[0].id },
      context, text: variationTaskText(context, screen.title || screen.id), task: { to: 'agent' },
    };
    applyOps(store, [{ op: 'add', comment }, { op: 'send', id, by: author, at }]);
  } else {
    const page = board.pages.find(({ id }) => id === body.page);
    const task = store.comments.find(({ id }) => id === body.request);
    next = page && cancelVariationPage(board, page, manifest, task);
    if (!next) return fail(409, 'This request is no longer pending.');
    applyOps(store, [{ op: 'delete', id: task.id }]);
  }

  const boardText = serializeBoard(next.board);
  const boardWrite = [path.join(dir, BOARD_FILE), current.text ?? null, boardText];
  const manifestWrite = [manifestFile, manifestText, JSON.stringify(next.manifest, null, 2) + '\n'];
  const commentsWrite = [commentsFile, commentsText, JSON.stringify(store, null, 2) + '\n'];
  const files = make ? [manifestWrite, boardWrite, commentsWrite] : [commentsWrite, boardWrite, manifestWrite];
  if (!replaceFiles(files)) return fail(409, 'The project changed on disk. Try again.');
  return { status: 200, board: next.board, base: createHash('sha256').update(boardText).digest('hex'), page: next.page.id };
}
