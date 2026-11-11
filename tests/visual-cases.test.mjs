import test from 'node:test';
import assert from 'node:assert/strict';
import {pickVisual} from '../lib/card-variant.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';
import {cases, mediaCases, now, dailyMaxSavingsVnd} from '../fixtures/visual-cases.mjs';

for (const {name, item, expected} of cases) {
 test(`visual-cases pickVisual: ${name}`, () => {
  assert.equal(pickVisual(structuredClone(item), {now, dailyMaxSavingsVnd}), expected);
 });
}
test('visual-cases: mỗi kiểu thẻ có ít nhất một ca dương và một ca null', () => {
 const got = new Set(cases.map(c => c.expected));
 for (const variant of ['hero', 'card-proof', 'card-coupon', 'card-saving', 'card-expiring', 'card-plain', 'venue-open', 'poster', null]) {
  assert.ok(got.has(variant), `thiếu ca cho ${variant}`);
 }
});
test('visual-cases: không có ngày tối đa tiết kiệm -> không bao giờ hero', () => {
 for (const {item} of cases) assert.notEqual(pickVisual(structuredClone(item), {now}), 'hero');
});
test('visual-cases: pickVisual không sửa đầu vào', () => {
 for (const {item} of cases) { const copy = structuredClone(item); pickVisual(item, {now, dailyMaxSavingsVnd}); assert.deepEqual(item, copy); }
});
for (const {name, item, src, fallback} of mediaCases) {
 test(`visual-cases deriveMedia: ${name}`, () => {
  const media = deriveMedia(structuredClone(item));
  assert.equal(media.src ?? null, src);
  assert.equal(media.fallback.active, fallback);
 });
}
test('visual-cases: fixture đều đánh dấu fixtureOnly, không lọt giá thật', () => {
 assert.ok(cases.every(({item}) => item.fixtureOnly === true));
});