import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { detect, packageInfo } from './detect-core.mjs';
import { fileReader } from './import.mjs';
import { discoverRoutes, seedFlows } from './routes-core.mjs';
import { localRoute, resolveRoute } from '../host/routes-path-core.js';

const skipped = new Set(['node_modules', 'dist', 'build', 'coverage', 'storybook-static', 'out']);
const sourceExtension = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx?)$/;

export function findRoutes(dir, manifest) {
  const reader = fileReader(fs.realpathSync(dir));
  const files = [];
  let visited = 0;
  function scan(folder = '') {
    if (visited >= 5000) return;
    const entries = fs.readdirSync(path.join(dir, folder), { withFileTypes: true });
    for (const entry of entries) {
      if (++visited > 5000) break;
      if (entry.name.startsWith('.') || skipped.has(entry.name)) continue;
      const file = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isDirectory()) scan(file);
      else if (entry.isFile() && sourceExtension.test(entry.name)) {
        const text = reader.read(file);
        if (text) files.push({ file, text });
      }
    }
  }
  scan();
  const pkg = packageInfo(reader);
  const routes = discoverRoutes(files, {
    stack: detect(reader).stack, expoRouter: !!(pkg.dependencies?.['expo-router'] || pkg.main === 'expo-router/entry'),
  });
  const existing = new Set((manifest.screens || []).map((screen) => screen.path));
  return { routes: routes.map(({ file, ...route }) => ({ ...route, added: existing.has(route.path) })), flows: seedFlows(routes) };
}

export function addFoundScreens(manifest, result, selection, accepted) {
  if (!Array.isArray(selection) || selection.length > 1000 || !Array.isArray(accepted) || accepted.length > 5) throw new Error('Invalid screen selection.');
  const screens = [...(manifest.screens || [])], flows = [...(manifest.flows || [])];
  const ids = new Set(screens.map(({ id }) => id));
  const urls = new Set(screens.map((screen) => screen.path));
  const added = [];
  for (const entry of selection) {
    const route = result.routes.find(({ pattern }) => pattern === entry?.pattern);
    if (!route) throw new Error('A selected route no longer exists.');
    const url = resolveRoute(route.pattern, entry.values || {});
    if (!url) throw new Error(`Add sample parameters for ${route.pattern}.`);
    if (urls.has(url)) continue;
    const base = route.pattern.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '') || 'home';
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
    urls.add(url);
    added.push(id);
    screens.push({ id, title: url === '/' ? 'Home' : url, path: url, ...(manifest.defaults?.device && { device: manifest.defaults.device }) });
  }
  for (const index of new Set(accepted)) {
    const steps = Number.isInteger(index) ? result.flows[index] : null;
    if (!steps || !steps.every((url) => localRoute(url) && urls.has(url))) throw new Error('Add every screen in a suggested flow first.');
    if (flows.some((flow) => JSON.stringify(flow.steps.map((step) => step.do?.goto)) === JSON.stringify(steps))) continue;
    let n = flows.length + 1;
    while (flows.some((flow) => flow.id === `route-flow-${n}`)) n++;
    flows.push({ id: `route-flow-${n}`, title: `From Home to ${steps.at(-1)}`,
      steps: steps.map((url) => ({ title: url === '/' ? 'Home' : url, do: { goto: url } })) });
  }
  return { manifest: { ...manifest, screens, flows }, added, flowsAdded: flows.length - (manifest.flows || []).length };
}

export function saveFoundScreens(dir, selection, accepted, validate) {
  const file = path.join(dir, 'flowstage.json');
  const current = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = addFoundScreens(current, findRoutes(dir, current), selection, accepted);
  const { errs } = validate(result.manifest);
  if (errs.length) throw new Error(errs.join('\n'));
  if (result.added.length || result.flowsAdded) {
    const temp = path.join(dir, `.flowstage.json.${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, JSON.stringify(result.manifest, null, 2) + '\n', { flag: 'wx' });
      fs.renameSync(temp, file);
    } finally { fs.rmSync(temp, { force: true }); }
  }
  return { added: result.added, flowsAdded: result.flowsAdded };
}
