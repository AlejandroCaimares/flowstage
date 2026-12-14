import { h, sleep, waitFor } from './util.js';
import { newId } from './comments-core.js';
import { canvasPageHash } from './pages-core.js';
import { findingKey, groupFindings, taskText } from './lint-core.js';
import { scan } from './lint-scan.js';

function issueLine({ tag, detail, value, swatch }) {
  const line = h('span', { class: 'lint-issue' }, h('span', { class: 'lint-tag' }, tag), detail);
  if (!value) return line;
  const sample = h('code', null, value);
  if (swatch) {
    const chip = h('i', { 'aria-hidden': 'true' });
    chip.style.backgroundColor = swatch;
    sample.prepend(chip);
  }
  line.append(sample);
  return line;
}

export function createLint(ctx, refresh) {
  let report, controller, sending = false, active, filter = 'All';
  const expanded = new Set();
  const status = h('div', { class: 'lint-status', role: 'status' });
  const list = h('div', { class: 'lint-list' });
  const tabs = h('div', { class: 'lint-tabs' });
  const search = h('input', { type: 'search', placeholder: 'Find a screen, component or rule', 'aria-label': 'Filter findings',
    hidden: true, oninput() { paint(); list.scrollTop = 0; } });
  const again = h('button', { class: 'btn', onclick: run, 'data-fs': 'lint-rescan' }, 'Rescan');
  const all = h('button', { class: 'btn primary', hidden: true, onclick: () => send(remaining()), 'data-fs': 'lint-send-all' });
  const panel = h('aside', { id: 'lint', hidden: true, 'aria-label': 'Design lint',
    onkeydown(e) {
      e.stopPropagation();
      if (e.key === 'Escape') toggle();
    } },
    h('header', null, h('strong', null, 'Design lint'), again,
      h('button', { class: 'btn ghost', 'aria-label': 'Close lint', onclick: toggle }, '×')),
    status, search, tabs, list,
    h('footer', null, all));
  const open = () => !panel.hidden;
  function close() {
    panel.hidden = true;
    panel.classList.remove('open');
    controller?.abort();
  }
  function toggle() {
    if (open()) {
      close();
      refresh();
      document.querySelector('[data-fs="lint"]')?.focus();
      return;
    }
    panel.hidden = false;
    panel.classList.add('open');
    refresh();
    if (!report || again.disabled) run();
    else paint();
    panel.querySelector('[aria-label="Close lint"]').focus();
  }

  async function run() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    status.textContent = 'Reading tokens, components and docs…';
    again.disabled = true;
    list.inert = tabs.inert = search.inert = true;
    all.disabled = true;
    const progress = (done, total) => {
      if (!signal.aborted) status.textContent = `Scanning previews · ${done} of ${total}`;
    };
    try {
      const result = await scan(ctx, progress, signal);
      if (signal.aborted) return;
      const unique = new Map(result.findings.map((f) => [findingKey(f), f]));
      report = { ...result, findings: [...unique.values()] };
      filter = 'All';
      paint();
      list.scrollTop = 0;
    } catch {
      if (!signal.aborted) status.textContent = 'Scan interrupted. Rescan to try again.';
    } finally {
      if (controller.signal === signal) {
        again.disabled = false;
        list.inert = tabs.inert = search.inert = false;
        all.disabled = sending || !remaining().length;
      }
    }
  }

  function pending() {
    return new Set(ctx.comments.all().filter((c) => !c.resolved && c.context?.kind === 'design-lint')
      .flatMap((c) => c.context.keys || []));
  }
  function remaining() {
    const sent = pending();
    return (report?.findings || []).filter((f) => !sent.has(findingKey(f)));
  }
  function sendButton(items, sent) {
    if (ctx.guest) return null;
    const unsent = items.filter((f) => !sent.has(findingKey(f)));
    const group = items.length > 1;
    const title = group ? 'Send remaining locations as one agent task' : 'Send this finding to agent';
    return h('button', { class: 'btn ghost', 'data-fs': group ? 'lint-send-group' : 'lint-send',
      title: unsent.length ? title : 'Already sent to agent', disabled: sending || !unsent.length,
      onclick: () => send(unsent) }, !unsent.length ? 'Sent' : group ? 'Send ' + unsent.length : 'Send');
  }

  function locationRow(f, sent, grouped = false) {
    const show = h('button', { class: 'lint-show', 'aria-current': String(active === f),
      'data-fs': 'lint-show', title: f.selector, onclick: () => reveal(f, show) },
      h('small', null, grouped ? f.title : f.kind + ' · ' + f.title),
      f.label ? h('strong', null, f.label) : null,
      !grouped && f.selector ? h('span', null, f.issue.suggestion || f.message) : null,
      issueLine(f.issue));
    return h('div', { class: 'lint-row' }, show, sendButton([f], sent));
  }

  function paint() {
    if (!report) return;
    const { findings, notes, checked, total, guides, rules, mode } = report;
    const sent = pending();
    const count = findings.filter((f) => !sent.has(findingKey(f))).length;
    search.hidden = !findings.length;
    const query = search.value.trim().toLowerCase();
    const matches = findings.filter((f) => [f.title, f.label, f.message, f.file, f.path, f.issue.tag, f.issue.detail, f.issue.value].join(' ').toLowerCase().includes(query));
    status.textContent = [mode, `${checked}/${total} previews`, `${guides} doc${guides === 1 ? '' : 's'}`, `${rules} rule${rules === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    const categories = ['All', 'Tokens', 'Components', 'Docs'];
    tabs.replaceChildren(...categories.map((name) => {
      const n = name === 'All' ? matches.length : matches.filter((f) => f.kind === name).length;
      return h('button', { 'aria-pressed': String(name === filter), onclick() {
        filter = name;
        paint();
        list.scrollTop = 0;
        tabs.querySelector('[aria-pressed=true]').focus();
      } }, name + ' ' + n);
    }));
    const rows = matches.filter((f) => filter === 'All' || f.kind === filter);
    const scroll = list.scrollTop;
    list.replaceChildren();
    if (!rows.length) list.append(h('p', null, query ? 'No matches. Clear the search to see all findings.' : 'No findings for the checks that ran.'));
    for (const { key, items } of groupFindings(rows)) {
      const first = items[0];
      if (items.length === 1) {
        list.append(locationRow(first, sent));
        continue;
      }
      const previews = new Set(items.map((f) => f.story || f.screen)).size;
      const summary = first.kind + ' · ' + items.length + ' uses' + (previews > 1 ? ' in ' + previews + ' previews' : ' in ' + first.title);
      const locations = h('div', { class: 'lint-locations', hidden: !expanded.has(key) },
        ...items.map((f) => locationRow(f, sent, true)));
      const toggleGroup = h('button', { class: 'lint-show lint-group', 'data-fs': 'lint-group',
        'aria-expanded': String(!locations.hidden), onclick() {
          locations.hidden = !locations.hidden;
          toggleGroup.setAttribute('aria-expanded', String(!locations.hidden));
          if (locations.hidden) expanded.delete(key);
          else expanded.add(key);
        } }, h('small', null, summary), h('strong', null, first.issue.suggestion || first.message), issueLine(first.issue));
      list.append(h('div', { class: 'lint-row' }, toggleGroup, sendButton(items, sent)), locations);
    }
    const help = h('details', null, h('summary', null, 'What gets checked?'),
      h('p', null, 'Token aliases, literal styles matching tokens, native controls with catalog alternatives and local Markdown links. Component suggestions rely on recognizable names.'),
      h('p', null, 'Add a paragraph to a Markdown guide to flag elements matching a CSS selector. For example,'),
      h('code', null, 'Lint `button:not([type])` Specify the button type.'));
    list.prepend(...(notes.length ? [h('details', { open: !rows.length }, h('summary', null, 'Scan coverage · ' + notes.length + ' notes'), ...notes.map((n) => h('p', null, n)))] : []), help);
    list.scrollTop = scroll;
    all.hidden = ctx.guest || !findings.length;
    all.disabled = sending || !count;
    all.title = 'Includes every unsent finding across all filters';
    all.textContent = sending ? 'Sending…' : count ? `Send all ${count} to agent${rows.length < findings.length ? ' · all filters' : ''}` : 'All sent to agent';
  }

  const pageFor = (f) => ctx.board.value()?.pages.find((p) => p.kind === (f.doc ? 'docs' : f.token ? 'tokens' : 'components'));
  async function reveal(f, button) {
    active = f;
    list.querySelector('[aria-current=true]')?.setAttribute('aria-current', 'false');
    button.setAttribute('aria-current', 'true');
    if (f.screen) ctx.go('#/prototype?' + new URLSearchParams({ screen: f.screen, solo: 'auto' }));
    else {
      const page = pageFor(f);
      if (!page) return ctx.toast('Add a ' + (f.story ? 'Components' : f.kind) + ' page on Canvas.');
      ctx.go(canvasPageHash(page.id, f.token ? { token: f.token } : { focus: f.doc || f.story }));
    }
    if (innerWidth < 960) {
      toggle();
      if (f.screen) {
        await sleep(80);
        if (ctx.view?.sidebar?.()?.open) ctx.view.toggleSidebar();
      }
    }
    if (!f.selector) return;
    await sleep(200);
    const frame = await waitFor(() => {
      if (active !== f) return null;
      const target = f.story ? ctx.view?.selectedStory?.() : ctx.view?.variationTarget?.();
      return target?.screen?.id === (f.story || f.screen) && target.frame.bridge && target.frame;
    });
    if (active !== f) return;
    const shown = await frame?.rpc('revealLint', { selector: f.selector }).catch(() => false);
    if (!shown && active === f) ctx.toast('Could not locate the element. Rescan the current preview.');
  }

  async function send(items) {
    if (sending || ctx.guest || !items.length) return;
    const sent = pending();
    items = items.filter((f) => !sent.has(findingKey(f)));
    if (!items.length) return paint();
    sending = true;
    paint();
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const first = items[0];
    const anchor = first.screen ? { view: 'canvas', screen: first.screen }
      : { view: first.token ? 'tokens' : first.doc ? 'docs' : 'canvas', page: pageFor(first)?.id,
          screen: first.story, token: first.token, doc: first.doc };
    const comment = { id: newId(), anchor, author, created: at, text: taskText(items),
      context: { kind: 'design-lint', keys: items.map(findingKey) }, task: { to: 'agent' } };
    try {
      const ok = await ctx.comments.apply([{ op: 'add', comment }, { op: 'send', id: comment.id, to: 'agent', by: author, at }]);
      if (ok) ctx.comments.sentToast?.(1, 'Lint task sent', ctx.mp?.listening?.() || []);
    } finally {
      sending = false;
      paint();
    }
  }
  return { panel, toggle, close, open,
    onTheme() {
      if (open()) run();
      else report = null;
    }
  };
}
