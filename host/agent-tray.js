// The agents at work, in a row above the toolbar: one pill per task, and one for the chat while it answers.
import { h } from './util.js';
import { AGENT_LOGOS } from './agent-logos.js';

const ALL = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="2.4"/><path d="M9.8 3v10"/></svg>';
const CALL = { choose: 'Pick one', question: 'Answer', done: 'Review', stuck: 'Stuck', waiting: 'Waiting', stopped: 'Stopped' };
const SHOWN = 4;

export function createTray(ctx, { open, all }) {
  const el = h('div', { id: 'agent-tray', role: 'group', 'aria-label': 'Agents at work', hidden: true });
  document.body.append(el);
  let key = '';
  return {
    /** list: activeTasks(); chat: the answer being written in the chat, if any. */
    paint(list, chat) {
      const next = JSON.stringify([list.map((x) => [x.c.id, x.c.text, x.state, x.job?.agent || x.c.task.by]), chat?.agent]);
      if (next === key) return;
      key = next;
      const old = new Set([...el.querySelectorAll('[data-task]')].map((x) => x.dataset.task));
      el.hidden = !list.length && !chat;
      document.documentElement.classList.toggle('has-tray', !el.hidden);
      const pill = (id, face, text, state, go) => h('button', { type: 'button', class: `tray-pill st-${state}${old.has(id) ? '' : ' in'}`, 'data-task': id, 'data-fs': 'tray-' + id, title: CALL[state] ? `${CALL[state]}: ${text}` : text, onclick: go },
        face, h('span', { class: 'tray-text' }, text), CALL[state] ? h('b', null, CALL[state]) : null);
      el.replaceChildren(...[
        h('button', { type: 'button', class: 'tray-pill tray-all', 'data-fs': 'tray-all', title: 'All agents (A)', 'aria-label': 'All agents', onclick: all, html: ALL }),
        ...list.slice(0, SHOWN).map(({ c, state }) => pill(c.id, ctx.comments.taskFace(c), c.text, state, () => open(c))),
        chat ? pill('chat', h('i', { class: 'cm-face st-working', html: AGENT_LOGOS[chat.agent] || '' }), 'Chat', 'working', all) : null,
        list.length > SHOWN ? h('button', { type: 'button', class: 'tray-pill tray-more', onclick: all }, `+${list.length - SHOWN}`) : null].filter(Boolean));
    },
  };
}
