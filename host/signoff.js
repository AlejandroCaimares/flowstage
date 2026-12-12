// Sign-off in the host: a status pill and menu per screen and per flow, dots in the lists, a summary that filters.
// The records are comments (see signoff-core.js), so they save, sync and come back exactly like comments do,
// and anyone who can comment here can sign off: on the dev server, as a guest on --host, on a published link,
// and in a shared copy (kept in the browser and sent back with "Download my comments").
import { h } from './util.js';
import { newId } from './comments-core.js';
import { SIGNOFF_LABEL, SIGNOFF_ORDER, entryOf, signoffComment, signoffOf, countBy } from './signoff-core.js';

const CHOICES = [['review', 'In review'], ['approved', 'Approved'], ['changes', 'Changes requested'], ['draft', 'Draft']];
const VERB = { review: 'Mark in review', approved: 'Approve', changes: 'Request changes', draft: 'Back to draft' };
const WORD = { approved: 'approved', stale: 'changed since approved', review: 'in review', changes: 'changes requested', draft: 'draft' };

export function createSignoff(ctx) {
  let filter = null; // a shown status the lists and the Canvas are narrowed to (null: everything)
  let pop = null;    // the open menu: { el, of, id, choice }

  /** Who can record a status: whoever can comment (there are no read-only viewers of comments), outside Present. */
  const can = () => !!ctx.comments && !ctx.present;
  const store = () => ({ comments: ctx.comments ? ctx.comments.all() : [] });
  const manifest = (of, id) => {
    const story = of === 'screen' && ctx.components.story(id);
    return story ? { screens: [story] } : ctx.manifest;
  };
  const state = (of, id) => signoffOf(store(), manifest(of, id), of, id);
  const titleOf = (of, id) => entryOf(manifest(of, id), of, id)?.title || id;
  const key = (of, id) => `${of}:${id}`;
  const tip = (s) => s.status === 'draft' && !s.record ? 'Draft: no review yet'
    : `${SIGNOFF_LABEL[s.shown]}${s.by ? ` · ${s.by}` : ''}${s.at ? ` · ${ago(s.at)}` : ''}${s.stale ? ` (approved by ${s.by}; the flowstage.json entry changed since)` : ''}${s.note ? `\n“${s.note.slice(0, 120)}”` : ''}`;

  function dot(of, id) {
    const s = state(of, id);
    return h('span', { class: 'so-dot st-' + s.shown, title: tip(s), 'aria-label': SIGNOFF_LABEL[s.shown], 'data-so-key': key(of, id) });
  }

  /** The status as a pill; clicking opens the menu (or, outside Present, the history). */
  function pill(of, id, { compact = false } = {}) {
    const s = state(of, id);
    const b = h('button', { class: 'so-pill st-' + s.shown + (compact ? ' compact' : '') + (pop && pop.of === of && pop.id === id ? ' on' : ''), type: 'button', 'data-so-key': key(of, id),
      title: `${tip(s)}\n${can() ? 'Click to change the review status' : 'Click for the history'}`, 'aria-haspopup': 'dialog' },
      h('span', { class: 'so-dot st-' + s.shown }), h('span', null, SIGNOFF_LABEL[s.shown]));
    b.addEventListener('click', (e) => { e.stopPropagation(); if (pop && pop.of === of && pop.id === id) close(); else open(of, id, b); });
    b.addEventListener('pointerdown', (e) => e.stopPropagation()); // not a canvas pan, not "click outside"
    b.addEventListener('dblclick', (e) => e.stopPropagation());
    return b;
  }

  // ---------- summary and filter ----------
  function counts(of) {
    const list = ((of === 'flow' ? ctx.manifest.flows : ctx.manifest.screens) || []).filter((x) => x && x.id);
    return countBy(list.map((x) => state(of, x.id)));
  }
  /** "8 approved · 2 changes requested · 3 draft": each part narrows the list to it (again: everything). */
  function summary(of) {
    const n = counts(of);
    const parts = SIGNOFF_ORDER.filter((k) => n[k]);
    if (!parts.length) return null;
    const el = h('div', { class: 'so-summary', role: 'group', 'aria-label': `Review status of the ${of === 'flow' ? 'flows' : 'screens'}` });
    parts.forEach((k, i) => {
      if (i) el.append(h('span', { class: 'so-sep', 'aria-hidden': 'true' }, '·'));
      el.append(h('button', { type: 'button', class: 'so-count st-' + k + (filter === k ? ' on' : ''), 'aria-pressed': String(filter === k),
        title: filter === k ? 'Show everything' : `Show only what is ${WORD[k]}`, onclick: (e) => { e.stopPropagation(); setFilter(filter === k ? null : k); } },
        h('span', { class: 'so-dot st-' + k }), `${n[k]} ${WORD[k]}`));
    });
    if (filter && !n[filter]) el.append(h('button', { type: 'button', class: 'so-count', onclick: () => setFilter(null) }, 'Show all'));
    return el;
  }
  const matches = (of, id) => !filter || state(of, id).shown === filter;
  function setFilter(v) { filter = v; ctx.view?.onComments?.(); }

  // ---------- the menu ----------
  function close() {
    if (!pop) return;
    pop.el.remove();
    pop = null;
    document.querySelectorAll('.so-pill.on').forEach((x) => x.classList.remove('on'));
  }
  const anchorFor = (of, id) => [...document.querySelectorAll(`.so-pill[data-so-key="${CSS.escape(key(of, id))}"]`)].find((x) => x.offsetParent) || null;
  function place() {
    if (!pop) return;
    const at = pop.at && pop.at.isConnected ? pop.at : (pop.at = anchorFor(pop.of, pop.id));
    if (!at) return close();
    at.classList.add('on');
    const r = at.getBoundingClientRect();
    const W = pop.el.offsetWidth || 320, H = pop.el.offsetHeight || 200;
    let x = r.left, y = r.bottom + 8;
    if (x + W > innerWidth - 12) x = innerWidth - W - 12;
    if (y + H > innerHeight - 12) y = Math.max(60, r.top - H - 8);
    pop.el.style.left = Math.max(12, x) + 'px';
    pop.el.style.top = Math.max(12, y) + 'px';
  }

  function open(of, id, at) {
    close();
    pop = { of, id, at, choice: null, el: null, typed: '', send: !ctx.static };
    paint();
  }

  /** Draw the menu again (a new record came in, or a choice was made), keeping what is being typed. */
  function paint() {
    if (!pop) return;
    const { of, id } = pop;
    const s = state(of, id);
    const title = titleOf(of, id);
    const author = ctx.comments.author();
    const note = h('textarea', { class: 'cm-text so-note', rows: 3, placeholder: pop.choice === 'changes' ? 'What needs to change? (required)' : 'Note (optional)' });
    note.value = pop.typed;
    const name = author ? null : h('input', { class: 'fs-input cm-name', placeholder: 'Your name', value: pop.name || '' });
    name?.addEventListener('input', () => { pop.name = name.value; ok(); });
    const go = h('button', { class: 'btn primary', type: 'button' }, VERB[pop.choice] || 'Save');
    const ok = () => { go.disabled = !pop.choice || (pop.choice === 'changes' && !note.value.trim()) || (name && !name.value.trim()); };
    note.addEventListener('input', () => { pop.typed = note.value; ok(); });
    note.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!go.disabled) go.click(); } });
    go.addEventListener('click', () => submit(note.value, name ? name.value : null));
    ok();

    const choices = can() ? h('div', { class: 'so-choices', role: 'radiogroup', 'aria-label': 'Review status' }, ...CHOICES.map(([k, label]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(pop.choice === k), class: 'so-choice st-' + k + (pop.choice === k ? ' on' : '') + (s.status === k && !pop.choice ? ' cur' : ''),
        onclick: () => { pop.choice = pop.choice === k ? null : k; paint(); pop?.el.querySelector('.so-note')?.focus(); } },
        h('span', { class: 'so-dot st-' + k }), label))) : null;
    const form = can() && pop.choice ? h('div', { class: 'so-form' }, name, note,
      pop.choice === 'changes' && !ctx.static ? h('label', { class: 'chk so-agent' },
        h('input', { type: 'checkbox', checked: pop.send, onchange: (e) => { pop.send = e.target.checked; } }), 'Also send it to the agent as a task') : null,
      h('div', { class: 'cm-pop-foot' }, h('div', { class: 'grow' }), h('button', { class: 'btn ghost', type: 'button', onclick: () => { pop.choice = null; paint(); } }, 'Cancel'), go)) : null;

    const hist = s.history.slice().reverse();
    const el = h('div', { class: 'cm-pop so-pop', role: 'dialog', 'aria-label': `Review status of ${title}` },
      h('div', { class: 'cm-pop-head' }, h('span', { class: 'so-dot st-' + s.shown }), h('b', null, title),
        h('span', { class: 'muted' }, of === 'flow' ? 'flow' : 'screen'), h('div', { class: 'grow' }),
        h('button', { class: 'btn icon ghost', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', html: '&times;', onclick: close })),
      h('div', { class: 'so-now st-' + s.shown },
        h('b', null, SIGNOFF_LABEL[s.shown]),
        s.record ? h('span', { class: 'muted' }, ` · ${s.by || 'Someone'} · ${ago(s.at)}`) : h('span', { class: 'muted' }, ' · nobody has reviewed it yet')),
      s.stale ? h('p', { class: 'so-stale' }, `${s.by || 'Someone'} approved it, then its entry in flowstage.json changed. Look again and approve it, or ask for changes.`) : null,
      choices, form,
      hist.length ? h('div', { class: 'so-hist' }, h('h6', null, 'History'), ...hist.map(row)) : null,
      ctx.static ? h('p', { class: 'muted so-foot' }, 'Saved in this browser with your comments: Download my comments (Comments panel) sends it back.') : null);
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    const had = pop.el;
    const focus = had && had.contains(document.activeElement) ? document.activeElement.className : null;
    pop.el = el;
    if (had) had.replaceWith(el); else document.body.append(el);
    if (focus) el.querySelector(`[class="${focus}"]`)?.focus();
    place();
    requestAnimationFrame(place);
  }

  /** One line of history: who said what, when; a "changes requested" can go to the agent, or shows its task. */
  function row(c) {
    const st = c.signoff.status;
    const num = ctx.comments.all().indexOf(c) + 1;
    const task = c.task ? h('button', { type: 'button', class: 'chip info so-task', title: 'Open the task', onclick: () => { close(); ctx.comments.goTo(c); } },
      `Task #${num} · ${c.resolved ? 'accepted' : c.task.sent && c.task.status === 'open' ? 'sent' : c.task.status}`) : null;
    const send = !c.task && st === 'changes' && !c.resolved && !ctx.static && can()
      ? h('button', { type: 'button', class: 'btn small ghost so-send', title: 'Make this note a task for your agent (like Send to agent on a comment)', onclick: () => ctx.comments.sendToAgent(c.id) }, 'Send to agent') : null;
    return h('div', { class: 'so-row' },
      h('div', { class: 'so-row-head' }, h('span', { class: 'so-dot st-' + st }), h('b', null, SIGNOFF_LABEL[st]),
        h('span', { class: 'muted' }, `${c.author || 'Someone'} · ${ago(c.created)}`), h('div', { class: 'grow' }), task, send),
      c.text ? h('p', null, c.text) : null);
  }

  async function submit(text, name) {
    const { of, id, choice } = pop;
    if (name) ctx.comments.setAuthor(name);
    const entry = entryOf(manifest(of, id), of, id);
    let c;
    try { c = signoffComment({ of, target: id, status: choice, note: text, author: ctx.comments.author() || 'Someone', entry, id: newId('s'), title: titleOf(of, id) }); }
    catch (e) { return ctx.toast(e.message, 'error'); }
    if (entry?.controls) {
      const page = ctx.view?.paletteCanvas?.page() || ctx.route.params.get('page') || ctx.board.value()?.pages.find((p) => p.kind === 'components')?.id;
      c.anchor = { view: 'canvas', screen: id, ...(page && { page }), scope: 'screen' };
    }
    const ops = [{ op: 'add', comment: c }];
    const task = choice === 'changes' && pop.send && !ctx.static;
    if (task) {
      // The note becomes a task with what was reviewed, so the agent knows which entry it is about.
      c.task = { to: 'agent', status: 'open' };
      c.context = { kind: 'signoff', of, id, title: titleOf(of, id), entry };
      ops.push({ op: 'send', id: c.id, to: 'agent', by: c.author, at: c.created });
    }
    pop.choice = null; pop.typed = '';
    const ok = await ctx.comments.apply(ops);
    if (!ok) return;
    if (task) ctx.comments.sentToast(1, `Changes requested. Task #${ctx.comments.all().findIndex((x) => x.id === c.id) + 1} sent`);
    else ctx.toast(`${titleOf(of, id)}: ${SIGNOFF_LABEL[choice]}`);
  }

  document.addEventListener('pointerdown', (e) => { if (pop && !pop.el.contains(e.target) && !e.target.closest?.('.so-pill')) close(); }, true);
  document.addEventListener('keydown', (e) => { if (pop && e.key === 'Escape') { e.stopPropagation(); close(); } }, true);
  addEventListener('resize', () => place());

  return {
    dot, pill, summary, matches, state, counts, close,
    filter: () => filter, setFilter,
    /** Comments changed (here, from a guest, from a sync): the open menu shows the new history. */
    refresh() { if (pop) paint(); },
    /** A view was mounted again: the menu goes with its pill. */
    reset() { close(); },
  };
}

function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
