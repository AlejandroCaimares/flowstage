// Two-way sync between Flowstage and Figma / Storybook: which MCP the agent can use, and the task that
// carries the owner's chosen direction for each discrepancy. Pure: no fs, no DOM. bin/mcp.mjs feeds it.
import { displayValue } from './tokens-core.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- MCP detection ----------

/** The kinds of MCP server Flowstage writes tasks for. Figma Console comes first because it can do more. */
export const MCP_KINDS = {
  'figma-console': { label: 'Figma Console MCP', target: 'figma' },
  figma: { label: 'Figma MCP', target: 'figma' },
  storybook: { label: 'Storybook MCP', target: 'storybook' },
};

/** One server entry (its name, plus the command and args it starts with) → a kind, or null. Never looks at env. */
export function mcpKind(name, entry = {}) {
  const hay = [name, entry?.command, ...(Array.isArray(entry?.args) ? entry.args : []), entry?.url]
    .filter((x) => typeof x === 'string').join(' ').toLowerCase();
  if (/figma[-_ ]?console/.test(hay)) return 'figma-console';
  if (/figma/.test(hay)) return 'figma';
  if (/storybook/.test(hay)) return 'storybook';
  return null;
}

/** Server names out of one parsed config: { mcpServers } (Claude, Cursor, .mcp.json) or Claude's per-project map. */
export function mcpServersIn(json, { project = null } = {}) {
  const out = [];
  const take = (servers, from) => {
    if (!isObj(servers)) return;
    for (const [name, entry] of Object.entries(servers)) {
      const kind = mcpKind(name, isObj(entry) ? entry : {});
      if (kind) out.push({ name, kind, from });
    }
  };
  if (!isObj(json)) return out;
  take(json.mcpServers, 'config');
  if (project && isObj(json.projects)) take(json.projects[project]?.mcpServers, 'project');
  return out;
}

/** Codex's config.toml: [mcp_servers.<name>] tables, with their command and args lines. */
export function mcpServersInToml(text) {
  const out = [];
  let current = null;
  const flush = () => { if (current) { const kind = mcpKind(current.name, current); if (kind) out.push({ name: current.name, kind, from: 'codex' }); } };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    const table = line.match(/^\[mcp_servers\.("?)([^"\].]+)\1\]$/);
    if (table) { flush(); current = { name: table[2], args: [] }; continue; }
    if (line.startsWith('[')) { flush(); current = null; continue; }
    if (!current) continue;
    const cmd = line.match(/^command\s*=\s*"([^"]*)"/);
    if (cmd) current.command = cmd[1];
    const args = line.match(/^args\s*=\s*\[(.*)\]/);
    if (args) current.args = [...args[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    const url = line.match(/^url\s*=\s*"([^"]*)"/);
    if (url) current.url = url[1];
  }
  flush();
  return out;
}

/**
 * Pick the route for each target. `found` is every detected server; `override` is flowstage.json's "mcp"
 * ({ figma: 'figma-console' | 'figma' | false, storybook: 'storybook' | false }). Figma Console wins over Figma.
 * → { figma: { kind, label, server } | null, storybook: … | null, servers }
 */
export function mcpRoutes(found = [], override = null) {
  const servers = [];
  const seen = new Set();
  for (const s of found) { const k = `${s.kind}:${s.name}`; if (!seen.has(k)) { seen.add(k); servers.push(s); } }
  const pick = (target, order) => {
    const o = isObj(override) ? override[target] : undefined;
    if (o === false) return null;
    if (typeof o === 'string' && MCP_KINDS[o]?.target === target) {
      const s = servers.find((x) => x.kind === o);
      return { kind: o, label: MCP_KINDS[o].label, server: s?.name || null, declared: true };
    }
    for (const kind of order) {
      const s = servers.find((x) => x.kind === kind);
      if (s) return { kind, label: MCP_KINDS[kind].label, server: s.name, declared: false };
    }
    return null;
  };
  return { figma: pick('figma', ['figma-console', 'figma']), storybook: pick('storybook', ['storybook']), servers };
}

/** flowstage.json "mcp" problems, for `flowstage check`. */
export function checkMcpConfig(cfg) {
  if (cfg == null) return [];
  if (!isObj(cfg)) return ['"mcp" must be an object like { "figma": "figma-console" }.'];
  const errs = [];
  for (const [k, v] of Object.entries(cfg)) {
    if (k === 'figma') { if (v !== false && v !== 'figma' && v !== 'figma-console') errs.push('"mcp.figma" must be "figma-console", "figma" or false.'); }
    else if (k === 'storybook') { if (v !== false && v !== 'storybook') errs.push('"mcp.storybook" must be "storybook" or false.'); }
    else errs.push(`"mcp.${k}" is not a known target (figma, storybook).`);
  }
  return errs;
}

// ---------- token drift, with a direction per row ----------

/** Directions a drift row can take. 'code' = code is right, update Figma. 'figma' = Figma is right, update code. */
export const SYNC_DIRECTIONS = ['code', 'figma'];

/** A stable id for one drift row (token + mode), for the owner's picks. */
export const driftRowId = (row) => `${row.path}\u0000${row.mode ?? ''}`;

/** What a direction does to one row, in words. */
export function driftAction(row, direction) {
  const where = row.mode ? ` (${row.mode})` : '';
  const v = (x) => displayValue(x, row.type);
  if (direction === 'code') {
    if (row.status === 'code-only') return `Add to Figma${where}: ${v(row.code)}`;
    if (row.status === 'figma-only') return `Remove from Figma${where}`;
    return `Figma${where}: ${v(row.figma)} → ${v(row.code)}`;
  }
  if (direction === 'figma') {
    if (row.status === 'figma-only') return `Add to code${where}: ${v(row.figma)}`;
    if (row.status === 'code-only') return `Remove from code${where}`;
    return `Code${where}: ${v(row.code)} → ${v(row.figma)}`;
  }
  return 'Skip';
}

/** Figma-side instructions for the route the agent has. */
function figmaToolText(route) {
  if (route?.kind === 'figma-console') {
    return [
      `Use the Figma Console MCP${route.server ? ` (server "${route.server}")` : ''}:`,
      '1. figma_enable_toolsets({ toolsets: ["variables"] }), then figma_get_variables to find each variable\'s id, collection and mode ids.',
      '2. figma_batch_update_variables for changed values (one call, every mode), figma_batch_create_variables for new ones; delete removed ones only after reading them back.',
      '3. Read the variables again with figma_get_variables and confirm every value below landed.',
    ].join('\n');
  }
  if (route?.kind === 'figma') {
    return [
      `Use the Figma MCP${route.server ? ` (server "${route.server}")` : ''}: load its figma-use skill, then use_figma to set the variables through the plugin API`,
      '(figma.variables.getLocalVariablesAsync, variable.setValueForMode). Read them back with get_variable_defs and confirm every value below landed.',
    ].join('\n');
  }
  return 'No Figma MCP was detected. Use whichever Figma MCP you have (Figma Console MCP preferred). If you have none, list the Figma changes for the owner to make by hand.';
}

/**
 * One task for the owner's picks. `rows` are drift rows; `picks` maps driftRowId → 'code' | 'figma' (others skipped).
 * Returns null when nothing was picked.
 */
export function syncTaskText(rows, picks, { file = null, route = null, source = null, modes = null } = {}) {
  const chosen = (Array.isArray(rows) ? rows : []).map((row) => ({ row, dir: picks instanceof Map ? picks.get(driftRowId(row)) : picks?.[driftRowId(row)] }))
    .filter((x) => SYNC_DIRECTIONS.includes(x.dir));
  if (!chosen.length) return null;
  const toFigma = chosen.filter((x) => x.dir === 'code');
  const toCode = chosen.filter((x) => x.dir === 'figma');
  const tokens = new Set(chosen.map((x) => x.row.path)).size;
  const out = [`Sync ${tokens} design ${tokens === 1 ? 'token' : 'tokens'} between code and Figma${file ? ` (${file})` : ''}. The owner chose the direction for each one; follow it exactly.`];
  if (toFigma.length) {
    out.push('', `Update Figma to match code (${toFigma.length}):`, ...toFigma.map((x) => `- ${x.row.exportCollection ? `[${x.row.exportCollection}] ` : ''}${x.row.path}: ${driftAction(x.row, 'code')}`), figmaToolText(route));
    const pairs = isObj(modes) ? Object.entries(modes).filter(([, theme]) => typeof theme === 'string' && toFigma.some((x) => x.row.mode === theme)) : [];
    if (pairs.length) out.push(`Themes are Figma modes: ${pairs.map(([fig, theme]) => `${theme} = "${fig}"`).join(', ')}.`);
    if (source === 'file' && file) out.push(`Flowstage reads Figma from the export ${file}: after changing Figma, write the same values into that file (or export it again) so the drift clears.`);
  }
  if (toCode.length) {
    out.push('', `Update code to match Figma (${toCode.length}):`, ...toCode.map((x) => `- ${x.row.path}: ${driftAction(x.row, 'figma')}`),
      'Edit the token source files (CSS custom properties or DTCG token files) where each token is defined; keep aliases as aliases. Do not touch Figma for these.');
  }
  out.push('', 'Then run `flowstage check` and reload the Tokens page: every row above should be gone from Drift.');
  return out.join('\n');
}

/** Button words for a row's two directions: differing values pick a side; one-sided tokens add or remove. */
export function pickLabels(row) {
  if (row?.status === 'code-only') return { code: 'Add to Figma', figma: 'Remove from code' };
  if (row?.status === 'figma-only') return { code: 'Remove from Figma', figma: 'Add to code' };
  return { code: 'Use code', figma: 'Use Figma' };
}

/** "2 to Figma · 3 to code" for the picks among `rows`. */
export function pickSummary(rows, picks) {
  let toFigma = 0, toCode = 0;
  for (const row of rows || []) {
    const d = picks instanceof Map ? picks.get(driftRowId(row)) : picks?.[driftRowId(row)];
    if (d === 'code') toFigma++; else if (d === 'figma') toCode++;
  }
  return { toFigma, toCode, total: toFigma + toCode, text: [toFigma && `${toFigma} to Figma`, toCode && `${toCode} to code`].filter(Boolean).join(' · ') || 'Nothing picked' };
}

// ---------- Export to Figma: every token goes to Figma, in one task ----------

/** One code-only drift row per token and mode (or one per token without modes). Aliases stay aliases: code is "{path}". */
export function exportRows(tokens, modes = []) {
  const rows = [];
  for (const t of tokens) {
    const base = { path: t.path, type: t.type, status: 'code-only', exportCollection: t.collection || 'Tokens' };
    const ref = (chain) => (chain?.length ? `{${chain[0]}}` : null);
    if (modes.length) for (const mode of modes) rows.push({ ...base, mode, code: ref(t.modeAliasOf?.[mode]) ?? t.modes?.[mode] ?? t.value, figma: undefined });
    else rows.push({ ...base, code: ref(t.aliasOf) ?? t.value, figma: undefined });
  }
  return rows;
}

/**
 * The Export to Figma task: the sync task with every row set to code → Figma, plus the target file and how the
 * project's collections and themes map to Figma collections and modes. `target`: { file: url } or { create: true, name }.
 */
export function exportTaskText(tokens, { modes = [], target = {}, route = null, project = '' } = {}) {
  const rows = exportRows(tokens, modes);
  if (!rows.length) return null;
  const picks = new Map(rows.map((r) => [driftRowId(r), 'code']));
  const body = syncTaskText(rows, picks, { file: target.file || null, route });
  const collections = new Map();
  for (const t of tokens) collections.set(t.collection || 'Tokens', (collections.get(t.collection || 'Tokens') || 0) + 1);
  const head = [
    `EXPORT TO FIGMA${project ? ` — ${project}` : ''}: send this project's whole token set to Figma as variables.`,
    target.create
      ? `Target: create a new Figma file${target.name ? ` named "${target.name}"` : ''} first (the Figma MCP's create_new_file), then put every variable in it. Report its URL when done.`
      : `Target: the existing Figma file ${target.file}. Add or update variables there; do not delete variables that are not listed.`,
    `Collections: ${[...collections].map(([n, c]) => `${n} (${c} tokens)`).join(', ')}. Each becomes one Figma variable collection with the same name; the "[Name]" in front of each line says which.`,
    modes.length ? `Modes: ${modes.join(', ')}. Each theme becomes a mode in every collection that has values for it, named the same.` : 'No themes: every collection has one mode.',
    'A value in braces, like {color.gray.0}, is an alias: create a Figma variable alias to that variable, not a copy of its value. Create primitives before the aliases that point at them.',
    'Every line below is "add to Figma"; the owner chose code as the source for all of them.',
    '',
  ].join('\n');
  return head + '\n' + body;
}
