import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'flowstage-canvas-scale-'));
const screens = [], pages = [];
for (let page = 0; page < 3; page++) {
  const items = [];
  for (let index = 0; index < 50; index++) {
    const number = page * 50 + index + 1;
    const id = `screen-${number}`;
    screens.push({ id, title: `Screen ${number}`, path: `?n=${number}&gl=${index === 0 || index === 25 ? 1 : 0}` });
    items.push({ id, type: 'screen', screen: id, x: 40 + index % 10 * 370, y: 40 + Math.floor(index / 10) * 560 });
  }
  pages.push({ id: `page-${page + 1}`, name: `Page ${page + 1}`, kind: 'board', items });
}

await mkdir(path.join(dir, 'app'));
await writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({
  name: 'Canvas scale fixture',
  app: { serve: 'app' },
  devices: { compact: { kind: 'phone', w: 320, h: 480, radius: 22 } },
  defaults: { device: 'compact', theme: 'light' },
  themes: ['light', 'dark'],
  screens,
}, null, 2));
await writeFile(path.join(dir, 'flowstage.board.json'), JSON.stringify({ version: 1, pages }, null, 2));
await writeFile(path.join(dir, 'app', 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><title>Canvas scale fixture</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: #d0ede7; color: #103d34; font: 18px system-ui; padding: 65px 22px }
  [data-fs-theme="dark"] body { background: #163e36; color: #d0ede7 }
  h1 { font-size: 36px; margin-bottom: 12px }
  canvas { display: block; margin-top: 20px; border-radius: 12px }
</style>
</head><body><h1 data-fs="heading"></h1><p>Canvas scale fixture</p>
<script>
  const params = new URLSearchParams(location.search);
  document.querySelector('h1').textContent = 'Screen ' + params.get('n');
  if (params.get('gl') === '1') {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 140;
    document.body.append(canvas);
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
    if (!gl) console.warn('Could not create WebGL context');
    else {
      gl.clearColor(0.15, 0.55, 0.45, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      console.info('WebGL context created');
    }
    canvas.addEventListener('webglcontextlost', () => console.warn('WebGL context lost'));
  }
</script></body></html>`);
console.log(dir);
