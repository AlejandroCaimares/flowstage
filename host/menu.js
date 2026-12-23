// A dropdown that looks like the rest of Flowstage (the browser's own <select> menu can't be styled, sized or kept open across a repaint).
// menu({ items, value, onPick, title, class }) -> the trigger button.
// items: { value, label, detail?, group?, action? }. An `action` item is a command (not a value): it sits below a divider and never shows as picked.
import { h } from './util.js';

let open = null; // the one menu showing: { close }

export function closeMenu() { open && open.close(); }

export function menu({ items, value, onPick, title, class: cls = '', menuClass = '', align = 'left' }) {
  const cur = items.find((i) => i.value === value && !i.action);
  const btn = h('button', { type: 'button', class: `fs-menu-btn fs-select ${cls}`, title, 'aria-haspopup': 'listbox', 'aria-expanded': 'false' },
    h('span', { class: 'fs-menu-cur' }, cur ? cur.label : ''),
    h('span', { class: 'fs-menu-chev', 'aria-hidden': 'true' }));
  const show = () => {
    closeMenu();
    const list = h('div', { class: 'fs-menu' + (menuClass ? ' ' + menuClass : ''), role: 'listbox', tabindex: '-1' });
    const opts = [];
    let lastGroup, sawAction = false;
    for (const it of items) {
      if (it.action && !sawAction) { sawAction = true; if (list.childElementCount) list.append(h('div', { class: 'fs-menu-sep' })); }
      else if (!it.action && it.group && it.group !== lastGroup) list.append(h('div', { class: 'fs-menu-group' }, it.group));
      if (!it.action) lastGroup = it.group;
      const picked = !it.action && it.value === value;
      const row = h('div', { class: 'fs-menu-opt' + (picked ? ' on' : '') + (it.action ? ' act' : '') + (it.icon ? ' has-ico' : ''), role: 'option', 'aria-selected': String(picked), 'data-i': String(opts.length) },
        it.action ? null : h('span', { class: 'fs-menu-tick' }, picked ? '✓' : ''),
        it.icon ? h('span', { class: 'fs-menu-ico', 'aria-hidden': 'true', html: it.icon }) : null,
        h('span', { class: 'fs-menu-lab' }, it.label),
        it.detail ? h('span', { class: 'fs-menu-det' }, it.detail) : null);
      row.addEventListener('pointermove', () => hot(opts.indexOf(row)));
      row.addEventListener('click', () => { const v = it; close(); onPick(v.value, v); });
      opts.push(row);
      list.append(row);
    }
    // A clear sheet under the menu: a click anywhere (even into an app's iframe, which never reaches this page) just closes it.
    const sheet = h('div', { class: 'fs-menu-sheet' });
    sheet.addEventListener('pointerdown', (e) => { e.preventDefault(); close(); });
    sheet.addEventListener('contextmenu', (e) => { e.preventDefault(); close(); });
    // A modal dialog makes siblings in the body inert.
    (btn.closest('dialog[open]') || document.body).append(sheet, list);
    list.focus({ preventScroll: true });
    // Place under the button; flip above when there is no room; keep inside the window.
    const r = btn.getBoundingClientRect(), pad = 8;
    const w = Math.max(list.offsetWidth, r.width), hgt = list.offsetHeight;
    const below = innerHeight - r.bottom - pad, above = r.top - pad;
    const up = hgt > below && above > below;
    const maxH = Math.max(120, up ? above : below);
    list.style.maxHeight = maxH + 'px';
    const hh = Math.min(hgt, maxH);
    let x = align === 'right' ? r.right - w : r.left;
    x = Math.max(pad, Math.min(x, innerWidth - w - pad));
    list.style.minWidth = r.width + 'px';
    list.style.left = x + 'px';
    list.style.top = (up ? r.top - hh - 4 : r.bottom + 4) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    let at = -1;
    function hot(i) {
      if (i < 0 || i >= opts.length) return;
      opts[at]?.classList.remove('hot'); at = i; opts[i].classList.add('hot'); opts[i].scrollIntoView({ block: 'nearest' });
    }
    const start = opts.findIndex((o) => o.classList.contains('on'));
    hot(start >= 0 ? start : 0);
    if (start > 0) list.scrollTop = Math.max(0, opts[start].offsetTop - hh / 2);
    let typed = '', typedAt = 0;
    const onKey = (e) => {
      const k = e.key;
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (k === 'ArrowDown') { e.preventDefault(); hot(Math.min(opts.length - 1, at + 1)); }
      else if (k === 'ArrowUp') { e.preventDefault(); hot(Math.max(0, at - 1)); }
      else if (k === 'Home') { e.preventDefault(); hot(0); }
      else if (k === 'End') { e.preventDefault(); hot(opts.length - 1); }
      else if (k === 'Enter' || k === ' ') { e.preventDefault(); opts[at]?.click(); }
      else if (k === 'Tab') close();
      else if (k.length === 1 && !e.metaKey && !e.ctrlKey) { // type to jump
        const now = Date.now(); typed = now - typedAt > 700 ? k.toLowerCase() : typed + k.toLowerCase(); typedAt = now;
        const i = items.findIndex((it) => it.label.toLowerCase().startsWith(typed));
        if (i >= 0) hot(i);
      }
      else return;
      e.stopPropagation();
    };
    const away = (e) => { if (!list.contains(e.target) && !btn.contains(e.target)) close(); };
    const gone = (e) => { if (!list.contains(e.target)) close(); };
    function close(refocus) {
      if (open?.list !== list) return;
      open = null;
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', away, true);
      removeEventListener('resize', close); removeEventListener('scroll', gone, true);
      list.remove(); sheet.remove();
      btn.setAttribute('aria-expanded', 'false');
      if (refocus && btn.isConnected) btn.focus();
    }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', away, true);
    addEventListener('resize', close); addEventListener('scroll', gone, true);
    open = { list, close };
  };
  btn.addEventListener('click', () => { if (open && btn.getAttribute('aria-expanded') === 'true') closeMenu(); else show(); });
  btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } });
  btn.open = show;
  return btn;
}
