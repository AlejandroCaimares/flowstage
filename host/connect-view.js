// Connect dialogs for an empty design-system page: a Figma file, or a design system from this computer's library.
// Both write only through the local dev server; a guest or a static copy never sees them.
import { h } from './util.js';

const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

async function post(path, body) {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body || {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) throw new Error(data.error || 'Could not connect.');
  return data;
}

/** Pick one or more text files and copy them into the project through `endpoint`. Resolves null when cancelled. */
export function uploadFiles({ accept, endpoint }) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple: true });
    input.style.cssText = 'position:fixed;left:-9999px;top:0';
    input.addEventListener('change', async () => {
      const files = [...(input.files || [])];
      input.remove();
      if (!files.length) { resolve(null); return; }
      try {
        const payload = [];
        for (const file of files) payload.push({ name: file.name, text: await file.text() });
        resolve(await post(endpoint, { files: payload }));
      } catch (err) { resolve({ error: err.message }); }
    }, { once: true });
    document.body.append(input);
    input.click();
  });
}

function dialogShell(id, title, copy, body, actions) {
  const error = h('p', { class: 'tk-sync-warn', role: 'alert', hidden: true });
  const dialog = h('dialog', { class: 'tk-sync tk-connect', 'aria-labelledby': id, onclose: () => dialog.remove(), onkeydown: (e) => e.stopPropagation() },
    h('header', { class: 'tk-sync-head' },
      h('div', null, h('h2', { id }, title), h('p', { class: 'muted' }, copy)),
      h('button', { class: 'tk-copy', type: 'button', 'aria-label': 'Close', html: CLOSE, onclick: () => dialog.close() })),
    h('div', { class: 'tk-connect-body' }, body, error),
    h('footer', { class: 'tk-sync-foot' }, h('span', { class: 'tk-sync-spacer' }), actions.cancel, actions.go));
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, error };
}

/** Paste a Figma file link; the server writes it into flowstage.json. */
export function openFigmaConnect({ onConnected } = {}) {
  const input = h('input', { class: 'fs-input', type: 'text', placeholder: 'https://www.figma.com/design/… or a file key', 'aria-label': 'Figma file link', autofocus: true });
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Cancel');
  const go = h('button', { class: 'btn primary', type: 'button' }, 'Connect Figma');
  const { dialog, error } = dialogShell('tk-connect-figma', 'Connect Figma',
    'Paste a Figma file link. Flowstage saves the file key in flowstage.json, then reads its variables with FIGMA_TOKEN, or sends a sync task to your agent. The token stays on this computer.',
    h('label', { class: 'tk-field' }, h('span', null, 'Figma file'), input), { cancel, go });
  cancel.onclick = () => dialog.close();
  const submit = async () => {
    if (go.disabled) return;
    error.hidden = true; go.disabled = true; go.textContent = 'Connecting…';
    try { const data = await post('__fs/figma/connect', { file: input.value }); dialog.close(); await onConnected?.(data); }
    catch (err) { error.textContent = err.message; error.hidden = false; go.disabled = false; go.textContent = 'Connect Figma'; }
  };
  go.onclick = submit;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  setTimeout(() => input.focus(), 0);
}

/** Paste a Storybook URL or a build folder; the server writes components.storybook. */
export function openStorybookConnect({ onConnected } = {}) {
  const input = h('input', { class: 'fs-input', type: 'text', placeholder: 'https://… or storybook-static/', 'aria-label': 'Storybook URL or build folder', autofocus: true });
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Cancel');
  const go = h('button', { class: 'btn primary', type: 'button' }, 'Connect Storybook');
  const { dialog, error } = dialogShell('tk-connect-storybook', 'Connect Storybook',
    'Paste a Storybook URL, or a build folder such as storybook-static/. Flowstage saves it in flowstage.json and reads its index.',
    h('label', { class: 'tk-field' }, h('span', null, 'Storybook'), input), { cancel, go });
  cancel.onclick = () => dialog.close();
  const submit = async () => {
    if (go.disabled) return;
    error.hidden = true; go.disabled = true; go.textContent = 'Connecting…';
    try { const data = await post('__fs/components/connect', { storybook: input.value }); dialog.close(); await onConnected?.(data); }
    catch (err) { error.textContent = err.message; error.hidden = false; go.disabled = false; go.textContent = 'Connect Storybook'; }
  };
  go.onclick = submit;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  setTimeout(() => input.focus(), 0);
}

const KINDS = [['folder', 'A folder on this computer'], ['git', 'A Git URL'], ['figma', 'A Figma file'], ['storybook', 'A Storybook URL'], ['design-md', 'A DESIGN.md file']];const PLACEHOLDER = { folder: '~/Design systems/Acme', git: 'https://github.com/team/design-system', figma: 'https://www.figma.com/design/…', storybook: 'https://storybook.example.com or storybook-static/', 'design-md': '~/…/DESIGN.md' };

/** Pick a design system already on this computer, or add a new one by folder or URL. */
export function openLibraryConnect({ onConnected } = {}) {
  const systems = h('select', { class: 'fs-input', 'aria-label': 'Design system' });
  systems.append(h('option', { value: '' }, 'Loading design systems…'));
  const kind = h('select', { class: 'fs-input', 'aria-label': 'Design system source' },
    ...KINDS.map(([value, text]) => h('option', { value }, text)));
  const ref = h('input', { class: 'fs-input', type: 'text', placeholder: PLACEHOLDER.folder, 'aria-label': 'Where the design system is' });
  kind.addEventListener('change', () => { ref.placeholder = PLACEHOLDER[kind.value] || ''; });
  const name = h('input', { class: 'fs-input', type: 'text', placeholder: 'Optional', 'aria-label': 'Design system name' });
  const fields = h('div', { class: 'tk-connect-grid' },
    h('label', { class: 'tk-field' }, h('span', null, 'From'), kind),
    h('label', { class: 'tk-field' }, h('span', null, 'Where'), ref),
    h('label', { class: 'tk-field' }, h('span', null, 'Name'), name));
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Cancel');
  const go = h('button', { class: 'btn primary', type: 'button' }, 'Connect');
  const mode = h('select',{class:'fs-input','aria-label':'Connection mode'},
    h('option',{value:'extended'},'Extended · keep local overrides'),
    h('option',{value:'linked'},'Linked · block pulls on local edits'),
    h('option',{value:'detached'},'Detached · independent copy'));
  const { dialog, error } = dialogShell('tk-connect-library', 'Connect a design system',
    'Folder and Git sources support all three modes. Other sources use Extended.',
    [h('label', { class: 'tk-field' }, h('span', null, 'Design system'), systems), fields, h('label',{class:'tk-field'},h('span',null,'Connection'),mode)], { cancel, go });
  cancel.onclick = () => dialog.close();
  const showNew = () => { fields.hidden = systems.value !== '__new'; go.textContent = systems.value === '__new' ? 'Add and connect' : 'Connect'; };
  systems.addEventListener('change', showNew);
  fetch('__fs/design-systems', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((data) => {
    const list = data?.systems || [];
    systems.replaceChildren(
      ...(list.length ? [h('option', { value: '' }, 'Choose a design system…'), ...list.map((s) => h('option', { value: s.id }, `${s.name} · ${s.source?.kind || 'source'}`))] : []),
      h('option', { value: '__new' }, list.length ? 'Add a new one…' : 'Add a design system'));
    systems.value = list.length ? '' : '__new';
    showNew();
  }).catch(() => {
    systems.replaceChildren(h('option', { value: '__new' }, 'Add a design system'));
    systems.value = '__new'; showNew();
  });
  const submit = async () => {
    if (go.disabled) return;
    error.hidden = true;
    const chosen = systems.value;
    const body = chosen && chosen !== '__new' ? { id: chosen } : { kind: kind.value, ref: ref.value, name: name.value };
    body.mode = mode.value;
    if (!chosen || (chosen === '__new' && !String(ref.value).trim())) { error.textContent = 'Choose a design system, or say where the new one is.'; error.hidden = false; return; }
    go.disabled = true; const label = go.textContent; go.textContent = 'Connecting…';
    try { const data = await post('__fs/design-systems/connect', body); dialog.close(); await onConnected?.(data); }
    catch (err) { error.textContent = err.message; error.hidden = false; go.disabled = false; go.textContent = label; }
  };
  go.onclick = submit;
  setTimeout(() => systems.focus(), 0);
}
