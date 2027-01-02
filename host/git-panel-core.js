// The words of the branch panel, without the page: names, suggestions, and which files to leave out.

/** How long ago, short: "now", "5m", "3h", "2d", "6w", "1y". */
export function ago(iso, now = Date.now()) {
  const s = (now - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  for (const [size, unit] of [[31536000, 'y'], [604800, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm']]) if (s >= size) return Math.floor(s / size) + unit;
  return 'now';
}

/** "Crème brûlée!" → "creme-brulee": lowercase letters, numbers and single dashes, at most 40 characters. */
export const slugOf = (text) => String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** A branch name from plain words. A name that is one already ("feat/menu") stays. '' when nothing is left of it. */
export function branchFor(text, taken = []) {
  const word = String(text || '').trim();
  const base = /^[A-Za-z0-9][\w-]*(\/[A-Za-z0-9][\w-]*)*$/.test(word) ? word : slugOf(word);
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let name = base;
  for (let n = 2; name && used.has(name.toLowerCase()); n++) name = `${base}-${n}`;
  return name;
}

/** The first line of a text, short enough for the history, without the full stop. */
export function headline(text, max = 72) {
  const line = String(text || '').trim().split('\n')[0].replace(/\s+/g, ' ').replace(/[.…:;,\s]+$/, '');
  return line.length <= max ? line : line.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

/** What agents finished since the last commit, newest first: suggestions for how to describe the next one. */
export function suggestions(comments, since, max = 4) {
  const from = Date.parse(since) || 0, out = [];
  const done = comments.filter((c) => c.task && (c.task.status === 'done' || c.resolved)).map((c) => ({ text: headline(c.text), at: Date.parse(c.task.at || c.resolvedAt || c.created) || 0 }));
  for (const { text, at } of done.sort((a, b) => b.at - a.at)) if (at > from && text && !out.includes(text)) out.push(text);
  return out.slice(0, max);
}

/** New files that often hold passwords or keys: left out of a commit unless the person adds them. */
export const looksPrivate = (path) => {
  const name = path.split('/').pop().toLowerCase();
  if (/\.(example|sample|template|dist)$/.test(name)) return false;
  return /^\.env(\.|$)|\.(pem|key|p12|pfx|keystore|jks)$|^id_(rsa|dsa|ecdsa|ed25519)$|^\.(npmrc|netrc|pgpass)$|^(credentials|secrets?|service-?account)[\w.-]*\.(json|ya?ml|toml|txt)$/.test(name);
};

/** What a file is, for someone who does not know the project's files. project: its folder in the repository. */
export function fileLabel(path, project = '') {
  const own = { 'flowstage.json': 'Screens and flows', 'flowstage.board.json': 'Canvas layout', 'comments.json': 'Comments', 'DESIGN.md': 'Design guide' };
  const inside = project && path.startsWith(project + '/') ? path.slice(project.length + 1) : project ? null : path;
  const name = path.replace(/\/$/, '').split('/').pop();
  return (inside !== null && own[inside]) || (/\.(png|jpe?g|webp|gif|avif|svg|ico)$/i.test(name) ? `Image: ${name}` : /\.(woff2?|ttf|otf)$/i.test(name) ? `Font: ${name}` : name);
}

/** A commit's description when the person wrote none: "Update style.css and 2 more". '' without files. */
export function commitName(files, project = '') {
  if (!files.length) return '';
  const word = ({ path }) => { const label = fileLabel(path, project); return path.replace(/\/$/, '').endsWith(label) ? label : label[0].toLowerCase() + label.slice(1).replace(': ', ' '); };
  const kinds = new Set(files.map((f) => f.kind)), verb = (kinds.size === 1 && { new: 'Add', deleted: 'Delete', renamed: 'Rename' }[files[0].kind]) || 'Update';
  return `${verb} ${word(files[0])}${files.length === 2 ? ` and ${word(files[1])}` : files.length > 2 ? ` and ${files.length - 1} more` : ''}`;
}
