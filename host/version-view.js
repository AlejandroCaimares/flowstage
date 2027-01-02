// Two versions of the project over the whole window: everything that looks different, before beside after (version-changes.js).
// For a commit from the list (go back to it, take it out again, bring back one file), and for a merge or your own changes before they are committed.
import { h } from './util.js';
import { ago, fileLabel } from './git-panel-core.js';
import { showChanges } from './version-changes.js';

const KINDS = { new: 'New', changed: 'Changed', deleted: 'Deleted' };
const many = (n, one) => `${n} ${n === 1 ? one : one + 's'}`;

/** sha: a commit; or ask: { title, text, trees, actions: [[label, action, primary]], label?, body?: elements, note?, files?, project? }. Resolves with what git did, or null when closed. */
export function showVersions(ctx, { sha, ask }) {
  return new Promise((resolve) => {
    const over = new AbortController(), theme = ctx.prefs.theme === 'dark' ? 'dark' : 'light', label = ask?.label || (ask ? ['Now', 'After'] : ['Before', 'After']);
    let result = null, working = '', c = null;
    const side = h('aside', { class: 'vv-side' }), list = h('section', { class: 'vv-list', hidden: true, 'aria-label': 'What changed' }), main = h('main'), why = h('div', { class: 'git-wrong', role: 'alert', hidden: true, 'data-fs': 'version-wrong' });
    const big = h('dialog', { class: 'vv', 'aria-label': ask ? ask.title : 'A commit' }, side, main);
    big.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && working) e.preventDefault(); if (ask && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); side.querySelector('.btn.primary')?.click(); } });
    big.addEventListener('close', () => { over.abort(); big.remove(); resolve(result); });
    const called = h('b'), fold = h('button', { class: 'btn icon ghost vv-fold', 'data-fs': 'version-fold', onclick: () => folding(!big.classList.contains('folded')), html: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>' });
    const shut = h('div', { class: 'vv-top' }, h('button', { class: 'btn ghost', 'data-fs': 'version-close', onclick: () => big.close() }, '← Back'), called, fold);
    /** The panel made small, for more room. */
    function folding(on) {
      big.classList.toggle('folded', on); fold.title = on ? 'Show the details' : 'Hide the details'; fold.setAttribute('aria-label', fold.title); fold.setAttribute('aria-expanded', String(!on));
      main.querySelector('.vb')?.dispatchEvent(new Event('vv-room'));
    }
    folding(innerWidth < 900);

    async function act(body, button) {
      if (working) return;
      working = body.action; why.hidden = true; button.classList.add('busy');
      for (const b of side.querySelectorAll('button')) b.disabled = true;
      try {
        const r = await fetch('__fs/git', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), o = await r.json();
        if (!r.ok) throw new Error(o.error || 'Git did not answer.');
        result = { ...o, action: body.action }; big.close();
      } catch (e) { why.textContent = e.message; why.hidden = false; } finally {
        working = ''; button.classList.remove('busy');
        for (const b of side.querySelectorAll('button')) b.disabled = false;
      }
    }
    const button = (fs, text, run, primary) => { const b = h('button', { class: 'btn' + (primary ? ' primary' : ''), 'data-fs': fs, onclick: () => run(b) }, text); return b; };

    function paintCommit() {
      called.textContent = c.subject;
      const back = !c.current && c.here;
      side.replaceChildren(...[shut, h('h2', null, c.subject), h('p', null, `${c.author} · ${ago(c.at)}${ago(c.at) === 'now' ? '' : ' ago'} · ${sha.slice(0, 7)}`), why,
        c.current ? h('p', { class: 'vv-now' }, 'Your project looks like this now.') : null,
        back ? h('section', null, button('version-restore', 'Go back to this version', (b) => act({ action: 'restore', sha }, b), true), h('small', null, 'Everything goes back to how it was here. Later commits stay in the list.')) : null,
        h('section', null, c.first || c.joined ? null : button('version-revert', 'Revert this commit', (b) => act({ action: 'revert', sha }, b)),
          h('small', null, c.first ? 'This is the first commit.' : c.joined ? 'This commit joined two branches. To take it out, go back to the version before it.' : 'Takes out only what this commit changed, and keeps everything since.')),
        h('p', { class: 'vv-hush' }, 'You can undo this. Comments always stay.'),
        list,
        c.files.length ? h('section', { class: 'vv-files' }, h('b', null, many(c.files.length, 'file')), ...c.files.map((f) => h('div', { title: f.path }, h('span', { class: 'sw-nm' }, fileLabel(f.path, c.project)), h('small', null, KINDS[f.kind]),
          f.now ? h('small', null, f.kind === 'deleted' ? 'Here again' : 'As it is now') : button('version-file', f.kind === 'deleted' ? 'Bring back' : 'Restore', (b) => act({ action: 'restore', sha, path: f.path }, b))))) : null,
      ].filter(Boolean));
    }
    const say = (text) => main.replaceChildren(h('p', { class: 'vv-count', role: 'status' }, text));
    const show = (trees) => main.replaceChildren(showChanges(ctx, { trees, label, theme, signal: over.signal, list, onReady: () => { big.dataset.ready = 'true'; } }));

    document.body.append(big); big.showModal();
    if (ask) {
      called.textContent = ask.title;
      side.replaceChildren(...[shut, h('h2', null, ask.title), h('p', null, ask.text), ...(ask.body || []), h('section', null, ...ask.actions.map(([text, action, primary]) => button('version-' + action, text, () => { result = { action }; big.close(); }, primary)), ask.note ? h('small', null, ask.note) : null),
        list, ask.files?.length ? h('section', { class: 'vv-files' }, h('b', null, many(ask.files.length, 'file')), ...ask.files.map((f) => h('div', { title: f.path }, h('span', { class: 'sw-nm' }, fileLabel(f.path, ask.project)), h('small', null, KINDS[f.kind])))) : null].filter(Boolean));
      show(ask.trees);
    } else {
      side.replaceChildren(shut); say('Loading…');
      fetch('__fs/git?commit=' + encodeURIComponent(sha), { cache: 'no-store', signal: over.signal }).then(async (r) => {
        const o = await r.json();
        if (!r.ok) throw new Error(o.error);
        c = o; paintCommit();
        if (!c.here) say('This project is not in this version.'); else show({ before: c.before, after: c.after });
      }).catch((e) => { if (!over.signal.aborted) say(e.message); });
    }
  });
}
