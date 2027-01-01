// The screen before and after an agent changed it (bin/task-pictures.mjs takes them). Shows itself once both are there.
// Also two agents' versions of one screen, to pick from.
import { h } from './util.js';
import { AGENTS } from './chat-core.js';
import { AGENT_LOGOS } from './agent-logos.js';

const PHONE = 0.8; // narrower than this (width / height): show the part that was asked about, not the whole height

const picture = (id, side, at) => `__fs/task-picture.png?${new URLSearchParams({ id, side, at: at || '' })}`;
/** Side by side, full size. sides: [[name, label]] */
function compare(id, at, sides, label) {
  const big = h('dialog', { class: 'ba-big', 'aria-label': label, onclick: () => big.close(), onclose: () => big.remove() },
    ...sides.map(([n, l]) => h('figure', null, h('img', { src: picture(id, n, at), alt: l, onerror: (e) => e.target.closest('figure').remove() }), h('figcaption', null, l))));
  big.addEventListener('keydown', (ev) => ev.stopPropagation());
  document.body.append(big); big.showModal();
}

/** list: [{ agent, status, text, error, at }]. pick(agent): the person keeps that one. */
export function versions(id, list, { pick, onShow } = {}) {
  const good = list.filter((v) => v.status === 'done');
  return h('div', { class: 'vs' }, ...list.map((v) => {
    const name = AGENTS[v.agent], ok = v.status === 'done';
    const img = ok ? h('img', { alt: `${name}’s version`, decoding: 'async', src: picture(id, v.agent, v.at), onload: () => onShow?.(), onerror: () => img.parentElement.remove() }) : null;
    return h('section', { class: 'vs-one', 'aria-label': `${name}’s version` },
      img ? h('button', { type: 'button', class: 'vs-look', title: 'Compare closer', 'data-fs': 'look-closer', onclick: (e) => { e.stopPropagation(); compare(id, v.at, [['now', 'Now'], ...good.map((x) => [x.agent, AGENTS[x.agent]])], 'The versions'); } }, img) : null,
      h('div', { class: 'vs-name' }, h('i', { class: 'ch-logo', html: AGENT_LOGOS[v.agent] }), h('b', null, name),
        ok ? h('button', { type: 'button', class: 'btn small', 'data-fs': 'pick-' + v.agent, 'aria-label': `Keep ${name}’s version`, onclick: () => pick(v.agent) }, 'Keep') : null),
      h('p', { title: ok ? v.text : null }, ok ? v.text : `Could not finish. ${v.error || ''}`));
  }));
}

/** id: a task or a chat answer. at: changes when there is a newer picture. y: the spot it is about, in px of a screen this wide. */
export function beforeAfter(id, at, { y = 0, width = 0, onShow } = {}) {
  const src = (side) => picture(id, side, at);
  const el = h('div', { class: 'ba', hidden: true });
  let ready = 0;
  const side = (name, label) => {
    const img = h('img', { alt: `${label} the change`, decoding: 'async' });
    img.addEventListener('load', () => {
      const tall = img.naturalWidth / img.naturalHeight < PHONE;
      el.classList.toggle('wide', !tall);
      if (++ready < 2) return;
      el.hidden = false;
      if (tall && y && width) for (const x of el.querySelectorAll('img')) {
        const high = x.clientWidth * x.naturalHeight / x.naturalWidth, over = high - x.clientHeight; // how much is cut off
        if (over > 0) x.style.objectPosition = `50% ${Math.min(100, Math.max(0, (y * x.clientWidth / width - x.clientHeight / 2) / over * 100))}%`;
      }
      onShow?.();
    });
    img.src = src(name);
    return h('figure', null, h('button', { type: 'button', title: 'Look closer', 'data-fs': 'look-closer', onclick: closer }, img), h('figcaption', null, label));
  };
  function closer(e) { e.stopPropagation(); compare(id, at, [['before', 'Before'], ['after', 'After']], 'Before and after'); }
  el.append(side('before', 'Before'), side('after', 'After'));
  return el;
}
