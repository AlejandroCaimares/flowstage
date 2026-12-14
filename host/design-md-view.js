// DESIGN.md on the Tokens page: the status call and the Import dialog (a diff the owner accepts, per token).
import { h } from './util.js';

const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
export const loadDesignMd = () => fetch('__fs/design-md', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const post = (path, body) => fetch('__fs/design-md/' + path, { method: 'POST', body: JSON.stringify(body || {}) }).then((r) => r.json()).catch(() => null);
export const exportDesignMd = () => post('export');
export const importDesignMd = (keys) => post('import', { keys });

const show = (v) => (v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(', ') : String(v));

/** opts: { status, onImport(keys) → Promise<string|true> }. Every change starts ticked; untick what to leave. */
export function openDesignMdImport(status, { onImport }) {
  const rows = [...status.diff.changed.map((c) => ({ ...c, kind: 'Changed' })), ...status.diff.added.map((a) => ({ ...a, kind: 'New token' }))];
  const on = new Set(rows.map((r) => `${r.group}:${r.key}`));
  const apply = h('button', { class: 'btn primary', type: 'button' }, '');
  const error = h('p', { class: 'tk-sync-warn', role: 'alert', hidden: true });
  const paint = () => { apply.textContent = on.size ? `Import ${on.size} ${on.size === 1 ? 'change' : 'changes'}` : 'Nothing ticked'; apply.disabled = !on.size; };
  const list = h('div', { class: 'tk-lib-list' }, ...(rows.length ? rows.map((r) => {
    const key = `${r.group}:${r.key}`;
    return h('label', { class: 'tk-lib-row' },
      h('input', { type: 'checkbox', checked: true, onchange: (e) => { e.target.checked ? on.add(key) : on.delete(key); paint(); } }),
      h('code', null, r.path), h('span', { class: 'muted' }, r.kind === 'New token' ? `new: ${show(r.to)}` : `${show(r.from)} → ${show(r.to)}`));
  }) : [h('p', { class: 'muted' }, 'DESIGN.md says what the token files say.')]));
  const dialog = h('dialog', { class: 'tk-sync tk-lib-dialog', 'aria-labelledby': 'tk-dmd-title', onclose: () => dialog.remove(), onkeydown: (e) => e.stopPropagation() },
    h('header', { class: 'tk-sync-head' },
      h('div', null, h('h2', { id: 'tk-dmd-title' }, `Import from ${status.file}`),
        h('p', { class: 'muted' }, 'Token files stay the source of truth. Ticked changes are written into them; a changed alias becomes a plain value. New tokens go in tokens/design-md.tokens.json.')),
      h('button', { class: 'tk-copy', type: 'button', 'aria-label': 'Close', html: CLOSE, onclick: () => dialog.close() })),
    list, error,
    h('footer', { class: 'tk-sync-foot' }, h('span', { class: 'tk-sync-spacer' }), h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Close'), apply));
  apply.onclick = async () => {
    apply.disabled = true;
    error.hidden = true;
    const msg = await onImport([...on]);
    if (msg === true) dialog.close(); else { error.textContent = msg || 'Could not import.'; error.hidden = false; apply.disabled = false; }
  };
  paint();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
