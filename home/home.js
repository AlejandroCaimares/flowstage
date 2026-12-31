import { figmaPreview, figmaLinkProblem } from './figma-preview.js';
// Flowstage projects home: every project on this computer, each on its own saved port.
// The page reads /api/state every few seconds; dialogs live in the hash (#/move/<id>, #/open/<id>…) so they can be linked to.

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k, d) => { try { const v = localStorage.getItem('fs-home:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('fs-home:' + k, JSON.stringify(v)); } catch {} } };

const I = {
  figma: '<svg width="17" height="20" viewBox="0 0 16 24" aria-hidden="true"><path fill="#f24e1e" d="M8 0H4a4 4 0 0 0 0 8h4z"/><path fill="#ff7262" d="M8 0h4a4 4 0 0 1 0 8H8z"/><path fill="#a259ff" d="M8 8H4a4 4 0 0 0 0 8h4z"/><circle fill="#1abcfe" cx="12" cy="12" r="4"/><path fill="#0acf83" d="M8 16H4a4 4 0 1 0 4 4z"/></svg>',
  git: '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="5" cy="4" r="2.3"/><circle cx="5" cy="16" r="2.3"/><circle cx="15" cy="5" r="2.3"/><path d="M5 6v8m0 0c0-5 10 0 10-7"/></svg>',
  upload: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13v4h14v-4M10 13V3M6 7l4-4 4 4"/></svg>',
  clock: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M8 5v3l2 1.5"/></svg>',
  play: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M6.8 5.8v4.4L10.2 8z" fill="currentColor" stroke="none"/></svg>',
  wifi: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 6.2a8.5 8.5 0 0 1 12 0M4.2 8.6a5.3 5.3 0 0 1 7.6 0M6.4 11a2.2 2.2 0 0 1 3.2 0"/><circle cx="8" cy="13" r=".6" fill="currentColor"/></svg>',
  globe: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.8 1.7 2.6 3.7 2.6 6S9.8 12.3 8 14C6.2 12.3 5.4 10.3 5.4 8S6.2 3.7 8 2z"/></svg>',
  warn: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.5v3M8 11.3v.2" stroke-linecap="round"/></svg>',
  folder: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 4.5c0-.6.4-1 1-1h3.2l1.3 1.5H13c.6 0 1 .4 1 1V12c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z"/></svg>',
  grid: '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/></svg>',
  rows: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 4h11M2.5 8h11M2.5 12h11"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg>',
  plus: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>',
  dots: '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="12.5" cy="8" r="1.4"/></svg>',
  chat: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z"/></svg>',
  check: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>',
  chev: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>',
  bot: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="5" width="10" height="8" rx="2.5"/><path d="M8 2.5V5" stroke-linecap="round"/><circle cx="6.2" cy="9" r=".9" fill="currentColor"/><circle cx="9.8" cy="9" r=".9" fill="currentColor"/></svg>',
};

// ---------- data ----------
let S = { projects: [], folders: [], locations: [], home: {} };
let loaded = false;
let menuFor = null;          // the card whose ⋯ menu is open
let query = '';
let view = store.get('view', 'grid');
let collapsed = new Set(store.get('collapsed', []));

async function api(path, body) {
  const r = await fetch('/api/' + path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const o = await r.json().catch(() => ({}));
  if (!r.ok && !o.conflict && !o.confirm) throw Object.assign(new Error(o.error || `HTTP ${r.status}`), { data: o, status: r.status });
  return o;
}
async function refresh() {
  try { S = await api('state'); loaded = true; dialogState.systems = (await api('design-systems')).systems; } catch { /* home is restarting */ }
  paint();
}

// ---------- routing ----------
function route() {
  const h = location.hash.replace(/^#/, '') || '/home';
  const [p, q = ''] = h.split('?');
  const parts = p.split('/').filter(Boolean);
  return { name: parts[0] || 'home', arg: parts[1] ? decodeURIComponent(parts[1]) : null, q: Object.fromEntries(new URLSearchParams(q)) };
}
const filter = () => store.get('filter', 'recent');
function go(hash) { if (location.hash === hash) paintDialog(); else location.hash = hash; }
const close = () => { dialogState.startConfirm = null; return go('#/home'); };

// ---------- helpers ----------
const byId = (id) => S.projects.find((p) => p.id === id);
const portOf = (p) => p.livePort || p.port;
const urlOf = (p) => `http://localhost:${portOf(p)}/`;
// A new Figma project opens on the Canvas, with what to say or start there (#/open/<id>?figma=new&note=…&build=1).
const landing = (url) => {
  const r = route();
  if (r.name !== 'open' || r.q.figma !== 'new') return url;
  return url + '?' + new URLSearchParams(r.q) + '#/canvas';
};
const kindOf = (d) => /^(iphone|pixel-\d|galaxy)/.test(d || '') && !/tablet/.test(d) ? 'phone' : /^(ipad|pixel-tablet)/.test(d || '') ? 'tablet' : 'desktop';
const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
function ago(iso) {
  if (!iso) return 'Never opened';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'Opened just now';
  const [n, u] = s < 3600 ? [s / 60, 'min'] : s < 86400 ? [s / 3600, 'hour'] : s < 86400 * 30 ? [s / 86400, 'day'] : [s / 86400 / 30, 'month'];
  const k = Math.floor(n);
  return `Opened ${k} ${u}${k === 1 ? '' : 's'} ago`;
}
function logo(p, size = 22) {
  const l = p.logo;
  if (!l) return `<span class="lg-fill" style="display:grid;place-items:center;width:100%;height:100%;background:hsl(${hue(p.name)} 55% 48%)">${esc((p.name || '?')[0].toUpperCase())}</span>`;
  if (/^<svg/i.test(l)) return `<img src="data:image/svg+xml;utf8,${encodeURIComponent(l)}" width="${size}" height="${size}" alt="">`;
  if (/^(data:|https?:)/.test(l)) return `<img src="${esc(l)}" width="${size}" height="${size}" alt="">`;
  if (l.length <= 3) return `<span style="display:grid;place-items:center;width:100%;height:100%;background:var(--bg2);font-size:${Math.round(size * 0.7)}px">${esc(l)}</span>`;
  return `<img src="/api/projects/${p.id}/logo" width="${size}" height="${size}" alt="">`;
}
const lgBox = (p, px = 28) => `<span class="lg" style="width:${px}px;height:${px}px;border-radius:8px;overflow:hidden;display:grid;place-items:center;color:#fff;font-weight:700;flex:none">${logo(p, px)}</span>`;

// folders (they are the folders on disk)
const isLoc = (d) => S.locations.includes(d);
const kids = (d) => S.folders.filter((f) => f.parent === d && visible(f.path)).map((f) => f.path);
const fname = (d) => (S.folders.find((f) => f.path === d)?.name) || d.split('/').pop();
const countIn = (d) => seen().filter((p) => p.folder === d || p.folder.startsWith(d + '/')).length;
const trail = (d) => { const out = []; for (let x = d; x; x = S.folders.find((f) => f.path === x)?.parent) out.unshift(x); return out; };
const folderOf = () => (filter().startsWith('folder:') ? filter().slice(7) : null);
// Hidden folders (and what's in them) are left out unless "Show hidden" is on.
let showHidden = store.get('showHidden', false);
const isHidden = (d) => (S.hidden || []).some((h) => d === h || d.startsWith(h + '/'));
const visible = (d) => showHidden || !isHidden(d);
const seen = () => S.projects.filter((p) => visible(p.path));

// ---------- views ----------
function statusChip(p) {
  if (p.missing) return `<span class="chip missing">${I.warn} Folder missing</span>`;
  if (p.starting) return '<span class="chip starting"><span class="dot"></span>Starting…</span>';
  return p.running ? `<span class="chip" title="${p.owned ? 'Started here' : 'Started in a terminal'}"><span class="dot"></span>Running</span>` : '<span class="chip stopped"><span class="dot"></span>Stopped</span>';
}
function cover(p) {
  if (p.cover) return `<div class="shotbox" style="--h:${hue(p.name)}"><img class="shot" src="/api/projects/${p.id}/cover?v=${p.cover}" alt="" loading="lazy"></div>`;
  const h = hue(p.name), kind = kindOf(p.devices?.[0]);
  return `<div class="gen" style="--h:${h}"><span class="dev ${kind}"></span><span class="big">${logo(p, 56)}</span><span class="stats">${p.screens || 0} screens · ${p.flows || 0} flows</span></div>`;
}
function card(p) {
  const share = (p.hosting ? `<button class="c link" data-act="hostlink" data-id="${p.id}" title="Hosted on your network: open the link">${I.wifi}</button>` : '')
    + (p.published?.length ? `<button class="c link" data-act="publink" data-id="${p.id}" title="Published: ${esc(p.published[0].url)}">${I.globe}</button>` : '');
  return `<div class="card ${p.missing ? 'missing' : ''} ${menuFor === p.id ? 'menu-open' : ''} ${welcome?.id === p.id && !welcome.stay ? 'opening' : ''}" draggable="${p.missing ? 'false' : 'true'}" data-drag="${p.id}" data-open="${p.id}" title="${esc(p.display)}">
    <div class="cover">${cover(p)}<div class="chips">${statusChip(p)}</div></div>
    <button class="more" data-menu="${p.id}" title="More">${I.dots}</button>
    <div class="info">
      <div class="lg ${p.logo && p.logo.length <= 3 ? 'txt' : ''}">${logo(p)}</div>
      <div class="nm">${esc(p.name)}${p.trusted === false ? ' <small class="muted">Untrusted</small>' : ''}</div>
      <span class="port" title="${p.livePort && p.livePort !== p.port ? `Running on :${p.livePort} this time; its port is :${p.port}` : 'Its port'}">:${portOf(p)}</span>
      <div class="meta"><span>${p.missing ? 'Not found' : ago(p.opened)}</span>
        ${p.comments ? `<span class="c" title="Open comments">${I.chat}${p.comments}</span>` : ''}
        ${p.tasks ? `<span class="c hot" title="Tasks for the agent">${I.bot}${p.tasks}</span>` : ''}${share}</div>
    </div>
    ${menuFor === p.id ? menu(p) : ''}
  </div>`;
}
function menu(p) {
  if (p.missing) return `<div class="menu"><button data-act="locate" data-id="${p.id}">${I.folder} Locate folder…</button><hr><button class="danger" data-act="remove" data-id="${p.id}">Remove from list</button></div>`;
  const terminal = p.running && !p.owned;
  return `<div class="menu">
    <button data-act="open" data-id="${p.id}">Open <span class="k">↵</span></button>
    ${p.trusted === false ? `<button data-go="#/trust/${p.id}">Trust project…</button>` : ''}
    ${p.packageManager ? `<button data-go="#/install/${p.id}">Install dependencies…</button>` : ''}
    <button data-act="newtab" data-id="${p.id}">Open in a new tab <span class="k">⌘↵</span></button><hr>
    ${p.running ? `<button data-act="stop" data-id="${p.id}" ${terminal ? 'title="Started in a terminal: stop it there"' : ''}>${terminal ? 'Running in a terminal' : 'Stop'}</button>` : `<button data-act="start" data-id="${p.id}">Start in the background</button>`}
    <button data-act="host" data-id="${p.id}">${I.wifi} ${p.hosting ? 'Hosting…' : 'Host on network…'}</button>
    <button data-act="publish" data-id="${p.id}">${I.globe} ${p.published?.length ? 'Published…' : 'Publish to the web…'}</button>
    <button data-act="move" data-id="${p.id}">${I.folder} Move to folder…</button>
    <button data-act="cover" data-id="${p.id}">${p.cover ? 'Update cover' : 'Take a cover picture'}</button><hr>
    <button data-act="reveal" data-id="${p.id}">Reveal in Finder</button>
    <button data-act="copy" data-id="${p.id}">Copy path</button><hr>
    <button class="danger" data-act="remove" data-id="${p.id}">Remove from list</button></div>`;
}

function tree(d, depth = 0) {
  const ch = kids(d), open = !collapsed.has(d), on = filter() === 'folder:' + d;
  return `<a class="frow ${on ? 'on' : ''} ${isHidden(d) ? 'hid' : ''} ${folderMenu === d ? 'menu-open' : ''}" style="padding-left:${8 + depth * 16}px" data-filter="folder:${esc(d)}" data-drop="${esc(d)}" data-fmenu-at="${esc(d)}" title="${esc(d)}">
      ${ch.length ? `<span class="tw ${open ? 'open' : ''}" data-act="toggle" data-path="${esc(d)}">${I.chev}</span>` : '<span class="tw"></span>'}${I.folder}<span class="fn ${isLoc(d) ? 'mono' : ''}">${esc(fname(d))}</span><span class="n">${countIn(d) || ''}</span><span class="fmore" data-act="fmenu" data-path="${esc(d)}" title="Folder options">${I.dots}</span></a>`
    + (folderMenu === d ? folderMenuHtml(d) : '')
    + (ch.length && open ? ch.map((k) => tree(k, depth + 1)).join('') : '');
}
let folderMenu = null; // the folder whose ⋯ menu is open
function folderMenuHtml(d) {
  const hidden = (S.hidden || []).includes(d), loc = isLoc(d), anyIn = S.projects.some((p) => p.path.startsWith(d + '/'));
  return `<div class="menu fmenu">
    <button data-act="fnew" data-path="${esc(d)}">${I.plus} New folder inside</button>
    <button data-act="revealdir" data-path="${esc(d)}">Reveal in Finder</button><hr>
    ${loc ? '' : `<button data-act="fhide" data-path="${esc(d)}" data-hidden="${hidden ? '0' : '1'}">${hidden ? 'Show this folder' : 'Hide folder'}</button>`}
    ${loc ? `<button class="danger" data-act="locremove" data-path="${esc(d)}">Remove location</button>` : `<button class="danger" data-act="ftrash" data-path="${esc(d)}" ${anyIn ? 'disabled title="It has projects in it: move them out first, or hide it"' : ''}>Move to Trash</button>`}
  </div>`;
}
function sidebar() {
  const all = seen(), f = filter();
  const n = { recent: all.length, running: all.filter((p) => p.running).length, hosted: all.filter((p) => p.hosting).length, tasks: all.reduce((s, p) => s + (p.tasks || 0), 0), attention: all.filter((p) => p.missing).length };
  const a = (id, icon, label, k, cls = '') => `<a class="${f === id ? 'on' : ''}" data-filter="${id}">${icon}${label}<span class="n ${cls}">${k || ''}</span></a>`;
  return `<aside class="side">
    <div class="brand"><span class="mark"></span>Flowstage<span class="ver">projects</span></div>
    <nav class="nav">
      ${a('recent', I.clock, 'Recent', n.recent)}${a('running', I.play, 'Running', n.running)}${a('hosted', I.wifi, 'Hosted', n.hosted)}
      ${a('tasks', I.bot, 'Agent tasks', n.tasks)}${n.attention ? a('attention', I.warn, 'Needs attention', n.attention, 'alert') : ''}
    </nav>
    <nav class="nav"><a class="${route().name === 'systems' ? 'on' : ''}" data-go="#/systems">${I.grid}Design systems<span class="n">${(dialogState.systems || []).length || ''}</span></a></nav>
    <h4 class="fh">On this ${S.home.platform === 'darwin' ? 'Mac' : 'computer'}<button data-go="#/newfolder" title="New folder">${I.plus}</button></h4>
    <nav class="nav tree">${S.locations.map((l) => tree(l)).join('')}
      <a class="addloc" data-go="#/addloc" title="Watch another folder for projects">${I.plus}<span>Add a location…</span></a>
      ${(S.hidden || []).length ? `<a class="addloc" data-act="showhidden">${showHidden ? 'Hide' : 'Show'} hidden folders (${S.hidden.length})</a>` : ''}</nav>
    <div class="foot">
      <div class="row"><span style="width:7px;height:7px;border-radius:50%;background:var(--ok)"></span>Home on <span class="mono">:${S.home.port}</span></div>
      <div class="row">${I.bot}<span><code>flowstage projects</code> lists these for agents</span></div>
    </div>
  </aside>`;
}

function main() {
  const all = seen(), f = filter(), dir = folderOf();
  const q = query.trim().toLowerCase();
  if (loaded && !all.length && !dir) {
    const loc = S.locations[0];
    return `<div class="empty"><div class="in">
      <div class="ghosts"><div></div><div></div><div></div></div>
      <h2>No projects yet</h2>
      <p>Flowstage keeps a list of every project you open, each on a port of its own. Find the ones already on this computer, or start a new one.</p>
      <div class="acts">
        ${loc ? `<button class="btn primary" data-go="#/addloc?pick=${encodeURIComponent(loc)}">${I.search} Scan ${esc(loc.replace(/^\/Users\/[^/]+/, '~'))}</button>` : `<button class="btn primary" data-go="#/addloc">${I.search} Find projects</button>`}
        <button class="btn" data-go="#/new">${I.plus} New project</button>
      </div>
      <div class="cli">From a terminal: <code>flowstage scan ~/Projects --add</code> · <code>flowstage add ./my-app</code><br>Running <code>flowstage dev</code> in any project adds it here too.</div>
    </div></div>`;
  }
  let pick = { recent: all, running: all.filter((p) => p.running), hosted: all.filter((p) => p.hosting), tasks: all.filter((p) => p.tasks), attention: all.filter((p) => p.missing) }[f] || (dir ? all.filter((p) => p.folder === dir) : all);
  if (q) pick = all.filter((p) => (p.name + ' ' + p.display).toLowerCase().includes(q));
  pick = [...pick].sort((a, b) => String(b.opened || b.added || '').localeCompare(String(a.opened || a.added || '')));
  const sub = dir && !q ? kids(dir) : [];
  let body;
  if (view === 'list') {
    body = (dir && !q ? where(dir) : '') + `<table class="list"><thead><tr><th>Name</th><th>Status</th><th>Port</th><th>Network</th><th>Comments</th><th>${dir ? 'Devices' : 'Location'}</th><th>Opened</th></tr></thead><tbody>
      ${sub.map((d) => { const n = countIn(d), k = kids(d).length; return `<tr class="row" data-filter="folder:${esc(d)}" data-drop="${esc(d)}"><td><div class="nmcell"><span class="lg fic">${I.folder}</span>${esc(fname(d))}</div></td><td colspan="4" class="muted">Folder · ${n} project${n === 1 ? '' : 's'}${k ? ` · ${k} folder${k === 1 ? '' : 's'}` : ''}</td><td></td><td class="muted">—</td></tr>`; }).join('')}
      ${pick.map((p) => `<tr class="row" data-open="${p.id}" draggable="true" data-drag="${p.id}">
        <td><div class="nmcell"><span class="lg">${logo(p)}</span>${esc(p.name)}${p.trusted === false ? ' <small class="muted">Untrusted</small>' : ''}</div></td>
        <td><span class="status ${p.missing ? 'missing' : p.running ? '' : 'stopped'}"><span class="dot"></span>${p.missing ? 'Folder missing' : p.running ? 'Running' : 'Stopped'}</span></td>
        <td class="mono">:${portOf(p)}</td>
        <td>${p.hosting || p.published?.length ? `<span style="color:var(--accent);font-weight:600;display:inline-flex;gap:8px;align-items:center">${p.hosting ? `${I.wifi} Hosted` : ''}${p.published?.length ? `${I.globe} Published` : ''}</span>` : '<span class="muted">Local only</span>'}</td>
        <td>${p.comments ? p.comments + (p.tasks ? ` <span style="color:var(--accent)">· ${p.tasks} for agent</span>` : '') : '<span class="muted">—</span>'}</td>
        <td class="muted ${dir ? '' : 'mono'}" ${dir ? '' : 'style="font-size:12px"'}>${dir ? esc((p.devices || []).join(' + ')) : esc(p.folder.replace(/^\/Users\/[^/]+/, '~'))}</td>
        <td class="muted">${p.missing ? '—' : ago(p.opened).replace('Opened ', '')}</td></tr>`).join('')}</tbody></table>`;
  } else if (dir && !q) {
    body = where(dir) + (sub.length ? `<div class="section-title">${I.folder} Folders</div><div class="grid ftiles">${sub.map((d) => {
        const inside = S.projects.filter((p) => p.folder === d || p.folder.startsWith(d + '/')), k = kids(d).length;
        return `<div class="ftile" data-filter="folder:${esc(d)}" data-drop="${esc(d)}"><div class="fi">${I.folder}</div><div><b>${esc(fname(d))}</b><span class="muted">${inside.length} project${inside.length === 1 ? '' : 's'}${k ? ` · ${k} folder${k === 1 ? '' : 's'}` : ''}</span></div><div class="mini">${inside.slice(0, 3).map((p) => `<span class="lg">${logo(p, 16)}</span>`).join('')}</div></div>`;
      }).join('')}</div>` : '')
      + (pick.length ? `<div class="section-title">${I.grid} Projects</div><div class="grid">${pick.map(card).join('')}</div>`
        : sub.length ? '' : `<div class="fempty">${I.folder}<b>No projects here yet</b><span class="muted">Drag a card here, or use <b>Move to folder…</b> in its menu. The project's folder moves here on disk.</span></div>`);
  } else if (f === 'recent' && !q) {
    const live = pick.filter((p) => p.running || p.starting), rest = pick.filter((p) => !p.running && !p.starting);
    body = (live.length ? `<div class="section-title">${I.play} Running now</div><div class="grid">${live.map(card).join('')}</div>` : '')
      + (rest.length ? `<div class="section-title">${I.clock} ${live.length ? 'Earlier' : 'Recent'}</div><div class="grid">${rest.map(card).join('')}</div>` : '');
  } else body = pick.length ? `<div class="grid">${pick.map(card).join('')}</div>` : `<p class="muted">${q ? 'No project matches.' : 'Nothing here.'}</p>`;
  const title = q ? 'Search' : { recent: 'Recent', running: 'Running', hosted: 'Hosted on your network', tasks: 'Agent tasks waiting', attention: 'Needs attention' }[f]
    || (dir ? trail(dir).map((d, i, a) => i < a.length - 1 ? `<a class="crumb" data-filter="folder:${esc(d)}">${esc(fname(d))}</a><span class="sep">/</span>` : esc(fname(d))).join('') : 'Recent');
  const count = dir && !q ? countIn(dir) : pick.length;
  return `<main class="main">
    <div class="head"><h1>${title}</h1><span class="count">${loaded ? count : ''}</span>
      <label class="search">${I.search}<input id="q" placeholder="Search projects" value="${esc(query)}" autocomplete="off"><kbd>⌘K</kbd></label>
      <div class="seg"><button class="${view === 'grid' ? 'on' : ''}" data-view="grid" title="Grid">${I.grid}</button><button class="${view === 'list' ? 'on' : ''}" data-view="list" title="List">${I.rows}</button></div>
      <button class="btn primary" data-go="#/new">${I.plus} New project</button>
    </div>
    <div class="body">${loaded ? discoverBar() + body : '<div class="loading"><span class="spin"></span>Loading…</div>'}</div>
  </main>`;
}
const where = (d) => `<div class="where mono">${esc(d.replace(/^\/Users\/[^/]+/, '~'))}<button class="copy" data-act="revealdir" data-path="${esc(d)}">Reveal in Finder</button></div>`;

// ---------- more projects on disk (after the first time): a bar that offers them ----------
let found = null;
function discoverBar() {
  if (!found?.length || welcome) return '';
  const names = found.slice(0, 3).map((f) => esc(f.name)).join(', ') + (found.length > 3 ? ` and ${found.length - 3} more` : '');
  const where = [...new Set(S.locations.filter((l) => found.some((f) => f.path.startsWith(l + '/'))).map((l) => S.folders.find((f) => f.path === l)?.display || l))].join(', ');
  return `<div class="dbar">${I.search}<span><b>${found.length} project${found.length === 1 ? '' : 's'} in ${esc(where)}</b> ${found.length === 1 ? "isn't" : "aren't"} on your list: ${names}</span>
    <button class="btn" data-act="dignore">Not now</button><button class="btn primary" data-act="dadd">Add ${found.length === 1 ? 'it' : 'them'}</button></div>`;
}
async function checkDiscover() { try { found = (await api('discover')).found; paint(); } catch {} }

// ---------- the first time: a welcome on the way into the first project ----------
let welcome = null;
const safeBack = (b) => { try { const u = new URL(b); return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) ? u.href : null; } catch { return null; } };
async function startWelcome(id, back) {
  welcome = { id, back: safeBack(back), added: null, t0: Date.now() };
  history.replaceState(null, '', '#/home'); // a reload is a normal visit
  paintWelcome();
  api('welcomed', {}).catch(() => {});
  try { welcome.added = (await api('discover', { add: true })).added; } catch { welcome.added = 0; }
  await refresh();
  paintWelcome();
  if (welcome?.id && welcome.back) {
    await new Promise((r) => setTimeout(r, Math.max(0, 2600 - (Date.now() - welcome.t0))));
    if (welcome && !welcome.stay) location.replace(welcome.back);
  }
}
function paintWelcome() {
  const el = $('#welcome');
  if (!welcome) { el.innerHTML = ''; return; }
  const p = welcome.id ? byId(welcome.id) : null;
  const locs = S.locations.map((l) => S.folders.find((f) => f.path === l)?.display || l).join(', ');
  const scanLine = welcome.added == null ? `<span class="spin"></span>Looking for your projects${locs ? ` in ${esc(locs)}` : ''}…`
    : welcome.added ? `${I.check} Added ${welcome.added} project${welcome.added === 1 ? '' : 's'} from ${esc(locs)}`
    : `${I.check} ${locs ? `No other projects in ${esc(locs)} yet` : 'Add a location to find your projects'}`;
  el.innerHTML = `<div class="welcome">
    <div class="wl-top"><span class="mark wl-mark"></span><div><b>Welcome to Flowstage</b><span>This is your projects home: every project on this computer, each on a port of its own.</span></div></div>
    <div class="wl-line">${scanLine}</div>
    ${p && welcome.back ? `<div class="wl-open"><span>Opening <b>${esc(p.name)}</b> on :${portOf(p)}…</span><div class="bar"><i class="${welcome.stay ? '' : 'run'}"></i></div></div>` : ''}
    <div class="wl-hint">Come back any time: click a project's name at the top, or press <kbd>⌘⇧P</kbd>.</div>
    <div class="acts">${p && welcome.back ? `<button class="btn ghost" data-act="wstay">Stay here</button><button class="btn primary" data-act="wgo">Open ${esc(p.name)} now</button>` : '<button class="btn primary" data-act="wdone">Got it</button>'}</div>
  </div>`;
}

// Keep unchanged nodes mounted so status updates don't reload the lazy cover images.
function patchHome(current, next) {
  if (current.isEqualNode(next)) return;
  if (current.nodeName !== next.nodeName || current.dataset?.open !== next.dataset?.open) {
    current.replaceWith(next.cloneNode(true));
    return;
  }
  if (current.nodeType !== Node.ELEMENT_NODE) {
    current.nodeValue = next.nodeValue;
    return;
  }
  for (const name of current.getAttributeNames()) {
    if (!next.hasAttribute(name)) current.removeAttribute(name);
  }
  for (const { name, value } of next.attributes) {
    if (current.getAttribute(name) !== value) current.setAttribute(name, value);
  }
  for (const [index, child] of Array.from(next.childNodes).entries()) {
    const existing = current.childNodes[index];
    if (existing) patchHome(existing, child);
    else current.append(child.cloneNode(true));
  }
  while (current.childNodes.length > next.childNodes.length) current.lastChild.remove();
}

let lastMarkup;
function paint() {
  const markup = `<div class="shell">${sidebar()}${main()}</div>`;
  if (markup === lastMarkup) return;
  lastMarkup = markup;
  const root = $('#root');
  const hadFocus = document.activeElement?.id === 'q';
  const caret = hadFocus ? document.activeElement.selectionStart : 0;
  const scroll = $('.body')?.scrollTop || 0, sideScroll = $('.side .tree')?.scrollTop || 0;
  const template = document.createElement('template');
  template.innerHTML = markup;
  if (root.firstElementChild) patchHome(root.firstElementChild, template.content.firstElementChild);
  else root.append(template.content);
  const search = $('#q');
  if (search.value !== query) search.value = query;
  $('.body') && ($('.body').scrollTop = scroll);
  $('.side .tree') && ($('.side .tree').scrollTop = sideScroll);
  if (hadFocus) { search.focus(); search.setSelectionRange(caret, caret); }
}

// ---------- dialogs ----------
const dlg = (inner, wide) => `<div class="scrim" data-scrim><div class="dlg ${wide ? 'wide' : ''}">${inner}</div></div>`;
let dialogState = {}, pastedFigma = '', chosenFig = null;
const isFig = (file) => /\.fig$/i.test(file?.name || '');
const takeFig = (file) => { chosenFig = file; if (route().name === 'import-figma') { $('#dlg').innerHTML = ''; paintDialog(); } else go('#/import-figma'); };

async function paintDialog() {
  const r = route(), el = $('#dlg');
  dialogState = { ...dialogState, route: r.name + '/' + (r.arg || '') };
  const p = r.arg ? byId(r.arg) : null;
  switch (r.name) {
    case 'home': case 'welcome': el.innerHTML = ''; return;
    case 'open': return openDialog(p);
    case 'new': {
      el.innerHTML = dlg(`<h3>New project</h3>
        <label class="figma-paste" data-fs="paste-figma">${I.figma}<input id="new-figma" type="text" inputmode="url" autocomplete="off" spellcheck="false" aria-label="Figma link" placeholder="Paste a Figma link to start from a design" autofocus></label>
        <p class="err" id="new-figma-err" role="alert"></p>
        <p class="small muted fig-choose">or <label class="btn ghost" data-fs="choose-fig">${I.upload}Choose a .fig file<input type="file" id="new-fig" accept=".fig"></label></p>
        <div class="project-grid">
          <button class="choice" data-go="#/init"><span class="icon-badge acc">${I.plus}</span><span><b>New project</b><span class="muted">Start with an HTML or React template.</span></span></button>
          <button class="choice" data-act="addfolder"><span class="icon-badge acc">${I.folder}</span><span><b>Open a folder</b><span class="muted">Open an existing Flowstage project.</span></span></button>
          <button class="choice" data-act="importfolder"><span class="icon-badge acc">${I.upload}</span><span><b>Import a folder</b><span class="muted">Turn an exported app into a project.</span></span></button>
          <button class="choice" data-go="#/import-figma" data-fs="new-from-figma"><span class="icon-badge brand">${I.figma}</span><span><b>Import from Figma</b><span class="muted">Bring in frames from a link or .fig file.</span></span></button>
          <button class="choice" data-go="#/import-git"><span class="icon-badge acc">${I.git}</span><span><b>Import from Git</b><span class="muted">Clone a repository from a URL.</span></span></button>
          <button class="choice" data-go="#/import-system" data-fs="import-system"><span class="icon-badge acc">${I.grid}</span><span><b>Import a design system</b><span class="muted">Bring in tokens, docs and Storybook.</span></span></button>
        </div>
        <details class="muted small"><summary>Have a hosted link, ZIP or loose files?</summary>Export a hosted app as files or import its Git repository. Unzip archives first. For loose JS or JSX, build the app in its original tool and import the output folder containing index.html.</details>
        <div class="acts project-actions"><button class="btn ghost left" data-go="#/addloc">${I.search}Find projects in a folder</button><button class="btn ghost" data-close>Cancel</button></div>`);
      let wait;
      $('#new-figma').focus();
      $('#new-fig').onchange = (e) => { if (e.target.files[0]) takeFig(e.target.files[0]); };
      $('#new-figma').oninput = (e) => {
        const text = e.target.value;
        clearTimeout(wait);
        $('#new-figma-err').textContent = '';
        if (figmaPreview(text)) { pastedFigma = text; go('#/import-figma'); }
        else if (text.trim()) wait = setTimeout(() => { if ($('#new-figma-err')) $('#new-figma-err').textContent = figmaLinkProblem(text); }, 600);
      };
      return;
    }
    case 'import-system': {
      if ($('#system-path', el)) return;
      el.innerHTML = dlg(`<h3>Import a design system</h3>
        <p>Choose the folder that contains <code>tokens/</code>, <code>docs/</code> or <code>storybook-static/</code>. Flowstage reads those files in place.</p>
        <details class="muted small"><summary>Starting with Figma variables?</summary>Place exported <code>Collection.Mode.tokens.json</code> files in <code>tokens/</code>. For raw Variables API JSON, set <code>figma.tokens.file</code> in an existing project’s <code>flowstage.json</code> to the file path.</details>
        <label class="field"><span>Project folder</span><input id="system-path" placeholder="Folder path" autofocus><button class="btn" data-act="picksystem">Choose folder…</button></label>
        <div id="system-review"></div><p class="err" id="system-error" role="alert"></p>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="reviewsystem" data-fs="review-system">Review sources</button></div>`);
      $('#system-path').oninput = () => {
        $('#system-review').replaceChildren();
        delete $('#system-review').dataset.path;
        $('#system-error').textContent = '';
        $('[data-act="reviewsystem"]').textContent = 'Review sources';
      };
      return;
    }
    case 'import-figma': {
      if ($('#cloud-url',el)) return;
      return designDialog(el,folderOf() || S.locations[0] || '');
    }
    case 'figma-agent': {
      if ($('#figma-url', el)) return;
      const pasted=$('#cloud-url',el)?.value || '';
      const name=$('#cloud-name',el)?.value || $('#reference-name',el)?.value || 'Figma project';
      const parent = folderOf() || S.locations[0] || '';
      el.innerHTML = dlg(`<h3>Build with an agent</h3>
        <p class="muted small">Without Figma access, a file link queues frame discovery. Include frame IDs to queue the build tasks directly.</p>
        <label class="field"><span>Figma link</span><textarea id="figma-url" rows="3" placeholder="Paste a Figma design or frame link" autofocus>${esc(pasted)}</textarea></label>
        <label class="field"><span>Frame IDs (optional)</span><input id="figma-frames" placeholder="12:34, 12:35"></label>
        <label class="field"><span>Project name</span><input id="figma-name" value="${esc(name)}"></label>
        <label class="field"><span>Inside</span><select id="figma-parent">${S.folders.map((f) => `<option value="${esc(f.path)}" ${f.path === parent ? 'selected' : ''}>${esc(f.display)}</option>`).join('')}</select></label>
        <label class="field"><span>Stack</span><select id="figma-stack"><option value="react" selected>React · Vite (recommended)</option><option value="html">HTML (no build)</option><option value="vue">Vue · Vite</option><option value="next">Next.js</option></select></label>
        <p class="muted small">React with Vite is recommended: Figma components and variants map cleanly to React components, reloads are instant, and agents write it reliably. Choose HTML for a quick throwaway, Next.js if it will grow into a Next app, or Vue if your team works in Vue.</p>
        <p id="figma-progress" role="status"></p><p id="figma-error" class="err"></p>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="importfigma" data-fs="import-figma">Import frames</button></div>`);
      return;
    }
    case 'import-git': {
      if ($('#git-import', el)) return;
      el.innerHTML = dlg(`<h3>Import from Git</h3><div id="git-import">
        <label class="field"><span>Repository</span><input id="git-url" placeholder="owner/repo or Git URL" autofocus></label>
        <label class="field"><span>Branch (optional)</span><input id="git-branch"></label>
        <p id="git-progress" role="status"></p><p id="git-error" class="err"></p>
        <div class="acts"><button class="btn ghost" data-close>Close</button><button class="btn primary" data-act="importgit">Clone and import</button></div>
      </div>`);
      return;
    }
    case 'trust':
      if (!p) return close();
      el.innerHTML = dlg(`<h3>Trust ${esc(p.name)}?</h3><p>Flowstage can run this project's commands when you start it.</p>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="trustproject" data-id="${p.id}">Trust project</button></div>`);
      return;
    case 'install':
      if (!p) return close();
      if ($('#install-options', el)) return;
      el.innerHTML = dlg(`<h3>Install dependencies for ${esc(p.name)}</h3><div id="install-options">
        <label><input type="checkbox" id="ignore-scripts"> Disable lifecycle scripts</label>
        <pre id="install-command"></pre><p id="install-error" class="err"></p>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="installproject" data-id="${p.id}">Review command</button></div>
      </div>`);
      return;
    case 'import-app': {
      const { path, apps } = dialogState.importFolder || {};
      if (!path) return close();
      el.innerHTML = dlg(`<h3>Choose an app</h3>
        <p class="muted">${esc(path)}</p>
        <label class="field"><span>Workspace app</span><select id="import-app">${apps.map((app) => `<option>${esc(app)}</option>`).join('')}</select></label>
        <p class="err" id="import-error"></p>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="importapp">Import app</button></div>`);
      return;
    }
    case 'init': {
      const parent = r.q.parent || folderOf() || S.locations[0] || '';
      el.innerHTML = dlg(`<h3><span class="icon-badge acc">${I.plus}</span>New project</h3>
        <label class="field"><span>Name</span><input type="text" id="i-name" value="My prototype" autofocus></label>
        <label class="field"><span>Inside</span><select id="i-parent">${S.folders.map((f) => `<option value="${esc(f.path)}" ${f.path === parent ? 'selected' : ''}>${esc(f.display)}</option>`).join('')}</select></label>
        <div class="field"><span>Start from</span><div class="seg2"><button class="btn on" data-stack="html">HTML · no build</button><button class="btn" data-stack="react">React · Vite</button></div></div>
        <label class="field"><span>Design system <em class="muted">(optional)</em></span><select id="i-ds"><option value="">None</option>${(dialogState.systems || []).map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · ${esc(d.source.kind)}</option>`).join('')}</select></label>
        <div class="muted" style="font-size:12px;margin-top:-4px">Copies its tokens, Storybook and docs into the project and keeps a link, so you can pull updates later.</div>
        <div class="err" id="i-err"></div>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="init">Create project</button></div>`);
      return;
    }
    case 'systems': {
      const list = dialogState.systems || [];
      const KIND = { folder: 'Folder', git: 'Git URL', figma: 'Figma file', storybook: 'Storybook URL', 'design-md': 'DESIGN.md' };
      el.innerHTML = dlg(`<h3><span class="icon-badge acc">${I.grid}</span>Design systems</h3>
        <p class="muted">Kept on this computer, like your projects. Connect one when you make a new project: its tokens, Storybook and docs are copied in, and the project can pull updates later.</p>
        <div class="found mlist">${list.length ? list.map((d) => `<div class="mrow" style="display:flex;gap:10px;align-items:center;padding:8px 12px"><b>${esc(d.name)}</b><span class="muted" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(KIND[d.source.kind])} · ${esc(String(d.source.ref).replace(/^\/Users\/[^/]+/, '~'))}${d.version ? ' · v' + esc(d.version) : ''}</span><span class="n"><button class="btn ghost" data-act="dsremove" data-id="${esc(d.id)}">Remove</button></span></div>`).join('') : '<div class="muted" style="padding:10px 12px">None yet.</div>'}</div>
        <h4 style="margin:14px 0 6px">Add a design system</h4>
        <label class="field"><span>From</span><select id="ds-kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="field"><span>Where</span><input type="text" id="ds-ref" placeholder="Folder path, or a URL"><button class="btn" data-act="dspick" type="button">Choose folder…</button></label>
        <label class="field"><span>Name <em class="muted">(optional)</em></span><input type="text" id="ds-name"></label>
        <div class="err" id="ds-err"></div>
        <div class="acts"><button class="btn ghost" data-close>Close</button><button class="btn primary" data-act="dsadd">Add</button></div>`, true);
      return;
    }
    case 'newfolder': {
      const parent = r.q.parent || folderOf() || S.locations[0];
      if (!S.locations.length) { el.innerHTML = dlg(`<h3>No location yet</h3><p>Add a location first: a folder Flowstage keeps an eye on.</p><div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-go="#/addloc">Add a location…</button></div>`); return; }
      el.innerHTML = dlg(`<h3><span class="icon-badge acc">${I.folder}</span>New folder</h3>
        <label class="field"><span>Name</span><input type="text" id="f-name" value="Untitled folder" autofocus></label>
        <label class="field"><span>Inside</span><select id="f-parent">${S.folders.map((f) => `<option value="${esc(f.path)}" ${f.path === parent ? 'selected' : ''}>${esc(f.display)}</option>`).join('')}</select></label>
        <div class="note">${I.folder}<span>Creates a real folder on disk.</span></div>
        <div class="err" id="f-err"></div>
        <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="mkfolder">Create folder</button></div>`);
      setTimeout(() => $('#f-name')?.select(), 0);
      return;
    }
    case 'move': {
      if (!p) return close();
      const sel = r.q.sel || p.folder;
      const rows = (d, depth) => `<label class="mrow ${sel === d ? 'sel' : ''}" style="padding-left:${12 + depth * 18}px" data-act="movesel" data-path="${esc(d)}"><input type="radio" ${sel === d ? 'checked' : ''}>${I.folder}<b class="${isLoc(d) ? 'mono' : ''}">${esc(fname(d))}</b>${p.folder === d ? '<span class="muted">Current</span>' : ''}<span class="n muted">${countIn(d) || ''}</span></label>` + kids(d).map((k) => rows(k, depth + 1)).join('');
      const base = p.path.split('/').pop();
      const conf = dialogState.moveConfirm;
      el.innerHTML = dlg(`<h3>${lgBox(p)}Move ${esc(p.name)} to…</h3>
        <div class="found mlist">${S.locations.map((l) => rows(l, 0)).join('')}</div>
        ${sel !== p.folder ? `<div class="kv"><span class="k">From</span><span class="v">${esc(p.display)}</span><span></span><span class="k">To</span><span class="v">${esc((sel + '/' + base).replace(/^\/Users\/[^/]+/, '~'))}</span><span></span></div>` : ''}
        ${conf ? conf.warnings.map((w) => `<div class="warnbox">${I.warn}<span>${esc(w)}</span></div>`).join('') : `<div class="note">${I.warn}<span>This moves the folder on disk. Its port, comments and git history go with it.</span></div>`}
        <div class="err" id="m-err"></div>
        <div class="acts"><button class="btn left" data-go="#/newfolder?parent=${encodeURIComponent(sel)}">${I.plus} New folder</button><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="domove" data-id="${p.id}" data-path="${esc(sel)}" ${sel === p.folder ? 'disabled' : ''}>${conf ? 'Move anyway' : 'Move folder'}</button></div>`, true);
      return;
    }
    case 'host': {
      if (!p) return close();
      const on = !!p.hosting, terminal = p.running && !p.owned;
      const lan = S.home.lan?.[0];
      const link = on && lan ? `http://${lan}:${portOf(p)}/${p.key ? `?key=${p.key}` : ''}` : null;
      el.innerHTML = dlg(`<h3>${lgBox(p)}Host ${esc(p.name)} on your network</h3>
        <div class="toggle-row"><div class="t"><b>Share on network</b><span>${terminal ? 'It was started in a terminal: run <code>flowstage dev --host</code> there, or stop it and turn this on here.' : on ? 'People on your Wi-Fi (or a tunnel) can open it with the key. They can look and comment.' : p.running ? `Restarts it on :${p.port} with sharing on.` : `Starts it on :${p.port} with sharing on.`}</span></div>
          <button class="switch ${on ? 'on' : ''}" data-act="hosttoggle" data-id="${p.id}" ${terminal ? 'disabled' : ''}></button></div>
        ${link ? `<div class="kv"><span class="k">Link</span><span class="v"><a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a></span><button class="copy" data-act="copytext" data-text="${esc(link)}">Copy</button>${p.key ? `<span class="k">Access key</span><span class="v">${esc(p.key)}</span><span></span>` : ''}</div>` : ''}
        ${dialogState.busy ? '<div class="loading"><span class="spin"></span>Restarting…</div>' : ''}
        <div class="note">${I.wifi}<span>Only <b>${esc(p.name)}</b> is shared. Other projects stay on this computer.</span></div>
        <div class="acts"><button class="btn primary" data-close>Done</button></div>`);
      return;
    }
    case 'publish': return publishDialog(p);
    case 'addloc': return addlocDialog(r);
    case 'missing': {
      if (!p) return close();
      el.innerHTML = dlg(`<h3><span class="icon-badge warn">${I.warn}</span>Can't find ${esc(p.name)}</h3>
        <p>Nothing at <code>${esc(p.display)}</code>. It was moved, renamed or deleted, or it's on a drive that isn't connected. Its port stays saved here.</p>
        <div class="err" id="x-err"></div>
        <div class="acts"><button class="btn danger left" data-act="remove" data-id="${p.id}">Remove from list</button><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="locate" data-id="${p.id}">Locate folder…</button></div>`);
      return;
    }
  }
  el.innerHTML = '';
}

// Opening: start its own server (or go straight there), show the steps, then go to it.
async function openDialog(p) {
  const el = $('#dlg');
  if (!p) { if (!loaded) return; return close(); }
  if (p.missing) return go(`#/missing/${p.id}`);
  if (p.running) { location.href = landing(urlOf(p)); return; }
  const r = route();
  const pending = dialogState.startConfirm;
  if (pending?.id === p.id && !pending.accepted) {
    el.innerHTML = dlg(`<h3>Start ${esc(p.name)}?</h3><p>This project is untrusted. Starting it will run:</p>
      <pre class="log">${esc(pending.command)}</pre>
      <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="confirmstart" data-id="${p.id}">Start once</button></div>`);
    return;
  }
  const conflict = dialogState.conflict?.id === p.id ? dialogState.conflict : null;
  if (conflict) {
    const c = conflict.data;
    el.innerHTML = dlg(`<h3><span class="icon-badge warn">${I.warn}</span>Port :${c.port} is taken</h3>
      <p>${esc(p.name)} always opens on <b>:${c.port}</b>, but another program is using it right now${c.who ? ':' : '.'}</p>
      ${c.who ? `<div class="kv"><span class="k">Program</span><span class="v">${esc(c.who.command || '?')}</span><span></span><span class="k">PID</span><span class="v">${esc(c.who.pid || '?')}</span><span></span>${c.who.cwd ? `<span class="k">Folder</span><span class="v">${esc(c.who.cwd)}</span><span></span>` : ''}</div>` : ''}
      <div class="note">${I.wifi}<span>Changing its port breaks links you've shared and resets its layout in the browser.</span></div>
      <div class="acts"><button class="btn ghost left" data-close>Cancel</button><button class="btn" data-act="startport" data-id="${p.id}" data-port="${c.alt}" data-save="1">Save :${c.alt} as its port</button><button class="btn primary" data-act="startport" data-id="${p.id}" data-port="${c.alt}">Use :${c.alt} this time</button></div>`);
    return;
  }
  if (dialogState.booting !== p.id) {
    dialogState.booting = p.id;
    el.innerHTML = dlg(`<h3>${lgBox(p)}Opening ${esc(p.name)}</h3><div class="loading"><span class="spin"></span>Starting…</div>`);
    try {
      const options = r.q.port ? { port: Number(r.q.port), save: r.q.save === '1' } : {};
      if (pending?.id === p.id && pending.accepted) options.command = pending.command;
      const o = await api(`projects/${p.id}/start`, options);
      if (o.confirm) {
        dialogState.booting = null;
        dialogState.startConfirm = { id: p.id, command: o.command };
        return openDialog(p);
      }
      if (!o.conflict) dialogState.startConfirm = null;
      if (o.conflict) { dialogState.booting = null; dialogState.conflict = { id: p.id, data: o.conflict }; return openDialog(p); }
      if (o.running) { location.href = landing(o.url); return; }
    } catch (e) {
      dialogState.booting = null;
      el.innerHTML = dlg(`<h3>${lgBox(p)}Couldn't open ${esc(p.name)}</h3><p class="err">${esc(e.message)}</p><div class="acts"><button class="btn primary" data-close>OK</button></div>`);
      return;
    }
  }
  const poll = async () => {
    if (route().name !== 'open' || route().arg !== p.id) { dialogState.booting = null; return; }
    let b; try { b = await api(`projects/${p.id}/boot`); } catch { b = null; }
    if (b) {
      const done = b.steps.filter((s) => s.done).length;
      el.innerHTML = dlg(`<h3>${lgBox(p)}Opening ${esc(p.name)}</h3>
        <div class="bar"><i style="width:${(done / b.steps.length) * 100}%"></i></div>
        <div class="steps">${b.steps.map((s, i) => { const now = !s.done && (i === 0 || b.steps[i - 1].done); return `<div class="s ${s.done ? 'done' : now ? 'now' : 'todo'}"><span class="ic">${s.done ? I.check : ''}</span>${esc(s.label)}<span class="r">${esc(s.detail || '')}</span></div>`; }).join('')}</div>
        ${b.error ? `<p class="err">${esc(b.error)}</p><pre class="log">${esc(b.log.join('\n'))}</pre>` : ''}
        <div class="acts"><button class="btn ghost" data-close>${b.error ? 'Close' : 'Keep it running in the background'}</button></div>`);
      if (b.ready && b.url) { dialogState.booting = null; location.href = landing(b.url); return; }
      if (b.error) { dialogState.booting = null; return; }
    }
    setTimeout(poll, 400);
  };
  poll();
}

const HOSTS = [
  { id: 'cloudflare', name: 'Cloudflare', sub: 'workers.dev · access code · comments · live cursors', live: true },
  { id: 'netlify', name: 'Netlify', sub: 'netlify.app · access code · comments', live: true },
  { id: 'vercel', name: 'Vercel', sub: 'vercel.app · access code · comments (Upstash)', live: true },
  { id: 'github', name: 'GitHub Pages', sub: 'github.io · open link · view only', repo: 'https://github.com/you/repo.git' },
  { id: 'gitlab', name: 'GitLab Pages', sub: 'gitlab.io · open link · view only', repo: 'https://gitlab.com/you/project.git' },
];
async function publishDialog(p) {
  const el = $('#dlg');
  if (!p) return close();
  const r = route();
  const via = r.q.via || p.published?.[0]?.to || 'cloudflare';
  const host = HOSTS.find((h) => h.id === via) || HOSTS[0];
  let job = {};
  try { job = await api(`projects/${p.id}/job`); } catch {}
  const site = p.published?.find((x) => x.to === via);
  const link = site ? (site.code ? `${site.url.replace(/\/$/, '')}/?code=${site.code}` : site.url) : null;
  el.innerHTML = dlg(`<h3>${lgBox(p)}${site ? `${esc(p.name)} on ${host.name}` : `Publish ${esc(p.name)} to the web`}</h3>
    <p>Puts a copy of Prototype, Canvas and Flow online. Anyone with the link${host.live ? ' and code' : ''} can click through it${host.live ? ' and leave comments, which come back to this project' : ''}.</p>
    <div class="found">${HOSTS.map((h) => { const s = p.published?.find((x) => x.to === h.id); return `<label data-act="via" data-via="${h.id}"><input type="radio" name="via" ${h.id === via ? 'checked' : ''}><b>${h.name}</b>${s ? '<span class="chip" style="height:18px">Published</span>' : ''}<span class="path">${h.sub}</span></label>`; }).join('')}</div>
    ${host.repo ? `<label class="field"><span>${host.name.split(' ')[0]} repo (the copy goes to its own branch)</span><input type="text" id="p-repo" placeholder="${host.repo}" value="${esc(dialogState.repo?.[via] || '')}"></label>` : ''}
    ${host.live && !site ? `<div class="toggle-row"><div class="t"><b>Ask for an access code</b><span>People need the code to open the link.</span></div><button class="switch ${dialogState.open ? '' : 'on'}" data-act="codetoggle"></button></div>` : ''}
    ${link ? `<div class="kv"><span class="k">Link</span><span class="v"><a href="${esc(link)}" target="_blank" rel="noopener">${esc(site.url)}</a></span><button class="copy" data-act="copytext" data-text="${esc(link)}">Copy</button>${site.code ? `<span class="k">Access code</span><span class="v">${esc(site.code)}</span><span></span>` : ''}</div>` : ''}
    ${job.running ? `<div class="loading"><span class="spin"></span>${job.kind === 'login' ? `Logging in to ${host.name}: finish in the browser.` : 'Publishing…'}</div><pre class="log">${esc((job.log || []).slice(-4).join('\n'))}</pre>` : ''}
    ${!job.running && job.error ? `<p class="err">${esc(job.needsLogin ? `Log in to ${host.name} first.` : job.error)}</p><pre class="log">${esc((job.log || []).slice(-4).join('\n'))}</pre>` : ''}
    <div class="note">${I.bot}<span>Runs <code>flowstage publish --to ${via}</code> with your own login on ${host.name}.</span></div>
    <div class="acts">${job.running ? `<button class="btn ghost left" data-act="pubcancel" data-id="${p.id}">Cancel</button>` : ''}
      <button class="btn ghost" data-close>Close</button>
      ${!job.running && job.needsLogin && host.live ? `<button class="btn" data-act="publogin" data-id="${p.id}" data-via="${via}">Log in to ${host.name}</button>` : ''}
      <button class="btn primary" data-act="pubgo" data-id="${p.id}" data-via="${via}" ${job.running ? 'disabled' : ''}>${I.globe} ${site ? 'Publish again' : 'Publish'}</button></div>`, true);
  if (job.running) setTimeout(() => { if (route().name === 'publish' && route().arg === p.id) { refresh().then(paintDialog); } }, 1200);
}

async function addlocDialog(r) {
  const el = $('#dlg');
  const pick = r.q.pick;
  if (!dialogState.suggest) {
    el.innerHTML = dlg(`<h3><span class="icon-badge acc">${I.folder}</span>Add a location</h3><div class="loading"><span class="spin"></span>Looking for folders with projects…</div>`, true);
    try { dialogState.suggest = (await api('locations/suggest')).suggestions; } catch { dialogState.suggest = []; }
    if (route().name !== 'addloc') return;
  }
  let found = null;
  if (pick) {
    if (dialogState.scan?.path !== pick) {
      el.innerHTML = dlg(`<h3><span class="icon-badge acc">${I.folder}</span>Add a location</h3><div class="loading"><span class="spin"></span>Scanning ${esc(pick)}…</div>`, true);
      try { dialogState.scan = { path: pick, ...(await api('locations/scan', { path: pick })) }; } catch (e) { dialogState.scan = { path: pick, error: e.message, found: [] }; }
      dialogState.unchecked = new Set();
      if (route().q.pick !== pick) return;
    }
    found = dialogState.scan;
  }
  const already = pick && S.locations.includes(pick);
  const sugg = dialogState.suggest.filter((s) => s.path !== pick);
  const rows = [...(pick && !dialogState.suggest.some((s) => s.path === pick) ? [{ path: pick, display: found?.display || pick, found: found?.found || [] }] : []), ...dialogState.suggest];
  const toAdd = found ? found.found.filter((f) => !f.added && !dialogState.unchecked.has(f.path)) : [];
  el.innerHTML = dlg(`<h3><span class="icon-badge acc">${I.folder}</span>Add a location</h3>
    <p>A location is a folder Flowstage keeps an eye on. Every <code>flowstage.json</code> inside it shows up here, under its real folders, each project with its own port.</p>
    <div class="found">${rows.map((s) => `<label class="mrow ${pick === s.path ? 'sel' : ''}" data-act="locpick" data-path="${esc(s.path)}"><input type="radio" ${pick === s.path ? 'checked' : ''}>${I.folder}<b class="mono">${esc(s.display)}</b><span class="n muted">${S.locations.includes(s.path) ? 'Added' : s.found.length ? `${s.found.length} project${s.found.length === 1 ? '' : 's'}` : 'no projects yet'}</span></label>`).join('')}
      <label class="mrow" data-act="locchoose"><input type="radio" disabled>${I.search}<b>Choose another folder…</b><span class="n muted">${S.home.platform === 'darwin' ? 'opens Finder' : ''}</span></label></div>
    ${found ? (found.error ? `<p class="err">${esc(found.error)}</p>` : found.found.length ? `<div class="section-title" style="margin:0">Found in <span class="mono">&nbsp;${esc(found.display)}</span></div><div class="found mlist">${found.found.map((f) => `<label data-act="loccheck" data-path="${esc(f.path)}"><input type="checkbox" ${f.added ? 'checked disabled' : dialogState.unchecked.has(f.path) ? '' : 'checked'}><b>${esc(f.name)}</b><span class="mono muted">${f.added ? 'on the list' : `→ :${f.port}`}</span><span class="path">${esc(f.rel || '.')}</span></label>`).join('')}</div>`
      : `<div class="note">${I.folder}<span>No projects in <code>${esc(found.display)}</code> yet. It's added anyway, and projects you make there show up.</span></div>`) : ''}
    <div class="err" id="l-err"></div>
    <div class="acts"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-act="locadd" data-path="${esc(pick || '')}" ${!pick || (already && !toAdd.length) ? 'disabled' : ''}>${already ? `Add ${toAdd.length} project${toAdd.length === 1 ? '' : 's'}` : pick ? `Add ${esc(found?.display || pick)}` : 'Add location'}</button></div>`, true);
}

// ---------- actions ----------
function toast(msg, err) {
  const t = $('#toast');
  t.innerHTML = `<div class="toast" style="position:fixed;${err ? 'background:var(--danger);color:#fff' : ''}">${err ? I.warn : I.check} ${esc(msg)}</div>`;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.innerHTML = ''), 3200);
}
function setFilter(f) { store.set('filter', f); query = ''; menuFor = null; paint(); }
function openProject(id, newTab) {
  const p = byId(id);
  if (!p) return;
  if (p.missing) return go(`#/missing/${id}`);
  if (p.running) { if (newTab) window.open(urlOf(p), '_blank'); else location.href = urlOf(p); return; }
  if (newTab) window.open(`#/open/${id}`, '_blank'); else go(`#/open/${id}`);
}
const errIn = (sel, e) => { const x = $(sel); if (x) x.textContent = e.message; else toast(e.message, true); };

async function act(a, el) {
  const id = el.dataset.id, p = id ? byId(id) : null;
  switch (a) {
    case 'open': menuFor = null; return openProject(id);
    case 'newtab': menuFor = null; paint(); return openProject(id, true);
    case 'start': {
      menuFor = null;
      try {
        const result = await api(`projects/${id}/start`, {});
        if (result.confirm) {
          dialogState.startConfirm = { id, command: result.command, stay: true };
          return go(`#/open/${id}`);
        }
        if (result.conflict) {
          dialogState.conflict = { id, data: result.conflict };
          return go(`#/open/${id}`);
        }
        toast(`${p.name} is starting on :${result.port || p.port}`);
      } catch (error) { toast(error.message, true); }
      return refresh();
    }
    case 'confirmstart': {
      const consent = dialogState.startConfirm;
      if (!consent || consent.id !== id) return;
      if (!consent.stay) {
        consent.accepted = true;
        return openDialog(p);
      }
      try {
        const result = await api(`projects/${id}/start`, { command: consent.command });
        if (result.confirm) { consent.command = result.command; return openDialog(p); }
        if (result.conflict) {
          consent.accepted = true;
          dialogState.conflict = { id, data: result.conflict };
          return openDialog(p);
        }
        toast(`${p.name} is starting on :${result.port || p.port}`);
        await refresh();
        return close();
      } catch (error) { return toast(error.message, true); }
    }
    case 'trustproject':
      try { await api(`projects/${id}/trust`, {}); await refresh(); return close(); }
      catch (error) { return toast(error.message, true); }
    case 'installproject': {
      const ignoreScripts = $('#ignore-scripts').checked;
      const reviewed = dialogState.installReview;
      const command = reviewed?.id === id && reviewed.ignoreScripts === ignoreScripts ? reviewed.command : undefined;
      el.disabled = true;
      try {
        const result = await api(`projects/${id}/install`, { ignoreScripts, command });
        if (!result.confirm) { toast('Dependencies installed'); return close(); }
        dialogState.installReview = { id, ignoreScripts, command: result.command };
        $('#install-command').textContent = result.command;
        el.textContent = 'Install';
      } catch (error) { errIn('#install-error', error); }
      finally { el.disabled = false; }
      return;
    }
    case 'stop': menuFor = null; try { await api(`projects/${id}/stop`, {}); toast(`${p.name} stopped`); } catch (e) { toast(e.message, true); } return refresh();
    case 'host': menuFor = null; paint(); return go(`#/host/${id}`);
    case 'publish': menuFor = null; paint(); return go(`#/publish/${id}`);
    case 'move': menuFor = null; paint(); dialogState.moveConfirm = null; return go(`#/move/${id}`);
    case 'reveal': menuFor = null; paint(); return api(`projects/${id}/reveal`, {}).catch((e) => toast(e.message, true));
    case 'revealdir': return api('reveal', { path: el.dataset.path }).catch((e) => toast(e.message, true));
    case 'copy': menuFor = null; paint(); try { await navigator.clipboard.writeText(p.path); toast('Path copied'); } catch { toast(p.path); } return;
    case 'copytext': try { await navigator.clipboard.writeText(el.dataset.text); el.textContent = 'Copied ✓'; } catch { toast(el.dataset.text); } return;
    case 'remove': menuFor = null; await api(`projects/${id}/remove`, {}).catch((e) => toast(e.message, true)); toast(`${p.name} removed from the list (nothing on disk changed)`); await refresh(); return close();
    case 'locate': {
      menuFor = null; paint();
      try { const o = await api(`projects/${id}/locate`, {}); if (o.cancelled) return; toast(`${p.name} found at ${o.path}`); await refresh(); close(); } catch (e) { errIn('#x-err', e); }
      return;
    }
    case 'hostlink': { const lan = S.home.lan?.[0] || 'localhost'; window.open(`http://${lan}:${portOf(p)}/${p.key ? `?key=${p.key}` : ''}`, '_blank'); return; }
    case 'publink': window.open(p.published[0].code ? `${p.published[0].url.replace(/\/$/, '')}/?code=${p.published[0].code}` : p.published[0].url, '_blank'); return;
    case 'wstay': welcome.stay = true; welcome = null; paintWelcome(); return paint();
    case 'wgo': { const b = welcome.back; welcome = null; location.replace(b); return; }
    case 'wdone': welcome = null; paintWelcome(); return paint();
    case 'dadd': { const paths = found.map((f) => f.path); found = null; paint(); try { const o = await api('discover', { add: true, paths }); toast(`Added ${o.added} project${o.added === 1 ? '' : 's'}`); } catch (e) { toast(e.message, true); } return refresh(); }
    case 'dignore': { const paths = found.map((f) => f.path); found = null; paint(); try { await api('discover', { ignore: true, paths }); } catch {} return; }
    case 'cover': {
      menuFor = null; paint(); toast(p.running ? `Taking ${p.name}'s picture…` : `Starting ${p.name} for a moment to take its picture…`);
      try {
        const result = await api(`projects/${id}/cover`, {});
        if (result.confirm) return openProject(id);
        toast(`${p.name} has a new cover`);
      } catch (e) { toast(e.message, true); }
      return refresh();
    }
    case 'fmenu': folderMenu = folderMenu === el.dataset.path ? null : el.dataset.path; menuFor = null; return paint();
    case 'fnew': folderMenu = null; paint(); return go(`#/newfolder?parent=${encodeURIComponent(el.dataset.path)}`);
    case 'fhide': {
      folderMenu = null;
      const d = el.dataset.path, hide = el.dataset.hidden === '1';
      try { await api('folders/hide', { path: d, hidden: hide }); } catch (e) { return toast(e.message, true); }
      if (hide && folderOf() && (folderOf() === d || folderOf().startsWith(d + '/'))) store.set('filter', 'recent');
      toast(hide ? `Hidden: ${fname(d)}. "Show hidden folders" at the bottom brings it back.` : `${fname(d)} is back`);
      return refresh();
    }
    case 'showhidden': showHidden = !showHidden; store.set('showHidden', showHidden); return paint();
    case 'ftrash': {
      folderMenu = null; const d = el.dataset.path;
      try {
        let o = await api('folders/trash', { path: d });
        if (o.confirm) { if (!confirm(`${fname(d)} has ${o.count} item${o.count === 1 ? '' : 's'} in it (no projects). Move it to the Trash?`)) return paint(); o = await api('folders/trash', { path: d, confirm: true }); }
        if (folderOf() === d) store.set('filter', 'recent');
        toast(`${fname(d)} moved to the Trash`);
      } catch (e) { toast(e.message, true); }
      return refresh();
    }
    case 'locremove': {
      folderMenu = null; const d = el.dataset.path;
      if (!confirm(`Stop watching ${fname(d)}? Its projects stay on disk and on the list; only the folder leaves the sidebar.`)) return paint();
      try { await api('locations/remove', { path: d }); if (folderOf()?.startsWith(d)) store.set('filter', 'recent'); toast(`No longer watching ${fname(d)}`); } catch (e) { toast(e.message, true); }
      return refresh();
    }
    case 'toggle': { const d = el.dataset.path; collapsed.has(d) ? collapsed.delete(d) : collapsed.add(d); store.set('collapsed', [...collapsed]); return paint(); }
    case 'hosttoggle': {
      dialogState.busy = true; paintDialog();
      try {
        let result = await api(`projects/${id}/host`, { on: !p.hosting });
        if (result.confirm) {
          if (!confirm(`Run this project command to change hosting?\n\n${result.command}`)) { dialogState.busy = false; return paintDialog(); }
          result = await api(`projects/${id}/host`, { on: !p.hosting, command: result.command });
          if (result.confirm) throw new Error('The project command changed. Review it and try again.');
        }
        for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 300)); await refresh(); if (!!byId(id)?.hosting === !p.hosting && byId(id)?.running) break; if (p.hosting && !byId(id)?.running) break; } }
      catch (e) { toast(e.message, true); }
      dialogState.busy = false; return paintDialog();
    }
    case 'movesel': { const r = route(); dialogState.moveConfirm = null; return go(`#/move/${r.arg}?sel=${encodeURIComponent(el.dataset.path)}`); }
    case 'domove': {
      try {
        const o = await api(`projects/${id}/move`, { to: el.dataset.path, confirm: !!dialogState.moveConfirm });
        if (o.confirm) { dialogState.moveConfirm = o; return paintDialog(); }
        dialogState.moveConfirm = null; toast(`Moved ${p.name} to ${o.path}`);
        store.set('filter', 'folder:' + el.dataset.path); await refresh(); return close();
      } catch (e) { return errIn('#m-err', e); }
    }
    case 'mkfolder': {
      try { const o = await api('folders', { parent: $('#f-parent').value, name: $('#f-name').value }); store.set('filter', 'folder:' + o.path); toast('Folder created'); await refresh(); return close(); }
      catch (e) { return errIn('#f-err', e); }
    }
    case 'dspick': { try { const { path } = await api('pick-folder', { prompt: 'Pick the design system folder' }); if (path) { $('#ds-ref').value = path; $('#ds-kind').value = 'folder'; } } catch (e) { toast(e.message, true); } return; }
    case 'dsadd': {
      try { const o = await api('design-systems', { kind: $('#ds-kind').value, ref: $('#ds-ref').value, name: $('#ds-name').value }); toast(`Added ${o.system.name}`); dialogState.systems = (await api('design-systems')).systems; await refresh(); return paintDialog(); }
      catch (e) { return errIn('#ds-err', e); }
    }
    case 'dsremove': {
      try { await api('design-systems/remove', { id: el.dataset.id }); dialogState.systems = (await api('design-systems')).systems; toast('Removed from the list. Projects that copied it keep their files.'); await refresh(); return paintDialog(); }
      catch (e) { return toast(e.message, true); }
    }
    case 'init': {
      const stack = $('.seg2 .on')?.dataset.stack || 'html';
      el.disabled = true;
      try { const o = await api('init', { parent: $('#i-parent').value, name: $('#i-name').value, stack, designSystem: $('#i-ds')?.value || undefined }); await refresh(); return go(`#/open/${o.id}`); }
      catch (e) { el.disabled = false; return errIn('#i-err', e); }
    }
    case 'picksystem': {
      const input = $('#system-path');
      try {
        const { path } = await api('pick-folder', { prompt: 'Choose a design system folder' });
        if (path && input.isConnected) { input.value = path; input.oninput(); }
      } catch (error) { if (input.isConnected) errIn('#system-error', error); }
      return;
    }
    case 'reviewsystem': {
      const input = $('#system-path'), review = $('#system-review');
      const dryRun = review.dataset.path !== input.value.trim();
      const path = input.value.trim();
      el.disabled = true;
      input.disabled = !dryRun;
      el.textContent = dryRun ? 'Reading sources…' : 'Creating board…';
      $('#system-error').textContent = '';
      try {
        const result = await api('import-folder', { path, designSystem: true, dryRun });
        if (!dryRun) {
          await refresh();
          return go(`#/open/${result.project.id}`);
        }
        if (!input.isConnected || input.value.trim() !== path) return;
        const { tokens, files, docs, storybook, problems } = result.sources;
        review.dataset.path = path;
        review.innerHTML = `<h4>Canvas pages</h4>
          <div><b>Tokens</b>${tokens ? `<details><summary>${files.length} token file${files.length === 1 ? '' : 's'}</summary>${files.map(esc).join('<br>')}</details>` : 'Add token files under tokens/'}</div>
          <div><b>Docs</b>${docs ? docs + ' Markdown document' + (docs === 1 ? '' : 's') + ' in docs/' : 'Add a Markdown file under docs/'}</div>
          <div><b>Components</b>${storybook ? 'Storybook index in storybook-static/' : 'Set components.storybook in flowstage.json to a build folder or URL'}</div>
          ${problems.length ? '<p class="err">' + esc(problems[0]) + '</p>' : ''}
          <p class="muted small">Adds flowstage.json and flowstage.board.json here. No source files are copied or replaced.</p>`;
      } catch (error) {
        if (input.isConnected && input.value.trim() === path) errIn('#system-error', error);
      } finally {
        input.disabled = el.disabled = false;
        el.textContent = review.dataset.path ? 'Create and open board' : 'Review sources';
      }
      return;
    }
    case 'importfigma': {
      el.disabled = true;
      $('#figma-progress').textContent = 'Reading the design…';
      try {
        const result = await api('import-figma', { url: $('#figma-url').value.trim(), frames: $('#figma-frames').value.trim(),
          name: $('#figma-name').value, parent: $('#figma-parent').value, stack: $('#figma-stack').value });
        toast(result.tasks === 1 ? 'One task is waiting for the agent.' : `${result.tasks} tasks are waiting for the agent.`);
        await refresh();
        return go(`#/open/${result.id}`);
      } catch (error) { errIn('#figma-error', error); }
      finally { el.disabled = false; const status = $('#figma-progress'); if (status) status.textContent = ''; }
      return;
    }
    case 'importgit': {
      const url = $('#git-url').value, branch = $('#git-branch').value;
      el.disabled = true;
      $('#git-progress').textContent = 'Cloning repository…';
      try {
        const result = await api('import-git', { url, branch });
        if (result.apps) {
          dialogState.importFolder = { path: result.clone, apps: result.apps };
          return go('#/import-app');
        }
        if (result.error) toast(result.error, !result.project);
        if (!result.project) return;
        await refresh();
        return close();
      } catch (error) { errIn('#git-error', new Error(error.message + ' Check the clone URL, branch and local Git access, then retry.')); }
      finally { el.disabled = false; const status = $('#git-progress'); if (status) status.textContent = ''; }
      return;
    }
    case 'importfolder': {
      try {
        const { path } = await api('pick-folder', { prompt: 'Choose an app folder to import' });
        if (!path) return;
        const result = await api('import-folder', { path });
        if (result.apps) {
          dialogState.importFolder = { path, apps: result.apps };
          return go('#/import-app');
        }
        toast(`Imported ${result.project.name} · Open Prototype for the preview`);
        await refresh();
        if (result.manifest.app.serve) return go(`#/open/${result.project.id}`);
        return close();
      } catch (e) { return toast(e.message, true); }
    }
    case 'importapp': {
      try {
        const { project } = await api('import-folder', { path: dialogState.importFolder.path, app: $('#import-app').value });
        toast(`Imported ${project.name}`);
        await refresh();
        return close();
      } catch (e) { return errIn('#import-error', e); }
    }
    case 'addfolder': {
      try {
        const { path } = await api('pick-folder', { prompt: 'Pick a project folder (with flowstage.json) or a folder of projects' });
        if (!path) return;
        try { const o = await api('projects/add', { path }); toast('Added'); await refresh(); return go(`#/open/${o.added[0]}`); }
        catch { return go(`#/addloc?pick=${encodeURIComponent(path)}`); } // not a project: look inside it
      } catch (e) { return toast(e.message, true); }
    }
    case 'via': { const r = route(); return go(`#/publish/${r.arg}?via=${el.dataset.via}`); }
    case 'codetoggle': dialogState.open = !dialogState.open; return paintDialog();
    case 'pubgo': {
      const via = el.dataset.via, repo = $('#p-repo')?.value.trim();
      if (repo) dialogState.repo = { ...dialogState.repo, [via]: repo };
      if (HOSTS.find((h) => h.id === via)?.repo && !repo) { $('#p-repo')?.focus(); return toast('Which repo? Paste its git URL.', true); }
      try { await api(`projects/${id}/publish`, { to: via, open: !!dialogState.open, repo: repo || undefined }); } catch (e) { toast(e.message, true); }
      return paintDialog();
    }
    case 'publogin': try { await api(`projects/${id}/publish`, { to: el.dataset.via, action: 'login' }); } catch (e) { toast(e.message, true); } return paintDialog();
    case 'pubcancel': await api(`projects/${id}/publish`, { action: 'cancel' }).catch(() => {}); return paintDialog();
    case 'locpick': return go(`#/addloc?pick=${encodeURIComponent(el.dataset.path)}`);
    case 'locchoose': { try { const { path } = await api('pick-folder', { prompt: 'Pick a folder to keep an eye on' }); if (path) go(`#/addloc?pick=${encodeURIComponent(path)}`); } catch (e) { errIn('#l-err', e); } return; }
    case 'loccheck': { const f = el.dataset.path; if (el.querySelector('input').disabled) return; dialogState.unchecked.has(f) ? dialogState.unchecked.delete(f) : dialogState.unchecked.add(f); return paintDialog(); }
    case 'locadd': {
      const path = el.dataset.path, add = (dialogState.scan?.found || []).filter((f) => !f.added && !dialogState.unchecked.has(f.path)).map((f) => f.path);
      try { await api('locations', { path, add }); toast(add.length ? `Added ${add.length} project${add.length === 1 ? '' : 's'}` : 'Location added'); dialogState.suggest = null; dialogState.scan = null; store.set('filter', 'folder:' + path); await refresh(); return close(); }
      catch (e) { return errIn('#l-err', e); }
    }
    case 'startport': { const r = el.dataset; dialogState.conflict = null; dialogState.booting = null; return go(`#/open/${r.id}?port=${r.port}${r.save ? '&save=1' : ''}`); }
  }
}

document.addEventListener('click', (e) => {
  const t = e.target;
  const el = t.closest('[data-act],[data-go],[data-close],[data-menu],[data-open],[data-filter],[data-view],[data-stack],[data-scrim]');
  if (!el) { if (menuFor || folderMenu) { menuFor = null; folderMenu = null; paint(); } return; }
  if (el.dataset.scrim !== undefined) { if (t === el) close(); return; }
  if (el.dataset.act) { e.preventDefault(); e.stopPropagation(); return act(el.dataset.act, el); }
  if (el.dataset.go) { menuFor = null; return go(el.dataset.go); }
  if (el.dataset.close !== undefined) return close();
  if (el.dataset.stack) { el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el)); return; }
  if (el.dataset.menu) { e.stopPropagation(); menuFor = menuFor === el.dataset.menu ? null : el.dataset.menu; return paint(); }
  if (el.dataset.view) { view = el.dataset.view; store.set('view', view); return paint(); }
  if (el.dataset.filter) { if (folderMenu) { folderMenu = null; return paint(); } return setFilter(el.dataset.filter); }
  if (el.dataset.open) { if (menuFor) { menuFor = null; return paint(); } return openProject(el.dataset.open, e.metaKey || e.ctrlKey); }
});
document.addEventListener('contextmenu', (e) => { const r = e.target.closest?.('[data-fmenu-at]'); if (!r) return; e.preventDefault(); folderMenu = r.dataset.fmenuAt; menuFor = null; paint(); });
document.addEventListener('input', (e) => { if (e.target.id === 'q') { query = e.target.value; paint(); } });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#q')?.focus(); }
  if (e.key === 'Escape') { if (route().name !== 'home') close(); else if (menuFor) { menuFor = null; paint(); } else if (query) { query = ''; paint(); } }
  if (e.key === 'Enter' && e.target.closest?.('.dlg') && e.target.tagName === 'INPUT') { const b = e.target.closest('.dlg').querySelector('.acts .btn.primary'); b?.click(); }
});
// Drag a card onto a folder: it asks before moving anything on disk.
let dragging = null;
document.addEventListener('dragstart', (e) => { const c = e.target.closest?.('[data-drag]'); if (!c) return; dragging = c.dataset.drag; e.dataTransfer.setData('text/plain', dragging); c.classList.add('dragging'); });
document.addEventListener('dragend', () => { dragging = null; document.querySelectorAll('.dragging,.drop').forEach((x) => x.classList.remove('dragging', 'drop')); });
document.addEventListener('dragover', (e) => { const t = e.target.closest?.('[data-drop]'); if (!t || !dragging) return; e.preventDefault(); document.querySelectorAll('.drop').forEach((x) => x !== t && x.classList.remove('drop')); t.classList.add('drop'); });
document.addEventListener('drop', (e) => { const t = e.target.closest?.('[data-drop]'); if (!t || !dragging) return; e.preventDefault(); dialogState.moveConfirm = null; go(`#/move/${dragging}?sel=${encodeURIComponent(t.dataset.drop)}`); });

window.addEventListener('hashchange', () => { dialogState.booting = route().name === 'open' ? dialogState.booting : null; paintDialog(); });
const mq = matchMedia('(prefers-color-scheme: dark)');
const theme = () => document.documentElement.classList.toggle('dark', mq.matches);
mq.addEventListener('change', theme); theme();

await refresh();
{
  const r = route();
  if (r.name === 'welcome') startWelcome(r.arg, r.q.back);
  else if (!S.welcomed) startWelcome(null, null);
  else checkDiscover();
}
paintDialog();
// Status comes from the projects' own files: poll it (cheap), but not while a form is being filled in.
setInterval(() => { const r = route().name; if (!['init', 'newfolder', 'move', 'addloc', 'systems', 'import-system'].includes(r) && !document.hidden) refresh(); }, 3000);

function designDialog(el,parent) {
  el.innerHTML=dlg(`<h3><span class="icon-badge brand">${I.figma}</span>Import from Figma</h3>
    <label class="field" id="cloud-link"><span>Design link</span><input type="url" id="cloud-url" placeholder="Paste a Figma file or frame link" autofocus></label>
    <p id="cloud-hint" class="small muted">In Figma, select a frame and press ⌘L (Ctrl+L on Windows), or choose Share → Copy link.</p>
    <p class="small muted fig-choose" id="cloud-file">or <label class="btn ghost" data-fs="choose-fig">${I.upload}Choose a .fig file<input type="file" accept=".fig"></label></p>
    <p id="cloud-reading" role="status" hidden></p>
    <div id="cloud-embed" hidden></div>
    <div id="cloud-reference" hidden>
      <label class="field"><span>Project name</span><input id="reference-name" maxlength="120"></label>
      <details class="small" id="reference-folders"><summary>Inside <span id="reference-location"></span></summary><div class="cloud-folders"></div></details>
      <p id="cloud-plan" role="status"></p>
    </div>
    <div id="cloud-token" hidden>
      <label class="field"><span>Figma token <em class="muted">(once, to bring in the screens)</em></span><input id="cloud-key" type="password" autocomplete="off" spellcheck="false" maxlength="512" placeholder="Paste a personal access token"></label>
      <p class="small">In <a href="https://www.figma.com/settings" target="_blank" rel="noopener noreferrer">Figma settings ↗</a>, open Security, generate a token and set File content to Read. It’s saved on this computer and sent only to Figma.</p>
    </div>
    <div id="cloud-plugin" hidden>
      <b>Use the Flowstage plugin</b>
      <ol><li>Open the file in Figma Desktop and run Flowstage from Plugins.</li>
      <li>Choose <b>Create a Flowstage project</b>, select the frames or file, then choose <b>Editable</b>.</li>
      <li>Review the import and choose <b>Continue in Flowstage</b> to finish in a new tab.</li></ol>
      <details><summary>Install or update the plugin</summary>
        <p>Unzip the download. In Figma Desktop, go to Plugins → Development → Import plugin from manifest and select manifest.json.</p>
        <a href="/figma/plugin.zip" download>Download Flowstage plugin</a>
      </details>
    </div>
    <details id="cloud-more" class="small muted" hidden><summary>More options</summary><div id="cloud-account"></div></details>
    <div id="cloud-result" hidden></div>
    <p class="err" role="alert" hidden></p>
    <div class="acts"><button class="btn ghost left" data-close>Cancel</button>
    <button class="btn" id="cloud-build" data-fs="create-and-build" disabled>Create and build with agent</button><button class="btn primary" id="cloud-next" data-fs="preview-figma" disabled>Create project</button></div>`,true);
  const url=$('#cloud-url',el), account=$('#cloud-account',el), result=$('#cloud-result',el);
  const embed=$('#cloud-embed',el), plugin=$('#cloud-plugin',el);
  const error=$('.err',el), next=$('#cloud-next',el);
  const showError=e=>{error.hidden=false;error.textContent=e.message;error.scrollIntoView({block:'nearest'});};
  const build=$('#cloud-build',el), more=$('#cloud-more',el), plan=$('#cloud-plan',el);
  const secret=$('#cloud-key',el);
  const hint=$('#cloud-hint',el), token=$('#cloud-token',el);
  const file=$('#cloud-file',el), reading=$('#cloud-reading',el);
  let upload=null;
  let preview,link,access,delay,busy=false,waiting=false,attempt=0;
  const picked=()=>result.querySelectorAll('[data-frame]:checked').length;
  // Know the account before a link is pasted, and notice a sign-in made in Terminal.
  async function readAccount() {
    const status=await api('design/status',{}).catch(()=>access || {});
    if(!url.isConnected)return;
    access=status;
    if(!url.disabled)controls();
  }
  const reference=$('#cloud-reference',el), name=$('#reference-name',el);
  const folders=$('#reference-folders',el), locationLabel=$('#reference-location',el);
  locationLabel.textContent=parent;
  for(const folder of S.folders) {
    const b=document.createElement('button');
    b.className='btn ghost';b.textContent=folder.display;
    b.onclick=()=>{parent=folder.path;locationLabel.textContent=folder.display;folders.open=false;};
    $('.cloud-folders',folders).append(b);
  }
  function controls() {
    if(busy)return;
    const count=preview?picked():0;
    next.disabled=build.disabled=!(link || upload) || (!!preview && !count);
    next.textContent=preview && count?'Create project with '+count+(count===1?' screen':' screens'):'Create project';
    build.hidden=!!preview;
    hint.hidden=file.hidden=!!(link || upload);
    $('#cloud-link',el).hidden=!!upload;
    reference.hidden=more.hidden=!(link || upload) || !!preview;
    const linked=access?.connected || access?.oauth;
    token.hidden=!link || !access || !!preview || !!linked || !plugin.hidden;
    const node=link && new URL(link.source).searchParams.has('node-id');
    plan.textContent=!access?'':access.connected?(node?'Brings in the linked frame as an editable screen.':'Brings in the frames of this file as editable screens.'):
      access.oauth?'Asks you to sign in to Figma once, then brings in the screens.':
      secret.value.trim()?(node?'Connects Figma, then brings in the linked frame as an editable screen.':'Connects Figma, then brings in the frames of this file as editable screens.'):
      'Without a token, the project starts from the link and cover, and your agent builds the screens.';
    account.replaceChildren();
    function option(label,action) {
      const b=document.createElement('button');
      b.className='btn ghost';b.textContent=label;b.onclick=action;
      account.append(b);
    }
    if(upload) {
      const pages=new Set(upload.frames.map(f=>f.pageId)).size, total=upload.total, many=(n,word)=>n+' '+word+(n===1?'':'s');
      plan.textContent=many(total,'screen')+' on '+many(pages,'page')+'. '+(total===1?'Brings it in as an editable screen':'Brings them all in as editable screens')+', with the file’s components, variables and styles.';
      option('Choose frames',()=>run({pick:true}));
      option('Use a link or another file',()=>{el.innerHTML='';paintDialog();});
      return;
    }
    if(linked)option('Choose frames',()=>run({pick:true}));
    option('Use desktop plugin',usePlugin);
    option('Build in React, Vue or Next',()=>go('#/figma-agent'));
  }
  function usePlugin() {
    if(!link)return;
    plugin.hidden=false;token.hidden=true;
    window.location.href=link.desktop;
    plugin.scrollIntoView({block:'nearest'});
  }
  function inspect(id) {
    if(!link || id!==attempt || !url.isConnected)return;
    const picture=document.createElement('div');
    picture.className='cloud-picture';
    picture.textContent='Loading file cover…';
    const caption=document.createElement('div');
    caption.className='small muted';
    const open=document.createElement('a');
    open.href=link.source;open.target='_blank';open.rel='noopener noreferrer';open.textContent='Open in Figma ↗';
    const live=document.createElement('button');
    live.className='btn ghost';
    live.textContent='Interactive preview';
    live.onclick=()=>{
      const frame=document.createElement('iframe');
      frame.title='Figma file preview';frame.src=link.embed;frame.referrerPolicy='no-referrer';
      if(picture.hidden) {
        embed.querySelector('iframe')?.remove();picture.hidden=false;live.textContent='Interactive preview';
      } else {
        picture.hidden=true;picture.before(frame);live.textContent='Show cover';
      }
    };
    caption.append('File cover',live,open);
    embed.replaceChildren(picture,caption);
    embed.hidden=false;
    api('design/cover',{url:link.source}).catch(()=>({})).then(({image})=>{
      if(!image){picture.textContent='No public cover for this file. That doesn’t affect the import.';return;}
      const img=new Image();
      img.alt='Figma file cover';img.src=image;
      img.onerror=()=>{picture.textContent='Preview unavailable. That doesn’t affect the import.';};
      picture.replaceChildren(img);
    });
  }
  url.oninput=()=>{
    const id=++attempt;
    clearTimeout(delay);
    preview=null;
    link=figmaPreview(url.value);
    embed.replaceChildren();
    embed.hidden=plugin.hidden=result.hidden=error.hidden=true;
    controls();
    if(link) {
      name.value=link.name;
      delay=setTimeout(()=>inspect(id),300);
    }
    else if(url.value.trim())delay=setTimeout(()=>showError(Error(figmaLinkProblem(url.value))),600);
  };
  url.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();next.click();}};
  async function connect() {
    const tab=window.open('about:blank','_blank');
    if(!tab)throw Error('Allow pop-ups to connect Figma.');
    tab.opener=null;
    const id=attempt;
    try {
      tab.location=(await api('design/connect',{})).url;
    } catch(e) {tab.close();throw e;}
    // tab.closed can't be trusted once Figma isolates its own tab, so offer a way on instead.
    plan.textContent='Finish signing in to Figma in the other tab. This continues by itself.';
    next.textContent='Continue without signing in';next.disabled=false;waiting=true;
    const deadline=Date.now()+600000;
    try {
      while(url.isConnected && id===attempt && waiting && Date.now()<deadline) {
        await new Promise(resolve=>setTimeout(resolve,1200));
        const status=await api('design/status',{}).catch(()=>({}));
        if(status.connected && waiting){access=status;return true;}
      }
      if(waiting && url.isConnected)throw Error('Figma sign-in timed out. Try again.');
      return false;
    } finally {waiting=false;}
  }
  function display(data) {
    const pages=Map.groupBy(data.frames,f=>f.pageId);
    const focused=data.frames.some(f=>f.picked);
    result.innerHTML=`<label class="field"><span>Project name</span><input id="cloud-name" value="${esc(data.name)}"></label>
      <details class="small"><summary>Inside <span id="cloud-folder"></span></summary>
      <div class="cloud-folders">${S.folders.map(f=>`<button class="btn ghost" data-folder="${esc(f.path)}">${esc(f.display)}</button>`).join('')}</div></details>
      <div class="cloud-list"><label><input type="checkbox" id="cloud-all"><b>Entire file</b><small></small></label>
      ${[...pages.values()].map(group=>`<details ${pages.size===1 || group.some(f=>f.picked)?'open':''}>
        <summary>${esc(group[0].page)} · ${group.length}</summary>
        <label><input type="checkbox" class="cloud-page">Select page</label>
        <div class="frame-grid">${group.map(f=>`<label title="${esc(f.name)}"><input type="checkbox" data-frame="${esc(f.id)}" ${f.nested?'data-nested':''} ${(focused?f.picked:!f.nested)?'checked':''}>
          <span class="frame-preview">${f.png?`<img alt="" src="data:image/png;base64,${f.png}">`:I.grid}</span><span>${esc(f.name)}</span><small>${f.w} × ${f.h}</small></label>`).join('')}</div>
      </details>`).join('')}</div>
      <label ${upload?'hidden':''}><input type="checkbox" id="cloud-connected" checked>Keep connected to Figma</label>
      <label><input type="checkbox" id="cloud-agent">Queue a responsive build for an agent</label>
      <details ${upload?'hidden':''}><summary>Import options</summary>
        <label><input type="checkbox" id="cloud-links" checked>Prototype links between selected screens</label>
        <label><input type="checkbox" id="cloud-tokens" checked>Variable definitions when available</label>
      </details>`;
    const folder=$('#cloud-folder',result);
    folder.textContent=parent;
    for(const b of result.querySelectorAll('[data-folder]'))b.onclick=()=>{
      parent=b.dataset.folder;folder.textContent=b.textContent;b.closest('details').open=false;
    };
    const list=$('.cloud-list',result), all=$('#cloud-all',result);
    const checks=[...list.querySelectorAll('[data-frame]')];
    function update(e) {
      const control=e?.target;
      if(control===all || control?.matches('.cloud-page')) {
        const group=control===all?list:control.closest('details');
        for(const input of group.querySelectorAll('[data-frame]'))input.checked=control.checked && !input.hasAttribute('data-nested');
      }
      for(const box of [all,...list.querySelectorAll('.cloud-page')]) {
        const group=box===all?checks:[...box.closest('details').querySelectorAll('[data-frame]')];
        box.checked=group.every(c=>c.checked!==c.hasAttribute('data-nested')) && group.some(c=>c.checked);
        box.indeterminate=!box.checked && group.some(c=>c.checked);
      }
      $('small',list).textContent=checks.filter(c=>c.checked).length+' selected';
      if(e)controls();
    }
    list.onchange=update;update();
    result.hidden=false;
    if(data.warning)showError(Error(data.warning));
  }
  next.onclick=()=>{if(waiting){waiting=false;next.disabled=true;}else run({});};
  build.onclick=()=>run({agent:true});
  secret.oninput=()=>{error.hidden=true;controls();};
  secret.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();next.click();}};
  /** Families the file uses that this computer can't show. */
  function lacking(families) {
    const pen=document.createElement('canvas').getContext('2d'), mac=/Mac/.test(navigator.platform);
    const wide=font=>{pen.font='72px '+font;return pen.measureText('mmMwLliI0Ogq@').width;};
    return families.filter(f=>f!=='Inter' && !(mac && /^(SF (Pro|Mono)|New York)/.test(f)) &&
      ['monospace','serif'].every(base=>wide(JSON.stringify(f)+', '+base)===wide(base)));
  }
  function opened(created,{agent,note,fonts}) {
    if(url.isConnected)go('#/open/'+created.id+'?'+new URLSearchParams({figma:'new',...(note && {note}),...(fonts?.length && {fonts:fonts.slice(0,6).join(',')}),...(agent && {build:'1'})}));
  }
  // Create project never needs another answer: it imports what the link points at, picks a free
  // name, and falls back to the saved link (saying so in the project) when the layers can't be read.
  async function create(agent) {
    if(upload) {
      next.textContent='Creating project…';
      const created=await api('design/fig-create',{upload:upload.id,parent,name:name.value.trim() || upload.name,agent,unique:true});
      await refresh();
      return opened(created,{agent,note:'file',fonts:lacking(created.fonts || [])});
    }
    const input={url:link.source,parent,name:name.value.trim() || link.name,agent,unique:true};
    let note;
    if(!access)await readAccount();
    if(!access?.connected && !access?.oauth && secret.value.trim()) {
      next.textContent='Connecting Figma…';
      try {access=await api('design/token',{token:secret.value.trim(),url:link.source});}
      catch(e) {e.field=secret;throw e;}
      secret.value='';
    }
    if(!access?.connected && access?.oauth && !await connect() && !url.isConnected)return;
    next.disabled=true;next.textContent='Creating project…';
    if(access?.connected) {
      plan.textContent='Bringing in your screens. Large files can take a minute.';
      try {
        const created=await api('design/create',input);
        if(!url.isConnected)return refresh();
        await refresh();
        return opened(created,{agent,note:created.total>created.imported?'capped':''});
      } catch(e) {
        note=/returned 40[134]/.test(e.message)?'noaccess':/rate limit/.test(e.message)?'limit':'unread';
      }
    }
    if(!url.isConnected)return;
    const created=await api('design/reference',input);
    await refresh();
    opened(created,{agent,note});
  }
  async function run({agent=false,pick=false}) {
    if(busy || !(link || upload) || (preview && !picked()))return;
    busy=next.disabled=build.disabled=url.disabled=secret.disabled=true;error.hidden=true;
    let failed;
    more.hidden=true;
    try {
      if(!preview && !pick)return await create(agent);
      if(!preview && upload) {
        display({...upload,name:name.value.trim() || upload.name});preview=upload;
      } else if(!preview) {
        if(!access.connected && (!await connect() || !url.isConnected))return;
        next.disabled=true;next.textContent='Reading file…';
        plan.textContent='Large files can take a minute.';
        const data=await api('design/preview',{url:link.source});
        if(!url.isConnected)return;
        display(data);preview=data;
        embed.hidden=plugin.hidden=true;embed.replaceChildren();
      } else {
        next.textContent='Creating project…';
        const checked=id=>$('#cloud-'+id,result).checked;
        const ids=[...result.querySelectorAll('[data-frame]:checked')].map(c=>c.dataset.frame);
        const created=upload?await api('design/fig-create',{upload:upload.id,parent,ids,name:$('#cloud-name',result).value,agent:checked('agent'),unique:true}):
          await api('design/create',{url:link.source,parent,ids,version:preview.version,name:$('#cloud-name',result).value,unique:true,
          connected:checked('connected'),all:checked('all'),agent:checked('agent'),tokens:checked('tokens'),links:checked('links')});
        const queued=checked('agent');
        await refresh();
        opened(created,{agent:queued});
      }
    } catch(e){
      // The frames on show no longer match the file: go back a step so one click reads it again.
      if(/Preview (the link )?again/.test(e.message)) {
        preview=null;result.hidden=true;inspect(attempt);
        showError(Error('This file changed in Figma. Create the project, or choose frames again to see the latest.'));
      } else {
        showError(e);
        if(e.field)failed=e.field;
        else if(/project name/.test(e.message))(preview?$('#cloud-name',result):name).focus();
      }
    }
    finally {busy=url.disabled=secret.disabled=false;controls();failed?.focus();}
  }
  // A .fig file goes to the server on this computer only, which reads it and lists its screens.
  async function choose(picked) {
    const id=++attempt;
    clearTimeout(delay);
    error.hidden=true;
    if(!isFig(picked))return showError(Error('Choose a .fig file. In Figma, use File → Save local copy.'));
    url.value='';link=null;preview=null;
    embed.hidden=plugin.hidden=token.hidden=hint.hidden=file.hidden=true;
    $('#cloud-link',el).hidden=true;
    busy=true;reading.hidden=false;reading.textContent='Reading '+picked.name+'…';
    try {
      const res=await fetch('/api/design/fig?'+new URLSearchParams({name:picked.name}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:picked});
      const data=await res.json();
      if(!url.isConnected || id!==attempt)return;
      if(!res.ok)throw Error(data.error || 'Could not read this .fig file.');
      upload=data;name.value=data.name;
    } catch(e) {
      if(!url.isConnected || id!==attempt)return;
      showError(e);
    }
    busy=false;reading.hidden=true;
    controls();
    if(upload)next.focus();
  }
  $('input',file).onchange=e=>{if(e.target.files[0])choose(e.target.files[0]);};
  // Leaving to sign in or copy a link and coming back refreshes the account.
  function returned() {
    if(!url.isConnected)return window.removeEventListener('focus',returned);
    if(!access?.connected && !url.disabled)readAccount();
  }
  window.addEventListener('focus',returned);
  if(chosenFig) { const picked=chosenFig; chosenFig=null; readAccount(); return void choose(picked); }
  if(!pastedFigma)readAccount();
  if(pastedFigma) {
    url.value=pastedFigma;pastedFigma='';
    url.oninput();
    next.focus();
    // Nothing else is missing but the token: put the cursor there.
    readAccount().then(()=>{if(document.activeElement===next && !token.hidden)secret.focus();});
  } else url.focus();
}

// Drop a .fig file anywhere on Home to start a project from it.
const carriesFile = (e) => !dragging && [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragover', (e) => { if (carriesFile(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
document.addEventListener('drop', (e) => {
  if (!carriesFile(e)) return;
  e.preventDefault();
  const file = [...e.dataTransfer.files].find(isFig);
  if (file) takeFig(file);
  else toast('Drop a .fig file to start a project from it.');
});
