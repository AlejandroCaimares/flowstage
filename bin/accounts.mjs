// Signing in to GitHub and GitLab, and the repositories someone can use there, for Connect in the branch panel.
// Their own tools do it (gh and glab): the person signs in in the browser, and the sign-in is kept by that tool, in the
// computer's own keychain. Flowstage never sees a password, and never writes a token to a file or sends one to the page.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const fail = (status, error) => Object.assign(new Error(error), { status });
const many = (x) => (Array.isArray(x) ? x : []);
export const HOSTS = {
  github: { label: 'GitHub', host: 'github.com', tool: 'gh', get: 'https://cli.github.com' },
  gitlab: { label: 'GitLab', host: 'gitlab.com', tool: 'glab', get: 'https://docs.gitlab.com/cli/' },
};
const NAME = /^[A-Za-z0-9._-]{1,100}$/, REPO = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)+$/;
// A tool installed a minute ago may not be on the PATH that Flowstage was started with.
const PLACES = process.platform === 'win32' ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI')] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')];
// Signed in means signed in with the tool, not with a token that happens to be in the terminal Flowstage runs in.
const TOKENS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN'];

export function createAccounts({ changed = () => {}, folders = [...(process.env.PATH || '').split(path.delimiter), ...PLACES] } = {}) {
  const signing = {}, wrong = {}; // kind → the sign-in that is waiting for the person, and why the last one did not work
  const find = (kind) => folders.filter(Boolean).flatMap((dir) => (process.platform === 'win32' ? ['.exe'] : ['']).map((end) => path.join(dir, HOSTS[kind].tool + end)))
    .find((file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } }) || null;
  const known = (kind) => { if (!Object.hasOwn(HOSTS, kind || '')) throw fail(400, 'Choose GitHub or GitLab.'); return HOSTS[kind]; };
  function start(kind, args, env = {}) {
    const file = find(kind), clean = { ...process.env };
    if (!file) throw fail(409, `${HOSTS[kind].label}'s own tool is not on this computer.`);
    for (const key of TOKENS) delete clean[key];
    return spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, GH_PROMPT_DISABLED: '1', NO_PROMPT: '1', NO_COLOR: '1', ...env } });
  }
  function ask(kind, args, env) {
    return new Promise((resolve, reject) => {
      const child = start(kind, args, env), out = [], err = [], timer = setTimeout(() => child.kill(), 30000);
      child.stdout.on('data', (x) => out.push(x)); child.stderr.on('data', (x) => err.push(x));
      child.on('error', reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) return resolve(Buffer.concat(out).toString());
        reject(Object.assign(new Error(Buffer.concat(err).toString().trim() || 'No answer.'), { body: Buffer.concat(out).toString() }));
      });
    });
  }
  /** Who is signed in, the one in use first. */
  async function accounts(kind) {
    const { host } = HOSTS[kind];
    if (kind === 'github') {
      const said = await ask(kind, ['auth', 'status', '--hostname', host, '--json', 'hosts']).then(JSON.parse).catch(() => null);
      if (said) return many(said.hosts?.[host]).filter((x) => x.state === 'success' && NAME.test(x.login)).sort((a, b) => b.active - a.active).map((x) => x.login);
    }
    // One at a time: glab, and gh before it could say who is signed in.
    const me = await ask(kind, ['api', 'user']).then(JSON.parse).catch(() => null), name = me?.login || me?.username;
    return NAME.test(name || '') ? [name] : [];
  }
  /** Ask the website, as this account. */
  async function api(kind, account, args) {
    let env = {};
    if (kind === 'github') { const token = (await ask(kind, ['auth', 'token', '--hostname', HOSTS[kind].host, '--user', account]).catch(() => '')).trim(); if (token) env = { GH_TOKEN: token }; }
    try { return JSON.parse(await ask(kind, ['api', ...args], env)); } catch (error) {
      let told = ''; try { const o = JSON.parse(error.body); told = [o.errors?.[0]?.message, typeof o.message === 'string' ? o.message : Object.entries(o.message || {}).map(([k, v]) => `${k} ${v}`).join(', ')].find(Boolean); } catch {}
      const text = `${told} ${error.message}`, { label } = HOSTS[kind];
      if (/already (exists|been taken)/i.test(text)) throw fail(409, 'You already have a repository with that name. Choose another name, or connect the one you have.');
      if (/\b401\b|bad credentials|auth login/i.test(text)) throw fail(401, `${label} signed you out. Sign in again.`);
      if (/\b404\b/.test(text)) throw fail(404, `${label} has no repository with that name, or ${account} cannot see it.`);
      if (/could not resolve|dial tcp|timed? ?out|network|connecting to/i.test(text)) throw fail(503, `Could not reach ${label}. Check your connection and try again.`);
      throw fail(409, `${label} said no. ${(told || error.message).slice(0, 300)}`);
    }
  }
  async function as(kind, account) {
    known(kind);
    if (!(await accounts(kind)).includes(account)) throw fail(401, `Sign in to ${HOSTS[kind].label} first.`);
  }
  const shape = { // what both call a repository
    github: (r) => ({ repo: r.full_name, private: !!r.private, at: r.pushed_at, url: r.clone_url, can: r.permissions?.push !== false && !r.archived }),
    gitlab: (r) => ({ repo: r.path_with_namespace, private: r.visibility !== 'public', at: r.last_activity_at, url: r.http_url_to_repo, can: !r.archived }),
  };
  /** An address from the website is used only when it is that website's. */
  function ready(kind, r) {
    const one = shape[kind](r);
    if (!REPO.test(one.repo || '') || one.url !== `https://${HOSTS[kind].host}/${one.repo}.git`) throw fail(502, `${HOSTS[kind].label} gave an address that Flowstage does not know.`);
    return one;
  }

  return {
    /** What Connect shows first: whether the tool is here, who is signed in, and a sign-in that waits. */
    async state(kind) {
      const { label, get } = known(kind), wait = signing[kind];
      const about = { kind, label, get, wrong: wrong[kind] || null, signing: wait ? { code: wait.code, url: wait.url } : null };
      return find(kind) ? { ...about, tool: true, accounts: wait ? [] : await accounts(kind) } : { ...about, tool: false, accounts: [] };
    },
    /** Comes back when there is a code to type, or when the browser was opened. The rest is told through changed(). */
    async signIn(kind) {
      const { host, label } = known(kind);
      if (signing[kind]) return;
      delete wrong[kind];
      const was = kind === 'github' ? (await accounts(kind))[0] : null;
      if (signing[kind]) return;
      const child = start(kind, ['auth', 'login', '--hostname', host, '--web', '--git-protocol', 'https']), one = signing[kind] = { child, code: null, url: null };
      await new Promise((go) => {
        let said = '';
        const timer = setTimeout(go, kind === 'github' ? 15000 : 2500); // glab opens the browser itself and has no code
        const hear = (x) => {
          said = (said + x).slice(-4000);
          one.code ??= /code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(said)?.[1] || null;
          one.url ??= new RegExp(`https://${host.replace('.', '\\.')}/[^\\s"'<>]+(?=\\s)`).exec(said)?.[0] || null;
          if (one.url && (one.code || kind !== 'github')) go();
        };
        child.stdout.on('data', hear); child.stderr.on('data', hear);
        const over = async (code) => {
          clearTimeout(timer);
          if (signing[kind] !== one) return go(); // the person cancelled
          // The terminal goes on with the account it had: this one is for Flowstage's list.
          if (code === 0 && was) await ask(kind, ['auth', 'switch', '--hostname', host, '--user', was]).catch(() => {});
          delete signing[kind];
          if (code !== 0) wrong[kind] = /expired/i.test(said) ? 'The code expired. Sign in again for a new one.' : `${label} did not finish signing in. Try again.`;
          go(); changed();
        };
        child.on('error', () => over(1)); child.on('close', over);
      });
    },
    stopSignIn(kind) { known(kind); const one = signing[kind]; delete signing[kind]; delete wrong[kind]; one?.child.kill(); },
    /** The repositories this account can push to, newest first, and where it can make a new one. */
    async repos(kind, account) {
      await as(kind, account);
      const list = [];
      const pages = async () => {
        for (let page = 1; page <= 3; page++) {
          const some = many(await api(kind, account, [kind === 'github' ? `user/repos?per_page=100&sort=pushed&page=${page}` : `projects?membership=true&min_access_level=30&archived=false&order_by=last_activity_at&per_page=100&page=${page}`]));
          list.push(...some.map(shape[kind]).filter((r) => r.can));
          if (some.length < 100) break;
        }
      };
      const [groups] = await Promise.all([api(kind, account, [kind === 'github' ? 'user/orgs?per_page=100' : 'groups?min_access_level=30&per_page=100']).catch(() => []), pages()]);
      return { owners: [account, ...many(groups).map((g) => g.login || g.full_path).filter((x) => REPO.test(x) || NAME.test(x))], repos: list.map(({ repo, private: closed, at }) => ({ repo, private: closed, at })) };
    },
    async find(kind, account, repo) {
      if (!REPO.test(repo || '')) throw fail(400, 'Write it as owner/name.');
      await as(kind, account);
      const one = ready(kind, await api(kind, account, [kind === 'github' ? `repos/${repo}` : `projects/${encodeURIComponent(repo)}`]));
      if (!one.can) throw fail(403, `${account} can look at ${one.repo}, but not push to it.`);
      return one;
    },
    async create(kind, account, { owner, name, open }) {
      if (!NAME.test(name || '') || /^\.+$/.test(name)) throw fail(400, 'Use letters, numbers, - and . in the name.');
      await as(kind, account);
      const mine = !owner || owner === account;
      if (!mine && !REPO.test(owner) && !NAME.test(owner)) throw fail(400, 'Choose who owns it.');
      if (kind === 'github') return ready(kind, await api(kind, account, ['--method', 'POST', mine ? 'user/repos' : `orgs/${owner}/repos`, '-f', `name=${name}`, '-F', `private=${open !== true}`]));
      const group = mine ? null : (await api(kind, account, [`groups/${encodeURIComponent(owner)}`])).id;
      return ready(kind, await api(kind, account, ['--method', 'POST', 'projects', '-f', `name=${name}`, '-f', `path=${name}`, '-f', `visibility=${open === true ? 'public' : 'private'}`, ...(group ? ['-F', `namespace_id=${group}`] : [])]));
    },
    /** For git's config: how git signs in to this one repository, in Flowstage and in a terminal. It asks the tool each time, so no token is in it. */
    async helper(kind, account) {
      await as(kind, account);
      const tool = `'${find(kind).replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;
      return kind === 'gitlab' ? `!${tool} auth git-credential`
        : `!f() { test "$1" = get || exit 0; echo username=${account}; echo "password=$(${tool} auth token --hostname github.com --user ${account})"; }; f`;
    },
    close() { for (const kind of Object.keys(signing)) this.stopSignIn(kind); },
  };
}
