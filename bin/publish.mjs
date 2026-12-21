// flowstage publish: put the shared copy on a host and print a link (with an access code), and
// flowstage comments pull: bring the comments people left there into comments.json (and send yours back).
//
// Hosts: cloudflare (a Worker: static assets + KV + a Durable Object room for live cursors and presence), netlify (Edge Function + Blobs), vercel (Routing Middleware + Upstash Redis),
// github and gitlab (Pages: static only, an open link, comments by file). Each runs its own CLI through npx with your login.
// What a publish needs next time (site names, storage ids, the code, the owner token) is in .flowstage/published.json.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyOps, readStore } from '../host/comments-core.js';
import { lockSite, newSalt, writeTombstone } from '../share/lock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARE = path.join(ROOT, 'share');
export const HOSTS = ['cloudflare', 'netlify', 'vercel', 'github', 'gitlab'];
const PAGES_NAME = { github: 'GitHub Pages', gitlab: 'GitLab Pages' };
const LIVE = new Set(['cloudflare', 'netlify', 'vercel']); // hosts that save comments and check the code
const LOCKED = new Set(['github', 'gitlab']); // static hosts: the copy is encrypted with the code instead (share/lock.mjs)

// Logging in to a host: its CLI opens the browser and waits (no questions in the terminal), so a button can start it.
export const LOGIN = {
  cloudflare: ['wrangler@latest', ['login']],
  netlify: ['netlify-cli', ['login']],
  vercel: ['vercel@latest', ['login']],
};
// What each CLI says when nobody is logged in (or git when the push is refused).
const NEEDS_LOGIN = {
  cloudflare: /not authenticated|wrangler login|CLOUDFLARE_API_TOKEN|Authentication error|\[code: 10000\]/i,
  netlify: /not logged in|netlify login|NETLIFY_AUTH_TOKEN|Unauthorized|must be logged in/i,
  vercel: /no existing credentials|vercel login|not logged in|token is not valid|VERCEL_TOKEN/i,
  github: /authentication failed|could not read username|permission denied|403|terminal prompts disabled/i,
  gitlab: /authentication failed|could not read username|permission denied|access denied|403|terminal prompts disabled/i,
};
export const LOGIN_MARK = 'FLOWSTAGE_NEEDS_LOGIN';
export function loginCmd(to) {
  const l = LOGIN[to];
  if (!l) throw new Error(`No login step for ${to}${PAGES_NAME[to] ? ` (git uses your own credentials: push once from the terminal, or set up ${to === 'github' ? 'gh' : 'glab'}/ssh)` : ''}.`);
  return npxSpawnArgs(l[0], l[1]);
}
const npxSpawnArgs = (pkg, args) => [process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', pkg, ...args]];
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'prototype';
const newCode = (n = 6) => [...crypto.randomBytes(n)].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');

// ---------- what was published, per project (local only: it holds the code and the owner token) ----------
const recordFile = (dir) => path.join(dir, '.flowstage', 'published.json');
export async function readPublished(dir) {
  try { return JSON.parse(await fsp.readFile(recordFile(dir), 'utf8')); } catch { return { sites: {} }; }
}
async function writePublished(dir, rec) {
  await fsp.mkdir(path.dirname(recordFile(dir)), { recursive: true });
  const ig = path.join(dir, '.flowstage', '.gitignore');
  if (!fs.existsSync(ig)) await fsp.writeFile(ig, '*\n'); // never committed: it holds secrets
  await fsp.writeFile(recordFile(dir), JSON.stringify(rec, null, 2) + '\n');
}

// ---------- running a host's CLI ----------
/** Run a command; its output shows as it comes and is returned. interactive: the terminal is the command's own (prompts, logins). */
function run(cmd, args, { cwd, interactive = false, quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: interactive ? 'inherit' : ['inherit', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0' } });
    let out = '';
    if (!interactive) {
      child.stdout.on('data', (d) => { out += d; if (!quiet) process.stdout.write(d); });
      child.stderr.on('data', (d) => { out += d; if (!quiet) process.stderr.write(d); });
    }
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve(out);
      reject(Object.assign(new Error(`${[cmd, ...args.slice(0, 4)].join(' ')} failed (exit ${code})`), { out, code }));
    });
  });
}
const npx = (pkg, args, opts) => run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', pkg, ...args], opts);
const lastUrl = (text, re) => { const all = String(text).match(re) || []; return all.length ? all[all.length - 1] : null; };

// ---------- the folder each host deploys ----------
async function copyDir(from, to) {
  await fsp.mkdir(to, { recursive: true });
  for (const e of await fsp.readdir(from, { withFileTypes: true })) {
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) await copyDir(s, d); else await fsp.copyFile(s, d);
  }
}
async function writeLib(libDir, cfg) {
  await fsp.mkdir(libDir, { recursive: true });
  await fsp.copyFile(path.join(SHARE, 'handler.js'), path.join(libDir, 'handler.js'));
  await fsp.copyFile(path.join(SHARE, 'preview-meta.js'), path.join(libDir, 'preview-meta.js'));
  await fsp.copyFile(path.join(ROOT, 'host', 'comments-core.js'), path.join(libDir, 'comments-core.js'));
  await fsp.writeFile(path.join(libDir, 'config.js'), `// Written by flowstage publish. Hashes only: the code and the owner token stay on your machine.\nexport default ${JSON.stringify(cfg, null, 2)};\n`);
}

/**
 * flowstage publish [dir] --to cloudflare|netlify|vercel|github|gitlab [--name site] [--code X | --open | --new-code]
 *   [--pictures] [--app <build>] [--repo <git remote>] [--dry-run]
 * deps: { exportProject, readManifest, c }
 */
export async function publishCmd(args, deps) {
  const { exportProject, readManifest, readComments, writeComments, c } = deps;
  const dir = path.resolve(args._[1] || '.');
  const m = await readManifest(dir);
  const rec = await readPublished(dir);
  const to = String(args.to || Object.keys(rec.sites || {})[0] || '');
  if (!HOSTS.includes(to)) throw new Error(`flowstage publish [dir] --to ${HOSTS.join('|')}   (--code <code> | --open, --name <site>)`);
  const prev = rec.sites[to] || {};
  // A handoff is a versioned snapshot, including any comments the owner opted in to.
  let handoff = null;
  if (args.handoff !== undefined) {
    const hash = args.handoff === true ? '#/prototype?dev=1' : args.handoff;
    if (typeof hash !== 'string' || !/^#\/(prototype|canvas|flow)(?:\/[^?#]*)?\?/.test(hash) ||
        new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('dev') !== '1') {
      throw Error('Expected a Dev Mode link for --handoff.');
    }
    handoff = { hash, version: args['handoff-version'] };
  }
  const live = LIVE.has(to) && !handoff;

  // The access code: the one from last time (the link and code stay the same), a new one, yours, or none.
  // A static host can't check a code, so its copy is encrypted with it: 12 characters there (what stands between a stranger and the files), 6 where the host checks.
  const locked = LOCKED.has(to) && !args.open;
  const picked = typeof args.code === 'string' && args.code.trim() ? args.code.trim() : null;
  const code = args.open ? null : picked || (!args['new-code'] && prev.code !== undefined && prev.code !== null ? prev.code : newCode(LOCKED.has(to) ? 12 : 6));
  if (locked && code.length < 10) console.log(c.yellow(`  Heads up: this code is short (${code.length}). On ${PAGES_NAME[to]} it is also the key to the files, so a long passphrase is safer: --code "a few words together", or leave it out for a 12-character one.`));
  const owner = prev.owner || crypto.randomBytes(24).toString('base64url');
  const site = slug(typeof args.name === 'string' ? args.name : prev.name || `${m.name || path.basename(dir)}-flowstage`);

  await acquirePublishLock(dir, to);
  const work = path.join(dir, '.flowstage', 'publish', to, site);
  await fsp.rm(path.join(work, 'site'), { recursive: true, force: true });
  await fsp.mkdir(work, { recursive: true });
  console.log(c.dim(`Exporting a copy for ${to}…`));
  let remote = typeof args.repo === 'string' ? args.repo : prev.repo;
  if (!remote && ['github', 'gitlab'].includes(to)) {
    try { remote = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim(); } catch {}
  }
  const github = remote?.match(/github\.com[:/]([^/]+)\/([^/.]+)/i);
  const anticipated = {
    github: github && `https://${github[1].toLowerCase()}.github.io/${github[2]}/`,
    gitlab: remote && gitlabPagesUrl(remote),
    netlify: `https://${site}.netlify.app/`,
    vercel: `https://${site}.vercel.app/`,
  };
  const previewUrl = args['preview-url'] || prev.url || anticipated[to];
  const { preview, handoff: release } = await exportProject(dir, {
    out: path.join(work, 'site'), app: args.app ? path.resolve(args.app) : null,
    pictures: args.pictures ? true : args['no-pictures'] ? false : undefined,
    handoff, comments: !handoff || args['include-comments'] === true,
    force: true, managed: true, live, protectedCopy: !!code, previewUrl, room: live && to === 'cloudflare',
  });

  // The files are scrambled before they leave this computer; the same salt each time keeps people who unlocked it unlocked.
  const lockSalt = prev.lockSalt || newSalt();
  if (locked) {
    const r = await lockSite(path.join(work, 'site'), code, { salt: lockSalt, project: m.name || site, preview, previewUrl });
    console.log(c.dim(`  Locked ${r.files} files with the access code.`));
  }
  const cfg = { project: m.name || site, site, codeHash: code ? sha(code) : null, ownerHash: sha(owner), preview, handoff: !!handoff };
  let url = prev.url || null;
  const save = async (extra) => { rec.sites[to] = { ...prev, ...rec.sites[to], name: site, code, owner, url, live, locked, lockSalt,
    handoff: release ? { version: release.version } : null,
    ...(handoff && { comments: null, answering: null }), at: new Date().toISOString(), ...extra }; await writePublished(dir, rec); };

  try {
  if (to === 'cloudflare') {
    // A Worker: the site as static assets, the code and comments in front of it, and a live room (Durable Object).
    await writeLib(path.join(work, 'lib'), cfg);
    await fsp.copyFile(path.join(SHARE, 'room.js'), path.join(work, 'lib', 'room.js'));
    await fsp.copyFile(path.join(SHARE, 'cloudflare', 'worker.js'), path.join(work, 'worker.js'));
    await fsp.rm(path.join(work, 'functions'), { recursive: true, force: true }); // an older Pages publish
    const W = 'wrangler@latest';
    const toml = (kvId) => `# Written by flowstage publish\nname = "${site}"\nmain = "worker.js"\ncompatibility_date = "2025-04-01"\nworkers_dev = true\n\n[assets]\ndirectory = "site"\nbinding = "ASSETS"\nrun_worker_first = true\n\n[[kv_namespaces]]\nbinding = "FLOWSTAGE"\nid = "${kvId}"\n\n[[durable_objects.bindings]]\nname = "ROOM"\nclass_name = "Room"\n\n[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["Room"]\n`;
    if (args['dry-run']) { await fsp.writeFile(path.join(work, 'wrangler.toml'), toml(prev.kv || '00000000000000000000000000000000')); await save({}); return dry(work, c); }
    let kvId = prev.kv;
    if (!kvId) {
      console.log(c.dim('Making a KV namespace for comments (once)…'));
      const out = await npx(W, ['kv', 'namespace', 'create', `flowstage-${site}`], { cwd: work });
      kvId = (String(out).match(/\b([0-9a-f]{32})\b/) || [])[1];
      if (!kvId) throw new Error('Could not read the KV namespace id from wrangler. Run `npx wrangler login` first, then publish again.');
      await save({ kv: kvId });
    }
    await fsp.writeFile(path.join(work, 'wrangler.toml'), toml(kvId));
    let out;
    try { out = await npx(W, ['deploy'], { cwd: work }); }
    catch (e) {
      if (/workers\.dev subdomain|register a workers\.dev/i.test(e.out || '')) throw new Error('Your Cloudflare account has no workers.dev address yet. Open dash.cloudflare.com › Workers & Pages once (it asks you to pick one), then publish again.');
      throw e;
    }
    const was = prev.kind !== 'worker' && prev.url ? prev.url : null;
    url = lastUrl(out, /https:\/\/[a-z0-9.-]+\.workers\.dev/gi) || (prev.kind === 'worker' ? url : null);
    if (!url) throw Object.assign(new Error('Deployed, but could not read the link from wrangler (look above for https://…workers.dev).'), { out });
    await save({ kv: kvId, kind: 'worker', room: true, project: undefined, oldUrl: was || prev.oldUrl });
    if (was) console.log(c.yellow(`  The link is new (${url}): links now come with live cursors and presence. The old one (${was}) still shows the copy from before; delete it in Cloudflare when nobody needs it.`));
  } else if (to === 'netlify') {
    await writeLib(path.join(work, 'lib'), cfg);
    await fsp.mkdir(path.join(work, 'netlify', 'edge-functions'), { recursive: true });
    await fsp.copyFile(path.join(SHARE, 'netlify', 'flowstage.js'), path.join(work, 'netlify', 'edge-functions', 'flowstage.js'));
    await fsp.writeFile(path.join(work, 'netlify.toml'), '# Written by flowstage publish\n[build]\n  publish = "site"\n  edge_functions = "netlify/edge-functions"\n');
    await fsp.writeFile(path.join(work, 'package.json'), JSON.stringify({ name: site, private: true, type: 'module', dependencies: { '@netlify/blobs': '^8.0.0' } }, null, 2) + '\n');
    if (args['dry-run']) { await save({}); return dry(work, c); }
    if (!fs.existsSync(path.join(work, 'node_modules', '@netlify', 'blobs'))) {
      console.log(c.dim('Installing @netlify/blobs for the edge function (once)…'));
      await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--silent', '--no-audit', '--no-fund'], { cwd: work });
    }
    let siteId = prev.siteId;
    if (!siteId) {
      console.log(c.dim(`Creating the Netlify site "${site}" (once)…`));
      const made = await npx('netlify-cli', ['api', 'createSite', '--data', JSON.stringify({ body: { name: site } })], { cwd: work, quiet: true })
        .catch(async (e) => {
          // The name is someone else's: take a free one.
          if (!/name.*(taken|already|must be unique)|422/i.test(e.out || '')) throw e;
          return npx('netlify-cli', ['api', 'createSite', '--data', JSON.stringify({ body: { name: `${site}-${crypto.randomBytes(2).toString('hex')}` } })], { cwd: work, quiet: true });
        });
      try { siteId = JSON.parse(String(made).slice(String(made).indexOf('{'))).id; } catch {}
      if (!siteId) throw Object.assign(new Error('Could not create the Netlify site.'), { out: made });
      await save({ siteId });
    }
    const out = await npx('netlify-cli', ['deploy', '--prod', '--dir', 'site', '--site', siteId, '--json'], { cwd: work, quiet: true });
    let o = {};
    try { o = JSON.parse(String(out).slice(String(out).indexOf('{'))); } catch {}
    url = o.url || lastUrl(out, /https:\/\/[a-z0-9.-]+\.netlify\.app/gi) || url;
    await save({ siteId });
  } else if (to === 'vercel') {
    await writeLib(path.join(work, 'lib'), cfg);
    await fsp.copyFile(path.join(SHARE, 'vercel', 'middleware.js'), path.join(work, 'middleware.js'));
    await fsp.writeFile(path.join(work, 'vercel.json'), JSON.stringify({ framework: null, buildCommand: '', installCommand: '', outputDirectory: 'site' }, null, 2) + '\n');
    await fsp.writeFile(path.join(work, 'package.json'), JSON.stringify({ name: site, private: true, type: 'module' }, null, 2) + '\n');
    if (args['dry-run']) { await save({}); return dry(work, c); }
    // The folder's name is the project's name.
    const out = await npx('vercel@latest', ['deploy', '--prod', '--yes', '--non-interactive'], { cwd: work }).catch((e) => {
      if (/unknown or unexpected option.*non-interactive/i.test(e.out || '')) return npx('vercel@latest', ['deploy', '--prod', '--yes'], { cwd: work });
      throw e;
    });
    // "Aliased: https://<project>.vercel.app" is the stable link; the deployment's own URL changes each time.
    url = (String(out).match(/Aliased:\s*(https:\/\/\S+)/) || [])[1] || `https://${site}.vercel.app`;
    await save({});
  } else if (to === 'github') {
    const siteDir = path.join(work, 'site');
    await fsp.writeFile(path.join(siteDir, '.nojekyll'), ''); // Jekyll would hide __fs/
    if (!remote) throw new Error('flowstage publish --to github --open --repo <git remote url>  (a GitHub repo; the copy goes to its gh-pages branch)');
    if (args['dry-run']) { await save({}); return dry(work, c); }
    const g = (...a) => execFileSync('git', ['-C', siteDir, ...a], { stdio: ['ignore', 'pipe', 'inherit'] });
    g('init', '-q'); g('checkout', '-q', '-B', 'gh-pages'); g('add', '-A');
    g('-c', 'user.name=flowstage', '-c', 'user.email=flowstage@localhost', 'commit', '-qm', `Flowstage copy of ${m.name || site}`);
    console.log(c.dim(`Pushing to the gh-pages branch of ${remote}…`));
    try { execFileSync('git', ['-C', siteDir, 'push', '-qf', remote, 'gh-pages'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }); }
    catch (e) { throw Object.assign(new Error('git push to gh-pages failed'), { out: `${e.stdout || ''}${e.stderr || ''}` }); }
    const gm = remote.match(/github\.com[:/]([^/]+)\/([^/.]+)/i);
    url = gm ? `https://${gm[1].toLowerCase()}.github.io/${gm[2]}/` : url;
    await save({ repo: remote });
    console.log(c.dim('First time? In the repo: Settings › Pages › Deploy from branch › gh-pages. The link works a minute after.'));
  } else if (to === 'gitlab') {
    // GitLab Pages publishes what a CI job named "pages" leaves in public/. The copy goes to its own branch with that job.
    const BRANCH = 'flowstage-pages';
    const repoDir = path.join(work, 'gitlab');
    await fsp.rm(repoDir, { recursive: true, force: true });
    await fsp.mkdir(repoDir, { recursive: true });
    await fsp.cp(path.join(work, 'site'), path.join(repoDir, 'public'), { recursive: true });
    await fsp.writeFile(path.join(repoDir, '.gitlab-ci.yml'), gitlabCi(BRANCH));
    if (!remote) throw new Error(`flowstage publish --to gitlab --open --repo <git remote url>  (a GitLab project; the copy goes to its ${BRANCH} branch)`);
    if (args['dry-run']) { await save({ repo: remote }); return dry(repoDir, c); }
    const g = (...a) => execFileSync('git', ['-C', repoDir, ...a], { stdio: ['ignore', 'pipe', 'inherit'] });
    g('init', '-q'); g('checkout', '-q', '-B', BRANCH); g('add', '-A');
    g('-c', 'user.name=flowstage', '-c', 'user.email=flowstage@localhost', 'commit', '-qm', `Flowstage copy of ${m.name || site}`);
    console.log(c.dim(`Pushing to the ${BRANCH} branch of ${remote}…`));
    try { execFileSync('git', ['-C', repoDir, 'push', '-qf', remote, BRANCH], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }); }
    catch (e) { throw Object.assign(new Error(`git push to ${BRANCH} failed`), { out: `${e.stdout || ''}${e.stderr || ''}` }); }
    url = gitlabPagesUrl(remote) || url;
    await save({ repo: remote, branch: BRANCH });
    console.log(c.dim(`GitLab runs the "pages" job on ${BRANCH}; the link works when it finishes (Build › Pipelines). The address is under Deploy › Pages${url ? '' : ' (a self-managed GitLab has its own Pages domain)'}.`));
  }
  } catch (e) {
    // Not logged in: say so in a way the Share panel (and a person) can act on.
    if (NEEDS_LOGIN[to] && NEEDS_LOGIN[to].test(`${e.out || ''}\n${e.message}`)) {
      console.log(`${LOGIN_MARK} ${to}`);
      const how = LOGIN[to] ? `npx ${LOGIN[to][0]} ${LOGIN[to][1].join(' ')}` : 'git push once from a terminal so git keeps your login';
      throw new Error(`Log in to ${to} first: ${how}  (then publish again)`);
    }
    throw e;
  }

  // Comments on the host: is its storage connected?
  let comments = null;
  const ask = async () => { try { return (await (await fetch(url.replace(/\/$/, '') + '/__fs/live', { headers: { 'x-flowstage-owner': owner }, signal: AbortSignal.timeout(15000) })).json()).comments ?? null; } catch { return null; } };
  if (live && url) {
    comments = await ask();
    // A new workers.dev address (wrangler makes one on the first deploy) takes minutes to answer while Cloudflare makes its certificate.
    if (comments == null && to === 'cloudflare') {
      console.log(c.dim('  Waiting for the link to answer (a new address can take a few minutes)…'));
      for (let i = 0; i < 9 && comments == null; i++) { await new Promise((r) => setTimeout(r, 10000)); comments = await ask(); }
    }
  }
  if (live && url) await save(comments != null ? { comments, answering: true } : { answering: false });
  // Put the comments you have on the link now (a new site's storage starts empty), and take any left there.
  if (live && url && comments !== false && readComments) {
    rec.sites[to].pushed = null; await writePublished(dir, rec);
    await syncComments(dir, { readComments, writeComments, quiet: true }).catch(() => {});
  }
  console.log('');
  console.log(`${c.green('✓')} Published to ${to}: ${c.bold(url || '(see above)')}`);
  if (code) {
    console.log(`  Access code ${c.bold(code)}   ${c.dim('(the same each time; --new-code makes a new one, --code "your passphrase" sets your own, --open drops it)')}`);
    if (url) console.log(`  Link with the code in it: ${codeLink(url, code, locked)}`);
    if (locked) console.log(c.dim('  The files on the host are encrypted with this code and can\'t be opened without it. It is saved in .flowstage/published.json: keep a copy.'));
  } else console.log(c.yellow('  Open link: anyone who has it can view it.'));
  if (live && url && comments == null) {
    console.log(c.yellow('  The link is not answering yet. A new address can take up to ~15 minutes before it opens: try it again in a bit.'));
    console.log(c.dim('  Nothing to do meanwhile: flowstage dev puts your comments on it as soon as it answers.'));
  } else if (live) {
    if (comments === false && to === 'vercel') console.log(c.yellow('  Comments need storage: in Vercel, open the project › Storage › Upstash Redis (free) › Connect, then publish again.'));
    else if (comments === false) console.log(c.yellow('  Comments are not saving yet (no storage on the host). Publish again; if it stays, see the host\'s logs.'));
    else console.log(c.dim(`  Comments people leave there save on ${to}. Bring them in: flowstage comments pull (flowstage dev does it every 2 minutes).`));
  } else console.log(c.dim('  Comments people leave there stay in their browser: they download them and send you the file (flowstage comments import).'));
  return { to, url, code };
}

/**
 * flowstage unpublish [dir] [--to host] [--yes]
 * Takes a published link down. GitHub Pages: deletes the gh-pages branch (the site goes). GitLab Pages: replaces the copy with a "no longer published"
 * page (the encrypted files are gone from the branch); GitLab keeps the empty Pages site until you press Remove pages in Deploy › Pages.
 * Cloudflare, Netlify and Vercel hold live data (comments, storage): their dashboards or CLIs do the deleting, and this prints exactly what to run.
 */
export async function unpublishCmd(args, deps) {
  const { readManifest, c } = deps;
  const dir = path.resolve(args._[1] || '.');
  const rec = await readPublished(dir);
  const have = Object.keys(rec.sites || {}).filter((k) => rec.sites[k].url || rec.sites[k].repo);
  let to = String(args.to || '');
  if (!to) {
    if (have.length === 1) to = have[0];
    else throw new Error(have.length ? `More than one link is published (${have.join(', ')}): flowstage unpublish --to <host>` : 'Nothing is published from this project.');
  }
  if (!HOSTS.includes(to)) throw new Error(`flowstage unpublish [dir] --to ${HOSTS.join('|')}`);
  const s = rec.sites[to];
  if (!s) throw new Error(`Nothing is published to ${to} from this project.`);
  const m = await readManifest(dir).catch(() => ({}));
  const name = m.name || s.name || path.basename(dir);

  if (!args.yes) throw new Error(`This takes ${s.url || to} down for everyone who has the link. Run it again with --yes to go ahead.`);

  await acquirePublishLock(dir, to);
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  try {
    if (to === 'github') {
      if (!s.repo) throw new Error('No repo is saved for this link: delete the gh-pages branch of the repo yourself.');
      const tmp = path.join(dir, '.flowstage', 'publish', to, '_down');
      await fsp.rm(tmp, { recursive: true, force: true }); await fsp.mkdir(tmp, { recursive: true });
      git(tmp, 'init', '-q'); // git pushes from inside a repository
      try { git(tmp, 'push', '-q', s.repo, '--delete', 'gh-pages'); }
      catch (e) { if (!/remote ref does not exist|unable to delete/i.test(`${e.stderr || ''}`)) throw Object.assign(new Error('git push --delete gh-pages failed'), { out: `${e.stdout || ''}${e.stderr || ''}` }); }
      console.log(`${c.green('✓')} Deleted the gh-pages branch of ${s.repo}. The site goes offline within a minute or two.`);
    } else if (to === 'gitlab') {
      if (!s.repo) throw new Error('No repo is saved for this link: remove the Pages site in GitLab yourself (Deploy › Pages).');
      const branch = s.branch || 'flowstage-pages';
      const repoDir = path.join(dir, '.flowstage', 'publish', to, slug(s.name || name), 'gitlab');
      await fsp.rm(repoDir, { recursive: true, force: true });
      await writeTombstone(path.join(repoDir, 'public'), name);
      await fsp.writeFile(path.join(repoDir, '.gitlab-ci.yml'), gitlabCi(branch));
      git(repoDir, 'init', '-q'); git(repoDir, 'checkout', '-q', '-B', branch); git(repoDir, 'add', '-A');
      git(repoDir, '-c', 'user.name=flowstage', '-c', 'user.email=flowstage@localhost', 'commit', '-qm', `Taken down: ${name}`);
      console.log(c.dim(`Replacing the copy on ${branch} of ${s.repo}…`));
      git(repoDir, 'push', '-qf', s.repo, branch);
      await fsp.rm(repoDir, { recursive: true, force: true });
      console.log(`${c.green('✓')} The copy on GitLab is replaced by a "no longer published" page; the files are gone from the ${branch} branch.`);
      console.log(c.dim('  It shows once the "pages" job finishes (Build › Pipelines). To remove the Pages site itself: Deploy › Pages › Remove pages. Old pipelines keep their artifacts until they expire (Build › Artifacts).'));
    } else {
      const how = {
        cloudflare: `npx wrangler delete --name ${s.name}      (or Cloudflare dashboard › Workers › ${s.name} › Settings › Delete)`,
        netlify: `Netlify dashboard › ${s.name} › Site configuration › Delete this site      (or npx netlify-cli sites:delete)`,
        vercel: `npx vercel remove ${s.name} --yes      (or Vercel dashboard › ${s.name} › Settings › Delete project)`,
      }[to];
      if (!args.forget) throw new Error(`${to} keeps live data for this link (comments, storage), so Flowstage doesn't delete it for you. Do it with: ${how}. Then run flowstage unpublish --to ${to} --yes --forget to drop it from this project's list.`);
      console.log(`${c.green('✓')} Dropped ${to} from this project's list. (The site itself stays until you delete it: ${how}.)`);
    }
  } catch (e) {
    if (e.out == null && e.stderr) e.out = String(e.stderr);
    if (NEEDS_LOGIN[to] && NEEDS_LOGIN[to].test(`${e.out || ''}\n${e.stderr || ''}\n${e.message}`)) {
      console.log(`${LOGIN_MARK} ${to}`);
      throw new Error('git needs your login: push to the repo once from a terminal, then try again.');
    }
    throw e;
  }
  delete rec.sites[to];
  await writePublished(dir, rec);
  await fsp.rm(path.join(dir, '.flowstage', 'publish', to), { recursive: true, force: true });
  return { to, unpublished: true };
}

/** One publish (or takedown) of a project's host at a time: two at once wipe each other's working folder. Returns a release function. */
async function acquirePublishLock(dir, to) {
  const file = path.join(dir, '.flowstage', 'publish', `${to}.lock`);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  try {
    const pid = Number(await fsp.readFile(file, 'utf8'));
    let alive = false;
    if (pid && pid !== process.pid) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; } }
    if (alive) throw new Error(`Another publish to ${to} from this project is still running (process ${pid}). Wait for it to finish, then try again.`);
  } catch (e) { if (/Another publish/.test(e.message)) throw e; }
  await fsp.writeFile(file, String(process.pid));
  let done = false;
  const release = () => { if (done) return; done = true; try { fs.rmSync(file, { force: true }); } catch {} };
  process.on('exit', release);
  return release;
}

/** A link that opens with the code filled in. A locked copy reads it from the #hash, which never reaches the host. */
export const codeLink = (url, code, locked) => `${String(url).replace(/\/$/, '')}/${locked ? '#code=' : '?code='}${encodeURIComponent(code)}`;

/** The CI file that makes GitLab publish public/ from the Flowstage branch. */
export function gitlabCi(branch) {
  return `# Written by flowstage publish: GitLab Pages serves public/ from this branch.
pages:
  stage: deploy
  image: alpine:latest
  script:
    - echo "Flowstage shared copy"
  artifacts:
    paths:
      - public
  rules:
    - if: $CI_COMMIT_BRANCH == "${branch}"
`;
}

/** https://<namespace>.gitlab.io/<rest of the path>/ for a gitlab.com remote (https or ssh); null for a self-managed GitLab. */
export function gitlabPagesUrl(remote) {
  const m = String(remote || '').match(/gitlab\.com[:/]+(.+?)(?:\.git)?\/?$/i);
  if (!m) return null;
  const [ns, ...rest] = m[1].split('/').filter(Boolean);
  if (!ns || !rest.length) return null;
  const project = rest.join('/');
  // A project named <namespace>.gitlab.io is served at the root of that address.
  if (rest.length === 1 && project.toLowerCase() === `${ns.toLowerCase()}.gitlab.io`) return `https://${ns.toLowerCase()}.gitlab.io/`;
  return `https://${ns.toLowerCase()}.gitlab.io/${project}/`;
}

function dry(work, c) {
  console.log(`${c.green('✓')} dry run: the folder to deploy is ${work}`);
  return { work };
}

// ---------- comments: pull from the hosts, send yours back ----------
/** Merge comments from every live published site into comments.json, then make each site's copy match. Returns how many changes came in. */
export async function syncComments(dir, { readComments, writeComments, quiet = false, log = console.log } = {}) {
  const rec = await readPublished(dir);
  let changed = 0;
  for (const [to, s] of Object.entries(rec.sites || {})) {
    if (!s.live || !s.url) continue;
    const base = s.url.replace(/\/$/, '');
    const headers = { 'x-flowstage-owner': s.owner };
    try {
      const r = await fetch(base + '/__fs/sync', { headers, signal: AbortSignal.timeout(15000) });
      const o = await r.json();
      if (!r.ok || !o.ok) throw new Error(o.error || r.status);
      if (s.answering === false) { s.answering = true; s.comments = true; await writePublished(dir, rec); }
      const store = await readComments(dir);
      let n = 0;
      for (const x of o.ops || []) { try { n += applyOps(store, x.ops); } catch {} }
      if (n) await writeComments(dir, store);
      changed += n;
      // The site's copy becomes ours (with the agent's replies and what was resolved here); merged ops go.
      // Only when something changed on either side: hosts' free tiers count writes.
      const mine = JSON.stringify(readStore(store).comments);
      const hash = crypto.createHash('sha256').update(mine).digest('hex');
      if ((o.ops || []).length || hash !== s.pushed) {
        const put = await fetch(base + '/__fs/sync', { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ base: readStore(store), merged: (o.ops || []).map((x) => x.key) }), signal: AbortSignal.timeout(15000) });
        if (put.ok) { s.pushed = hash; await writePublished(dir, rec); }
      }
      if (!quiet) log(`  ${to}: ${n} change${n === 1 ? '' : 's'} in${(o.ops || []).length ? '' : ' (nothing new)'} · ${base}`);
    } catch (e) {
      if (!quiet) log(`  ${to}: could not sync (${e.message}) · ${base}`);
    }
  }
  return changed;
}
