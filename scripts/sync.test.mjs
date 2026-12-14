import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mcpKind, mcpServersIn, mcpServersInToml, mcpRoutes, checkMcpConfig, driftRowId, driftAction, syncTaskText, exportRows, exportTaskText } from '../host/sync-core.js';
import { detectMcpServers } from '../bin/mcp.mjs';

test('mcpKind tells Figma Console from Figma and Storybook, by name, command or args', () => {
  assert.equal(mcpKind('figma-console'), 'figma-console');
  assert.equal(mcpKind('design', { command: 'npx', args: ['-y', 'figma-console-mcp@latest'] }), 'figma-console');
  assert.equal(mcpKind('figma', { url: 'https://mcp.figma.com/mcp' }), 'figma');
  assert.equal(mcpKind('sb', { args: ['@storybook/addon-mcp'] }), 'storybook');
  assert.equal(mcpKind('github', { command: 'gh' }), null);
  // env is never read, so a token mentioning figma does not count
  assert.equal(mcpKind('other', { env: { FIGMA_TOKEN: 'x' } }), null);
});

test('mcpServersIn reads mcpServers and Claude per-project servers', () => {
  const json = { mcpServers: { 'figma-console': {}, slack: {} }, projects: { '/p': { mcpServers: { storybook: { command: 'npx' } } } } };
  assert.deepEqual(mcpServersIn(json, { project: '/p' }).map((s) => s.kind), ['figma-console', 'storybook']);
  assert.deepEqual(mcpServersIn(json).map((s) => s.kind), ['figma-console']);
});

test('mcpServersInToml reads Codex mcp_servers tables', () => {
  const toml = '[model]\nx = 1\n[mcp_servers.figma]\nurl = "https://mcp.figma.com/mcp"\n[mcp_servers.tools]\ncommand = "npx"\nargs = ["-y", "figma-console-mcp"]\n[other]\n';
  assert.deepEqual(mcpServersInToml(toml).map((s) => [s.name, s.kind]), [['figma', 'figma'], ['tools', 'figma-console']]);
});

test('mcpRoutes prefers Figma Console, and the manifest override wins', () => {
  const found = [{ name: 'figma', kind: 'figma' }, { name: 'fc', kind: 'figma-console' }, { name: 'sb', kind: 'storybook' }];
  assert.equal(mcpRoutes(found).figma.kind, 'figma-console');
  assert.equal(mcpRoutes(found).figma.server, 'fc');
  assert.equal(mcpRoutes(found).storybook.server, 'sb');
  assert.equal(mcpRoutes(found, { figma: 'figma' }).figma.kind, 'figma');
  assert.equal(mcpRoutes(found, { figma: false, storybook: false }).figma, null);
  assert.equal(mcpRoutes([], { figma: 'figma-console' }).figma.declared, true);
  assert.equal(mcpRoutes([]).figma, null);
});

test('checkMcpConfig', () => {
  assert.deepEqual(checkMcpConfig(undefined), []);
  assert.deepEqual(checkMcpConfig({ figma: 'figma-console', storybook: false }), []);
  assert.equal(checkMcpConfig({ figma: 'sketch' }).length, 1);
  assert.equal(checkMcpConfig({ jira: true }).length, 1);
  assert.equal(checkMcpConfig('x').length, 1);
});

test('detectMcpServers reads project and home configs, names only', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flowstage-mcp-'));
  const dir = path.join(root, 'proj'), home = path.join(root, 'home');
  fs.mkdirSync(dir); fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { storybook: { command: 'npx', args: ['storybook-mcp'], env: { SECRET: 's3cret' } } } }));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ projects: { [path.resolve(dir)]: { mcpServers: { 'figma-console': { env: { FIGMA_ACCESS_TOKEN: 'figd_x' } } } } } }));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), '[mcp_servers.figma]\nurl = "https://mcp.figma.com/mcp"\n');
  const found = detectMcpServers(dir, { home });
  assert.deepEqual(found.map((s) => [s.name, s.kind, s.from]).sort(), [['figma', 'figma', 'codex'], ['figma-console', 'figma-console', 'claude'], ['storybook', 'storybook', 'project']]);
  assert.ok(!JSON.stringify(found).includes('s3cret') && !JSON.stringify(found).includes('figd_'));
  fs.rmSync(root, { recursive: true, force: true });
});

const rows = [
  { path: 'color.accent', mode: 'light', status: 'differs', code: '#0a7', figma: '#0b8', type: 'color' },
  { path: 'color.accent', mode: 'dark', status: 'differs', code: '#3c9', figma: '#4da', type: 'color' },
  { path: 'space.xl', mode: null, status: 'figma-only', code: null, figma: 40, type: 'dimension' },
  { path: 'radius.pill', mode: null, status: 'code-only', code: '999px', figma: null, type: 'dimension' },
];

test('driftAction words each direction for each status', () => {
  assert.match(driftAction(rows[0], 'code'), /^Figma \(light\): #0b8 → #0a7$/);
  assert.match(driftAction(rows[0], 'figma'), /^Code \(light\): #0a7 → #0b8$/);
  assert.match(driftAction(rows[2], 'figma'), /^Add to code/);
  assert.match(driftAction(rows[2], 'code'), /^Remove from Figma/);
  assert.match(driftAction(rows[3], 'code'), /^Add to Figma/);
  assert.match(driftAction(rows[3], 'figma'), /^Remove from code/);
});

test('syncTaskText follows the picks and names the route tools', () => {
  const picks = { [driftRowId(rows[0])]: 'code', [driftRowId(rows[1])]: 'figma', [driftRowId(rows[2])]: 'figma' };
  const console = syncTaskText(rows, picks, { file: 'abc', route: { kind: 'figma-console', server: 'figma-console' } });
  assert.match(console, /Sync 2 design tokens/);
  assert.match(console, /Update Figma to match code \(1\):\n- color\.accent: Figma \(light\)/);
  assert.match(console, /Update code to match Figma \(2\):/);
  assert.match(console, /figma_batch_update_variables/);
  assert.ok(!console.includes('radius.pill'), 'skipped rows are left out');
  const official = syncTaskText(rows, { [driftRowId(rows[0])]: 'code' }, { route: { kind: 'figma' } });
  assert.match(official, /use_figma/);
  assert.ok(!/Update code to match/.test(official));
  const none = syncTaskText(rows, new Map([[driftRowId(rows[3]), 'code']]));
  assert.match(none, /No Figma MCP was detected/);
  const codeOnly = syncTaskText(rows, { [driftRowId(rows[1])]: 'figma' }, { route: { kind: 'figma-console' } });
  assert.ok(!codeOnly.includes('figma_batch'), 'no Figma tools when nothing goes to Figma');
  assert.equal(syncTaskText(rows, {}), null);
});

test('pickLabels and pickSummary', async () => {
  const { pickLabels, pickSummary } = await import('../host/sync-core.js');
  assert.deepEqual(pickLabels(rows[0]), { code: 'Use code', figma: 'Use Figma' });
  assert.deepEqual(pickLabels(rows[2]), { code: 'Remove from Figma', figma: 'Add to code' });
  assert.deepEqual(pickLabels(rows[3]), { code: 'Add to Figma', figma: 'Remove from code' });
  const s = pickSummary(rows, new Map([[driftRowId(rows[0]), 'code'], [driftRowId(rows[1]), 'figma'], [driftRowId(rows[2]), 'figma']]));
  assert.deepEqual([s.toFigma, s.toCode, s.total, s.text], [1, 2, 3, '1 to Figma · 2 to code']);
  assert.equal(pickSummary(rows, {}).text, 'Nothing picked');
});

test('syncTaskText maps themes to Figma modes and asks for the export file to follow', () => {
  const t = syncTaskText(rows, { [driftRowId(rows[0])]: 'code' }, { file: 'tokens/figma.tokens.json', source: 'file', modes: { Light: 'light', Dark: 'dark' }, route: { kind: 'figma-console' } });
  assert.match(t, /Themes are Figma modes: light = "Light"\./);
  assert.match(t, /write the same values into that file/);
  const rest = syncTaskText(rows, { [driftRowId(rows[1])]: 'figma' }, { file: 'abc', source: 'rest', modes: { Dark: 'dark' } });
  assert.ok(!/Themes are Figma modes|export/.test(rest), 'code-side picks need neither');
});

test('Export to Figma: every token and mode is one add-to-Figma row; aliases stay aliases; the target and MCP are named', () => {
  const tokens = [
    { path: 'color.gray.0', type: 'color', value: '#ffffff', collection: 'Primitives', modes: { light: '#ffffff', dark: '#ffffff' } },
    { path: 'color.surface', type: 'color', value: '#ffffff', collection: 'Semantic', aliasOf: ['color.gray.0'],
      modes: { light: '#ffffff', dark: '#26262c' }, modeAliasOf: { light: ['color.gray.0'], dark: ['color.gray.800'] } },
  ];
  const rows = exportRows(tokens, ['light', 'dark']);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.status === 'code-only'));
  assert.equal(rows.find((r) => r.path === 'color.surface' && r.mode === 'dark').code, '{color.gray.800}');
  assert.equal(exportRows(tokens, []).length, 2);
  const route = { kind: 'figma-console', server: 'figma-console' };
  const text = exportTaskText(tokens, { modes: ['light', 'dark'], target: { create: true, name: 'Acme tokens' }, route, project: 'Acme' });
  assert.match(text, /create a new Figma file named "Acme tokens"/);
  assert.match(text, /Primitives \(1 tokens\), Semantic \(1 tokens\)/);
  assert.match(text, /Modes: light, dark/);
  assert.match(text, /\[Semantic\] color\.surface: Add to Figma \(dark\): \{color\.gray\.800\}/);
  assert.match(text, /Figma Console MCP \(server "figma-console"\)/);
  const existing = exportTaskText(tokens, { target: { file: 'https://www.figma.com/design/abc/x' }, route: null });
  assert.match(existing, /existing Figma file https:\/\/www\.figma\.com\/design\/abc\/x/);
  assert.match(existing, /No Figma MCP was detected/);
  assert.equal(exportTaskText([], {}), null);
});
