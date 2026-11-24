import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizePlatformRating} from '../lib/platform-rating-normalizer.mjs';

const proof = {source: 'fixture', observed_at: '2026-11-21T03:00:00Z'};
const row = (fields = {}) => ({platform: 'shopee', ...proof, rating_star: 4.76, review_count: 42, ...fields});
const expected = (fields = {}) => ({rating_star: 4.8, review_count: 42, rating_scope: 'toan-san-pham', rating_source: {...proof}, ...fields});
const platforms = ['shopee', 'tiktokshop', 'cellphones', 'lazada', 'tiki'];

for (const [platform, fields] of [
 ['shopee', {item_rating: {rating_star: '4.76'}, rating_count: '42'}],
 ['tiktokshop', {product_rating: '4.76', review_count_total: '42'}],
 ['cellphones', {aggregateRating: {ratingValue: '4.76', reviewCount: '42'}}],
 ['lazada', {ratingAverage: '4.76', reviewCount: '42'}],
 ['tiki', {rating_average: '4.76', review_count: '42'}]
]) {
 test(`${platform}: deal và ứng viên lịch sử có nguồn -> cùng giá trị chuẩn`, () => {
  for (const identity of [{id: 'deal', merchant: platform}, {item_id: 'history', platform}]) {
   assert.deepEqual(normalizePlatformRating({...identity, ...proof, ...fields}), expected());
  }
 });
 test(`${platform}: chỉ số shop và lượt bán -> không bịa đánh giá sản phẩm`, () => {
  assert.deepEqual(normalizePlatformRating({platform, ...proof, seller_rating: 5, shop_rating: 5, sold_count: 999}), {});
 });
}

test('rating_star: thiếu sao -> chỉ giữ lượt đánh giá có nguồn', () => {
 const result = expected(); delete result.rating_star;
 assert.deepEqual(normalizePlatformRating(row({rating_star: undefined})), result);
});
test('rating_star: số sai, số không và vượt 5 -> bỏ sao độc lập', () => {
 for (const value of [0, -1, 5.001, NaN, Infinity, true, [], {}, '4,8', '4.8 sao', '1e0', ' ']) {
  const result = normalizePlatformRating(row({rating_star: value}));
  assert.equal(Object.hasOwn(result, 'rating_star'), false);
  assert.equal(result.review_count, 42);
 }
});
test('rating_star: biên làm tròn -> một chữ số và không xuất 0', () => {
 for (const [value, rounded] of [[5, 5], [4.95, 5], [4.85, 4.9], [4.74, 4.7], [0.05, 0.1], [0.049, undefined]])
  assert.equal(normalizePlatformRating(row({rating_star: value})).rating_star, rounded);
});
test('review_count: thiếu lượt -> chỉ giữ sao có nguồn', () => {
 const result = expected(); delete result.review_count;
 assert.deepEqual(normalizePlatformRating(row({review_count: null})), result);
});
test('review_count: số sai, số không, chuỗi rút gọn -> không đổi thành lượt thật', () => {
 for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, true, [], {}, '1,000', '1.000', '1k', '1.2k', ' ']) {
  const result = normalizePlatformRating(row({review_count: value}));
  assert.equal(Object.hasOwn(result, 'review_count'), false);
  assert.equal(result.rating_star, 4.8);
 }
});
test('review_count: biên nguyên dương và chuỗi số -> giữ đúng số', () => {
 for (const [value, count] of [[1, 1], [' 42 ', 42], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]])
  assert.equal(normalizePlatformRating(row({review_count: value})).review_count, count);
});
test('alias: giá trị bằng nhau -> giữ; mâu thuẫn trước làm tròn -> bỏ trường đó', () => {
 assert.deepEqual(normalizePlatformRating(row({rating_avg: '4.76', reviewCount: '42'})), expected());
 const stars = normalizePlatformRating(row({rating_avg: 4.77}));
 assert.equal(Object.hasOwn(stars, 'rating_star'), false); assert.equal(stars.review_count, 42);
 const counts = normalizePlatformRating(row({reviewCount: 43}));
 assert.equal(Object.hasOwn(counts, 'review_count'), false); assert.equal(counts.rating_star, 4.8);
});
test('rating_scope: shop ghi rõ -> giữ phạm vi shop và không mượn chỉ số sản phẩm', () => {
 assert.deepEqual(normalizePlatformRating(row({rating_scope: 'shop'})), expected({rating_scope: 'shop'}));
 assert.deepEqual(normalizePlatformRating({...proof, platform: 'shopee', rating_scope: 'shop', item_rating: {rating_star: 5}, rating_count: 42}), {});
});
test('rating_scope: thiếu -> sản phẩm; sai hoặc null -> bỏ toàn bộ', () => {
 assert.equal(normalizePlatformRating(row()).rating_scope, 'toan-san-pham');
 for (const scope of [null, '', 'seller', 'product', [], {}])
  assert.deepEqual(normalizePlatformRating(row({rating_scope: scope})), {});
});
test('rating_source: nguồn riêng đủ giờ -> giữ đúng nguồn riêng', () => {
 const rating_source = {source: 'fixture đánh giá riêng', observed_at: '2026-11-20T10:00:00+07:00'};
 assert.deepEqual(normalizePlatformRating(row({rating_source})), expected({rating_source}));
 assert.deepEqual(normalizePlatformRating(row({rating_source: 'fixture khác'})), expected({rating_source: {...proof, source: 'fixture khác'}}));
});
test('rating_source: thiếu nguồn hoặc giờ -> không bù từ cấp khác', () => {
 for (const fields of [{source: undefined}, {source: ''}, {source: {}}, {observed_at: undefined},
  {rating_source: null}, {rating_source: {}}, {rating_source: {source: 'fixture'}},
  {rating_source: {observed_at: proof.observed_at}}, {rating_source: []}])
  assert.deepEqual(normalizePlatformRating(row(fields)), {});
});
test('rating_source: giờ sai hoặc thiếu múi giờ -> bỏ; mốc epoch hợp lệ -> giữ', () => {
 for (const observed_at of ['', 'yesterday', 0, '2026-11-21', '2026-11-21T03:00:00', '2026-13-01T00:00:00Z'])
  assert.deepEqual(normalizePlatformRating(row({observed_at})), {});
 assert.equal(normalizePlatformRating(row({observed_at: '1970-01-01T00:00:00Z'})).rating_source.observed_at, '1970-01-01T00:00:00Z');
});

test('rating_source: ngày không tồn tại -> bỏ dù Date.parse tự chuyển sang tháng sau', () => {
 for (const platform of platforms) for (const observed_at of [
  '2026-02-29T03:00:00Z', '2026-02-30T03:00:00+07:00',
  '2024-02-30T03:00:00Z', '2026-04-31T03:00:00Z', '1900-02-29T03:00:00Z'
 ]) {
  assert.deepEqual(normalizePlatformRating(row({platform, observed_at})), {});
  assert.deepEqual(normalizePlatformRating(row({platform, rating_source: {...proof, observed_at}})), {});
 }
});

test('rating_source: ngày nhuận, cuối tháng và đổi ngày theo múi giờ -> giữ đúng giờ nguồn', () => {
 for (const observed_at of [
  '2024-02-29T23:59:59.999Z', '2000-02-29T00:00:00Z', '0000-02-29T00:00:00Z',
  '2026-04-30T23:59:59Z', '2026-03-01T00:00:00+07:00', '2026-12-31T23:59:59-07:00'
 ]) assert.deepEqual(normalizePlatformRating(row({observed_at})), expected({rating_source: {...proof, observed_at}}));
});
test('đầu vào: rỗng, nền tảng lạ và tên thuộc prototype -> bỏ an toàn', () => {
 for (const input of [null, undefined, [], {}, 42, 'shopee']) assert.deepEqual(normalizePlatformRating(input), {});
 for (const platform of ['unknown', 'constructor', 'toString', '__proto__', null, {}])
  assert.deepEqual(normalizePlatformRating(row({platform})), {});
 assert.equal(normalizePlatformRating(row({platform: 'TikTok Shop'})).rating_star, 4.8);
 assert.equal(normalizePlatformRating(row({platform: 'CellphoneS'})).rating_star, 4.8);
});
test('đầu ra: không sửa bản ghi, không giữ trường ngoài phạm vi và chuẩn hóa lặp không đổi', () => {
 const input = Object.freeze(row({id: 'fixture', rating_source: Object.freeze({...proof})}));
 const result = normalizePlatformRating(input);
 assert.deepEqual(result, expected());
 assert.notEqual(result.rating_source, input.rating_source);
 assert.deepEqual(normalizePlatformRating(result, 'shopee'), result);
 assert.equal(input.rating_star, 4.76);
});
test('biên tải: nhiều dòng lỗi xen kẽ 5 sàn -> không bù số hoặc mất dòng tốt', () => {
 const inputs = Array.from({length: 5000}, (_, index) => row({platform: platforms[index % platforms.length], source: index % 7 ? '' : 'fixture'}));
 const results = inputs.map(input => normalizePlatformRating(input));
 assert.equal(results.filter(result => result.rating_star === 4.8).length, inputs.filter(input => input.source).length);
 for (let index = 0; index < inputs.length; index++)
  assert.deepEqual(results[index], inputs[index].source ? expected() : {});
 assert.deepEqual(Array.from({length: 100}, () => normalizePlatformRating(row({rating_star: 0, review_count: 0}))).filter(result => Object.keys(result).length), []);
});
