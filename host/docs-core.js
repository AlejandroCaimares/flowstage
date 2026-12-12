// Phase C7: the design-system project type and its Docs page.
//
// A small Markdown renderer for docs/**/*.md. It escapes every piece of text it did not write itself, never passes
// raw HTML through, and only links to http(s), mailto, in-page anchors and project-relative paths. Pure: no DOM and no
// files, so scripts/docs.test.mjs can test it directly. The starter board, manifest and files `flowstage init
// --design-system` writes live here too.
export const DESIGN_SYSTEM_TYPE = 'design-system';
export const DOCS_PAGE_KIND = 'docs';
export const DOCS_FOLDER = 'docs';

/** Whether a manifest is the design-system project type. */
export const isDesignSystem = (manifest) => manifest?.type === DESIGN_SYSTEM_TYPE;

/** The only allowed value of "type"; its absence means an app project. */
export function checkManifestType(manifest) {
  if (manifest?.type === undefined) return [];
  return manifest.type === DESIGN_SYSTEM_TYPE ? [] : ['type must be "design-system" when set'];
}

// ---------- Markdown ----------
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
export const escapeAttr = (value) => String(value ?? '').replace(/[&<>"'`]/g, (ch) => ESCAPES[ch] ?? '&#96;');

/**
 * An href/src we are willing to emit: http(s), mailto, an in-page anchor, or a project-relative path.
 * Anything with a scheme (javascript:, data:, file:…), control characters or a protocol-relative host is refused.
 */
export function safeUrl(value) {
  const url = String(value ?? '').trim();
  if (!url || /[\u0000- \u007f]/.test(url) || url.startsWith('//')) return null;
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url) || url.startsWith('#')) return url;
  // One leading slash is a site path; no letter-led scheme before the first path, query or fragment marker.
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  return url;
}

const link = (href, title, inner) => {
  const safe = safeUrl(href);
  if (safe === null) return inner;
  const rel = /^https?:\/\//i.test(safe) ? ' rel="noreferrer noopener"' : '';
  return `<a href="${escapeAttr(safe)}"${title ? ` title="${escapeAttr(title)}"` : ''}${rel}>${inner}</a>`;
};
const image = (src, alt, title) => {
  const safe = safeUrl(src);
  if (safe === null) return escapeHtml(alt);
  return `<img src="${escapeAttr(safe)}" alt="${escapeAttr(alt)}"${title ? ` title="${escapeAttr(title)}"` : ''} loading="lazy">`;
};

/** Inline Markdown: code, images, links, strong, emphasis, strikethrough. Everything else is escaped text. */
export function renderInline(raw) {
  const text = String(raw ?? '');
  let out = '', i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    let m;
    if (rest[0] === '`' && (m = /^(`+)([\s\S]*?)\1/.exec(rest))) {
      out += `<code>${escapeHtml(m[2].trim())}</code>`;
      i += m[0].length;
      continue;
    }
    if (rest.startsWith('![') && (m = /^!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)/.exec(rest) || /^!\[([^\]]*)\]\(\s*<([^>]+)>(?:\s+"([^"]*)")?\s*\)/.exec(rest))) {
      out += image(m[2], m[1], m[3]);
      i += m[0].length;
      continue;
    }
    if (rest[0] === '[' && (m = /^\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)/.exec(rest))) {
      out += link(m[2], m[3], renderInline(m[1]) || escapeHtml(m[1]));
      i += m[0].length;
      continue;
    }
    if ((m = /^\*\*([\s\S]+?)\*\*/.exec(rest)) || (m = /^__([\s\S]+?)__/.exec(rest))) {
      out += `<strong>${renderInline(m[1])}</strong>`;
      i += m[0].length;
      continue;
    }
    if ((m = /^~~([\s\S]+?)~~/.exec(rest))) {
      out += `<del>${renderInline(m[1])}</del>`;
      i += m[0].length;
      continue;
    }
    if ((m = /^\*([^*\n]+)\*/.exec(rest)) || (m = /^_([^_\n]+)_/.exec(rest))) {
      out += `<em>${renderInline(m[1])}</em>`;
      i += m[0].length;
      continue;
    }
    // Plain text up to the next character that can start a construct.
    const next = rest.slice(1).search(/[`![*_~<&]/);
    const run = next < 0 ? rest : rest.slice(0, next + 1);
    out += escapeHtml(run);
    i += run.length;
  }
  return out;
}

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?/;
const isBlank = (line) => /^\s*$/.test(line);
const indentOf = (line) => /^\s*/.exec(line)[0].length;

const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
const isTableRule = (line) => {
  if (!line.includes('-')) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
};

function table(lines, start) {
  const head = splitRow(lines[start]);
  const align = splitRow(lines[start + 1]).map((cell) => /^:-+:$/.test(cell) ? 'center' : /^-+:$/.test(cell) ? 'right' : /^:-+$/.test(cell) ? 'left' : '');
  const cell = (tag, value, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ''}>${renderInline(value)}</${tag}>`;
  let i = start + 2;
  const rows = [];
  while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
    rows.push(splitRow(lines[i]).map((value, n) => cell('td', value, n)).join(''));
    i++;
  }
  return [`<div class="dc-table-wrap"><table><thead><tr>${head.map((value, n) => cell('th', value, n)).join('')}</tr></thead>`
    + `${rows.length ? `<tbody>${rows.map((row) => `<tr>${row}</tr>`).join('')}</tbody>` : ''}</table></div>`, i];
}

function list(lines, start, baseIndent) {
  const ordered = /^\d/.test(LIST.exec(lines[start])[2]);
  const tag = ordered ? 'ol' : 'ul';
  const items = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST.exec(lines[i]);
    if (!m) {
      if (isBlank(lines[i])) {
        // A blank line ends the list unless the next line is a deeper continuation.
        if (!lines[i + 1] || indentOf(lines[i + 1]) <= baseIndent) break;
        i++;
        continue;
      }
      if (indentOf(lines[i]) > baseIndent && items.length) { items.at(-1).lines.push(lines[i].trim()); i++; continue; }
      break;
    }
    const indent = m[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent && items.length) {
      const [nested, next] = list(lines, i, indent);
      items.at(-1).nested += nested;
      i = next;
      continue;
    }
    items.push({ text: m[3], lines: [], nested: '' });
    i++;
  }
  const body = items.map((item) => {
    let text = item.text;
    const task = /^\[([ xX])\]\s+/.exec(text);
    const check = task ? `<span class="dc-task" aria-hidden="true">${task[1] === ' ' ? '☐' : '☑'}</span> ` : '';
    if (task) text = text.slice(task[0].length);
    const continuation = item.lines.length ? ' ' + item.lines.join(' ') : '';
    return `<li>${check}${renderInline(text)}${continuation ? ' ' + renderInline(continuation) : ''}${item.nested}</li>`;
  }).join('');
  return [`<${tag}>${body}</${tag}>`, i];
}

function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (isBlank(line)) { i++; continue; }
    if ((m = FENCE.exec(line))) {
      const fence = m[1], lang = m[2];
      const body = [];
      i++;
      while (i < lines.length && !new RegExp('^\\s*' + fence).test(lines[i])) { body.push(lines[i]); i++; }
      if (i < lines.length) i++;
      out.push(`<pre class="dc-code"${lang ? ` data-lang="${escapeAttr(lang)}"` : ''}><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    if ((m = HEADING.exec(line))) {
      const level = m[1].length;
      out.push(`<h${level}>${renderInline(m[2])}</h${level}>`);
      i++;
      continue;
    }
    if (HR.test(line)) { out.push('<hr>'); i++; continue; }
    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length && QUOTE.test(lines[i])) { inner.push(lines[i].replace(QUOTE, '')); i++; }
      out.push(`<blockquote>${blocks(inner)}</blockquote>`);
      continue;
    }
    if (LIST.test(line)) {
      const [html, next] = list(lines, i, indentOf(line));
      out.push(html);
      i = next;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isTableRule(lines[i + 1])) {
      const [html, next] = table(lines, i);
      out.push(html);
      i = next;
      continue;
    }
    // A paragraph runs to the next blank line or block. Two trailing spaces (or a backslash) are a hard break.
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !HR.test(lines[i]) &&
      !QUOTE.test(lines[i]) && !LIST.test(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isTableRule(lines[i + 1]))) {
      para.push(lines[i]);
      i++;
    }
    out.push(`<p>${para.map((row, n) => {
      const hard = n < para.length - 1 && /(\\|\s{2,})$/.test(row);
      return renderInline(row.replace(/(\\|\s{2,})$/, '')) + (hard ? '<br>' : n < para.length - 1 ? ' ' : '');
    }).join('')}</p>`);
  }
  return out.join('\n');
}

/**
 * Render a Markdown document to safe HTML. `skipTitle` drops the first top-level heading, for a card that already
 * shows the document's title in its header.
 */
export function renderMarkdown(markdown, { skipTitle = false } = {}) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  if (skipTitle) {
    const first = lines.findIndex((line) => !isBlank(line));
    if (first >= 0 && /^\s{0,3}#\s+/.test(lines[first])) lines.splice(first, 1);
  }
  return blocks(lines);
}

/** Plain text for a heading, with the Markdown marks taken out (for a card title or a nav row). */
export function plainTitle(value) {
  return String(value ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The document's title: its first H1, else its first non-empty line, else the file name. */
export function docTitle(markdown, file = 'Untitled') {
  const lines = String(markdown ?? '').split(/\r?\n/);
  for (const line of lines) {
    const m = /^\s{0,3}#\s+(.*?)\s*#*\s*$/.exec(line);
    if (m && plainTitle(m[1])) return plainTitle(m[1]);
  }
  const first = lines.find((line) => !isBlank(line));
  if (first && !/^\s{0,3}(```|~~~)/.test(first) && plainTitle(first)) return plainTitle(first);
  return plainTitle(String(file).split('/').pop().replace(/\.(md|markdown)$/i, '')) || 'Untitled';
}

// ---------- the starter project ----------
/** A design system's starter board: Tokens, Components and Docs pages. */
export function starterBoard() {
  return { version: 1, pages: [
    { id: 'tokens', name: 'Tokens', kind: 'tokens', items: [] },
    { id: 'components', name: 'Components', kind: 'components', items: [] },
    { id: 'docs', name: 'Docs', kind: DOCS_PAGE_KIND, items: [] },
  ] };
}

/** The manifest `flowstage init --design-system` writes. No screens or flows; no app to run. */
export function starterManifest(name, { storybook } = {}) {
  return {
    type: DESIGN_SYSTEM_TYPE,
    name: String(name || 'Design system'),
    defaults: { device: 'iphone-16', theme: 'light' },
    themes: ['light', 'dark'],
    tweaks: [],
    screens: [],
    flows: [],
    ...(storybook && { components: { storybook } }),
  };
}

/** A small DTCG set with light and dark files, written only when the project has no token files yet. */
export function starterTokens() {
  const light = {
    color: { $type: 'color',
      brand: { primary: { $value: '#6f4bd8', $description: 'Primary actions and highlights.' } },
      surface: { $value: '#ffffff' },
      text: { $value: '#17171c' } },
    space: { $type: 'dimension', sm: { $value: '8px', $description: 'Tight gaps.' }, md: { $value: '16px' }, lg: { $value: '24px', $description: 'Section padding.' } },
    radius: { $type: 'dimension', md: { $value: '10px' } },
  };
  const dark = {
    color: { $type: 'color',
      brand: { primary: { $value: '#b7a3ff', $description: 'Primary actions and highlights.' } },
      surface: { $value: '#1c1c21' },
      text: { $value: '#f2f2f5' } },
    space: light.space,
    radius: light.radius,
  };
  return { 'tokens/light.json': light, 'tokens/dark.json': dark };
}

/** A first docs page, so an empty design system has something to look at. */
export function starterDoc(name) {
  return `# ${name} design system

This project is a **design system**: it is the source of truth for colour, type, spacing and components, rather
than an app with screens.

## Start here

- **Tokens** collects the values from \`tokens/**/*.json\` (or the app's CSS custom properties).
- **Components** shows the project's Storybook stories. Point \`components.storybook\` at a static build or a
  running Storybook.
- **Docs** renders the Markdown in \`docs/\`. Add a file and it appears here.

## Using the system

Write down what a component is for, when to use it and what not to do, beside the token it depends on. An agent
reads these pages as the project's design brief.
`;
}
