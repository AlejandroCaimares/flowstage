import { validVariant } from '../host/variants-core.js';
// flowstage video: the pure parts (options, flow lookup, ffmpeg discovery, the concat list, chapters, the
// no-ffmpeg player). No browser or child process in here, so scripts/video.test.mjs can test it all directly.
import fs from 'node:fs';
import path from 'node:path';
import { parseBackground, PRESENT_BACKGROUNDS } from '../host/present-background-core.js';

export const FORMATS = ['mp4', 'webm', 'gif'];
export const PRIVACY = 'This video shows whatever data the app showed while recording. Check it before you share it.';
export const GIF_WARN_BYTES = 15e6;

/** "1920x1080" → { w, h }. Even numbers, 320–7680 wide. */
export function parseSize(s) {
  const m = /^(\d+)x(\d+)$/i.exec(String(s || '').trim());
  if (!m) throw new Error(`--size must look like 1920x1080 (got "${s}").`);
  const w = Number(m[1]), h = Number(m[2]);
  if (w < 320 || h < 240 || w > 7680 || h > 4320) throw new Error(`--size ${w}x${h} is out of range (320x240 to 7680x4320).`);
  return { w, h };
}

/**
 * The command line, checked: flowstage video <flow-id> [project-dir] [--out] [--size] [--format] [--speed] [--theme] [--background] [--no-card] [--port] [--all].
 * isProject(dir) says whether a folder has a flowstage.json: "flowstage video examples/barista" (no id) reads the folder as the project.
 */
export function videoOptions(args, { isProject = () => false, cwd = process.cwd() } = {}) {
  // The CLI's parser gives a flag the word after it ("--all examples/barista"): for the on/off flags, that word is a positional.
  args = { ...args, _: [...args._] };
  for (const k of ['all', 'no-card']) if (typeof args[k] === 'string') { args._.push(args[k]); args[k] = true; }
  let [flowId, dirArg] = args._.slice(1);
  if (flowId && !dirArg && !args.all && isProject(path.resolve(cwd, flowId)) && !args.dir) { dirArg = flowId; flowId = undefined; }
  if (args.all && flowId && !dirArg) { dirArg = flowId; flowId = undefined; }
  const dir = path.resolve(cwd, typeof args.dir === 'string' ? args.dir : dirArg || '.');
  const outArg = typeof args.out === 'string' ? args.out : null;
  const extOf = (f) => path.extname(f).slice(1).toLowerCase();
  let format = typeof args.format === 'string' ? args.format.toLowerCase() : null;
  if (format && !FORMATS.includes(format)) throw new Error(`--format must be one of ${FORMATS.join(', ')} (got "${args.format}").`);
  if (outArg && !args.all && FORMATS.includes(extOf(outArg))) {
    if (format && format !== extOf(outArg)) throw new Error(`--out ends in .${extOf(outArg)} but --format is ${format}.`);
    format = extOf(outArg);
  }
  format = format || 'mp4';
  const speed = args.speed === undefined ? 1 : Number(args.speed);
  if (!(speed >= 0.25 && speed <= 8)) throw new Error(`--speed must be between 0.25 and 8 (got "${args.speed}").`);
  const iteration = args.iteration === undefined ? null : Number(args.iteration);
  if (iteration !== null && !validVariant(iteration)) throw new Error('--iteration must be an integer ≥ 2.');
  const theme = typeof args.theme === 'string' ? args.theme : null;
  const background = parseBackground(args.background, { bareHex: true });
  if (args.background !== undefined && !background) {
    throw new Error(`--background must be a hex color or one of ${Object.keys(PRESENT_BACKGROUNDS).join(', ')}.`);
  }
  const port = args.port === undefined ? null : Number(args.port);
  if (port !== null && !(port > 0 && port < 65536)) throw new Error(`--port must be a port number (got "${args.port}").`);
  const all = !!args.all;
  let out;
  if (all) out = path.resolve(cwd, outArg || 'flowstage-videos');
  else if (outArg) out = path.resolve(cwd, FORMATS.includes(extOf(outArg)) ? outArg : `${outArg}.${format}`);
  else out = flowId ? path.resolve(cwd, `${safeName(flowId)}.${format}`) : null;
  return { flowId: flowId || null, dir, out, format, size: parseSize(args.size || '1920x1080'), speed, theme, iteration, background, card: !args['no-card'] && args.card !== false, port, all };
}

/** A file name for a flow id. */
export const safeName = (id) => String(id).replace(/[^\w.-]+/g, '_').replace(/^\.+/, '_') || 'flow';

/** The flow with this id, or null. */
export const findFlow = (manifest, id) => (manifest.flows || []).find((f) => f.id === id) || null;

/** The flows as lines to print: "  order-latte  Order a latte (12 steps)". */
export function flowLines(manifest) {
  const flows = manifest.flows || [];
  if (!flows.length) return ['  (no flows in flowstage.json)'];
  const w = Math.max(...flows.map((f) => String(f.id).length));
  return flows.map((f) => `  ${String(f.id).padEnd(w)}  ${f.title || ''}${f.steps ? ` (${f.steps.length} step${f.steps.length === 1 ? '' : 's'})` : ''}`);
}

/** ffmpeg on this machine: $FFMPEG_PATH, then PATH, then where Homebrew and the usual installers put it. */
export function findFfmpeg({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const exe = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const sep = platform === 'win32' ? ';' : ':';
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const dirs = String(env.PATH || env.Path || '').split(sep).filter(Boolean);
  if (platform !== 'win32') dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  const list = [env.FFMPEG_PATH, ...dirs.map((d) => join(d, exe))].filter(Boolean);
  return [...new Set(list)].find((p) => exists(p)) || null;
}

/** How to install ffmpeg here, one line. */
export function ffmpegHint(platform = process.platform) {
  if (platform === 'darwin') return 'brew install ffmpeg';
  if (platform === 'win32') return 'winget install ffmpeg';
  return 'sudo apt install ffmpeg   (or your distribution\'s package manager)';
}

const quote = (f) => `'${String(f).replace(/'/g, "'\\''")}'`;

/**
 * Seconds each frame stays on screen. The screencast only sends a frame when the page changes, so a frame lasts until
 * the next one (the holds between steps stay as long as they were), and the last one until `end` (seconds, same clock).
 * Speed shortens every duration: 2 plays twice as fast.
 */
export function frameDurations(frames, end, speed = 1) {
  return frames.map((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : Math.max(end, f.t + 0.04);
    return Math.max(0, next - f.t) / speed;
  });
}

/** An ffmpeg concat list (absolute paths). The last file is listed twice: ffmpeg ignores the last duration otherwise. */
export function concatList(frames, end, speed = 1) {
  if (!frames.length) throw new Error('No frames were recorded.');
  const d = frameDurations(frames, end, speed);
  let s = 'ffconcat version 1.0\n';
  frames.forEach((f, i) => { s += `file ${quote(path.resolve(f.file))}\nduration ${d[i].toFixed(4)}\n`; });
  s += `file ${quote(path.resolve(frames.at(-1).file))}\n`;
  return s;
}

/** Escape a value for an ffmpeg metadata file (= ; # \ and newlines). */
export const metaEscape = (s) => String(s).replace(/[\\=;#\n]/g, (ch) => (ch === '\n' ? '\\\n' : '\\' + ch));

/**
 * The chapters as an ;FFMETADATA1 file: one per step that started, at the time it started in the video.
 * starts: Date.now() (ms) each step began; t0: the first frame (seconds, same clock); end: the last moment (seconds).
 * intro: a title for the time before step 1 (the opening card).
 */
export function chaptersMeta({ title, intro, steps, starts, t0, end, speed = 1 }) {
  const at = (ms) => Math.max(0, Math.round((ms - t0 * 1000) / speed));
  const endMs = at(end * 1000);
  const rows = [];
  (steps || []).forEach((st, i) => { if (typeof starts[i] === 'number') rows.push({ start: at(starts[i]), title: st.title || `Step ${i + 1}` }); });
  // MP4 chapters always begin at 0: the opening card gets a chapter of its own (intro), so step 1 keeps its real start.
  if (intro && rows.length && rows[0].start > 0) rows.unshift({ start: 0, title: intro });
  let s = ';FFMETADATA1\n';
  if (title) s += `title=${metaEscape(title)}\n`;
  rows.forEach((r, i) => {
    const stop = i + 1 < rows.length ? rows[i + 1].start : Math.max(endMs, r.start + 1);
    s += `\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=${r.start}\nEND=${stop}\ntitle=${metaEscape(r.title)}\n`;
  });
  return s;
}

/**
 * ffmpeg's arguments for one format. meta: a chapters file (mp4 only). duration (seconds): where the video ends; without
 * it ffmpeg holds the repeated last frame once more and the video runs long by that much.
 */
export function encodeArgs({ format, list, out, meta, duration }) {
  const input = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list];
  const t = duration ? ['-t', duration.toFixed(3)] : [];
  const even = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  if (format === 'gif') {
    return [...input, '-vf', "fps=15,scale='min(960,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle", '-loop', '0', ...t, out];
  }
  if (format === 'webm') {
    return [...input, '-vf', `fps=30,${even}`, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '5', '-pix_fmt', 'yuv420p', ...t, out];
  }
  return [...input, ...(meta ? ['-i', meta, '-map', '0:v', '-map_metadata', '1', '-map_chapters', '1'] : []),
    '-vf', `fps=30,${even}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-movflags', '+faststart', ...t, out];
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * Without ffmpeg: a page that plays the frames back at their timings (works offline, any browser).
 * frames: [{ name, ms }] (file names inside frames/), chapters: [{ ms, title }].
 */
export function playerHtml({ title, frames, chapters = [], size }) {
  const data = JSON.stringify({ frames: frames.map((f) => [f.name, Math.round(f.ms)]), chapters });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: dark; font: 14px/1.45 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: #0d0d10; color: #f0f0f4; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 16px; }
  img { max-width: 100%; max-height: calc(100vh - 140px); aspect-ratio: ${size ? `${size.w} / ${size.h}` : 'auto'}; background: #000; border-radius: 8px; }
  .bar { display: flex; gap: 10px; align-items: center; width: min(100%, 960px); }
  button { font: inherit; color: inherit; background: #26262c; border: 1px solid #3a3a42; border-radius: 8px; padding: 6px 14px; cursor: pointer; }
  input[type=range] { flex: 1; }
  .t { font-variant-numeric: tabular-nums; color: #a0a0ac; min-width: 90px; text-align: right; }
  ol { width: min(100%, 960px); margin: 0; padding-left: 22px; color: #cfcfd8; columns: 2; }
  li { cursor: pointer; } li:hover { color: #fff; }
  p { color: #a0a0ac; margin: 0; }
</style></head>
<body>
<img id="v" alt="${esc(title)}">
<div class="bar"><button id="pp">Play</button><input id="seek" type="range" min="0" value="0" step="1"><span class="t" id="t"></span></div>
<ol id="ch"></ol>
<p>${esc(title)}. Recorded by Flowstage without ffmpeg: install ffmpeg to get a video file instead.</p>
<script>
const D = ${data.replace(/</g, '\\u003c')};
const v = document.getElementById('v'), pp = document.getElementById('pp'), seek = document.getElementById('seek'), t = document.getElementById('t');
const at = []; let sum = 0; for (const [, ms] of D.frames) { at.push(sum); sum += ms; }
seek.max = String(sum);
const fmt = (ms) => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const cache = D.frames.map(([n]) => { const i = new Image(); i.src = 'frames/' + n; return i; });
let i = 0, timer = null, playing = false;
function show(k) { i = k; v.src = cache[k].src; seek.value = String(at[k]); t.textContent = fmt(at[k]) + ' / ' + fmt(sum); }
function tick() { if (i + 1 >= D.frames.length) { stop(); return; } show(i + 1); timer = setTimeout(tick, D.frames[i][1]); }
function play() { if (i + 1 >= D.frames.length) show(0); playing = true; pp.textContent = 'Pause'; clearTimeout(timer); timer = setTimeout(tick, D.frames[i][1]); }
function stop() { playing = false; pp.textContent = 'Play'; clearTimeout(timer); }
function jump(ms) { let k = at.findIndex((x) => x > ms); k = k < 0 ? D.frames.length - 1 : Math.max(0, k - 1); show(k); if (playing) play(); }
pp.onclick = () => (playing ? stop() : play());
seek.oninput = () => jump(Number(seek.value));
for (const c of D.chapters) { const li = document.createElement('li'); li.textContent = c.title; li.onclick = () => jump(c.ms); document.getElementById('ch').append(li); }
show(0);
</script>
</body></html>
`;
}

/** "36.2 s", "1 min 04 s". */
export function fmtDuration(sec) {
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return `${m} min ${String(s).padStart(2, '0')} s`;
}
