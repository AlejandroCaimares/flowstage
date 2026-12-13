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

test('shared-copy preview uses the cover, writes the correct dimensions, and escapes metadata', async (t) => {
  const dir = await copy(t);
  assert.ok(await writeLinkPreview(dir, manifest, { url: 'https://share.example/copy?code=private',
    loadCover: (screen) => { assert.equal(screen.id, 'second'); return Buffer.from('cover'); },
    render({ name, cover }) { assert.equal(name, manifest.name); assert.match(cover, /^data:image\/png/); return card; },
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

test('protected export, static unlock page, and live access gate expose only the neutral preview', async (t) => {
  const dir = await copy(t);
  const preview = await writeLinkPreview(dir, manifest, { protectedCopy: true,
    loadCover: () => assert.fail('protected copy loaded its cover'),
    render({ name, cover }) { assert.equal(name, manifest.name); assert.equal(cover, null); return card; },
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
