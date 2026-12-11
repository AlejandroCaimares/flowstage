import assert from 'node:assert/strict';
import test from 'node:test';
import { addAnnotations, checkBoard, serializeBoard } from '../host/board-core.js';
import { imageSize, isAssetPath, resizeAnnotation } from '../host/annotation-core.js';

const board = (items) => ({ version: 1, pages: [{ id: 'main', name: 'Board', items }] });
const position = { x: 10, y: -30 };
const sticky = { id: 'st-1', type: 'sticky', ...position, w: 240, h: 240, color: 'yellow', text: '**Copy**', author: 'Reviewer' };
const text = { id: 'txt-1', type: 'text', ...position, w: 320, size: 'xl', text: '`Copy`', color: 'pink' };
const image = { id: 'img-1', type: 'image', ...position, w: 800, h: 400, src: 'flowstage-assets/0123456789abcdef.jpeg', alt: 'Order screen' };

test('annotations validate and serialize with stable field order', () => {
  const model = board([sticky, text, image]);
  assert.deepEqual(checkBoard(model, []), { errs: [], warns: [] });
  assert.deepEqual(JSON.parse(serializeBoard(model)), model);
  assert.match(serializeBoard(model), /"type":"text","x":10,"y":-30,"w":320,"text":"`Copy`","size":"xl","color":"pink"/);
  assert.deepEqual(checkBoard(board([{ ...sticky, text: undefined, author: undefined, color: undefined }]), []).errs, []);
});

test('validator rejects bad annotation sizes, palette entries, paths and alt text', () => {
  const invalid = board([
    { ...sticky, color: '#ffee11', w: 0, author: 5 },
    { ...text, size: 'xxl', h: 30, text: undefined, color: 'cyan' },
    { ...image, src: '../../photo.svg', h: 2.5, alt: null },
  ]);
  const issues = checkBoard(invalid, []).errs;
  assert.deepEqual(issues.map((message) => message.match(/items\[(\d)\]\.([a-z]+)/).slice(1)), [
    ['0', 'author'], ['0', 'color'], ['0', 'w'], ['1', 'color'], ['1', 'text'], ['1', 'size'],
    ['1', 'h'], ['2', 'src'], ['2', 'alt'], ['2', 'h'],
  ]);
  for (const src of [image.src + '\n', image.src + '?a', '/' + image.src, image.src.replace('jpeg', 'html'), 'https://example.org/' + image.src]) {
    assert.equal(isAssetPath(src), false);
  }
});

test('new annotations join the top section containing their centre with IDs unique across pages', () => {
  const large = { id: 'sec-large', type: 'section', x: 0, y: -50, w: 1000, h: 600 };
  const near = { ...large, id: 'sec-near', w: 200, h: 150 };
  const model = board([large, near]);
  model.pages.push({ id: 'other', name: 'Other', items: [{ ...text, id: 'txt-new' }] });
  const { id, ...draft } = text;
  const result = addAnnotations(model, [draft], [{ h: 60 }]);
  assert.deepEqual(result.ids, ['txt-new-2']);
  assert.equal(result.board.pages[0].items.at(-1).parent, near.id);
  assert.equal(result.board.pages[1], model.pages[1]);
});

test('image sizes cap the long side and preserve nonzero dimensions', () => {
  assert.deepEqual(imageSize(1600, 800), { w: 800, h: 400 });
  assert.deepEqual(imageSize(1, 4000), { w: 1, h: 800 });
  assert.deepEqual(imageSize(40, 60), { w: 40, h: 60 });
});

test('resizing stickies preserves aspect and resizing text changes width only', () => {
  assert.deepEqual(resizeAnnotation(sticky, 'nw', -100, -30), { x: -90, y: -130, w: 340, h: 340 });
  assert.deepEqual(resizeAnnotation(sticky, 'e', 20, 0), { x: 10, y: -40, w: 260, h: 260 });
  assert.deepEqual(resizeAnnotation({ ...sticky, h: 120 }, 'se', 120, 0), { x: 10, y: -30, w: 360, h: 180 });
  assert.deepEqual(resizeAnnotation(text, 'w', 1000, 0), { x: 266, w: 64 });
});
