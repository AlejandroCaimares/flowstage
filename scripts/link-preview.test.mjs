import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeLinkPreview } from '../bin/link-preview.mjs';
import { lockSite } from '../share/lock.mjs';

const card = await fs.readFile(new URL('./fixtures/preview/card.png', import.meta.url));
const manifest = { name: 'Example <&>', description: 'Private screen descriptions', cover: 'second',
  screens: [{ id: 'first' }, { id: 'second' }] };

async function copy(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-preview-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'index.html'), '<html><head></head><body></body></html>');
  return dir;
}

test('shared-copy preview is the branded card (name, description, brand colour), correct size, escaped metadata', async (t) => {
  const dir = await copy(t);
  const branded = { ...manifest, present: { background: '#232fd1' } };
  assert.ok(await writeLinkPreview(dir, branded, { url: 'https://share.example/copy?code=private',
    render({ name, description, brand, cover }) {
      assert.equal(name, manifest.name); assert.equal(description, manifest.description); assert.equal(brand, '#232fd1'); assert.equal(cover, undefined);
      return card;
    },
  }));
  const html = await fs.readFile(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /property="og:title" content="Example &lt;&amp;&gt;"/);
  assert.match(html, /property="og:description" content="Private screen descriptions"/);
  assert.match(html, /property="og:image" content="https:\/\/share.example\/copy\/preview.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.doesNotMatch(html, /code=private/);
  const png = await fs.readFile(path.join(dir, 'preview.png'));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});

test('protected export, static unlock page, and live access gate expose only the branded card, without the description', async (t) => {
  const dir = await copy(t);
  const preview = await writeLinkPreview(dir, manifest, { protectedCopy: true,
    render({ name, description, cover }) { assert.equal(name, manifest.name); assert.equal(description, null); assert.equal(cover, undefined); return card; },
  });
  assert.equal(preview, true);
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'index.html'), 'utf8'), /Private screen/);
  await lockSite(dir, 'fixture-code', { preview, project: manifest.name });
  assert.deepEqual(await fs.readFile(path.join(dir, 'preview.png')), card);
  assert.match(await fs.readFile(path.join(dir, 'index.html'), 'utf8'), /property="og:image" content="\.\/preview.png"/);
  for (const [folder, file] of [['share', 'handler.js'], ['share', 'preview-meta.js'], ['host', 'comments-core.js']]) {
    await fs.copyFile(new URL(`../${folder}/${file}`, import.meta.url), path.join(dir, file));
  }
  await fs.writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
  const { createHandler } = await import(new URL('handler.js', 'file://' + dir + '/'));
  const handler = createHandler({ project: manifest.name, preview, codeHash: createHash('sha256').update('fixture-code').digest('hex') });
  const next = () => new Response(card);
  const base = 'https://share.example';
  const response = await handler(new Request(base + '/?code=wrong'), { next });
  assert.equal(response.status, 401);
  assert.match(await response.text(), /og:image.*https:\/\/share.example\/preview.png/);
  const png = await handler(new Request(base + '/preview.png'), { next });
  assert.deepEqual(Buffer.from(await png.arrayBuffer()), card);
  const blocked = await handler(new Request(base + '/app/index.html'), { next: () => assert.fail('allowed app access') });
  assert.equal(blocked.status, 401);
});

test('the card uses the brand colour with readable text, and never a screenshot', async () => {
  const { brandCardColors, projectBrand } = await import('../bin/link-preview.mjs');
  assert.deepEqual(brandCardColors('#232fd1'), { bg: '#232fd1', fg: '#ffffff', tile: 'rgba(255,255,255,.14)' });
  assert.equal(brandCardColors('#f5d90a').fg, '#17171c');
  assert.equal(brandCardColors(null).bg, '#17171c');
  assert.equal(projectBrand({ present: { background: '#112233' } }), '#112233');
  assert.equal(projectBrand({ present: { background: 'dark' }, tweaks: [{ key: 'brand', type: 'color', default: '#445566' }] }), '#445566');
  assert.equal(projectBrand({}), null);
  const { renderPreview } = await import('../bin/link-preview.mjs');
  assert.doesNotMatch(renderPreview.toString(), /cover/);
});
