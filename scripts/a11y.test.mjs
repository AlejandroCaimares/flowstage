import assert from 'node:assert/strict';
import test from 'node:test';
import { A11Y_RULES, a11yTaskText, effectiveBackground, evaluateA11y, isLarge, over, ratio, summarize } from '../host/a11y-core.js';

const text = (o) => ({ node: 1, name: 't', sample: 'Hello', color: '#000', backgrounds: ['#fff'], opacity: 1, fontSize: 16, fontWeight: 400, ...o });

test('contrast ratio matches WCAG reference values', () => {
  assert.equal(ratio([0, 0, 0], [255, 255, 255]), 21);
  assert.equal(ratio([255, 255, 255], [255, 255, 255]), 1);
  assert.equal(ratio([118, 118, 118], [255, 255, 255]), 4.54); // #767676 is the classic 4.5:1 grey
  assert.deepEqual(over([0, 0, 0, 0.5], [255, 255, 255, 1]), [128, 128, 128, 1]);
});

test('backgrounds composite nearest-first onto white, and an image means unmeasured', () => {
  assert.deepEqual(effectiveBackground(['rgba(0, 0, 0, 0.5)', '#fff']), [128, 128, 128, 1]);
  assert.deepEqual(effectiveBackground([]), [255, 255, 255, 1]);
  assert.equal(effectiveBackground(null), null);
});

test('large text needs 3:1, body text 4.5:1; opacity lowers contrast; disabled is exempt', () => {
  assert.ok(isLarge(24, 400) && isLarge(19, 700) && !isLarge(19, 400));
  const grey = '#949494'; // ~3.03:1 on white
  const f = evaluateA11y({ text: [text({ color: grey }), text({ color: grey, fontSize: 24, node: 2 }), text({ color: grey, disabled: true, node: 3 })] });
  assert.deepEqual(f.map((x) => [x.rule, x.node, x.need]), [['contrast', 1, 4.5]]);
  const faded = evaluateA11y({ text: [text({ opacity: 0.3 })] });
  assert.equal(faded[0].rule, 'contrast');
  assert.equal(evaluateA11y({ text: [text()] }).length, 0);
  const img = evaluateA11y({ text: [text({ backgrounds: null })] });
  assert.equal(img[0].severity, 'warn');
  assert.ok(img[0].unmeasured);
});

test('dark theme: a dark page background comes from the scan, white text passes', () => {
  assert.equal(evaluateA11y({ text: [text({ color: '#fff', backgrounds: ['#111'] })] }).length, 0);
  assert.equal(evaluateA11y({ text: [text({ color: '#333', backgrounds: ['#111'] })] })[0].rule, 'contrast');
});

test('tap targets: under 24 fails, under 44 warns only on touch, inline links are exempt', () => {
  const targets = [{ node: 1, w: 20, h: 40 }, { node: 2, w: 32, h: 32 }, { node: 3, w: 10, h: 10, inline: true }, { node: 4, w: 48, h: 48 }];
  assert.deepEqual(evaluateA11y({ targets }).map((x) => [x.rule, x.node]), [['target-size', 1]]);
  assert.deepEqual(evaluateA11y({ targets }, { touch: true }).map((x) => [x.rule, x.node]), [['target-size', 1], ['target-comfort', 2]]);
});

test('names: unnamed controls and links fail, placeholder-only fields fail with a hint, decorative images pass', () => {
  const names = [
    { node: 1, kind: 'control', label: '' },
    { node: 2, kind: 'link', label: 'Home' },
    { node: 3, kind: 'field', label: '', placeholder: 'Email' },
    { node: 4, kind: 'image', label: null },
    { node: 5, kind: 'image', label: '', decorative: true },
    { node: 6, kind: 'image', label: 'Latte art' },
  ];
  const f = evaluateA11y({ names });
  assert.deepEqual(f.map((x) => [x.rule, x.node]), [['name', 1], ['image-alt', 4], ['label', 3]]);
  assert.match(f.find((x) => x.rule === 'label').message, /placeholder/);
});

test('summary counts and the agent task text name the rule and WCAG reference', () => {
  const f = evaluateA11y({ targets: [{ node: 1, name: 'Close', w: 16, h: 16 }], text: [text({ backgrounds: null })] });
  assert.deepEqual(summarize(f), { fails: 1, warns: 1, total: 2 });
  const task = a11yTaskText('Menu', f, { theme: 'dark' });
  assert.match(task, /“Menu” screen \(dark theme\)/);
  assert.match(task, new RegExp(`Tap target size \\(WCAG ${A11Y_RULES['target-size'].wcag}`));
  assert.match(task, /\[Close\] 16×16 px/);
});
