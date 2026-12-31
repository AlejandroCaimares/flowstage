import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import { findChrome } from '../bin/browsers.mjs';
import { belongsToExport, captureBounds, exportGroups, exportImageOptions } from '../host/export-image-core.js';

const run = promisify(execFile);
const items = [
  { id: 'section', type: 'section' }, { id: 'screen', type: 'screen', parent: 'section' },
  { id: 'hidden', type: 'section', hidden: true }, { id: 'child', type: 'image', parent: 'hidden' },
  { id: 'loose', type: 'image' },
];

test('bounds preserve negative coordinates and include padding', () => {
  assert.deepEqual(captureBounds([{ x: -50.5, y: 5, width: 100, height: 200 }, { x: 200, y: -5, width: 20, height: 40 }]),
    { x: -75, y: -29, width: 319, height: 258 });
});

test('exports the selected section, or a PDF page for each visible section and loose items', () => {
  const byId = new Map(items.map((i) => [i.id, i]));
  assert.deepEqual(exportGroups(items, { format: 'pdf' }), ['section', '']);
  assert.deepEqual(items.filter((i) => belongsToExport(i, byId, 'section')).map((i) => i.id), ['section', 'screen']);
  assert.deepEqual(items.filter((i) => belongsToExport(i, byId, null)).map((i) => i.id), ['section', 'screen', 'loose']);
  assert.throws(() => exportGroups(items, { section: 'hidden' }), /hidden/);
  assert.throws(() => exportImageOptions({ format: 'svg' }), /PNG or PDF/);
  assert.throws(() => exportImageOptions({ scale: 10 }), /scale/);
});

test('barista exports a section PNG and a page PDF in light and dark', { timeout: 120000 }, async (t) => {
  if (!findChrome()) return t.skip('Chrome unavailable');
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  try { await once(probe, 'listening'); }
  catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('The sandbox denies localhost listeners.');
    throw error;
  }
  await new Promise((resolve) => probe.close(resolve));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-export-image-test-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const env = { ...process.env, FLOWSTAGE_HOME: path.join(tmp, 'home') };
  const dir = path.join(tmp, 'barista');
  await fs.cp('examples/barista', dir, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'flowstage.json')));
  await Promise.all(['light', 'dark'].map(async (theme) => {
    const png = path.join(tmp, theme + '.png');
    const pdf = path.join(tmp, theme + '.pdf');
    const exportFile = (format, out, extra) => run(process.execPath, ['bin/flowstage.mjs', 'export-image', dir,
      '--theme', theme, '--format', format, '--out', out, '--scale', '1', ...extra], { env });
    await exportFile('png', png, ['--section', 'sec-1']);
    const picture = await fs.readFile(png);
    assert.equal(picture.subarray(12, 16).toString(), 'IHDR');
    assert.ok(picture.readUInt32BE(16) > 390 && picture.readUInt32BE(20) > 800);
    await exportFile('pdf', pdf, []);
    const paper = (await fs.readFile(pdf)).toString('latin1');
    assert.equal(paper.match(/\/Type\s*\/Page\b/g)?.length, manifest.canvas.sections.length);
  }));
});

test('a large page is exported at the largest scale Chrome can capture, not refused', async () => {
  const { fitExportScale } = await import('../host/export-image-core.js');
  assert.equal(fitExportScale(1000, 800, 2), 2);
  assert.equal(fitExportScale(9000, 1000, 2), 1.66); // 25 MP budget
  assert.equal(fitExportScale(9000, 4000, 2), 0.83); // 25 MP budget
  assert.equal(fitExportScale(12000, 500, 2), 1.36); // 16384 px a side
  assert.equal(fitExportScale(8000, 8000, 2), 0.62); // 25 MP
  assert.equal(fitExportScale(100000, 100000, 2), null);
});

test('tiles cover the board exactly, edge tiles trimmed', async () => {
  const { exportTiles } = await import('../host/export-image-core.js');
  const tiles = exportTiles(5000, 3000, 2048);
  assert.equal(tiles.length, 6);
  assert.deepEqual(tiles.at(-1), { x: 4096, y: 2048, w: 904, h: 952 });
  assert.equal(tiles.reduce((n, t) => n + t.w * t.h, 0), 5000 * 3000);
});
