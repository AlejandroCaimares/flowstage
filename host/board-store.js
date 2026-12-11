import { BOARD_FILE, boardHistory, checkBoard } from './board-core.js';

// The session lasts across view changes. An edit or drag holds the loaded base until
// it's sent, so the server can reject a stale write even if the watch event arrives first.
export function createBoardStore(ctx) {
  const history = boardHistory();
  let current = null, base = null, local = false, valid = false;
  let dirty = false, saving = false, held = false, refreshWanted = false, timer, readToken = 0;
  const changed = (source) => ctx.view?.onBoard?.(source);
  const enabled = () => ctx.manifest.canvas?.render !== 'app';
  const editable = () => enabled() && local && valid && !ctx.guest && !ctx.static;
  const diskToast = 'The board changed on disk; reloaded.';

  function accept(data, { preserve = false } = {}) {
    base = data.base;
    valid = !data.errs.length;
    local = data.local;
    if (valid || !preserve) current = data.board;
    if (!valid) ctx.toast(data.errs[0], 'error', 6000);
  }

  async function refresh(initial = false) {
    if (!enabled()) return;
    if (held || dirty || saving) { refreshWanted = true; return; }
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
      if (held || dirty || saving) { refreshWanted = true; return; }
      if (!initial && data.base === base && valid === !data.errs.length) return;
      accept(data, { preserve: !initial });
      history.clear();
      changed('disk');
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
    try {
      const body = JSON.stringify({ ...snapshot, base });
      const res = await fetch('__fs/board', { method: 'POST', body, keepalive: new Blob([body]).size < 60_000 });
      const data = await res.json();
      if (res.status === 409) {
        clearTimeout(timer);
        timer = null;
        dirty = false;
        history.clear();
        accept(data);
        changed('disk');
        ctx.toast(diskToast);
      } else if (res.ok) {
        base = data.base;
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

  if (!ctx.static) window.addEventListener('pagehide', flush);
  return {
    refresh, editable, flush,
    value: () => current,
    hold() { held = true; },
    release() { held = false; if (refreshWanted) void refresh(); },
    commit(previous, next) {
      if (previous === next || !editable()) return;
      history.record(previous);
      schedule(next);
    },
    undo(redo) {
      if (current && editable()) schedule(redo ? history.redo(current) : history.undo(current));
    },
  };
}
