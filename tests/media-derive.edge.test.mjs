import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {deriveMedia} from '../lib/media-derive.mjs';

const image = (extra = {}) => ({aiGenerated: false,
 derivatives: {'1x': '/fixture-1.webp', '2x': '/fixture-2.webp'}, ...extra});
const venue = focal => ({kind: 'venue', image: image({focal})});
const checkBoundary = derive => assert.deepEqual(derive(venue({x: 0, y: 1})).focal, {x: 0, y: 1});

test('deriveMedia: empty and null inputs -> product fallback', () => {
 for (const input of [undefined, null, {}, '', 0, -1, Number.MAX_VALUE]) {
  const result = deriveMedia(input);
  assert.equal(result.ratio, '1:1');
  assert.equal(result.src, null);
  assert.equal(result.fallback.text, 'J');
  assert.equal(result.fallback.active, true);
 }
});

test('deriveMedia: valid image pair -> exact sources', () => {
 const result = deriveMedia({image: image(), title: 'Đèn'});
 assert.equal(result.src, '/fixture-1.webp');
 assert.equal(result.srcset, '/fixture-1.webp 1x, /fixture-2.webp 2x');
 assert.equal(result.fallback.active, false);
});

test('deriveMedia: invalid image and unsafe URL -> fallback', () => {
 for (const bad of [image({aiGenerated: true}), image({derivatives: {'1x': 'http://bad/a.webp', '2x': '/b.webp'}}),
  image({derivatives: {'1x': '/same.webp', '2x': '/same.webp'}}), [], null]) {
  const result = deriveMedia({image: bad});
  assert.equal(result.src, null);
  assert.equal(result.srcset, '');
  assert.equal(result.fallback.active, true);
 }
});

test('deriveMedia: focal endpoints -> accepted exactly', () => {
 checkBoundary(deriveMedia);
 assert.deepEqual(deriveMedia(venue({x: 1, y: 0})).focal, {x: 1, y: 0});
});

test('deriveMedia: invalid focal values -> centered fallback', () => {
 for (const value of [-1, Number.MAX_VALUE, null, '', NaN, Infinity]) {
  assert.deepEqual(deriveMedia(venue({x: value, y: 0})).focal, {x: .5, y: .5});
  assert.deepEqual(deriveMedia(venue({x: 0, y: value})).focal, {x: .5, y: .5});
 }
});

test('deriveMedia: boundary mutation -> contract detects changed operator', async () => {
 const source = await readFile(new URL('../lib/media-derive.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('value >= 0 && value <= 1', 'value > 0 && value <= 1');
 assert.notEqual(mutated, source);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => checkBoundary(copy.deriveMedia), assert.AssertionError);
});

test('deriveMedia: logo URL valid or invalid -> exact source or fallback', () => {
 const valid = deriveMedia({kind: 'logo', platform: 'JayT', image: {aiGenerated: false, url: '/logo.svg'}});
 assert.equal(valid.src, '/logo.svg');
 assert.equal(valid.fallback.active, false);
 for (const url of ['', null, 0, -1, Number.MAX_VALUE, '//example.com/logo.svg', '/logo.webp']) {
  const result = deriveMedia({kind: 'logo', image: {aiGenerated: false, url}});
  assert.equal(result.src, null);
  assert.equal(result.fallback.active, true);
 }
});
