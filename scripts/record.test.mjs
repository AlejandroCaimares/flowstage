// Record in the browser: the pure logic in host/record-core.js (format choice, file name, numbers, what the browser
// can do). The recording itself needs a real browser. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIME_ORDER, pickMime, extFor, formatLabel, slug, fileName, formatDuration, formatBytes, recordSupport, isChromium, displayMediaOptions, isCancel, RECORD_TIP } from '../host/record-core.js';

test('format: the first supported type in order, mp4 before webm', () => {
  assert.equal(pickMime(() => true), 'video/mp4;codecs=avc1');
  assert.equal(pickMime((t) => t.startsWith('video/webm')), 'video/webm;codecs=vp9');
  assert.equal(pickMime((t) => t === 'video/webm;codecs=vp8' || t === 'video/webm'), 'video/webm;codecs=vp8');
  assert.equal(pickMime((t) => t === 'video/webm'), 'video/webm');
  assert.equal(pickMime(() => false), '');
  assert.equal(pickMime(undefined), '');
  assert.equal(pickMime((t) => { if (t.includes('mp4')) throw new Error('nope'); return true; }), 'video/webm;codecs=vp9');
  const asked = []; pickMime((t) => { asked.push(t); return false; });
  assert.deepEqual(asked, MIME_ORDER);
});

test('extension and label follow the recorded type', () => {
  assert.equal(extFor('video/mp4;codecs=avc1'), 'mp4');
  assert.equal(extFor('video/mp4'), 'mp4');
  assert.equal(extFor('video/webm;codecs=vp9'), 'webm');
  assert.equal(extFor(''), 'webm');
  assert.equal(formatLabel('video/mp4'), 'MP4');
  assert.equal(formatLabel('video/x-matroska;codecs=avc1'), 'WebM');
});

test('file name: <project>-<flow id>.<ext>, slugged', () => {
  assert.equal(fileName('Barista', 'order-latte', 'video/webm;codecs=vp9'), 'barista-order-latte.webm');
  assert.equal(fileName('Café Órders!', 'Pay & go', 'video/mp4;codecs=avc1'), 'cafe-orders-pay-go.mp4');
  assert.equal(fileName('', 'checkout', 'video/webm'), 'checkout.webm');
  assert.equal(fileName(undefined, undefined, ''), 'flowstage.webm');
  assert.equal(slug('  --A  b--  '), 'a-b');
  assert.ok(slug('x'.repeat(200)).length <= 60);
});

test('duration: m:ss, h:mm:ss past an hour', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(7400), '0:07');
  assert.equal(formatDuration(65000), '1:05');
  assert.equal(formatDuration(599_600), '10:00');
  assert.equal(formatDuration(3_723_000), '1:02:03');
  assert.equal(formatDuration(-5), '0:00');
  assert.equal(formatDuration(NaN), '0:00');
});

test('bytes: B, KB, MB', () => {
  assert.equal(formatBytes(950), '950 B');
  assert.equal(formatBytes(3400), '3.3 KB');
  assert.equal(formatBytes(204800), '200 KB');
  assert.equal(formatBytes(2621440), '2.5 MB');
  assert.equal(formatBytes(52428800), '50 MB');
});

const gdm = () => ({ mediaDevices: { getDisplayMedia() {} } });
function MR() {}

test('support: a desktop browser on localhost or https can record', () => {
  assert.deepEqual(recordSupport({ navigator: gdm(), MediaRecorder: MR, secure: true, hostname: 'localhost' }), { ok: true, reason: null, why: '' });
});

test('support: plain http on a LAN address has no getDisplayMedia, and the reason says why', () => {
  // Chrome on http://192.168.1.4 hides navigator.mediaDevices altogether.
  const s = recordSupport({ navigator: {}, MediaRecorder: MR, secure: false, hostname: '192.168.1.4' });
  assert.equal(s.ok, false);
  assert.equal(s.reason, 'insecure');
  assert.match(s.why, /secure page/);
  assert.match(s.why, /192\.168\.1\.4/);
});

test('support: a phone (iOS Safari: MediaRecorder, no getDisplayMedia) and a browser with no MediaRecorder', () => {
  const ios = recordSupport({ navigator: { mediaDevices: { getUserMedia() {} } }, MediaRecorder: MR, secure: true, hostname: 'x.ts.net' });
  assert.equal(ios.ok, false); assert.equal(ios.reason, 'no-display-media');
  const old = recordSupport({ navigator: gdm(), MediaRecorder: undefined, secure: true });
  assert.equal(old.ok, false); assert.equal(old.reason, 'no-media-recorder');
  assert.equal(recordSupport().ok, false);
  assert.match(RECORD_TIP, /Cmd\+Shift\+5/);
  assert.match(RECORD_TIP, /Win\+Alt\+R/);
});

test('Chromium detection drives the "Pick this window." hint', () => {
  assert.equal(isChromium({ userAgentData: { brands: [{ brand: 'Not)A;Brand' }, { brand: 'Chromium' }, { brand: 'Google Chrome' }] } }), true);
  assert.equal(isChromium({ userAgentData: { brands: [{ brand: 'Microsoft Edge' }] } }), true);
  assert.equal(isChromium({ userAgent: 'Mozilla/5.0 Firefox/130.0' }), false); // Firefox and Safari have no userAgentData
  assert.equal(isChromium(undefined), false);
});

test('picker options: this tab first, no audio, 30 fps', () => {
  const o = displayMediaOptions();
  assert.equal(o.preferCurrentTab, true);
  assert.equal(o.selfBrowserSurface, 'include');
  assert.equal(o.surfaceSwitching, 'exclude');
  assert.equal(o.audio, false);
  assert.equal(o.video.frameRate, 30);
  assert.equal(o.video.width, undefined);
  const tab = displayMediaOptions({ width: 2560.4, height: 1426 });
  assert.deepEqual([tab.video.width, tab.video.height], [{ ideal: 2560 }, { ideal: 1426 }]);
  const huge = displayMediaOptions({ width: 7680, height: 4320 });
  assert.deepEqual([huge.video.width.ideal, huge.video.height.ideal], [3840, 2160]);
});

test('a closed picker is a cancel, not an error', () => {
  assert.equal(isCancel({ name: 'NotAllowedError' }), true);
  assert.equal(isCancel({ name: 'AbortError' }), true);
  assert.equal(isCancel({ name: 'NotReadableError' }), false);
  assert.equal(isCancel(null), false);
});
