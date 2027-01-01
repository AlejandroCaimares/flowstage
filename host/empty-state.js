// A shared, richer empty state for the Tokens, Components and Docs pages: a title, one line of copy, and cards for every
// place the content can come from. A card is a button when there is something to run, a plain tile when it is just where
// files go. Titles are black (--text); the line under each is grey (--sub).
import { h } from './util.js';

const ico = (d) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const SOURCE_ICONS = {
  files: ico('<path d="M4 1.8h4.6L12 5.2V14a.8.8 0 0 1-.8.8H4a.8.8 0 0 1-.8-.8V2.6a.8.8 0 0 1 .8-.8z"/><path d="M8.4 1.8v3.6H12"/>'),
  figma: ico('<path d="M6.1 1.9h1.9v4.2H6.1a2.1 2.1 0 1 1 0-4.2zM8 1.9h1.9a2.1 2.1 0 1 1 0 4.2H8zM6.1 6.1h1.9v4.2H6.1a2.1 2.1 0 1 1 0-4.2zM8 6.1h1.9a2.1 2.1 0 1 1-1.9 2.1zM6.1 10.3h1.9v2.1a2.1 2.1 0 1 1-1.9-2.1z"/>'),
  markdown: ico('<rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1.4"/><path d="M4.3 10.4V5.9l1.8 1.9 1.8-1.9v4.5M9.8 5.9v4.5M8.6 9l1.2 1.5L11 9"/>'),
  library: ico('<rect x="2" y="2.4" width="5" height="5" rx="1"/><rect x="9" y="2.4" width="5" height="3.1" rx="1"/><rect x="9" y="7.7" width="5" height="5.9" rx="1"/><rect x="2" y="9.6" width="5" height="4" rx="1"/>'),
  screens: ico('<rect x="1.8" y="2.2" width="8" height="11.6" rx="1.5"/><path d="M4.4 11.4h2.8"/><rect x="10.4" y="4.4" width="3.8" height="9.4" rx="1"/>'),
  storybook: ico('<path d="M3 3.2c2.2-.7 4.1-.7 5 .2v9.2c-.9-.9-2.8-.9-5-.2zM13 3.2c-2.2-.7-4.1-.7-5 .2v9.2c.9-.9 2.8-.9 5-.2z"/>'),
  gallery: ico('<rect x="2" y="2.4" width="5" height="4" rx="1"/><rect x="9" y="2.4" width="5" height="4" rx="1"/><rect x="2" y="9" width="5" height="4.6" rx="1"/><rect x="9" y="9" width="5" height="4.6" rx="1"/>'),
  docs: ico('<path d="M3.4 1.8h6.2L12.6 5v9.2H3.4z"/><path d="M9.4 1.8V5h3.2M5.3 8h5.4M5.3 10.6h5.4"/>'),
  tokens: ico('<circle cx="8" cy="8" r="5.7"/><path d="M8 4.6v6.8M4.6 8h6.8"/>'),
};

/**
 * opts: title, copy, actions[], footer?, tag?
 * action: { icon, label, detail, onclick?, disabled?, primary?, pending?, onPending? }
 * Returns the `.tk-empty` element.
 */
export function emptyState({ tag, title, copy, actions = [], footer = null }) {
  return h('div', { class: 'tk-empty tk-empty-rich' },
    tag ? h('span', { class: 'tk-empty-tag' }, tag) : null,
    h('h2', null, title),
    copy ? h('p', { class: 'tk-empty-copy' }, copy) : null,
    actions.length ? h('div', { class: 'tk-source-grid' }, ...actions.filter(Boolean).map(sourceCard)) : null,
    footer || null);
}

function sourceCard(action) {
  const live = !!action.onclick && !action.disabled;
  const attrs = { 'data-cm-thread': action.thread || null, class: 'tk-source' + (live ? ' actionable' : '') + (action.primary ? ' primary' : '') + (action.disabled ? ' disabled' : '') + (action.pending ? ' pending' : '') };
  if (live) { attrs.type = 'button'; attrs.onclick = action.onclick; }
  return h(live ? 'button' : 'div', attrs,
    h('span', { class: 'tk-source-ico', 'aria-hidden': 'true', html: action.icon || SOURCE_ICONS.files }),
    h('span', { class: 'tk-source-text' },
      h('b', null, action.label),
      action.detail ? h('span', null, action.detail) : null),
    live ? h('span', { class: 'tk-source-go', 'aria-hidden': 'true' }, '→') : null);
}
