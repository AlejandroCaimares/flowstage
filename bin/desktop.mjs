import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { startHome } from './home.mjs';

const cli = fileURLToPath(new URL('./flowstage.mjs', import.meta.url));
const root = path.dirname(path.dirname(cli));
const icon = fileURLToPath(new URL('./flowstage.icns', import.meta.url));
const bundleID = 'com.flowstage.projects';
const defaults = '/usr/bin/defaults';
const dockKey = ['com.apple.dock', 'persistent-apps'];
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${bundleID}</string>
  <key>CFBundleName</key><string>Flowstage</string>
  <key>CFBundleExecutable</key><string>Flowstage</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>7</string>
  <key>CFBundleIconFile</key><string>Flowstage.icns</string>
  <key>LSUIElement</key><true/>
</dict></plist>
`;
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

async function install() {
  const applications = path.join(os.homedir(), 'Applications');
  const bundle = path.join(applications, 'Flowstage.app');
  await fs.mkdir(applications, { recursive: true });
  const staging = await fs.mkdtemp(path.join(applications, '.flowstage-'));
  try {
    const executable = 'Contents/MacOS/Flowstage';
    const iconFile = 'Contents/Resources/Flowstage.icns';
    const info = 'Contents/Info.plist';
    await fs.mkdir(path.join(staging, 'Contents/MacOS'), { recursive: true });
    await fs.mkdir(path.dirname(path.join(staging, iconFile)));

    // npm can clear the npx cache. Keep that distribution inside the app.
    let runtime;
    if (/[\\/]_npx[\\/]/.test(root)) {
      const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
      runtime = `Contents/Resources/Runtime-${version.replace(/[^\w.-]/g, '_')}`;
      await fs.cp(root, path.join(staging, runtime), { recursive: true });
    }
    const launchCLI = runtime ? path.join(bundle, runtime, 'bin/flowstage.mjs') : cli;
    const script = `#!/bin/sh
export PATH=${quote(process.env.PATH || '/usr/bin:/bin')}
if ! output=$(${quote(process.execPath)} ${quote(launchCLI)} desktop 2>&1); then
  /usr/bin/osascript -e 'on run argv' -e 'display alert "Could not open Flowstage" message (item 1 of argv) as critical' -e 'end run' -- "$output"
fi
`;
    await fs.writeFile(path.join(staging, info), plist);
    await fs.writeFile(path.join(staging, executable), script, { mode: 0o755 });
    await fs.copyFile(icon, path.join(staging, iconFile));
    try {
      await fs.lstat(bundle);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await fs.rename(staging, bundle);
      return bundle;
    }
    const existing = await fs.readFile(path.join(bundle, info), 'utf8').catch(() => '');
    if (!existing.includes(`<string>${bundleID}</string>`)) throw new Error(`${bundle} already exists.`);
    await fs.mkdir(path.dirname(path.join(bundle, iconFile)), { recursive: true });
    if (runtime) {
      try {
        await fs.rename(path.join(staging, runtime), path.join(bundle, runtime));
      } catch (error) {
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
      }
    }
    for (const file of [iconFile, executable, info]) {
      await fs.rename(path.join(staging, file), path.join(bundle, file));
    }
    const now = new Date();
    await fs.utimes(bundle, now, now);
    return bundle;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

function isPinned() {
  try {
    return execFileSync(defaults, ['read', ...dockKey], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .includes(`"bundle-identifier" = "${bundleID}";`);
  } catch { return false; }
}

function pinToDock(bundle) {
  if (isPinned()) return;
  const url = pathToFileURL(`${bundle}/`).href.replaceAll('&', '&amp;');
  const tile = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>tile-type</key><string>file-tile</string>
  <key>tile-data</key><dict>
    <key>bundle-identifier</key><string>${bundleID}</string>
    <key>file-label</key><string>Flowstage</string>
    <key>file-type</key><integer>41</integer>
    <key>file-data</key><dict>
      <key>_CFURLString</key><string>${url}</string>
      <key>_CFURLStringType</key><integer>15</integer>
    </dict>
  </dict>
</dict></plist>`;
  execFileSync(defaults, ['write', ...dockKey, '-array-add', tile]);
  try { execFileSync('/usr/bin/killall', ['-u', os.userInfo().username, 'Dock'], { stdio: 'ignore' }); } catch {}
}

export async function offerDock(args) {
  if (process.platform !== 'darwin') return;
  if (args.dock) return await desktopCmd({ install: true, dock: true });
  if (!process.stdin.isTTY || !process.stdout.isTTY || isPinned()) return;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  let answer;
  try { answer = await prompt.question('Add Flowstage to your Dock? [y/N] '); }
  finally { prompt.close(); }
  if (/^y(es)?$/i.test(answer.trim())) await desktopCmd({ install: true, dock: true });
}

export async function desktopCmd(args) {
  if (process.platform !== 'darwin') throw new Error('The Flowstage desktop launcher requires macOS.');
  if (args.install) {
    const bundle = await install();
    if (args.dock) {
      pinToDock(bundle);
      console.log(`Installed ${bundle} and added Flowstage to your Dock.`);
    } else console.log(`Installed ${bundle}. Drag it from Finder to the Dock.`);
    return;
  }
  const url = await startHome();
  execFileSync('/usr/bin/open', [url]);
}
