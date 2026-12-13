// flowstage a11y: accessibility checks per screen (#34). Headless Chrome visits each screen the way
// `flowstage components` does, the bridge measures (Flowstage.a11yScan), host/a11y-core.js judges.
import path from 'node:path';
import { A11Y_RULES, a11yTaskText, evaluateA11y, summarize } from '../host/a11y-core.js';
import { deviceTable } from '../host/devices.js';
import { BROWSER_NAMES } from './browsers.mjs';
import { whereUsedUrl } from './components.mjs';

const SCAN_CALL = `(() => { try {
  const api = window.Flowstage;
  return api && typeof api.a11yScan === 'function' ? api.a11yScan() : { error: 'no-bridge' };
} catch (error) { return { error: String(error && error.message || error) }; } })()`;

function cacheBust(url) {
  try { const u = new URL(url); u.searchParams.set('__fs_a11y', String(Date.now())); return u.href; } catch { return url; }
}

async function scanScreen(cdp, url, env, device) {
  const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { window.name = 'fs:' + ${JSON.stringify(JSON.stringify(env))}; } catch (e) {}`,
  });
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: device.w, height: device.h, deviceScaleFactor: 1, mobile: device.kind !== 'desktop' });
    await cdp.send('Page.navigate', { url: cacheBust(url) });
    let scan = null;
    // Wait for the bridge, then for the page to stop changing size (fonts, data) before measuring.
    for (let attempt = 0, last = -1; attempt < 30; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt < 4 ? 300 : 200));
      scan = await cdp.evaluate(SCAN_CALL);
      if (scan?.error === 'no-bridge') continue;
      const size = scan && !scan.error ? scan.text.length + scan.targets.length * 1000 + scan.names.length * 1e6 : -2;
      if (size === last && size > 0) break;
      last = size;
    }
    return scan;
  } finally {
    if (script?.result?.identifier) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.result.identifier });
  }
}

/** Every screen × chosen theme, judged. Exported for the dev server's "Check accessibility" fallback and tests. */
export async function runA11y(dir, manifest, { screenIds, themes, startServer, launchChrome, findChrome, connect, firstPage }) {
  const chromePath = findChrome();
  if (!chromePath) throw new Error(`No Chrome found. Install ${BROWSER_NAMES} or run flowstage setup-browser to check accessibility.`);
  const screens = (manifest.screens || []).filter((s) => !screenIds?.length || screenIds.includes(s.id));
  const server = await startServer(dir);
  const chrome = await launchChrome(chromePath, { size: { w: 1280, h: 900 } });
  const results = [];
  try {
    const cdp = await connect((await firstPage(chrome.port)).webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const devices = deviceTable(manifest);
    const tweaks = Object.fromEntries((manifest.tweaks || []).filter((t) => t.key && t.type !== 'button').map((t) => [t.key, t.default ?? '']));
    for (const theme of themes) {
      for (const screen of screens) {
        const device = devices[screen.device] || devices[manifest.defaults?.device] || devices['iphone-16'] || { id: 'desktop', kind: 'desktop', w: 1280, h: 800 };
        const screenTweaks = { ...tweaks, ...(screen.tweaks || {}) };
        const env = {
          device: { id: device.id, kind: device.kind, os: device.os, w: device.w, h: device.h, safeTop: device.safeTop || 0, safeBottom: device.safeBottom || 0 },
          theme, tweaks: screenTweaks, variant: screen.variant ?? null,
        };
        const url = whereUsedUrl(manifest, server.url, screen, { device, theme, tweaks: screenTweaks, variant: screen.variant });
        const scan = await scanScreen(cdp, url, env, device).catch((e) => ({ error: e.message }));
        const base = { screen: screen.id, title: screen.title || screen.id, theme, device: device.id };
        if (!scan || scan.error) { results.push({ ...base, error: scan?.error === 'no-bridge' ? 'The Flowstage bridge did not load on this screen.' : scan?.error || 'Could not read the screen.' }); continue; }
        const findings = evaluateA11y(scan, { touch: device.kind !== 'desktop' });
        results.push({ ...base, findings, summary: summarize(findings), truncated: !!scan.truncated });
      }
    }
    cdp.close();
  } finally {
    await chrome.close();
    await server.stop();
  }
  return results;
}

export async function a11yCmd(args, deps) {
  const { c, readManifest, sendOps } = deps;
  const dir = path.resolve(args._[1] || '.');
  const manifest = await readManifest(dir);
  if (manifest.canvas?.render === 'app') {
    console.log(c.dim('Accessibility checks need a DOM; canvas-rendered apps (Flutter, Compose, "canvas": { "render": "app" }) are not supported.'));
    return;
  }
  const all = manifest.themes?.length ? manifest.themes : ['light'];
  const themes = args.theme === 'all' ? all : args.theme ? [args.theme] : [all.includes(manifest.defaults?.theme) ? manifest.defaults.theme : all[0]];
  for (const t of themes) if (!all.includes(t)) throw new Error(`Unknown theme ${JSON.stringify(t)}. This project has: ${all.join(', ')}.`);
  const screenIds = args.screen ? String(args.screen).split(',') : null;
  if (screenIds) for (const id of screenIds) if (!(manifest.screens || []).some((s) => s.id === id)) throw new Error(`No screen ${JSON.stringify(id)} in flowstage.json.`);
  const results = await runA11y(dir, manifest, { ...deps, screenIds, themes });

  if (args['fix-task']) {
    for (const r of results.filter((x) => x.findings?.some((f) => f.severity === 'fail'))) {
      const id = Math.random().toString(36).slice(2, 10), at = new Date().toISOString(), author = 'Flowstage accessibility';
      const fails = r.findings.filter((f) => f.severity === 'fail');
      const comment = { id, anchor: { view: 'canvas', screen: r.screen }, author, created: at,
        text: a11yTaskText(r.title, fails, { theme: themes.length > 1 ? r.theme : undefined }),
        context: { kind: 'a11y', screen: r.screen, theme: r.theme, findings: fails.map(({ rule, name, message }) => ({ rule, name, message })) } };
      const store = await sendOps(dir, {}, [{ op: 'add', comment }, { op: 'send', id, to: 'agent', by: author, at }]);
      r.task = { id, number: store.comments.findIndex((x) => x.id === id) + 1 };
    }
  }

  const totals = results.reduce((t, r) => ({ fails: t.fails + (r.summary?.fails || 0), warns: t.warns + (r.summary?.warns || 0), errors: t.errors + (r.error ? 1 : 0) }), { fails: 0, warns: 0, errors: 0 });
  if (totals.fails || totals.errors) process.exitCode = 1;
  if (args.json) { console.log(JSON.stringify({ themes, totals, screens: results }, null, 2)); return; }

  const head = totals.fails ? c.red(`${totals.fails} accessibility failure${totals.fails === 1 ? '' : 's'}`) : c.green('No accessibility failures');
  console.log(`${c.bold(head)}${totals.warns ? c.dim(` · ${totals.warns} to check`) : ''} across ${results.length} screen${results.length === 1 ? '' : 's'}${themes.length > 1 ? ` × ${themes.length} themes` : ''}`);
  for (const r of results) {
    const label = `${r.title}${themes.length > 1 ? c.dim(` (${r.theme})`) : ''}`;
    if (r.error) { console.log(`\n${c.bold(label)}  ${c.red(r.error)}`); continue; }
    if (!r.findings.length) { console.log(`\n${c.bold(label)}  ${c.green('ok')}`); continue; }
    console.log(`\n${c.bold(label)}  ${r.summary.fails ? c.red(r.summary.fails + ' fail') : ''}${r.summary.fails && r.summary.warns ? ', ' : ''}${r.summary.warns ? c.yellow(r.summary.warns + ' check') : ''}${r.task ? c.dim(`  → task #${r.task.number}`) : ''}`);
    for (const f of r.findings) {
      const rule = A11Y_RULES[f.rule];
      console.log(`  ${f.severity === 'fail' ? c.red('✗') : c.yellow('!')} ${rule.title} ${c.dim(`(${rule.wcag})`)}  ${f.name ? c.cyan(f.name) + '  ' : ''}${f.message}`);
    }
    if (r.truncated) console.log(c.dim('  (large screen: only the first 600 elements of each kind were checked)'));
  }
}
