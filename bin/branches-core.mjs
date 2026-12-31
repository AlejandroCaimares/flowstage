// Branch-backed iterations (B5): the pure parts — names, paths, the git argument arrays, and reading git's output.
// Every git call is execFile('git', args) with one of these arrays: never a shell string.
import path from 'node:path';
import { createHash } from 'node:crypto';

export const BRANCH_PREFIX = 'flowstage/';

/** A page name → a branch-safe slug: lowercase [a-z0-9-], no leading/trailing or doubled dashes, at most 40 chars. */
export function branchSlug(name) {
  const slug = String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return slug || 'iteration';
}

/** A slug not yet taken (by an existing branch or another page). */
export function freeSlug(name, taken) {
  const base = branchSlug(name);
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 36)}-${n}`;
  return slug;
}

export const isSlug = (s) => typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length <= 44;
export const branchName = (slug) => {
  if (!isSlug(slug)) throw new Error(`Not a valid branch slug: ${JSON.stringify(slug)}`);
  return BRANCH_PREFIX + slug;
};

/** A stable id for a project folder, so its worktrees live together under ~/.flowstage/worktrees/<id>/. */
export const projectKey = (dir, id) => (typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? id
  : createHash('sha1').update(path.resolve(dir)).digest('hex').slice(0, 12));

export const worktreeRoot = (home, key) => path.join(home, '.flowstage', 'worktrees', key);
export const worktreePath = (home, key, slug) => path.join(worktreeRoot(home, key), branchName(slug).slice(BRANCH_PREFIX.length));

/** git argument arrays. `cwd` is given to execFile, never interpolated. */
export const git = {
  toplevel: () => ['rev-parse', '--show-toplevel'],
  head: () => ['rev-parse', '--abbrev-ref', 'HEAD'],
  verify: (ref) => ['rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}'],
  status: () => ['status', '--porcelain=v1', '--untracked-files=normal'],
  worktreeAdd: (dir, slug) => ['worktree', 'add', '-b', branchName(slug), '--', dir, 'HEAD'],
  worktreeRemove: (dir, force) => ['worktree', 'remove', ...(force ? ['--force'] : []), '--', dir],
  worktreeList: () => ['worktree', 'list', '--porcelain'],
  worktreePrune: () => ['worktree', 'prune'],
  ahead: (slug) => ['rev-list', '--count', `HEAD..${branchName(slug)}`],
  behind: (slug) => ['rev-list', '--count', `${branchName(slug)}..HEAD`],
  diffStat: (slug) => ['diff', '--stat', `HEAD...${branchName(slug)}`],
  mergeFF: (slug) => ['merge', '--ff-only', branchName(slug)],
  merge: (slug) => ['merge', '--no-ff', '--no-edit', '-m', `Merge iteration ${branchName(slug)} (Flowstage)`, branchName(slug)],
  conflicts: () => ['diff', '--name-only', '--diff-filter=U'],
  mergeAbort: () => ['merge', '--abort'],
  // Branches (other than this one) that already contain its tip: its commits are merged somewhere.
  containing: (slug) => ['branch', '--format=%(refname:short)', '--contains', branchName(slug)],
  deleteBranch: (slug, force) => ['branch', force ? '-D' : '-d', '--', branchName(slug)],
};

/** Files Flowstage itself writes in a project (the board, comments, its cache): they don't make a repo "dirty" for B5. */
export const OWN_FILES = ['flowstage.board.json', 'comments.json', '.flowstage/'];

/**
 * git status --porcelain: tracked changes (which block) and untracked files (which don't). `ignore`: repo-relative
 * paths (a trailing / means a folder) left out of the count.
 */
export function parseStatus(text, ignore = []) {
  let tracked = 0, untracked = 0;
  const skip = (p) => ignore.some((i) => (i.endsWith('/') ? p.startsWith(i) : p === i));
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    const file = line.slice(3).replace(/^"|"$/g, '').split(' -> ').pop();
    if (skip(file)) continue;
    if (line.startsWith('??')) untracked++;
    else tracked++;
  }
  return { tracked, untracked, clean: tracked === 0 };
}

/** git worktree list --porcelain → [{ path, branch }]. */
export function parseWorktrees(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('worktree ')) { cur = { path: line.slice(9) }; out.push(cur); }
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
  }
  return out;
}

/** Worktrees of this project's iterations that no board page refers to any more. */
export function orphans(worktrees, root, pageSlugs) {
  const inside = (p) => path.resolve(p).startsWith(path.resolve(root) + path.sep);
  return worktrees.filter((w) => inside(w.path) && w.branch?.startsWith(BRANCH_PREFIX) && !pageSlugs.has(w.branch.slice(BRANCH_PREFIX.length)));
}

/** The install step for an app.command project in a fresh worktree, from its lockfile. null: nothing to install. */
export function installCommand(files) {
  if (!files.has('package.json')) return null;
  if (files.has('pnpm-lock.yaml')) return ['pnpm', ['install', '--frozen-lockfile']];
  if (files.has('yarn.lock')) return ['yarn', ['install', '--frozen-lockfile']];
  if (files.has('bun.lockb') || files.has('bun.lock')) return ['bun', ['install']];
  if (files.has('package-lock.json')) return ['npm', ['ci']];
  return ['npm', ['install']];
}
