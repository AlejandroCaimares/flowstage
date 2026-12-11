// Share: export a shared copy from the host (the same as `flowstage export`), download it as a zip, preview it.
import { h, copyText } from './util.js';
import { HOST_LOGOS } from './host-logos.js';

export const SHARE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10V2.5M5.2 5.2 8 2.4l2.8 2.8"/><path d="M3 8.5v3.8c0 .7.6 1.2 1.2 1.2h7.6c.7 0 1.2-.5 1.2-1.2V8.5"/></svg>';

const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export function createShare(ctx) {
  let el = null;
  let anchor = null;
  let state = null; // GET __fs/export
  let busy = false;
  let error = null;
  const opts = { comments: true, pictures: null, app: '' };

  const isOpen = () => !!el;

  function close() {
    el?.remove(); el = null;
    ctx.renderTopbar();
  }

  async function open(btn) {
    anchor = btn;
    el = h('div', { class: 'sh-pop' });
    document.body.append(el);
    paint();
    place();
    try { state = await (await fetch('__fs/export', { cache: 'no-store' })).json(); } catch { state = null; }
    loadPub();
    if (opts.pictures == null && state) opts.pictures = !!state.pictures;
    paint();
  }

  function place() {
    if (!el) return;
    anchor = document.querySelector('.sh-btn') || anchor; // the header re-renders; follow the live button
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    el.style.top = r.bottom + 10 + 'px';
    el.style.right = Math.max(12, innerWidth - r.right) + 'px';
  }

  async function run() {
    busy = true; error = null; paint();
    try {
      const r = await fetch('__fs/export', { method: 'POST', body: JSON.stringify({ comments: opts.comments, pictures: opts.pictures, app: opts.app.trim() || null }) });
      const o = await r.json().catch(() => ({ ok: false, error: 'The export failed.' }));
      if (!o.ok) { error = o.error; if (o.code === 'NEEDS_BUILD' && state) state.needsBuild = true; }
      else state = { ...(state || {}), last: o };
    } catch (e) { error = e.message; }
    busy = false;
    if (el) paint();
  }

  function check(label, key, { disabled, note } = {}) {
    return h('label', { class: 'chk sh-chk' + (disabled ? ' off' : '') },
      h('input', { type: 'checkbox', checked: !!opts[key], disabled, onchange: (e) => { opts[key] = e.target.checked; } }),
      h('span', null, label, note ? h('small', null, note) : null));
  }

  function paint() {
    if (!el) return;
    el.innerHTML = '';
    const s = state;
    el.append(h('div', { class: 'sh-head' }, h('b', null, 'Share a copy'), h('div', { class: 'grow' }),
      h('button', { class: 'btn icon ghost', title: 'Close (Esc)', html: '&times;', onclick: close })));
    el.append(h('p', { class: 'muted' }, 'A copy of Prototype, Canvas, Flow and the comments. Send the zip: people unzip it and double-click Open on Mac or Open on Windows, no install. Or upload it to any static host and send the link. They comment in their browser and send their comments back as a file.'));
    if (!s) { el.append(h('p', { class: 'muted' }, 'Loading…')); return; }

    const n = s.comments || 0;
    el.append(h('div', { class: 'sh-opts' },
      check(`Include comments (${n})`, 'comments', { disabled: !n }),
      check('Pictures-only Canvas', 'pictures', { disabled: !s.chrome || s.pictures, note: !s.chrome ? 'needs Chrome' : s.pictures ? 'always on for this project' : 'keep the device cards in picture mode' })));
    if (s.needsBuild) {
      el.append(h('div', { class: 'sh-build' },
        h('label', null, 'App build folder'),
        h('input', { class: 'fs-input', placeholder: 'dist', value: opts.app, oninput: (e) => (opts.app = e.target.value) }),
        h('small', { class: 'muted' }, 'This app runs from a dev server. Build it, then give its output folder (relative to flowstage.json), or set "app.build" in the manifest.')));
    }
    if (error) el.append(h('p', { class: 'sh-error' }, error));

    const last = s.last;
    el.append(h('button', { class: 'btn primary block', disabled: busy || (s.needsBuild && !opts.app.trim()), onclick: run },
      busy ? h('span', { class: 'sh-spin' }) : null, busy ? (opts.pictures ? 'Exporting… pictures take a minute' : 'Exporting…') : last ? 'Export again' : 'Export'));

    if (last && !busy) {
      const pics = last.pictures && last.pictures.total ? ` · ${last.pictures.done}/${last.pictures.total} pictures` : '';
      el.append(h('div', { class: 'sh-done' },
        h('div', { class: 'sh-ok' }, h('b', null, '✓ Ready'), h('span', { class: 'muted' }, `${size(last.zipSize || last.size)} zip · ${last.comments} comment${last.comments === 1 ? '' : 's'}${pics}`)),
        h('div', { class: 'sh-row' },
          h('a', { class: 'btn', href: '__fs/export/download', download: '' }, 'Download zip'),
          h('a', { class: 'btn ghost', href: '__fs/export/site/', target: '_blank', rel: 'noopener' }, 'Open the copy ↗')),
        h('code', { class: 'sh-path', title: last.out }, last.rel + '/')));
    }
    published();
  }

  // ---------- Publish: a link on a host, with an access code; comments come back on their own ----------
  const HOSTS = [
    { id: 'cloudflare', name: 'Cloudflare', note: 'Free · access code · comments · live cursors' },
    { id: 'netlify', name: 'Netlify', note: 'Free · access code · comments saved' },
    { id: 'vercel', name: 'Vercel', note: 'Free · access code · comments need Upstash storage' },
    { id: 'github', name: 'GitHub Pages', note: 'Files encrypted with the code · comments come back as files' },
    { id: 'gitlab', name: 'GitLab Pages', note: 'Files encrypted with the code · comments come back as files' },
  ];
  // Pages hosts publish by git push: they need a repo, and git's own login.
  const GIT = { github: { name: 'GitHub', branch: 'gh-pages', eg: 'https://github.com/you/repo.git' }, gitlab: { name: 'GitLab', branch: 'flowstage-pages', eg: 'https://gitlab.com/you/project.git' } };
  let pub = null;      // GET __fs/publish
  let useCode = true;
  let passphrase = ''; // your own code instead of a generated one
  let confirmDown = null; // the host asking "take it down?"
  const repos = { github: '', gitlab: '' };
  let askRepo = null; // the Pages host asking for its repo
  let pollT = null;

  async function loadPub() {
    try { pub = await (await fetch('__fs/publish', { cache: 'no-store' })).json(); } catch { pub = null; }
    if (pub) { if (!repos.github) repos.github = pub.githubRepo || ''; if (!repos.gitlab) repos.gitlab = pub.gitlabRepo || ''; }
    const running = pub && Object.values(pub.jobs || {}).some((j) => j.running);
    clearTimeout(pollT);
    if (running && el) pollT = setTimeout(loadPub, 1000);
    if (el) paint();
  }

  async function startJob(to, action) {
    if (GIT[to] && action !== 'login' && !repos[to].trim()) { askRepo = to; paint(); return; }
    const r = await fetch('__fs/publish', { method: 'POST', body: JSON.stringify({ to, action, open: !useCode, code: useCode && passphrase.trim() ? passphrase.trim() : undefined, repo: GIT[to] ? repos[to].trim() : undefined, app: opts.app || undefined, pictures: !!opts.pictures }) });
    const o = await r.json().catch(() => ({}));
    if (!o.ok) ctx.toast(o.error || 'Could not start', 'error');
    loadPub();
  }

  /** The access code: one click copies it (and it selects whole if you double-click). */
  function codeChip(code) {
    const b = h('b', { class: 'sh-codeval', title: 'Click to copy the code', tabindex: '0', role: 'button' }, code);
    const copy = async () => {
      const ok = await copyText(code);
      if (!ok) { const r = document.createRange(); r.selectNodeContents(b); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } // selected: Cmd+C finishes it
      b.classList.add('done'); b.textContent = ok ? 'Copied ✓' : 'Selected: press ⌘C';
      setTimeout(() => { b.classList.remove('done'); b.textContent = code; }, ok ? 1400 : 3500);
    };
    b.addEventListener('click', copy);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(); } });
    return h('span', { class: 'muted' }, 'Code ', b);
  }

  function hostCard(x) {
    const site = pub?.sites?.[x.id];
    const job = pub?.jobs?.[x.id];
    const running = !!job?.running;
    const anyRunning = Object.values(pub?.jobs || {}).some((j) => j.running);
    // An old failure stops showing once a newer publish went through (from the terminal, say).
    const failed = job && !job.running && job.ok === false && !(site?.at && job.done && Date.parse(site.at) > job.done);
    const tookDown = job && job.kind === 'unpublish' && !job.running && job.ok;
    const loggedIn = job && job.kind === 'login' && !job.running && job.ok;
    const btn = h('button', { class: 'btn' + (site?.url ? '' : ' primary'), disabled: anyRunning, onclick: () => startJob(x.id, 'publish') },
      running && job.kind === 'publish' ? h('span', { class: 'sh-spin' }) : null, running && job.kind === 'publish' ? 'Publishing…' : site?.url ? 'Publish again' : 'Publish');
    const card = h('div', { class: 'sh-host' + (site?.url ? ' on' : '') },
      h('div', { class: 'sh-host-top' },
        h('span', { class: 'sh-logo', html: HOST_LOGOS[x.id] }),
        h('div', { class: 'sh-host-name' }, h('b', null, x.name), h('small', { class: 'muted' }, x.note)),
        h('div', { class: 'grow' }), btn));
    if (site?.url) {
      const link = site.code ? `${site.url.replace(/\/$/, '')}/${site.locked ? '#code=' : '?code='}${encodeURIComponent(site.code)}` : site.url;
      const copy = h('button', { class: 'btn ghost' }, 'Copy link');
      copy.addEventListener('click', async () => { if (await copyText(link)) { copy.textContent = 'Copied ✓'; setTimeout(() => (copy.textContent = 'Copy link'), 1500); } else ctx.toast(link, 'info', 8000); });
      card.append(h('div', { class: 'sh-row sh-link' },
        h('a', { href: link, target: '_blank', rel: 'noopener', class: 'sh-url', title: link }, site.url.replace(/^https?:\/\//, '').replace(/\/$/, '')),
        h('div', { class: 'grow' }), site.code ? codeChip(site.code) : h('span', { class: 'chip warn' }, 'Open'), copy));
      card.append(h('div', { class: 'sh-row sh-down' },
        confirmDown === x.id
          ? [h('small', { class: 'muted' }, GIT[x.id] ? 'Take it down? The link stops working for everyone.' : `${x.name} keeps live data, so you finish this one there; Flowstage shows how.`), h('div', { class: 'grow' }),
             h('button', { class: 'btn ghost', onclick: () => { confirmDown = null; paint(); } }, 'Cancel'),
             h('button', { class: 'btn danger', disabled: anyRunning, onclick: () => { confirmDown = null; startJob(x.id, 'unpublish'); } }, GIT[x.id] ? 'Take it down' : 'Show me how')]
          : [h('div', { class: 'grow' }), h('button', { class: 'btn ghost', disabled: anyRunning, onclick: () => { confirmDown = x.id; paint(); } }, running && job.kind === 'unpublish' ? 'Taking down…' : 'Unpublish')]));
      if (site.answering === false) card.append(h('p', { class: 'sh-warn' }, 'The link is not answering yet: a new address can take up to ~15 minutes before it opens. Try it again in a bit; your comments go on it once it does.'));
      if (x.id === 'vercel' && site.comments === false) card.append(h('p', { class: 'sh-warn' }, 'Comments need storage: in Vercel open the project › Storage › Upstash Redis › Connect, then publish again.'));
    }
    if (GIT[x.id] && (askRepo === x.id || (repos[x.id] && !site?.url && !running))) {
      const g = GIT[x.id];
      const inp = h('input', { class: 'fs-input', placeholder: g.eg, value: repos[x.id], oninput: (e) => (repos[x.id] = e.target.value) });
      card.append(h('div', { class: 'sh-build' }, h('label', null, `${g.name} repo (the copy goes to its ${g.branch} branch)`), inp));
      if (askRepo === x.id) setTimeout(() => inp.focus(), 0);
    }
    if (tookDown && !site?.url) card.append(h('p', { class: 'sh-note' }, '✓ Taken down.', job.log?.length ? h('small', { class: 'muted' }, ' ' + job.log.filter((l) => /Pages|Remove|pipeline/i.test(l)).slice(-1)[0] || '') : null));
    if (running || failed || loggedIn) {
      const last = (job.log || []).slice(-3);
      const device = running && job.kind === 'login' && job.loginUrl;
      card.append(h('div', { class: 'sh-log' + (failed ? ' err' : '') },
        running && job.kind === 'login' ? h('p', null, h('span', { class: 'sh-spin' }), device ? ` Approve this computer on ${x.name}'s login page:` : ` Logging in to ${x.name}: finish in the browser window that opened.`) : null,
        device ? h('div', { class: 'sh-device' },
          job.loginCode ? h('div', null, h('small', { class: 'muted' }, 'Check that it shows this code'), h('b', { class: 'sh-code' }, job.loginCode)) : null,
          h('div', { class: 'grow' }),
          h('a', { class: 'btn primary', href: job.loginUrl, target: '_blank', rel: 'noopener' }, 'Open the login page ↗')) : null,
        loggedIn ? h('p', null, `✓ Logged in to ${x.name}. Press Publish.`) : null,
        failed && job.needsLogin ? h('p', null, `Log in to ${x.name} first.`) : failed ? h('p', null, job.error || 'It failed.') : null,
        !loggedIn && !device && last.length ? h('pre', null, last.join('\n')) : null,
        running ? h('button', { class: 'btn ghost sh-cancel', onclick: () => fetch('__fs/publish', { method: 'POST', body: JSON.stringify({ to: x.id, action: 'cancel' }) }).then(loadPub) }, 'Cancel') : null,
        failed && job.needsLogin && !GIT[x.id] ? h('button', { class: 'btn primary', disabled: anyRunning, onclick: () => startJob(x.id, 'login') }, `Log in to ${x.name}`) : null,
        failed && job.needsLogin && GIT[x.id] ? h('small', { class: 'muted' }, `git needs your ${GIT[x.id].name} login: push to the repo once from a terminal, then try again.`) : null));
    }
    return card;
  }

  function published() {
    const sec = h('div', { class: 'sh-pub' },
      h('div', { class: 'sh-row' }, h('b', null, 'Publish a link'), h('div', { class: 'grow' }),
        h('label', { class: 'chk', title: 'Viewers type a short code to open it. Off: anyone with the link can.' },
          h('input', { type: 'checkbox', checked: useCode, onchange: (e) => { useCode = e.target.checked; } }), 'Access code')),
      useCode ? h('input', { class: 'fs-input sh-pass', placeholder: 'Your own passphrase (optional; otherwise one is made)', value: passphrase, oninput: (e) => { passphrase = e.target.value; } }) : null,
      h('small', { class: 'muted' }, 'Puts this copy online. Comments people leave there come back here every 2 minutes. The first time, the host asks you to log in. GitHub and GitLab can\'t check a code, so their copy is encrypted with it: use a long one.'));
    if (!pub) sec.append(h('p', { class: 'muted' }, 'Loading…'));
    else for (const x of HOSTS) sec.append(hostCard(x));
    el.append(sec);
  }

  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el) close(); });
  window.addEventListener('pointerdown', (e) => {
    if (!el || el.contains(e.target) || anchor?.contains(e.target) || e.target.closest?.('.sh-btn')) return;
    close();
  }, true);
  window.addEventListener('resize', place);

  return { isOpen, close, toggle: (btn) => (el ? close() : open(btn)), onPublish: () => el && loadPub() };
}
