import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { BOARD_FILE, checkBoard, pruneBoard, replacePage, serializeBoard } from '../host/board-core.js';
import { checkVariants, cleanVariants, createIteration, promotionKey, promotionPlan } from '../host/variants-core.js';
import { readBoard } from './board.mjs';

export function saveVariants(dir, manifestName, body, comments) {
  const fail = (status, error) => ({ status, error });
  if (!body || !['duplicate', 'cleanup'].includes(body.action) || typeof body.page !== 'string' ||
      !(body.base === null || typeof body.base === 'string') ||
      (body.unplaced !== undefined && !Array.isArray(body.unplaced)) ||
      (body.selected !== undefined && (!Array.isArray(body.selected) || body.selected.some((id) => typeof id !== 'string')))) {
    return fail(400, 'Choose a page and an iteration action.');
  }
  const manifestFile = path.join(dir, manifestName);
  const manifestBytes = fs.readFileSync(manifestFile);
  const manifest = JSON.parse(manifestBytes);
  if (manifest.canvas?.render === 'app') return fail(400, 'This Canvas is owned by the app.');
  const screens = manifest.screens || [];
  const screenIds = screens.map((sc) => sc.id);
  const invalid = checkVariants(screens)[0];
  if (invalid) return fail(400, invalid);
  const current = readBoard(dir, screenIds);
  if (current.base !== body.base) return fail(409, 'The board changed. Open the page and try again.');
  const value = current.board ?? (body.base === null && body.action === 'duplicate' ? body.board : null);
  const error = current.errs[0] || checkBoard(value, screenIds).errs[0];
  if (error) return fail(400, error);
  const board = pruneBoard(value, screenIds);
  const page = board.pages.find((p) => p.id === body.page);
  if (!page) return fail(404, 'That page is no longer on the board.');
  let next;
  if (body.action === 'duplicate') {
    const extras = body.unplaced || [];
    const placed = new Set(board.pages.flatMap((p) => p.items.filter((i) => i.type === 'screen').map((i) => i.screen)));
    if (extras.length && (board.pages[0] !== page ||
        extras.some((i) => i?.type !== 'screen' || !screenIds.includes(i.screen) || placed.has(i.screen)))) {
      return fail(409, 'A screen’s placement changed. Open the page and try again.');
    }
    const source = extras.length ? { ...page, items: [...page.items, ...extras] } : page;
    const layoutError = extras.length && checkBoard(replacePage(board, source), screenIds).errs[0];
    if (layoutError) return fail(400, layoutError);
    try { next = createIteration(board, source, manifest, body.selected && new Set(body.selected)); }
    catch (err) { return fail(400, err.message); }
  } else {
    if (page.iteration?.status !== 'final' || page.iteration.promoted) return fail(400, 'Choose a final iteration to clean up.');
    const plan = promotionPlan(board, page, screens);
    const accepted = comments.some((c) => c.context?.kind === 'promote-iteration' && c.context.page === page.id &&
      c.context.versions === promotionKey(plan) && c.task?.status === 'done' && c.resolved);
    if (!plan.final.length || !accepted) return fail(409, 'Approve the agent’s changes before cleaning up.');
    next = cleanVariants(board, page, manifest, plan);
  }
  const boardFile = path.join(dir, BOARD_FILE);
  const boardText = serializeBoard(next.board);
  const manifestWrite = [manifestFile, JSON.stringify(next.manifest, null, 2) + '\n', manifestBytes];
  const boardWrite = [boardFile, boardText, current.text];
  // Create screen definitions before placing them. During cleanup, repoint placements first.
  const files = body.action === 'duplicate' ? [manifestWrite, boardWrite] : [boardWrite, manifestWrite];
  const temps = files.map(([file]) => path.join(dir, `.${path.basename(file)}.${randomUUID()}.tmp`));
  try {
    for (const [i, [, data]] of files.entries()) fs.writeFileSync(temps[i], data, { flag: 'wx' });
    if (readBoard(dir, screenIds).base !== current.base || !fs.readFileSync(manifestFile).equals(manifestBytes)) {
      return fail(409, 'The project changed on disk. Try again.');
    }
    fs.renameSync(temps[0], files[0][0]);
    try { fs.renameSync(temps[1], files[1][0]); }
    catch (err) {
      // Restore the first file if replacing the second fails.
      const [file, , previous] = files[0];
      fs.writeFileSync(temps[0], previous, { flag: 'wx' });
      fs.renameSync(temps[0], file);
      throw err;
    }
  } finally {
    for (const temp of temps) fs.rmSync(temp, { force: true });
  }
  return { status: 200, board: next.board, base: createHash('sha256').update(boardText).digest('hex'), page: next.page?.id ?? page.id };
}
