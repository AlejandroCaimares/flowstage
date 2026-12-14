import { h } from './util.js';
import { resolveRoute } from './routes-path-core.js';

async function responseData(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Flowstage could not finish.');
  return data;
}

// After `flowstage import`, the Canvas opens this sheet once (the import leaves a marker; closing clears it).
let pendingChecked = false;
export async function maybeOpenFindScreens(ctx) {
  if (pendingChecked || ctx.static || ctx.guest || ctx.present || ctx.manifest.type) return;
  pendingChecked = true;
  const { pending } = await fetch('__fs/screens/pending', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
  if (!pending) return;
  const dialog = openFindScreens(ctx);
  dialog.addEventListener('close', () => { fetch('__fs/screens/pending', { method: 'POST' }).catch(() => {}); }, { once: true });
}

export function openFindScreens(ctx) {
  const status = h('p', { class: 'muted', role: 'status' }, 'Reading routes…');
  const list = h('div', { class: 'fs-found-list' });
  const flows = h('div', { class: 'fs-found-flows' });
  const add = h('button', { class: 'btn primary', disabled: true }, 'Add');
  const images = new Set();
  const dialog = h('dialog', { class: 'cv-page-dialog fs-find-screens', 'aria-label': 'Find screens in the app',
    onclose: () => { for (const url of images) URL.revokeObjectURL(url); dialog.remove(); },
  }, h('h2', null, 'Find screens in the app'), status, list, flows,
  h('div', { class: 'cv-page-dialog-actions' }, h('button', { class: 'btn', onclick: () => dialog.close() }, 'Cancel'), add));
  document.body.append(dialog);
  dialog.showModal();

  async function load() {
    const result = await responseData(await fetch('__fs/screens/find', { cache: 'no-store' }));
    status.textContent = result.routes.length ? 'Choose which routes to add to the Canvas.' : 'No supported routes found.';
    const rows = [];
    const suggestions = [];
    function update() {
      const available = new Set((ctx.manifest.screens || []).map((screen) => screen.path));
      let selected = 0, invalid = false;
      for (const row of rows) {
        if (!row.check.checked) continue;
        selected++;
        const path = resolveRoute(row.route.pattern, row.values);
        if (path) available.add(path); else invalid = true;
      }
      for (const suggestion of suggestions) {
        suggestion.check.disabled = !suggestion.paths.every((path) => available.has(path));
        if (suggestion.check.disabled) suggestion.check.checked = false;
      }
      add.disabled = invalid || (!selected && !suggestions.some(({ check }) => check.checked));
      return selected;
    }
    for (const route of result.routes) {
      const values = { ...route.samples };
      const check = h('input', { type: 'checkbox', disabled: route.added, onchange: update });
      rows.push({ route, values, check });
      const output = h('div', { class: 'fs-found-preview', role: 'status' });
      const preview = h('button', { class: 'btn', onclick: async () => {
        preview.disabled = true;
        output.textContent = 'Taking preview…';
        try {
          const params = new URLSearchParams({ route: route.pattern, values: JSON.stringify(values), theme: ctx.prefs.theme });
          const response = await fetch('__fs/screens/preview?' + params);
          if (response.ok) {
            const url = URL.createObjectURL(await response.blob());
            if (!dialog.open) { URL.revokeObjectURL(url); return; }
            if (output.dataset.image) { URL.revokeObjectURL(output.dataset.image); images.delete(output.dataset.image); }
            images.add(url);
            output.dataset.image = url;
            output.replaceChildren(h('img', { src: url, alt: 'Preview of ' + route.pattern }));
          } else {
            const data = await response.json();
            output.textContent = data.signIn ? 'Needs sign-in. Use Tweaks or set app.url to a signed-in preview.' :
              data.error || 'Preview unavailable.';
          }
        } catch (error) { output.textContent = error.message; }
        finally { preview.disabled = false; }
      } }, 'Preview');
      list.append(h('section', { class: 'fs-found-row' },
        h('div', { class: 'fs-found-header' }, h('label', null, check, h('code', null, route.pattern)),
          route.added && h('span', { class: 'muted' }, 'Already added'), preview),
        route.notes.length ? h('small', { class: 'muted' }, route.notes.join(', ')) : null,
        ...route.params.map((param) => h('label', { class: 'fs-found-param' }, param.name + (param.optional ? ' (optional)' : ''),
          h('input', { class: 'fs-input', value: values[param.name] || '', disabled: route.added,
            placeholder: param.many ? 'one/two' : 'Sample value',
            oninput: (event) => { values[param.name] = event.target.value; update(); },
          }))),
        output));
    }
    if (result.flows.length) flows.append(h('h3', null, 'Suggested flows'));
    for (const paths of result.flows) {
      const check = h('input', { type: 'checkbox', onchange: update });
      suggestions.push({ paths, check });
      flows.append(h('label', null, check, paths.join(' → ')));
    }
    update();
    add.onclick = async () => {
      add.disabled = true;
      try {
        const screens = rows.filter(({ check }) => check.checked).map(({ route, values }) => ({ pattern: route.pattern, values }));
        const accepted = suggestions.flatMap(({ check }, index) => check.checked ? [index] : []);
        const response = await responseData(await fetch('__fs/screens/find', { method: 'POST', body: JSON.stringify({ screens, flows: accepted }) }));
        dialog.close();
        await ctx.reloadProject();
        ctx.toast(`Added ${response.added.length} screens and ${response.flowsAdded} flows.`);
      } catch (error) { status.textContent = error.message; update(); }
    };
  }
  load().catch((error) => { status.textContent = error.message; });
  return dialog;
}
