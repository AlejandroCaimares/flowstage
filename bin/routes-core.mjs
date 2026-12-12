import { localRoute, resolveRoute, routeParam } from '../host/routes-path-core.js';

const sourceExtension = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx?)$/;
const routePath = (segments) => '/' + segments.filter(Boolean).join('/');
const paramList = (pattern) => pattern.split('/').map(routeParam).filter(Boolean);

function linkedPaths(source) {
  const matches = source.matchAll(/\b(?:href|to)\s*=\s*(?:\{\s*)?(['"])(\/[^'"\n]*)\1|\brouter\.push\(\s*(['"])(\/[^'"\n]*)\3/g);
  return [...new Set([...matches].map((match) => match[2] || match[4]).filter(localRoute).map((url) => url.split(/[?#]/)[0]))];
}

function matchValues(pattern, candidate) {
  const segments = pattern.split('/').slice(1);
  const parts = candidate.split(/[?#]/)[0].replace(/\/$/, '').split('/').slice(1);
  const values = {};
  let index = 0;
  for (const segment of segments) {
    if (!segment) continue;
    const param = routeParam(segment);
    if (!param) {
      if (segment !== parts[index++]) return null;
      continue;
    }
    const value = param.many ? parts.slice(index).join('/') : parts[index];
    if (!value && !param.optional) return null;
    if (value) {
      try { Object.defineProperty(values, param.name, { value: decodeURIComponent(value), enumerable: true }); }
      catch { return null; }
    }
    index = param.many ? parts.length : index + Number(!!value);
  }
  return index === parts.length ? values : null;
}

function objectPath(text, property) {
  const pattern = new RegExp(`(?:^|[,{])\\s*${property}\\s*:\\s*(['"])([^'"]+)\\1`);
  return pattern.exec(text)?.[2];
}

// Literal routes in array/object and JSX configurations. Ignore expressions and computed paths.
function configuredPaths(text) {
  const source = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, '');
  const paths = [];
  const routers = /\b(?:createBrowserRouter\s*\(\s*\[|routes\s*(?::|=)\s*\[)/g;
  for (const start of source.matchAll(routers)) {
    const tail = source.slice(start.index + start[0].length);
    const tokens = tail.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\[\]{}]/g);
    const stack = [{ base: '/', type: '[' }];
    for (const token of tokens) {
      const ch = token[0];
      if (ch === ']' || ch === '}') { stack.pop(); if (!stack.length) break; }
      else if (ch === '[' || ch === '{') {
        const parent = stack.at(-1);
        const after = tail.slice(token.index, token.index + 2000);
        const firstChild = after.search(/\bchildren\s*:/);
        const body = firstChild < 0 ? after : after.slice(0, firstChild);
        const part = ch === '{' ? objectPath(body.split('}')[0], 'path') : null;
        const current = part == null ? parent.base : part.startsWith('/') ? part : routePath([parent.base.replace(/^\/|\/$/g, ''), part]);
        if (part != null && parent.type === '[') paths.push(current);
        stack.push({ base: current, type: ch });
      }
    }
  }
  const parents = ['/'];
  for (const match of source.matchAll(/<\/Route\s*>|<Route\b[^>]*>/g)) {
    if (match[0].startsWith('</')) { if (parents.length > 1) parents.pop(); continue; }
    const part = match[0].match(/\bpath\s*=\s*(?:\{\s*)?(['"])([^'"]+)\1/)?.[2];
    const base = parents.at(-1);
    const current = !part ? base : part.startsWith('/') ? part : routePath([base.replace(/^\/|\/$/g, ''), part]);
    if (part) paths.push(current);
    if (!/\/\s*>$/.test(match[0])) parents.push(current);
  }
  return paths.filter(localRoute);
}

export function discoverRoutes(files, { stack, expoRouter = false } = {}) {
  const routes = new Map();
  const metadata = [];
  function add(pattern, file, text) {
    if (!localRoute(pattern)) return;
    const links = linkedPaths(text);
    const current = routes.get(pattern);
    if (current) current.links = [...new Set([...current.links, ...links])];
    else routes.set(pattern, { pattern, file, params: paramList(pattern), links, notes: [] });
  }
  for (const { file, text } of files) {
    if (!sourceExtension.test(file)) continue;
    const stem = file.replace(sourceExtension, '');
    let match;
    if ((stack === 'next' || expoRouter) && (match = stem.match(/^(?:src\/)?app\/(.+)$/))) {
      const parts = match[1].split('/');
      const leaf = parts.pop();
      if (parts.some((part) => part.startsWith('@') || part.startsWith('_'))) continue;
      const visible = parts.filter((part) => !/^\(.+\)$/.test(part));
      if (stack === 'next') {
        if (leaf === 'page') add(routePath(visible), file, text);
        else if (['layout', 'loading', 'error', 'not-found'].includes(leaf)) metadata.push({ pattern: routePath(visible), leaf, links: linkedPaths(text) });
      } else if (!leaf.startsWith('_') && !leaf.startsWith('+')) {
        add(routePath(leaf === 'index' ? visible : [...visible, leaf]), file, text);
      } else if (leaf === '_layout') metadata.push({ pattern: routePath(visible), leaf: 'layout', links: linkedPaths(text) });
    } else if (stack === 'sveltekit' && (match = stem.match(/^src\/routes\/(.*)\+page(?:\.server)?$/))) {
      if (!/\.svelte$/.test(file)) continue;
      add(routePath(match[1].split('/').filter((part) => !/^\(.+\)$/.test(part))), file, text);
    } else if ((stack === 'next' || stack === 'nuxt' || stack === 'astro') &&
      (match = stem.match(stack === 'astro' ? /^src\/pages\/(.+)$/ : /^(?:src\/|app\/)?pages\/(.+)$/))) {
      const parts = match[1].split('/');
      if (parts[0] === 'api' && stack === 'next' || parts.some((part) => part.startsWith('_')) ||
        /^(?:404|500)$/.test(parts.at(-1))) continue;
      if (stack === 'astro' && !/\.(?:astro|mdx?)$/.test(file)) continue;
      if (parts.at(-1) === 'index') parts.pop();
      add(routePath(parts), file, text);
    } else if (['remix', 'react-router'].includes(stack) && (match = stem.match(/^app\/routes\/(.+)$/))) {
      const parts = match[1].replace(/\/route$/, '').split(/[/.]/).flatMap((part) => {
        if (part.startsWith('_')) return [];
        const clean = part.replace(/_$/, '');
        return clean === '$' ? ['*'] : clean.startsWith('$') ? [':' + clean.slice(1)] : [clean];
      });
      add(routePath(parts), file, text);
    }
    for (const pattern of configuredPaths(text)) add(pattern, file, text);
  }
  const result = [...routes.values()].sort((a, b) => a.pattern.localeCompare(b.pattern));
  for (const route of result) {
    for (const meta of metadata) {
      if (meta.pattern !== route.pattern && meta.pattern !== '/' && !route.pattern.startsWith(meta.pattern + '/')) continue;
      route.notes.push(meta.leaf);
      if (meta.leaf === 'layout') route.links = [...new Set([...route.links, ...meta.links])];
    }
    route.notes = [...new Set(route.notes)];
  }
  const links = [...new Set(result.flatMap((route) => route.links))];
  for (const route of result) {
    route.samples = route.params.length ? links.map((link) => matchValues(route.pattern, link)).find(Boolean) || {} : {};
    route.path = resolveRoute(route.pattern, route.samples);
  }
  return result;
}

export function seedFlows(routes) {
  const byPath = new Map(routes.filter((route) => route.path).map((route) => [route.path, route]));
  const paths = [];
  let budget = 5000;
  function walk(current) {
    if (--budget < 0) return;
    const next = byPath.get(current.at(-1)).links.map((link) => link.split(/[?#]/)[0].replace(/\/$/, '') || '/')
      .filter((link) => byPath.has(link) && !current.includes(link));
    if (current.length === 8 || !next.length) {
      if (current.length > 1) paths.push(current);
    } else for (const link of next) walk([...current, link]);
  }
  if (byPath.has('/')) walk(['/']);
  return paths.sort((a, b) => b.length - a.length).slice(0, 5);
}
