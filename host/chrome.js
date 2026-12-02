// System UI the app doesn't draw: device bodies, status bars, cutouts, navigation, keyboards.
// iOS / iPadOS / Android lookalikes, close enough to judge a design in context.
import { h } from './util.js';

// ---------- status bar icons ----------
const ios = {
  cell: `<svg width="18" height="12" viewBox="0 0 18 12"><g fill="currentColor"><rect x="0" y="7.5" width="3" height="4.5" rx=".9"/><rect x="5" y="5" width="3" height="7" rx=".9"/><rect x="10" y="2.5" width="3" height="9.5" rx=".9"/><rect x="15" y="0" width="3" height="12" rx=".9"/></g></svg>`,
  wifi: `<svg width="16" height="12" viewBox="0 0 16 12"><g fill="currentColor"><path d="M8 2.2c2.3 0 4.4.9 6 2.4l1.3-1.3A10.3 10.3 0 0 0 8 .3 10.3 10.3 0 0 0 .7 3.3L2 4.6a8.4 8.4 0 0 1 6-2.4z"/><path d="M8 5.6c1.4 0 2.6.5 3.6 1.4l1.3-1.3A7 7 0 0 0 8 3.7a7 7 0 0 0-4.9 2l1.3 1.3c1-.9 2.2-1.4 3.6-1.4z"/><path d="M8 9l2.2-2.2a3.2 3.2 0 0 0-4.4 0z" transform="translate(0 1.4)"/></g></svg>`,
  battery: (pct = 100) => `<svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.8" fill="none" stroke="currentColor" opacity=".38"/><rect x="2" y="2" width="${(20 * pct) / 100}" height="9" rx="2.4" fill="currentColor"/><path d="M25 4.3v4.4c.9-.3 1.5-1.2 1.5-2.2s-.6-1.9-1.5-2.2z" fill="currentColor" opacity=".4"/></svg>`,
};
const android = {
  wifi: `<svg width="16" height="13" viewBox="0 0 16 13"><path d="M8 13 .8 5.3A10.4 10.4 0 0 1 8 2.6c2.8 0 5.3 1 7.2 2.7z" fill="currentColor"/></svg>`,
  cell: `<svg width="14" height="14" viewBox="0 0 14 14"><path d="M14 0v14H0z" fill="currentColor"/></svg>`,
  battery: `<svg width="8" height="15" viewBox="0 0 8 15"><rect x="2.4" y="0" width="3.2" height="3" rx=".5" fill="currentColor"/><rect x="0" y="2" width="8" height="13" rx="1.5" fill="currentColor"/></svg>`,
  dot: `<svg width="6" height="6" viewBox="0 0 6 6"><circle cx="3" cy="3" r="3" fill="currentColor"/></svg>`,
};

const DAY = 'Mon Jun 9';

/** The status bar for a device, sized to its top safe area. */
export function statusBar(d) {
  const sb = h('div', { class: `fs-sys fs-status os-${d.os} cut-${d.cutout}`, style: `height:${d.safeTop}px` });
  if (d.os === 'android') {
    sb.innerHTML = `<span class="l"><span class="t">9:41</span></span><span class="r">${android.wifi}${android.cell}${android.battery}</span>`;
  } else if (d.os === 'ipados') {
    sb.innerHTML = `<span class="l"><span class="t">9:41</span><span class="day">${DAY}</span></span><span class="r">${ios.wifi}<span class="pct">100%</span>${ios.battery()}</span>`;
  } else if (d.cutout === 'none') {
    // Classic iOS (home-button iPhones): signal left, time centered, battery right.
    sb.innerHTML = `<span class="l">${ios.cell}${ios.wifi}</span><span class="t c">9:41</span><span class="r"><span class="pct">100%</span>${ios.battery()}</span>`;
  } else {
    // Both halves centre on the Dynamic Island's midline, either side of it.
    sb.innerHTML = `<span class="row"><span class="l"><span class="t">9:41</span></span><span class="gap"></span><span class="r">${ios.cell}${ios.wifi}${ios.battery()}</span></span>`;
  }
  return sb;
}

/** Cutout drawn over the screen (island, punch-hole camera). */
export function cutout(d) {
  if (d.cutout === 'island') return h('div', { class: 'fs-island' });
  if (d.cutout === 'punch') return h('div', { class: 'fs-punch', style: `top:${Math.round(d.safeTop / 2) - 6}px` });
  return null;
}

/** Bottom system UI: iOS home indicator, Android gesture pill or 3-button bar. */
export function navBar(d) {
  if (d.nav === 'indicator') return h('div', { class: 'fs-sys fs-home' });
  if (d.nav === 'gesture') return h('div', { class: 'fs-sys fs-gesture', style: `height:${d.safeBottom}px` }, h('i'));
  if (d.nav === 'buttons') {
    const nb = h('div', { class: 'fs-sys fs-navbtns', style: `height:${d.safeBottom}px` });
    nb.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18"><path d="M13.5 3.2v11.6L3.8 9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
      <svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>
      <svg width="18" height="18" viewBox="0 0 18 18"><rect x="3.4" y="3.4" width="11.2" height="11.2" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
    return nb;
  }
  return null;
}

/** The device body: bezel, finish, side buttons, and SE-style speaker + home button. */
export function deviceBody(d, screen) {
  const b = typeof d.bezel === 'object' ? d.bezel : { t: d.bezel ?? 12, r: d.bezel ?? 12, b: d.bezel ?? 12, l: d.bezel ?? 12 };
  const bodyRadius = d.bodyRadius ?? (d.radius || 0) + Math.max(b.t, b.l);
  const body = h('div', { class: `fs-device ${d.kind} finish-${d.finish || 'black'} os-${d.os}`, style: `padding:${b.t}px ${b.r}px ${b.b}px ${b.l}px;border-radius:${bodyRadius}px` }, screen);
  for (const k of d.buttons || []) {
    const W = d.w + b.l + b.r, H = d.h + b.t + b.b;
    if (k.side === 'l' || k.side === 'r') body.append(h('i', { class: `fs-key ${k.side}`, style: `top:${Math.round(H * k.y)}px;height:${Math.round(H * k.h)}px` }));
    else body.append(h('i', { class: `fs-key ${k.side}`, style: `left:${Math.round(W * k.x)}px;width:${Math.round(W * k.w)}px` }));
  }
  if (d.nav === 'home-button') {
    body.append(h('i', { class: 'fs-speaker', style: `top:${Math.round(b.t / 2) - 3}px` }), h('i', { class: 'fs-frontcam', style: `top:${Math.round(b.t / 2) - 5}px` }),
      h('i', { class: 'fs-homebtn', style: `bottom:${Math.round(b.b / 2) - 28}px` }));
  }
  if (d.kind === 'tablet' && d.cutout === 'none') body.append(h('i', { class: 'fs-tabcam', style: d.w > d.h ? `left:${Math.round(b.l / 2) - 3}px;top:50%` : `top:${Math.round(b.t / 2) - 3}px;left:50%` }));
  return { body, pad: b };
}

// ---------- keyboards ----------
const ROWS = {
  abc: [['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'], ['⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '⌫']],
  num: [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['-', '/', ':', ';', '(', ')', '$', '&', '@', '"'], ['#+=', '.', ',', '?', '!', "'", '⌫']],
};
const GLOBE = `<svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="9"/><path d="M2 11h18M11 2c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S8.4 4.6 11 2z"/></svg>`;
const MIC = `<svg width="18" height="22" viewBox="0 0 18 22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="5.5" y="1.5" width="7" height="12" rx="3.5"/><path d="M2.5 10.5a6.5 6.5 0 0 0 13 0M9 17v3.5"/></svg>`;
const BACKSPACE = `<svg width="24" height="18" viewBox="0 0 24 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7.5 1.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13L1.5 9z"/><path d="M11 5.5l7 7M18 5.5l-7 7" stroke-linecap="round"/></svg>`;
const SHIFT = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M10 2.5 2 10.5h4.5v6.5h7v-6.5H18z"/></svg>`;
const ENTER = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4v6.5H4.5M8 6.5l-4 4 4 4"/></svg>`;
const GB_TOOLS = ['<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><rect x="2" y="2" width="6.5" height="6.5" rx="1.5"/><rect x="11.5" y="2" width="6.5" height="6.5" rx="1.5"/><rect x="2" y="11.5" width="6.5" height="6.5" rx="1.5"/><rect x="11.5" y="11.5" width="6.5" height="6.5" rx="1.5"/></svg>',
  '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="8"/><circle cx="7" cy="8" r=".6" fill="currentColor"/><circle cx="13" cy="8" r=".6" fill="currentColor"/><path d="M6.5 12a4 4 0 0 0 7 0" stroke-linecap="round"/></svg>',
  '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3.5" width="12" height="14" rx="2"/><path d="M7.5 3.5V2h5v1.5"/></svg>',
  '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="2.6"/><path d="M10 2v2.4M10 15.6V18M2 10h2.4M15.6 10H18M4.3 4.3 6 6M14 14l1.7 1.7M4.3 15.7 6 14M14 6l1.7-1.7"/></svg>',
  '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 2a8 8 0 1 0 0 16c1 0 1.4-.8 1-1.6-.5-1 .2-2.1 1.3-2.1H14a4 4 0 0 0 4-4C18 5.6 14.4 2 10 2z"/><circle cx="6" cy="9" r="1" fill="currentColor"/><circle cx="9" cy="5.5" r="1" fill="currentColor"/><circle cx="13.5" cy="6.5" r="1" fill="currentColor"/></svg>',
  MIC.replace('width="18" height="22"', 'width="16" height="20"')];

/**
 * A keyboard that slides up when a field has focus. onKey(key) sends a key to the app:
 * a character, "Backspace" or "Enter". Returns { el, show, hide, hit(char) }.
 */
export function keyboard(d, onKey) {
  const isAndroid = d.os === 'android';
  const el = h('div', { class: `fs-kb ${isAndroid ? 'gboard' : 'ioskb'} kind-${d.kind}`, style: `--sb:${d.safeBottom || 0}px` });
  let shift = true, mode = 'abc';
  const keys = new Map();

  const key = (label, opts = {}) => {
    const b = h('button', { class: 'k' + (opts.cls ? ' ' + opts.cls : ''), style: opts.flex ? `flex:${opts.flex}` : null, tabindex: '-1', html: opts.html || null }, opts.html ? null : label);
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the app's field
    b.addEventListener('click', () => press(opts.value ?? label));
    if (!opts.html && label.length === 1) keys.set(label.toLowerCase(), b);
    return b;
  };

  function press(v) {
    if (v === '⇧') { shift = !shift; return paint(); }
    if (v === '123' || v === '?123') { mode = 'num'; return paint(); }
    if (v === 'ABC' || v === 'abc') { mode = 'abc'; return paint(); }
    if (v === '#+=' || v === '=\\<') return;
    if (v === '⌫') return onKey('Backspace');
    if (v === 'return' || v === 'enter') return onKey('Enter');
    if (v === 'space') return onKey(' ');
    const ch = shift && mode === 'abc' ? v.toUpperCase() : v;
    onKey(ch);
    if (shift) { shift = false; paint(); }
  }

  function paint() {
    el.innerHTML = '';
    keys.clear();
    const rows = ROWS[mode];
    if (isAndroid) {
      el.append(h('div', { class: 'tools', html: GB_TOOLS.map((t) => `<span>${t}</span>`).join('') }));
    } else {
      el.append(h('div', { class: 'predict' }, h('span', null, '“I”'), h('span', null, 'The'), h('span', null, 'I’m')));
    }
    rows.forEach((row, i) => {
      const r = h('div', { class: 'row r' + i });
      row.forEach((k) => {
        if (k === '⇧') r.append(key(k, { cls: 'fn shift' + (shift ? ' on' : ''), html: SHIFT, value: '⇧', flex: 1.4 }));
        else if (k === '⌫') r.append(key(k, { cls: 'fn', html: BACKSPACE, value: '⌫', flex: 1.4 }));
        else if (k === '#+=') r.append(key(isAndroid ? '=\\<' : '#+=', { cls: 'fn', flex: 1.4 }));
        else r.append(key(shift && mode === 'abc' ? k.toUpperCase() : k, { value: k }));
      });
      el.append(r);
    });
    const last = h('div', { class: 'row r3' });
    if (isAndroid) {
      last.append(key(mode === 'abc' ? '?123' : 'abc', { cls: 'fn', flex: 1.5 }), key(',', {}), key('', { cls: 'fn', html: GB_TOOLS[1], value: '' }),
        key('', { cls: 'space', value: 'space', flex: 5 }), key('.', {}), key('enter', { cls: 'enter', html: ENTER, value: 'enter', flex: 1.5 }));
    } else {
      last.append(key(mode === 'abc' ? '123' : 'ABC', { cls: 'fn', flex: 1.25 }), key('', { cls: 'fn', html: '<span style="font-size:20px">☺︎</span>', value: '', flex: 1.25 }),
        key('space', { cls: 'space', value: 'space', flex: 5 }), key('return', { cls: 'fn', value: 'return', flex: 2.5 }));
    }
    el.append(last);
    if (!isAndroid && d.kind === 'phone') el.append(h('div', { class: 'bottom', html: `<span>${GLOBE}</span><span>${MIC}</span>` }));
  }
  paint();

  return {
    el,
    show() { el.classList.add('on'); },
    hide() { el.classList.remove('on'); shift = true; mode = 'abc'; paint(); },
    /** Light up a key as the app receives it (typing in flows). */
    hit(ch) {
      const b = keys.get(String(ch).toLowerCase()) || (ch === ' ' ? el.querySelector('.space') : null);
      if (!b) return;
      b.classList.add('hit');
      setTimeout(() => b.classList.remove('hit'), 140);
    },
  };
}
