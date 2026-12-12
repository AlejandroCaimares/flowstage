import fs from 'node:fs';
import path from 'node:path';

export const MAX_SOURCE = 512 * 1024;
const privateName = /^(?:\.env|id_|credentials)|\.(?:pem|key)$|^(?:\.git|\.npmrc|node_modules|\.flowstage|\.ssh|\.aws)$/i;
export const excludedSourceName = (name) => privateName.test(name);
export const relativeSourcePath = (value) => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  !/[:\\\x00-\x1f]/.test(value) && value.split('/').every((part) => part && part !== '.' && part !== '..' && !excludedSourceName(part));

function globExpression(pattern) {
  let result = '';
  for (let index = 0; index < pattern.length; index++) {
    const ch = pattern[index];
    if (ch === '\\' && index < pattern.length - 1) {
      const literal = pattern[++index];
      result += /[.*+?^$${}()|[\]\\]/.test(literal) ? '\\' + literal : literal;
    } else if (ch === '*') {
      if (pattern[index + 1] !== '*') result += '[^/]*';
      else {
        while (pattern[index + 1] === '*') index++;
        if (pattern[index + 1] === '/') { index++; result += '(?:.*/)?'; }
        else result += '.*';
      }
    } else if (ch === '?') result += '[^/]';
    else if (ch === '[') {
      const end = pattern.indexOf(']', index + 1);
      if (end === -1) result += '\\[';
      else {
        const chars = pattern.slice(index + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\');
        result += '[' + chars + ']';
        index = end;
      }
    } else result += /[.$^+(){}|]/.test(ch) ? '\\' + ch : ch;
  }
  return result;
}

export function ignoreRules(text, base = '') {
  const rules = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/(?<!\\) +$/, '');
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    const directory = line.endsWith('/');
    if (directory) line = line.slice(0, -1);
    const anchored = line.startsWith('/') || line.includes('/');
    line = line.replace(/^\//, '');
    if (!line) continue;
    try {
      rules.push({ base, directory, negate, test: new RegExp((anchored ? '^' : '(?:^|/)') + globExpression(line) + '$') });
    } catch {}
  }
  return rules;
}

export function isIgnored(relative, directory, rules) {
  let ignored = false;
  for (const rule of rules) {
    if (rule.directory && !directory) continue;
    if (rule.base && !relative.startsWith(rule.base + '/')) continue;
    const local = rule.base ? relative.slice(rule.base.length + 1) : relative;
    if (rule.test.test(local)) ignored = !rule.negate;
  }
  return ignored;
}

export function directoryRules(root, relative = '') {
  const file = path.join(root, relative, '.gitignore');
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size <= MAX_SOURCE) return ignoreRules(fs.readFileSync(file, 'utf8'), relative);
  } catch {}
  return [];
}

export function safeProjectFile(root, relative) {
  if (!relativeSourcePath(relative)) return null;
  const pieces = relative.split('/');
  let prefix = '';
  let rules = [];
  try {
    for (let i = 0; i < pieces.length; i++) {
      rules = rules.concat(directoryRules(root, prefix));
      prefix = prefix ? prefix + '/' + pieces[i] : pieces[i];
      const file = path.join(root, prefix);
      const stat = fs.lstatSync(file);
      const directory = i < pieces.length - 1;
      if ((directory ? !stat.isDirectory() : !stat.isFile()) || isIgnored(prefix, directory, rules)) return null;
      if (!directory) return { file, stat };
    }
  } catch {}
  return null;
}

const textFile = /\.(?:[cm]?[jt]sx?|css|scss|sass|less|html?|jsonc?|vue|svelte|astro|mdx?|txt|ya?ml|toml|xml|svg|dart|kt|kts|java|py|rb|go|rs|sh|sql|graphql|gradle|properties)$/i;
export const isTextSource = (file) => textFile.test(file) || /(?:^|\/)(?:Dockerfile|Makefile|LICENSE|README|\.gitignore)$/i.test(file);
