const keywords = new Set(('as async await break case catch class const continue default delete do else export extends false finally for from function if import in interface instanceof let new null of private protected public return static super switch this throw true try type typeof undefined var void while yield').split(' '));
const script = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i;
const markup = /\.(?:html?|jsx|tsx|vue|svelte|astro|xml|svg|mdx)$/i;
const style = /\.(?:css|scss|sass|less|vue|svelte|astro)$/i;

export function codeTokens(line, file) {
  const patterns = [
    [markup.test(file), '<!--.*?(?:-->|$)|<\\/?[A-Za-z][^\\s/>]*|\\/?>'],
    [script.test(file) || style.test(file), '\\/\\*.*?(?:\\*\\/|$)'],
    [script.test(file), '\\/\\/.*$|\x60(?:\\\\.|[^\x60\\\\])*\x60'],
    [true, '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\''],
    [style.test(file), '(?:--)?[a-zA-Z-]+(?=\\s*:)'],
    [script.test(file) || /\.jsonc?$/i.test(file), '[A-Za-z_$][\\w$]*'],
  ].filter(([enabled]) => enabled).map(([, expression]) => expression);
  const expression = new RegExp(patterns.join('|'), 'g');
  const tokens = [];
  let offset = 0;
  for (const match of line.matchAll(expression)) {
    const text = match[0];
    const kind = /^(?:\/\/|\/\*|<!--)/.test(text) ? 'comment' :
      /^['"`]/.test(text) ? 'string' :
      /^(?:<|\/?>$)/.test(text) ? 'tag' :
      keywords.has(text) || style.test(file) && /^\s*:/.test(line.slice(match.index + text.length)) ? 'keyword' : '';
    if (!kind) continue;
    if (offset < match.index) tokens.push({ text: line.slice(offset, match.index) });
    tokens.push({ kind, text });
    offset = match.index + text.length;
  }
  if (offset < line.length) tokens.push({ text: line.slice(offset) });
  return tokens;
}

export function sourceTree(files) {
  const tree = new Map();
  for (const file of files) {
    const parts = file.split('/');
    let folder = tree;
    for (const part of parts.slice(0, -1)) {
      if (!folder.has(part)) folder.set(part, new Map());
      folder = folder.get(part);
    }
    folder.set(parts.at(-1), file);
  }
  return tree;
}

export const sourceMethod = {
  'data-fs-src': 'Matched by source attribute',
  'data-fs': 'Matched by data-fs name',
  'React source': 'Matched by React source',
  'component name': 'Matched by component name',
  'layer text': 'Matched by layer text',
};
