// Phase C1: find and read a project's token files into the model (host/tokens-core.js), and the `flowstage tokens` command.
import fs from 'node:fs';
import path from 'node:path';
import { buildBrands, checkTokensConfig, cssTokenFiles, isMaterialTheme, matchLive, materialFiles, modeFilesFromDTCG, READ_CSS_VARS, toCSS, toDTCG } from '../host/tokens-core.js';
import { createTokenMatcher, lintSource } from '../host/token-lint-core.js';
import { newId } from '../host/comments-core.js';

const SKIP = new Set(['node_modules', '.git', '.flowstage', 'dist', 'build', '.next', 'coverage', 'storybook-static', 'flowstage-assets', 'flowstage-export']);
const AUTO = ['tokens/**/*.json', 'tokens/**/*.css', 'design-tokens/**/*.json', 'design-tokens/**/*.css', 'properties/**/*.json', '**/*.tokens.json', '**/*.tokens', '**/*.tokens.css', '**/material-theme.json'];
const MODE_NAME = /(^|[._-])(light|dark)([._-]|$)/i;

/** A glob ('tokens/**' + '/*.json', '*.tokens.json') → RegExp over /-separated relative paths. */
export function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

function walk(dir, depth = 6, rel = '', out = []) {
  if (depth < 0) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SKIP.has(e.name) || (e.name.startsWith('.') && e.name !== '.tokens')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), depth - 1, r, out);
    else if (e.isFile()) out.push(r);
  }
  return out;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/**
 * The token files of a project: [{ name, json, mode? }] plus problems. cfg: flowstage.json "tokens" (optional).
 * A Tokens Studio folder ($metadata.json / $themes.json beside set files) is read as one file.
 */
export function loadTokenFiles(dir, cfg = {}) {
  const problems = [];
  const all = walk(dir);
  const globs = (cfg.files?.length ? cfg.files : AUTO).map(globRe);
  let picked = all.filter((f) => /\.(json|tokens|css)$/.test(f)).filter((f) => globs.some((g) => g.test(f)));
  const modeFiles = Object.entries(cfg.modes || {});
  for (const [, f] of modeFiles) if (!picked.includes(f) && fs.existsSync(path.join(dir, f))) picked.push(f);

  // Tokens Studio multi-file folders ($metadata.json / $themes.json), found wherever they are unless files says otherwise.
  const marker = /(^|\/)\$(metadata|themes)\.json$/;
  const studio = new Set((cfg.files?.length ? picked : all).filter((f) => marker.test(f)).map((f) => path.posix.dirname(f)));
  for (const folder of studio) {
    const base = folder === '.' ? '' : folder + '/';
    for (const f of all) if (f.startsWith(base) && f.endsWith('.json') && !f.slice(base.length).includes('/') && !picked.includes(f)) picked.push(f);
  }
  const files = [];
  for (const folder of studio) {
    const base = folder === '.' ? '' : folder + '/';
    const assembled = {};
    try {
      if (fs.existsSync(path.join(dir, base + '$metadata.json'))) assembled.$metadata = readJson(path.join(dir, base + '$metadata.json'));
      if (fs.existsSync(path.join(dir, base + '$themes.json'))) assembled.$themes = readJson(path.join(dir, base + '$themes.json'));
      const order = assembled.$metadata?.tokenSetOrder || picked.filter((f) => f.startsWith(base) && !f.slice(base.length).includes('$')).map((f) => f.slice(base.length).replace(/\.json$/, ''));
      for (const set of order) {
        const f = path.join(dir, base + set + '.json');
        if (fs.existsSync(f)) assembled[set] = readJson(f);
        else problems.push(`${base}${set}.json: listed in $metadata.json but missing`);
      }
      if (!assembled.$metadata) assembled.$metadata = { tokenSetOrder: order };
      files.push({ name: folder === '.' ? '(Tokens Studio)' : folder, json: assembled, format: 'tokens-studio' });
    } catch (e) { problems.push(`${folder}: ${e.message}`); }
  }
  const paths = picked.map((f) => path.posix.normalize(f));
  picked = picked.filter((f) => ![...studio].some((s) => (s === '.' ? !f.includes('/') : f.startsWith(s + '/'))));

  const modeOf = new Map(modeFiles.map(([mode, f]) => [f, mode]));
  // Figma's own variables export: one file per collection and mode, "<Collection>.<Mode>.tokens.json".
  const figma = new Map();
  for (const f of picked) {
    const m = /(?:^|\/)([^/]+)\.([^./]+)\.tokens\.json$/.exec(f);
    if (m) figma.set(m[1], [...(figma.get(m[1]) || []), [f, m[2]]]);
  }
  // A collection named like "Brand" (or tokens.brandCollection) has a mode per brand, not per theme.
  const isBrandCollection = (c) => (cfg.brandCollection ? c === cfg.brandCollection : /\b(brands?|tenants?|clients?)\b/i.test(c));
  const collectionOf = new Map(), brandOf = new Map();
  for (const [collection, list] of figma) {
    for (const [f] of list) collectionOf.set(f, collection);
    if (list.length < 2 && !isBrandCollection(collection)) continue;
    if (isBrandCollection(collection)) { for (const [f, mode] of list) brandOf.set(f, mode); list.brand = true; continue; }
    const first = (list.find(([, m]) => /^light$/i.test(m)) || list[0])[0];
    for (const [f, mode] of list) if (!modeOf.has(f)) modeOf.set(f, mode.toLowerCase() === 'mode 1' ? 'default' : mode.toLowerCase());
    list.base = first;
  }
  const figmaBase = new Set([...figma.values()].map((l) => l.base).filter(Boolean));
  // Brands: tokens.brands globs, or folders named brands/<name>/ (and brand/<name>/).
  const brandGlobs = Object.entries(cfg.brands || {}).map(([b, gs]) => [b, gs.map(globRe)]);
  const brandFor = (f) => brandOf.get(f) ?? brandGlobs.find(([, gs]) => gs.some((g) => g.test(f)))?.[0] ?? /(?:^|\/)brands?\/([^/]+)\//i.exec(f)?.[1] ?? null;
  // Collections: tokens.collections { name: { files } } claim files; Figma's collections are named by the export.
  const collGlobs = Object.entries(cfg.collections || {}).filter(([, c]) => c && typeof c === 'object' && c.files).map(([n, c]) => [n, c.files.map(globRe)]);
  const collectionFor = (f) => collGlobs.find(([, gs]) => gs.some((g) => g.test(f)))?.[0] ?? collectionOf.get(f) ?? null;
  const tag = (x, f) => { const b = brandFor(f), c = collectionFor(f); return { ...x, ...(b && { brand: b }), ...(c && { collection: c }) }; };
  for (const f of picked.sort()) {
    if (f.endsWith('.css')) {
      try { files.push(...cssTokenFiles(fs.readFileSync(path.join(dir, f), 'utf8'), f, { prefix: cfg.cssPrefix }).map((x) => (x.brand ? { ...tag(x, f), brand: x.brand } : tag(x, f)))); }
      catch (e) { problems.push(`${f}: ${e.message}`); }
      continue;
    }
    let json;
    try { json = readJson(path.join(dir, f)); } catch (e) { problems.push(`${f}: ${e.message}`); continue; }
    if (isMaterialTheme(json)) { files.push(...materialFiles(json, f).map((x) => tag(x, f))); continue; }
    if (figmaBase.has(f)) files.push(tag({ name: f, json }, f));
    // A "dark"/"light" file is that mode's values unless the config says otherwise.
    const mode = modeOf.get(f) ?? (cfg.modes ? undefined : MODE_NAME.exec(path.posix.basename(f))?.[2]?.toLowerCase());
    files.push(tag({ name: f, json, ...(mode && { mode }) }, f));
    if (!mode) files.push(...modeFilesFromDTCG(json).map((x) => tag(x, f)));
  }
  // With a dark file but no light one, the base is the light mode.
  const modes = new Set(files.map((x) => x.mode).filter(Boolean));
  if (modes.has('dark') && !modes.has('light') && !files.some((x) => x.format === 'tokens-studio')) {
    for (const x of files.filter((x) => !x.mode)) files.push({ ...x, mode: 'light' });
  }
  return { files, problems, paths };
}

/**
 * The whole model for a project folder: the first brand's model, plus brands: [{ name, tokens, modes, problems,
 * collections, collectionsOn }] when the project has more than one brand (one brand is shown at a time).
 */
export function projectTokens(dir, manifest, loaded) {
  const cfg = manifest?.tokens || {};
  const { files, problems } = loaded ?? loadTokenFiles(dir, cfg);
  const kinds = Object.fromEntries(Object.entries(cfg.collections || {}).map(([n, c]) => [n, typeof c === 'string' ? c : c?.kind]).filter(([, k]) => k));
  const { brands, models } = buildBrands(files.map(({ format, ...f }) => f), { format: cfg.format || 'auto', brandGroup: cfg.brandGroup, collectionKinds: kinds });
  const model = models[0];
  const list = brands.map((name, i) => ({ name, modes: models[i].modes, tokens: [...models[i].tokens.values()], problems: models[i].problems, collections: models[i].collections, collectionsOn: models[i].collectionsOn }));
  return { ...model, brands: list, icons: projectIcons(dir, cfg), files: [...new Set(files.map((f) => f.name.replace(/ \(from \$extensions\)$/, '')))], problems: [...problems, ...model.problems] };
}

const ICONS_AUTO = ['icons/**/*.svg', '**/icons/**/*.svg', '**/icon/**/*.svg', 'assets/**/icons/**/*.svg'];
/**
 * The project's SVG icons (tokens.icons globs, or folders named icons/): [{ name, file, set, svg }], at most 800, each
 * under 64 KB. The page draws them as images (an <img> runs no script), so the SVG text is passed as is.
 */
export function projectIcons(dir, cfg = {}) {
  if (cfg.icons === false) return [];
  const globs = (Array.isArray(cfg.icons) && cfg.icons.length ? cfg.icons : ICONS_AUTO).map(globRe);
  const out = [];
  for (const f of walk(dir).filter((x) => x.endsWith('.svg') && globs.some((g) => g.test(x))).sort()) {
    if (out.length >= 800) break;
    try {
      const full = path.join(dir, f);
      if (fs.statSync(full).size > 65536) continue;
      const svg = fs.readFileSync(full, 'utf8');
      if (!/<svg[\s>]/i.test(svg)) continue;
      const parts = f.split('/');
      const i = parts.findIndex((p) => /^icons?$/i.test(p));
      out.push({ name: parts.at(-1).replace(/\.svg$/i, ''), file: f, set: parts.slice(i + 1, -1).join('/') || (i > 0 ? parts[i - 1] : ''), svg });
    } catch {}
  }
  return out;
}

/** What /__fs/tokens and the static __fs/tokens.json serve. */
export function tokensPayload(t, cssPrefix = '') {
  return { files: t.files, modes: t.modes, tokens: [...t.tokens.values()], problems: t.problems, cssPrefix, collections: t.collections, collectionsOn: t.collectionsOn,
    brands: t.brands.map((b) => ({ ...b, brand: b.name })), icons: t.icons || [] };
}

/** List, export, or lint a project's design tokens. */
export async function tokensCmd(args, { c, readManifest, startServer, launchChrome, findChrome, connect, firstPage, sleep, sendOps }) {
  const sub = args._[1] === 'export' || args._[1] === 'lint' ? args._[1] : null;
  const dir = path.resolve(args._[sub ? 2 : 1] || '.');
  const manifest = await readManifest(dir);
  if (sub === 'lint') return lintCmd(dir, manifest, args, { c, sendOps });
  const model = projectTokens(dir, manifest);
  if (sub === 'export') {
    const format = args.format || 'dtcg';
    if (!['dtcg', 'css'].includes(format)) throw new Error('--format must be dtcg or css');
    const text = format === 'css' ? toCSS(model, { prefix: manifest.tokens?.cssPrefix }) : JSON.stringify(toDTCG(model), null, 2) + '\n';
    if (args.out) { fs.writeFileSync(path.resolve(args.out), text); console.log(`${c.green('✓')} ${model.tokens.size} tokens → ${args.out}`); }
    else process.stdout.write(text);
    return;
  }
  let live = null;
  if (args.live) live = await readLive(dir, manifest, { startServer, launchChrome, findChrome, connect, firstPage, sleep, c });
  const match = live ? matchLive(model, live, { prefix: manifest.tokens?.cssPrefix }) : null;
  if (args.json) {
    console.log(JSON.stringify({ files: model.files, modes: model.modes, tokens: [...model.tokens.values()], problems: model.problems, ...(live && { live, match }) }, null, 2));
    return;
  }
  if (!model.tokens.size && !live) {
    console.log(c.dim(`No token files found in ${dir}. Add "tokens": { "files": ["tokens/**/*.json"] } to flowstage.json, or put DTCG, Tokens Studio or Style Dictionary files in tokens/.`));
  }
  if (model.tokens.size) {
    console.log(`${c.bold(model.tokens.size + ' tokens')} from ${model.files.join(', ')}${model.modes.length ? c.dim(' · themes ' + model.modes.join(', ')) : ''}`);
    if (model.brands.length) console.log(c.dim(`  brands ${model.brands.map((b) => b.name).join(', ')} (showing ${model.brands[0].name}; the Tokens page switches)`));
    if (model.collectionsOn) console.log(c.dim(`  collections ${model.collections.map((x) => x.name + (x.kind ? ` (${x.kind})` : '')).join(', ')}`));
    const groups = new Map();
    for (const t of model.tokens.values()) { const g = t.path.split('.')[0]; groups.set(g, (groups.get(g) || []).concat(t)); }
    for (const [g, list] of groups) {
      console.log(`\n  ${c.bold(g)}`);
      for (const t of list) {
        const v = (x) => (x && typeof x === 'object' ? JSON.stringify(x) : String(x ?? '—'));
        const modes = model.modes.length ? '  ' + model.modes.map((m) => c.dim(m + ' ') + v(t.modes[m])).join('  ') : '';
        console.log(`    ${t.path.padEnd(28)} ${c.dim((t.type || '').padEnd(10))} ${v(t.value)}${t.aliasOf ? c.dim(' ← {' + t.aliasOf[0] + '}') : ''}${modes}`);
      }
    }
  }
  if (match) {
    const by = (k) => match.matched.filter((m) => m.by === k).length;
    console.log(`\n${c.bold('In the app')}: ${Object.keys(live).length} custom properties · ${match.matched.length} match a token (${by('name')} by name, ${by('value')} by value)`);
    for (const m of match.matched.filter((m) => !m.same)) console.log(c.yellow('  differs  ') + `${m.name} ≠ ${m.path}`);
    if (match.codeOnly.length) console.log(c.yellow('  in code only  ') + match.codeOnly.join(' '));
    if (match.filesOnly.length) console.log(c.dim('  in files only  ') + match.filesOnly.join(' '));
  }
  for (const p of model.problems) console.log(c.red('  problem ') + p);
  if (model.problems.length) process.exitCode = 1;
}

// Plain names stay plain; anything with spaces or odd characters is quoted so a file name can't pass for more text.
const plain = (x) => (/^[\w./@+-]+$/.test(x) ? x : JSON.stringify(x));
const findingLine = (f) => `${plain(f.file)}:${f.line} ${f.property}: ${plain(f.value)} → ${f.tokens.join(', ')} (${f.confidence}${f.otherUse ? ', named for another use' : ''})`;

async function lintCmd(dir, manifest, args, { c, sendOps }) {
  const errors = checkTokensConfig(manifest.tokens);
  if (errors.length) throw new Error(errors.join('\n'));
  const cfg = manifest.tokens || {};
  const loaded = loadTokenFiles(dir, cfg);
  const model = projectTokens(dir, manifest, loaded);
  const brand = model.brands[0]?.name ?? null;
  const ignore = (cfg.lint?.ignore || []).map((g) => globRe(path.posix.normalize(g)));
  const definitions = new Set(loaded.paths);
  const match = createTokenMatcher(model.tokens.values());
  const findings = [];
  const problems = [...model.problems];
  for (const file of model.tokens.size ? walk(dir, Infinity).sort() : []) {
    if (!/\.(css|scss|[jt]sx?|vue|svelte)$/i.test(file) || definitions.has(file) || ignore.some((g) => g.test(file))) continue;
    let source;
    try { source = fs.readFileSync(path.join(dir, file), 'utf8'); }
    catch (e) { problems.push(`${file}: ${e.message}`); continue; }
    findings.push(...lintSource(file, source, match));
  }
  const report = { brand, findings, problems };
  if (args['fix-task'] && findings.length) {
    const id = newId();
    const at = new Date().toISOString();
    const author = 'Flowstage token lint';
    const text = [
      `Replace these hard-coded values with tokens${brand ? ` for the ${JSON.stringify(brand)} brand` : ''}.`,
      ...findings.map(findingLine),
      '',
      'Use the codebase’s existing token syntax, such as a CSS custom property or a theme object. Where several tokens match, choose by the property’s purpose and ask if the intended token is unclear. Preserve the intended appearance across themes. Run flowstage tokens lint and flowstage check, then mark the task done.',
    ].join('\n');
    const comment = { id, anchor: { view: 'tokens' }, author, created: at, text, context: { kind: 'tokens', brand, findings } };
    const store = await sendOps(dir, {}, [{ op: 'add', comment }, { op: 'send', id, to: 'agent', by: author, at }]);
    report.task = { id, number: store.comments.findIndex((x) => x.id === id) + 1 };
  }
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(c.bold(`${findings.length} token lint finding${findings.length === 1 ? '' : 's'}`) + (brand ? ` · brand ${JSON.stringify(brand)}` : ''));
    if (!model.tokens.size) console.log(c.dim('No token files with usable values were found.'));
    for (const finding of findings) console.log('  ' + findingLine(finding));
    for (const problem of problems) console.log(c.red('  problem ') + problem);
    if (report.task) console.log(`${c.green('✓')} Created agent task #${report.task.number}`);
  }
  if (problems.length) process.exitCode = 1;
}

/** The app's custom properties in each theme, read in headless Chrome: { '--name': { light, dark } }. */
async function readLive(dir, manifest, { startServer, launchChrome, findChrome, connect, firstPage, sleep, c }) {
  const chromePath = findChrome();
  if (!chromePath) throw new Error('--live needs Chrome, Edge or another Chromium browser. Run flowstage setup-browser or set CHROME_PATH.');
  const server = await startServer(dir);
  const chrome = await launchChrome(chromePath, { size: { w: 800, h: 800 } });
  try {
    const m = await fetch(server.url + '/__fs/manifest').then((r) => r.json()).catch(() => manifest);
    const app = m.app?.serve ? `${server.url}/app/${m.app.entry || ''}` : m.app?.url;
    if (!app) throw new Error('The manifest has no app to read.');
    const themes = manifest.themes?.length ? manifest.themes : ['light'];
    const cdp = await connect((await firstPage(chrome.port)).webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    const out = {};
    for (const theme of themes) {
      // The bridge reads its env (theme) from window.name before the app's first paint.
      const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.name = 'fs:' + ${JSON.stringify(JSON.stringify({ theme }))};` });
      await cdp.send('Page.navigate', { url: app + (app.includes('?') ? '&' : '?') + 'fs_tokens=' + Date.now() });
      await sleep(2500);
      const vars = await cdp.evaluate(`(function(){ document.documentElement.setAttribute('data-fs-theme', ${JSON.stringify(theme)}); return ${READ_CSS_VARS}; })()`);
      for (const [name, value] of Object.entries(vars || {})) (out[name] ||= {})[theme] = value;
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
    cdp.close();
    return out;
  } finally { await chrome.close(); await server.stop(); }
}
