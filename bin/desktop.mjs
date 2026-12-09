import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startHome } from './home.mjs';

const cli = fileURLToPath(new URL('./flowstage.mjs', import.meta.url));
const icon = fileURLToPath(new URL('./flowstage.icns', import.meta.url));
const bundleID = 'com.flowstage.projects';
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${bundleID}</string>
  <key>CFBundleName</key><string>Flowstage</string>
  <key>CFBundleExecutable</key><string>Flowstage</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>6</string>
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
    const script = `#!/bin/sh
export PATH=${quote(process.env.PATH || '/usr/bin:/bin')}
if ! output=$(${quote(process.execPath)} ${quote(cli)} desktop 2>&1); then
  /usr/bin/osascript -e 'on run argv' -e 'display alert "Could not open Flowstage" message (item 1 of argv) as critical' -e 'end run' -- "$output"
fi
`;
    await fs.mkdir(path.join(staging, 'Contents/MacOS'), { recursive: true });
    await fs.mkdir(path.dirname(path.join(staging, iconFile)));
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

export async function desktopCmd(args) {
  if (process.platform !== 'darwin') throw new Error('The Flowstage desktop launcher requires macOS.');
  if (args.install) {
    const bundle = await install();
    console.log(`Installed ${bundle}. Drag it from Finder to the Dock.`);
    return;
  }
  const url = await startHome();
  execFileSync('/usr/bin/open', [url]);
}
