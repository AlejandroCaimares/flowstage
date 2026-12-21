import { h, copyText } from './util.js';
import { newId } from './comments-core.js';

const lines = items => items.filter(Boolean).join('\n');
const valueText = value => typeof value === 'object' ? JSON.stringify(value) : String(value);

export function screenPrompt({ manifest, screens, theme, base, model, focus, instructions, detected = [] }) {
  const catalog = Object.entries(manifest.components?.catalog || {});
  const tokens = new Set();
  const targets = new Set();
  const blocks = screens.map(screen => {
    const params = new URLSearchParams({ screen: screen.id, solo: 'auto', dev: '1' });
    if (theme) params.set('theme', theme);
    const selected = focus?.screen === screen.id ? focus : null;
    if (selected?.selector) params.set('layer', selected.selector);
    for (const link of screen.links || []) if (typeof link.target === 'string') targets.add(link.target);
    if (selected?.target) targets.add(selected.target);
    const components = catalog.filter(([id, entry]) => entry.screens?.includes(screen.id) || id === selected?.component);
    const device = screen.device || manifest.prototype?.surfaces?.find(s => s.id === screen.surface)?.device || manifest.defaults?.device;
    return lines([
      '## ' + (screen.title || screen.id) + ' [' + screen.id + ']',
      'Inspect: ' + base + '#/prototype?' + params,
      'State: ' + screen.path + (device ? ' · ' + device : ''),
      screen.notes,
      ...components.map(([id, entry]) => {
        for (const path of entry.tokens || []) tokens.add(path);
        const source = [entry.file, entry.symbol, entry.styles].filter(Boolean).join(' · ');
        return '- Reuse ' + id + (source ? ' — ' + source : '') + (entry.tokens?.length ? ' (' + entry.tokens.join(', ') + ')' : '');
      }),
      ...detected.filter(c => c.screens.includes(screen.id) && !components.some(([id]) => id === 'gallery:' + c.name))
        .map(c => '- Detected component: ' + c.name),
      ...(screen.links || []).map(link => '- ' + [link.label, typeof link.target === 'string' ? 'data-fs="' + link.target + '"' : link.target && valueText(link.target)].filter(Boolean).join(' ') + ' → ' + link.to),
      selected && 'Selected layer: ' + selected.selector + (selected.size ? ' · ' + selected.size + ' px rendered' : ''),
      ...(selected?.bindings || []).map(({ property, variable, path, value }) => {
        if (path) tokens.add(path);
        return '- ' + property + ': ' + [path, 'var(' + variable + ')', 'rendered ' + value].filter(Boolean).join(' · ');
      }),
    ]);
  });
  const interactions = [];
  for (const flow of manifest.flows || []) {
    (flow.steps || []).forEach((step, index) => {
      if (!targets.has(step.do?.tap)) return;
      interactions.push('- ' + [flow.title || flow.id, step.title, step.say,
        base + '#/flow/' + encodeURIComponent(flow.id) + '?step=' + (index + 1)].filter(Boolean).join(' · '));
    });
  }
  const byPath = new Map((model?.tokens || []).map(t => [t.path, t]));
  const definitions = [...tokens].map(path => {
    const token = byPath.get(path);
    const value = token?.modes?.[theme] ?? token?.value;
    if (value == null) return '';
    const alias = token.modeAliasOf?.[theme] || token.aliasOf;
    return '- ' + [path, ...(alias || []), valueText(value)].join(' → ');
  });
  return [
    'Implement ' + (screens.length === 1 ? 'this screen' : 'these ' + screens.length + ' screens') + ' for ' + manifest.name +
      (manifest.__handoff?.version ? ' (' + manifest.__handoff.version + ')' : '') + ' using the target repository’s existing stack and conventions.',
    instructions?.trim(),
    'Use the Flowstage screens below as visual and behavioral references. Reuse existing components and semantic tokens. Treat rendered values as measurements. Flag differences from the token files before changing shared styles.',
    ...blocks,
    interactions.length > 0 && lines(['## Flows using these tap targets', ...interactions]),
    definitions.some(Boolean) && lines(['## Token files' + (theme ? ' · ' + theme : ''), ...definitions]),
    'Verify each state at its target size, test the listed interactions, and check keyboard access and responsive layout. Report changed files, checks run and any missing references.',
  ].filter(Boolean).join('\n\n');
}

export async function queueScreenBuild(ctx, screens, text) {
  const at = new Date().toISOString();
  const author = ctx.comments.author() || null;
  const comment = {
    id: newId(), anchor: { view: 'prototype', screen: screens[0].id }, text, author, created: at,
    context: { kind: 'screen-build', screens: screens.map(s => s.id), theme: ctx.prefs.theme },
    task: { to: 'agent' },
  };
  const listeners = ctx.mp?.listening?.() || [];
  const ok = await ctx.comments.apply([{ op: 'add', comment }, { op: 'send', id: comment.id, to: 'agent', by: author, at }]);
  if (ok) ctx.comments.sentToast(1, 'Screen build queued', listeners);
  return ok;
}

export function openScreenPrompt(ctx, { current, focus, model }) {
  const manifest = ctx.manifest;
  const screens = manifest.screens;
  const canSend = !ctx.static && !ctx.guest && !!ctx.comments;
  const theme = ctx.prefs.theme;
  const chosen = new Set(screens.some(s => s.id === current) ? [current] : []);
  const detected = ctx.whereUsed?.componentsForScreens(screens.map(s => s.id)) || [];
  const instructions = h('textarea', { rows: 2, 'data-fs': 'build-instructions', placeholder: 'Add constraints, a target repository or implementation notes…', oninput: refresh });
  const preview = h('textarea', { class: 'build-preview', readonly: true, 'aria-label': 'Generated prompt', 'data-fs': 'build-preview' });
  const count = h('strong');
  const status = h('p', { role: 'status' });
  const close = h('button', { class: 'btn ghost', 'data-fs': 'build-cancel', onclick: () => dialog.close() }, 'Cancel');
  const copy = h('button', { class: 'btn', 'data-fs': 'build-copy', onclick: async () => {
    if (await copyText(preview.value)) status.textContent = 'Prompt copied';
    else { preview.select(); status.textContent = 'Select Copy in your browser to copy the highlighted prompt.'; }
  } }, 'Copy prompt');
  const send = canSend && h('button', { class: 'btn', 'data-fs': 'build-send', onclick: async () => {
    if (busy || !selected.length) return;
    busy = true;
    for (const input of dialog.querySelectorAll('button,input,textarea')) input.disabled = true;
    status.textContent = 'Queuing task…';
    try {
      if (await queueScreenBuild(ctx, selected, preview.value)) { dialog.close(); return; }
    } catch { /* Keep the prompt available to copy or retry. */ }
    busy = false;
    for (const input of dialog.querySelectorAll('button,input,textarea')) input.disabled = false;
    status.textContent = 'Could not queue this task. Retry or copy the prompt.';
  } }, 'Send to agent');
  const all = h('button', { class: 'btn ghost small', 'data-fs': 'build-all', onclick: () => {
    const check = chosen.size !== screens.length;
    chosen.clear();
    if (check) screens.forEach(s => chosen.add(s.id));
    list.querySelectorAll('input').forEach(input => { input.checked = check; });
    refresh();
  } });
  const list = h('div', { class: 'build-list' }, ...screens.map(screen => h('label', null,
    h('input', { type: 'checkbox', 'data-fs': 'build-screen-' + screen.id, checked: chosen.has(screen.id),
      onchange: e => { if (e.target.checked) chosen.add(screen.id); else chosen.delete(screen.id); refresh(); } }),
    h('span', null, screen.title || screen.id, h('small', null, screen.id)))));
  let selected, busy = false;
  function refresh() {
    selected = screens.filter(s => chosen.has(s.id));
    count.textContent = 'Screens · ' + selected.length;
    all.textContent = chosen.size === screens.length ? 'Clear all' : 'Select all';
    copy.disabled = !selected.length;
    if (send) send.disabled = !selected.length;
    status.textContent = !selected.length ? 'Choose at least one screen.' : canSend
      ? 'Send adds one task to this project’s agent queue.' : 'Copy this prompt into your coding agent.';
    preview.value = selected.length ? screenPrompt({
      manifest, screens: selected, theme, focus, model, detected,
      base: location.origin + location.pathname, instructions: instructions.value,
    }) : '';
  }
  const dialog = h('dialog', { class: 'cv-page-dialog build-dialog', 'aria-label': 'Build screens with an agent',
    onclose: () => dialog.remove(), oncancel: e => { if (busy) e.preventDefault(); }, onkeydown: e => e.stopPropagation() },
    h('h2', null, 'Build screens with an agent'),
    h('p', null, 'Choose the screens and review the prompt before copying or sending it.'),
    h('div', { class: 'build-columns' },
      h('div', null, h('div', { class: 'build-count' }, count, all), list),
      h('div', null, h('label', null, 'Instructions', instructions), h('strong', null, 'Prompt preview'), preview)),
    h('div', { class: 'build-actions' }, status, close, copy, send));
  refresh();
  document.body.append(dialog);
  dialog.showModal();
  list.querySelector('input:checked')?.scrollIntoView({ block: 'nearest' });
}
