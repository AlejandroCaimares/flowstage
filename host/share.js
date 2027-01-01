import { welcomeFigma } from './figma-import-ui.js';
// Share: export a shared copy from the host (the same as `flowstage export`), download it as a zip, preview it.
import { h, copyText } from './util.js';
import { menu as dropdown, closeMenu } from './menu.js';
import { HOST_LOGOS } from './host-logos.js';

export const SHARE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10V2.5M5.2 5.2 8 2.4l2.8 2.8"/><path d="M3 8.5v3.8c0 .7.6 1.2 1.2 1.2h7.6c.7 0 1.2-.5 1.2-1.2V8.5"/></svg>';

const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

// The Figma exchange is large and only some projects use it: loaded when it is opened, or when this project is linked to a file.
const figma = () => import('./figma-exchange.js');
const openFigma = (ctx, fromHome) => figma().then((m) => m.openFigma(ctx, fromHome), (error) => ctx.toast(`Could not load that. ${error.message}`, 'error'));

export function createShare(ctx) {
  if (ctx.manifest.figma?.file) figma().then((m) => m.watchCloud(ctx)).catch(() => {});
  const url=new URL(location.href);
  if (url.searchParams.get('figma')==='created') {
    url.searchParams.delete('figma');
    history.replaceState(history.state,'',url);
    setTimeout(()=>openFigma(ctx,true),0);
  }
  if (url.searchParams.get('figma')==='new') {
    const params=new URLSearchParams(url.search);
    for(const key of ['figma','note','build'])url.searchParams.delete(key);
    history.replaceState(history.state,'',url);
    setTimeout(()=>welcomeFigma(ctx,params),0);
  }
  let el = null;
  let anchor = null;
  let state = null; // GET __fs/export
  let busy = false;
  let panel = null, selectedHost = null, pubError = null;
  let error = null;
  const opts = { comments: true, pictures: null, app: '' };

  let delivery = 'zip';
  const publishing = () => panel === 'publish' || (panel === 'handoff' && delivery === 'page');
  const handoff = () => opts.handoff ? { hash: ctx.design.devLink(), version: opts.version } : null;
  const isOpen = () => !!el;

  const hostMenuOpen = () => el?.querySelector('.sh-host-picker[aria-expanded="true"]');

  function close() {
    if (hostMenuOpen()) closeMenu();
    confirmDown = askRepo = null;
    clearTimeout(pollT);
    el?.remove(); el = null;
    ctx.renderTopbar();
  }

  async function open(btn) {
    anchor = btn;
    panel = selectedHost = null;
    state = undefined;
    const popup = el = h('div', { class:'sh-pop', role:'group' });
    document.body.append(el);
    paint();
    place();
    el.querySelector('.sh-choice')?.focus({ preventScroll: true });
    const result = await fetch('__fs/export', { cache:'no-store' }).then(r=>r.ok ? r.json() : null).catch(()=>null);
    if (popup !== el) return;
    state = result;
    if (opts.pictures == null && state) opts.pictures = !!state.pictures;
    if (panel) paint();
    else el.querySelector('.sh-live').hidden = !state?.published?.length;
  }

  function place() {
    if (!el) return;
    anchor = document.querySelector('.sh-btn') || anchor; // the header re-renders; follow the live button
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    el.style.maxWidth = Math.max(0, innerWidth - 24) + 'px';
    el.style.top = r.bottom + 10 + 'px';
    el.style.right = Math.max(12, Math.min(innerWidth - r.right, innerWidth - el.offsetWidth - 12)) + 'px';
  }

  async function run() {
    busy = true; error = null; paint();
    try {
      const r = await fetch('__fs/export', { method: 'POST', body: JSON.stringify({ handoff: handoff(), comments: opts.comments, pictures: opts.pictures, app: opts.app.trim() || null }) });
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

  const canFigma = () => !ctx.static && !ctx.guest && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const canHandoff = () => ctx.manifest.type !== 'design-system' && ctx.manifest.canvas?.render !== 'app';
  const icons = {
    publish: '<path d="M8 12l4-4m-2-2 1.5-1.5a3.5 3.5 0 0 1 5 5L14 12m-4 2-1.5 1.5a3.5 3.5 0 0 1-5-5L6 8"/>',
    export: '<path d="M10 2v10m-4-4 4 4 4-4M3 12v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>',
    handoff: '<path d="m6 5-5 5 5 5m8-10 5 5-5 5M12 3 8 17"/>',
    device: '<rect x="5.5" y="2" width="9" height="16" rx="2.2"/><path d="M9 15h2"/>',
    arrow: '<path d="m8 5 5 5-5 5"/>',
    back: '<path d="m11 4-6 6 6 6m-6-6h12"/>',
  };
  const icon = name => '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
  const titles = { publish: 'Publish a link', export: 'Export ZIP', handoff: 'Developer handoff', device: 'Open on device' };

  function navigate(next) {
    if (next === 'device') { close(); ctx.deviceSheet.toggle(document.querySelector('.sh-btn')); return; }
    const prev = panel;
    panel = next;
    confirmDown = askRepo = null;
    if (next) {
      opts.handoff = next === 'handoff';
      if (opts.handoff) delivery = 'zip';
      useCode = true;
      passphrase = '';
      opts.comments = !opts.handoff;
      if (next !== 'publish') error = null;
    }
    paint();
    place();
    el.scrollTop = 0;
    el.querySelector(next ? '.sh-back' : '[data-fs="' + prev + '"]')?.focus({ preventScroll:true });
    if (next === 'publish') loadPub();
    else clearTimeout(pollT);
  }

  function menu() {
    const order = ctx.design.isDev() ? ['handoff','publish','device','export'] : ['publish','device','export','handoff'];
    for (const id of order) {
      if (id === 'handoff' && !canHandoff()) continue;
      // A QR code for a phone on this Wi-Fi: this machine only, not a shared copy.
      if (id === 'device' && !ctx.deviceSheet) continue;
      const live = id === 'publish' && state?.published?.length;
      el.append(h('button', { class: 'sh-choice', 'data-fs':id, onclick: () => navigate(id) },
        h('span', { html: icon(id) }), titles[id], h('span', { class:'grow' }),
        id === 'publish' && h('small', { class:'sh-live', hidden:!live }, 'Live'),
        h('span', { class:'sh-arrow', html: icon('arrow') })));
    }
  }

  function deliveryPicker() {
    const option = (id, label) => h('button', {
      'data-fs':'handoff-' + id, 'aria-pressed':String(delivery === id), disabled:busy,
      onclick: () => {
        if (delivery === id) return;
        delivery = id;
        askRepo = confirmDown = null;
        paint();
        el.querySelector('[data-fs="handoff-' + id + '"]').focus();
        if (publishing()) loadPub();
        else clearTimeout(pollT);
      },
    }, label);
    return h('div', { class:'sh-delivery', role:'group', 'aria-label':'Handoff format' },
      option('zip', 'Export ZIP'), option('page', 'Publish page'));
  }

  function paint() {
    if (!el) return;
    el.replaceChildren();
    el.classList.toggle('sh-menu', !panel);
    el.setAttribute('aria-label', titles[panel] || 'Share');
    if (!panel) { menu(); return; }
    const s = state;
    el.append(h('div', { class: 'sh-head' },
      h('button', { class:'btn icon ghost sh-back', 'aria-label':'Back to Share', html:icon('back'), onclick:()=>navigate(null) }),
      h('b', null, titles[panel]), h('div', { class:'grow' }),
      h('button', { class:'btn icon ghost', 'aria-label':'Close', title:'Close (Esc)', html:'&times;', onclick:close })));
    if (!s) { el.append(h('p', { class:'muted' }, s === undefined ? 'Loading…' : 'Could not load sharing options. Reopen Share to retry.')); return; }

    if (panel === 'handoff') el.append(deliveryPicker());
    if (s.needsBuild) {
      el.append(h('div', { class: 'sh-build' },
        h('label', null, 'App build folder'),
        h('input', { class: 'fs-input', placeholder: 'dist', value: opts.app, oninput: e => {
          opts.app = e.target.value;
          for (const btn of el.querySelectorAll('.sh-create')) btn.disabled = !opts.app.trim() || busy;
        } }),
        h('small', { class:'muted' }, 'Build the app first. Enter the folder relative to flowstage.json.')));
    }
    if (panel === 'publish') { published(); return; }

    el.append(h('p', { class:'muted' }, opts.handoff
      ? 'Opens in Dev Mode with the built app, tokens and docs. Unsaved previews are excluded.'
      : 'Includes Prototype, Canvas and Flow. Unzip and open on Mac or Windows.'),
      h('div', { class:'sh-opts' },
        opts.handoff && h('input', { class:'fs-input', placeholder:'Version (optional)', 'aria-label':'Handoff version', maxlength:64, value:opts.version || '', oninput:e=>{ opts.version = e.target.value; } }),
        check('Include comments (' + (s.comments || 0) + ')', 'comments', { disabled:!s.comments }),
        pictureOption()));
    if (publishing()) { published(); return; }
    if (error) el.append(h('p', { class:'sh-error' }, error));
    // The server keeps one download. Only offer it in the panel that produced it.
    const last = s.last && /(?:^|[\\/.-])handoffs[\\/]/.test(s.last.rel) === opts.handoff ? s.last : null;
    el.append(h('button', { class: 'btn primary block sh-create', disabled: busy || (s.needsBuild && !opts.app.trim()), onclick: run },
      busy ? h('span', { class: 'sh-spin' }) : null, busy ? (opts.pictures ? 'Exporting… pictures take a minute' : 'Exporting…') : opts.handoff ? 'Create handoff ZIP' : last ? 'Export again' : 'Export'));

    if (last && !busy) {
      const pics = last.pictures && last.pictures.total ? ` · ${last.pictures.done}/${last.pictures.total} pictures` : '';
      el.append(h('div', { class: 'sh-done' },
        h('div', { class: 'sh-ok' }, h('b', null, '✓ Ready'), h('span', { class: 'muted' }, `${size(last.zipSize || last.size)} zip · ${last.comments} comment${last.comments === 1 ? '' : 's'}${pics}`)),
        h('div', { class: 'sh-row' },
          h('a', { class: 'btn', href: '__fs/export/download', download: '' }, 'Download zip'),
          h('a', { class: 'btn ghost', href: '__fs/export/site/', target: '_blank', rel: 'noopener' }, 'Open the copy ↗')),
        h('code', { class: 'sh-path', title: last.out }, last.rel + '/')));
    }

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
    pubError = null;
    try { pub = await (await fetch('__fs/publish', { cache: 'no-store' })).json(); } catch { pub = null; pubError = 'Could not load publishing hosts.'; }
    if (pub) { if (!repos.github) repos.github = pub.githubRepo || ''; if (!repos.gitlab) repos.gitlab = pub.gitlabRepo || ''; }
    const running = pub && Object.values(pub.jobs || {}).some((j) => j.running);
    clearTimeout(pollT);
    if ((running || hostMenuOpen()) && el && publishing()) pollT = setTimeout(loadPub, 1000);
    if (state && pub) state.published = Object.values(pub.sites || {}).filter(x=>x.url);
    if (el && publishing() && !hostMenuOpen()) paint();
  }

  async function startJob(to, action) {
    if (GIT[to] && action !== 'login' && !repos[to].trim()) { askRepo = to; paint(); return; }
    const r = await fetch('__fs/publish', { method: 'POST', body: JSON.stringify({ to, action,
      ...(action === 'publish' && opts.handoff && { handoff: handoff(), comments:opts.comments }),
      open: !useCode, code: useCode && passphrase.trim() ? passphrase.trim() : undefined, repo: GIT[to] ? repos[to].trim() : undefined, app: opts.app || undefined, pictures: !!opts.pictures }) });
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
    const replacing = site?.url && !!site.handoff !== opts.handoff;
    const label = opts.handoff ? (site?.handoff ? 'Update handoff' : 'Publish handoff') : site?.url ? 'Publish again' : 'Publish';
    const btn = h('button', { class: 'btn' + (site?.url && !replacing ? '' : ' primary'), disabled: anyRunning, onclick: () => startJob(x.id, 'publish') },
      running && job.kind === 'publish' ? h('span', { class: 'sh-spin' }) : null, running && job.kind === 'publish' ? 'Publishing…' : label);
    btn.classList.add('block');
    if (!anyRunning) {
      btn.classList.add('sh-create');
      btn.disabled = !!(state.needsBuild && !opts.app.trim());
    }
    const card = h('div', { class:'sh-host' }, btn);
    if (replacing) {
      card.prepend(h('small', { class:'sh-warn' }, 'Publishing replaces the current ' +
        (site.handoff ? 'developer handoff' : 'project page') + ' at ' + site.url +
        (site.code && useCode ? '. Enter a new code to change access.' : '.')));
    } else if (site?.url) {
      if (site.handoff) card.prepend(h('small', { class:'muted' }, 'Published handoff · ' + site.handoff.version));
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
    if (GIT[x.id] && (askRepo === x.id || (!site?.url && !running))) {
      const g = GIT[x.id];
      const inp = h('input', { class: 'fs-input', placeholder: g.eg, value: repos[x.id], oninput: (e) => (repos[x.id] = e.target.value) });
      card.prepend(h('div', { class: 'sh-build' }, h('label', null, `${g.name} repository · ${g.branch} branch`), inp));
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

  function pictureOption() {
    return check('Pictures-only Canvas', 'pictures', { disabled: !state.chrome || state.pictures,
      note: !state.chrome ? 'Requires Chrome' : state.pictures ? 'Required for this project' : null });
  }

  function published() {
    if (!pub) { el.append(h('p', { class:'muted' }, pubError || 'Loading hosts…')); return; }
    if (opts.handoff && !pub.handoffSupported) {
      el.append(h('p', { class:'sh-warn' }, 'Restart the local Flowstage server to enable published handoffs.'));
      return;
    }
    const running = HOSTS.find(x => pub.jobs?.[x.id]?.running);
    const active = HOSTS.find(x => pub.sites?.[x.id]?.url && !!pub.sites[x.id].handoff === opts.handoff);
    const host = HOSTS.find(x => x.id === selectedHost) || running || active || HOSTS[0];
    selectedHost = host.id;
    const picker = dropdown({
      class: 'sh-host-picker', menuClass: 'sh-host-list', title: 'Publishing host', value: host.id,
      items: HOSTS.map(x => ({
        value: x.id, label: x.name, icon: HOST_LOGOS[x.id],
        detail: pub.jobs?.[x.id]?.running ? 'In progress' : pub.sites?.[x.id]?.url ? 'Live' : '',
      })),
      onPick: id => {
        selectedHost = id;
        askRepo = confirmDown = null;
        paint();
        el.querySelector('.sh-host-picker')?.focus({ preventScroll: true });
      },
    });
    picker.prepend(h('span', { class: 'sh-logo', 'aria-hidden': 'true', html: HOST_LOGOS[host.id] }));
    picker.setAttribute('aria-label', 'Publishing host, ' + host.name);
    const code = h('input', { type:'checkbox', checked:useCode, onchange:e=>{
      useCode = e.target.checked;
      paint();
      el.querySelector('.sh-access input')?.focus();
    } });
    el.append(h('div', { class:'sh-pub' },
      picker,
      !opts.handoff && h('small', { class:'muted' }, host.note),
      h('label', { class:'chk sh-access' }, code, 'Require access code'),
      useCode ? h('input', { class:'fs-input sh-pass', placeholder:pub.sites?.[host.id]?.code ? 'Leave blank to keep the current code' : 'Leave blank to generate a code', 'aria-label':'Custom access code', value:passphrase, oninput:e=>{passphrase=e.target.value;} }) : null,
      !useCode ? h('small', { class:'sh-warn' }, 'Anyone with the link can open this copy.') :
        GIT[host.id] ? h('small', { class:'muted' }, 'Use a long passphrase to encrypt this copy.') : null,
      !opts.handoff && pictureOption(), hostCard(host)));
  }

  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el) { close(); document.querySelector('.sh-btn')?.focus(); } });
  window.addEventListener('pointerdown', (e) => {
    // Flowstage mounts the list and dismissal sheet outside the Share popover.
    if (hostMenuOpen() && e.target.closest?.('.sh-host-list, .fs-menu-sheet')) return;
    if (!el || el.contains(e.target) || anchor?.contains(e.target) || e.target.closest?.('.sh-btn')) return;
    close();
  }, true);
  window.addEventListener('resize', place);

  const toggleFigma = () => {
    const live = document.querySelector('.fs-figma.ff-live[open]');
    if (live) live.toggle(); else openFigma(ctx);
  };
  return { isOpen, close, canFigma, toggleFigma, toggle: (btn) => (el ? close() : open(btn)), onPublish: () => el && loadPub() };
}
