import path from 'node:path';
import { c, readManifest, screenIds } from './cli-common.mjs';
import { checkManifest } from './manifest.mjs';
import { readBoard } from './board.mjs';
import { createBranches } from './branches.mjs';
import { checkAssets } from './assets.mjs';
import { projectTokens } from './tokens.mjs';
import { checkTokensConfig } from '../host/tokens-core.js';
import { isDesignSystem } from '../host/docs-core.js';

// ---------- check ----------
export async function check(args) {
  const dir = path.resolve(args._[1] || '.');
  const m = await readManifest(dir);
  const { errs, warns } = checkManifest(m);
  const board = readBoard(dir, screenIds(m));
  errs.push(...board.errs);
  warns.push(...board.warns);
  if (!board.errs.length) warns.push(...await checkAssets(dir, board.board));
  // Token files (Phase C): broken aliases and cycles are errors; anything else a warning.
  if (!checkTokensConfig(m.tokens).length) {
    for (const p of projectTokens(dir, m).problems) (/alias cycle|unknown reference/.test(p) ? errs : warns).push(`tokens: ${p}`);
  }
  if (!board.errs.length) {
    // Worktrees of branch-backed iterations that no page uses any more (left by a crash or a hand edit).
    const lost = await createBranches({ dir, getManifest: () => m }).orphaned(board.board).catch(() => []);
    for (const w of lost) warns.push(`orphaned iteration worktree ${w.path} (${w.branch}): remove it with git worktree remove "${w.path}" and git branch -D ${w.branch}`);
  }
  warns.forEach((w) => console.log(c.yellow('warn  ') + w));
  errs.forEach((e) => console.log(c.red('error ') + e));
  const n = (k) => (m[k] || []).length;
  const counts = isDesignSystem(m) ? `design system · ${n('tweaks')} tweaks` : `${n('screens')} screens · ${n('flows')} flows · ${n('tweaks')} tweaks`;
  console.log(`${errs.length ? c.red('✗') : c.green('✓')} ${counts}`);
  process.exit(errs.length ? 1 : 0);
}
