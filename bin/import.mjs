import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { detect, workspaceApps } from './detect-core.mjs';
import { cloneRepo } from './git-import-core.mjs';
export const FIND_PENDING = path.join('.flowstage', 'find-screens.pending');
import { addProject, cloneRemoteFor, ensureLocationFor, readList, updateList, untilde, MANIFEST } from './projects.mjs';

export function fileReader(root) {
  function inside(file) {
    const real = fs.realpathSync(path.resolve(root, file));
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Outside the project');
    return real;
  }
  return {
    exists(file) { try { inside(file); return true; } catch { return false; } },
    read(file) {
      try {
        const target = inside(file);
        const stat = fs.statSync(target);
        if (stat.isFile() && stat.size <= 512 * 1024) return fs.readFileSync(target, 'utf8');
      } catch {}
    },
    dirs(dir) {
      try {
        return fs.readdirSync(inside(dir), { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
          .map((entry) => entry.name);
      } catch { return []; }
    },
  };
}

export async function importFolder(folder, { app, port, dryRun, validate, trusted = false, remote } = {}) {
  const root = await fsp.realpath(untilde(folder));
  if (!(await fsp.stat(root)).isDirectory()) throw new Error('Choose a folder to import.');
  if (!remote) {
    remote = cloneRemoteFor(await readList(), root);
    if (remote) trusted = false;
  }
  const reader = fileReader(root);
  const apps = workspaceApps(reader);
  if (!app && apps.length && !fs.existsSync(path.join(root, MANIFEST))) return { apps };
  if (app && !apps.includes(app)) throw new Error('Choose one of the detected workspace apps.');
  const dir = app ? await fsp.realpath(path.join(root, app)) : root;
  if (dir !== root && !dir.startsWith(root + path.sep)) throw new Error('Workspace app must be inside the project.');
  const target = path.join(dir, MANIFEST);
  const existing = { error: 'flowstage.json already exists. Run flowstage check in that folder.', exists: true, dir };
  const current = await fsp.lstat(target).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  if (current) {
    if (remote && current.isFile() && !dryRun) {
      existing.project = await addProject(dir, { trusted: false, remote, packageManager: detect(fileReader(dir), reader).packageManager });
      await ensureLocationFor(dir);
    }
    return existing;
  }
  if (port !== undefined && (!/^\d+$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535)) throw new Error('Use a port from 1 to 65535.');
  const detection = detect(fileReader(dir), reader);
  const appConfig = detection.argv
    ? { url: detection.appUrl, argv: detection.argv, port: Number(port || detection.devPort) }
    : detection.serve ? { serve: detection.serve } : { url: `http://localhost:${port || 5173}` };
  if (port && detection.argv && !detection.appUrl.includes('{port}') && Number(port) !== detection.devPort) {
    throw new Error('This dev command uses a fixed port. Change it in the project before importing with --port.');
  }
  const device = detection.stack === 'expo' ? 'iphone-16' : 'laptop';
  const manifest = {
    name: path.basename(dir), app: appConfig, defaults: { device },
    prototype: { surfaces: [{ id: 'main', label: 'App', device, path: '/' }] },
    screens: [{ id: 'home', title: 'Home', path: '/', device }],
  };
  const { errs = [] } = validate?.(manifest) || {};
  if (errs.length) throw new Error(errs.join('\n'));
  if (dryRun) return { dir, manifest, detection };
  const pending = path.join(dir, `.flowstage-import-${randomUUID()}.tmp`);
  try {
    await fsp.writeFile(pending, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    try { await fsp.link(pending, target); }
    catch (e) { if (e.code === 'EEXIST') return existing; throw e; }
  } finally {
    await fsp.unlink(pending).catch(() => {});
  }
  const project = await addProject(dir, { trusted, remote, packageManager: detection.packageManager });
  await ensureLocationFor(dir);
  // The Canvas opens Find screens once, the first time this project is opened (owner, 2026-12-12).
  await fsp.mkdir(path.join(dir, '.flowstage'), { recursive: true });
  await fsp.writeFile(path.join(dir, FIND_PENDING), new Date().toISOString() + '\n').catch(() => {});
  return { dir, manifest, detection, project };
}

export async function importGit(remote, options = {}) {
  const dir = await fsp.realpath(await cloneRepo(remote, options));
  await updateList((list) => { list.importedClones = { ...list.importedClones, [dir]: remote }; });
  await ensureLocationFor(dir);
  return { ...await importFolder(dir, { ...options, trusted: false, remote }), clone: dir };
}
