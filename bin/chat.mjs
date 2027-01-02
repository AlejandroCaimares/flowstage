// The Agent chat: runs Claude Code or Codex in the project's folder for messages typed in the host.
// One conversation per project, in .flowstage/chat.json: one turn at a time, later messages wait.
// Tasks run beside it, each with an agent of its own in its own copy of the project (workcopy.mjs). Two never
// change the same screen at once: the later one waits.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS, BOTH, CLAUDE_MODELS, codexDefaults, codexModels, pickOptions, buildPrompt, clashPrompt, newTurn, readLine, signedIn, taskPrompt, taskReply, unseen } from '../host/chat-core.js';

import { isSent, newId } from '../host/comments-core.js';
import { copiesDir, copyDir, openCopy, removeCopy } from './workcopy.mjs';

const BIN = path.dirname(fileURLToPath(import.meta.url));
const KEEP = 200; // messages kept in the file
const AT_ONCE = 3; // agents on tasks

// Flowstage opened from the Dock has a short PATH: also look where the installers put these.
const searchPath = () => [...new Set([...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'),
  path.join(os.homedir(), '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean))];

export function findAgent(id) {
  const set = process.env[`FLOWSTAGE_${id.toUpperCase()}_BIN`];
  if (set) return fs.existsSync(set) ? set : null;
  for (const dir of searchPath()) {
    const file = path.join(dir, process.platform === 'win32' ? id + '.exe' : id);
    try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch {}
  }
  return null;
}

const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const readJson = (file) => { try { return JSON.parse(readText(file)) || {}; } catch { return {}; } };

// Which models Codex offers depends on its version, and its saved list may come from another install (the desktop app):
// show the saved one at once, then what this one answers.
let codexList = null, codexAsked = 0;
function askCodex(then) {
  const executable = findAgent('codex');
  if (!executable || Date.now() - codexAsked < 600000) return;
  codexAsked = Date.now();
  execFile(executable, ['debug', 'models'], { timeout: 15000, maxBuffer: 32e6, env: agentEnv() }, (error, out) => {
    if (error) return;
    try { const list = codexModels(JSON.parse(out)); if (list.length) { codexList = list; then(); } } catch {}
  });
}
/** The models this agent offers. Claude Code cannot list its own: these are its names for the newest ones. */
export function modelsOf(id) {
  return id === 'claude' ? CLAUDE_MODELS : codexList || codexModels(readJson(path.join(codexHome(), 'models_cache.json')));
}
/** Ask the agent itself whether it is signed in. Nothing is sent to a model. */
const askSignedIn = (id, executable) => new Promise((resolve) => {
  execFile(executable, id === 'claude' ? ['auth', 'status'] : ['login', 'status'], { timeout: 10000, env: agentEnv() }, (error, out, err) => resolve(signedIn(id, id === 'claude' ? out : out + err)))
    .stdin?.end();
});
/** What "default" is: the nearest settings file that says. Display only; the agent reads its own settings. */
function defaultsOf(id, dir) {
  const found = id === 'codex' ? [path.join(dir, '.codex'), codexHome()].map((d) => codexDefaults(readText(path.join(d, 'config.toml'))))
    : [path.join(dir, '.claude', 'settings.local.json'), path.join(dir, '.claude', 'settings.json'), path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json')]
      .map(readJson).map((s) => ({ model: s.model, effort: s.effortLevel }));
  const first = (key) => found.map((f) => f[key]).find((v) => typeof v === 'string' && v)?.slice(0, 80);
  return { model: first('model'), effort: first('effort') };
}

/** The prompt goes in on stdin, so what people type is never part of a command line. */
export function agentArgs(id, session, { model, effort, task, alone } = {}) {
  if (id === 'codex') return ['exec', '--json', '-s', 'workspace-write', '--skip-git-repo-check',
    ...(model ? ['-m', model] : []), ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []), ...(session ? ['resume', session, '-'] : ['-'])];
  return ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
    ...(alone ? [] : ['--allowedTools', (task ? ['check', 'shot'] : ['check', 'shot', 'tasks', 'task', 'comments', 'targets']).map((cmd) => `Bash(flowstage ${cmd} *)`).join(',')]),
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), ...(session ? ['--resume', session] : [])];
}

function agentEnv() {
  const env = { ...process.env, PATH: [BIN, ...searchPath()].join(path.delimiter), NO_COLOR: '1',
    CMUX_CLAUDE_HOOKS_DISABLED: '1' }; // cmux's claude wrapper holds each refused permission for two minutes, waiting for an answer in its own window
  // Flowstage may itself have been started by an agent: this is a session of its own, not a nested one.
  for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || /^CLAUDE_CODE_(ENTRYPOINT|SESSION|SSE|CHILD|AGENT)/.test(k) || /^CODEX_(THREAD|SANDBOX)/.test(k)) delete env[k];
  return env;
}

export function createChat({ dir, pictures, tasks, trusted = async () => true, emit = () => {}, log = () => {} }) {
  const file = path.join(dir, '.flowstage', 'chat.json');
  let data = { enabled: false, agent: null, options: {}, sessions: {}, messages: [], jobs: [] };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  // A turn that was running when Flowstage closed is over.
  for (const m of data.messages) if (m.status === 'running' || m.status === 'queued') m.status = 'stopped';
  const cut = data.jobs.filter((j) => j.status === 'running' || j.status === 'waiting');
  for (const j of cut) j.status = 'stopped';
  let running = null; // the chat's turn: { child, reply, stopped }
  const apart = new Set(); // runs for someone else here: see alone()
  const runs = new Map(); // task id -> { job, child, stopped, copy, each: a run per version }
  const nameOf = (agent) => (agent === 'both' ? BOTH : AGENTS[agent]);
  /** The copies a job works in: one, or one per version. */
  const copiesOf = (j) => (j.versions ? j.versions.map((v) => `${j.id}:${v.agent}`) : [j.copy || j.id]);
  const seats = (j) => (j.versions ? 2 : 1);
  const active = (j) => j.status === 'running' || j.status === 'waiting';

  function save() {
    data.messages = data.messages.slice(-KEEP);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const ignore = path.join(path.dirname(file), '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  const status = {}; // agent id -> 'ready' | 'signin' | 'unknown'
  let checked = 0;
  /** Both agents' sign-in, at most every 30 s unless asked. */
  async function check(force) {
    if (!force && Date.now() - checked < 30000) return;
    checked = Date.now();
    await Promise.all(Object.keys(AGENTS).map(async (agent) => {
      const executable = findAgent(agent);
      if (executable) status[agent] = await askSignedIn(agent, executable);
    }));
  }
  // Counts up with every state, also after a restart: the browser keeps the newest, whatever order they arrive in.
  let stateNo = Date.now();
  const state = () => {
    const agents = Object.entries(AGENTS).map(([id, name]) => ({ id, name, installed: !!findAgent(id), status: findAgent(id) ? status[id] || 'checking' : 'missing', models: modelsOf(id), defaults: defaultsOf(id, dir), options: pickOptions(modelsOf(id), data.options[id]) }));
    const pick = agents.find((a) => a.id === data.agent && a.installed) || agents.find((a) => a.installed);
    return { no: ++stateNo, enabled: data.enabled, agent: pick?.id || null, both: !!data.both && agents.every((a) => a.installed), agents, running: !!running, jobs: data.jobs.map(shown), since: data.since || data.messages[0]?.at || null, messages: data.messages };
  };
  const changed = () => { save(); emit({ state: state() }); };
  const id = () => crypto.randomUUID();

  /** A job as the browser sees it: what it waits for, and its newest steps. */
  const shown = (j) => ({ id: j.id, agent: j.agent, model: j.model, effort: j.effort, status: j.status, screen: j.screen, at: j.at, started: j.started, ended: j.ended, error: j.error,
    parts: (j.parts || []).slice(-60), ...(j.versions ? { versions: j.versions.map((v) => ({ agent: v.agent, status: v.status, text: v.text, error: v.error, at: v.at, parts: (v.parts || []).slice(-60) })) } : {}), ...(j.status === 'waiting' ? { behind: blocker(j) } : {}) });
  /** What keeps a job from starting: the task or chat on its screen, or 'busy' when enough agents are at work. */
  function blocker(j) {
    if (j.screen) {
      const on = data.jobs.find((x) => x !== j && x.screen === j.screen && (x.status === 'running' || (x.status === 'waiting' && data.jobs.indexOf(x) < data.jobs.indexOf(j))));
      if (on) return on.id;
      if (running?.reply.screen === j.screen) return 'chat';
    }
    return [...runs.values()].reduce((n, r) => n + seats(r.job), seats(j)) > AT_ONCE ? 'busy' : null;
  }

  function stopRun(run) {
    run.stopped = true; kill(run);
    for (const one of run.each || []) { one.stopped = true; one.over.abort(); kill(one); }
  }
  function kill(run) {
    const child = run?.child;
    if (!child?.pid) return;
    const signal = (s) => { try { if (process.platform === 'win32') child.kill(s); else process.kill(-child.pid, s); } catch {} };
    signal('SIGTERM');
    setTimeout(() => { if (child.exitCode === null && child.signalCode === null) signal('SIGKILL'); }, 3000).unref();
  }

  /** One run of the agent. reply gets the parts as they come (show), run keeps the process so it can be stopped. */
  function runOnce({ agent, prompt, session, reply, run, show: shownNow, cwd = dir, env = {}, alone = false }) {
    return new Promise((resolve) => {
      const turn = newTurn(cwd);
      const executable = findAgent(agent);
      if (!executable) { turn.error = `${AGENTS[agent]} is not installed on this computer.`; return resolve(turn); }
      const child = spawn(executable, agentArgs(agent, session, { ...reply, task: !!env.FLOWSTAGE_TASK, alone }), { cwd, env: { ...agentEnv(), ...env }, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
      run.child = child;
      if (run.stopped) kill(run);
      let rest = '', errors = '', timer = null;
      const show = () => { timer = null; reply.parts = turn.parts; shownNow(); };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        for (const line of lines) readLine(agent, turn, line);
        timer ||= setTimeout(show, 80);
      });
      child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-4000); });
      child.stdin.on('error', () => {}); // it may exit before reading the prompt
      child.on('error', (error) => { turn.error = error.message; });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (rest) readLine(agent, turn, rest);
        if (!turn.error && !turn.finished) turn.error = errors.trim().split('\n').slice(-3).join('\n') || `${AGENTS[agent]} stopped (${code ?? 'no exit code'}).`;
        resolve(turn);
      });
      child.stdin.end(prompt);
    });
  }

  const forgotten = (turn) => !turn.parts.length && /no (conversation|rollout|thread|session)|(conversation|thread|session)[^.]{0,80}not found/i.test(turn.error || '');

  /** Start everything that can start. */
  function next() {
    nextMessage();
    for (const j of data.jobs) if (j.status === 'waiting' && !blocker(j)) runJob(j);
  }

  // ---------- tasks ----------
  async function runJob(job) {
    const run = { job, child: null, stopped: false, copy: null };
    runs.set(job.id, run);
    Object.assign(job, { status: 'running', started: new Date().toISOString(), ended: undefined, error: undefined, parts: [] });
    changed();
    const name = nameOf(job.agent), find = async () => (await tasks.all()).find((c) => c.id === job.id && !c.resolved);
    const say = (op) => tasks.apply(op).catch((error) => log(`Could not write in the task: ${error.message}`));
    const moved = (status) => ({ op: 'task', id: job.id, status, by: name, at: new Date().toISOString() });
    log(`${name} is working on a task`);
    try {
      const task = await find();
      if (!task) run.stopped = true;
      else {
        await say([moved('working')]);
        if (job.versions) await makeVersions(job, run, task, { find, say, moved });
        else {
          const copy = run.copy = await openCopy(await tasks.root(task), copiesOf(job)[0]);
          const brief = await tasks.brief(task), env = { FLOWSTAGE_TASK: job.id, FLOWSTAGE_PROJECT: dir };
          await copy.sync({ land: false });
          const news = (task.replies || []).filter((r) => r.kind !== 'agent' && !(job.seen || []).includes(r.id));
          const earlier = [];
          // Steps of the runs before this one stay in view.
          const go = async (prompt) => {
            const part = { model: job.model, effort: job.effort };
            const turn = await runOnce({ agent: job.agent, prompt, session: job.session, run, cwd: copy.dir, env, reply: part, show: () => { job.parts = [...earlier, ...part.parts]; emit({ job: shown(job) }); } });
            if (turn.session) job.session = turn.session;
            job.parts = [...earlier, ...turn.parts];
            return turn;
          };
          const start = (first) => taskPrompt({ task, brief, first, news, dir: copy.dir, agent: job.agent, before: job.before });
          // The version the person picked is made already: it only has to come into the project.
          const picked = job.picked;
          let turn = run.stopped ? { parts: [] } : picked ? { parts: [{ type: 'text', text: picked.text }] } : await go(start(!job.session));
          if (!picked && job.session && !run.stopped && forgotten(turn)) { job.session = null; turn = await go(start(true)); }
          job.seen = (task.replies || []).map((r) => r.id);
          let r = await copy.sync();
          for (let tries = 0; r.open.length && !turn.error && !run.stopped && tries < 2; tries++) {
            log(`${name}’s change meets a newer one in ${r.open.map((x) => x.file).join(', ')}: it sorts that out`);
            earlier.push(...turn.parts);
            turn = await go(clashPrompt(r.open));
            r = await copy.sync();
          }
          if (!run.stopped && !turn.error && r.open.length) turn.error = `Its change to ${r.open.map((x) => x.file).join(', ')} does not fit with a newer one. Your version was kept.`;
          job.error = run.stopped ? undefined : turn.error || undefined;
          if (!run.stopped && !turn.error) { delete job.picked; delete job.before; }
          if (!run.stopped && !turn.error && await find()) {
            const { says, text } = taskReply(turn.parts), at = new Date().toISOString();
            await say([{ op: 'reply', parent: job.id, reply: { id: newId('r'), text, author: name, kind: 'agent', says, created: at } }, moved(says)]);
            status[job.agent] = 'ready';
          }
        }
      }
    } catch (error) { job.error = error.message; }
    job.status = run.stopped ? 'stopped' : job.error ? 'error' : job.versions ? 'choose' : 'done';
    job.ended = new Date().toISOString();
    // Written in the thread while it worked: go on with that.
    if (['done', 'choose'].includes(job.status) && (await find().catch(() => null))?.replies?.some((r) => r.kind !== 'agent' && !job.seen.includes(r.id))) job.status = 'waiting';
    if (!['done', 'waiting', 'choose'].includes(job.status)) { const c = await find().catch(() => null); if (c?.task?.status === 'working') await say([moved('open')]); }
    if (job.status === 'error') await check(true); // signed out since?
    runs.delete(job.id);
    if (!data.jobs.includes(job)) await forget(job).catch(() => {}); // closed while it ran
    try { changed(); } catch (error) { log(`Could not save the chat: ${error.message}`); }
    next();
  }
  /** Each agent does the task in a copy of its own. Nothing reaches the project until the person picks one. */
  async function makeVersions(job, run, task, { find, say, moved }) {
    const root = await tasks.root(task), brief = await tasks.brief(task);
    const news = (task.replies || []).filter((r) => r.kind !== 'agent' && !(job.seen || []).includes(r.id));
    run.each = job.versions.map((v) => ({ version: v, child: null, stopped: run.stopped, over: new AbortController() }));
    if (run.stopped) return;
    await Promise.all(run.each.map(async (one) => {
      const v = one.version;
      Object.assign(v, { status: 'running', parts: [], error: undefined, text: undefined });
      try {
        const copy = await openCopy(root, `${job.id}:${v.agent}`);
        const met = (await copy.sync({ land: false })).open;
        const go = async (first) => {
          const part = { model: v.model, effort: v.effort };
          const prompt = taskPrompt({ task, brief, first, news, dir: copy.dir, agent: v.agent, version: true }) + (met.length ? `\n\nSomeone else changed the same place in ${met.map((x) => x.file).join(', ')}. If a file shows both between <<<<<<< and >>>>>>> lines, keep what both wanted and remove those lines.` : '');
          const turn = await runOnce({ agent: v.agent, prompt, session: first ? null : v.session, run: one, cwd: copy.dir, env: { FLOWSTAGE_TASK: job.id, FLOWSTAGE_PROJECT: dir }, reply: part, show: () => { v.parts = part.parts; emit({ job: shown(job) }); } });
          if (turn.session) v.session = turn.session;
          return turn;
        };
        let turn = one.stopped ? { parts: [] } : await go(!v.session);
        if (v.session && !one.stopped && forgotten(turn)) turn = await go(true);
        v.parts = turn.parts;
        v.error = one.stopped ? undefined : turn.error || undefined;
        if (!one.stopped && !v.error) {
          v.text = taskReply(turn.parts).text;
          status[v.agent] = 'ready';
          v.parts = [...turn.parts, { type: 'step', label: 'Taking a picture' }];
          emit({ job: shown(job) });
          if (job.screen) await pictures?.version(job.id, v.agent, copy.dir, { screen: job.screen, theme: task.theme, signal: one.over.signal }).catch((error) => { if (!one.stopped) log(`No picture of ${AGENTS[v.agent]}’s version: ${error.message}`); });
          v.parts = turn.parts;
        }
      } catch (error) { v.error = error.message; }
      v.status = one.stopped ? 'stopped' : v.error ? 'error' : 'done';
      v.at = new Date().toISOString();
      emit({ job: shown(job) });
    }));
    job.seen = (task.replies || []).map((r) => r.id);
    if (run.stopped) return;
    const good = job.versions.filter((v) => v.status === 'done');
    if (!good.length) { job.error = job.versions.map((v) => `${AGENTS[v.agent]}: ${v.error}`).join('\n'); return; }
    if (await find()) await say([{ op: 'reply', parent: job.id, reply: { id: newId('r'), text: good.length > 1 ? 'Your project stays as it is until you pick one.' : `${AGENTS[good[0].agent]}’s version is ready. ${AGENTS[job.versions.find((v) => v !== good[0]).agent]} could not finish.`, author: BOTH, kind: 'agent', says: 'question', created: new Date().toISOString() } }, moved('question')]);
  }
  /** Its copies are no longer needed. */
  async function forget(job) { await Promise.all(copiesOf(job).map((x) => removeCopy(job.root || dir, x))); }
  /** An agent's settings, as chosen now. */
  const optionsOf = (agent) => pickOptions(modelsOf(agent), data.options[agent]);
  function stopJob(job) {
    const run = runs.get(job.id);
    if (run) stopRun(run); else if (job.status === 'waiting') job.status = 'stopped';
  }
  /** Give each of these tasks (or every task sent and not started) an agent. */
  async function startJobs(ids, now) {
    const list = (await tasks.all()).filter((c) => c.task && !c.resolved && (ids ? ids.includes(c.id) : isSent(c) && !data.jobs.some((j) => j.id === c.id && ['stopped', 'error'].includes(j.status) && j.at >= c.task.sent)));
    for (const c of list) {
      const was = data.jobs.find((j) => j.id === c.id);
      if (was && active(was)) continue;
      const named = Object.keys(AGENTS).find((a) => a === String(c.task.to).toLowerCase()), keep = was && (was.handed || was.picked || was.session), agent = was?.handed ? was.agent : named && findAgent(named) ? named : keep ? was.agent : now.agent;
      const two = was ? !!was.versions && !named : now.both && !named;
      const job = { id: c.id, agent, ...now.agents.find((a) => a.id === agent).options, screen: c.anchor?.screen || null, root: await tasks.root(c).catch(() => dir), at: new Date().toISOString(), session: was?.agent === agent ? was.session : null, seen: was?.seen, status: 'waiting', parts: [],
        ...(was && !was.versions ? { copy: was.copy, handed: was.handed, before: was.before, picked: was.agent === agent ? was.picked : undefined } : {}),
        ...(two ? { agent: 'both', model: undefined, effort: undefined, session: null, versions: Object.keys(AGENTS).map((a) => ({ agent: a, ...optionsOf(a), session: was?.versions?.find((v) => v.agent === a)?.session || null })) } : {}) };
      data.jobs = [...data.jobs.filter((j) => j.id !== c.id), job];
    }
  }

  // ---------- the chat ----------
  async function nextMessage() {
    if (running) return;
    const message = data.messages.find((m) => m.status === 'queued');
    if (!message || (message.where?.id && [...runs.values()].some((r) => r.job.screen === message.where.id))) return;
    const agent = message.agent;
    const reply = { id: id(), role: 'agent', agent, model: message.model, effort: message.effort, parts: [], status: 'running', at: new Date().toISOString(), ...(message.where?.id ? { screen: message.where.id } : {}) };
    if (reply.screen) pictures?.before(reply.id, reply.screen, message.where.theme);
    running = { child: null, reply, stopped: false };
    message.status = 'done';
    data.messages.splice(data.messages.indexOf(message) + 1, 0, reply);
    const prompt = (session) => buildPrompt({ message, first: !session, earlier: unseen(data.messages, agent, !!session, message.id), dir });
    let turn;
    try {
      changed();
      log(`${AGENTS[agent]} is working on a chat message`);
      const session = data.sessions[agent];
      const ask = (s) => runOnce({ agent, prompt: prompt(s), session: s, reply, run: running, show: () => emit({ message: reply }) });
      turn = await ask(session);
      // The agent forgot that session (cleaned up, or another account): start a new one with what was said.
      if (session && !running.stopped && forgotten(turn)) {
        delete data.sessions[agent];
        turn = await ask(null);
      }
    } catch (error) { turn = { parts: reply.parts, error: error.message }; }
    const stopped = running.stopped;
    if (turn.session && data.messages.includes(reply)) data.sessions[agent] = turn.session;
    reply.parts = turn.parts;
    reply.ended = new Date().toISOString();
    reply.status = stopped ? 'stopped' : turn.error ? 'error' : 'done';
    if (reply.status === 'done') status[agent] = 'ready';
    else if (reply.status === 'error') await check(true); // signed out since?
    if (reply.status === 'error') reply.error = turn.error;
    if (reply.screen && reply.status === 'done') pictures?.after(reply.id, reply.screen, message.where.theme);
    running = null;
    try { changed(); } catch (error) { log(`Could not save the chat: ${error.message}`); emit({ state: state() }); }
    next();
  }

  const short = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : undefined);
  const fail = (status, error) => ({ status, body: { error } });

  // Tasks that were being done when Flowstage closed go back on the list, and copies nobody needs are removed.
  if (tasks) setTimeout(() => {
    if (cut.length) tasks.apply(cut.map((j) => ({ op: 'task', id: j.id, status: 'open', by: nameOf(j.agent), at: new Date().toISOString() }))).catch(() => {});
    const keep = new Set(data.jobs.flatMap((j) => copiesOf(j).map((x) => path.basename(copyDir(j.root && fs.existsSync(j.root) ? j.root : dir, x)))));
    fs.promises.readdir(copiesDir(dir)).then((list) => Promise.all(list.filter((x) => !keep.has(x)).map((x) => fs.promises.rm(path.join(copiesDir(dir), x), { recursive: true, force: true })))).catch(() => {});
  }, 0);

  return {
    /** Comments changed: a task that was closed or deleted needs no agent. */
    onOps(store, ops) {
      const over = data.jobs.filter((j) => { const c = store.comments.find((x) => x.id === j.id); return !c || c.resolved; });
      if (!over.length || !Array.isArray(ops)) return;
      data.jobs = data.jobs.filter((j) => !over.includes(j));
      for (const j of over) { if (runs.has(j.id)) stopJob(j); else forget(j).catch(() => {}); }
      try { changed(); } catch (error) { log(`Could not save the chat: ${error.message}`); }
      next();
    },
    state() {
      const before = JSON.stringify(status);
      check().then(() => { if (JSON.stringify(status) !== before) emit({ state: state() }); });
      if (data.enabled) askCodex(() => emit({ state: state() }));
      return state();
    },
    /** What the browser asked for → { status, body }. */
    async act(b) {
      if (b.action === 'enable' || b.action === 'agent') {
        if (b.agent === 'both') {
          if (!Object.keys(AGENTS).every(findAgent)) return fail(400, 'Both needs Claude Code and Codex on this computer.');
          data.both = true;
        } else if (b.agent !== undefined) {
          if (!Object.hasOwn(AGENTS, b.agent) || !findAgent(b.agent)) return fail(400, 'That agent is not installed on this computer.');
          data.agent = b.agent; data.both = false;
        }
        if (b.action === 'enable') {
          if (!(await trusted())) return fail(403, 'This project was imported and is not trusted yet. Start its app from the projects home first.');
          if (!data.enabled) data.since = new Date().toISOString();
          data.enabled = true;
        }
      } else if (b.action === 'check') {
        await check(true);
        return { status: 200, body: state() };
      } else if (b.action === 'options') {
        if (!Object.hasOwn(AGENTS, b.agent)) return fail(400, 'Unknown agent.');
        data.options[b.agent] = pickOptions(modelsOf(b.agent), b);
      } else if (b.action === 'send') {
        if (!data.enabled) return fail(403, 'Turn the chat on first.');
        if (!(await trusted())) return fail(403, 'This project is not trusted.');
        const now = state(), agent = now.agent;
        if (!agent) return fail(400, 'Install Claude Code or Codex first.');
        const text = typeof b.text === 'string' ? b.text.trim() : '';
        if (!text || text.length > 20000) return fail(400, 'Write a message of up to 20,000 characters.');
        const w = b.where || {};
        data.messages.push({ id: id(), role: 'user', agent, ...now.agents.find((a) => a.id === agent).options, text, status: 'queued', at: new Date().toISOString(),
          where: { id: short(w.id, 200), screen: short(w.screen), view: short(w.view, 40), hash: short(w.hash), theme: short(w.theme, 20) } });
      } else if (b.action === 'tasks') {
        if (!data.enabled) return fail(403, 'Turn the chat on first.');
        if (!(await trusted())) return fail(403, 'This project is not trusted.');
        const now = state();
        if (!now.agent) return fail(400, 'Install Claude Code or Codex first.');
        if (b.ids !== undefined && (!Array.isArray(b.ids) || b.ids.length > 200 || b.ids.some((x) => typeof x !== 'string'))) return fail(400, 'Expected a list of tasks.');
        await startJobs(b.ids, now);
      } else if (b.action === 'land') {
        // An agent wants to see its work so far (flowstage shot): bring it into the project.
        const run = runs.get(b.task);
        if (!run?.copy) return fail(404, 'That task is not being worked on.');
        try {
          const r = await run.copy.sync();
          return r.open.length ? fail(409, clashPrompt(r.open)) : { status: 200, body: { landed: r.landed } };
        } catch (error) { return fail(500, error.message); }
      } else if (b.action === 'pick' || b.action === 'hand') {
        if (!data.enabled) return fail(403, 'Turn the chat on first.');
        if (!(await trusted())) return fail(403, 'This project is not trusted.');
        if (!Object.hasOwn(AGENTS, b.agent)) return fail(400, 'Unknown agent.');
        const job = data.jobs.find((j) => j.id === b.task), at = new Date().toISOString();
        if (b.action === 'pick') {
          const v = job?.status === 'choose' && job.versions.find((x) => x.agent === b.agent && x.status === 'done');
          if (!v) return fail(409, 'That version is not there any more.');
          const left = copiesOf(job).filter((x) => x !== `${job.id}:${v.agent}`);
          Object.assign(job, { agent: v.agent, model: v.model, effort: v.effort, session: v.session, copy: `${job.id}:${v.agent}`, picked: { text: v.text }, versions: undefined, status: 'waiting', at, parts: [] });
          await Promise.all(left.map((x) => removeCopy(job.root || dir, x))).catch(() => {});
        } else {
          if (!job || job.versions || active(job)) return fail(409, 'That task cannot change hands now.');
          if (!findAgent(b.agent)) return fail(400, `${AGENTS[b.agent]} is not installed on this computer.`);
          if (job.agent === b.agent) return fail(400, `${AGENTS[b.agent]} has this task already.`);
          Object.assign(job, { before: { name: AGENTS[job.agent], error: job.error }, agent: b.agent, model: undefined, effort: undefined, ...optionsOf(b.agent), session: null, picked: undefined, handed: true, status: 'waiting', at, error: undefined, parts: [] });
        }
      } else if (b.action === 'stop' && b.task) {
        const job = data.jobs.find((j) => j.id === b.task);
        if (job) stopJob(job);
      } else if (b.action === 'stop') {
        for (const m of data.messages) if (m.status === 'queued') m.status = 'stopped';
        if (running) { running.stopped = true; kill(running); }
      } else if (b.action === 'clear') {
        if (running) return fail(409, 'Stop the agent first.');
        data.messages = []; data.sessions = {}; data.since = new Date().toISOString();
      } else return fail(400, 'Unknown chat action.');
      changed();
      next();
      return { status: 200, body: state() };
    },
    /** The chosen agent, once, in a folder of its own: it can only edit files there. → { name, stop, turn } */
    async alone(cwd, prompt, show) {
      if (!data.enabled || !(await trusted())) throw new Error('Choose an agent first, in the Agent panel.');
      const now = state(), agent = now.agent;
      if (!agent) throw new Error('Install Claude Code or Codex first.');
      const run = { child: null, stopped: false }, reply = { ...now.agents.find((a) => a.id === agent).options, parts: [] };
      apart.add(run);
      const turn = runOnce({ agent, prompt, session: null, reply, run, cwd, alone: true, show: () => show(reply.parts) }).finally(() => apart.delete(run));
      return { name: AGENTS[agent], turn, stop() { run.stopped = true; kill(run); } };
    },
    /** An agent works here, or is about to. */
    busy: () => !!running || data.jobs.some(active),
    close() { for (const r of [running, ...runs.values(), ...apart]) if (r) stopRun(r); },
  };
}
