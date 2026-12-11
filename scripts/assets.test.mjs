import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { assetPath, boardAssetFile, checkAssets, MAX_ASSET_BYTES, saveAsset, sniffImage } from '../bin/assets.mjs';

const png = Buffer.from('89504e470d0a1a0a', 'hex');
const request = (chunks, headers = {}) => Object.assign(Readable.from(chunks), { headers });

test('image signatures identify binary formats and the SVG root', () => {
  for (const [type, bytes] of [
    ['png', png], ['jpeg', Buffer.from('ffd8ff', 'hex')], ['gif', Buffer.from('GIF89a')],
    ['gif', Buffer.from('GIF87a')], ['webp', Buffer.from('RIFF0000WEBPVP8X')],
    ['webp', Buffer.from('RIFF0000WEBPVP8 ')], ['webp', Buffer.from('RIFF0000WEBPVP8L')],
    ['svg', Buffer.from('\uFEFF<?xml version="1.0"?>\n<!-- image --><svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['svg', Buffer.from('<!DOCTYPE svg PUBLIC "svg" "svg.dtd"><svg/>')],
    ['svg', Buffer.from('\uFEFF<svg/>', 'utf16le')],
  ]) assert.equal(sniffImage(bytes), type);

  for (const bytes of ['<html><svg/></html>', '<!--<svg/>--><html/>', '<svg-other/>', 'GIF8',
    'RIFF0000WEBP', 'RIFF0000WAVEVP8L', '  '.repeat(50000) + '<html/>', '']) {
    assert.equal(sniffImage(Buffer.from(bytes)), null);
  }
});

test('asset names depend only on the bytes and allow-listed type', () => {
  const hash = createHash('sha256').update(png).digest('hex').slice(0, 16);
  assert.equal(assetPath(png), `flowstage-assets/${hash}.png`);
  assert.notEqual(assetPath(Buffer.concat([png, Buffer.from('1')])), assetPath(png));
  assert.equal(assetPath(Buffer.from('<html>not an image</html>')), null);
});

test('asset writes deduplicate, ignore client names, and reject oversized or unsupported bodies', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flowstage-assets-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const answers = await Promise.all([
    saveAsset(dir, request([png], { 'content-type': 'text/html', 'content-disposition': 'attachment; filename=../../wrong.html' })),
    saveAsset(dir, request([png])),
  ]);
  const src = assetPath(png);
  assert.deepEqual(answers, [{ status: 200, src }, { status: 200, src }]);
  assert.deepEqual(await readdir(path.join(dir, 'flowstage-assets')), [path.basename(src)]);
  assert.deepEqual(await readFile(await boardAssetFile(dir, src)), png);
  for (const req of [
    request([Buffer.from('<html/>')], { 'content-type': 'image/png' }),
    request([png], { 'content-length': MAX_ASSET_BYTES + 1 }),
    request([Buffer.alloc(MAX_ASSET_BYTES), png]),
  ]) assert.equal((await saveAsset(dir, req)).status, 415);
  assert.equal((await saveAsset(dir, request([png, Buffer.alloc(MAX_ASSET_BYTES - png.length)]))).status, 200);
});

test('asset checks report missing references and unused files across pages without deleting files', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flowstage-assets-check-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'flowstage-assets'));
  const used = assetPath(png), unused = 'flowstage-assets/0000000000000000.gif', missing = 'flowstage-assets/1111111111111111.jpeg';
  for (const src of [used, unused]) await writeFile(path.join(dir, src), png);
  await symlink(path.join(dir, unused), path.join(dir, missing));
  assert.equal(await boardAssetFile(dir, missing), null);
  assert.equal(await boardAssetFile(dir, 'flowstage-assets/../other.svg'), null);
  const board = { pages: [{ items: [{ type: 'image', src: missing }] }, { items: [{ type: 'image', src: used }] }] };
  assert.deepEqual(await checkAssets(dir, board), [`Unused board asset: ${unused}`, `Missing board asset: ${missing}`]);
  assert.deepEqual(await readFile(path.join(dir, unused)), png);
});
