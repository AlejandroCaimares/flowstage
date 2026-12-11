// Board geometry shared by section editing and hit testing.
export const SECTION_COLORS = Object.freeze(['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']);
export const SECTION_PADDING = 40;
export const MIN_SECTION_SIZE = 24;
export const sectionTitle = (section) => section.title || 'Section';

export function sectionOrder(a, b) {
  return b.w * b.h - a.w * a.h || (a.z ?? 0) - (b.z ?? 0);
}

/** Sections are in paint order (back to front). Shared edges count as inside. */
export function sectionAt(sections, box) {
  const x = box.x + box.w / 2, y = box.y + box.h / 2;
  return sections.findLast((section) => !section.hidden
    && x >= section.x && x <= section.x + section.w
    && y >= section.y && y <= section.y + section.h);
}

export function sectionBounds(boxes, padding = SECTION_PADDING) {
  if (!boxes.length) return null;
  const x = Math.floor(Math.min(...boxes.map((box) => box.x)) - padding);
  const y = Math.floor(Math.min(...boxes.map((box) => box.y)) - padding);
  const right = Math.ceil(Math.max(...boxes.map((box) => box.x + box.w)) + padding);
  const bottom = Math.ceil(Math.max(...boxes.map((box) => box.y + box.h)) + padding);
  return { x, y, w: right - x, h: bottom - y };
}

export function resizeSection(box, edge, dx, dy) {
  let { x, y, w, h } = box;
  if (edge.includes('w')) {
    const delta = Math.min(dx, w - MIN_SECTION_SIZE);
    x += delta;
    w -= delta;
  }
  if (edge.includes('n')) {
    const delta = Math.min(dy, h - MIN_SECTION_SIZE);
    y += delta;
    h -= delta;
  }
  if (edge.includes('e')) w = Math.max(MIN_SECTION_SIZE, w + dx);
  if (edge.includes('s')) h = Math.max(MIN_SECTION_SIZE, h + dy);
  return { x, y, w, h };
}

export function moveTargets(items, selection) {
  const direct = items.filter((item) => selection.has(item.id) && !item.hidden && !item.locked);
  const ids = new Set(direct.map((item) => item.id));
  const sections = new Set(direct.filter((item) => item.type === 'section').map((item) => item.id));
  return items.filter((item) => ids.has(item.id) || (item.type !== 'section' && sections.has(item.parent)));
}
