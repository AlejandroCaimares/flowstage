// Which MCP servers the owner's agents have, by name only. Reads the project's .mcp.json and the usual
// per-user agent configs; keeps server names and their kind, never env, headers or tokens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mcpRoutes, mcpServersIn, mcpServersInToml } from '../host/sync-core.js';

const MAX_BYTES = 8 * 1024 * 1024;

function readText(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    return { text: fs.readFileSync(file, 'utf8'), mtime: st.mtimeMs };
  } catch { return null; }
}
function readJson(file) {
  const r = readText(file);
  if (!r) return null;
  try { return { json: JSON.parse(r.text), mtime: r.mtime }; } catch { return null; }
}

/** The config files we look at, in order. `home` is overridable for tests. */
export function mcpConfigFiles(dir, home = os.homedir()) {
  return [
    { file: path.join(dir, '.mcp.json'), shape: 'json', from: 'project' },
    { file: path.join(home, '.claude.json'), shape: 'claude', from: 'claude' },
    { file: path.join(home, '.cursor', 'mcp.json'), shape: 'json', from: 'cursor' },
    { file: path.join(home, '.codex', 'config.toml'), shape: 'toml', from: 'codex' },
  ];
}

/** Every detected Figma / Storybook server for this project. */
export function detectMcpServers(dir, { home = os.homedir() } = {}) {
  const abs = path.resolve(dir);
  const out = [];
  for (const { file, shape, from } of mcpConfigFiles(abs, home)) {
    if (shape === 'toml') {
      const r = readText(file);
      if (r) out.push(...mcpServersInToml(r.text).map((s) => ({ ...s, from })));
      continue;
    }
    const r = readJson(file);
    if (!r) continue;
    out.push(...mcpServersIn(r.json, { project: shape === 'claude' ? abs : null }).map((s) => ({ ...s, from })));
  }
  return out;
}

/** Cached per project; re-read when asked, or every 30 s. */
export function createMcp({ dir, getManifest = () => ({}), home = os.homedir(), ttl = 30_000 } = {}) {
  let cache = null, at = 0;
  return {
    routes({ refresh = false } = {}) {
      if (refresh || !cache || Date.now() - at > ttl) { cache = detectMcpServers(dir, { home }); at = Date.now(); }
      const r = mcpRoutes(cache, getManifest()?.mcp);
      return { figma: r.figma, storybook: r.storybook, servers: r.servers.map(({ name, kind, from }) => ({ name, kind, from })) };
    },
  };
}
