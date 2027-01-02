// The branch button in the top bar, with the next step beside it: Commit when something changed, Push when commits are only here.
// Its panel has the changes, the branches and the commits. Git's own words, made easy: what to type is filled in, every step
// says where it goes (this computer, GitHub, GitLab: each has its own card and its own list of branches), and nothing here can lose work. Only on your own computer.
import { h } from './util.js';
import { whereNow } from './tweaks.js';
import { createConnect } from './repo-connect.js';
import { showVersions } from './version-view.js';
import { ago, branchFor, commitName, fileLabel, looksPrivate, suggestions } from './git-panel-core.js';

const svg = (body, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = svg('<circle cx="4.5" cy="3.8" r="1.6"/><circle cx="4.5" cy="12.2" r="1.6"/><circle cx="11.5" cy="5" r="1.6"/><path d="M4.5 5.4v5.2M11.5 6.6V7a2 2 0 0 1-2 2h-3a2 2 0 0 0-2 1.6"/>');
const COPY = svg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.8"/><path d="M10.5 5.5V4.3a1.8 1.8 0 0 0-1.8-1.8H4.300a1.8 1.8 0 0 0-1.8 1.800v4.400a1.8 1.8 0 0 0 1.8 1.800h1.2"/>', 14);
const TICK = svg('<path class="git-draw" d="M4 8.4 6.9 11.2 12 5.4" stroke-width="1.8"/>', 28);
const LAPTOP = svg('<rect x="3" y="3" width="10" height="7.5" rx="1.3"/><path d="M1.500 13h13"/>');
const SERVER = svg('<rect x="2.500" y="2.500" width="11" height="4.500" rx="1.2"/><rect x="2.500" y="9" width="11" height="4.500" rx="1.2"/><path d="M5 4.750h.01M5 11.250h.01"/>');
const FOLDER = svg('<path d="M2 12V4.200A1.200 1.200 0 0 1 3.200 3h2.900l1.500 1.700h5.200A1.200 1.200 0 0 1 14 5.900V12a1.200 1.200 0 0 1-1.200 1.200H3.200A1.200 1.200 0 0 1 2 12Z"/>');
const mark = (d, color) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="${color}" aria-hidden="true"><path d="${d}"/></svg>`;
const PLACE = { folder: FOLDER,
  github: mark('M8 0C3.580 0 0 3.580 0 8c0 3.540 2.290 6.530 5.470 7.590.4.070.550-.170.550-.380 0-.190-.010-.820-.010-1.490-2.010.370-2.530-.490-2.690-.940-.090-.230-.480-.940-.820-1.130-.280-.150-.680-.520-.010-.530.630-.010 1.080.580 1.230.820.720 1.210 1.870.870 2.330.660.070-.520.280-.870.510-1.070-1.780-.2-3.640-.890-3.640-3.950 0-.870.310-1.590.820-2.150-.080-.2-.360-1.020.080-2.120 0 0 .670-.210 2.2.820.640-.180 1.320-.270 2-.270s1.360.090 2 .270c1.530-1.040 2.2-.820 2.2-.820.440 1.100.160 1.920.080 2.120.510.560.820 1.270.820 2.150 0 3.070-1.870 3.750-3.650 3.950.290.250.540.730.540 1.480 0 1.070-.010 1.930-.010 2.200 0 .210.150.460.550.380A8.010 8.010 0 0 0 16 8c0-4.420-3.580-8-8-8Z', 'currentColor'),
  gitlab: mark('M8 14.600 1.100 9.500a.8.8 0 0 1-.280-.9L2.900 2.200a.42.42 0 0 1 .8 0L5.100 6.500h5.800l1.400-4.300a.42.42 0 0 1 .8 0l2.080 6.400a.8.8 0 0 1-.280.9Z', '#fc6d26') };
const KINDS = { new: 'New', changed: 'Changed', deleted: 'Deleted', renamed: 'Renamed', conflict: 'Conflict' };
const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const short = (n) => (n > 999 ? '999+' : n);
const KEY = /Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl+';

export function createGitPanel(ctx) {
  let state = null, full = null, el = null, tab = 'changes', q = '', working = '', asked = 0;
  // The commit being written. text: null until the person types. skip: files left out. fork: to a new branch. then: the branch to switch to after it.
  const fresh = () => ({ text: null, skip: new Set(), seen: new Set(), fork: false, name: null, then: null, more: null, by: '', email: '' });
  let draft = fresh();
  let drawn = null, shown = ''; // the result whose tick was drawn, and the step shown in the bar: they move in once
  let signIn = null; // the repository that git could not sign in to, when doing that here would help: { kind, remote }
  let wrong = ''; // why the last step did not work: it stays in the panel until the next step
  let done = null; // what was just done ({ title, text, … }), until something changes or the panel closes
  const btn = () => document.querySelector('#topbar .git-btn');
  let choice = {}, again = false, diffOpen = false; // settling a merge: file → whose version, and whether the person wants to choose anew
  let into = {}; // where a merge or a request goes, when the person chose: place → branch
  const nameOf = (s) => s.branch || (s.sha ? 'no branch' : 'no commits yet');
  const names = () => full?.branches.map((b) => b.name) || [];

  async function read(all) {
    const n = ++asked;
    try {
      const r = await fetch('__fs/git' + (all ? '?full=1' : ''), { cache: 'no-store' });
      if (!r.ok || n !== asked) return;
      const before = JSON.stringify(state), next = await r.json();
      if (n !== asked) return;
      if (next.repo && all) {
        full = next;
        for (const f of full.files) if (!draft.seen.has(f.path)) { draft.seen.add(f.path); if (!f.tracked && looksPrivate(f.path)) draft.skip.add(f.path); }
        if (done) { const now = `${full.sha} ${full.changed}`; done.at ??= now; if (now !== done.at) done = null; } // something happened since
      }
      const { repo, branch, sha, upstream, behind, changed, push, remote, setup } = next, merging = next.merge?.status || null;
      if (merging !== state?.merging) { again = false; if (!merging) choice = {}; }
      state = { repo, branch, sha, upstream, behind, changed, push, remote, setup, merging };
      if (!repo && !(setup && el)) close();
      if (JSON.stringify(state) !== before) ctx.renderTopbar();
      if (el) paint();
    } catch {}
  }
  let timer;
  const refresh = () => { clearTimeout(timer); timer = setTimeout(() => { if (!document.hidden) { read(!!el); if (el) connect.reload(); } }, 250); };

  /** Ask git to do something → its answer, or null after saying why not. */
  async function act(body) {
    if (working) return null;
    working = [body.request ? 'request' : body.action, body.remote].filter(Boolean).join(':'); wrong = ''; signIn = null; drawn = null; paint();
    try {
      const r = await fetch('__fs/git', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const o = await r.json();
      if (!r.ok) { signIn = o.signIn || null; throw new Error(o.error || 'Git did not answer.'); }
      return o;
    } catch (e) { if (el) { wrong = e.message; done = null; } else ctx.toast(e.message, 'error', 9000); return null; }
    finally { working = ''; }
  }

  // ---------- what the person does ----------
  const ideas = () => suggestions(ctx.comments?.all() || [], full.commits[0]?.at);
  const text = () => draft.text ?? ideas()[0] ?? '';
  const picked = () => full.files.filter((f) => !draft.skip.has(f.path));
  const message = () => text().trim() || commitName(picked(), full.project); // the description is optional
  const forkName = () => draft.name ?? branchFor(message(), names());
  const forking = () => draft.fork || !full.branch;

  /** The box for the description, and below it what the commit is called without one. typed(): after each change. */
  function describing(typed = () => {}) {
    const auto = h('p', { class: 'git-hush git-auto' }), say = () => { auto.hidden = !!text().trim() || !picked().length; auto.textContent = `Left empty, it will say “${message()}”.`; };
    const area = h('textarea', { class: 'git-text', 'data-fs': 'git-text', rows: '2', placeholder: 'Describe your changes (optional)', 'aria-label': 'Describe your changes (optional)', oninput: (e) => { draft.text = e.target.value; say(); typed(); } });
    area.value = text(); say();
    return [area, auto];
  }
  const goes = () => (draft.then ? `Commit and switch to ${draft.then.name}` : forking() ? 'Create branch and commit' : `Commit to ${full.branch}`);
  /** Look at it first: before and after over the whole window, and the commit from there. */
  async function review() {
    const r = await act({ action: 'review', files: picked().map((f) => f.path) });
    if (!r) return read(!!el);
    const { then } = draft;
    close(); draft.then = then;
    const said = await showVersions(ctx, { ask: { title: 'Review your changes', text: 'Nothing is committed yet.', label: ['Before', 'After'], trees: r.trees, files: r.files, project: r.project, body: describing(),
      actions: [[goes(), 'commit', true]], note: forking() ? `The new branch is called ${branchFor(forkName(), names())}.` : full.places.length ? 'Kept on this computer until you push.' : 'Kept on this computer.' } });
    await open('changes');
    if (!full) await read(true);
    draft.then = then; paint();
    if (said) await commit(r.trees.after);
  }
  /** Straight to the commit: asked once more, with the review one click away. */
  function unseen() {
    const where = forking() ? `the new branch ${branchFor(forkName(), names())}` : full.branch, pick = (fs, label, run, more) => h('button', { class: 'btn', 'data-fs': fs, onclick: () => { ask.close(); ask.remove(); run?.(); }, ...more }, label);
    const ask = h('dialog', { class: 'cv-page-dialog git-sure', 'aria-label': 'Commit without reviewing?', onclose: () => ask.remove() },
      h('h2', null, 'Commit without reviewing?'), h('p', null, `Are you sure you want to commit to ${where} without reviewing your changes first?`),
      h('div', { class: 'cv-page-dialog-actions' }, pick('git-sure-no', 'Cancel'), pick('git-sure', 'Commit without review', () => commit()), pick('git-sure-review', 'Review first', review, { class: 'btn primary', autofocus: true })));
    ask.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; e.stopPropagation(); e.preventDefault(); ask.close(); ask.remove(); });
    document.body.append(ask); ask.showModal();
  }
  const asking = () => document.querySelector('.git-sure');
  /** reviewed: the version that was looked at, when it was. */
  async function commit(reviewed) {
    const says = message(), files = picked().map((f) => f.path), then = draft.then;
    if (!says) return;
    const branch = forking() ? branchFor(forkName(), names()) : null;
    if (forking() && !branch) { el.querySelector('.git-fork')?.focus(); return; }
    if (!full.who && !(draft.by && draft.email)) { el.querySelector(draft.by ? '.git-email' : '.git-by')?.focus(); return; }
    const r = await act({ action: 'commit', message: says, files, ...(reviewed ? { reviewed } : {}), ...(branch ? { branch } : {}), ...(full.who ? {} : { name: draft.by, email: draft.email }), screen: whereNow(ctx).screen, theme: ctx.prefs.theme });
    if (r) {
      draft = { ...fresh(), skip: draft.skip, seen: draft.seen };
      if (then) { if (await act({ action: 'switch', ...then })) { ctx.toast(`Committed. You are on ${then.name} now.`); close(); } }
      else done = { title: `Committed to ${r.branch}`, text: `“${says.split('\n')[0]}” is on this computer.`, undo: r.undo ? { sha: r.sha, message: says } : null };
    }
    await read(!!el);
  }
  async function undo({ sha, message, what = 'commit' }) {
    if (!(await act({ action: 'undo', sha }))) return read(!!el);
    done = null; tab = 'changes';
    if (what === 'commit') draft.text = message;
    ctx.toast({ merge: 'Merge undone.', revert: 'Revert undone.', restore: 'You are back where you were.' }[what] || 'Commit undone. Your changes are still here.');
    await read(!!el);
  }
  /** remote: the repository a branch is in, when it is not on this computer yet. */
  async function switchTo(name, remote) {
    // Uncommitted work is never in the way: commit it here first, in the same step.
    if (picked().length) { draft.then = { name, remote }; draft.fork = false; tab = 'changes'; done = null; paint(); el.querySelector('.git-text')?.focus(); return; }
    if (await act({ action: 'switch', name, remote })) { ctx.toast(remote ? `Got ${name} and switched to it` : `Switched to ${name}`); close(); }
    await read(!!el);
  }
  async function create(name) {
    if (await act({ action: 'create', name })) { q = ''; ctx.toast(`Created ${name} and switched to it`); close(); }
    await read(!!el);
  }
  const at = (r) => [r.label, r.repo].filter(Boolean).join(' ');
  async function push(remote) {
    const r = await act({ action: 'push', remote });
    // A server whose kind is not known may say itself where a request is made.
    if (r) done = { title: `Pushed to ${r.label}`, text: `${r.branch} is in ${r.repo || r.label} now.`, link: !r.kind && r.url ? { url: r.url } : null };
    await read(!!el);
  }
  async function request(remote, to) {
    // Opened now, while the browser still sees it as the person's click; it goes to the address once the push is done.
    const page = window.open('', '_blank');
    const r = await act({ action: 'push', request: true, remote, into: to });
    if (r?.url) {
      if (page) { page.opener = null; page.location.replace(r.url); }
      done = { title: `${cap(requestWord(r.kind))} ready`, text: `${r.branch} into ${r.into}, in ${at(r)}. ${page ? 'Check it there and press Create.' : 'Open it to check it and press Create.'}`, link: { url: r.url, kind: r.kind }, place: r.remote };
    } else page?.close();
    await read(!!el);
  }
  /** Both sides changed the same lines: the panel goes on with that. */
  const clash = (r) => { if (r?.conflict) { done = null; choice = {}; tab = 'changes'; } return !!r?.conflict; };
  async function pull(remote) {
    const r = await act({ action: 'pull', remote });
    if (r && !clash(r)) done = { title: `Pulled from ${r.label}`, text: `${r.branch} on this computer has the newest commits.` };
    await read(!!el);
  }
  const merged = (r) => ({ title: `Merged into ${r.into}`, text: `Everything on ${r.branch} is in ${r.into} now, on this computer only.`, undo: { sha: r.sha, what: 'merge' } });
  const updated = (r) => ({ title: `Updated from ${r.main}`, text: `${r.branch} has everything from ${r.main} now.`, undo: r.undo === false ? null : { sha: r.sha, what: 'merge' } });
  async function merge(to) {
    const r = await act({ action: 'merge', into: to });
    if (r && !clash(r)) done = merged(r);
    await read(!!el);
  }
  async function update(remote) {
    const r = await act({ action: 'update', remote });
    if (r && !clash(r)) done = updated(r);
    await read(!!el);
  }
  async function solve(m) {
    const how = Object.fromEntries(m.files.filter((f) => f.how !== 'both').map((f) => [f.path, pickOf(f)]));
    if (await act({ action: 'solve', id: m.id, how, screen: whereNow(ctx).screen, theme: ctx.prefs.theme })) again = false;
    await read(!!el);
  }
  async function finish(m) {
    const r = await act({ action: 'finishMerge', id: m.id });
    if (r) done = r.of === 'revert' ? { title: `Reverted “${r.subject}”`, text: 'What it changed is out. The commit itself stays in the list.', undo: { sha: r.sha, what: 'revert' } } : r.of === 'merge' ? merged(r) : r.of === 'update' ? updated(r) : { title: 'Pulled and merged', text: `${r.branch} has both versions now. Push to share it.`, undo: { sha: r.sha, what: 'merge' } };
    await read(!!el);
  }
  /** One commit over the whole window, with its screens before and after. */
  async function visit(sha) {
    close();
    const r = await showVersions(ctx, { sha });
    if (!r) return;
    await open('changes');
    if (!clash(r)) done = r.action === 'revert' ? { title: `Reverted “${r.subject}”`, text: 'What it changed is out. The commit itself stays in the list.', undo: { sha: r.sha, what: 'revert' } }
      : { title: r.file ? `${r.file} restored` : 'You are back at this version', text: `As it was in “${r.subject}”.`, undo: { sha: r.sha, what: 'restore' } };
    await read(!!el);
  }
  async function inspect(m, title) {
    close();
    const r = await showVersions(ctx, { ask: { title, text: m.text || 'Combined the way you chose.', trees: m.trees, actions: [[m.of === 'revert' ? 'Commit revert' : 'Commit merge', 'finish', true], ['Choose again', 'again']] } });
    await open('changes');
    if (r?.action === 'finish') finish(full?.merge || m); else if (r) { again = true; paint(); }
  }
  async function cancelMerge(m) { if (await act({ action: 'cancelMerge', id: m.id })) ctx.toast('Cancelled. Nothing changed.'); await read(!!el); }
  async function setUp() {
    if (await act({ action: 'init' })) { tab = 'changes'; draft.text = 'First version'; }
    await read(true);
    el?.querySelector('.git-text')?.select();
  }
  const look = async (...remotes) => { for (const remote of remotes) if (!(await act({ action: 'fetch', remote }))) break; await read(!!el); };
  const connect = createConnect(ctx, { act, paint: () => paint(), show: () => { tab = 'changes'; done = null; wrong = ''; paint(); }, el: () => el, working: () => working, big: (...a) => big(...a), icons: { ...PLACE, other: SERVER },
    places: () => full?.places || [], project: () => ctx.manifest?.name || '', reload: () => read(!!el),
    signedIn: (r) => { tab = 'changes'; ctx.toast(`Signed in to ${at(r)}`); look(r.remote); },
    async connected(r) {
      tab = 'changes';
      done = { title: r.made ? `${r.repo} is ready` : `Connected to ${r.repo || r.label}`, text: r.empty ? `Press Push to put ${r.branch} there.` : r.apart ? `There is other work in it already. Pull puts that together with yours. Not the right one? Disconnect it under Connections.` : 'You can push and pull from here now.', connected: true };
      await read(!!el);
    } });
  const cap = (x) => x[0].toUpperCase() + x.slice(1);
  const requestWord = (kind) => (kind === 'gitlab' ? 'merge request' : 'pull request');

  // ---------- the button ----------
  /** The top bar is drawn anew often, so these are made from what is known. */
  function button() {
    if (state?.setup) return [h('button', { class: 'btn ghost git-btn' + (el ? ' on' : ''), 'data-fs': 'git', 'data-tb': 'Keep a history of this project', 'aria-haspopup': 'dialog', 'aria-expanded': String(!!el), onclick: () => (el ? close() : open('changes')) }, h('span', { class: 'git-ico', html: ICON }), 'Set up Git')];
    if (!state?.repo) return [];
    const { changed, push: up, behind, remote, merging } = state, name = nameOf(state);
    const step = merging ? { working: 'Merging…', ready: 'Check result' }[merging] || 'Conflict' : changed ? 'Commit' : up ? 'Push' : '', arrives = step && step !== shown;
    shown = step;
    const says = [state.branch ? `Branch: ${name}` : 'Not on a branch', changed && many(changed, 'change'), up && `${many(up, 'commit')} to push to ${at(remote)}`, behind && `${many(behind, 'commit')} to pull from ${at(remote)}`].filter(Boolean);
    return [
      h('button', { class: 'btn ghost git-btn' + (el ? ' on' : ''), 'data-fs': 'git', 'data-tb': says.join('\n'), 'aria-label': says.join(', '), 'aria-haspopup': 'dialog', 'aria-expanded': String(!!el), onclick: () => (el ? close() : open(changed || merging ? 'changes' : 'branches')) },
        h('span', { class: 'git-ico', html: ICON }), h('span', { class: 'git-name' }, name),
        changed ? h('span', { class: 'git-chip' }, `±${short(changed)}`) : null,
        behind ? h('span', { class: 'git-chip sync' }, `↓${behind}`) : null,
        up ? h('span', { class: 'git-chip sync' }, `↑${up}`) : null),
      step ? h('button', { class: 'btn git-step' + (arrives ? ' arrives' : ''), 'data-fs': 'git-step', 'data-tb': merging ? 'The same lines were changed twice' : step === 'Commit' ? `Commit your changes  ${KEY}S` : `Push ${many(up, 'commit')} to ${at(remote)}`, onclick: () => open('changes') }, step) : null,
    ];
  }

  // ---------- the panel ----------
  const big = (label, run, { on = false, fs, key = '' } = {}) => h('button', { class: 'btn git-go' + (on ? ' primary' : ''), 'data-fs': fs, disabled: !!working, onclick: run }, h('span', null, label), key ? h('kbd', null, key) : null);
  const DOING = { update: 'Updating…', push: 'Pushing…', pull: 'Pulling…', merge: 'Merging…', request: 'Pushing…' };

  /** One step, read as a sentence: [Push] to spring-menu. */
  const line = (id, verb, word, to, run, tip) => h('div', { class: 'git-line' },
    h('button', { class: 'btn', 'data-fs': 'git-' + id.replace(':', '-'), disabled: !!working, title: tip, onclick: run }, working === id ? DOING[id.split(':')[0]] : verb), h('span', null, word), ...[to].flat());
  /** The branch a merge or a request goes into: the usual one, or another that the person picks. */
  function target(key, list, main) {
    const all = list.map((b) => b.name).filter((n) => n !== full.branch), now = all.includes(into[key]) ? into[key] : all.includes(main) ? main : all[0];
    if (all.length < 2) return [now, h('b', null, now)];
    return [now, h('select', { class: 'git-into', 'data-fs': 'git-into-' + key, 'aria-label': 'Into which branch', disabled: !!working, onchange: (e) => { into[key] = e.target.value; paint(); } }, ...all.map((n) => h('option', { value: n, selected: n === now }, n)))];
  }
  const placeHead = (icon, label, repo, more) => [h('span', { class: 'git-ico', html: icon }), h('b', null, label), h('small', { title: repo }, repo), more];

  /** A card for this computer and one for each repository it is connected to, with what can be done there. The likeliest step is blue. */
  function cards() {
    const { past, main, branch, places } = full, out = [];
    if (!branch || !full.sha) return [];
    const card = (icon, label, repo, status, lines) => out.push(h('section', { class: 'git-card', 'aria-label': `${label} ${repo}` }, h('header', null, ...placeHead(icon, label, repo, status ? h('em', null, status) : null)), ...lines));
    const here = [], news = (n) => [h('b', null, main), h('small', null, `${n} new`)];
    if (main && branch !== main && full.news) here.push(line('update', 'Update', 'from', news(full.news), () => update(), `Brings ${many(full.news, 'commit')} from ${main} on this computer into ${branch}`));
    if (main && branch !== main && past?.ahead) { const [to, pick] = target('here', full.branches, main); here.push(line('merge', 'Merge', 'into', pick, () => merge(to), `Puts everything on ${branch} into ${to}, on this computer only`)); }
    if (!done?.place) card(LAPTOP, 'This computer', full.folder, here.length ? '' : 'Commits are kept here', here);
    for (const p of places) {
      if (p.name === done?.place) continue;
      const steps = [], same = () => h('b', { title: branch }, branch);
      if (p.behind) steps.push(line(`pull:${p.name}`, 'Pull', 'from', same(), () => pull(p.name), `Brings ${many(p.behind, 'commit')} from ${at(p)} to this computer`));
      if (p.push || !p.there) steps.push(line(`push:${p.name}`, 'Push', 'to', p.there ? same() : [same(), h('small', null, 'new there')], () => push(p.name), `Sends ${branch} to ${at(p)}`));
      if (p.news) steps.push(line(`update:${p.name}`, 'Update', 'from', [h('b', null, p.main), h('small', null, `${p.news} new`)], () => update(p.name), `Brings ${many(p.news, 'commit')} from ${p.main} in ${at(p)} into ${branch}, on this computer`));
      if (p.ahead && (p.kind === 'github' || p.kind === 'gitlab')) {
        const [to, pick] = target(p.name, p.branches, p.main);
        steps.push(line(`request:${p.name}`, cap(requestWord(p.kind)), 'into', pick, () => request(p.name, to), `Pushes ${branch}, then opens ${p.label} with the form filled in`));
      }
      card(PLACE[p.kind] || SERVER, p.label, p.repo, [p.behind && `${p.behind} to pull`, p.push ? `${p.push} to push` : !p.there && 'Not there yet'].filter(Boolean).join(' · ') || (p.news ? '' : 'Up to date'), steps);
    }
    if (!places.length) out.push(h('section', { class: 'git-card off' }, h('header', null, ...placeHead(SERVER, 'GitHub or GitLab', 'not connected')), h('p', null, 'Keep a copy online, and work on it with others.'), connect.starts(), h('button', { class: 'git-link', 'data-fs': 'connect-other', disabled: !!working, onclick: () => connect.open('other') }, 'Use an address instead')));
    else if (out.length) out.push(h('button', { class: 'git-link git-more', 'data-fs': 'connections', disabled: !!working, onclick: () => connect.open() }, 'Connections'));
    const first = places[0]?.name, all = out.flatMap((x) => [...x.querySelectorAll('.git-line .btn')]);
    (['pull', 'request', 'push'].map((k) => all.find((b) => b.dataset.fs === `git-${k}-${first}`)).find(Boolean) || (places.length ? null : all[0]))?.classList.add('primary');
    const looking = working.startsWith('fetch');
    return out.length ? [h('div', { class: 'git-from' }, h('span', null, done?.place ? 'Also send ' : 'From ', h('b', null, branch)),
      places.length ? h('button', { class: 'git-link', 'data-fs': 'git-look', disabled: !!working, title: 'See what others pushed', onclick: () => look(...places.map((p) => p.name)) }, looking ? 'Looking…' : 'Refresh') : null), ...out] : [];
  }
  const link = (x) => h('a', { class: 'btn', href: x.url, target: '_blank', rel: 'noopener noreferrer', 'data-fs': 'git-link' }, x.kind ? `Open ${requestWord(x.kind)}` : 'Open a request there');

  const undoOf = (c) => ({ sha: c.sha, message: c.subject, what: c.sha === full.undo ? full.undoIs : 'commit' });

  // ---------- both branches changed the same lines ----------
  const agentReady = () => !!ctx.chat?.ready();
  const pickOf = (f) => choice[f.path] || (f.kind !== 'text' ? f.how : f.how === 'agent' && !agentReady() ? '' : f.how);
  function mergeView(m) {
    const undoing = m.of === 'revert', word = undoing ? 'revert' : 'merge', mine = m.of === 'pull' ? 'this computer' : m.ours, other = m.of === 'pull' ? m.where || m.theirs : m.theirs;
    const title = (t, text) => h('div', { class: 'git-merge' }, h('b', null, t), text ? h('p', null, text) : null);
    const cancel = h('button', { class: 'git-link', 'data-fs': 'git-merge-cancel', disabled: !!working, onclick: () => cancelMerge(m) }, `Cancel ${word}`);
    const its = m.files.filter((f) => f.how === 'agent').length;
    if (m.status === 'working') return [title(its ? `${m.agentName || 'The agent'} is merging ${many(its, 'file')}` : 'Merging', 'In a copy. Your project stays as it is until you commit the result.'),
      h('div', { class: 'git-steps', role: 'status' }, h('i', { class: 'git-spin' }), h('span', null, m.steps.at(-1) || 'Reading both versions')),
      big('Stop', () => act({ action: 'stopSolving', id: m.id }).then(() => read(!!el)), { fs: 'git-merge-stop' })];
    if (m.status === 'ready' && !again) {
      const img = (side, label) => h('figure', null, h('img', { src: `__fs/task-picture.png?id=${m.id}&side=${side}`, alt: '', onerror: (e) => e.target.closest('.git-shots')?.remove() }), h('figcaption', null, label));
      return [title(`Check the ${word}`, m.text || `${mine} and ${other} are combined the way you chose.`),
        m.pictured ? h('div', { class: 'git-shots' }, img('now', 'Now'), img('claude', `After the ${word}`)) : null,
        m.trees ? big('See every change', () => inspect(m, `Check the ${word}`), { fs: 'git-merge-look' }) : null,
        m.diff ? h('details', { class: 'git-files', open: diffOpen, ontoggle: (e) => { diffOpen = e.target.open; } }, h('summary', null, `What changes on ${m.of === 'pull' ? m.ours : mine}`),
          h('pre', { class: 'git-diff' }, ...m.diff.split('\n').filter((l) => !/^(diff|index|---|new file|deleted file|similarity|old mode|new mode|\\)/.test(l)).map((l) => (l.startsWith('+++ ') ? h('b', null, l.slice(4).replace(/^b\//, '') + '\n') : l.startsWith('@@') ? h('i', null, '⋯\n') : h('span', { class: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '' }, l + '\n'))))) : null,
        big(working === 'finishMerge' ? 'Committing…' : `Commit ${word}`, () => finish(m), { on: true, fs: 'git-merge-go', key: `${KEY}↵` }),
        big('Choose again', () => { again = true; paint(); }, { fs: 'git-merge-again' }), cancel];
    }
    const open = m.files.filter((f) => f.how !== 'both'), kept = m.files.length - open.length, all = open.every(pickOf), ask = open.some((f) => pickOf(f) === 'agent'), name = ctx.chat?.agentName() || 'an agent';
    const words = (f) => undoing ? [...(f.kind === 'text' ? [['agent', agentReady() ? `${name} takes out only this commit` : 'An agent takes out only this commit', !agentReady()]] : []), ['ours', f.kind === 'deleted-here' ? 'Leave it deleted' : 'Leave it as it is now'], ['theirs', f.kind === 'deleted-there' ? 'Delete it' : 'Put it back to before this commit']] : (f.kind === 'deleted-there' ? [['ours', `Keep it, as on ${mine}`], ['theirs', `Delete it, as on ${other}`]] : f.kind === 'deleted-here' ? [['theirs', `Keep it, as on ${other}`], ['ours', `Delete it, as on ${mine}`]]
      : [...(f.kind === 'text' ? [['agent', agentReady() ? `${name} combines both` : 'An agent combines both', !agentReady()]] : []), ['ours', `Keep the version on ${mine}`], ['theirs', `Keep the version on ${other}`]]);
    return [title(undoing ? `Later commits changed the same place as “${m.subject}”` : `${mine} and ${other} changed the same place`, 'Choose what to keep. Nothing has changed in your project yet.'),
      m.error ? h('div', { class: 'git-wrong', role: 'alert' }, m.error) : null,
      h('div', { class: 'git-clash' }, ...open.map((f) => h('label', { title: f.path }, h('span', { class: 'sw-nm' }, fileLabel(f.path, full.project)),
        h('select', { class: 'git-into', 'data-fs': 'git-keep-' + f.path, disabled: !!working, onchange: (e) => { choice[f.path] = e.target.value; paint(); } },
          pickOf(f) ? null : h('option', { value: '', selected: true, disabled: true }, 'Choose…'), ...words(f).map(([v, t, off]) => h('option', { value: v, selected: v === pickOf(f), disabled: !!off }, t))))),
        kept ? h('p', { class: 'git-hush' }, 'Comments from both are kept.') : null),
      !agentReady() && open.some((f) => f.kind === 'text') ? big(undoing ? 'Choose an agent to sort it out' : 'Choose an agent to combine them', () => { close(); ctx.comments?.setOpen(true, 'agent'); }, { on: !all, fs: 'git-merge-agent' }) : null,
      all ? big(ask ? `Ask ${name} to ${word}` : 'See the result', () => solve(m), { on: true, fs: 'git-merge-solve' }) : null, cancel];
  }

  function changesView() {
    if (connect.on) return connect.view();
    if (full.merge) return mergeView(full.merge);
    if (done) return [h('div', { class: 'git-done' }, h('span', { class: 'git-ok', html: TICK }), h('b', null, done.title), h('p', null, done.text),
      h('div', { class: 'git-row2' }, done.link ? link(done.link) : null, done.undo ? h('button', { class: 'btn', 'data-fs': 'git-undo', disabled: !!working, onclick: () => undo(done.undo) }, `Undo ${done.undo.what || 'commit'}`) : null)),
    ...(done.place && full.places.length < 2 ? [] : cards())];
    if (!full.changed) {
      const last = full.commits[0], next = cards(), kept = full.total;
      // Small: what can be done with the commits matters more here. The tick is for something that just worked.
      return [h('div', { class: 'git-quiet' }, h('div', null, h('b', null, 'No changes to commit'), h('small', null, last ? `Last commit: “${last.subject}”, ${ago(last.at)}${ago(last.at) === 'now' ? '' : ' ago'}.` : 'Change something, then commit it here.', kept ? ` ${many(kept, 'private file')} left out.` : '')),
        full.undo ? h('button', { class: 'btn', 'data-fs': 'git-undo', disabled: !!working, onclick: () => undo(undoOf(last)) }, `Undo ${undoOf(last).what}`) : null),
        ...next, full.sha && full.branch === full.main && !full.push ? big('Create a branch', () => { tab = 'branches'; paint(); el.querySelector('.git-q')?.focus(); }, { fs: 'git-new' }) : null];
    }
    if (full.total > full.files.length) return [h('div', { class: 'sw-none' }, `${full.total} files changed. That many is usually something git should ignore, such as installed packages. Ask an agent to “set up .gitignore”, then commit.`)];
    const list = picked(), fork = forking(), hint = ideas().filter((x) => !text().includes(x)), left = full.files.length - list.length;
    const [area, auto] = describing(() => sync());
    const name = fork ? h('input', { class: 'git-fork', 'data-fs': 'git-fork', 'aria-label': 'Name of the new branch', placeholder: 'Name of the new branch', value: forkName(), oninput: (e) => { draft.name = e.target.value; sync(); } }) : null;
    const field = (key, cls, label, type) => h('input', { class: 'git-fork ' + cls, 'data-fs': cls, type, 'aria-label': label, placeholder: label, autocomplete: type === 'email' ? 'email' : 'name', value: draft[key], oninput: (e) => { draft[key] = e.target.value.trim(); sync(); } });
    const who = full.who ? null : h('div', { class: 'git-who' }, h('p', { class: 'git-hush' }, 'Git puts a name and email on every commit. People you share the project with can see them.'),
      h('label', { class: 'git-named' }, field('by', 'git-by', 'Your name', 'text')), h('label', { class: 'git-named' }, field('email', 'git-email', 'Your email', 'email')));
    const go = big(working === 'commit' ? 'Committing…' : goes(), unseen, { fs: 'git-go' });
    const first = big(working === 'review' ? 'Opening…' : 'Review and commit', review, { on: true, fs: 'git-review', key: `${KEY}↵` });
    first.title = 'See it before and after, then commit';
    const other = draft.then || !full.branch || !full.sha ? null : fork ? h('button', { class: 'git-link', 'data-fs': 'git-same', disabled: !!working, onclick: () => { draft.fork = false; paint(); } }, `Commit to ${full.branch} instead`)
      : big('Commit to new branch', () => { draft.fork = true; paint(); const box = el.querySelector('.git-fork'); box?.focus(); box?.select(); }, { fs: 'git-fork-on' });
    /** What typing changes, without drawing the box again. */
    function sync() {
      if (name && draft.name === null) name.value = forkName();
      go.disabled = first.disabled = !!working || !list.length || (fork && !branchFor(forkName(), names())) || (who && !(draft.by && /^\S+@\S+$/.test(draft.email)));
    }
    sync();
    return [
      draft.then ? h('div', { class: 'git-note' }, `Commit your changes on ${full.branch} before you switch to ${draft.then.name}.`, h('button', { class: 'git-link', onclick: () => { draft.then = null; paint(); } }, 'Stay here')) : null,
      area, auto,
      hint.length ? h('div', { class: 'git-hints' }, ...hint.map((x) => h('button', { class: 'git-hint', title: 'Add this', onclick: () => { draft.text = text().trim() ? `${text().trim()}, ${x[0].toLowerCase()}${x.slice(1)}` : x; paint(); } }, '+ ', x))) : null,
      name ? h('label', { class: 'git-named' }, h('span', { html: ICON }), name) : null,
      who, first, go, other,
      h('p', { class: 'git-hush' }, full.places.length ? 'Kept on this computer until you push.' : 'Kept on this computer.'),
      h('details', { class: 'git-files', open: draft.more ?? full.files.length <= 8, ontoggle: (e) => { draft.more = e.target.open; } },
        h('summary', null, many(list.length, 'changed file'), left ? h('em', null, ` · ${left} left out`) : null),
        ...full.files.map((f) => h('label', { class: 'git-file', title: `${KINDS[f.kind]}: ${f.from ? f.from + ' → ' : ''}${f.path}` },
          h('input', { type: 'checkbox', checked: !draft.skip.has(f.path), onchange: (e) => { if (e.target.checked) draft.skip.delete(f.path); else draft.skip.add(f.path); paint(); } }),
          h('span', { class: 'sw-nm' }, fileLabel(f.path, full.project)),
          h('small', { class: 'git-kind ' + f.kind }, !f.tracked && looksPrivate(f.path) ? 'Looks private' : KINDS[f.kind])))),
    ];
  }

  function branchView() {
    const word = q.trim(), make = branchFor(word, names()), match = (b) => !word || b.name.toLowerCase().includes(word.toLowerCase()) || (make && b.name.includes(make));
    const search = h('input', { class: 'sw-q git-q', 'data-fs': 'git-q', placeholder: 'Find a branch, or name a new one…', value: q, 'aria-label': 'Find a branch, or name a new one', oninput: (e) => { q = e.target.value; paint(); } });
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.querySelector('.git-list .git-row:not(:disabled)')?.click(); });
    const exact = full.branches.some((b) => b.name === word), mine = new Set(names());
    const row = (b, { here, off, tip, more, run }) => h('button', { class: 'sw-it git-row' + (here ? ' cur' : ''), disabled: !!working || off, 'aria-current': here ? 'true' : null, title: tip, onclick: run },
      h('span', { class: 'git-tick' }, here ? '✓' : ''), h('span', { class: 'sw-nm' }, b.name), h('span', { class: 'git-when' }, ...more));
    const group = (icon, label, repo, more, rows, none) => (word && !rows.length ? [] : [h('div', { class: 'git-place' }, ...placeHead(icon, label, repo, more)), ...(rows.length ? rows : [h('div', { class: 'sw-none' }, none)])]);
    return [
      h('label', { class: 'sw-search' }, search),
      h('div', { class: 'git-list' },
        make && !exact ? h('button', { class: 'sw-it git-row git-make', 'data-fs': 'git-create', disabled: !!working, onclick: () => create(make) }, h('span', { class: 'git-tick' }, '+'), h('span', { class: 'sw-nm' }, 'Create ', h('b', null, make)), h('span', { class: 'git-when' }, full.changed ? 'with your changes' : `from ${nameOf(full)}`)) : null,
        ...group(LAPTOP, 'This computer', full.folder, null, full.branches.filter(match).map((b) => row(b, { here: b.name === full.branch, off: !!b.elsewhere, tip: b.elsewhere ? `Open in another folder: ${b.elsewhere}` : `Last commit: ${b.subject}`, more: [b.elsewhere ? 'other folder' : ago(b.at)], run: () => (b.name === full.branch ? close() : switchTo(b.name)) })), 'No branches yet.'),
        !word && full.branches.length === 1 ? h('div', { class: 'sw-none' }, 'A branch is a copy to try something in. Name one above; what is on this one stays as it is.') : null,
        // A repository's branches, as of the last look: one that is not here yet is fetched with a click.
        ...full.places.flatMap((p) => group(PLACE[p.kind] || SERVER, p.label, p.repo,
          h('button', { class: 'git-link', 'data-fs': 'git-fetch-' + p.name, disabled: !!working, title: p.checked ? `Last looked ${ago(p.checked)}${ago(p.checked) === 'now' ? '' : ' ago'}` : 'See what is new there', onclick: () => look(p.name) }, working === `fetch:${p.name}` ? 'Looking…' : 'Refresh'),
          p.branches.filter(match).map((b) => row(b, { here: false, tip: mine.has(b.name) ? `Last commit there: ${b.subject}` : `Only in ${at(p)}. Click to get a copy on this computer.`,
            more: [b.name === full.branch ? [p.behind && `${p.behind} to pull`, p.push && `${p.push} to push`].filter(Boolean).join(' · ') || 'up to date' : ago(b.at), mine.has(b.name) ? null : h('i', null, 'Get')],
            run: () => (b.name === full.branch ? close() : mine.has(b.name) ? switchTo(b.name) : switchTo(b.name, p.name)) })),
          p.checked ? 'No branches there yet.' : 'Press Refresh to see the branches there.'))),
        !word && !full.places.length && full.sha ? connect.starts('branches-connect') : null,
    ];
  }

  const commitsView = () => [h('div', { class: 'git-list' }, ...(full.commits.length ? full.commits.map((c) => h('div', { class: 'git-commit' },
    h('button', { class: 'git-open', 'data-fs': 'git-commit-' + c.sha.slice(0, 7), title: `${c.subject}\n${c.author} · ${new Date(c.at).toLocaleString()}\n${c.sha.slice(0, 7)}\nSee what changed`, disabled: !!working, onclick: () => visit(c.sha) },
      c.picture ? h('img', { src: `__fs/git/picture.png?sha=${c.sha}`, alt: '' }) : h('i', { class: 'git-dot' + (full.places.length && !c.on.length ? ' mine' : '') }),
      h('span', { class: 'sw-nm' }, h('b', null, c.subject), h('small', null, `${c.author} · ${ago(c.at)}${full.places.length ? c.on.length ? ` · on ${c.on.join(' and ')}` : ' · only on this computer' : ''}`))),
    c.sha === full.undo && !full.changed ? h('button', { class: 'btn', disabled: !!working, onclick: () => undo(undoOf(c)) }, 'Undo') : null)) : [h('div', { class: 'sw-none' }, 'No commits yet.')]))];

  function paint() {
    if (!el) return;
    const same = tab === 'changes' && full && done && !connect.on && !full.merge && !working ? `${done.title} ${cards().map((x) => x.textContent)}` : null;
    if (same && same === drawn) return; // the tick draws itself once
    drawn = same;
    const now = document.activeElement, keep = el.contains(now) && now.dataset.fs, at = now?.selectionStart, scroll = el.querySelector('.git-repos, .git-list, .git-body.changes')?.scrollTop || 0;
    if (state?.setup) {
      el.replaceChildren(h('div', { class: 'git-body changes' }, ...[h('div', { class: 'git-merge' }, h('b', null, 'Keep a history of this project'), h('p', null, 'Git remembers every version you commit, so you can try things and go back. It stays on this computer until you push it somewhere.')),
        wrong ? h('div', { class: 'git-wrong', role: 'alert', 'data-fs': 'git-wrong' }, wrong) : null,
        big(working ? 'Setting up…' : 'Set up Git', setUp, { on: true, fs: 'git-init' }), h('p', { class: 'git-hush' }, `In ${state.setup}`)].filter(Boolean)));
      return place();
    }
    if (!full) { el.replaceChildren(h('div', { class: 'sw-none' }, 'Loading…')); return place(); }
    const { past, main } = full;
    const stands = !full.branch ? 'Commit to a new branch to keep changes here' : !full.sha ? 'Your first commit starts the history'
      : [full.branch === main ? 'Default branch' : past && (past.ahead ? `${many(past.ahead, 'commit')} ahead of ${main}` : `Same as ${main}`), past?.behind && `${past.behind} behind`, ].filter(Boolean).join(' · ');
    const tabBtn = (id, label) => h('button', { role: 'tab', 'aria-selected': String(tab === id), class: tab === id ? 'on' : '', 'data-fs': 'git-tab-' + id, onclick: () => { connect.shut(); tab = id; wrong = ''; paint(); } }, label);
    el.replaceChildren(
      h('div', { class: 'git-head' }, h('div', null, h('b', null, nameOf(full)), h('small', null, stands)),
        full.branch ? h('button', { class: 'btn icon ghost', title: 'Copy branch name', 'aria-label': 'Copy branch name', html: COPY, onclick: () => navigator.clipboard.writeText(full.branch).then(() => ctx.toast('Branch name copied'), () => ctx.toast('Could not copy.', 'error')) }) : null),
      h('div', { class: 'seg git-tabs', role: 'tablist' }, tabBtn('changes', full.merge ? (full.merge.of === 'revert' ? 'Revert' : 'Merge') : full.changed ? `Changes ${short(full.changed)}` : 'Changes'), tabBtn('branches', 'Branches'), tabBtn('commits', 'Commits')),
      ...(wrong ? [h('div', { class: 'git-wrong', role: 'alert', 'data-fs': 'git-wrong' }, wrong, signIn ? h('button', { class: 'btn', 'data-fs': 'git-sign-in', onclick: () => { const { kind, remote } = signIn; wrong = ''; signIn = null; tab = 'changes'; connect.open(kind, remote); } }, `Sign in to ${signIn.kind === 'gitlab' ? 'GitLab' : 'GitHub'}`) : null)] : []),
      h('div', { class: 'git-body ' + tab }, ...(tab === 'changes' ? changesView() : tab === 'branches' ? branchView() : commitsView()).filter(Boolean)));
    const list = el.querySelector('.git-repos, .git-list, .git-body.changes');
    if (list) list.scrollTop = scroll;
    if (keep) { const again = el.querySelector(`[data-fs="${keep}"]`); again?.focus(); if (at != null) again?.setSelectionRange?.(at, at); }
    place();
  }
  function place() {
    const r = btn()?.getBoundingClientRect();
    if (!el || !r) return;
    el.style.left = `${Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.left))}px`;
    el.style.top = `${r.bottom + 12}px`;
  }
  async function open(on) {
    tab = on;
    if (el) { paint(); } else {
      full = null; q = ''; done = null; wrong = ''; drawn = null; into = {};
      el = h('div', { class: 'float switcher git-panel', role: 'dialog', 'aria-label': 'Git' });
      document.body.append(el);
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
      ctx.renderTopbar(); paint();
      await read(true);
    }
    const area = tab === 'changes' && el?.querySelector('.git-text');
    if (area) { area.focus(); area.select(); } else if (tab === 'branches') el?.querySelector('.git-q')?.focus();
  }
  function close() {
    if (!el) return;
    connect.shut(); el.remove(); el = null; done = null;
    draft.then = null; // what was typed stays for next time
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onKey, true);
    ctx.renderTopbar();
  }
  const outside = (e) => { if (!asking() && !el.contains(e.target) && !e.target.closest?.('.git-btn, .git-step')) close(); };
  const onKey = (e) => {
    if (asking()) return;
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); btn()?.focus(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && tab === 'changes') { const go = el.querySelector('[data-fs="git-review"], [data-fs="git-merge-go"]'); if (go) { e.stopPropagation(); e.preventDefault(); if (!go.disabled) go.click(); } }
  };
  // ⌘S, wherever the person is typing. It never opens the browser's own "save page".
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's' || !state?.repo || ctx.present || ctx.route?.name === 'capture') return;
    e.preventDefault();
    if (e.repeat || asking()) return;
    const go = tab === 'changes' && el?.querySelector('[data-fs="git-review"]');
    if (go) { if (!go.disabled) go.click(); } else open('changes'); // a second ⌘S opens the review
  });

  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('resize', place);
  read();
  return { button, refresh, close };
}
