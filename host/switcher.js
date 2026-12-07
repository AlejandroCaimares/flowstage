// The project switcher: click the project's name in the header for the other projects on this computer.
// Each project runs on its own port, so switching is going to that address (the projects home starts it when it's stopped).
import { h, esc } from './util.js';

const GRID = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/></svg>';
export const CHEVRON = '<svg class="sw-chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>';

export function createSwitcher(ctx) {
  let el = null, data = null, q = '', anchor = null, sel = 0;

  // A dev server started before this Flowstage had projects has no __fs/home: say so instead of a vague failure.
  const OLD = 'This project\'s dev server is older than the projects home: restart flowstage dev (Ctrl+C, then run it again).';
  async function home() {
    const r = await fetch('__fs/home', { method: 'POST' });
    const o = /json/.test(r.headers.get('content-type') || '') ? await r.json().catch(() => ({})) : null;
    if (!o) throw new Error(OLD);
    if (!o.url) throw new Error(o.error || 'Could not start flowstage home.');
    return o.url;
  }
  async function goAll() { try { location.href = await home(); } catch (e) { ctx.toast(e.message, 'error'); } }
  async function goTo(p) {
    if (p.id === data.current) return close();
    if (p.running) { location.href = `http://localhost:${p.port}/`; return; }
    try { location.href = `${await home()}#/open/${p.id}`; } catch (e) { ctx.toast(e.message, 'error'); }
  }

  const logo = (p) => p.hasLogoFile ? `<img src="__fs/plogo/${p.id}" alt="">`
    : p.logo && /^<svg/i.test(p.logo) ? `<img src="data:image/svg+xml;utf8,${encodeURIComponent(p.logo)}" alt="">`
    : p.logo && /^(data:|https?:)/.test(p.logo) ? `<img src="${esc(p.logo)}" alt="">`
    : `<span>${esc(p.logo || (p.name || '?')[0].toUpperCase())}</span>`;

  function paint() {
    if (!el) return;
    const list = (data?.projects || []).filter((p) => !q || (p.name + ' ' + p.display).toLowerCase().includes(q.toLowerCase()));
    sel = Math.min(sel, list.length);
    el.innerHTML = '';
    const input = h('input', { class: 'sw-q', placeholder: 'Switch project…', value: q, oninput: (e) => { q = e.target.value; sel = 0; paint(); el.querySelector('.sw-q').focus(); } });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, list.length); paint(); el.querySelector('.sw-q').focus(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); paint(); el.querySelector('.sw-q').focus(); e.preventDefault(); }
      else if (e.key === 'Enter') { if (sel === 0) goAll(); else goTo(list[sel - 1]); }
      else if (e.key === 'Escape') close();
    });
    el.append(...[
      h('button', { class: 'sw-it sw-all' + (sel === 0 ? ' on' : ''), onclick: goAll, html: `<span class="sw-lg sw-grid">${GRID}</span><b>All projects</b><span class="sw-k">⌘⇧P</span>` }),
      h('hr'),
      h('label', { class: 'sw-search', html: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg>' }, input),
      h('div', { class: 'sw-lbl' }, data ? 'Recent' : 'Loading…'),
      ...list.map((p, i) => h('button', { class: 'sw-it' + (p.id === data.current ? ' cur' : '') + (sel === i + 1 ? ' on' : ''), title: p.display, onclick: () => goTo(p),
        html: `<span class="sw-lg">${logo(p)}</span><span class="sw-nm">${esc(p.name)}</span><span class="sw-k"><i class="sw-dot${p.running ? '' : ' off'}"></i>:${p.port}</span>` })),
      data?.old ? h('div', { class: 'sw-none' }, OLD) : data && !list.length ? h('div', { class: 'sw-none' }, q ? 'No project matches.' : 'No other projects yet.') : null,
    ].filter(Boolean));
    const r = anchor.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(innerWidth - 328, r.left + r.width / 2 - 160))}px`;
    el.style.top = `${r.bottom + 8}px`;
  }

  async function open(a) {
    anchor = a; q = ''; sel = 0;
    el = h('div', { class: 'float switcher' });
    document.body.append(el);
    paint();
    setTimeout(() => el?.querySelector('.sw-q')?.focus(), 0);
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    try { const r = await fetch('__fs/projects', { cache: 'no-store' }); data = /json/.test(r.headers.get('content-type') || '') ? await r.json() : { projects: [], old: true }; } catch { data = { projects: [], old: true }; }
    paint();
    el?.querySelector('.sw-q')?.focus();
  }
  function outside(e) { if (el && !el.contains(e.target) && !anchor.contains(e.target)) close(); }
  function close() { el?.remove(); el = null; document.removeEventListener('pointerdown', outside, true); anchor?.classList.remove('on'); }
  const toggle = (a) => { if (el) close(); else { a.classList.add('on'); open(a); } };

  // ⌘⇧P (Ctrl+Shift+P): all projects.
  window.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); goAll(); } });
  return { toggle, close, isOpen: () => !!el };
}
