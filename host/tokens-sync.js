// Code ↔ Figma review: every drift row with the owner's choice of direction, then one task to the agent.
import { h } from './util.js';
import { driftRowId, pickLabels, pickSummary } from './sync-core.js';

const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

/** One row's picker: [code side] [Skip] [Figma side]. `onPick(dir|null)`. */
export function directionPicker(row, current, onPick, { compact = false } = {}) {
  const labels = pickLabels(row);
  const btn = (dir, text) => h('button', {
    type: 'button', class: (current === dir ? 'on ' : '') + 'tk-pick-' + (dir || 'skip'), 'aria-pressed': String(current === dir),
    onclick: (e) => { e.stopPropagation(); onPick(current === dir ? null : dir); },
  }, text);
  return h('div', { class: 'seg tk-pick' + (compact ? ' tk-pick-compact' : ''), role: 'group', 'aria-label': `Direction for ${row.path}${row.mode ? ' ' + row.mode : ''}` },
    btn('code', labels.code), compact ? null : btn(null, 'Skip'), btn('figma', labels.figma));
}

/** How the Figma side will be done, in one line. */
export function routeNote(route) {
  if (route?.kind) return h('p', { class: 'tk-sync-route' }, h('span', { class: 'tk-badge tk-figma-only' }, route.label), h('span', { class: 'muted' },
    route.server ? ` Figma changes go through the "${route.server}" server.` : ' Figma changes go through it (set in flowstage.json).'));
  return h('p', { class: 'tk-sync-route tk-sync-warn' }, 'No Figma MCP found in this project or your agents’ settings. Changes to code still work; for Figma the agent will list what to change by hand. Add the Figma Console MCP to make it automatic.');
}

/**
 * The review dialog. opts: { rows, picks: Map, route, file, value(row, side) → element, onChange(), onSend(picks) → Promise<boolean> }.
 * Picks are shared with the detail panel, so the dialog edits the same Map.
 */
export function openSyncDialog({ rows, picks, route, file, value, sent = new Set(), onChange = () => {}, onSend }) {
  const list = h('div', { class: 'tk-sync-list' });
  const summary = h('span', { class: 'tk-sync-sum muted', role: 'status' });
  const send = h('button', { class: 'btn primary', type: 'button' }, 'Send to agent');
  const byPath = new Map();
  for (const row of rows) { if (!byPath.has(row.path)) byPath.set(row.path, []); byPath.get(row.path).push(row); }

  function set(row, dir) {
    if (dir) picks.set(driftRowId(row), dir); else picks.delete(driftRowId(row));
    paint();
    onChange();
  }
  function setAll(dir) {
    for (const row of rows.filter((r) => !sent.has(driftRowId(r)))) { if (dir) picks.set(driftRowId(row), dir); else picks.delete(driftRowId(row)); }
    paint();
    onChange();
  }
  function paint() {
    list.replaceChildren(...[...byPath].map(([path, rs]) => h('section', { class: 'tk-sync-token' },
      h('h3', null, h('code', null, path), rs.filter((r) => !sent.has(driftRowId(r))).length > 1 && rs.some((r) => r.mode) ? h('span', { class: 'tk-sync-all' },
        h('button', { class: 'tk-link', type: 'button', onclick: () => { for (const r of rs) if (!sent.has(driftRowId(r))) set(r, 'code'); } }, 'all code'), ' · ',
        h('button', { class: 'tk-link', type: 'button', onclick: () => { for (const r of rs) if (!sent.has(driftRowId(r))) set(r, 'figma'); } }, 'all Figma')) : null),
      ...rs.map((row) => {
        const dir = picks.get(driftRowId(row)) || null;
        return h('div', { class: 'tk-sync-row' + (dir ? ' tk-sync-' + dir : '') },
          h('span', { class: 'tk-sync-mode' }, row.mode || 'Value'),
          h('div', { class: 'tk-sync-side tk-sync-codeside' + (dir === 'code' ? ' win' : dir === 'figma' ? ' lose' : '') }, h('small', null, 'Code'), value(row, 'code')),
          h('div', { class: 'tk-sync-side tk-sync-figside' + (dir === 'figma' ? ' win' : dir === 'code' ? ' lose' : '') }, h('small', null, 'Figma'), value(row, 'figma')),
          sent.has(driftRowId(row)) ? h('span', { class: 'tk-sync-sent muted' }, 'Sent to the agent') : directionPicker(row, dir, (d) => set(row, d)));
      }))));
    const s = pickSummary(rows, picks);
    const open = rows.filter((r) => !sent.has(driftRowId(r))).length;
    summary.textContent = s.text + (s.total < open ? ` · ${open - s.total} skipped` : '') + (open < rows.length ? ` · ${rows.length - open} already sent` : '');
    send.disabled = !s.total;
    send.textContent = s.total ? `Send ${s.total} to agent` : 'Send to agent';
  }

  const tokens = byPath.size;
  const dialog = h('dialog', { class: 'tk-sync', 'aria-labelledby': 'tk-sync-title', onclose: () => dialog.remove(), onkeydown: (e) => e.stopPropagation() },
    h('header', { class: 'tk-sync-head' },
      h('div', null, h('h2', { id: 'tk-sync-title' }, 'Code ↔ Figma'),
        h('p', { class: 'muted' }, `${rows.length} ${rows.length === 1 ? 'difference' : 'differences'} in ${tokens} ${tokens === 1 ? 'token' : 'tokens'}${file ? ` · ${file}` : ''}. Pick which side is right for each.`)),
      h('button', { class: 'tk-copy', type: 'button', 'aria-label': 'Close', html: CLOSE, onclick: () => dialog.close() })),
    routeNote(route),
    h('div', { class: 'tk-sync-bulk' }, h('span', { class: 'muted' }, 'Set all:'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => setAll('code') }, 'Code is right'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => setAll('figma') }, 'Figma is right'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => setAll(null) }, 'Clear')),
    list,
    h('footer', { class: 'tk-sync-foot' }, summary, h('span', { class: 'tk-sync-spacer' }),
      h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Close'), send));
  send.onclick = async () => {
    send.disabled = true;
    const ok = await onSend(picks);
    if (ok) dialog.close(); else paint();
  };
  paint();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/**
 * Export to Figma: pick an existing file or "create a new file", see how collections and themes map, send one task.
 * opts: { tokens, modes, route, file (default URL), name, onSend({ file } | { create: true, name }) → Promise<boolean> }.
 */
export function openExportDialog({ tokens, modes, route, file = '', name = '', onSend }) {
  const collections = new Map();
  for (const t of tokens) collections.set(t.collection || 'Tokens', (collections.get(t.collection || 'Tokens') || 0) + 1);
  let create = !file;
  const url = h('input', { class: 'fs-input tk-export-url', type: 'url', placeholder: 'https://www.figma.com/design/…', value: file, 'aria-label': 'Figma file URL' });
  const title = h('input', { class: 'fs-input tk-export-url', type: 'text', value: name ? `${name} tokens` : 'Design tokens', 'aria-label': 'New file name' });
  const send = h('button', { class: 'btn primary', type: 'button' }, 'Send to agent');
  const error = h('p', { class: 'tk-sync-warn', role: 'alert', hidden: true });
  const choice = (value, label, input) => h('label', { class: 'tk-export-choice' },
    h('input', { type: 'radio', name: 'tk-export-target', checked: create === value, onchange: () => { create = value; paint(); } }), h('span', null, label), input);
  const targets = h('div', { class: 'tk-export-targets' });
  function paint() {
    url.disabled = create;
    title.disabled = !create;
    targets.replaceChildren(choice(false, 'An existing Figma file', url), choice(true, 'Create a new file', title));
    send.disabled = !create && !/figma\.com\//.test(url.value);
  }
  url.addEventListener('input', paint);
  const dialog = h('dialog', { class: 'tk-sync tk-export-dialog', 'aria-labelledby': 'tk-export-title', onclose: () => dialog.remove(), onkeydown: (e) => e.stopPropagation() },
    h('header', { class: 'tk-sync-head' },
      h('div', null, h('h2', { id: 'tk-export-title' }, 'Export to Figma'),
        h('p', { class: 'muted' }, `${tokens.length} tokens · ${[...collections].map(([n, c]) => `${n} ${c}`).join(' · ')}${modes.length ? ` · modes ${modes.join(', ')}` : ''}. Code is the source: every token is added to Figma.`)),
      h('button', { class: 'tk-copy', type: 'button', 'aria-label': 'Close', html: CLOSE, onclick: () => dialog.close() })),
    routeNote(route),
    h('p', { class: 'muted' }, 'Each collection becomes a Figma variable collection and each theme a mode. Aliases stay aliases.'),
    targets, error,
    h('footer', { class: 'tk-sync-foot' }, h('span', { class: 'tk-sync-spacer' }), h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Close'), send));
  send.onclick = async () => {
    send.disabled = true;
    error.hidden = true;
    const ok = await onSend(create ? { create: true, name: title.value.trim() } : { file: url.value.trim() });
    if (ok) dialog.close(); else { error.textContent = 'Could not send the task to the agent.'; error.hidden = false; paint(); }
  };
  paint();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
