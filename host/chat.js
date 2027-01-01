// The Agent panel: write to Claude or Codex here and it changes the project (bin/chat.mjs runs it on this computer).
import { copyText, h, md } from './util.js';
import { AGENT_LOGOS } from './agent-logos.js';
import { beforeAfter } from './before-after.js';
import { createTray } from './agent-tray.js';
import { BOTH, EFFORTS, SIGN_IN, activeTasks, blocks, dictated, stepsLabel, taskSummary, textOf, timeline } from './chat-core.js';
import { whereNow } from './tweaks.js';

const SEND = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3.5M4 7.2L8 3.2l4 4"/></svg>';
const STOP = '<svg width="16" height="16" viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor"/></svg>';
const NEW = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8.5v3a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/><path d="M7 9l.5-2 5-5L14 3.5l-5 5z"/></svg>';
const MIC = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><rect x="6" y="1.8" width="4" height="7.4" rx="2"/><path d="M3.5 7.6a4.5 4.5 0 0 0 9 0M8 12.1v2.1"/></svg>';
const PIN = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><circle cx="8" cy="8" r="4.6"/><path d="M8 1.4v3.2M8 11.4v3.2M1.4 8h3.2M11.4 8h3.2" stroke-linecap="round"/></svg>';
const SPOT = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5V3h2.5M10.500 3H13v2.500M13 10.500V13h-2.500M5.500 13H3v-2.500"/></svg>';
const Speech = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
const DOWN = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5l4 4 4-4"/></svg>';
const CHECK = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>';
const STATUS = { ready: 'Connected', signin: 'Sign in needed', unknown: 'Installed', checking: 'Checking…', missing: 'Not installed' };

export function createChat(ctx, root) {
  let state = null;      // null = not available here (a guest, a published copy)
  let older = false;     // tasks accepted before this chat are listed too
  let includeWhere = true;
  const rows = new Map(); // message id -> its element

  const visible = () => !!state && !ctx.comments?.hasThread('agent'); // a task's thread can take its place
  const shown = () => visible() && root.classList.contains('open');
  const both = () => !!state?.both;
  /** Who takes the next task; who answers in the chat is always one agent. */
  const agentName = (id = both() ? 'both' : state?.agent) => id === 'both' ? BOTH : state?.agents.find((a) => a.id === id)?.name || 'Agent';

  async function post(body) {
    try {
      const r = await fetch('__fs/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const o = await r.json();
      if (!r.ok) throw new Error(o.error || 'The agent chat did not answer.');
      setState(o);
      return true;
    } catch (e) { ctx.toast(e.message, 'error', 6000); return false; }
  }

  // ---------- where the person is ----------
  function where() {
    const r = ctx.route || {}, w = whereNow(ctx), list = ctx.manifest.screens || [];
    const screen = list.find((s) => s.id === w.screen);
    const flow = r.name === 'flow' ? (ctx.manifest.flows || []).find((f) => f.id === decodeURIComponent(r.arg || '')) : null;
    return { view: r.name, id: screen?.id, screen: screen ? `${screen.title || screen.id} (${screen.id})` : undefined, hash: location.hash, theme: ctx.prefs.theme,
      label: screen ? screen.title || screen.id : flow ? flow.title || flow.id : { canvas: 'Canvas', flow: 'Flow', prototype: 'Prototype' }[r.name] || 'this page' };
  }

  async function send(text, extra = {}) {
    const w = where();
    return post({ action: 'send', text, where: includeWhere ? { view: w.view, id: w.id, screen: w.screen, hash: w.hash, theme: w.theme } : {}, ...extra });
  }

  // ---------- pieces that stay ----------
  const input = h('textarea', { class: 'ch-input', rows: '1', 'aria-label': 'Message to the agent', 'data-fs': 'chat-input' });
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 180) + 'px'; };
  async function submit() {
    stopVoice();
    const text = input.value.trim();
    if (!text) return;
    const asked = ctx.comments.isAsking(), busy = state.running, at = where();
    // About a screen: a task of its own, with its own agent, so several can go on at once.
    if (asked && includeWhere && at.id) {
      input.value = ''; grow();
      if (await ctx.comments.askScreen(text, at.id)) return;
      input.value = text;
    }
    // Two versions need a screen to compare: from the sidebar too, this becomes a task.
    if (both()) {
      if (includeWhere && at.id && await ctx.comments.askScreen(text, at.id)) { input.value = ''; grow(); paintFoot(); return; }
      ctx.toast('With Both, go to the screen you mean first, then ask. Or pick one agent.', 'info', 6000);
      return;
    }
    input.value = ''; grow();
    if (!(await send(text))) { if (!input.value) { input.value = text; grow(); paintFoot(); } return; }
    if (!asked) return;
    ctx.comments.setAsking(false);
    ctx.toast(busy ? `${agentName()} does this next. Press A to follow along.` : `${agentName()} is on it. Press A to follow along.`);
  }
  input.addEventListener('input', () => { stopVoice(); grow(); paintFoot(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (voice) stopVoice(); else if (ctx.comments.isAsking()) ctx.comments.setAsking(false); else input.blur(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submit(); }
  });
  // ---------- voice: the browser writes what you say into the box; you send it ----------
  let voice = null; // the recognition that is listening
  const mic = Speech ? h('button', { type: 'button', class: 'btn icon ghost ch-mic', html: MIC, 'data-fs': 'chat-mic', onclick: () => (voice ? stopVoice() : startVoice()) }) : null;
  /** Ask about one spot: the next click on a screen leaves a task there (its thread opens from the pin, or its card here). */
  const point = h('button', { type: 'button', class: 'btn icon ghost ch-point', html: PIN, 'data-fs': 'chat-point', onclick: () => ctx.comments.setPinning(!ctx.comments.isPinning('agent')) });
  function paintPoint() {
    const on = ctx.comments.isPinning('agent');
    point.classList.toggle('on', on);
    point.title = on ? 'Stop pointing (Esc)' : `Point at something on a screen and tell ${agentName()} what to change there`;
    point.setAttribute('aria-label', on ? 'Stop pointing' : 'Point at something on a screen');
    point.setAttribute('aria-pressed', String(on));
  }
  function paintMic() {
    if (!mic) return;
    mic.classList.toggle('live', !!voice);
    mic.title = voice ? 'Stop listening (Esc)' : 'Speak your message. Your browser turns it into text; some browsers use their maker’s servers for that.';
    mic.setAttribute('aria-label', voice ? 'Stop listening' : 'Speak your message');
    mic.setAttribute('aria-pressed', String(!!voice));
  }
  /** Stop, and ignore anything still on its way: the text may already be sent or edited. */
  function stopVoice() {
    const was = voice;
    voice = null;
    if (was) { try { was.abort(); } catch {} paintMic(); }
  }
  async function startVoice() {
    const rec = new Speech(), lang = navigator.language || 'en-US';
    voice = rec; paintMic();
    const base = input.value;
    Object.assign(rec, { lang, continuous: true, interimResults: true });
    rec.onresult = (e) => {
      if (voice !== rec) return;
      input.value = dictated(base, [...e.results].map((r) => r[0].transcript));
      grow(); paintFoot(); input.scrollTop = input.scrollHeight;
    };
    rec.onerror = (e) => {
      if (voice !== rec) return;
      const why = { 'not-allowed': 'The microphone is blocked. Allow it for this page in your browser, then try again.', 'service-not-allowed': 'This browser does not allow speech to text here.',
        'audio-capture': 'No microphone found.', network: 'Speech to text needs the internet in this browser.', 'language-not-supported': `This browser cannot write down ${lang} speech.` }[e.error];
      if (why) ctx.toast(why, 'error', 6000);
    };
    rec.onend = () => { if (voice === rec) { voice = null; paintMic(); } }; // a long silence ends it
    // Newer Chrome can do this without sending audio anywhere, when the language is already on the computer.
    try { if (await Speech.available?.({ langs: [lang], processLocally: true }) === 'available') rec.processLocally = true; } catch {}
    if (voice !== rec) return;
    try { rec.start(); } catch (e) { stopVoice(); ctx.toast(e.message, 'error'); }
    input.focus({ preventScroll: true });
  }
  paintMic();

  // ---------- model and reasoning ----------
  const model = h('select', { 'aria-label': 'Model', title: 'Model', 'data-fs': 'chat-model' });
  const effort = h('select', { 'aria-label': 'Reasoning', title: 'Reasoning: more is slower and uses more of your plan', 'data-fs': 'chat-effort' });
  for (const el of [model, effort]) el.addEventListener('change', () => post({ action: 'options', agent: state.agent, model: model.value, effort: effort.value }));
  const who = h('div', { class: 'ch-who', role: 'group', 'aria-label': 'Which agent answers' });
  const menu = h('div', { class: 'ch-menu', role: 'dialog', 'aria-label': 'Agent, model and reasoning', hidden: true }, who,
    h('label', null, h('span', null, 'Model'), model), h('label', null, h('span', null, 'Reasoning'), effort));
  const pick = h('button', { type: 'button', class: 'ch-pick', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-fs': 'chat-options', onclick: () => openMenu(menu.hidden) });
  function openMenu(on) {
    menu.hidden = !on;
    pick.setAttribute('aria-expanded', String(on));
    if (on) menu.querySelector('.on')?.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !pick.contains(e.target)) openMenu(false); }, true);
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); openMenu(false); pick.focus(); } });
  let optionsKey = '';
  /** The one button that says who answers, and how hard it thinks. */
  function paintPick(a) {
    const row = (id, name, small, on, disabled) => h('button', { type: 'button', class: on ? 'on' : '', disabled, 'aria-pressed': String(on), 'data-fs': 'chat-agent-' + id,
      onclick: async () => { if (!on) await post({ action: 'agent', agent: id }); who.querySelector('.on')?.focus(); } }, logo(id), h('span', null, h('b', null, name), small), on ? h('i', { html: CHECK }) : null);
    who.replaceChildren(...state.agents.map((x) => row(x.id, x.name, h('small', { class: x.status }, STATUS[x.status]), !both() && x.id === a.id, !x.installed)),
      row('both', 'Both', h('small', null, 'Each makes a version, you keep one'), both(), !state.agents.every((x) => x.installed)));
    for (const el of [model, effort]) el.parentElement.hidden = both(); // each uses its own settings
    if (both()) {
      pick.replaceChildren(logo('both'), h('span', { class: 'ch-pick-name' }, 'Both'), h('i', { html: DOWN }));
      pick.title = 'Claude and Codex each make a version, and you keep one. Change'; pick.setAttribute('aria-label', 'Both agents. Change');
      return;
    }
    const o = a.options, was = a.defaults || {}, id = o.model || was.model;
    const name = a.models.find((m) => m.id === id)?.name || id || a.name, level = EFFORTS[o.effort || (!o.model && was.effort)];
    pick.replaceChildren(...[logo(a.id), h('span', { class: 'ch-pick-name' }, name), level ? h('span', { class: 'muted' }, level) : null, a.status === 'signin' ? dot('signin') : null, h('i', { html: DOWN })].filter(Boolean));
    pick.title = `${a.name}: ${STATUS[a.status].toLowerCase()}. Change the agent, model or reasoning`;
    pick.setAttribute('aria-label', `${a.name}, ${name}${level ? `, ${level} reasoning` : ''}. Change`);
  }
  /** Only drawn again when something changed: an open menu would close. */
  function paintOptions() {
    if (!state.enabled) return openMenu(false);
    const a = state.agents.find((x) => x.id === state.agent);
    const key = JSON.stringify([a, both(), state.agents.map((x) => [x.id, x.status])]);
    if (!a || key === optionsKey) return;
    optionsKey = key;
    paintPick(a);
    const fill = (el, list, value) => { el.replaceChildren(...list.map(([id, name]) => h('option', { value: id }, name))); el.value = value || ''; };
    const levels = a.models.find((m) => m.id === a.options.model)?.efforts || Object.keys(EFFORTS);
    const was = a.defaults || {}, name = a.models.find((m) => m.id === was.model)?.name || was.model;
    fill(model, [['', name ? `Default (${name})` : 'Default model'], ...a.models.map((m) => [m.id, m.name])], a.options.model);
    fill(effort, [['', EFFORTS[was.effort] && !a.options.model ? `Default (${EFFORTS[was.effort]})` : 'Default reasoning'], ...levels.map((id) => [id, EFFORTS[id]])], a.options.effort);
  }
  /** "Opus · High", when they were chosen: in the title of an answer. */
  const ranWith = (m) => [m.model && (state.agents.find((a) => a.id === m.agent)?.models.find((x) => x.id === m.model)?.name || m.model), EFFORTS[m.effort]].filter(Boolean).join(' · ');

  const list = h('div', { class: 'ch-list', role: 'log', 'aria-label': 'Chat with the agent' });
  const chip = h('button', { type: 'button', class: 'ch-where', onclick: () => { includeWhere = !includeWhere; paintFoot(); } });
  const buttons = h('div', { class: 'ch-buttons' });
  const foot = h('div', { class: 'ch-foot' }, menu, chip, input, h('div', { class: 'ch-row' }, pick, h('div', { class: 'grow' }), buttons));
  foot.addEventListener('pointerenter', () => paintFoot()); // the Canvas selection may have changed
  input.addEventListener('focus', () => paintFoot());
  const head = h('header');
  const team = h('div', { class: 'ch-team', role: 'group', 'aria-label': 'Agents on tasks', hidden: true });
  const bar = h('div', { class: 'ch-bar', hidden: true });
  const panel = h('div', { class: 'cm-panel ch-panel' }, head, bar, team, list, foot);

  // ---------- drawing ----------
  const logo = (id) => h('i', { class: 'ch-logo', html: AGENT_LOGOS[id] || '' });
  const dot = (status) => h('span', { class: 'ch-dot ' + status });
  /** Installed but signed out: what to run, above the message box. */
  const notice = h('div', { class: 'ch-notice', hidden: true });
  foot.before(notice);
  /** The same message box, in place of the toolbar: ask without opening the sidebar. */
  const askBox = h('div', { id: 'askbox', role: 'dialog', 'aria-label': 'Ask for a change', hidden: true });
  document.body.append(askBox);
  const closeAsk = h('button', { type: 'button', class: 'btn icon ghost', html: '&times;', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => ctx.comments.setAsking(false) });
  function paintNotice() {
    const a = state.agents.find((x) => (both() ? x.status === 'signin' : x.id === state.agent));
    notice.hidden = !(state.enabled && a?.status === 'signin');
    if (!notice.hidden) notice.replaceChildren(...signIn(a));
  }
  const signIn = (a) => [h('span', null, `${a.name} is signed out. Run this in a terminal: `, h('code', null, SIGN_IN[a.id])),
    h('div', { class: 'ch-row' }, h('button', { class: 'btn', onclick: async () => { if (await copyText(SIGN_IN[a.id])) ctx.toast('Copied.'); } }, 'Copy'), h('button', { class: 'btn', 'data-fs': 'chat-check', onclick: () => post({ action: 'check' }) }, 'Check again'))];
  function paintHead() {
    const a = state.agents.find((x) => x.id === state.agent);
    const says = !state.enabled || !a ? null : state.running ? `${a.name} is working` : both() ? 'Each makes a version, you keep one' : a.status === 'ready' ? `${a.name} is connected` : `${a.name}: ${STATUS[a.status].toLowerCase()}`;
    head.replaceChildren(h('div', { class: 'ch-title' }, h('b', null, 'Agent'), says ? h('small', null, says) : null), h('div', { class: 'grow' }), ...[
      state.messages.length ? h('button', { class: 'btn icon ghost', html: NEW, title: 'New chat (clears this one; open tasks stay)', 'aria-label': 'New chat', disabled: state.running, onclick: () => post({ action: 'clear' }) }) : null,
      h('button', { class: 'btn icon ghost', html: '&times;', title: 'Close (A)', 'aria-label': 'Close', onclick: () => ctx.comments.setOpen(false) })].filter(Boolean));
  }
  function paintFoot() {
    foot.hidden = !state.enabled;
    if (foot.hidden) return;
    paintPoint();
    const asking = ctx.comments.isAsking();
    input.placeholder = asking ? 'What should change? Write it, or click the part you mean.' : both() ? 'What should change on this screen?' : state.messages.length ? `Reply to ${agentName()}…` : `Describe what ${agentName()} should change…`;
    const label = where().label;
    chip.replaceChildren(h('i', { html: SPOT }), includeWhere ? label : 'No screen attached');
    chip.title = includeWhere ? `${both() ? 'They are' : agentName() + ' is'} told you are looking at ${label}. Click to leave it out.` : 'Click to tell the agent which screen you are looking at.';
    chip.setAttribute('aria-pressed', String(includeWhere));
    const stop = h('button', { class: 'btn icon ch-stop', html: STOP, title: `Stop ${agentName(state.agent)}`, 'aria-label': 'Stop', 'data-fs': 'chat-stop', onclick: () => post({ action: 'stop' }) });
    const go = h('button', { class: 'btn icon primary ch-send', html: SEND, title: state.running ? 'Send next (Enter)' : 'Send (Enter)', 'aria-label': 'Send', 'data-fs': 'chat-send', disabled: !input.value.trim(), onclick: submit });
    buttons.replaceChildren(...[asking ? null : point, mic, state.running ? stop : null, go, asking ? closeAsk : null].filter(Boolean));
  }

  function steps(labels, live) {
    const last = labels.at(-1);
    if (labels.length === 1 && !live) return h('p', { class: 'ch-step' }, last);
    return h('details', { class: 'ch-steps' + (live ? ' live' : '') }, h('summary', null, h('span', null, live ? last : stepsLabel(labels))), ...labels.map((l) => h('p', { class: 'ch-step' }, l)));
  }
  function answer(text) {
    return blocks(text).map((b) => (b.type === 'code' ? h('pre', null, b.text) : h('div', { class: 'ch-' + b.type, html: md(b.text) })));
  }
  function row(m, forTasks) {
    if (m.role === 'user') {
      return h('div', { class: 'ch-msg ch-user' }, h('p', null, m.text),
        m.status === 'queued' ? h('span', { class: 'muted' }, 'Waiting its turn') : m.status === 'stopped' ? h('span', { class: 'muted' }, 'Not sent') : null);
    }
    if (forTasks) return tasksRow(m);
    const el = h('div', { class: 'ch-msg ch-agent-msg', title: ranWith(m) ? `${agentName(m.agent)} · ${ranWith(m)}` : null });
    // Who it is, where that changes: one agent talking needs no name on every answer.
    if (state.messages.slice(0, state.messages.indexOf(m)).findLast((x) => x.role === 'agent')?.agent !== m.agent) el.append(h('div', { class: 'ch-name' }, logo(m.agent), h('b', null, agentName(m.agent))));
    let run = [];
    const parts = m.parts || [];
    parts.forEach((p, i) => {
      if (p.type === 'step') run.push(p.label);
      if (run.length && (p.type !== 'step' || i === parts.length - 1)) { el.append(steps(run, m.status === 'running' && i === parts.length - 1)); run = []; }
      if (p.type === 'text') el.append(...answer(p.text));
    });
    if (m.status === 'running' && parts.at(-1)?.type !== 'step') el.append(h('p', { class: 'ch-working' }, h('span', null, parts.length ? 'Working…' : 'Thinking…')));
    if (m.status === 'done' && m.screen) el.append(beforeAfter(m.id, m.ended, { onShow: () => { if (m === state.messages.at(-1)) list.scrollTop = list.scrollHeight; } }));
    if (m.status === 'stopped') el.append(h('p', { class: 'muted' }, 'Stopped. Changes made before that are kept.'));
    if (m.status === 'error') el.append(h('p', { class: 'ch-error' }, m.error || 'Something went wrong.'));
    return el;
  }
  /** A turn that went through the tasks: one line to open. Each task's own thread says what was done. */
  function tasksRow(m) {
    const live = m.status === 'running', last = (m.parts || []).findLast((p) => p.type === 'step')?.label;
    const line = live ? `${agentName(m.agent)} is on your tasks${last ? ` · ${last}` : '…'}` : `${agentName(m.agent)} ${m.status === 'done' ? 'went through your tasks' : m.status === 'stopped' ? 'was stopped' : 'could not finish'}`;
    return h('div', { class: 'ch-msg ch-agent-msg' },
      h('details', { class: 'ch-run' + (live ? ' live' : '') }, h('summary', null, logo(m.agent), h('span', null, line)),
        ...(m.parts || []).flatMap((p) => (p.type === 'step' ? [h('p', { class: 'ch-step' }, p.label)] : answer(p.text)))),
      m.status === 'error' ? h('p', { class: 'ch-error' }, m.error || 'Something went wrong.') : null);
  }
  const keepDown = (fn) => {
    const down = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    fn();
    if (down) list.scrollTop = list.scrollHeight;
  };
  function put(m) {
    const el = row(m, !!state.messages[state.messages.indexOf(m) - 1]?.tasks), old = rows.get(m.id);
    const wasOpen = [...(old?.querySelectorAll('details') || [])].map((d) => d.open);
    el.querySelectorAll('details').forEach((d, i) => { d.open = !!wasOpen[i]; });
    if (old) old.replaceWith(el);
    rows.set(m.id, el);
    return el;
  }

  /** For an agent that runs in a terminal: tasks work without turning the chat on. */
  const leaveOne = () => h('div', { class: 'ch-terminal' }, h('p', null, 'Running an agent in a terminal? Tell it “listen for my comments”, then leave it tasks on the screens.'),
    h('button', { class: 'btn', 'data-fs': 'chat-leave-task', onclick: () => ctx.comments.setPinning(true) }, 'Leave a task on a screen'));
  /** Before the first message: which agent, and what turning this on allows. */
  function intro() {
    const ready = state.agents.filter((a) => a.installed);
    if (!ready.length) return h('div', { class: 'ch-intro' }, h('b', null, 'Chat with your agent here'), h('p', null, 'Install Claude Code or Codex on this computer and sign in once in a terminal. Then come back to this panel.'),
      h('button', { class: 'btn', onclick: () => post({ action: 'check' }) }, 'Check again'), leaveOne());
    return h('div', { class: 'ch-intro' }, h('b', null, 'Change this project by describing it'),
      h('p', null, 'The agent works in this project’s folder on your computer. It can edit files and run some commands without asking you first, and it uses your own plan.'),
      ...state.agents.map((a) => h('button', { class: 'ch-start', 'data-fs': 'chat-start-' + a.id, disabled: !a.installed, onclick: async () => { if (await post({ action: 'enable', agent: a.id })) input.focus(); } },
        logo(a.id), h('b', null, a.installed ? `Start with ${a.name}` : a.name), h('div', { class: 'grow' }), dot(a.status), h('span', { class: 'muted' }, STATUS[a.status]))), leaveOne());
  }

  function paint() {
    if (!state) return;
    paintHead(); paintNotice(); paintFoot(); paintOptions(); paintBar();
    const every = ctx.comments?.tasks() || [], now = new Set(activeTasks(every, state.jobs).map((x) => x.c));
    team.hidden = !now.size;
    team.replaceChildren(...[...now].map((c) => ctx.comments.taskCard(c)));
    const tasks = every.filter((c) => !now.has(c)), all = timeline(state.messages, tasks, state.since, older);
    const cards = all.items.map((x) => (x.task ? ctx.comments.taskCard(x.task) : put(x.message)));
    const more = all.older && !older ? h('button', { class: 'ch-older', onclick: () => { older = true; paint(); list.scrollTop = 0; } }, `Show ${all.older} earlier task${all.older === 1 ? '' : 's'}`) : null;
    keepDown(() => {
      if (!state.enabled) list.replaceChildren(...[intro(), more, ...cards].filter(Boolean));
      else if (!cards.length) list.replaceChildren(h('p', { class: 'muted cm-empty' }, `${state.agents.find((a) => a.id === state.agent)?.status === 'ready' ? `${agentName()} ${both() ? 'are' : 'is'} ready. ` : ''}Say what to change, in your own words. The app reloads as files are saved.`), ...(more ? [more] : []));
      else list.replaceChildren(...[more, ...cards].filter(Boolean));
    });
  }

  /** What the open tasks wait for, and a way to the first of them. */
  function paintBar() {
    const tasks = ctx.comments?.tasks() || [], busyNow = new Set(activeTasks(tasks, state.jobs).map((x) => x.c)), sum = taskSummary(tasks.filter((c) => !busyNow.has(c))), // those are listed below
      on = ctx.mp?.listening?.() || [];
    const todo = tasks.filter((c) => !c.resolved && c.task.status === 'open' && !jobOf(c.id));
    bar.hidden = !sum.length && !on.length;
    bar.replaceChildren(...[
      ...sum.map((x) => h('button', { type: 'button', class: 'ch-count st-' + x.status, title: 'Go to the first one', 'data-fs': 'chat-tasks-' + x.status, onclick: () => ctx.comments.goTo(x.first) }, x.label)),
      h('div', { class: 'grow' }),
      on.length ? h('span', { class: 'muted' }, `${on[0]} is listening`)
        : todo.length && state.enabled ? h('button', { type: 'button', class: 'btn small', 'data-fs': 'chat-run-tasks', onclick: () => startTasks(todo.map((c) => c.id)) }, todo.length === 1 ? 'Start it' : `Start ${todo.length}`) : null].filter(Boolean));
  }
  const jobOf = (id) => state?.jobs?.find((j) => j.id === id) || null;
  const startTasks = (ids) => post({ action: 'tasks', ...(ids ? { ids } : {}) });
  const tray = createTray(ctx, { open: (c) => ctx.comments.goTo(c), all: () => ctx.comments.setOpen(true, 'agent', false) });
  function paintTray() { tray.paint(state?.enabled ? activeTasks(ctx.comments?.tasks() || [], state.jobs) : [], state?.running ? state.messages.findLast((m) => m.status === 'running') : null); }
  let tasksKey = '';
  /** The tasks, who is listening, or the thread beside the chat changed. */
  function onTasks() {
    if (!visible()) stopVoice();
    root.classList.toggle('chatting', visible());
    if (!state) return;
    const key = JSON.stringify([ctx.comments.tasks(), ctx.mp?.listening?.() || []]);
    if (key !== tasksKey) { tasksKey = key; paint(); paintTray(); }
  }

  function setState(next) {
    const before = state;
    state = next;
    // The answer arrived while the panel was closed or showed a thread.
    if (before?.running && !shown()) {
      const was = before.messages.findLast((m) => m.status === 'running'), now = was && next.messages.find((m) => m.id === was.id);
      if (now && now.status !== 'running') {
        const said = now.status === 'error' ? now.error : textOf(now).split('\n').filter(Boolean).at(-1) || 'Done.';
        ctx.toast(`${agentName(now.agent)}: ${said.replace(/\*\*|`/g, '').slice(0, 180)}`, now.status === 'error' ? 'error' : 'info', 7000);
      }
    }
    if (!before && ctx.comments.isOpen('agent')) ctx.comments.setOpen(true, 'agent', false); // it opened before the chat was here
    paint();
    const at = (s) => JSON.stringify((s?.jobs || []).map((j) => [j.id, j.status, j.behind]));
    if (at(before) !== at(next)) ctx.comments.onJobs();
    if (at(before) !== at(next) || before?.running !== next.running || before?.enabled !== next.enabled) paintTray();
    if (at(before) !== at(next) || before?.running !== next.running || before?.enabled !== next.enabled || before?.agent !== next.agent || before?.both !== next.both) ctx.renderTopbar(); // the toolbar says who answers, and when it works
    if (!before !== !next || before?.enabled !== next.enabled || before?.agent !== next.agent || before?.both !== next.both) ctx.comments.onPeople(); // the panels say who takes tasks
  }

  async function load() {
    try {
      const r = await fetch('__fs/chat', { cache: 'no-store' });
      if (r.ok) setState(await r.json());
    } catch {}
  }
  root.append(panel);
  load();

  return {
    /** The chat works here (this computer, a dev server): it is the Agent panel, and lists the tasks. */
    available: () => !!state,
    onTasks,
    /** Turned on, with an agent to run: "Send to agent" can start it. */
    ready: () => !!state?.enabled && !!state.agent,
    agentName,
    /** An agent for every task that was sent, or for these. */
    runTasks: startTasks,
    job: jobOf,
    both,
    pick: (id, agent) => post({ action: 'pick', task: id, agent }),
    handOver: (id, agent) => post({ action: 'hand', task: id, agent }),
    /** The one a task can be handed to, when it is installed. */
    otherAgent: (id) => state?.agents.find((a) => a.id !== id && a.installed && state.agents.some((x) => x.id === id))?.id || null,
    stopTask: (id) => post({ action: 'stop', task: id }),
    steps,
    ask(text) { ctx.comments.leaveThread(); input.value = text; grow(); paintFoot(); input.focus(); },
    draft: () => input.value.trim(),
    clearDraft() { stopVoice(); input.value = ''; grow(); },
    running: () => !!state?.running || !!state?.jobs?.some((j) => j.status === 'running'),
    logo: () => AGENT_LOGOS[both() ? 'both' : state?.agent] || null,
    /** The ask box opens or closes: the message box goes there and back, with what is typed in it. */
    onAsking(on) {
      stopVoice(); openMenu(false);
      askBox.hidden = !on;
      (on ? askBox : panel).append(notice, foot);
      paintFoot(); grow();
      if (on) input.focus({ preventScroll: true });
    },
    /** With the sidebar open, its message box is the one to use. */
    point() { ctx.comments.leaveThread(); ctx.comments.setPinning(true); input.focus({ preventScroll: true }); },
    onClose: stopVoice,
    onOpen() { if (!shown()) return; paint(); list.scrollTop = list.scrollHeight; if (state.enabled) input.focus({ preventScroll: true }); },
    onPinning() { if (state) paintPoint(); },
    onRoute() { if (shown() || (state && ctx.comments.isAsking())) paintFoot(); },
    onEvent(data) {
      if (data.state) return setState(data.state);
      if (data.job) {
        const i = state?.jobs?.findIndex((j) => j.id === data.job.id) ?? -1;
        if (i < 0) return;
        state.jobs[i] = data.job;
        ctx.comments.onJob(data.job);
        return;
      }
      const at = state?.messages.findIndex((m) => m.id === data.message.id) ?? -1;
      if (at < 0) return;
      state.messages[at] = data.message;
      if (rows.has(data.message.id)) keepDown(() => put(data.message));
    },
    reload: load,
  };
}
