// The Agent chat: runs Claude Code or Codex in the project's folder for messages typed in the host.
// One conversation per project, in .flowstage/chat.json. One turn at a time; later messages wait.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS, CLAUDE_MODELS, codexDefaults, codexModels, pickOptions, buildPrompt, newTurn, readLine, signedIn, unseen } from '../host/chat-core.js';

const BIN = path.dirname(fileURLToPath(import.meta.url));
const KEEP = 200; // messages kept in the file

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
export function agentArgs(id, session, { model, effort } = {}) {
  if (id === 'codex') return ['exec', '--json', '-s', 'workspace-write', '--skip-git-repo-check',
    ...(model ? ['-m', model] : []), ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []), ...(session ? ['resume', session, '-'] : ['-'])];
  return ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
    '--allowedTools', ['check', 'shot', 'tasks', 'task', 'comments', 'targets'].map((cmd) => `Bash(flowstage ${cmd} *)`).join(','),
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), ...(session ? ['--resume', session] : [])];
}

function agentEnv() {
  const env = { ...process.env, PATH: [BIN, ...searchPath()].join(path.delimiter), NO_COLOR: '1',
    CMUX_CLAUDE_HOOKS_DISABLED: '1' }; // cmux's claude wrapper holds each refused permission for two minutes, waiting for an answer in its own window
  // Flowstage may itself have been started by an agent: this is a session of its own, not a nested one.
  for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || /^CLAUDE_CODE_(ENTRYPOINT|SESSION|SSE|CHILD|AGENT)/.test(k) || /^CODEX_(THREAD|SANDBOX)/.test(k)) delete env[k];
  return env;
}

export function createChat({ dir, pictures, trusted = async () => true, emit = () => {}, log = () => {} }) {
  const file = path.join(dir, '.flowstage', 'chat.json');
  let data = { enabled: false, agent: null, options: {}, sessions: {}, messages: [] };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  // A turn that was running when Flowstage closed is over.
  for (const m of data.messages) if (m.status === 'running' || m.status === 'queued') m.status = 'stopped';
  let running = null; // { child, reply, stopped }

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
  const state = () => {
    const agents = Object.entries(AGENTS).map(([id, name]) => ({ id, name, installed: !!findAgent(id), status: findAgent(id) ? status[id] || 'checking' : 'missing', models: modelsOf(id), defaults: defaultsOf(id, dir), options: pickOptions(modelsOf(id), data.options[id]) }));
    const pick = agents.find((a) => a.id === data.agent && a.installed) || agents.find((a) => a.installed);
    return { enabled: data.enabled, agent: pick?.id || null, agents, running: !!running, since: data.since || data.messages[0]?.at || null, messages: data.messages };
  };
  const changed = () => { save(); emit({ state: state() }); };
  const id = () => crypto.randomUUID();

  function kill() {
    const child = running?.child;
    if (!child?.pid) return;
    const signal = (s) => { try { if (process.platform === 'win32') child.kill(s); else process.kill(-child.pid, s); } catch {} };
    signal('SIGTERM');
    setTimeout(() => { if (child.exitCode === null && child.signalCode === null) signal('SIGKILL'); }, 3000).unref();
  }

  function runOnce(agent, prompt, session, reply) {
    return new Promise((resolve) => {
      const turn = newTurn(dir);
      const executable = findAgent(agent);
      if (!executable) { turn.error = `${AGENTS[agent]} is not installed on this computer.`; return resolve(turn); }
      const child = spawn(executable, agentArgs(agent, session, reply), { cwd: dir, env: agentEnv(), detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
      running.child = child;
      if (running.stopped) kill();
      let rest = '', errors = '', timer = null;
      const show = () => { timer = null; reply.parts = turn.parts; emit({ message: reply }); };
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

  async function next() {
    if (running) return;
    const message = data.messages.find((m) => m.status === 'queued');
    if (!message) return;
    const agent = message.agent;
    const reply = { id: id(), role: 'agent', agent, model: message.model, effort: message.effort, parts: [], status: 'running', at: new Date().toISOString(), ...(message.where?.id && !message.tasks ? { screen: message.where.id } : {}) };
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
      turn = await runOnce(agent, prompt(session), session, reply);
      // The agent forgot that session (cleaned up, or another account): start a new one with what was said.
      if (session && !running.stopped && !turn.parts.length && /no (conversation|rollout|thread|session)|(conversation|thread|session)[^.]{0,80}not found/i.test(turn.error || '')) {
        delete data.sessions[agent];
        turn = await runOnce(agent, prompt(null), null, reply);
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

  return {
    state() {
      const before = JSON.stringify(status);
      check().then(() => { if (JSON.stringify(status) !== before) emit({ state: state() }); });
      if (data.enabled) askCodex(() => emit({ state: state() }));
      return state();
    },
    /** What the browser asked for → { status, body }. */
    async act(b) {
      if (b.action === 'enable' || b.action === 'agent') {
        if (b.agent !== undefined) {
          if (!Object.hasOwn(AGENTS, b.agent) || !findAgent(b.agent)) return fail(400, 'That agent is not installed on this computer.');
          data.agent = b.agent;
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
        // Tasks sent while one "go through the tasks" still waits are covered by it.
        if (b.tasks && data.messages.some((m) => m.tasks && m.status === 'queued')) return { status: 200, body: state() };
        data.messages.push({ id: id(), role: 'user', agent, ...now.agents.find((a) => a.id === agent).options, text, status: 'queued', at: new Date().toISOString(), ...(b.tasks ? { tasks: true } : {}),
          where: { id: short(w.id, 200), screen: short(w.screen), view: short(w.view, 40), hash: short(w.hash), theme: short(w.theme, 20) } });
      } else if (b.action === 'stop') {
        for (const m of data.messages) if (m.status === 'queued') m.status = 'stopped';
        if (running) { running.stopped = true; kill(); }
      } else if (b.action === 'clear') {
        if (running) return fail(409, 'Stop the agent first.');
        data.messages = []; data.sessions = {}; data.since = new Date().toISOString();
      } else return fail(400, 'Unknown chat action.');
      changed();
      next();
      return { status: 200, body: state() };
    },
    close() { if (running) { running.stopped = true; kill(); } },
  };
}
