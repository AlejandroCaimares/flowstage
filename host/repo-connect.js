// Connecting the project to GitHub, GitLab or another address, in the branch panel: sign in, then make a repository or pick one.
// Nothing is sent until the person presses Push.
import { h } from './util.js';
import { ago, branchFor } from './git-panel-core.js';

const LOCK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.500" rx="1.500"/><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2"/></svg>';
const LABEL = { github: 'GitHub', gitlab: 'GitLab' };

/** panel: { act, paint, el, big, working, icons, places, project, connected, signedIn } from git-panel.js. */
export function createConnect(ctx, panel) {
  let at = null; // where the person is: { kind, for, state, account, list, mode, q, name, owner, open, url, sure }
  const on = (what) => { Object.assign(at, what); panel.paint(); };

  async function look(path) {
    const r = await fetch('__fs/git/account?' + new URLSearchParams(path), { cache: 'no-store' }), o = await r.json();
    if (!r.ok) throw new Error(o.error || 'No answer.');
    return o;
  }
  async function load() {
    const mine = at;
    if (!LABEL[mine?.kind]) return;
    try {
      const state = await look({ kind: mine.kind });
      if (at !== mine) return;
      const account = state.accounts.includes(mine.account) ? mine.account : state.accounts.find((x) => !(mine.had || []).includes(x)) || state.accounts[0] || null;
      const other = account !== mine.account;
      on({ state, account, ...(other ? { list: null, owner: account, trouble: '' } : {}), ...(account ? { had: null } : {}) });
      if (account && !mine.for && !mine.list) await repos();
    } catch (e) { if (at === mine) on({ trouble: e.message }); }
  }
  async function repos() {
    const mine = at, account = mine.account;
    try { const list = await look({ kind: mine.kind, account }); if (at === mine && mine.account === account) on({ list, trouble: '' }); }
    catch (e) { if (at === mine && mine.account === account) on({ list: { owners: [account], repos: [] }, trouble: e.message }); }
  }
  /** kind: a website, 'other' for an address, or null for the list. remote: one to sign in to, rather than connect. */
  function open(kind = null, remote = null) {
    at = { kind, for: remote, mode: 'new', q: '', name: null, owner: null, open: false, url: '' };
    panel.show(); load();
  }
  // Not through act(): it has to get through while something else is going on, or when the panel is gone.
  const stop = (kind) => fetch('__fs/git', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stopSignIn', kind }) }).catch(() => {});
  function shut() { if (at?.state?.signing) stop(at.kind); at = null; }
  async function signIn() {
    const mine = at;
    mine.had = mine.state.accounts;
    await panel.act({ action: 'signIn', kind: mine.kind });
    if (at === mine) load(); else stop(mine.kind);
  }
  async function connect(what) {
    const mine = at, r = await panel.act({ action: 'connect', ...(LABEL[mine.kind] ? { kind: mine.kind, account: mine.account } : {}), ...what });
    if (!r) { if (at === mine) panel.paint(); return; }
    at = null; panel.connected(r);
  }

  const title = (t, text) => h('div', { class: 'git-merge' }, h('b', null, t), text ? h('p', null, text) : null);
  const back = () => h('button', { class: 'git-link git-back', 'data-fs': 'connect-back', onclick: () => { const only = at.kind && panel.places().length && !at.for; shut(); if (only) open(); else panel.paint(); } }, '← Back');
  const hush = (text) => h('p', { class: 'git-hush' }, text);
  const wait = (text) => h('div', { class: 'git-steps', role: 'status' }, h('i', { class: 'git-spin' }), h('span', null, text));
  const field = (fs, label, value, set, more = {}) => h('input', { class: 'git-fork', 'data-fs': fs, 'aria-label': label, placeholder: label, value, spellcheck: 'false', autocomplete: 'off', oninput: (e) => set(e.target.value), ...more });
  const enter = (run) => ({ onkeydown: (e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); run(); } } });
  const choose = (fs, label, list, now, run) => h('select', { class: 'git-into', 'data-fs': fs, 'aria-label': label, disabled: !!panel.working(), onchange: (e) => run(e.target.value) }, ...list.map(([v, t]) => h('option', { value: v, selected: v === now }, t)));

  /** The buttons that start it: on the card when nothing is connected, and under the list of what is. */
  const starts = (fs = 'connect') => h('div', { class: 'git-starts' }, ...Object.keys(LABEL).map((kind) => h('button', { class: 'btn', 'data-fs': `${fs}-${kind}`, disabled: !!panel.working(), onclick: () => open(kind) }, h('span', { class: 'git-ico', html: panel.icons[kind] }), `Connect to ${LABEL[kind]}`)));

  function listView() {
    const places = panel.places();
    return [back(), title('Connected repositories', 'Where you can push this project to.'),
      ...places.map((p) => h('section', { class: 'git-card' }, h('header', null, h('span', { class: 'git-ico', html: panel.icons[p.kind] || panel.icons.other }), h('b', null, p.label), h('small', { title: p.repo }, p.repo),
        h('button', { class: 'git-link' + (at.sure === p.name ? ' danger' : ''), 'data-fs': 'disconnect-' + p.name, disabled: !!panel.working(), onclick: async () => {
          if (at.sure !== p.name) return on({ sure: p.name });
          const r = await panel.act({ action: 'disconnect', remote: p.name });
          if (r) ctx.toast(`Disconnected. ${r.repo || r.label} itself is still there.`);
          if (at) at.sure = null;
          panel.reload();
        } }, at.sure === p.name ? 'Disconnect?' : 'Disconnect')), at.sure === p.name ? h('p', null, `Only this connection goes. Nothing in ${p.repo || p.label} is deleted.`) : null)),
      starts('connect'), h('button', { class: 'git-link', 'data-fs': 'connect-other', onclick: () => open('other') }, 'Use an address instead')];
  }
  function addressView() {
    const go = () => { if (at.url.trim()) connect({ url: at.url.trim() }); };
    const button = panel.big(panel.working() === 'connect' ? 'Connecting…' : 'Connect', go, { on: true, fs: 'connect-go' });
    const sync = (v) => { if (v !== undefined) at.url = v; button.disabled = !!panel.working() || !at.url.trim(); };
    sync();
    return [back(), title('Connect an address', 'For another server, or a repository you already use in Git. It signs in the way Git does on this computer.'),
      h('label', { class: 'git-named' }, field('connect-url', 'https://github.com/acme/brew', at.url, sync, enter(go))), button, hush('Nothing is sent until you press Push.')];
  }

  function signView(label) {
    const s = at.state;
    if (s.signing) {
      const { code, url } = s.signing;
      return [title(`Sign in to ${label}`, code ? `${label} asks for this code, so it knows it is you.` : `${label} is open in your browser. Sign in there and come back.`),
        code ? h('div', { class: 'git-code', 'data-fs': 'connect-code', 'aria-label': 'Your code' }, code) : null,
        url ? panel.big(code ? `Copy code and open ${label}` : `Open ${label} again`, () => { if (code) navigator.clipboard?.writeText(code).then(() => ctx.toast('Code copied. Paste it there.'), () => {}); window.open(url, '_blank', 'noopener'); }, { on: true, fs: 'connect-open' }) : null,
        wait(`Waiting for ${label}…`), h('button', { class: 'git-link', 'data-fs': 'connect-stop', onclick: async () => { await stop(at.kind); at.had = null; load(); } }, 'Cancel')];
    }
    if (!s.tool) return [title(`Get ${label}'s sign-in tool`, `Flowstage signs in with ${label}'s own free tool, which is not on this computer yet. Install it once, then come back here.`),
      h('a', { class: 'btn primary git-go', href: s.get, target: '_blank', rel: 'noopener noreferrer', 'data-fs': 'connect-get' }, h('span', null, `Get it from ${label}`)),
      panel.big('I installed it', load, { fs: 'connect-again' }), h('button', { class: 'git-link', 'data-fs': 'connect-other', onclick: () => open('other') }, 'Use an address instead')];
    return [title(`Connect to ${label}`, 'Sign in once, in your browser. Flowstage never sees your password.'), s.wrong ? h('div', { class: 'git-wrong', role: 'alert' }, s.wrong) : null,
      panel.big(panel.working() === 'signIn' ? 'Opening…' : `Sign in to ${label}`, signIn, { on: true, fs: 'connect-sign-in' })];
  }
  const NEW = '\n';
  function who(label) {
    return h('label', { class: 'git-as' }, h('span', null, 'Signed in as'), choose('connect-account', 'Account', [...at.state.accounts.map((x) => [x, x]), ...(at.kind === 'github' ? [[NEW, 'Another account…']] : [])], at.account, (v) => {
      if (v === NEW) { signIn(); return panel.paint(); }
      on({ account: v, owner: v, list: null }); if (!at.for) repos();
    }));
  }
  function newView(label) {
    const name = at.name ?? (branchFor(panel.project().toLowerCase()).replaceAll('/', '-') || 'my-project'), owner = at.owner || at.account, taken = (n) => at.list?.repos.some((r) => r.repo.toLowerCase() === `${owner}/${n}`.toLowerCase());
    const clean = (v) => v.trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '');
    const go = () => { const n = clean(box.value); if (n && !taken(n)) connect({ create: { owner, name: n, open: at.open } }); };
    const box = field('connect-name', 'Name of the repository', name, () => { at.name = box.value; sync(); }, enter(go)), button = panel.big('', go, { on: true, fs: 'connect-go' }), note = h('p', { class: 'git-hush' });
    function sync() {
      const n = clean(box.value);
      button.querySelector('span').textContent = panel.working() === 'connect' ? 'Creating…' : 'Create repository'; button.disabled = !!panel.working() || !n || taken(n);
      note.textContent = taken(n) ? `${owner}/${n} exists already. Choose it under Existing, or use another name.` : `${owner}/${n || '…'} on ${label}. Nothing is sent until you press Push.`;
    }
    sync();
    const owners = at.list?.owners || [owner];
    return [h('div', { class: 'git-made' }, owners.length > 1 ? choose('connect-owner', 'Owner', owners.map((x) => [x, x]), owner, (v) => on({ owner: v })) : h('b', { title: owner }, owner), h('span', null, '/'), h('label', { class: 'git-named' }, box)),
      choose('connect-open', 'Who can see it', [['', 'Private: only people you invite'], ['1', 'Public: anyone on the internet']], at.open ? '1' : '', (v) => on({ open: !!v })), button, note];
  }
  function haveView(label) {
    if (!at.list) return [wait('Looking for your repositories…')];
    const q = at.q.trim().toLowerCase().replace(/^https:\/\/[^/]+\//, '').replace(/\.git$/, ''), list = at.list.repos.filter((r) => r.repo.toLowerCase().includes(q)), shown = list.slice(0, 50), used = new Set(panel.places().map((p) => p.repo.toLowerCase()));
    const row = (r, more) => h('button', { class: 'sw-it git-row', disabled: !!panel.working() || used.has(r.repo.toLowerCase()), title: r.repo, onclick: () => connect({ repo: r.repo }) }, h('span', { class: 'git-tick', html: r.private ? LOCK : '', title: r.private ? 'Private' : null }), h('span', { class: 'sw-nm' }, r.repo), h('span', { class: 'git-when' }, used.has(r.repo.toLowerCase()) ? 'connected' : more));
    const search = h('input', { class: 'sw-q', 'data-fs': 'connect-q', placeholder: 'Find a repository…', 'aria-label': 'Find a repository', value: at.q, oninput: (e) => on({ q: e.target.value }), ...enter(() => panel.el().querySelector('.git-repos .git-row:not(:disabled)')?.click()) });
    return [h('label', { class: 'sw-search' }, search), panel.working() === 'connect' ? wait('Connecting…') : null,
      h('div', { class: 'git-repos', 'data-fs': 'connect-repos' }, ...shown.map((r) => row(r, ago(r.at))),
        !shown.length && /^[\w.-]+(\/[\w.-]+)+$/.test(q) ? row({ repo: at.q.trim().replace(/^https:\/\/[^/]+\//, '').replace(/\.git$/, '') }, 'Connect') : !shown.length ? h('div', { class: 'sw-none' }, at.list.repos.length ? `No repository like that. Write owner/name for one that is not in the list.` : `No repositories on ${label} yet. Create one under New.`) : null,
        list.length > shown.length ? h('div', { class: 'sw-none' }, `${list.length - shown.length} more. Type a part of the name.`) : null)];
  }
  function view() {
    if (!at.kind) return listView();
    if (at.kind === 'other') return addressView();
    const label = LABEL[at.kind], bad = at.trouble ? h('div', { class: 'git-wrong', role: 'alert' }, at.trouble) : null;
    if (!at.state) return [back(), bad || wait(`Looking for ${label}…`)];
    if (!at.state.tool || at.state.signing || !at.account) return [back(), bad, ...signView(label)];
    if (at.for) return [back(), title(`Sign in to ${label}`, 'Choose the account that can push to this repository.'), bad, who(label),
      panel.big('Use this account', async () => { const r = await panel.act({ action: 'signInTo', kind: at.kind, account: at.account, remote: at.for }); if (r) { at = null; panel.signedIn(r); } }, { on: true, fs: 'connect-use' })];
    const tab = (id, text) => h('button', { role: 'tab', 'aria-selected': String(at.mode === id), class: at.mode === id ? 'on' : '', 'data-fs': 'connect-' + id, onclick: () => { on({ mode: id }); panel.el()?.querySelector(id === 'new' ? '[data-fs="connect-name"]' : '[data-fs="connect-q"]')?.focus(); } }, text);
    return [back(), title(`Connect to ${label}`), bad, who(label), h('div', { class: 'seg git-tabs', role: 'tablist' }, tab('new', 'New repository'), tab('have', 'Existing')), ...(at.mode === 'new' ? newView(label) : haveView(label))];
  }
  return { open, shut, view, starts, get on() { return !!at; }, reload: () => { if (at?.state && (at.state.signing || !at.account || at.had)) load(); } };
}
