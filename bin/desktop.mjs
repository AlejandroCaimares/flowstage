import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startHome } from './home.mjs';

const cli = fileURLToPath(new URL('./flowstage.mjs', import.meta.url));
const bundleID = 'com.flowstage.projects';
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${bundleID}</string>
  <key>CFBundleName</key><string>Flowstage</string>
  <key>CFBundleExecutable</key><string>Flowstage</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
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
    const script = `#!/bin/sh
export PATH=${quote(process.env.PATH || '/usr/bin:/bin')}
if ! output=$(${quote(process.execPath)} ${quote(cli)} desktop 2>&1); then
  /usr/bin/osascript -e 'on run argv' -e 'display alert "Could not open Flowstage" message (item 1 of argv) as critical' -e 'end run' -- "$output"
fi
`;
    await fs.mkdir(path.join(staging, 'Contents/MacOS'), { recursive: true });
    await fs.writeFile(path.join(staging, 'Contents/Info.plist'), plist);
    await fs.writeFile(path.join(staging, executable), script, { mode: 0o755 });
    try {
      await fs.lstat(bundle);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await fs.rename(staging, bundle);
      return bundle;
    }
    const existing = await fs.readFile(path.join(bundle, 'Contents/Info.plist'), 'utf8').catch(() => '');
    if (!existing.includes(`<string>${bundleID}</string>`)) throw new Error(`${bundle} already exists.`);
    await fs.rename(path.join(staging, executable), path.join(bundle, executable));
    return bundle;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

export async function desktopCmd(args, { findChrome }) {
  if (process.platform !== 'darwin') throw new Error('The Flowstage desktop launcher requires macOS.');
  const chrome = findChrome();
  if (!chrome) throw new Error('Install Google Chrome or set CHROME_PATH to open Flowstage in a desktop window.');
  if (args.install) {
    const bundle = await install();
    console.log(`Installed ${bundle}. Drag it from Finder to the Dock.`);
    return;
  }
  const url = await startHome();
  const browser = spawn(chrome, [`--app=${url}`], { detached: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    browser.once('spawn', resolve);
    browser.once('error', reject);
  });
  browser.unref();
}
