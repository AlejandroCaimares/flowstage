import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { untilde } from './projects.mjs';

export function gitRemote(value) {
  if (typeof value !== 'string' || !value || /^-/.test(value) || /[\s\x00-\x1f\\]/.test(value)) return null;
  if (/^[\w.-]+\/[\w.-]+$/.test(value) && !value.split('/').some((part) => /^\.+$/.test(part))) {
    value = `https://github.com/${value.replace(/\.git$/, '')}.git`;
  }
  const scp = value.match(/^(?:[\w.-]+@)?[\w.-]+:([\w./~@+-]+)$/);
  let repoPath;
  if (scp && !value.includes('://') && !/^(?:file|ext|https?|ssh|git|ftp):/i.test(value)) repoPath = scp[1];
  else {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (!['https:', 'ssh:'].includes(url.protocol) || !url.hostname || url.password ||
      (url.protocol === 'https:' && url.username) || url.hash || url.search) return null;
    repoPath = url.pathname;
  }
  const name = path.posix.basename(repoPath).replace(/\.git$/, '');
  if (!/^[\w][\w.-]*$/.test(name)) return null;
  return { url: value, name };
}

export function runCommand(executable, args, { cwd, progress = () => {}, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk) => progress(String(chunk)));
    child.stderr.on('data', (chunk) => progress(String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`${executable} failed (${code ?? 'interrupted'}).`)));
  });
}

export async function cloneRepo(remote, { into, branch, progress, localFixture } = {}) {
  const selected = localFixture ? { url: new URL(localFixture).href, name: 'fixture' } : gitRemote(remote);
  if (!selected) throw new Error('Enter an HTTPS or SSH Git URL, or GitHub owner/repo.');
  if (branch !== undefined && (typeof branch !== 'string' || !branch || branch.startsWith('-') || /[\s\x00-\x1f]/.test(branch))) {
    throw new Error('Enter a valid branch name.');
  }
  const parent = into ? path.dirname(untilde(into)) : path.join(os.homedir(), 'Flowstage Projects');
  const base = into ? path.basename(untilde(into)) : selected.name;
  await fs.mkdir(parent, { recursive: true });
  let dir, suffix = 1;
  for (;;) {
    dir = path.join(parent, suffix === 1 ? base : `${base}-${suffix}`);
    try { await fs.mkdir(dir); break; }
    catch (error) { if (error.code !== 'EEXIST') throw error; suffix++; }
  }
  const args = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never',
    '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always',
    ...(localFixture ? ['-c', 'protocol.file.allow=always'] : []),
    'clone', '--template=', '--depth', '1', '--progress', ...(branch ? ['--branch', branch] : []), '--', selected.url, dir];
  try {
    await runCommand('git', args, { progress, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return dir;
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export function installArgs(manager = 'npm', ignoreScripts = false) {
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(manager)) throw new Error('Unknown package manager.');
  return [manager, 'install', ...(ignoreScripts && manager !== 'yarn' ? ['--ignore-scripts'] : [])];
}

export function projectCommands(manifest) {
  return [
    manifest.app?.argv?.join(' ') || manifest.app?.command,
    manifest.components?.storybook?.command,
  ].filter(Boolean);
}

// Checked-in manifests from Git may use the original string form for a simple command.
export function splitCommand(command) {
  const words = String(command).trim().match(/[^\s"'&;|<>`$\\]+|"[^"$`\\]*"|'[^']*'/g) || [];
  if (!words.length || words.join(' ') !== String(command).trim().replace(/\s+(?=(?:[^"']|"(?:[^"]*)"|'(?:[^']*)')*$)/g, ' ')) {
    throw new Error('Use app.argv for commands that require shell syntax.');
  }
  return words.map((word) => /^["']/.test(word) ? word.slice(1, -1) : word);
}
