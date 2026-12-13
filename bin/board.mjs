import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mergeBoardChanges } from '../host/board-merge-core.js';
import { BOARD_FILE, checkBoard, knownBoardItem, pruneBoard, serializeBoard } from '../host/board-core.js';

export function readBoard(dir, screenIds) {
  let bytes;
  try { bytes = fs.readFileSync(path.join(dir, BOARD_FILE)); }
  catch (err) {
    if (err.code === 'ENOENT') return { board: null, base: null, errs: [], warns: [] };
    throw err;
  }
  const base = createHash('sha256').update(bytes).digest('hex');
  const text = bytes.toString('utf8');
  let board;
  try { board = JSON.parse(text); }
  catch (err) { return { board: null, base, errs: [`${BOARD_FILE}: ${err.message}`], warns: [] }; }
  const { errs, warns } = checkBoard(board, screenIds);
  return { board: errs.length ? null : board, base, errs, warns, text };
}

export function saveBoard(dir, screenIds, value, base) {
  const current = readBoard(dir, screenIds);
  if (current.base !== base) return { status: 409, ...current };
  const { errs } = checkBoard(value, screenIds);
  if (errs.length) return { status: 400, errs };
  const board = pruneBoard(value, screenIds);
  const text = serializeBoard(board);
  const nextBase = createHash('sha256').update(text).digest('hex');
  if (nextBase !== base) {
    const file = path.join(dir, BOARD_FILE);
    const temp = path.join(dir, `.${BOARD_FILE}.${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, text, { flag: 'wx' });
      // Recheck after preparing the temp file. On conflict, keep the version already on disk.
      const latest = readBoard(dir, screenIds);
      if (latest.base !== base) return { status: 409, ...latest };
      fs.renameSync(temp, file);
    } finally { fs.rmSync(temp, { force: true }); }
  }
  return { status: 200, base: nextBase, board, errs: [] };
}


export function saveBoardChanges(dir, screenIds, changes, { guest = false } = {}) {
  const invalid = () => ({ status: 400, errs: ['Expected changed board items and their base versions.'] });
  if (!Array.isArray(changes) || changes.length > 3000) return invalid();
  const unique = new Set();
  for (const change of changes) {
    if (!change || typeof change.page !== 'string' || typeof change.id !== 'string' || unique.has(change.id) ||
        (change.version !== null && typeof change.version !== 'string') ||
        (change.item !== null && (change.item?.id !== change.id || (guest && !knownBoardItem(change.item))))) return invalid();
    unique.add(change.id);
  }
  const current = readBoard(dir, screenIds);
  if (!current.board) return { status: 409, ...current };
  if (guest && changes.some((change) => current.board.pages.some((page) =>
    page.id === change.page && (page.kind && page.kind !== 'board')))) {
    return { status: 403, errs: ['This page does not accept guest edits.'] };
  }
  const merged = mergeBoardChanges(current.board, changes);
  if (merged.conflicts.length) return { status: 409, ...current, conflicts: merged.conflicts };
  return saveBoard(dir, screenIds, merged.board, current.base);
}
