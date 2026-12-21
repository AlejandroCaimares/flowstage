import { boardChanges, itemVersion, replayBoardChanges } from './board-merge-core.js';
import { BOARD_FILE, boardHistory, checkBoard } from './board-core.js';
import { dedupeKindPages } from './pages-core.js';

// The session lasts across view changes. An edit or drag holds the loaded base until
// it's sent, so the server can reject a stale write even if the watch event arrives first.
export function createBoardStore(ctx) {
  const history = boardHistory();
  let current = null, persisted = null, initial = null, base = null, local = false, canWrite = false, valid = false;
  let dirty = false, saving = false, held = false, writingVariants = false, refreshWanted = false, timer, readToken = 0;
  const changed = (source) => ctx.view?.onBoard?.(source);
  const enabled = () => ctx.manifest.canvas?.render !== 'app';
  const editable = () => enabled() && canWrite && valid && !ctx.static && !ctx.design?.isDev() && !writingVariants;
  const diskToast = 'The board changed on disk; reloaded.';

  function accept(data, { preserve = false } = {}) {
    base = data.base;
    valid = !data.errs.length;
    local = data.local;
    canWrite = data.editable ?? local;
    if (valid || !preserve) persisted = current = data.board;
    if (!valid) ctx.toast(data.errs[0], 'error', 6000);
  }

  // One Tokens, Components and Docs page per project: archive extras on load and say so.
  function tidyKinds() {
    if (!editable() || !current) return;
    const { board, archived } = dedupeKindPages(current);
    if (!archived.length) return;
    schedule(board);
    ctx.toast(`Archived ${archived.length} extra design-system page${archived.length > 1 ? 's' : ''}: ${archived.map((p) => p.name).join(', ')}. A project keeps one Tokens, Components and Docs page.`, 'info', 8000);
  }

  async function refresh(initial = false) {
    if (!enabled()) return;
    if (held || dirty || saving || writingVariants) { refreshWanted = true; return; }
    if (ctx.static && !ctx.manifest.__board) return;
    refreshWanted = false;
    const token = ++readToken;
    try {
      const res = await fetch(ctx.static ? BOARD_FILE : '__fs/board', { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load the saved board.');
      const value = await res.json();
      const data = ctx.static
        ? { board: value, ...checkBoard(value, (ctx.manifest.screens || []).map((screen) => screen.id)), local: false }
        : value;
      if (token !== readToken) return;
      if (held || dirty || saving || writingVariants) { refreshWanted = true; return; }
      if (!initial && data.base === base && valid === !data.errs.length && (data.editable ?? data.local) === canWrite) return;
      accept(data, { preserve: !initial });
      history.clear();
      changed('disk');
      tidyKinds();
    } catch {
      ctx.toast('Could not load the saved board.', 'error');
    }
  }

  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (saving || !dirty || !editable()) return;
    saving = true;
    dirty = false;
    const snapshot = current;
    const previous = persisted || initial;
    const changes = persisted ? boardChanges(persisted, snapshot) : null;
    try {
      const request = changes ? { base, changes } : { ...snapshot, base };
      const body = JSON.stringify({ ...request, by: ctx.mp?.id });
      const res = await fetch('__fs/board', { method: 'POST', body, keepalive: new Blob([body]).size < 60_000 });
      const data = await res.json();
      if (res.status === 409 || res.ok) {
        const localNext = current;
        const conflicted = res.status === 409;
        if (!conflicted && itemVersion(data.board) === itemVersion(snapshot)) {
          base = data.base;
          persisted = data.board;
        } else {
          clearTimeout(timer);
          timer = null;
          history.clear();
          const from = conflicted ? previous : snapshot;
          accept(data);
          const replay = from && data.board ? replayBoardChanges(from, localNext, data.board) : null;
          if (replay && itemVersion(replay.board) !== itemVersion(data.board)) {
            schedule(replay.board);
          } else {
            dirty = false;
            changed('disk');
          }
          const names = [...new Set(replay?.conflicts.map((id) => data.authors?.[id] || 'another editor') || [])];
          if (names.length) ctx.toast('Changed by ' + names.join(', '));
          else if (conflicted && !replay) ctx.toast(diskToast);
        }
      } else if (res.status === 403 || res.status === 400) {
        dirty = false;
        ctx.toast(data.errs?.[0] || 'Could not save the board.', 'error');
        refreshWanted = true;
        base = undefined; // reload even if only the access level changed
      } else throw new Error(data.errs?.[0] || 'Could not save the board.');
    } catch (err) {
      dirty = true;
      ctx.toast(err.message || 'Could not save the board.', 'error', 6000);
      return;
    } finally { saving = false; }
    if (dirty && !timer) void flush();
    else if (refreshWanted) void refresh();
  }

  function schedule(next) {
    if (next === current) return;
    current = next;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
    changed();
  }

  async function variants(previous, request, onError = (message) => ctx.toast(message, 'error')) {
    if (!local || !editable() || held || saving) {
      onError('Wait for the board to finish saving, then try again.');
      return;
    }
    const snapshot = current;
    await flush();
    if (current !== snapshot || dirty || saving || !editable()) {
      onError('The board changed or could not save. Try again.');
      return;
    }
    writingVariants = true;
    try {
      const variations = request.action.endsWith('-variations');
      const res = await fetch(variations ? '__fs/variations' : '__fs/variants', { method: 'POST', body: JSON.stringify({
        ...request, base, ...(base === null && { board: previous }),
      }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save the iteration.');
      if (variations || request.action === 'cleanup') history.clear();
      else history.record(previous);
      current = persisted = data.board;
      base = data.base;
      return data.page;
    } catch (err) {
      onError(err.message || 'Could not save the iteration.');
    } finally {
      writingVariants = false;
      if (refreshWanted) void refresh();
    }
  }

  if (!ctx.static) window.addEventListener('pagehide', flush);
  return {
    refresh, editable, flush, variants,
    value: () => current,
    hold(ids = []) { held = true; ctx.mp?.editing?.([...ids]); },
    release() { held = false; ctx.mp?.editing?.([]); if (refreshWanted) void refresh(); },
    commit(previous, next) {
      if (previous === next || !editable()) return;
      if (!local && !boardChanges(persisted || previous, next)) {
        ctx.toast('Guests can edit board items only.', 'error');
        return;
      }
      if (!persisted && !initial) initial = previous;
      history.record(previous);
      schedule(next);
    },
    undo(redo) {
      if (current && editable()) schedule(redo ? history.redo(current) : history.undo(current));
    },
  };
}
