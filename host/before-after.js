// The screen before and after an agent changed it (bin/task-pictures.mjs takes them). Shows itself once both are there.
import { h } from './util.js';

const PHONE = 0.8; // narrower than this (width / height): show the part that was asked about, not the whole height

/** id: a task or a chat answer. at: changes when there is a newer picture. y: the spot it is about, in px of a screen this wide. */
export function beforeAfter(id, at, { y = 0, width = 0, onShow } = {}) {
  const src = (side) => `__fs/task-picture.png?${new URLSearchParams({ id, side, at: at || '' })}`;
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
  function closer(e) {
    e.stopPropagation();
    const big = h('dialog', { class: 'ba-big', 'aria-label': 'Before and after', onclick: () => big.close(), onclose: () => big.remove() },
      ...[['before', 'Before'], ['after', 'After']].map(([n, l]) => h('figure', null, h('img', { src: src(n), alt: `${l} the change` }), h('figcaption', null, l))));
    big.addEventListener('keydown', (ev) => ev.stopPropagation());
    document.body.append(big); big.showModal();
  }
  el.append(side('before', 'Before'), side('after', 'After'));
  return el;
}
