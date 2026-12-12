// Accessibility checks (#34): judge the raw facts the bridge measured (a11yScan) against WCAG 2.2.
// Pure: no DOM. The CLI (`flowstage a11y`) and the Canvas "Check accessibility" sheet share it.
import { parseColor } from './tokens-core.js';

/** The rules, in the order the report shows them. `level` is the WCAG conformance level the rule comes from. */
export const A11Y_RULES = {
  contrast: { title: 'Text contrast', wcag: '1.4.3', level: 'AA' },
  'target-size': { title: 'Tap target size', wcag: '2.5.8', level: 'AA' },
  'target-comfort': { title: 'Small tap target on touch', wcag: '2.5.5', level: 'AAA' },
  name: { title: 'Missing name', wcag: '4.1.2', level: 'A' },
  'image-alt': { title: 'Image without alt text', wcag: '1.1.1', level: 'A' },
  label: { title: 'Field without a label', wcag: '3.3.2', level: 'A' },
};

const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** Paint `top` (RGBA, alpha 0–1) over an opaque `under`. */
export function over(top, under) {
  const a = top[3] ?? 1;
  return [0, 1, 2].map((i) => Math.round(top[i] * a + under[i] * (1 - a))).concat(1);
}

/** WCAG contrast ratio of two opaque colours, rounded to 2 decimals. */
export function ratio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
}

/** The colour under the text: nearest-first backgrounds composited onto `base` (white unless the page says otherwise). */
export function effectiveBackground(list, base = [255, 255, 255, 1]) {
  if (list == null) return null;
  let out = base;
  for (const s of [...list].reverse()) {
    const c = parseColor(s);
    if (c) out = over(c, out);
  }
  return out;
}

/** Large text in WCAG terms: ≥ 24 CSS px, or ≥ 18.66 px when bold (≥ 700). */
export const isLarge = (px, weight) => px >= 24 || (px >= 18.66 && weight >= 700);

/**
 * Judge one screen's scan. `touch` adds the 44 px comfort check (phones and tablets).
 * Returns findings: { rule, severity: 'fail'|'warn', node, name, message, ...detail }.
 */
export function evaluateA11y(scan, { touch = false, base } = {}) {
  const findings = [];
  const add = (rule, severity, item, message, extra = {}) => findings.push({ rule, severity, node: item.node ?? null, name: item.name || '', message, ...extra });
  const page = base ? parseColor(base) : null;

  for (const t of scan?.text || []) {
    if (t.disabled) continue; // WCAG 1.4.3 exempts inactive controls
    const fgRaw = parseColor(t.color);
    const bg = effectiveBackground(t.backgrounds, page || undefined);
    if (!fgRaw) continue;
    const who = { ...t, name: t.name || t.sample };
    if (!bg) { add('contrast', 'warn', who, 'Text on an image or gradient, so contrast can’t be measured. Check by eye.', { sample: t.sample, unmeasured: true }); continue; }
    const fg = over([...fgRaw.slice(0, 3), (fgRaw[3] ?? 1) * (t.opacity ?? 1)], bg);
    const r = ratio(fg, bg), large = isLarge(t.fontSize, t.fontWeight), need = large ? 3 : 4.5;
    if (r < need) add('contrast', 'fail', who, `${r}:1; ${large ? 'large' : 'body'} text needs ${need}:1.`, { sample: t.sample, ratio: r, need, fg: hex(fg), bg: hex(bg) });
  }

  for (const g of scan?.targets || []) {
    if (g.inline) continue; // a link inside a sentence is exempt from 2.5.8
    const min = Math.min(g.w, g.h);
    if (min < 24) add('target-size', 'fail', g, `${g.w}×${g.h} px; needs at least 24×24.`, { w: g.w, h: g.h, need: 24 });
    else if (touch && min < 44) add('target-comfort', 'warn', g, `${g.w}×${g.h} px; 44×44 is comfortable for a finger.`, { w: g.w, h: g.h, need: 44 });
  }

  for (const n of scan?.names || []) {
    const label = String(n.label ?? '').trim();
    if (n.kind === 'image') {
      if (n.decorative) continue;
      if (n.label == null) add('image-alt', 'fail', n, 'No alt attribute. Add alt text, or alt="" if it is decoration.');
      continue;
    }
    if (label) continue;
    if (n.kind === 'field') add('label', 'fail', n, n.placeholder ? `Only a placeholder (“${n.placeholder}”), which disappears while typing. Add a label.` : 'No label, aria-label or title.', { placeholder: n.placeholder || undefined });
    else add('name', 'fail', n, `This ${n.kind === 'link' ? 'link' : 'control'} has no text, aria-label or title, so a screen reader can't say what it does.`);
  }

  const order = Object.keys(A11Y_RULES);
  findings.sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule) || (a.severity === 'fail' ? -1 : 1) - (b.severity === 'fail' ? -1 : 1));
  return findings;
}

export function summarize(findings) {
  const fails = findings.filter((f) => f.severity === 'fail').length;
  return { fails, warns: findings.length - fails, total: findings.length };
}

function hex(c) { return '#' + c.slice(0, 3).map((x) => x.toString(16).padStart(2, '0')).join(''); }

/** The text an agent task gets: one line per finding, grouped by rule, with the WCAG reference. */
export function a11yTaskText(screenTitle, findings, { theme } = {}) {
  const lines = [`Fix the accessibility findings on the “${screenTitle}” screen${theme ? ` (${theme} theme)` : ''}.`, ''];
  for (const [rule, meta] of Object.entries(A11Y_RULES)) {
    const list = findings.filter((f) => f.rule === rule);
    if (!list.length) continue;
    lines.push(`${meta.title} (WCAG ${meta.wcag}, ${meta.level}):`);
    for (const f of list) lines.push(`- ${f.name ? `[${f.name}] ` : ''}${f.message}${f.fg && f.bg ? ` (${f.fg} on ${f.bg})` : ''}`);
    lines.push('');
  }
  lines.push('Keep the design: prefer existing tokens for colour changes. Re-run `flowstage a11y` to confirm.');
  return lines.join('\n');
}
