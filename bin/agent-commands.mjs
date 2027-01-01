import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { applyOps, readStore, placeOf, hashOf, taskFor, isSent, TASK_LABEL } from '../host/comments-core.js';
import { isSignoff, signoffReport, summaryText, SIGNOFF_LABEL } from '../host/signoff-core.js';
import { c, MANIFEST, COMMENTS, screenIds, readManifest, readComments, writeComments, tweakDefaults } from './cli-common.mjs';

// ---------- comments: list them, merge files sent back from shared copies ----------
async function commentsCmd(args) {
  if (args._[1] === 'pull') {
    const dir = path.resolve(args.dir || args._[2] || '.');
    const { readPublished, syncComments } = await import('./publish.mjs');
    const rec = await readPublished(dir);
    if (!Object.values(rec.sites || {}).some((x) => x.live)) { console.log(c.dim('Nothing published with saved comments yet (flowstage publish --to cloudflare|netlify|vercel).')); return; }
    const n = await syncComments(dir, { readComments, writeComments });
    console.log(`${c.green('✓')} ${n} change${n === 1 ? '' : 's'} into ${path.join(dir, COMMENTS)}`);
    return;
  }
  if (args._[1] === 'import') {
    const dir = path.resolve(args.dir || '.');
    const files = args._.slice(2);
    if (!files.length) throw new Error('flowstage comments import <file.json …> [--dir project]');
    if (!fs.existsSync(path.join(dir, MANIFEST))) throw new Error(`No ${MANIFEST} in ${dir} (use --dir).`);
    const store = await readComments(dir);
    let changed = 0, ops = 0;
    for (const f of files) {
      const o = JSON.parse(await fsp.readFile(path.resolve(f), 'utf8'));
      if (o.flowstage !== 'comments' || !Array.isArray(o.ops)) throw new Error(`${f} is not a Flowstage comments file`);
      ops += o.ops.length;
      const n = applyOps(store, o.ops);
      changed += n;
      console.log(`${c.green('  merge ')}${path.basename(f)}${o.author ? c.dim(` from ${o.author}`) : ''}: ${n} of ${o.ops.length} change${o.ops.length === 1 ? '' : 's'} new`);
    }
    if (changed) await writeComments(dir, store);
    console.log(`${c.green('✓')} ${changed} change${changed === 1 ? '' : 's'} into ${path.join(dir, COMMENTS)}${ops - changed ? c.dim(` (${ops - changed} already there)`) : ''}`);
    return;
  }
  const dir = path.resolve(args._[1] || '.');
  const store = await readComments(dir);
  // Sign-off records (review status) are comments too; flowstage status lists them. A "changes requested" sent to the agent is in flowstage tasks.
  const nSign = store.comments.filter(isSignoff).length;
  const list = store.comments.filter((x) => !isSignoff(x) && (args.all || !x.resolved));
  if (args.json) { console.log(JSON.stringify({ ...store, comments: list }, null, 2)); return; }
  const m = await readManifest(dir).catch(() => ({}));
  if (!list.length) { console.log(c.dim(store.comments.length - nSign ? 'No open comments (--all shows resolved ones).' : `No comments yet (${COMMENTS}).`) + (nSign ? c.dim(` ${nSign} review status change${nSign === 1 ? '' : 's'}: flowstage status.`) : '')); return; }
  for (const x of list) {
    const a = x.anchor || {};
    const n = store.comments.indexOf(x) + 1;
    console.log(`${c.bold('#' + n)} ${x.resolved ? c.green('resolved') : c.yellow('open')}${x.task ? c.magenta(` ✦ ${x.resolved ? 'accepted' : TASK_LABEL[x.task.status]}`) : ''}  ${placeOf(a, m)}  ${c.dim(`${a.screen ? 'screen ' + a.screen + ' · ' : ''}${a.path ? 'path ' + a.path + ' · ' : ''}${a.surface ? 'app ' + a.surface + ' · ' : ''}${a.scope === 'flow' ? 'the whole flow' : a.scope === 'step' ? 'the whole step' : a.target ? 'on ' + a.target : `at ${a.x},${a.y}`}${a.flow && a.scope !== 'flow' ? ' · step ' + (a.step || 0) : ''}${x.device ? ' on ' + x.device : ''}${x.theme ? ' · ' + x.theme : ''}`)}`);
    console.log(`   ${c.cyan(x.author || 'Someone')}: ${x.text.replace(/\n/g, '\n   ')}`);
    for (const r of x.replies || []) console.log(`   ${c.dim('↳')} ${c.cyan(r.author || 'Someone')}: ${r.text.replace(/\n/g, '\n     ')}`);
    console.log(c.dim(`   id ${x.id}`));
  }
  if (nSign) console.log(c.dim(`\n${nSign} review status change${nSign === 1 ? '' : 's'} not listed here: flowstage status`));
}

// ---------- review status: sign-off per screen and flow (host/signoff-core.js) ----------
/** Every screen and flow with its review status, who set it and when, and whether an approval went stale. */
async function statusCmd(args) {
  const dir = projectDir(args, 1);
  if (!fs.existsSync(path.join(dir, MANIFEST))) throw new Error(`No ${MANIFEST} in ${dir}.`);
  const m = await readManifest(dir);
  const store = await readComments(dir);
  const r = signoffReport(store, m);
  const number = (rec) => (rec ? store.comments.indexOf(rec) + 1 : null);
  const out = (x) => ({ id: x.id, title: x.title, status: x.status, shown: x.shown, changedSinceApproved: x.stale, by: x.by, at: x.at, note: x.note || null,
    task: x.record?.task ? { number: number(x.record), status: x.record.resolved ? 'accepted' : x.record.task.status, sent: !!x.record.task.sent } : null,
    history: x.history.map((h) => ({ number: number(h), status: h.signoff.status, by: h.author || null, at: h.created, note: h.text || null, hash: h.signoff.hash })) });
  if (args.json) { console.log(JSON.stringify({ project: m.name || null, counts: r.counts, screens: r.screens.map(out), flows: r.flows.map(out) }, null, 2)); return; }
  const tone = { approved: c.green, stale: c.yellow, review: c.cyan, changes: c.red, draft: c.dim };
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }; // local time, 2026-01-31 14:05
  const block = (label, rows, counts) => {
    console.log(`${c.bold(label)}  ${c.dim(summaryText(counts))}`);
    if (!rows.length) console.log(c.dim('  none in flowstage.json'));
    const w = Math.min(28, Math.max(...rows.map((x) => String(x.title).length), 4)), wi = Math.min(20, Math.max(...rows.map((x) => x.id.length), 2));
    for (const x of rows) {
      const st = (tone[x.shown] || ((s) => s))(SIGNOFF_LABEL[x.shown].padEnd(22));
      const who = x.record ? c.dim(`${x.stale ? 'approved by ' : ''}${x.by || 'Someone'} · ${when(x.at)}`) : '';
      const task = x.record?.task ? c.magenta(` ✦ task #${number(x.record)} ${x.record.resolved ? 'accepted' : TASK_LABEL[x.record.task.status]}`) : '';
      console.log(`  ${st} ${String(x.title).slice(0, w).padEnd(w)}  ${c.dim(x.id.padEnd(wi))}  ${who}${task}`);
      if (x.note && x.status !== 'draft') console.log(`  ${' '.repeat(22)} ${c.dim('“')}${x.note.replace(/\n/g, ' ').slice(0, 140)}${c.dim('”')}`);
    }
  };
  console.log(c.dim(`${m.name || path.basename(dir)} · review status from ${COMMENTS}`));
  block('Screens', r.screens, r.counts.screens);
  block('Flows', r.flows, r.counts.flows);
  if (r.screens.concat(r.flows).some((x) => x.stale)) console.log(c.dim('\n"Changed since approved": its entry in flowstage.json changed after the approval (the app\'s own code is not checked).'));
}

// ---------- agents: join the room like a person (who, go, point, comment, reply, resolve, watch) ----------
// They talk to the running dev server (found through .flowstage/server.json, or --url / --port) and show up
// with an avatar and a cursor; people can follow them. Comments fall back to comments.json when no server runs.

async function serverFor(dir, args, { required = true } = {}) {
  const tries = [];
  const asked = args.url ? String(args.url).replace(/\/$/, '') : args.port ? `http://localhost:${args.port}` : null;
  if (asked) tries.push(asked);
  else {
    try { tries.push(JSON.parse(fs.readFileSync(path.join(dir, '.flowstage', 'server.json'), 'utf8')).url); } catch {}
    tries.push('http://localhost:4400');
  }
  for (const u of [...new Set(tries)]) {
    try {
      const r = await fetch(u + '/__fs/session', { signal: AbortSignal.timeout(1500) });
      if (!r.ok) continue;
      // A guessed server must be serving this project, not another one that happens to be on the port.
      const o = await r.json().catch(() => ({}));
      if (u !== asked && o.dir && path.resolve(o.dir) !== path.resolve(dir)) continue;
      return u;
    } catch {}
  }
  if (required) throw new Error(`No Flowstage dev server for ${dir}. Start it: flowstage dev ${path.relative(process.cwd(), dir) || '.'}  (or pass --url / --port)`);
  return null;
}

/** The name an agent shows as: --as, FLOWSTAGE_AGENT_NAME, or the harness it runs in. */
const agentName = (args) => (typeof args.as === 'string' && args.as.trim()) || process.env.FLOWSTAGE_AGENT_NAME
  || (process.env.CLAUDECODE ? 'Claude' : Object.keys(process.env).some((k) => k.startsWith('CODEX_')) ? 'Codex' : process.env.OPENCODE ? 'OpenCode' : 'Agent');
const agentId = (args) => 'agent-' + agentName(args).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const AGENT_COLOR = '#6e56cf';
/** "#/flow/x?step=3" -> "flow/x" (the host's view key). */
function hashView(hash) {
  const [p] = String(hash || '').replace(/^#\/?/, '').split('?');
  const parts = p.split('/').filter(Boolean);
  const name = ['prototype', 'canvas', 'flow'].includes(parts[0]) ? parts[0] : 'prototype';
  return `${name}/${parts.slice(1).join('/')}`;
}
async function presence(url, args, body) {
  const r = await fetch(url + '/__fs/presence', { method: 'POST', body: JSON.stringify({ id: agentId(args), name: agentName(args), color: AGENT_COLOR, kind: 'agent', ...body }) });
  if (!r.ok) throw new Error(`presence failed (${r.status})`);
}
async function roster(url) { return (await fetch(url + '/__fs/presence')).json(); }
const projectDir = (args, i = 1) => path.resolve(args.dir || (args._[i] && fs.existsSync(path.join(args._[i], MANIFEST)) ? args._[i] : '.'));

/** The names on a screen an agent can point at or pin to (data-fs elements and registered targets), from a headless picture. */
async function targetsCmd(args) {
  const { createShooter } = await import('./shots.mjs');
  const { findChrome, BROWSER_NAMES } = await import('./browsers.mjs');
  const dir = projectDir(args, 99);
  const id = args._[1];
  const m = await readManifest(dir);
  const sc = (m.screens || []).find((x) => x.id === id);
  if (!sc) throw new Error(`flowstage targets <screen>  (screens: ${(m.screens || []).map((x) => x.id).join(', ')})`);
  const chrome = findChrome();
  if (!chrome) throw new Error(`flowstage targets needs ${BROWSER_NAMES}; run flowstage setup-browser or set CHROME_PATH.`);
  const url = await serverFor(dir, args);
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-targets-'));
  const shooter = createShooter({ chrome, hostUrl: () => url, cacheDir: tmp, concurrency: 1 });
  try {
    const file = await shooter.get(sc, args.theme || (m.themes || ['light'])[0], tweakDefaults(m));
    const info = JSON.parse(await fsp.readFile(file.replace(/\.png$/, '.json'), 'utf8'));
    if (!info.targets) throw new Error('No targets: the app has no bridge, or an old copy of flowstage-bridge.js (copy the new one in).');
    if (args.json) { console.log(JSON.stringify(info.targets, null, 2)); return; }
    console.log(c.dim(`${sc.title || sc.id} · ${info.targets.length} names · device px of the screen`));
    for (const t of info.targets) console.log(`  ${c.bold(t.name.padEnd(22))} ${c.dim(`${t.x},${t.y}`.padEnd(10))} ${t.text}`);
    console.log(c.dim('\nAlso works: "text=Place order" (by its text), any CSS selector, or x,y.'));
  } finally { shooter.stop(); fs.rm(tmp, { recursive: true, force: true }, () => {}); }
}

/** Who is here, where they are, what their cursor is over. */
async function whoCmd(args) {
  const dir = projectDir(args);
  const url = await serverFor(dir, args);
  const list = await roster(url);
  if (args.json) { console.log(JSON.stringify(list.map(({ seen, ...p }) => ({ ...p, idleSeconds: Math.round((Date.now() - seen) / 1000) })), null, 2)); return; }
  if (!list.length) { console.log(c.dim('Nobody has the workspace open (people appear once they move the mouse).')); return; }
  for (const p of list) {
    const cur = p.cursor ? (p.cursor.at ? `pointing at ${p.cursor.at}${p.cursor.target ? ' › ' + p.cursor.target : ''}` : `cursor on ${p.cursor.key} at ${Math.round(p.cursor.x)},${Math.round(p.cursor.y)}`) : 'no cursor';
    console.log(`${c.bold(p.name)}${p.kind === 'agent' ? c.dim(' (agent)') : p.guest ? c.dim(' (guest)') : ''}  ${c.cyan(p.hash || '#/')}  ${c.dim(cur)}${p.following ? c.dim(` · following ${(list.find((x) => x.id === p.following) || {}).name || p.following}`) : ''}`);
  }
  console.log(c.dim(`\nSee what someone sees: flowstage shot '${url}/<their hash>'`));
}

/** Go somewhere; anyone following the agent goes too. */
async function goCmd(args) {
  const hash = args._.find((x, i) => i > 0 && x.startsWith('#'));
  if (!hash) throw new Error("flowstage go '#/flow/<id>?step=3' [--as Claude]");
  const dir = projectDir(args, 2);
  const url = await serverFor(dir, args);
  await presence(url, args, { hash, view: hashView(hash), cursor: null, state: null });
  console.log(`${c.green('✓')} ${agentName(args)} is on ${hash}`);
}

/** Point at an element (data-fs target) or x,y on a screen or app, with an optional caption. */
async function pointCmd(args) {
  const [, at, where, ...say] = args._;
  if (!at) throw new Error('flowstage point <screen|app> [<target>|x,y] ["caption"] [--as Claude]   (flowstage point --clear hides the cursor)');
  const dir = projectDir(args, 99);
  const url = await serverFor(dir, args);
  const me = (await roster(url)).find((p) => p.id === agentId(args));
  if (args.clear || at === '--clear') { await presence(url, args, { cursor: null }); console.log(c.green('✓') + ' cursor hidden'); return; }
  const hash = me?.hash || '#/canvas';
  const xy = where && /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(where) ? where.split(',').map(Number) : null;
  const cursor = { view: hashView(hash), at, target: xy ? undefined : where || undefined, x: xy ? xy[0] : undefined, y: xy ? xy[1] : undefined, say: say.join(' ') || undefined };
  await presence(url, args, { hash, view: hashView(hash), cursor });
  console.log(`${c.green('✓')} ${agentName(args)} points at ${at}${where ? ' › ' + where : ''} on ${hash}${me ? '' : c.dim(' (go somewhere first to choose the tab; using the canvas)')}`);
}

/** Comment ops through the server (live for everyone), or straight into comments.json when none runs. */
export async function sendOps(dir, args, ops) {
  const url = await serverFor(dir, args, { required: false });
  if (url) {
    const r = await (await fetch(url + '/__fs/comments', { method: 'POST', body: JSON.stringify({ ops }) })).json();
    if (!r.ok) throw new Error(r.error);
    return readStore(r.store);
  }
  const store = await readComments(dir);
  applyOps(store, ops);
  await writeComments(dir, store);
  return store;
}
async function findComment(dir, ref) {
  const store = await readComments(dir);
  const c0 = /^#?\d+$/.test(ref || '') ? store.comments[Number(String(ref).replace('#', '')) - 1] : store.comments.find((x) => x.id === ref);
  if (!c0) throw new Error(`No comment ${ref} (flowstage comments lists them, #number or id)`);
  return c0;
}
const newOpId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** Leave a comment pinned to an element (or x,y) of a screen, or of a flow step. */
async function commentCmd(args) {
  const dir = projectDir(args, 99);
  const pos = args._.slice(1);
  let anchor, text;
  if (args.flow && pos.length === 1) {
    // Just the text: a note on step n as a whole (--step), or on the whole flow.
    const m = await readManifest(dir);
    if (!(m.flows || []).some((f) => f.id === args.flow)) throw new Error(`No flow "${args.flow}" in ${MANIFEST}.`);
    text = pos[0];
    anchor = args.step != null ? { view: 'flow', flow: args.flow, step: Number(args.step), scope: 'step' } : { view: 'flow', flow: args.flow, scope: 'flow' };
  } else if (args.flow) {
    const [where, ...t] = pos; text = t.join(' ');
    anchor = { view: 'flow', flow: args.flow, step: Number(args.step || 0), surface: typeof args.on === 'string' ? args.on : undefined };
    const xy = /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(where || '') ? where.split(',').map(Number) : null;
    if (xy) { anchor.x = xy[0]; anchor.y = xy[1]; } else anchor.target = where;
  } else {
    const [screen, where, ...t] = pos; text = t.join(' ');
    const m = await readManifest(dir);
    if (!(m.screens || []).some((x) => x.id === screen)) throw new Error(`No screen "${screen}" in ${MANIFEST}. flowstage comment <screen> <target|x,y> "text"  or  --flow <id> --step <n> [--on <app>] <target|x,y> "text"`);
    anchor = { view: 'canvas', screen };
    const xy = /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(where || '') ? where.split(',').map(Number) : null;
    if (xy) { anchor.x = xy[0]; anchor.y = xy[1]; } else anchor.target = where;
  }
  if (!text || (!anchor.scope && !anchor.target && anchor.x == null)) throw new Error('flowstage comment <screen> <target|x,y> "text"  (or --flow <id> --step <n> [--on <app>] <target|x,y> "text")');
  const comment = { id: newOpId('c'), anchor, text, author: agentName(args), kind: 'agent', created: new Date().toISOString() };
  const store = await sendOps(dir, args, [{ op: 'add', comment }]);
  console.log(`${c.green('✓')} #${store.comments.findIndex((x) => x.id === comment.id) + 1} ${placeOf(anchor, await readManifest(dir))} ${c.dim(comment.id)}`);
}
async function replyCmd(args) {
  const dir = projectDir(args, 99);
  const [, ref, ...t] = args._;
  if (!ref || !t.length) throw new Error('flowstage reply <#n|id> "text" [--as Claude]');
  const c0 = await findComment(dir, ref);
  await sendOps(dir, args, [{ op: 'reply', parent: c0.id, reply: { id: newOpId('r'), text: t.join(' '), author: agentName(args), kind: 'agent', created: new Date().toISOString() } }]);
  console.log(`${c.green('✓')} replied to ${ref}`);
}
async function resolveCmd(args) {
  const dir = projectDir(args, 99);
  const [, ref] = args._;
  if (!ref) throw new Error('flowstage resolve <#n|id> [--reopen]');
  const c0 = await findComment(dir, ref);
  await sendOps(dir, args, [{ op: 'resolve', id: c0.id, resolved: !args.reopen, by: agentName(args), at: new Date().toISOString() }]);
  console.log(`${c.green('✓')} ${args.reopen ? 'reopened' : 'resolved'} ${ref}`);
}

// ---------- tasks: comments people left for the agent ("make this orange") ----------
const OPEN_TASK = (x) => x.task && !x.resolved && x.task.status !== 'done';
function describeContext(x) {
  const k = x.context;
  if (!k) return [];
  const lines = [];
  if (k.kind === 'design-lint') return [['lint', 'Recheck the listed findings in the Lint sidebar']];
  if (k.kind === 'flow') return [['flow', `the whole flow “${k.flow}”: ${k.steps.join(' · ')}`]];
  if (k.kind === 'signoff') {
    // "Changes requested" in a review: the note is the brief; it may be about the app (the screen's code) or its manifest entry.
    lines.push(['review', c.yellow(`Changes requested on the ${k.of} “${k.title || k.id}” (${k.of} id ${k.id}). The note above says what; then they review it again.`)]);
    if (k.of === 'screen' && k.entry) lines.push(['screen', `path ${k.entry.path ?? '?'}${k.entry.device ? ' · ' + k.entry.device : ''}${k.entry.tweaks ? ' · tweaks ' + JSON.stringify(k.entry.tweaks) : ''}`]);
    if (k.of === 'flow' && k.entry?.steps) lines.push(['steps', k.entry.steps.map((st, i) => `${i + 1}. ${st.title || '(untitled)'}`).join(' · ')]);
    return lines;
  }
  if (k.kind === 'design' || k.kind === 'edits') {
    // Made in Design mode: a preview the person tuned over the app. Write each change into the code the app is built with.
    lines.push(['design', c.yellow('Design changes, a preview not in the code yet. Write them into the source in its own language and styling') + c.dim(' (var(--x) = use that token; text = the copy)')]);
    for (const e of k.edits || []) {
      lines.push(['layer', `${e.layer && e.layer !== e.element ? e.layer + c.dim('  ') : ''}${e.element}${e.target ? `  [data-fs="${e.target}"]` : ''}${e.within?.length ? c.dim('  in ' + e.within.join(' › ')) : ''}${e.place ? c.dim('  · ' + e.place) : ''}`]);
      if (e.variant != null) lines.push(['variant', `Variant ${e.variant}${e.screen ? ' · ' + e.screen : ''}`]);
      lines.push(['selector', e.selector]);
      if (e.source) lines.push(['source', `${e.source.framework}${e.source.components?.length ? ' · ' + e.source.components.map((n) => `<${n}>`).join(' in ') : ''}${e.source.file ? ' · ' + e.source.file : ''}`]);
      for (const x of e.changes || []) lines.push(['  change', `${x.prop}: ${c.dim(String(x.from))} → ${c.bold(String(x.to))}${x.token ? c.dim(`  (token ${x.token})`) : ''}`]);
    }
    return lines;
  }
  if (k.kind === 'components') {
    if (k.request === 'gallery') lines.push(['components', 'Add a components gallery route to the app and configure it in flowstage.json. See docs/manifest.md#components.']);
    if (k.request === 'from-screens') lines.push(['components', c.yellow('Make reusable components from the screens already in this project. Extract repeated UI into the app’s own components, add a gallery route where each opens by name, set components.gallery and components.names, then run flowstage check.')]);
    if (k.request === 'from-files') {
      lines.push(['components', c.yellow('Add the uploaded component files to the app and a components gallery. Keep the app’s own idioms, make each component open by name, set components.gallery and components.names, then run flowstage check.')]);
      if (k.files?.length) lines.push(['files', k.files.join(' · ')]);
    }
    return lines;
  }
  if (k.kind === 'docs') {
    if (k.request === 'from-screens') lines.push(['docs', c.yellow('Write short Markdown docs under docs/ from the screens already in this project: the tokens, components and patterns they share. Base them on the real screens and code, then run flowstage check.')]);
    return lines;
  }
  if (k.kind === 'a11y') {
    lines.push(['a11y', c.yellow('Accessibility fixes. Keep the look: use existing colour tokens, grow hit areas with padding rather than bigger icons, and prefer visible labels over aria-label. Re-run `flowstage a11y --screen ' + (k.screen || '<id>') + '` before marking done.')]);
    return lines;
  }
  if (k.kind === 'tokens') {
    if (k.figmaSync) {
      lines.push(['figma', c.yellow(`Sync the design tokens from Figma${k.figmaFile ? ` (file ${k.figmaFile})` : ''} with the Figma MCP tool get_variable_defs.`)]);
      if (k.output) lines.push(['write', `a W3C DTCG token file at ${k.output}`]);
      lines.push(['check', 'flowstage check, then look at the Tokens page']);
      return lines;
    }
    if (k.figmaDrift) {
      lines.push(['figma', c.yellow('Figma drift on the Tokens page. Bring the code tokens in line with Figma, or say which side is right where you can not tell.')]);
      if (k.file) lines.push(['figma file', k.file]);
      lines.push(['check', 'flowstage tokens --live, then flowstage check']);
      return lines;
    }
    if (Array.isArray(k.findings)) return [['check', 'flowstage tokens lint, then flowstage check']];
    if (k.convert) {
      lines.push(['tokens', c.yellow('Convert the uploaded token source files into a W3C DTCG token file under tokens/, keeping aliases. Set tokens.files when needed, then run flowstage tokens --live and flowstage check.')]);
      if (k.files?.length) lines.push(['files', k.files.join(' · ')]);
      return lines;
    }
    if (k.fromScreens) {
      lines.push(['tokens', c.yellow('Make the design tokens from the screens already in this project. Read the app’s CSS and the screens in flowstage.json, write a W3C DTCG token file under tokens/ for colour, typography, spacing, radii, shadows and motion, point tokens.files at it, then run flowstage tokens --live and flowstage check.')]);
      return lines;
    }
    // Suggested on the Tokens page: make each change in the token source files (or the CSS, for code-only tokens).
    lines.push(['tokens', c.yellow('Token changes suggested on the Tokens page. Make them in the token source files, in their own format; keep aliases as aliases.')]);
    if (k.files?.length) lines.push(['files', k.files.join(' · ')]);
    lines.push(['check', 'flowstage tokens --live, then flowstage check']);
    return lines;
  }
  if (k.kind === 'tweak') {
    // A tweak request (Tweaks panel or Design mode): the text above is the whole brief; this is the gist.
    lines.push(['tweak', c.yellow(k.request === 'suggest' ? 'Suggest tweaks: reply with a list, add nothing yet' : `Add a tweak${k.key ? ` (suggested key ${k.key})` : ''}${k.type && k.type !== 'auto' ? `, type ${k.type}` : ''}${k.group ? `, group ${k.group}` : ''}`)]);
    if (k.tag || k.target) lines.push(['element', `<${k.tag || '?'}>${k.text ? ` “${String(k.text).slice(0, 70)}”` : ''}${k.target ? `  [data-fs="${k.target}"]` : ''}${k.within?.length ? c.dim('  in ' + k.within.join(' › ')) : ''}`]);
    if (k.selector) lines.push(['selector', k.selector]);
    if (k.source) lines.push(['source', `${k.source.framework}${k.source.components?.length ? ' · ' + k.source.components.map((n) => `<${n}>`).join(' in ') : ''}${k.source.file ? ' · ' + k.source.file : ''}`]);
    return lines;
  }
  if (k.kind === 'step') {
    lines.push(['step', `${k.step}. ${k.title || '(untitled)'}${k.who ? c.dim(' · ' + k.who) : ''}${k.on ? c.dim(' on ' + k.on) : ''}`]);
    if (k.say) lines.push(['caption', k.say]);
    if (k.actions?.length) lines.push(['does', k.actions.map((a) => JSON.stringify(a)).join(' then ')]);
    return lines;
  }
  const label = k.target ? `[data-fs="${k.target}"]` : k.id ? '#' + k.id : '';
  lines.push(['element', `<${k.tag}>${k.text ? ` “${k.text.slice(0, 70)}”` : ''}${label ? '  ' + label : ''}${k.within?.length ? c.dim('  in ' + k.within.join(' › ')) : ''}`]);
  if (k.selector) lines.push(['selector', k.selector]);
  if (k.styles && Object.keys(k.styles).length) lines.push(['styles', Object.entries(k.styles).map(([a, b]) => `${a.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase())}: ${b}`).join(' · ')]);
  if (k.source) lines.push(['source', `${k.source.framework}${k.source.components?.length ? ' · ' + k.source.components.map((n) => `<${n}>`).join(' in ') : ''}${k.source.file ? ' · ' + k.source.file : ''}`]);
  if (k.rect) lines.push(['box', `${Math.round(k.rect.x)},${Math.round(k.rect.y)} ${Math.round(k.rect.w)}×${Math.round(k.rect.h)} device px${k.path ? ' · app at ' + k.path : ''}`]);
  return lines;
}

/** The agent's to-do list: comments addressed to it, with what was under each pin. */
async function tasksCmd(args) {
  const dir = projectDir(args, 1);
  const store = await readComments(dir);
  const m = await readManifest(dir).catch(() => ({}));
  const me = args.mine ? agentName(args) : null;
  const list = store.comments.filter((x) => taskFor(x, me) && (args.all || OPEN_TASK(x)));
  // Tasks on a branch-backed iteration page (B5) are edited in that branch's folder, not here.
  const branchOf = new Map();
  const { readBoard } = await import('./board.mjs');
  const { createBranches } = await import('./branches.mjs');
  const board = readBoard(dir, screenIds(m)).board;
  const api = createBranches({ dir, getManifest: () => m });
  for (const pg of board?.pages || []) {
    if (!pg.branch?.slug || !list.some((x) => x.anchor?.page === pg.id)) continue;
    const st = await api.status(pg.branch.slug).catch(() => null);
    if (st && !st.missing) branchOf.set(pg.id, { branch: st.branch, worktree: st.path, project: st.project });
  }
  if (args.json) {
    console.log(JSON.stringify(list.map((x) => ({ number: store.comments.indexOf(x) + 1, place: placeOf(x.anchor, m), hash: hashOf(x.anchor), ...(branchOf.has(x.anchor?.page) && { branch: branchOf.get(x.anchor.page) }), ...x })), null, 2));
    return;
  }
  if (!list.length) {
    const done = store.comments.filter((x) => x.task && x.task.status === 'done' && !x.resolved).length;
    console.log(c.dim(`No tasks for the agent${done ? ` (${done} done, waiting for review)` : ''}. People make one with “Send to agent” on a comment, or by starting it with @agent.`));
    return;
  }
  printTasks(store, list, m, branchOf);
}

const plain = (s) => s.replace(/\x1b\[\d+m/g, '');
/** One task in plain text, for an agent that is given just this one (bin/chat.mjs). */
export function taskBrief(x, m) {
  const on = x.anchor?.target || (x.anchor?.x != null && !x.anchor.whole && !x.context ? `${x.anchor.x},${x.anchor.y}` : '');
  return [`Where: ${placeOf(x.anchor, m)}${on ? ` (at ${on})` : ''}${x.anchor?.screen ? ` · screen id ${x.anchor.screen}` : ''}`,
    ...(x.device ? [`Seen on: ${x.device}${x.theme ? `, ${x.theme} theme` : ''}`] : []),
    ...(x.tweaks && Object.keys(x.tweaks).length ? [`Tweaks: ${JSON.stringify(x.tweaks)}`] : []),
    ...describeContext(x).map(([k, v]) => plain(`${k.trim()}: ${v}`)), `To see it: flowstage shot '${hashOf(x.anchor)}' --out .flowstage/shot.png`].join('\n');
}

/** The tasks, one block each: where, who said what, what is under the pin, how to see it. */
function printTasks(store, list, m, branchOf = new Map()) {
  for (const x of list) {
    const n = store.comments.indexOf(x) + 1;
    const st = x.resolved ? 'accepted' : isSent(x) ? 'sent' : x.task.status;
    const tone = st === 'question' ? c.yellow : st === 'done' || st === 'accepted' ? c.green : c.magenta;
    console.log(`${c.bold('#' + n)} ${tone('✦ ' + (st === 'sent' ? 'Sent · to do' : TASK_LABEL[st] || st))}  ${placeOf(x.anchor, m)}${x.task.to !== 'agent' ? c.dim(' · for ' + x.task.to) : ''}${x.device ? c.dim(` · ${x.device}${x.theme ? ' · ' + x.theme : ''}`) : ''}`);
    console.log(`   ${c.cyan(x.author || 'Someone')}: ${x.text.replace(/\n/g, '\n   ')}`);
    for (const r of x.replies || []) console.log(`   ${c.dim('↳')} ${c.cyan(r.author || 'Someone')}: ${r.text.replace(/\n/g, '\n     ')}`);
    const br = branchOf.get(x.anchor?.page);
    if (br) console.log(`   ${c.dim('edit in'.padEnd(8))} ${c.yellow(br.project)} ${c.dim(`(branch ${br.branch}: commit there; this page shows it)`)}`);
    for (const [k, v] of describeContext(x)) console.log(`   ${c.dim(k.padEnd(8))} ${v}`);
    if (!x.context && !x.anchor.scope && !x.anchor.whole) console.log(`   ${c.dim('at'.padEnd(8))} ${x.anchor.target ? 'on ' + x.anchor.target : `${x.anchor.x},${x.anchor.y}`} ${c.dim('(no element info: the app had no bridge, or a picture)')}`);
    if (x.tweaks && Object.keys(x.tweaks).length) console.log(`   ${c.dim('tweaks'.padEnd(8))} ${Object.entries(x.tweaks).map(([a, b]) => `${a}=${JSON.stringify(b)}`).join(' ')}`);
    console.log(`   ${c.dim('see'.padEnd(8))} flowstage shot '${hashOf(x.anchor)}' --out <scratch>/task-${n}.png`);
    console.log(c.dim(`   id ${x.id}`));
  }
  console.log(c.dim(`\nFor each: flowstage task start #n → change the code → check it → flowstage task done #n "what changed"   (unclear? flowstage task ask #n "question")`));
}

/**
 * Wait for the person to press "Send to agent" in the browser, then print what they sent and exit.
 * An agent runs this in the background: its exit is the wake-up call. Already sent and not started: returns now.
 * While it waits, people see the agent as listening, so Send says "sent" rather than "tell your agent".
 */
async function waitCmd(args) {
  const dir = projectDir(args);
  const url = await serverFor(dir, args);
  const m = await readManifest(dir).catch(() => ({}));
  const me = args.mine ? agentName(args) : null;
  const load = async () => readStore((await (await fetch(url + '/__fs/comments', { cache: 'no-store' })).json()).store);
  const ready = (st) => st.comments.filter((x) => isSent(x) && taskFor(x, me));
  const finish = async (st, list) => {
    await presence(url, args, { listening: false }).catch(() => {});
    if (args.json) console.log(JSON.stringify(list.map((x) => ({ number: st.comments.indexOf(x) + 1, place: placeOf(x.anchor, m), hash: hashOf(x.anchor), ...x })), null, 2));
    else {
      console.log(`${c.magenta('✦')} ${list.length} sent to you${list.length > 1 ? ', oldest first' : ''}:\n`);
      printTasks(st, list, m);
      console.log(c.dim(`\nWhen they're done (or asked about): run flowstage wait again to keep listening.`));
    }
    process.exit(0);
  };
  let st = await load();
  if (ready(st).length) return finish(st, ready(st));
  await presence(url, args, { listening: true, cursor: null });
  const beat = setInterval(() => presence(url, args, { listening: true }).catch(() => {}), 60000);
  const stop = () => { clearInterval(beat); presence(url, args, { listening: false }).catch(() => {}).finally(() => process.exit(130)); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const mins = Number(args.timeout) || 0;
  if (mins > 0) setTimeout(async () => { clearInterval(beat); await presence(url, args, { listening: false }).catch(() => {}); console.log(c.dim(`Nothing sent in ${mins} min.`)); process.exit(2); }, mins * 60000);
  if (!args.json) console.log(c.dim(`listening on ${url} as ${agentName(args)}: waiting for “Send to agent”…`));
  const res = await fetch(url + '/__fs/events');
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!/^event: comments$/m.test(block)) continue;
      st = await load().catch(() => st);
      const list = ready(st);
      if (list.length) { clearInterval(beat); return finish(st, list); }
    }
  }
  throw new Error('The dev server went away while waiting.');
}

/** Move a task along: start (people see the agent on it), ask (a question back), done (with what changed), reopen. */
async function taskCmd(args) {
  const dir = projectDir(args, 99);
  const [, verb, ref, ...t] = args._;
  const verbs = { start: 'working', ask: 'question', done: 'done', reopen: 'open' };
  if (!verbs[verb] || !ref) throw new Error('flowstage task start|ask|done|reopen <#n|id> ["text"]   (ask and done need the text)');
  const text = t.join(' ').trim();
  if ((verb === 'ask' || verb === 'done') && !text) throw new Error(verb === 'ask' ? 'flowstage task ask <#n> "your question"' : 'flowstage task done <#n> "what you changed"');
  const c0 = await findComment(dir, ref);
  const at = new Date().toISOString(), by = agentName(args);
  const ops = [];
  if (text) ops.push({ op: 'reply', parent: c0.id, reply: { id: newOpId('r'), text, author: by, kind: 'agent', ...(c0.task && verb !== 'start' && verb !== 'reopen' && { says: verbs[verb] }), created: at } });
  if (c0.task) ops.push({ op: 'task', id: c0.id, status: verbs[verb], by, at });
  else if (verb === 'done') ops.push({ op: 'resolve', id: c0.id, resolved: true, by, at });
  if (verb === 'reopen' && c0.resolved) ops.push({ op: 'resolve', id: c0.id, resolved: false, by, at });
  const store = await sendOps(dir, args, ops);
  const n = store.comments.findIndex((x) => x.id === c0.id) + 1;
  // Live: show the agent's cursor on the thing it is working on, and take it away when it is done.
  const url = await serverFor(dir, args, { required: false });
  if (url) {
    const a = c0.anchor, hash = hashOf(a);
    const at2 = a.view === 'flow' ? a.surface : a.screen || a.surface;
    const cursor = verb === 'start' && at2 ? { view: hashView(hash), at: at2, target: a.target || undefined, x: a.target ? undefined : a.x, y: a.target ? undefined : a.y, say: `Working on #${n}` } : null;
    await presence(url, args, verb === 'start' ? { hash, view: hashView(hash), cursor } : { cursor: null }).catch(() => {});
  }
  const word = { start: 'working on', ask: 'asked about', done: 'done with', reopen: 'reopened' }[verb];
  console.log(`${c.green('✓')} ${word} #${n}${c0.task ? '' : c.dim(' (a plain comment, not a task)')}${verb === 'done' ? c.dim(' · the person reviews it: “Looks good” accepts it, a reply sends it back') : ''}`);
}

/** A live stream of what happens: comments, replies, resolutions, people arriving and leaving. One line each (--json: JSON lines). */
async function watchCmd(args) {
  const dir = projectDir(args);
  const url = await serverFor(dir, args);
  const m = await readManifest(dir).catch(() => ({}));
  const present = !args.quiet;
  const out = (o, human) => console.log(args.json ? JSON.stringify({ at: new Date().toISOString(), ...o }) : human);
  const byId = (st) => new Map(st.comments.map((x) => [x.id, x]));
  let last = byId((await (await fetch(url + '/__fs/comments')).json()).store);
  const sayTimers = new Map();
  const known = new Map((await roster(url)).map((p) => [p.id, p]));
  if (present) {
    await presence(url, args, { hash: '#/canvas', view: 'canvas/', cursor: null });
    setInterval(() => presence(url, args, {}).catch(() => {}), 60000).unref();
    const leave = () => fetch(url + '/__fs/presence', { method: 'POST', body: JSON.stringify({ id: agentId(args), leave: true }) }).catch(() => {}).finally(() => process.exit(0));
    process.on('SIGINT', leave); process.on('SIGTERM', leave);
  }
  out({ event: 'watching', url, as: present ? agentName(args) : null, comments: last.size, people: [...known.values()].map((p) => p.name) },
    c.dim(`watching ${url}${present ? ` as ${agentName(args)}` : ''} · ${last.size} comments · ${known.size} here · Ctrl+C to stop`));
  const ctl = new AbortController();
  const res = await fetch(url + '/__fs/events', { signal: ctl.signal });
  const dec = new TextDecoder();
  let buf = '';
  const onComments = async () => {
    const now = byId((await (await fetch(url + '/__fs/comments')).json()).store);
    const n = [...now.keys()];
    for (const [id, x] of now) {
      const before = last.get(id);
      const num = n.indexOf(id) + 1;
      const where = placeOf(x.anchor, m);
      if (!before && isSignoff(x)) out({ event: 'signoff', id, number: num, author: x.author, status: x.signoff.status, of: x.signoff.of, target: x.anchor.flow || x.anchor.screen, note: x.text || null, task: !!x.task, place: where }, `${c.green('review')}  #${num} ${c.bold(x.author || 'Someone')}: ${where} → ${SIGNOFF_LABEL[x.signoff.status]}${x.text ? ': ' + x.text : ''}`);
      else if (!before && x.task) out({ event: 'task', id, number: num, author: x.author, text: x.text, to: x.task.to, anchor: x.anchor, context: x.context || null, place: where, hash: hashOf(x.anchor) }, `${c.magenta('task')}    #${num} ${c.bold(x.author || 'Someone')} on ${where}: ${x.text}${x.context?.target ? c.dim(' · on ' + x.context.target) : ''}`);
      else if (!before) out({ event: 'comment', id, number: num, author: x.author, text: x.text, anchor: x.anchor, place: where }, `${c.yellow('comment')} #${num} ${c.bold(x.author || 'Someone')} on ${where}: ${x.text}`);
      else {
        for (const r of x.replies || []) if (!(before.replies || []).some((y) => y.id === r.id)) out({ event: 'reply', id, number: num, author: r.author, text: r.text, place: where }, `${c.yellow('reply')}   #${num} ${c.bold(r.author || 'Someone')}: ${r.text}`);
        if (!!before.resolved !== !!x.resolved) out({ event: x.resolved ? 'resolved' : 'reopened', id, number: num, by: x.resolvedBy || null, place: where }, `${c.green(x.resolved ? 'resolved' : 'reopened')} #${num}${x.resolvedBy ? ' by ' + x.resolvedBy : ''}`);
        if (x.task && before.task && before.task.status !== x.task.status) out({ event: 'task-status', id, number: num, status: x.task.status, by: x.task.by || null, place: where }, `${c.magenta('task')}    #${num} → ${TASK_LABEL[x.task.status]}${x.task.by ? c.dim(' by ' + x.task.by) : ''}`);
        if (before.text !== x.text) out({ event: 'edited', id, number: num, text: x.text }, `${c.dim('edited')}  #${num}: ${x.text}`);
      }
    }
    for (const id of last.keys()) if (!now.has(id)) out({ event: 'deleted', id }, `${c.dim('deleted')} ${id}`);
    last = now;
  };
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const ev = (block.match(/^event: (.*)$/m) || [])[1];
      const data = (block.match(/^data: (.*)$/m) || [])[1];
      if (ev === 'comments') await onComments().catch(() => {});
      else if (ev === 'presence') {
        const p = JSON.parse(data);
        if (p.id === agentId(args) && present) continue;
        const prev = known.get(p.id);
        known.set(p.id, p);
        if (!prev) out({ event: 'join', id: p.id, name: p.name, kind: p.kind || (p.guest ? 'guest' : 'person'), hash: p.hash }, `${c.cyan('join')}    ${p.name}${p.kind === 'agent' ? ' (agent)' : ''} on ${p.hash || '#/'}`);
        else if (prev.hash !== p.hash && p.hash) out({ event: 'moved', id: p.id, name: p.name, hash: p.hash }, c.dim(`moved   ${p.name} → ${p.hash}`));
        // Cursor chat (press / in the browser): reported once they stop typing, with what the cursor is on.
        const said = p.cursor?.say || '';
        if (said && said !== (prev?.cursor?.say || '') && p.kind !== 'agent') {
          clearTimeout(sayTimers.get(p.id));
          sayTimers.set(p.id, setTimeout(() => {
            const cur = known.get(p.id)?.cursor;
            if (!cur?.say) return;
            const on = cur.key ? `${cur.key} at ${Math.round(cur.x)},${Math.round(cur.y)}` : '';
            out({ event: 'say', id: p.id, name: p.name, text: cur.say, view: cur.view, on: cur.key || null, x: cur.x, y: cur.y }, `${c.bold('says')}    ${p.name}: "${cur.say}"${on ? c.dim(' · ' + on) : ''}`);
          }, 1200));
        }
      } else if (ev === 'leave') {
        const id = JSON.parse(data).id;
        const p = known.get(id); known.delete(id);
        if (p) out({ event: 'leave', id, name: p.name }, c.dim(`leave   ${p.name}`));
      } else if (ev === 'manifest') out({ event: 'manifest' }, c.dim('flowstage.json changed'));
    }
  }
}

export const agentCommands = {
  comments: commentsCmd, status: statusCmd, tasks: tasksCmd, task: taskCmd, wait: waitCmd,
  who: whoCmd, targets: targetsCmd, go: goCmd, point: pointCmd, comment: commentCmd,
  reply: replyCmd, resolve: resolveCmd, watch: watchCmd,
};
