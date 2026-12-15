// Command palette search and ordering, independent of the host and its DOM.
const fold = (text) => text.normalize('NFD').toLowerCase().replace(/\p{Mark}/gu, '');
const word = /[\p{Letter}\p{Number}]/u;

function indexText(text) {
  let offset = 0;
  const chars = [], starts = [], ends = [];
  for (const original of text) {
    const start = offset;
    offset += original.length;
    const normalized = fold(original);
    if (!normalized && ends.length) ends[ends.length - 1] = offset;
    for (const char of normalized) {
      chars.push(char);
      starts.push(start);
      ends.push(offset);
    }
  }
  return { chars, starts, ends };
}

/** Score the best subsequence and map it to ranges in the original UTF-16 string. */
export function fuzzyMatch(text, query) {
  return match(indexText(text), [...fold(query.trim())]);
}

function match({ chars, starts, ends }, query) {
  if (!query.length || query.length > chars.length) return null;
  const prefix = query.every((char, i) => chars[i] === char);
  if (prefix) return { prefix, score: 0, ranges: [[0, ends[query.length - 1]]] };
  // For each query character, track the best path ending at each label position.
  // The running best of earlier positions keeps this linear in label length per query character.
  let previous = [];
  for (const [q, char] of query.entries()) {
    const row = [];
    let earlier;
    for (let i = q; i < chars.length; i++) {
      const gap = previous[i - 2];
      if (gap && (!earlier || gap.score + 2 * gap.i > earlier.score + 2 * earlier.i)) earlier = gap;
      if (chars[i] !== char) continue;
      const boundary = i === 0 || !word.test(chars[i - 1]) ? 8 : 0;
      const adjacent = previous[i - 1];
      const gapScore = earlier ? earlier.score - 2 * (i - earlier.i - 1) : -Infinity;
      const follow = adjacent && adjacent.score + 6 >= gapScore;
      const from = follow ? adjacent : earlier;
      if (q && !from) continue;
      const score = q ? (follow ? adjacent.score + 6 : gapScore) : 0;
      row[i] = { i, from, score: boundary + score };
    }
    previous = row;
  }
  let best;
  for (const end of previous) if (end && (!best || end.score > best.score)) best = end;
  if (!best) return null;

  const positions = [];
  for (let node = best; node; node = node.from) positions.push(node.i);
  const ranges = [];
  for (const i of positions.reverse()) {
    const last = ranges.at(-1);
    if (last && starts[i] <= last[1]) last[1] = ends[i];
    else ranges.push([starts[i], ends[i]]);
  }
  return { prefix, score: best.score, ranges };
}

export function rememberPick(recent, id, limit = 6) {
  return [...new Set([id, ...(Array.isArray(recent) ? recent : [])])].slice(0, limit);
}

function compare(a, b) {
  return Number(b.prefix) - Number(a.prefix) || b.score - a.score;
}

/** Each item has a unique id, group, label and optional searchable detail. */
export function paletteResults(items, query, recent = []) {
  const groups = new Map();
  function add(group, row) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  const letters = [...fold(query.trim())];
  if (!letters.length) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const shown = new Set();
    for (const id of Array.isArray(recent) ? recent : []) {
      const item = byId.get(id);
      if (!item || shown.has(id)) continue;
      add('Recent', { item });
      shown.add(id);
    }
    for (const item of items) if (item.group === 'Actions' && !shown.has(item.id)) add(item.group, { item });
  } else {
    const ranked = [];
    for (const item of items) {
      const label = match(indexText(item.label), letters);
      const detail = item.detail ? match(indexText(item.detail), letters) : null;
      const best = label && (!detail || compare(label, detail) <= 0) ? label : detail;
      if (!best && item.body?.includes(query.trim().toLowerCase())) ranked.push({item,prefix:false,score:-100});
      if (best) ranked.push({ item, ...best, labelRanges: label?.ranges, detailRanges: detail?.ranges });
    }
    ranked.sort(compare);
    for (const row of ranked) add(row.item.group, row);
  }
  return [...groups].map(([label, rows]) => ({ label, rows }));
}
