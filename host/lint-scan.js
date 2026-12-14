import { buildModel, liveTokenFiles } from './tokens-core.js';
import { createFrame } from './frame.js';
import { renderMarkdown } from './docs-core.js';
import { checks, readGuide } from './lint-core.js';
import { h, sleep } from './util.js';

async function source(name) {
  const response = await fetch('__fs/' + name, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(name);
  return response.json();
}

// Probes use the same routes, dimensions, theme and story arguments as the board.
async function probe(ctx, box, item, story, options) {
  const device = ctx.device(item.device);
  const url = story ? ctx.components.url(item, device) : ctx.url(item.path, device, item.tweaks, item.variant);
  const frame = createFrame({ device, theme: ctx.prefs.theme, chrome: false, interactive: false });
  box.append(frame.el);
  let timer;
  try {
    const env = ctx.env(device, { frozen: false, variant: item.variant ?? null, tweaks: { ...ctx.prefs.tweaks, ...item.tweaks } });
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 8000); });
    if (!await Promise.race([frame.load(url, env), timeout])) return null;
    await sleep(180);
    const result = await frame.rpc('designLint', { selectors: options.selectors }, 8000);
    if (options.live) result.variables = await frame.rpc('editTokens', {}).catch(() => []);
    return result;
  } finally {
    clearTimeout(timer);
    frame.destroy();
  }
}

export async function scan(ctx, progress, signal) {
  const findings = [], notes = [], rules = [];
  const theme = ctx.prefs.theme;
  const [data, guides, catalog] = await Promise.all([
    source('tokens').catch(() => null), source('docs').catch(() => null),
    ctx.components.load(!!ctx.components.data?.error).catch(() => null)
  ]);
  let brand;
  try { brand = localStorage.getItem('fs.tokens.brand:' + (ctx.manifest.name || location.pathname)); } catch {}
  const model = data?.brands?.find((b) => b.name === brand) || data?.brands?.[0] || data;
  const mode = [model?.name, theme].filter(Boolean).join(' · ');
  const tokens = model?.tokens || [], docs = guides?.docs || [];
  const stories = (catalog?.stories || []).filter((s) => !s.external);
  if (!data) notes.push('Token files unavailable. Retry the scan.');
  if (catalog?.ownError) notes.push(catalog.ownError);
  for (const source of catalog?.sources || []) if (source.message) notes.push(source.message);
  if (catalog?.stories?.some((s) => s.external)) notes.push('External catalog names are checked against controls. External previews are skipped.');
  if (!catalog?.stories?.length) notes.push(catalog?.error || 'Connect Storybook or a gallery for component checks.');
  if (!docs.length) notes.push(guides ? 'Add Markdown under docs/ for guide checks.' : 'Docs unavailable. Retry the scan.');
  notes.push(...(guides?.problems || []));
  for (const t of tokens) {
    if (t.error) findings.push({ kind: 'Tokens', title: t.path, token: t.path, file: t.source?.[0]?.file, message: t.error, issue: { tag: 'Broken alias', detail: t.error }, mode });
  }
  const paths = new Set(docs.map((d) => d.path));
  for (const doc of docs) {
    const template = h('template', { html: renderMarkdown(doc.markdown) });
    readGuide(doc, paths, template.content, rules, findings);
  }
  const compile = (values) => checks(values, catalog?.stories || [], ctx.manifest.components?.renames, rules, theme);
  const inspect = compile(tokens);
  let liveTokens = false;
  const screens = ctx.manifest.canvas?.render === 'app' ? [] : ctx.manifest.screens || [];
  const targets = [...screens, ...stories];
  const skipped = [], invalid = new Set();
  const box = h('div', { class: 'lint-probes', inert: true });
  document.body.append(box);
  let next = 0, done = 0;
  const results = [];
  async function worker() {
    while (next < targets.length && !signal.aborted) {
      const i = next++, item = targets[i], story = i >= screens.length;
      const title = [item.group, item.title || item.id].filter(Boolean).join(' / ');
      const target = { title, mode, path: item.path, ...(story ? { story: item.id } : { screen: item.id }) };
      const options = { live: !tokens.length, selectors: rules.map((r) => r.selector) };
      const raw = await probe(ctx, box, item, story, options).catch(() => null);
      if (!raw?.nodes) skipped.push(title);
      else {
        if (raw.partial) notes.push(title + ' · checked the first 600 elements.');
        for (const index of raw.invalid) invalid.add(index);
        if (raw.variables?.length) {
          liveTokens = true;
          const live = Object.fromEntries(raw.variables.map((v) => [v.name, { [theme]: v.value }]));
          const css = buildModel(liveTokenFiles(live, { prefix: data?.cssPrefix }));
          const values = [...css.tokens.values()].map((t) => ({ ...t, path: t.css }));
          results[i] = compile(values)(target, raw.nodes);
        } else results[i] = inspect(target, raw.nodes);
      }
      progress(++done, targets.length);
    }
  }
  try { await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker)); }
  finally { box.remove(); }
  for (const i of invalid) {
    const rule = rules[i];
    findings.push({ kind: 'Docs', doc: rule.doc, title: rule.doc, message: 'Invalid lint selector · ' + rule.selector, issue: { tag: 'Invalid selector', detail: rule.selector } });
  }
  if (!tokens.length) notes.push(liveTokens ? 'Matching live CSS variables in each preview.' : 'Add token files to check literal styles.');
  if (skipped.length) notes.push('Check the preview and Flowstage bridge for ' + skipped.join(', ') + '.');
  if (!targets.length) notes.push('Add screens or component previews to scan rendered styles.');
  findings.push(...results.flat());
  return { findings, notes, mode, checked: done - skipped.length, total: targets.length, guides: docs.length, rules: rules.length };
}
