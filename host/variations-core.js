import { adoptLayout, makeId, replacePage } from './board-core.js';
import { cleanVariants, createIteration } from './variants-core.js';
import { deviceTable, frameSize as sizeOf } from './devices.js';

export const KEEP_OPTIONS = { copy: 'Copy', layout: 'Layout', colours: 'Brand colours' };
export const DIRECTION_LIMIT = 500;

const shot = (id) => "flowstage shot '#/capture?" + new URLSearchParams({ screen: id }) + "'";

export function variationTaskText(context, title) {
  const { screen, path, variants, brief, keep, source, appFolder } = context;
  const hint = source && [source.framework, source.components?.map((name) => '<' + name + '>').join(' in '), source.file].filter(Boolean).join(' · ');
  return [
    `Make ${variants.length} variations of ${title}.`,
    `Direction: ${brief}`,
    `Keep: ${keep.map((key) => KEEP_OPTIONS[key].toLowerCase()).join(', ') || 'No additional constraints'}.`,
    `Base screen: ${screen} · app path ${path}`,
    ...(hint ? [`Design source hint: ${hint}`] : []),
    ...(appFolder ? [`App folder: ${appFolder}`] : []),
    '',
    'Before editing, capture the base:',
    `${shot(screen)} --out <scratch>/before.png`,
    '',
    ...variants.map(({ id, variant }) => `- ${id}: implement behind Flowstage.variant === ${variant} (or a {variant} path).`),
    'Preserve the base rendering and its existing flow targets.',
    'Run flowstage check.',
    `Capture the base again: ${shot(screen)} --out <scratch>/after.png`,
    'Use the same device, theme, and tweaks for the two captures. Use flowstage diff when available and report the percentage of changed pixels (under 0.1%). Otherwise compare the two flowstage shot PNGs byte for byte and report whether they are identical.',
    '',
    'Shoot and inspect each variant:',
    ...variants.map(({ id }) => `- ${shot(id)} --out <scratch>/${encodeURIComponent(id).replaceAll("'", '%27')}.png`),
    'Reply on the task with one short line per variant in the form “<variant id>: <what changed>”. List the measured base difference and the picture paths on separate lines. Mark the task done when the checks pass.',
  ].join('\n');
}

function frameSize(manifest, screen) {
  const devices = deviceTable(manifest);
  const d = devices[screen.device] || devices[manifest.defaults?.device] || devices['iphone-16'];
  const size = sizeOf(d);
  return { w: size.w, h: size.h + (d.kind === 'desktop' && d.chrome !== false ? 38 : 0) };
}

// Prototype has no measured Canvas when the project has never saved a board.
export function initialVariationBoard(manifest) {
  const sections = manifest.canvas?.sections;
  const listed = new Set(sections?.flatMap((section) => section.screens || []));
  const rest = manifest.screens.filter((screen) => !listed.has(screen.id)).map((screen) => screen.id);
  const rows = [...(sections || []), ...(rest.length ? [{ title: sections?.length ? 'Other' : '', screens: rest }] : [])];
  const byId = new Map(manifest.screens.map((screen) => [screen.id, screen]));
  const gap = manifest.canvas?.gap ?? 120;
  let y = 40;
  return adoptLayout(rows.map(({ title, note, screens }) => {
    if (title) y += note ? 118 : 88;
    let x = 40, height = 1, right = x;
    const cards = [];
    for (const id of screens || []) {
      const screen = byId.get(id);
      if (!screen) continue;
      const { w, h } = frameSize(manifest, screen);
      height = Math.max(height, h + (screen.notes ? 132 : 80));
      cards.push({ screen: id, x, y });
      right = x + w;
      x = right + gap;
    }
    const section = sections?.length ? { x: 20, y: y - 20, w: right, h: height + 40, title, note } : null;
    y += height + 140;
    return { cards, section };
  }));
}

export function makeVariationPage(board, source, manifest, screen, { count, brief }, request) {
  // B1 allocates the next number, copies the base entry, and rewrites self-links.
  const placement = { id: 'source', type: 'screen', screen: screen.id, x: 0, y: 0 };
  const oneScreen = { ...source, items: [placement] };
  const first = createIteration(board, oneScreen, manifest);
  const variants = [first.manifest.screens.at(-1)];
  let nextManifest = first.manifest;
  for (let i = 1; i < count; i++) {
    nextManifest = createIteration(board, oneScreen, nextManifest).manifest;
    variants.push(nextManifest.screens.at(-1));
  }
  const { w, h } = frameSize(manifest, screen);
  const gap = 64, inset = 32;
  const taken = new Set(first.board.pages.flatMap((page) => page.items.map((item) => item.id)));
  const section = {
    id: makeId(taken, 'section', first.page.id), type: 'section', x: 0, y: 0,
    w: Math.ceil(count * w + (count - 1) * gap + inset * 2), h: Math.ceil(h + 290), title: brief,
  };
  const page = {
    ...first.page, iteration: { ...first.page.iteration, request },
    items: [section, ...variants.map(({ id }, i) => ({
      ...first.page.items[0], id: i ? makeId(taken, 's', id) : first.page.items[0].id,
      screen: id, x: Math.round(inset + i * (w + gap)), y: inset, parent: section.id,
    }))],
  };
  return { board: replacePage(first.board, page), manifest: nextManifest, page, variants };
}

export function pendingVariation(task) {
  return task?.context?.kind === 'variations' && Array.isArray(task.context.variants) &&
    !!task.task && !task.resolved && task.task.status !== 'done';
}

export function variationResult(task, id) {
  if (task?.task?.status !== 'done') return null;
  const reply = task.replies?.findLast((entry) => entry.kind === 'agent' && entry.created === task.task.at);
  const lines = reply?.text.split('\n') || [];
  for (const line of lines) {
    const text = line.trim().replace(/^[-*]\s+/, '');
    const prefix = id + ':';
    if (text.startsWith(prefix) && text.slice(prefix.length).trim()) return text.slice(prefix.length).trim();
  }
  return 'Ready to review';
}

export function cancelVariationPage(board, page, manifest, task) {
  if (!pendingVariation(task) || page.iteration?.request !== task.id || task.context.page !== page.id) return null;
  const ids = new Set(task.context.variants.map(({ id }) => id));
  const final = manifest.screens.filter((screen) => ids.has(screen.id) && screen.variantOf === task.context.screen);
  const next = cleanVariants(board, page, manifest, { final, dropped: [], droppedPages: [] });
  const pages = next.board.pages.filter((entry) => entry.id !== page.id);
  if (!pages.length) return null;
  const source = pages.find((entry) => entry.id === page.iteration.of) || pages[0];
  // Other pages may have been duplicated from this one while the agent was working.
  const n = Math.max(1, ...pages.filter((entry) => entry.iteration?.of === source.id).map((entry) => entry.iteration.n));
  let order = n;
  return {
    manifest: next.manifest, page: source,
    board: { ...next.board, pages: pages.map((entry) => entry.iteration?.of === page.id
      ? { ...entry, iteration: { ...entry.iteration, of: source.id, n: ++order } } : entry) },
  };
}
