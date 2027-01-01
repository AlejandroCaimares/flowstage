// Comments: the data and the operations on it, shared by the host (browser) and the CLI (Node). No DOM.
//
// A store is { comments: [Comment] }, saved as comments.json next to flowstage.json.
// Comment = { id, anchor, text, author, created, theme, device, resolved, resolvedBy, resolvedAt, replies: [Reply] }
// Reply   = { id, text, author, created, kind?: 'agent', says?: 'question' | 'done' } (says: the agent asked, or finished, with it)
// A comment for the agent (a task) also has:
//   task    = { to: 'agent' | a name, status: 'open' | 'working' | 'question' | 'done', by?, at? }
//   context = what was under the pin when it was left, from the app's bridge: { target, within, tag, selector, text,
//             rect, styles, source: { framework, components, file }, path, title } (see ops.inspect in the bridge)
// anchor  = where the pin sits, in device px of the screen it was left on:
//   { view: 'canvas' | 'prototype' | 'flow', x, y,
//     screen?: id,            // a screen from the manifest (canvas, or a prototype showing that screen)
//     surface?: id, path?,    // a prototype app showing a state that is not a listed screen
//     flow?: id, step?: n,    // a flow, after n steps
//     whole?: true,           // about the whole screen: x, y only say where its pin is shown
//     scope?: 'step' | 'flow' } // no pin: a note on step n as a whole, or on the whole flow (no x, y or target)
//
// Every change is an op, so the same log can be applied locally, sent to the dev server,
// or carried in a file from a shared copy and merged back with `flowstage comments import`.

export const emptyStore = () => ({ comments: [] });

export function newId(prefix = 'c') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** Apply one op to a store (in place). Ops are idempotent: applying one twice changes nothing. Returns true if it changed something. */
export function applyOp(store, op) {
  if (!store || !Array.isArray(store.comments)) throw new Error('not a comments store');
  const find = (id) => store.comments.find((c) => c.id === id);
  switch (op && op.op) {
    case 'add': {
      const c = op.comment;
      if (!c || !c.id || typeof c.text !== 'string' || !c.anchor) throw new Error('add: comment needs id, text and anchor');
      if (find(c.id)) return false;
      store.comments.push({ ...c, resolved: !!c.resolved, replies: Array.isArray(c.replies) ? c.replies : [] });
      return true;
    }
    case 'reply': {
      const c = find(op.parent);
      const r = op.reply;
      if (!c || !r || !r.id || typeof r.text !== 'string') return false;
      c.replies ||= []; // comments.json can be written by hand
      if (c.replies.some((x) => x.id === r.id)) return false;
      c.replies.push(r);
      return true;
    }
    case 'resolve': {
      const c = find(op.id);
      if (!c || !!c.resolved === !!op.resolved) return false;
      c.resolved = !!op.resolved;
      if (c.resolved) { c.resolvedBy = op.by || null; c.resolvedAt = op.at || new Date().toISOString(); }
      else { delete c.resolvedBy; delete c.resolvedAt; }
      return true;
    }
    case 'task': {
      // A task's status: the agent starts it, asks a question, or finishes it; the person sends it back.
      const c = find(op.id);
      if (!c || !c.task || !TASK_STATUS.includes(op.status) || c.task.status === op.status) return false;
      c.task = { ...c.task, status: op.status, by: op.by || null, at: op.at || new Date().toISOString() };
      return true;
    }
    case 'send': {
      // "Send to agent": the comment becomes a task (if it isn't one) and goes on the agent's list now.
      // An agent waiting with `flowstage wait` wakes up for it.
      const c = find(op.id);
      if (!c || c.resolved) return false;
      if (c.task && c.task.status === 'open' && c.task.sent) return false;
      c.task = { ...(c.task || { to: op.to || 'agent' }), status: 'open', sent: op.at || new Date().toISOString(), sentBy: op.by || null };
      return true;
    }
    case 'edit': {
      const c = find(op.parent || op.id);
      if (!c) return false;
      const t = op.parent ? c.replies.find((r) => r.id === op.id) : c;
      if (!t || t.text === op.text) return false;
      t.text = String(op.text);
      t.edited = op.at || new Date().toISOString();
      return true;
    }
    case 'delete': {
      if (op.parent) {
        const c = find(op.parent);
        if (!c) return false;
        const n = c.replies.length;
        c.replies = c.replies.filter((r) => r.id !== op.id);
        return c.replies.length !== n;
      }
      const n = store.comments.length;
      store.comments = store.comments.filter((c) => c.id !== op.id);
      return store.comments.length !== n;
    }
    default:
      throw new Error(`unknown op ${JSON.stringify(op && op.op)}`);
  }
}

export function applyOps(store, ops) {
  let changed = 0;
  for (const op of ops || []) if (applyOp(store, op)) changed++;
  return changed;
}

/** Parse comments.json text (or an object); anything unreadable is an error, a missing list is empty. */
export function readStore(textOrObj) {
  const o = typeof textOrObj === 'string' ? JSON.parse(textOrObj || '{}') : textOrObj || {};
  return { ...o, comments: Array.isArray(o.comments) ? o.comments : [] };
}

/** A file of ops someone made in a shared copy, to send back. */
export const opsFile = (ops, meta = {}) => ({ flowstage: 'comments', version: 1, exported: new Date().toISOString(), ...meta, ops });

export const TASK_STATUS = ['open', 'working', 'question', 'done'];
export const TASK_LABEL = { open: 'To do', working: 'Working', question: 'Question', done: 'Done · review' };
/** Sent to the agent and not picked up yet. */
export const isSent = (c) => !!(c && c.task && !c.resolved && c.task.status === 'open' && c.task.sent);

/** When a thread was last written in: its newest reply, or the comment itself. */
export const lastActivity = (c) => [c.created, ...(c.replies || []).map((r) => r.created)].reduce((at, x) => Math.max(at, Date.parse(x) || 0), 0);

/** "@claude make this orange" → { to: 'claude', text: 'make this orange' }; "@agent …" → to: 'agent'. Names: the agents to recognise. */
export function mentionOf(text, names = []) {
  const m = /^\s*@([\w.-]+)[\s,:]*/.exec(text || '');
  if (!m) return null;
  const who = m[1].toLowerCase();
  const known = ['agent', 'ai', ...names.map((n) => String(n).toLowerCase())];
  if (!known.includes(who)) return null;
  return { to: who === 'ai' ? 'agent' : who, text: text.slice(m[0].length) };
}

/** Is this task for an agent called name? ('agent' = any agent.) */
export const taskFor = (c, name) => !!c.task && (!name || c.task.to === 'agent' || c.task.to.toLowerCase() === String(name).toLowerCase());

/** The host link that shows where a comment was left. */
export function hashOf(anchor) {
  const a = anchor || {};
  if (a.view === 'flow' && a.scope === 'flow') return `#/flow/${encodeURIComponent(a.flow)}`;
  if (a.view === 'tokens' || a.view === 'components' || a.view === 'docs') {
    const params = new URLSearchParams();
    if (a.page) params.set('page', a.page);
    if (a.doc) params.set('focus', a.doc);
    if (a.token) params.set('token', a.token);
    return '#/canvas' + (params.size ? '?' + params : '');
  }
  if (a.view === 'flow') return `#/flow/${encodeURIComponent(a.flow)}?` + new URLSearchParams({ step: a.step || 0, ...(a.iteration && { iteration: a.iteration }) });
  if (a.view === 'canvas' && a.screen) return `#/canvas?focus=${encodeURIComponent(a.screen)}${a.page ? '&page=' + encodeURIComponent(a.page) : ''}`;
  if (a.screen) return `#/prototype?screen=${encodeURIComponent(a.screen)}&solo=auto`;
  return `#/prototype?app=${encodeURIComponent(a.surface || '')}&path=${encodeURIComponent(a.path || '')}`;
}

/** A comment with no pin, on a flow step or a whole flow: the key of the row it belongs to in the Flows panel. */
export const scopeKey = (a) => (a && a.view === 'flow' && a.scope ? (a.scope === 'flow' ? `flow:${a.flow}` : `step:${a.flow}:${a.step || 0}`) : null);

/** Where a comment sits, in words: "Canvas · Cart", "Flow · Order a latte · step 4". */
export function placeOf(anchor, manifest) {
  const a = anchor || {};
  const screen = (manifest.screens || []).find((s) => s.id === a.screen);
  const flow = (manifest.flows || []).find((f) => f.id === a.flow);
  if (a.view === 'flow' && a.scope === 'flow') return `Flow · ${flow ? flow.title || flow.id : a.flow}`;
  if (a.view === 'flow') {
    const st = flow && flow.steps && flow.steps[(a.step || 0) - 1];
    return `Flow · ${flow ? flow.title || flow.id : a.flow} · step ${a.step || 0}${a.iteration ? ` · Variant ${a.iteration}` : ''}${a.scope === 'step' && st && st.title ? ' · ' + st.title : ''}`;
  }
  if (a.view === 'tokens') return 'Tokens page';
  if (a.view === 'components') return 'Components page';
  if (a.view === 'docs') return 'Docs page';
  const where = screen ? screen.title || screen.id : a.screen || a.path || a.surface || 'screen';
  return `${a.view === 'canvas' ? 'Canvas' : 'Prototype'} · ${where}`;
}

const KINDS = { button: 'button', a: 'link', input: 'field', textarea: 'field', select: 'menu', img: 'picture', svg: 'icon', h1: 'title', h2: 'title', h3: 'title', h4: 'title', p: 'text', label: 'label', li: 'row' };
/** What a person would call the part under a pin: “Place order” button, before its name in the code. */
export function partName(info) {
  if (!info) return '';
  if (['body', 'html'].includes(info.tag)) return 'Whole screen';
  const kind = KINDS[info.tag], text = (info.text || '').trim();
  if (kind && text && text.length <= 32) return `“${text}” ${kind}`;
  // A part inside a named one has the name of the whole: say its own words first.
  if (info.target && info.within?.[0] === info.target && text) return `“${text.slice(0, 30)}${text.length > 30 ? '…' : ''}”`;
  return info.target?.replace(/[-_]+/g, ' ') || info.source?.components?.[0] || (text ? `“${text.slice(0, 30)}${text.length > 30 ? '…' : ''}”` : kind || info.tag || '');
}
