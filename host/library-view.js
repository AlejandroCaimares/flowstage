// Design-system library UI, shared by the Tokens page: the "Connected to X" chip and the Pull updates diff dialog.
import { h } from './util.js';
import { diffSummary } from './library-core.js';

const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const ago = (iso) => { const d = Date.now() - Date.parse(iso || ''); return !d || d < 0 ? '' : d < 3.6e6 ? `${Math.max(1, Math.round(d / 6e4))} min ago` : d < 8.64e7 ? `${Math.round(d / 3.6e6)} h ago` : `${Math.round(d / 8.64e7)} d ago`; };

export async function loadLibrary() {
  return fetch('__fs/library', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
}

/** The chip: "Connected to X", with Pull updates (or "Up to date"). `onPull()` opens the dialog. */
export function libraryChip(lib, { editable, onPull }) {
  if (!lib?.connected) return null;
  const name = lib.system?.name || 'design system';
  const state = lib.error || lib.missing ? lib.error || lib.missing : lib.upToDate ? `Up to date${lib.link?.syncedAt ? ' · synced ' + ago(lib.link.syncedAt) : ''}` : null;
  const overrides = lib.diff?.overrides?.length || 0;
  return h('span', { class: 'chip tk-lib-chip', title: `Copied from ${name} (${lib.link?.source?.kind}: ${lib.link?.source?.ref}). Pull-only: changes here never go back to it.` },
    `Connected to ${name}`,
    overrides ? h('span', { class: 'muted' }, ` · ${overrides} ${overrides === 1 ? 'override' : 'overrides'}`) : null,
    state ? h('span', { class: 'muted' }, ' · ' + state) : null,
    editable && !lib.error && !lib.missing && !lib.upToDate ? h('button', { class: 'tk-link', type: 'button', onclick: onPull }, 'Pull updates') : null);
}

/** The diff: added / changed / removed from the library, and tokens the project overrides. `onPull()` → Promise<boolean>. */
export function openPullDialog(lib, { onPull }) {
  const d = lib.diff;
  const section = (title, rows, cls, text) => rows.length ? [h('h3', null, `${title} (${rows.length})`),
    ...rows.map((r) => h('div', { class: 'tk-lib-row' }, h('code', { class: cls }, r.path), r.why ? h('span', { class: 'muted' }, r.why) : text ? h('span', { class: 'muted' }, text(r)) : null))] : [];
  const val = (sig) => { try { const o = JSON.parse(sig); const v = o.a ? `{${o.a[0]}}` : o.v; return typeof v === 'object' ? JSON.stringify(v) : String(v); } catch { return ''; } };
  const apply = h('button', { class: 'btn primary', type: 'button' }, d.empty ? 'Update the link' : `Pull ${d.added.length + d.changed.length + d.removed.length} changes`);
  const error = h('p', { class: 'tk-sync-warn', role: 'alert', hidden: true });
  const dialog = h('dialog', { class: 'tk-sync tk-lib-dialog', 'aria-labelledby': 'tk-lib-title', onclose: () => dialog.remove(), onkeydown: (e) => e.stopPropagation() },
    h('header', { class: 'tk-sync-head' },
      h('div', null, h('h2', { id: 'tk-lib-title' }, `Pull updates from ${lib.system?.name || 'the design system'}`),
        h('p', { class: 'muted' }, diffSummary(d) + '. Your own edits are kept and stay marked as overrides.')),
      h('button', { class: 'tk-copy', type: 'button', 'aria-label': 'Close', html: CLOSE, onclick: () => dialog.close() })),
    h('div', { class: 'tk-lib-list' },
      ...section('Added', d.added, 'tk-lib-add'),
      ...section('Changed', d.changed, '', (r) => `${val(r.from)} → ${val(r.to)}`),
      ...section('Removed', d.removed, 'tk-lib-del'),
      ...section('Kept as overrides', d.kept, ''),
      d.empty && !d.kept.length ? h('p', { class: 'muted' }, 'Nothing changed in the token files. Docs or Storybook may still have changed.') : null),
    error,
    h('footer', { class: 'tk-sync-foot' }, h('span', { class: 'tk-sync-spacer' }), h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Close'), apply));
  apply.onclick = async () => {
    apply.disabled = true;
    error.hidden = true;
    const msg = await onPull();
    if (msg === true) dialog.close(); else { error.textContent = msg || 'Could not pull.'; error.hidden = false; apply.disabled = false; }
  };
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
