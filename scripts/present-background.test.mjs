import assert from 'node:assert/strict';
import test from 'node:test';
import { backgroundCss, backgroundSample, backgroundTextColor, checkPresent, parseBackground, presentBackground, PRESENT_BACKGROUNDS } from '../host/present-background-core.js';
import { videoOptions } from '../bin/video.mjs';

test('parses presets and expands accepted hex without accepting arbitrary CSS', () => {
  for (const name of Object.keys(PRESENT_BACKGROUNDS)) assert.equal(parseBackground(name.toUpperCase()), name);
  assert.equal(parseBackground('#AbC'), '#aabbcc');
  assert.equal(parseBackground('#F0A123'), '#f0a123');
  assert.equal(parseBackground('F0A123', { bareHex: true }), '#f0a123');
  assert.equal(parseBackground('F0A123'), null);
  for (const value of ['blue-ish', '#12', '#abcd', '#12345678', 'url(bad)', 'rgb(0,0,0)', true, null]) {
    assert.equal(parseBackground(value), null);
  }
});

test('manifest validation accepts only legal optional present fields', () => {
  assert.deepEqual(checkPresent(undefined), []);
  assert.deepEqual(checkPresent({}), []);
  assert.deepEqual(checkPresent({ background: '#fee' }), []);
  assert.deepEqual(checkPresent({ background: 'lagoon' }), []);
  assert.match(checkPresent({ background: 'blue-ish' })[0], /present\.background/);
  assert.match(checkPresent({ background: 'fee' })[0], /hex color/);
  assert.match(checkPresent(['light'])[0], /must be an object/);
});

test('link, browser and project settings resolve in order and Brand stays dynamic', () => {
  assert.equal(presentBackground({}).value, 'dark');
  assert.deepEqual(presentBackground({ project: '#fad' }), { choice: 'brand', value: '#ffaadd', brand: '#ffaadd' });
  assert.deepEqual(presentBackground({ project: '#fad', brand: '#ef2' }), { choice: '#ffaadd', value: '#ffaadd', brand: '#eeff22' });
  // A preset project default leaves Brand as the brand tweak's colour.
  assert.deepEqual(presentBackground({ project: 'mist', preferred: 'brand', brand: '#23d' }), { choice: 'brand', value: '#2233dd', brand: '#2233dd' });
  assert.equal(presentBackground({ project: 'mist' }).brand, null);
  assert.equal(presentBackground({ project: 'mist', preferred: 'gray' }).value, 'gray');
  assert.equal(presentBackground({ project: 'mist', preferred: 'gray', link: 'abc' }).value, '#aabbcc');
  assert.equal(presentBackground({ preferred: 'brand', brand: '#ef2' }).value, '#eeff22');
  assert.equal(presentBackground({ preferred: 'brand' }).value, 'dark');
  assert.equal(presentBackground({ preferred: 'gray', link: 'invalid' }).value, 'gray');
});

test('title-card text follows relative luminance across solids and gradient presets', () => {
  for (const value of ['light', 'dawn', 'mist', '#ffdc37', '#777']) assert.equal(backgroundTextColor(value), '#000000', value);
  for (const value of ['dark', 'gray', 'dusk', 'lagoon', '#d00', '#666']) assert.equal(backgroundTextColor(value), '#ffffff', value);
  assert.equal(backgroundCss('mist'), 'var(--present-bg-mist)');
  assert.equal(backgroundCss('#abc'), '#aabbcc');
  assert.equal(backgroundSample('dawn'), PRESENT_BACKGROUNDS.dawn);
});

test('video accepts the same presets and hex spelling as Present links', () => {
  const option = (background) => videoOptions({ _: ['video', 'order-latte'], background }).background;
  assert.equal(option(undefined), null);
  assert.equal(option('light'), 'light');
  assert.equal(option('aB8'), '#aabb88');
  assert.throws(() => option('blue-ish'), /--background must be/);
});
