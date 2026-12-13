import test from 'node:test';
import assert from 'node:assert/strict';
import { browserCandidates, findChrome } from '../bin/browsers.mjs';

const only = (want) => (p) => p === want;

test('CHROME_PATH wins over everything', () => {
  const env = { CHROME_PATH: '/custom/chrome' };
  assert.equal(findChrome({ env, platform: 'darwin', exists: () => true }), '/custom/chrome');
});

test('macOS: Edge is found when Chrome is missing', () => {
  const edge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
  assert.equal(findChrome({ env: {}, platform: 'darwin', exists: only(edge) }), edge);
});

test('macOS: Brave in ~/Applications', () => {
  const brave = '/Users/x/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
  assert.equal(findChrome({ env: { HOME: '/Users/x' }, platform: 'darwin', exists: only(brave) }), brave);
});

test('Windows: Edge under Program Files (x86)', () => {
  const env = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' };
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  assert.ok(browserCandidates({ env, platform: 'win32' }).includes(edge));
  assert.equal(findChrome({ env, platform: 'win32', exists: only(edge) }), edge);
});

test('Windows: Chrome is preferred over Edge when both exist', () => {
  const env = { PROGRAMFILES: 'C:\\Program Files' };
  const got = findChrome({ env, platform: 'win32', exists: () => true });
  assert.equal(got, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
});

test('Linux: microsoft-edge and snap chromium', () => {
  const c = browserCandidates({ env: {}, platform: 'linux' });
  assert.ok(c.includes('/usr/bin/microsoft-edge'));
  assert.ok(c.includes('/snap/bin/chromium'));
});

test('nothing installed → undefined', () => {
  assert.equal(findChrome({ env: {}, platform: 'linux', exists: () => false }), undefined);
});

test('managed browser is checked last and newer versions are preferred', () => {
  const custom = '/custom/chrome';
  const installed = '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi';
  const managed = '/temporary/browser/99.1.0.0/chrome-headless-shell-mac-arm64/chrome-headless-shell';
  const options = {
    env: { CHROME_PATH: custom, FLOWSTAGE_HOME: '/temporary' }, platform: 'darwin', arch: 'arm64',
    list: () => ['98.10.0.0', '99.1.0.0', '.install-new'],
  };
  assert.equal(findChrome({ ...options, exists: () => true }), custom);
  assert.equal(findChrome({ ...options, exists: (file) => file === installed || file === managed }), installed);
  assert.equal(findChrome({ ...options, exists: (file) => file.startsWith('/temporary/') }), managed);
});
