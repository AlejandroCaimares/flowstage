// A reader supplies read(file), exists(path) and dirs(path), without running project code.
export function packageInfo(reader) {
  try { return JSON.parse(reader.read('package.json')) || {}; } catch { return {}; }
}

const managers = [
  ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'], ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'],
];

export function workspaceApps(reader) {
  const config = packageInfo(reader).workspaces;
  const patterns = (Array.isArray(config) ? config : config?.packages || []).concat(
    (reader.read('pnpm-workspace.yaml') || '').split('\n').map((line) => line.match(/^\s+-\s+['"]?([^'"#\s]+)['"]?\s*(?:#.*)?$/)?.[1]).filter(Boolean),
  );
  function expand(parts, base = '') {
    if (!parts.length) return reader.exists(base + '/package.json') ? [base] : [];
    const [part, ...rest] = parts;
    if (part === '*') return reader.dirs(base || '.').flatMap((name) => expand(rest, base ? base + '/' + name : name));
    if (!/^[\w.@-]+$/.test(part) || part === '.' || part === '..') return [];
    return expand(rest, base ? base + '/' + part : part);
  }
  return [...new Set(patterns.filter((pattern) => typeof pattern === 'string').flatMap((pattern) => expand(pattern.split('/'))))].sort();
}

export function detect(reader, root = reader) {
  const pkg = packageInfo(reader);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const packageManager = (managers.find(([file]) => reader.exists(file)) || managers.find(([file]) => root.exists(file)))?.[1] || 'npm';
  const has = (name) => Object.hasOwn(deps, name);
  const vite = has('vite');
  const compose = ['build.gradle.kts', 'composeApp/build.gradle.kts', 'build.gradle'].some((file) => /wasmJs/.test(reader.read(file) || ''));
  const flutter = /sdk:\s*flutter/.test(reader.read('pubspec.yaml') || '');
  const recipe = [
    [has('next'), 'next', reader.exists('app') || reader.exists('src/app') ? 'Next.js App Router' : 'Next.js Pages Router', 3000, ['next', 'dev']],
    [has('@sveltejs/kit'), 'sveltekit', 'SvelteKit', 5173, ['vite', 'dev']],
    [has('nuxt'), 'nuxt', 'Nuxt', 3000, ['nuxt', 'dev']],
    [has('astro'), 'astro', 'Astro', 4321, ['astro', 'dev']],
    [has('@react-router/dev'), 'react-router', 'React Router v7', 5173, ['react-router', 'dev']],
    [has('@remix-run/dev'), 'remix', 'Remix', 5173, ['remix', vite ? 'vite:dev' : 'dev']],
    [has('react-scripts'), 'cra', 'Create React App', 3000, ['react-scripts', 'start']],
    [has('expo'), 'expo', 'Expo web', 8081, ['expo', 'start', '--web']],
    [has('@angular/core') || reader.exists('angular.json'), 'angular', 'Angular', 4200, ['ng', 'serve']],
    [vite, 'vite', has('react') ? 'Vite + React' : has('vue') ? 'Vite + Vue' : has('svelte') ? 'Vite + Svelte' : 'Vite', 5173, ['vite']],
    [flutter, 'flutter', 'Flutter web', 8080, ['flutter', 'run', '-d', 'web-server']],
    [compose, 'compose', 'Compose wasm', 8080, ['./gradlew', ':composeApp:wasmJsBrowserDevelopmentRun']],
  ].find(([match]) => match);
  const serve = ['.', 'app', 'public', 'dist', 'out'].find((dir) => reader.exists(dir + '/index.html'));
  if (!recipe) return {
    stack: serve ? 'html' : 'static or unknown', framework: serve ? 'Static HTML' : 'Unknown',
    packageManager, devCommand: null, devPort: null, appUrl: null, serve,
    confidence: serve ? 'high' : 'low', reasons: [serve ? 'Found an index.html' : 'No supported framework or index.html found. Set app.url or app.serve before starting.'],
  };
  const [, stack, framework, defaultPort, fallback] = recipe;
  const script = ['dev', 'start'].find((name) => typeof pkg.scripts?.[name] === 'string');
  const scriptText = script ? pkg.scripts[script] : '';
  const scriptPort = scriptText.match(/(?:^|\s)(?:--port|-p)(?:=|\s+)(\d+)\b/)?.[1];
  const configPort = ['js', 'mjs', 'ts', 'mts', 'cjs', 'cts'].map((ext) =>
    reader.read('vite.config.' + ext)?.match(/\bserver\s*:\s*\{[^}]*\bport\s*:\s*(\d+)/)?.[1]
  ).find(Boolean);
  const envPort = reader.read('.env')?.match(/^\s*(?:export\s+)?PORT\s*=\s*['"]?(\d+)['"]?\s*(?:#.*)?$/m)?.[1];
  const portOptions = [[scriptPort, 'package script'], [configPort, 'Vite config'], [envPort, '.env PORT'], [defaultPort, 'framework default']];
  const [port, source] = portOptions.find(([number]) => Number(number) > 0 && Number(number) <= 65535);
  const fixed = stack === 'compose' || !!scriptPort;
  const flag = stack === 'flutter' ? '--web-port' : '--port';
  let argv = fallback;
  if (script && stack !== 'flutter' && stack !== 'compose') {
    argv = [packageManager, 'run', script];
    if (stack === 'expo' && !/\b--web\b/.test(scriptText)) argv.push(...(packageManager === 'npm' ? ['--'] : []), '--web');
    if (!fixed && stack !== 'cra') {
      if (packageManager === 'npm' && !argv.includes('--')) argv.push('--');
      argv.push(flag, '{port}');
    }
  } else if (stack === 'flutter') argv = [...fallback, flag, '{port}'];
  else if (stack !== 'compose') {
    const [command, ...args] = fallback;
    const exec = { npm: ['npm', 'exec', '--offline', '--'], pnpm: ['pnpm', 'exec'], yarn: ['yarn', 'exec'], bun: ['bun', 'run'] }[packageManager];
    argv = [...exec, command, ...args, ...(stack === 'cra' ? [] : [flag, '{port}'])];
  }
  return {
    stack, framework, packageManager, devCommand: argv.join(' '), argv, devPort: Number(port),
    appUrl: 'http://localhost:' + (fixed ? port : '{port}'), confidence: 'high',
    reasons: [`Detected ${framework}`, `Port ${port} from ${source}`],
  };
}
