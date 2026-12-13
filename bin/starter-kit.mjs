import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveAssetBytes, assetPath } from './assets.mjs';
import { readBoard, saveBoard } from './board.mjs';
import { checkStarterKit, insertStarterKit, STARTER_KITS } from '../host/starter-kit-core.js';

const kitsDir = fileURLToPath(new URL('../templates/kits/', import.meta.url));

export async function loadStarterKit(name) {
  const kit = STARTER_KITS.find(({ id, name: label }) => id === name || label.toLowerCase() === String(name).toLowerCase());
  if (!kit) throw new Error('Choose a starter kit: wireframe, flows or devices.');
  return checkStarterKit(JSON.parse(await fs.readFile(path.join(kitsDir, kit.id + '.json'), 'utf8')));
}

export async function installKitAssets(dir, items) {
  const sources = new Set(items.filter((item) => item.type === 'image').map((item) => item.src));
  for (const src of sources) {
    const bytes = await fs.readFile(path.join(kitsDir, src));
    if (assetPath(bytes) !== src) throw new Error('A starter kit image failed its integrity check.');
    const result = await saveAssetBytes(dir, bytes);
    if (result.status !== 200) throw new Error(result.error);
  }
}

export async function installStarterKit(dir, manifest, items) {
  if (manifest.canvas?.render === 'app') throw new Error('This Canvas is owned by the app.');
  const screens = (manifest.screens || []).map((screen) => screen.id);
  const current = readBoard(dir, screens);
  if (current.errs.length) throw new Error(current.errs[0]);
  const before = current.board || { version: 1, pages: [{ id: 'main', name: 'Board', kind: 'board', items: [] }] };
  const page = before.pages.find((p) => !p.kind || p.kind === 'board');
  if (!page) throw new Error('Add a board page before installing a starter kit.');
  const next = insertStarterKit(before, page.id, items, { x: 800, y: 480 });
  await installKitAssets(dir, items);
  const result = saveBoard(dir, screens, next, current.base);
  if (result.status !== 200) throw new Error(result.errs?.[0] || 'The board changed during installation. Try again.');
}
