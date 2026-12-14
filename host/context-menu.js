// A stylized right-click menu for the Flowstage UI. Items are built by the caller for whatever was
// right-clicked: a screen, section, sticky, image, shape, connector, a page row, or empty canvas.
// Same surface as the dropdowns (menu.js), placed at the pointer with keyboard support.
import { h } from './util.js';

let open = null;

export function closeContext() {
  if (!open) return;
  open.close();
}

/**
 * Open a context menu at (x, y).
 * items: { label, icon?, hint?, checked?, disabled?, danger?, run() } or { sep: true }
 */
export function contextMenu({ x, y, items, label = 'Actions' }) {
  closeContext();
  const list = h('div', { class: 'fs-menu fs-context', role: 'menu', 'aria-label': label, tabindex: '-1' });
  const rows = [];
  for (const item of items || []) {
    if (!item) continue;
    if (item.sep) { list.append(h('div', { class: 'fs-menu-sep' })); continue; }
    const row = h('div', {
      class: 'fs-menu-opt' + (item.checked ? ' on' : '') + (item.disabled ? ' disabled' : '') + (item.danger ? ' danger' : ''),
      role: 'menuitem', tabindex: '-1', 'aria-disabled': String(!!item.disabled),
      'aria-checked': item.checked != null ? String(!!item.checked) : null,
      onclick: () => { if (!item.disabled) pick(item); },
      onpointermove: () => hot(row),
    },
      h('span', { class: 'fs-menu-tick', 'aria-hidden': 'true' }, item.checked ? '✓' : ''),
      item.icon ? h('span', { class: 'fs-ctx-ico', 'aria-hidden': 'true', html: item.icon }) : null,
      h('span', { class: 'fs-menu-lab' }, item.label),
      item.hint ? h('span', { class: 'fs-menu-det' }, item.hint) : null);
    if (item.disabled) row.setAttribute('aria-disabled', 'true');
    rows.push(row);
    list.append(row);
  }
  if (!rows.length) return;

  document.body.append(list);
  // Place at the pointer, flipped to stay in the window; the full height is capped with a scroll.
  const pad = 8;
  const w = list.offsetWidth, hgt = list.offsetHeight;
  let left = x, top = y;
  if (left + w + pad > innerWidth) left = Math.max(pad, x - w);
  if (top + hgt + pad > innerHeight) top = Math.max(pad, y - hgt);
  list.style.left = left + 'px';
  list.style.top = top + 'px';
  list.style.maxHeight = Math.max(120, innerHeight - top - pad) + 'px';
  list.focus({ preventScroll: true });

  let at = -1;
  const enabled = () => rows.filter((r) => r.getAttribute('aria-disabled') !== 'true');
  function hot(row) {
    if (!row || row.getAttribute('aria-disabled') === 'true') return;
    rows.forEach((r) => r.classList.toggle('hot', r === row));
    at = rows.indexOf(row);
  }
  function move(delta) {
    const on = enabled();
    if (!on.length) return;
    const i = on.indexOf(rows[at]);
    hot(on[(i + delta + on.length) % on.length]);
  }
  function pick(item) {
    close();
    item.run?.();
  }

  const onKey = (e) => {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (k === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (k === 'Home') { e.preventDefault(); hot(enabled()[0]); }
    else if (k === 'End') { e.preventDefault(); hot(enabled().at(-1)); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); const row = rows[at]; if (row && row.getAttribute('aria-disabled') !== 'true') row.click(); }
    else if (k === 'Tab') close();
    else return;
    e.stopPropagation();
  };
  const away = (e) => { if (!list.contains(e.target)) close(); };
  const gone = () => close();
  function close(refocus) {
    if (open?.list !== list) return;
    open = null;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('contextmenu', away, true);
    removeEventListener('resize', gone);
    removeEventListener('scroll', gone, true);
    removeEventListener('blur', gone);
    list.remove();
    if (refocus) document.body.focus();
  }
  open = { list, close };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', away, true);
  document.addEventListener('contextmenu', away, true);
  addEventListener('resize', gone);
  addEventListener('scroll', gone, true);
  addEventListener('blur', gone);
  // First item is hot as in the dropdowns, so Enter acts at once.
  hot(rows.find((r) => r.getAttribute('aria-disabled') !== 'true'));
  return close;
}
