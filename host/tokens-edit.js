// Phase C: suggesting token changes on the Tokens page. The edit form (in the detail panel) and the suggestions tray
// (Claude's composer feel: one calm box, a note, Send to agent). Edits are a preview; an agent makes them in the source.
import { h } from './util.js';
import { checkTokenEdit, describeTokenEdit, parseColor } from './tokens-core.js';

const TYPES = [['color', 'Colour'], ['dimension', 'Dimension'], ['fontFamily', 'Font family'], ['fontWeight', 'Font weight'],
  ['number', 'Number'], ['duration', 'Duration'], ['cubicBezier', 'Easing'], ['shadow', 'Shadow'], ['typography', 'Typography'], ['', 'Other']];
const SPARK = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 1.8l1.5 4.2 4.2 1.5-4.2 1.5L8 13.2 6.5 9 2.3 7.5 6.5 6z"/></svg>';

const hex6 = (v) => {
  const c = parseColor(String(v ?? ''));
  return c ? '#' + c.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('') : '#000000';
};
const asText = (v) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const fromText = (s, type) => {
  const t = s.trim();
  if (!t) return null;
  if ((type === 'shadow' || type === 'typography') && /^[[{]/.test(t)) { try { return JSON.parse(t); } catch { return t; } }
  return t;
};

/**
 * The form for a new token (token null) or a change to one. modes: the project's modes (light, dark…).
 * onSave(edit) gets { op, path, from?, to }; returns false to stay open. tokens: the list, for name checks.
 */
export function tokenForm({ token, modes, tokens, defaults = {}, onSave, onCancel }) {
  const isNew = !token;
  const type0 = token?.type ?? defaults.type ?? 'color';
  const name = h('input', { class: 'fs-input tk-f-name', value: token?.path ?? defaults.path ?? '', placeholder: 'color.brand.primary', 'aria-label': 'Token name', spellcheck: 'false', autocomplete: 'off' });
  const type = h('select', { class: 'fs-input', 'aria-label': 'Type' }, ...TYPES.map(([v, l]) => h('option', { value: v, selected: v === (type0 || '') }, l)));
  const desc = h('textarea', { class: 'fs-input tk-f-desc', rows: 2, placeholder: 'What it’s for (optional)', 'aria-label': 'Description' });
  desc.value = token?.description ?? '';
  const columns = modes.length ? modes : [null];
  const values = new Map();
  const valuesEl = h('div', { class: 'tk-f-values' });
  const error = h('p', { class: 'tk-f-error', role: 'alert', hidden: true });

  function valueRow(mode) {
    const current = mode ? token?.modes?.[mode] ?? token?.value : token?.value;
    const input = h('input', { class: 'fs-input tk-f-value', value: asText(current ?? defaults.value ?? ''), 'aria-label': `Value${mode ? ' (' + mode + ')' : ''}`, spellcheck: 'false', autocomplete: 'off', placeholder: placeholder() });
    const picker = h('input', { type: 'color', class: 'tk-f-picker', 'aria-label': `Pick a colour${mode ? ' (' + mode + ')' : ''}`, value: hex6(current) });
    const chip = h('label', { class: 'tk-f-swatch', title: 'Pick a colour' }, picker);
    const paintChip = () => { chip.style.setProperty('--sw', input.value.trim() || 'transparent'); };
    picker.addEventListener('input', () => { input.value = picker.value; paintChip(); });
    input.addEventListener('input', () => { const c = parseColor(input.value); if (c) picker.value = hex6(input.value); paintChip(); });
    paintChip();
    values.set(mode, input);
    const row = h('div', { class: 'tk-f-row' }, h('span', { class: 'tk-f-mode' }, mode || 'Value'), h('div', { class: 'tk-f-field' }, chip, input));
    row.dataset.type = type.value;
    return row;
  }
  function placeholder() {
    return { color: '#2563eb or {color.blue.600}', dimension: '16px or 1rem', fontFamily: 'Inter, sans-serif', fontWeight: '600', number: '1.5',
      duration: '200ms', cubicBezier: '[0.2, 0, 0, 1]', shadow: '0 2px 8px rgba(0,0,0,.12)', typography: '{"fontSize":"16px","fontWeight":600}' }[type.value] || 'value';
  }
  const paintValues = () => {
    const keep = new Map([...values].map(([m, i]) => [m, i.value]));
    values.clear();
    valuesEl.replaceChildren(...columns.map((m) => { const r = valueRow(m); if (keep.has(m)) { values.get(m).value = keep.get(m); values.get(m).dispatchEvent(new Event('input')); } return r; }));
    valuesEl.dataset.type = type.value;
  };
  type.addEventListener('change', paintValues);
  paintValues();

  function collect() {
    const path = name.value.trim();
    const to = { path, type: type.value || null, description: desc.value.trim() };
    if (modes.length) {
      to.modes = Object.fromEntries(columns.map((m) => [m, fromText(values.get(m).value, type.value)]).filter(([, v]) => v != null));
      // The base value is the first mode's (light), so it reads well without a mode.
      to.value = to.modes[columns[0]] ?? Object.values(to.modes)[0] ?? null;
    } else to.value = fromText(values.get(null).value, type.value);
    if (isNew) return { op: 'create', path, to };
    const from = { path: token.path, type: token.type, value: token.value, modes: token.modes, description: token.description || '' };
    // Only what changed.
    const diff = {};
    if (path !== token.path) diff.path = path;
    if ((to.type || null) !== (token.type || null)) diff.type = to.type;
    if (to.description !== (token.description || '')) diff.description = to.description;
    if (!modes.length && asText(to.value) !== asText(token.value)) diff.value = to.value;
    if (modes.length) {
      const changed = Object.fromEntries(Object.entries(to.modes).filter(([m, v]) => asText(v) !== asText(token.modes?.[m] ?? token.value)));
      if (Object.keys(changed).length) diff.modes = changed;
    }
    return { op: 'update', path: token.path, from, to: diff };
  }

  const save = h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Suggest token' : 'Save suggestion');
  const form = h('form', { class: 'tk-form', 'aria-label': isNew ? 'New token' : `Edit ${token.path}` },
    h('div', { class: 'tk-f-head' }, h('small', { class: 'muted' }, isNew ? 'New token' : 'Edit token'), h('h2', null, isNew ? 'Suggest a token' : token.path)),
    h('label', { class: 'tk-f-label' }, h('span', null, 'Name'), name),
    h('label', { class: 'tk-f-label' }, h('span', null, 'Type'), type),
    h('div', { class: 'tk-f-label' }, h('span', null, columns.length > 1 ? 'Values' : 'Value'), valuesEl),
    h('label', { class: 'tk-f-label' }, h('span', null, 'Description'), desc),
    error,
    h('p', { class: 'tk-f-hint muted' }, 'This is a suggestion: your token files don’t change until the agent makes it.'),
    h('div', { class: 'tk-f-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: onCancel }, 'Cancel'), save));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const edit = collect();
    if (edit.op === 'update' && !Object.keys(edit.to).length) { onCancel(); return; }
    const errs = checkTokenEdit(edit.op === 'update' ? { ...edit, to: { ...edit.to, ...(edit.to.modes && { modes: edit.to.modes }) } } : edit, tokens);
    if (errs.length) { error.textContent = errs.join(' '); error.hidden = false; return; }
    if (onSave(edit) === false) return;
  });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); }
  });
  requestAnimationFrame(() => (isNew ? name : values.values().next().value)?.focus());
  return form;
}

/**
 * The suggestions tray, floating at the bottom of the Tokens page. edits: the pending suggestions (with task ids once sent).
 * opts: { sent(task) → 'open'|'done'|null, onSend(note), onDiscard(), onOpen(path), onUndo(path), canSend }
 */
export function suggestionTray(edits, opts) {
  const pending = edits.filter((e) => !e.task);
  const sent = edits.filter((e) => e.task);
  if (!edits.length) return null;
  const note = h('textarea', { class: 'tk-tray-note', rows: 1, placeholder: pending.length ? 'Add a note for the agent (optional)' : '', 'aria-label': 'Note for the agent' });
  note.value = opts.note || '';
  note.addEventListener('input', () => { opts.onNote?.(note.value); note.style.height = 'auto'; note.style.height = Math.min(note.scrollHeight, 120) + 'px'; });
  note.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); opts.onSend(note.value); } });
  const list = h('ol', { class: 'tk-tray-list' }, ...edits.map((e) => h('li', { class: e.task ? 'sent' : '' },
    h('span', { class: 'tk-tray-op tk-op-' + (e.op === 'update' && e.to?.path && e.to.path !== e.path && e.to.value == null && !e.to.modes ? 'rename' : e.op) }, { create: 'New', update: 'Edit', delete: 'Remove' }[e.op]),
    h('button', { class: 'tk-tray-line', title: describeTokenEdit(e), onclick: () => opts.onOpen(e.op === 'create' ? e.to?.path || e.path : e.to?.path || e.path) }, describeTokenEdit(e)),
    e.task ? h('span', { class: 'tk-tray-state' }, opts.sent(e.task) === 'done' ? 'Done · review' : 'Sent')
      : h('button', { class: 'tk-tray-undo', title: 'Undo this suggestion', 'aria-label': `Undo ${e.path}`, onclick: () => opts.onUndo(e.path) }, 'Undo'))));
  const open = h('details', { class: 'tk-tray-details' }, h('summary', null,
    h('span', { class: 'tk-tray-ico', html: SPARK }),
    h('b', null, pending.length ? `${pending.length} suggested ${pending.length === 1 ? 'change' : 'changes'}` : `${sent.length} sent to the agent`),
    pending.length && sent.length ? h('span', { class: 'muted' }, ` · ${sent.length} sent`) : null), list);
  if (opts.expanded) open.open = true;
  open.addEventListener('toggle', () => opts.onExpand?.(open.open));
  const send = h('button', { class: 'btn primary', disabled: !pending.length || !opts.canSend, title: opts.canSend ? 'One task for the agent with every change' : 'Comments are off here', onclick: () => opts.onSend(note.value) }, 'Send to agent');
  return h('div', { class: 'tk-tray' + (pending.length ? '' : ' waiting'), role: 'region', 'aria-label': 'Suggested token changes' },
    open,
    pending.length ? h('div', { class: 'tk-tray-compose' }, note,
      h('div', { class: 'tk-tray-actions' }, h('button', { class: 'btn ghost', onclick: opts.onDiscard }, 'Discard'), send))
      : h('p', { class: 'tk-tray-wait', role: 'status' }, 'Waiting for the agent. The page shows the files as they are once it’s done.'));
}
