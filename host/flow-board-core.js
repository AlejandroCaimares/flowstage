// User flows on the Canvas: one board item per flow, drawn as a section with a screen for every step.
// The board file stores only which flow and where. The steps come from flowstage.json, so they are never out of date.
import { makeId, openPage, updateBoardItems } from './board-core.js';
import { actionsOf, surfacesOf } from './flow-run.js';

export const FLOW_PADDING = 40, FLOW_GAP = 110, FLOW_STACK = 360; // STACK: titles keep their size on screen, so they need room when seen from afar
export const FLOW_TITLE = 44; // the step's name, above its screen
const NOTES_GAP = 14;

/** The picture a step shows: after step n; 0 is the flow before anything happens. */
export function flowSteps(flow, manifest) {
  const surfaces = surfacesOf(flow, manifest);
  const surfaceOf = (id) => surfaces.find((s) => s.id === id) || surfaces[0];
  const steps = flow.steps || [];
  const all = steps.map((step, i) => ({ n: i + 1, step, surface: surfaceOf(step.on) }));
  // The first step already does something: show what it starts from.
  if (steps.length && actionsOf(steps[0]).length) all.unshift({ n: 0, step: { title: 'Start', who: steps[0].who }, surface: surfaceOf(steps[0].on) });
  return all;
}

/** Room for a caption under a screen. Slightly generous, so the text fits without being measured. */
export function notesHeight(text, width) {
  if (!text) return 0;
  const perLine = Math.max(12, Math.floor((width - 36) / 8.2));
  const lines = String(text).split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return NOTES_GAP + 34 + Math.ceil(lines * 25.5);
}

/**
 * Where a flow's screens go (the device pictures), in pixels from the section's corner. sizeOf(device id) → { w, h } of a card.
 * link: how a card follows the one before it. "tap" on the same device, "handoff" when the story moves to another.
 */
export function flowLayout(flow, manifest, sizeOf, gap = FLOW_GAP) {
  let x = FLOW_PADDING, bottom = 0;
  const cards = flowSteps(flow, manifest).map((entry, i, all) => {
    const { w, h } = sizeOf(entry.surface.device);
    const card = { ...entry, x, y: FLOW_PADDING + FLOW_TITLE, w, h,
      link: i ? (all[i - 1].surface === entry.surface ? 'tap' : 'handoff') : null };
    x += w + gap;
    bottom = Math.max(bottom, card.y + h + notesHeight(entry.step.say, w));
    return card;
  });
  if (!cards.length) return { w: 480, h: 200, cards };
  return { w: Math.ceil(x - gap + FLOW_PADDING), h: Math.ceil(bottom + FLOW_PADDING), cards };
}

/** Flows of the project that are not on this page yet. */
export function flowsToAdd(page, flows) {
  const here = new Set((page?.items || []).filter((item) => item.type === 'flow').map((item) => item.flow));
  return (flows || []).filter((flow) => !here.has(flow.id));
}

/** The page that shows a flow, and its item there: on the page `prefer` if it is on several. Null if it is on none. */
export function findFlow(board, id, prefer) {
  const found = (board?.pages || []).flatMap((page) => page.items
    .filter((item) => item.type === 'flow' && item.flow === id && !item.hidden).map((item) => ({ page, item })));
  return found.find(({ page }) => page.id === prefer) || found.find(({ page }) => !page.archived) || found[0] || null;
}

/** Put flows on a page, one under the other from `at`. heightOf(flow) → its section's height. */
export function addFlows(board, flows, heightOf, at, pageId) {
  const taken = new Set(board.pages.flatMap((page) => page.items.map((item) => item.id)));
  let y = Math.round(at.y);
  const items = flows.map((flow) => {
    const item = { id: makeId(taken, 'flow', flow.id), type: 'flow', x: Math.round(at.x), y, flow: flow.id };
    y += heightOf(flow) + FLOW_STACK;
    return item;
  });
  return { ids: items.map((item) => item.id), board: items.length ? updateBoardItems(board, items, openPage(board, pageId).id) : board };
}
