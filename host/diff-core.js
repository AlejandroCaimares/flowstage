// The browser and CLI compare the same capture pixels, including alpha.
export const DIFF_TOLERANCE = 16;

function regions(mask, width) {
  const boxes = [];
  const pending = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    mask[i] = 0;
    pending.push(i);
    let left = i % width, right = left;
    let top = Math.floor(i / width), bottom = top;
    while (pending.length) {
      const index = pending.pop();
      const x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      // Eight neighbours keep diagonally touching edges in one region.
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const col = x + dx;
          const next = row + col;
          if (col < 0 || col >= width || !mask[next]) continue;
          mask[next] = 0;
          pending.push(next);
        }
      }
    }
    boxes.push({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
  }
  return boxes;
}

export function diffPixels(before, after, width, height) {
  const totalPixels = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      before.length !== totalPixels * 4 || after.length !== before.length) {
    throw new Error('Diff pictures must have the same, positive dimensions.');
  }
  const highlight = new Uint8ClampedArray(before.length);
  const mask = new Uint8Array(totalPixels);
  let changedPixels = 0;
  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const changed = Math.abs(before[p] - after[p]) > DIFF_TOLERANCE ||
      Math.abs(before[p + 1] - after[p + 1]) > DIFF_TOLERANCE ||
      Math.abs(before[p + 2] - after[p + 2]) > DIFF_TOLERANCE ||
      Math.abs(before[p + 3] - after[p + 3]) > DIFF_TOLERANCE;
    if (changed) {
      mask[i] = 1;
      changedPixels++;
    }
    highlight[p] = changed ? 218 + before[p] * 0.14 : before[p] * 0.48;
    highlight[p + 1] = changed ? before[p + 1] * 0.14 : before[p + 1] * 0.48;
    highlight[p + 2] = changed ? 175 + before[p + 2] * 0.14 : before[p + 2] * 0.48;
    highlight[p + 3] = changed ? 255 : before[p + 3];
  }
  return { highlight, changedPixels, totalPixels, percentChanged: changedPixels / totalPixels * 100, boxes: regions(mask, width) };
}

export function formatDiffPercent(percent) {
  return percent > 0 && percent < 0.01 ? '<0.01%' : percent.toFixed(2) + '%';
}
