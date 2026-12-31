// Tiny DOM + misc helpers shared by the host views.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/** Notes: plain text with **bold**, `code`, and line breaks. */
export function md(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, ms = 5000, every = 80) {
  const until = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > until) return null;
    await sleep(every);
  }
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
}

/** The scale that fits frames side by side: no taller than H, and no wider than W once each label (wider than a small device) is counted. max: present mode lets frames grow past 1:1 to fill the screen. */
export function fitScale(frames, W, H, max = 1) {
  let s = Math.min(max, H / Math.max(...frames.map((f) => f.picH || f.outerH)));
  const lw = frames.map((f) => (f.labelEl ? [...f.labelEl.children].reduce((a, c) => a + c.getBoundingClientRect().width + 8, 0) * 0.5 : 0)); // a label may hang halfway into the gaps beside its device
  const width = (k) => frames.reduce((a, f, i) => a + Math.max((f.picW || f.outerW) * k, lw[i]), 0);
  // Growing frames can overshoot the width by far more than 24 small steps can undo: start from the width bound.
  if (max > 1 && width(s) > W) s = Math.min(s, W / frames.reduce((a, f) => a + f.outerW, 0));
  for (let i = 0; i < 24 && width(s) > W && s > 0.05; i++) s *= 0.96;
  return s;
}

/** Copy text to the clipboard. The async API when the page may use it, else a hidden textarea + execCommand (works without focus rules). Returns true if it copied. */
export async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
  const keep = document.activeElement;
  document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  try { keep && keep.focus && keep.focus({ preventScroll: true }); } catch {}
  return ok;
}

/** "just now", "5m ago", "3d ago", then the date. */
export function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Cmd/Ctrl+K. */
export function paletteShortcut(e) {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
}
