// flowstage video: the parts that need no browser (bin/video.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  videoOptions, parseSize, findFlow, flowLines, findFfmpeg, ffmpegHint, frameDurations, concatList, chaptersMeta,
  metaEscape, encodeArgs, playerHtml, safeName,
} from '../bin/video.mjs';

const manifest = { name: 'Brew', flows: [
  { id: 'order-latte', title: 'Order a latte', steps: [{ title: 'Opens' }, { title: 'Picks' }, { title: 'Pays' }] },
  { id: 'kiosk', title: 'Kiosk', steps: [{ title: 'One' }] },
] };
const cwd = '/work';
const opts = (extra) => videoOptions({ _: ['video', 'x'], ...extra }, { cwd });

test('options: defaults, a flow id and a project folder', () => {
  const o = videoOptions({ _: ['video', 'order-latte', 'examples/barista'] }, { cwd });
  assert.equal(o.flowId, 'order-latte');
  assert.equal(o.dir, path.resolve(cwd, 'examples/barista'));
  assert.equal(o.format, 'mp4');
  assert.equal(o.out, path.resolve(cwd, 'order-latte.mp4'));
  assert.deepEqual(o.size, { w: 1920, h: 1080 });
  assert.equal(o.speed, 1);
  assert.equal(o.card, true);
  assert.equal(o.all, false);
  assert.equal(o.port, null);
});

test('options: the format comes from --out, --format, and they must agree', () => {
  assert.equal(videoOptions({ _: ['video', 'x'], out: 'a/b.gif' }, { cwd }).format, 'gif');
  assert.equal(videoOptions({ _: ['video', 'x'], format: 'webm' }, { cwd }).out, path.resolve(cwd, 'x.webm'));
  assert.equal(videoOptions({ _: ['video', 'x'], out: 'clip', format: 'gif' }, { cwd }).out, path.resolve(cwd, 'clip.gif'));
  assert.throws(() => videoOptions({ _: ['video', 'x'], out: 'a.mp4', format: 'gif' }, { cwd }), /--format is gif/);
  assert.throws(() => videoOptions({ _: ['video', 'x'], format: 'avi' }, { cwd }), /--format must be/);
});

test('options: a lone folder is the project (no flow id), --all and its default folder', () => {
  const o = videoOptions({ _: ['video', 'examples/barista'] }, { cwd, isProject: (p) => p.endsWith('barista') });
  assert.equal(o.flowId, null);
  assert.equal(o.dir, path.resolve(cwd, 'examples/barista'));
  // "--all examples/barista": the CLI's parser hands the folder to --all
  const a = videoOptions({ _: ['video'], all: 'examples/barista' }, { cwd });
  assert.equal(a.all, true);
  assert.equal(a.dir, path.resolve(cwd, 'examples/barista'));
  assert.equal(a.out, path.resolve(cwd, 'flowstage-videos'));
  assert.equal(videoOptions({ _: ['video', 'examples/barista'], all: true, out: 'vids' }, { cwd }).out, path.resolve(cwd, 'vids'));
  // "--no-card examples/barista" after the id: the folder is still the project
  const n = videoOptions({ _: ['video', 'kiosk'], 'no-card': 'examples/barista' }, { cwd });
  assert.equal(n.card, false);
  assert.equal(n.dir, path.resolve(cwd, 'examples/barista'));
  assert.equal(n.flowId, 'kiosk');
});

test('options: size, speed, port and theme are checked', () => {
  assert.deepEqual(parseSize('1280x720'), { w: 1280, h: 720 });
  assert.throws(() => parseSize('big'), /1920x1080/);
  assert.throws(() => parseSize('100x100'), /out of range/);
  assert.equal(opts({ speed: '2' }).speed, 2);
  assert.throws(() => opts({ speed: '0' }), /--speed/);
  assert.throws(() => opts({ speed: 'fast' }), /--speed/);
  assert.equal(opts({ port: '4400' }).port, 4400);
  assert.throws(() => opts({ port: 'abc' }), /--port/);
  assert.equal(opts({ theme: 'dark' }).theme, 'dark');
});

test('flow lookup and the list printed for an unknown id', () => {
  assert.equal(findFlow(manifest, 'kiosk').title, 'Kiosk');
  assert.equal(findFlow(manifest, 'nope'), null);
  assert.equal(findFlow({}, 'x'), null);
  const lines = flowLines(manifest);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /order-latte\s+Order a latte \(3 steps\)/);
  assert.match(lines[1], /kiosk\s+Kiosk \(1 step\)/);
  assert.match(flowLines({}).join(''), /no flows/);
  assert.equal(safeName('a/b c'), 'a_b_c');
});

test('ffmpeg: FFMPEG_PATH, then PATH, then Homebrew; none is null', () => {
  const has = (...files) => (p) => files.includes(p);
  assert.equal(findFfmpeg({ env: { PATH: '/usr/bin:/x/bin' }, platform: 'darwin', exists: has('/x/bin/ffmpeg') }), '/x/bin/ffmpeg');
  assert.equal(findFfmpeg({ env: { PATH: '/usr/bin' }, platform: 'darwin', exists: has('/opt/homebrew/bin/ffmpeg') }), '/opt/homebrew/bin/ffmpeg');
  assert.equal(findFfmpeg({ env: { PATH: '', FFMPEG_PATH: '/my/ffmpeg' }, platform: 'linux', exists: has('/my/ffmpeg', '/usr/bin/ffmpeg') }), '/my/ffmpeg');
  assert.equal(findFfmpeg({ env: { PATH: 'C:\\ff\\bin;C:\\Windows' }, platform: 'win32', exists: has('C:\\ff\\bin\\ffmpeg.exe') }), 'C:\\ff\\bin\\ffmpeg.exe');
  assert.equal(findFfmpeg({ env: { PATH: '/usr/bin' }, platform: 'darwin', exists: () => false }), null);
  assert.match(ffmpegHint('darwin'), /brew install ffmpeg/);
  assert.match(ffmpegHint('win32'), /winget/);
  assert.match(ffmpegHint('linux'), /apt/);
});

const frames = [{ file: '/t/f0.jpg', t: 100 }, { file: '/t/f1.jpg', t: 102 }, { file: '/t/f2.jpg', t: 102.5 }];

test('concat list: each frame lasts until the next, the last until the end', () => {
  assert.deepEqual(frameDurations(frames, 104), [2, 0.5, 1.5]);
  const s = concatList(frames, 104);
  assert.equal(s, "ffconcat version 1.0\nfile '/t/f0.jpg'\nduration 2.0000\nfile '/t/f1.jpg'\nduration 0.5000\nfile '/t/f2.jpg'\nduration 1.5000\nfile '/t/f2.jpg'\n");
  // the end before the last frame (clock skew): the last frame still shows briefly
  assert.ok(frameDurations(frames, 102)[2] > 0);
  assert.throws(() => concatList([], 1), /No frames/);
});

test('concat list: speed divides every duration; paths are absolute and quoted', () => {
  assert.deepEqual(frameDurations(frames, 104, 2), [1, 0.25, 0.75]);
  const s = concatList([{ file: "rel/it's.jpg", t: 0 }], 1, 0.5);
  assert.match(s, new RegExp(`file '${path.resolve('rel/it').replace(/[/\\]/g, '\\$&')}'\\\\''s\\.jpg'`));
  assert.match(s, /duration 2\.0000/);
});

test('chapters: one per step at the time it began, an intro for the card, speed applied', () => {
  const steps = [{ title: 'Opens' }, { title: 'Picks = one; #1' }, {}];
  const t = chaptersMeta({ title: 'Brew: Order', intro: 'Order', steps, starts: [102000, 105500, 107000], t0: 100, end: 110 });
  assert.equal(t, `;FFMETADATA1
title=Brew: Order

[CHAPTER]
TIMEBASE=1/1000
START=0
END=2000
title=Order

[CHAPTER]
TIMEBASE=1/1000
START=2000
END=5500
title=Opens

[CHAPTER]
TIMEBASE=1/1000
START=5500
END=7000
title=Picks \\= one\\; \\#1

[CHAPTER]
TIMEBASE=1/1000
START=7000
END=10000
title=Step 3
`);
  const fast = chaptersMeta({ steps, starts: [102000, 105500, 107000], t0: 100, end: 110, speed: 2 });
  assert.deepEqual([...fast.matchAll(/START=(\d+)/g)].map((m) => Number(m[1])), [1000, 2750, 3500]);
  assert.match(fast, /END=5000\ntitle=Step 3/);
  // steps that never started (a missing time) get no chapter
  assert.equal((chaptersMeta({ steps, starts: [102000], t0: 100, end: 103 }).match(/\[CHAPTER\]/g) || []).length, 1);
  assert.equal(metaEscape('a\\b\nc'), 'a\\\\b\\\nc');
});

test('encode arguments per format', () => {
  const mp4 = encodeArgs({ format: 'mp4', list: 'l.txt', out: 'o.mp4', meta: 'm.txt', duration: 12.3456 });
  assert.deepEqual(mp4.slice(mp4.indexOf('-i'), mp4.indexOf('-i') + 2), ['-i', 'l.txt']);
  assert.ok(mp4.includes('libx264') && mp4.includes('+faststart') && mp4.includes('-map_chapters'));
  assert.deepEqual(mp4.slice(-3), ['-t', '12.346', 'o.mp4']);
  assert.ok(!encodeArgs({ format: 'mp4', list: 'l', out: 'o' }).includes('-map_chapters'));
  const gif = encodeArgs({ format: 'gif', list: 'l', out: 'o.gif' });
  assert.match(gif.join(' '), /fps=15,scale='min\(960,iw\)'.*palettegen.*paletteuse/);
  assert.ok(encodeArgs({ format: 'webm', list: 'l', out: 'o.webm' }).includes('libvpx-vp9'));
});

test('the no-ffmpeg player lists frames and chapters and escapes the title', () => {
  const html = playerHtml({ title: 'Brew <b>', frames: [{ name: 'f0.jpg', ms: 2000 }, { name: 'f1.jpg', ms: 16.7 }], chapters: [{ ms: 0, title: '</script>' }], size: { w: 1280, h: 720 } });
  assert.match(html, /<title>Brew &lt;b><\/title>|<title>Brew &lt;b&gt;<\/title>/);
  assert.match(html, /\["f0.jpg",2000\],\["f1.jpg",17\]/);
  assert.doesNotMatch(html, /"<\/script>"/);
  assert.match(html, /aspect-ratio: 1280 \/ 720/);
});
