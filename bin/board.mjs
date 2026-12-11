import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { BOARD_FILE, checkBoard, pruneBoard, serializeBoard } from '../host/board-core.js';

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
