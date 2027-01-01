// The Agent chat without a browser or a process: reading what Claude and Codex print while they work, and building the prompt.
// bin/chat.mjs runs the agents; host/chat.js draws the conversation.

import { lastActivity } from './comments-core.js';

export const AGENTS = { claude: 'Claude', codex: 'Codex' };
/** Two agents on one task, each making its own version. */
export const BOTH = 'Claude and Codex';

/** Reasoning levels, as people read them. The CLIs take the keys. */
export const EFFORTS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
/** Claude Code's own names for the newest model of each kind, so this list does not go out of date. */
export const CLAUDE_MODELS = [['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']].map(([id, name]) => ({ id, name, efforts: Object.keys(EFFORTS) }));

/** `codex debug models`, or ~/.codex/models_cache.json: the models this account can use. */
export function codexModels(cache) {
  return (Array.isArray(cache?.models) ? cache.models : []).filter((m) => m?.visibility === 'list' && m.supported_in_api !== false && /^[\w.:-]{1,80}$/.test(m.slug || ''))
    .map((m) => ({ id: m.slug, name: String(m.display_name || m.slug).slice(0, 60), efforts: (m.supported_reasoning_levels || []).map((l) => l?.effort).filter((e) => Object.hasOwn(EFFORTS, e)) }));
}

/** The model and reasoning asked for, keeping only what this agent offers. Nothing = the agent's own default. */
export function pickOptions(models, { model, effort } = {}) {
  const m = models.find((x) => x.id === model);
  const efforts = m ? m.efforts : Object.keys(EFFORTS);
  return { ...(m ? { model: m.id } : {}), ...(efforts.includes(effort) ? { effort } : {}) };
}

/** The model and reasoning set at the top of a Codex config.toml (not the ones inside a [profile]). */
export function codexDefaults(toml) {
  const top = String(toml || '').split(/^\s*\[/m)[0];
  const get = (key) => top.match(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm'))?.[1];
  return { model: get('model'), effort: get('model_reasoning_effort') };
}

/** What is in the message box while dictating: the text from before, then what was heard so far. */
export function dictated(base, heard) {
  const said = heard.map((t) => t.trim()).filter(Boolean).join(' ');
  return said ? base + (base && !/\s$/.test(base) ? ' ' : '') + said : base;
}

/** Why the microphone did not work, and what to do about it. */
export function micHelp(code, mac = false, lang = 'en-US') {
  return {
    blocked: 'The microphone is blocked for this page. Click the icon at the left of the address bar, turn Microphone on, then try again.',
    dismissed: 'The microphone was not allowed. Try again and choose Allow.',
    system: mac ? 'Your Mac does not let this browser use the microphone. Turn it on in System Settings › Privacy & Security › Microphone, then try again.' : 'Your computer does not let this browser use the microphone. Turn it on in the system’s privacy settings, then try again.',
    'audio-capture': 'No microphone found. Connect one, then try again.',
    busy: 'Another app is using the microphone. Close it there, then try again.',
    'no-speech': 'Nothing was heard. Check which microphone your computer uses, then try again.',
    network: 'Your browser could not reach its speech service. Check your connection, then try again.',
    'service-not-allowed': 'This browser does not allow speech to text here. Chrome, Edge and Safari do.',
    'not-allowed': mac ? 'Speech to text is not allowed. In Safari, turn on Dictation in System Settings › Keyboard, then try again.' : 'Speech to text is not allowed in this browser.',
    'language-not-supported': `This browser cannot write down ${lang} speech.`,
    install: 'The download did not work. Try again with the internet connected.',
    unsupported: 'This browser cannot turn speech into text. Chrome, Edge and Safari can.',
    insecure: 'The microphone only works when Flowstage is open on localhost or over https.',
  }[code] || 'The microphone stopped. Try again.';
}

/** Codex passes the API's error on as JSON: show its sentence. */
function plainError(message) {
  try { const e = JSON.parse(message); return e.error?.message || e.message || message; } catch { return message; }
}

/** What `claude auth status` / `codex login status` said: 'ready', 'signin', or 'unknown' (an older version without it). */
export function signedIn(agent, out) {
  if (agent === 'claude') {
    try { const { loggedIn } = JSON.parse(out); return loggedIn === true ? 'ready' : loggedIn === false ? 'signin' : 'unknown'; } catch { return 'unknown'; }
  }
  return /not logged in/i.test(out) ? 'signin' : /logged in/i.test(out) ? 'ready' : 'unknown';
}
export const SIGN_IN = { claude: 'claude auth login', codex: 'codex login' };

const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/** A path as the person knows it: relative to the project, else the last two parts. */
export function shortPath(file, dir) {
  const f = String(file || '').replaceAll('\\', '/'), root = String(dir || '').replaceAll('\\', '/').replace(/\/$/, '');
  if (root && f.startsWith(root + '/')) return f.slice(root.length + 1);
  return f.startsWith('/') ? f.split('/').slice(-2).join('/') : f;
}

/** One line for a tool Claude used. */
export function toolLabel(name, input = {}, dir) {
  const file = shortPath(input.file_path || input.notebook_path || input.path, dir);
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(name)) return `Edited ${file}`;
  if (name === 'Write') return `Wrote ${file}`;
  if (name === 'Read') return `Read ${file}`;
  if (name === 'Bash') return `Ran ${cut(input.command, 90)}`;
  if (name === 'Grep' || name === 'Glob') return `Searched ${cut(input.pattern, 60)}`;
  return `Used ${String(name).replace(/^mcp__/, '').replaceAll('__', ' · ')}`;
}

/** Codex wraps commands in a login shell: show the command itself. */
const codexCommand = (cmd) => cut(String(cmd || '').replace(/^\S*sh -lc (['"])([^]*)\1$/, '$2'), 90);

/** What a turn has so far. parts: { type: 'text', text } | { type: 'step', label } in the order they happened. */
export const newTurn = (dir) => ({ dir, parts: [], session: null, error: null, finished: false, streamed: false });

const text = (turn, t) => { if (t) turn.parts.push({ type: 'text', text: t }); };
const step = (turn, label, id) => turn.parts.push({ type: 'step', label, ...(id ? { id } : {}) });

/** One line of `claude -p --output-format stream-json`. */
function readClaude(turn, e) {
  if (e.parent_tool_use_id) return; // a subagent's own work
  if (e.session_id) turn.session = e.session_id;
  if (e.type === 'stream_event') {
    const ev = e.event || {};
    if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') { turn.parts.push({ type: 'text', text: ev.content_block.text || '' }); turn.streamed = true; }
    else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
      const last = turn.parts.at(-1);
      if (last?.type === 'text') last.text += ev.delta.text; else text(turn, ev.delta.text);
      turn.streamed = true;
    }
  } else if (e.type === 'assistant') {
    for (const b of e.message?.content || []) {
      if (b.type === 'text' && !turn.streamed) text(turn, b.text); // without deltas, whole blocks arrive here
      else if (b.type === 'tool_use') step(turn, toolLabel(b.name, b.input, turn.dir), b.id);
    }
  } else if (e.type === 'result') {
    turn.finished = true;
    for (const d of e.permission_denials || []) {
      const label = `Not allowed: ${cut(d.tool_input?.command || d.tool_name, 90)}`;
      const tried = d.tool_use_id && turn.parts.find((p) => p.id === d.tool_use_id);
      if (tried) tried.label = label; else step(turn, label);
    }
    if (e.is_error) turn.error = cut(e.result || e.errors?.join(' ') || 'Claude stopped with an error.', 600);
  }
}

/** One line of `codex exec --json`. */
function readCodex(turn, e) {
  if (e.type === 'thread.started') turn.session = e.thread_id;
  else if (e.type === 'item.completed' && e.item) {
    const it = e.item;
    if (it.type === 'agent_message') text(turn, it.text);
    else if (it.type === 'file_change') for (const c of it.changes || []) step(turn, `${{ add: 'Wrote', delete: 'Deleted' }[c.kind] || 'Edited'} ${shortPath(c.path, turn.dir)}`);
    else if (it.type === 'command_execution') step(turn, `${it.status === 'declined' ? 'Not allowed:' : 'Ran'} ${codexCommand(it.command)}`);
    else if (it.type === 'mcp_tool_call') step(turn, `Used ${it.server} · ${it.tool}`);
  } else if (e.type === 'turn.completed') turn.finished = true;
  else if (e.type === 'turn.failed') { turn.finished = true; turn.error = cut(plainError(e.error?.message) || 'Codex stopped with an error.', 600); }
}

/** Feed one line of output. Lines that are not JSON, or that we do not know, are skipped. */
export function readLine(agent, turn, line) {
  let e;
  try { e = JSON.parse(line); } catch { return turn; }
  if (e && typeof e === 'object') (agent === 'codex' ? readCodex : readClaude)(turn, e);
  return turn;
}

/** "Read 3 files, changed 1 file, ran 2 commands" for a run of steps. */
export function stepsLabel(labels) {
  const files = (re) => new Set(labels.filter((l) => re.test(l)).map((l) => l.replace(re, ''))).size;
  const some = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const read = files(/^Read /), changed = files(/^(Edited|Wrote|Deleted) /), ran = labels.filter((l) => l.startsWith('Ran ')).length, no = labels.filter((l) => l.startsWith('Not allowed')).length;
  const parts = [read && `read ${some(read, 'file')}`, changed && `changed ${some(changed, 'file')}`, ran && `ran ${some(ran, 'command')}`, no && `${no} not allowed`].filter(Boolean);
  const text = parts.join(', ') || some(labels.length, 'step');
  return text[0].toUpperCase() + text.slice(1);
}

/** Everything said in a message, without the steps. */
export const textOf = (m) => m.text ?? (m.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');

/** Said since this agent last answered (the other agent's turns, or all of it when its session is new). */
export function unseen(messages, agent, hasSession, upTo) {
  const before = messages.slice(0, messages.findIndex((m) => m.id === upTo));
  const from = hasSession ? before.findLastIndex((m) => m.role === 'agent' && m.agent === agent) + 1 : 0;
  return before.slice(from).filter((m) => m.status !== 'queued' && textOf(m));
}

/** Where the person was when they wrote: one line per thing we know. */
export function describeWhere(w = {}) {
  return [w.screen && `screen "${w.screen}"`, w.view && `in the ${w.view} tab`, w.hash && `at ${w.hash}`, w.theme && `${w.theme} theme`].filter(Boolean).join(', ');
}

export function buildPrompt({ message, first, earlier = [], dir, cli = 'flowstage' }) {
  const out = [];
  if (first) out.push(`You are working in the chat panel of Flowstage, next to a live preview of this project. The person writes to you there, not in a terminal, and sees the app reload as you save files.

- The project is ${dir}. Its screens and flows are in flowstage.json; the app's code is what flowstage.json "app" points at.
- Flowstage is already running. Do not start or stop it, and do not run "flowstage wait" or "flowstage dev": new messages reach you on their own.
- When they describe a change, make it in the code with your file editing tool (shell commands that change files may be refused). Keep to what they asked. "This screen" is the one named with their message.
- "${cli} check ." validates flowstage.json; run it after changing that file. "${cli} shot '<hash>' --out .flowstage/chat.png" takes a screenshot of a view. Run ${cli} commands one at a time, not joined with others.
- Tasks left on screens: "${cli} tasks ." lists them, then "${cli} task start '#n'", "${cli} task done '#n' \\"what changed\\"" or "${cli} task ask '#n' \\"question\\"" (keep the quotes around #n).
- Nobody can approve a permission prompt here. If something is refused, say what you need and go on.
- Do not commit, push, publish or install packages unless they ask.
- Finish with one to three short sentences about what changed. If a request is unclear, ask; they answer in the chat.`);
  if (earlier.length) out.push('Earlier in this chat:\n' + earlier.slice(-12).map((m) => `${m.role === 'user' ? 'Person' : AGENTS[m.agent] || 'Agent'}: ${textOf(m).slice(0, 1500)}`).join('\n'));
  const where = describeWhere(message.where);
  if (where) out.push(`(They are looking at ${where}.)`);
  out.push(message.text);
  return out.join('\n\n');
}

/** For an agent on one task, in its own copy of the project. news: what people wrote in the thread since it last answered. */
export function taskPrompt({ task, brief, first, news = [], dir, agent, version, before, cli = 'flowstage' }) {
  // Codex runs commands without a network, so it cannot reach Flowstage for a picture. A version is not in the project yet.
  const look = version ? `Another agent is making its own version of this task; the person compares the two and keeps one. Flowstage takes the pictures: do not run "${cli} shot". If something is unclear, choose what you think is best and say so.`
    : agent === 'codex' ? `You cannot take a screenshot here: do not run "${cli} shot". Flowstage shows the person the screen before and after.`
      : `To look at the result: ${cli} shot '<hash>' --out .flowstage/shot.png. It brings your changes into the project first, so run it when they are in a working state.`;
  const said = (list) => list.map((r) => `${r.author || 'Someone'}: ${r.text}`).join('\n');
  if (!first) return `${news.length ? `They answered in the thread:\n${said(news)}\n\n` : ''}Go on with the task. Newer changes to the project are already in your files, so read a file again before you edit it.`;
  return [`You are doing one task for someone who is designing this app in Flowstage, a live preview of the project. They left it on a screen and read your answer there, not in a terminal. Other agents may be doing other tasks at the same time.

- Your folder, ${dir}, is your own copy of the project. Flowstage brings your changes into the real one when you finish. Work only in this folder. It has no git history: do not commit, push, publish or install packages.
- The screens and flows are in flowstage.json; the app's code is what flowstage.json "app" points at.
- Make the change in the code with your file editing tool (shell commands that change files may be refused). Do only this task, with small edits: other agents' work has to fit beside yours.
- ${look}
- "${cli} check ." validates flowstage.json; run it if you changed that file. Run ${cli} commands one at a time.
- Flowstage is running and handles the task's status and replies. Do not start or stop it, or run "${cli} task", "wait" or "dev".
- Nobody can approve a permission prompt. If something is refused, say what you need.
- Finish with one or two short sentences on what the person will see changed, in plain words: that is your reply. Leave out file names, screenshots and how you worked. If you cannot go on without an answer, change nothing more and make the last line "QUESTION: " and your question.`,
  before ? `${before.name} worked on this before you${before.error ? ` and stopped with: ${before.error}` : ''}. What it changed is already in your files: read them first, then take the task over and finish it your way. If a file has lines starting with <<<<<<< or >>>>>>>, two changes met there: keep what both wanted and remove those lines.` : '',
  `The task, from ${task.author || 'someone'}:\n${task.text}`, brief, (task.replies || []).length ? `In the thread so far:\n${said(task.replies)}` : ''].filter(Boolean).join('\n\n');
}
/** Its change and a newer one meet in the same place. */
export const clashPrompt = (open) => `Your work is not in the project yet: someone else changed the same place while you worked.

${open.map((x) => `- ${x.file}: ${x.why}`).join('\n')}

Your copy has the newer version now. Where a file shows both, they are between <<<<<<< and >>>>>>> lines: keep what both wanted and remove those lines. Where it does not, make your change again on the newer version, if it is still needed. Then finish as before, with your reply for the person about the whole task.`;
/** What an agent's last words mean for its task: { says: 'question' | 'done', text }. */
export function taskReply(parts) {
  const last = parts.findLastIndex((p) => p.type !== 'text');
  const text = (parts.slice(last + 1).map((p) => p.text).join('\n\n').trim() || parts.findLast((p) => p.type === 'text' && p.text.trim())?.text.trim() || '');
  const ask = text.match(/(?:^|\n)\W*QUESTION:\W*([^]+)$/);
  return ask ? { says: 'question', text: [text.slice(0, ask.index).trim(), ask[1].trim()].filter(Boolean).join('\n\n') } : { says: 'done', text: text || 'Done.' };
}

/** The small Markdown agents answer in: blocks of { type: 'p' | 'code' | 'li' | 'h', text }. */
export function blocks(src) {
  const out = [];
  String(src || '').split(/```[^\n]*\n?/).forEach((chunk, i) => {
    if (i % 2) { out.push({ type: 'code', text: chunk.replace(/\n$/, '') }); return; }
    let para = [];
    const flush = () => { if (para.length) out.push({ type: 'p', text: para.join('\n') }); para = []; };
    for (const line of chunk.split('\n')) {
      const li = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)/), head = line.match(/^#{1,6}\s+(.*)/);
      if (li) { flush(); out.push({ type: 'li', text: li[1] }); }
      else if (head) { flush(); out.push({ type: 'h', text: head[1] }); }
      else if (!line.trim()) flush();
      else para.push(line);
    }
    flush();
  });
  return out;
}

// ---------- tasks in the chat ----------
/** How a task stands, with what its agent is doing (job, from bin/chat.mjs). */
export function taskState(c, job) {
  if (c.resolved) return 'accepted';
  if (job?.status === 'choose' && c.task.status === 'question') return 'choose';
  const now = job && { waiting: 'waiting', running: 'working', error: 'stuck', stopped: 'stopped' }[job.status];
  // Sent back or done by another agent since: the older job says nothing any more.
  return now && (job.status === 'waiting' || job.status === 'running' || c.task.status === 'open') ? now : c.task.status;
}
/** How a task stands, in words. */
export const TASK_SAYS = { open: 'Not started', working: 'Working', waiting: 'Waiting its turn', question: 'Has a question', choose: 'Two versions to pick from', done: 'Ready to review', stuck: 'Stuck', stopped: 'Stopped', accepted: 'Done' };
const RANK = ['choose', 'question', 'stuck', 'done', 'working', 'waiting', 'stopped'];
/** Tasks an agent has now, or that wait for the person, most pressing first: [{ c, job, state }]. */
export function activeTasks(tasks, jobs = []) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  return tasks.map((c) => ({ c, job: byId.get(c.id), state: taskState(c, byId.get(c.id)) })).filter((x) => RANK.includes(x.state))
    .sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state));
}
/** The newest step of a job, in a few words. */
export const lastStep = (job) => job?.versions ? 'Each is making a version' : (job?.parts || []).findLast((p) => p.type === 'step')?.label || '';

/** When something last happened to a task. */
export const taskAt = (c) => Math.max(lastActivity(c), ...[c.task?.at, c.task?.sent, c.resolvedAt].map((x) => Date.parse(x) || 0));

/**
 * The chat with its tasks in it, in the order things happened: { items: [{ message, forTasks } | { task }], older }.
 * A task moves down as it changes, so what needs an answer is near the newest message. Tasks accepted before this
 * chat started (since) are left out and counted in older.
 */
export function timeline(messages, tasks, since, showOlder = false) {
  const start = Date.parse(since) || Infinity;
  const old = (c) => c.resolved && taskAt(c) < start;
  const cards = tasks.filter((c) => showOlder || !old(c)).sort((a, b) => taskAt(a) - taskAt(b));
  const items = [];
  messages.forEach((message, i) => {
    if (message.tasks) return; // "go through the tasks": the tasks themselves say so
    const at = message.status === 'running' ? Infinity : Date.parse(message.ended || message.at) || 0;
    // While it works, the agent's turn stays below the tasks; a queued message stays below both.
    while (cards.length && (at === Infinity || taskAt(cards[0]) < at)) items.push({ task: cards.shift() });
    items.push({ message, forTasks: !!messages[i - 1]?.tasks });
  });
  return { items: [...items, ...cards.map((task) => ({ task }))], older: tasks.filter(old).length };
}

/** What the open tasks are waiting for, most pressing first: [{ status, n, label, first }]. */
export function taskSummary(tasks) {
  const label = { question: (n) => `${n} need${n === 1 ? 's' : ''} your answer`, done: (n) => `${n} to review`, working: (n) => `${n} in progress`, open: (n) => `${n} to do` };
  return Object.keys(label).map((status) => {
    const list = tasks.filter((c) => !c.resolved && c.task.status === status);
    return { status, n: list.length, label: label[status](list.length), first: list[0] };
  }).filter((x) => x.n);
}
