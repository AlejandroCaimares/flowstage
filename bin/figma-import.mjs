import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { applyOps, newId, readStore } from '../host/comments-core.js';
import { BOARD_FILE, checkBoard, makeId, serializeBoard } from '../host/board-core.js';
import { FIGMA_IMPORT_STACKS, FIGMA_STACK_LABELS, figmaImportInput, figmaImportPlan, importFigmaFrames, recommendFigmaStack } from '../host/figma-import-core.js';
import { detect } from './detect-core.mjs';
import { fileReader } from './import.mjs';
import { createFigma } from './figma.mjs';

const manifestFile = 'flowstage.json';
const json = (value) => JSON.stringify(value, null, 2) + '\n';
const absent = (error) => { if (error.code === 'ENOENT') return null; throw error; };
const read = (file) => fs.readFile(file).catch(absent);

async function inside(dir, relative) {
  const file = path.resolve(dir, relative);
  if (!file.startsWith(dir + path.sep)) throw new Error('Import files must stay inside the project.');
  let parent = file;
  while (parent !== dir) {
    const stat = await fs.lstat(parent).catch(absent);
    if (stat?.isSymbolicLink()) throw new Error('Figma import requires project files and folders without symlinks.');
    parent = path.dirname(parent);
  }
  return file;
}

// Stage each file before installing any of them. A concurrent change to an input aborts the import.
async function writeImport(dir, output) {
  const staged = [], committed = [];
  try {
    for (const [relative, before, data] of output) {
      const file = await inside(dir, relative);
      const temp = path.join(path.dirname(file), `.figma-import-${randomUUID()}.tmp`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      staged.push({ file, temp, before, bytes: Buffer.from(data) });
      await fs.writeFile(temp, data, { flag: 'wx' });
    }
    for (const entry of staged) {
      const live = await read(entry.file);
      if (entry.before ? !live?.equals(entry.before) : live) throw new Error('Project files changed during Figma import. Try again.');
      await fs.rename(entry.temp, entry.file);
      committed.push(entry);
    }
  } catch (error) {
    for (const entry of committed.reverse()) {
      if (!(await read(entry.file))?.equals(entry.bytes)) continue;
      if (entry.before) {
        await fs.writeFile(entry.temp, entry.before, { flag: 'wx' });
        await fs.rename(entry.temp, entry.file);
      } else await fs.unlink(entry.file);
    }
    throw error;
  } finally { await Promise.all(staged.map((entry) => fs.unlink(entry.temp).catch(absent))); }
}

/** The recommendation for a folder, before importing (the CLI prompt and Home show it). */
export async function figmaStackFor(into = '.') {
  const dir = path.resolve(into);
  const raw = await fs.readFile(path.join(dir, manifestFile), 'utf8').catch(() => null);
  if (!raw) return recommendFigmaStack();
  const detection = detect(fileReader(dir));
  return recommendFigmaStack({ existing: JSON.parse(raw), detected: detection?.stack, framework: detection?.framework || '' });
}

export async function importFigmaProject({ url, frames, into = '.', stack, name, checkManifest }, { makeClient = createFigma } = {}) {
  const input = figmaImportInput(url, frames, stack);
  if (typeof into !== 'string') throw new Error('Give --into a project directory.');
  const selected = path.resolve(into);
  await fs.mkdir(selected, { recursive: true });
  const dir = await fs.realpath(selected);
  const pathFor = (relative) => inside(dir, relative);
  const [oldManifest, oldBoard, oldComments] = await Promise.all([manifestFile, BOARD_FILE, 'comments.json'].map(async (file) => read(await pathFor(file))));
  const existing = oldManifest && JSON.parse(oldManifest);
  const reader = existing && fileReader(dir);
  const detection = reader && detect(reader);
  const detected = detection?.stack;
  const framework = detection?.framework || '';
  if (existing && (existing.type === 'design-system' || existing.canvas?.render === 'app' ||
      ['expo', 'compose', 'flutter'].includes(detected))) {
    throw new Error('Figma import needs a web app with a Flowstage-managed Canvas.');
  }
  const recommended = recommendFigmaStack({ existing, detected, framework });
  if (stack && recommended.locked && stack !== recommended.stack) {
    throw new Error(`${recommended.reason} Leave out --stack, or import into a new folder to use ${FIGMA_STACK_LABELS[stack] || stack}.`);
  }
  input.stack = stack || recommended.stack;
  const configuredCache = existing?.figma?.cache?.folder || '.flowstage/figma';
  await pathFor(configuredCache);
  await pathFor(path.join(configuredCache, 'images'));
  await pathFor(path.join(configuredCache, 'images.meta.json'));
  await pathFor(path.join(configuredCache, `${input.file}.variables.json`));
  await pathFor(path.join(configuredCache, `${input.file}.variables.meta.json`));
  const cacheFolder = path.relative(dir, path.resolve(dir, configuredCache));
  const tokenPath = `tokens/figma-${input.file}.tokens.json`;
  const existingTokenFile = await read(await pathFor(tokenPath));
  const client = makeClient({ dir, getManifest: () => ({ figma: { file: input.file, cache: { folder: cacheFolder } } }) });
  const warnings = [];
  let data, variables, nodes, source = 'rest';
  try {
    try { data = await client.importFile(); }
    catch (error) { warnings.push(error.message + ' The selected frames will use the Figma agent route.'); }
    if (data) {
      nodes = importFigmaFrames(data, input.ids);
      const [tokenResult, imageResult] = await Promise.all([client.variables(), client.images(nodes.map((node) => node.id))]);
      variables = tokenResult.data;
      if (!variables && tokenResult.error) warnings.push('Figma variables are unavailable over REST. The agent can read them with get_variable_defs.');
      if (Object.keys(imageResult.images || {}).length !== nodes.length) warnings.push('Some reference pictures are unavailable.');
    } else {
      source = 'mcp';
      nodes = input.ids.map((id) => ({ id, name: 'Frame ' + id }));
      warnings.push(nodes.length ? 'The frame tasks will read the design through the Figma MCP.' : 'Queued a Figma MCP frame discovery task.');
    }
  } finally { client.close(); }
  const title = String(name || data?.name || 'Figma project').trim().slice(0, 160) || 'Figma project';
  const manifest = existing || { name: title, app: { serve: 'app', start: '#/' }, defaults: { device: 'laptop', theme: 'light' },
    themes: ['light', 'dark'], screens: [], flows: [], tweaks: [] };
  const duplicate = new Set((manifest.screens || []).filter((s) => s.figmaFile === input.file).map((s) => s.figmaNodeId));
  nodes = nodes.filter((node) => !duplicate.has(node.id));
  if (!nodes.length && duplicate.size && (input.ids.length || data)) throw new Error('Those frames are already in this project.');
  const plan = figmaImportPlan({ ...input, nodes, source, title, manifest, variables, makeTaskId: () => newId('figma'), cacheFolder });
  const tokenData = plan.tokenData && Object.keys(plan.tokenData).length ? plan.tokenData : null;
  const next = { ...manifest, screens: [...(manifest.screens || []), ...plan.screens],
    devices: { ...manifest.devices, ...plan.devices }, flows: [...(manifest.flows || []), ...plan.flows], tweaks: [...(manifest.tweaks || []), ...plan.tweaks],
    figma: { file: input.file, ...manifest.figma },
  };
  if (!tokenData && plan.screens.length) plan.tasks[0].text += ` If the project has no Figma variable export, use get_variable_defs and save those tokens as DTCG in ${tokenPath}.`;
  if (tokenData || plan.screens.length) {
    next.tokens = { ...manifest.tokens, ...(manifest.tokens?.files && { files: [...new Set([...manifest.tokens.files, tokenPath])] }) };
    if (next.figma.file === input.file && !next.figma.tokens?.file) {
      next.figma.tokens = { ...next.figma.tokens, file: tokenPath };
    }
  }
  if (!existing && plan.screens.length) {
    next.app.start = plan.screens[0].path;
    next.cover = plan.screens[0].id;
  }
  const board = oldBoard ? JSON.parse(oldBoard) : { version: 1, pages: [{ id: 'main', name: 'Board', kind: 'board', items: [] }] };
  if (plan.screens.length) {
    const id = makeId(new Set(board.pages.map((page) => page.id)), 'page', title);
    const taken = new Set(board.pages.flatMap((p) => p.items.map((i) => i.id)));
    let x = 40;
    const items = plan.screens.map((screen) => {
      const id = makeId(taken, 's', screen.id);
      taken.add(id);
      const item = { id, type: 'screen', screen: screen.id, x, y: 48 };
      x += (plan.devices[screen.device]?.w || 1280) + 120;
      return item;
    });
    const page = { id, name: title, kind: 'board', items };
    if (existing || oldBoard) board.pages.push(page);
    else board.pages = [{ ...page, id: 'main' }];
  }
  const issues = [...(checkManifest?.(next)?.errs || []), ...checkBoard(board, next.screens.map((s) => s.id)).errs];
  if (issues.length) throw new Error(issues.join('\n'));
  const comments = readStore(oldComments?.toString('utf8'));
  if (!plan.screens.length && comments.comments.some((c) => c.context?.kind === 'figma-import' &&
      c.context.file === input.file && !c.context.nodeId && !c.resolved && c.task?.status !== 'done')) {
    throw new Error('Frame discovery is already pending for this file. Open the existing agent task or choose frame IDs.');
  }
  const at = new Date().toISOString();
  for (const task of plan.tasks) {
    applyOps(comments, [{ op: 'add', comment: { ...task, author: 'Flowstage', created: at } }, { op: 'send', id: task.id, to: 'agent', by: 'Flowstage', at }]);
  }
  const output = [['comments.json', oldComments, json(comments)], [BOARD_FILE, oldBoard, serializeBoard(board)]];
  if (tokenData && !existingTokenFile) output.push([tokenPath, null, json(tokenData)]);
  if (!existing) {
    const app = await read(await pathFor('app/index.html'));
    if (!app) output.push(['app/index.html', null, '<!doctype html><meta charset="utf-8"><title>Figma import</title><p>Waiting for the agent</p>\n']);
  }
  output.push([manifestFile, oldManifest, json(next)]);
  await writeImport(dir, output);
  return { dir, screens: plan.screens.length, tasks: plan.tasks.length, warnings };
}
