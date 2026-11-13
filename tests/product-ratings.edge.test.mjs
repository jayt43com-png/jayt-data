import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseProductRatings, ratingFields, snapshotRatingFields} from '../lib/product-ratings.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const proof = {sourceUrl: 'https://example.com/source', productUrl: 'https://example.com/product', observedAt: new Date(now).toISOString(), provider: 'fixture'};

test('alias: giá trị trùng nhau và số biên -> giữ số chính xác', () => {
 assert.deepEqual(parseProductRatings({rating_avg: '5', rating_star: 5, review_count: '0', reviewCount: 0}, 'shopee'), {rating_avg: 5, review_count: 0});
});
test('alias: giá trị mâu thuẫn -> chỉ bỏ trường mâu thuẫn', () => {
 assert.deepEqual(parseProductRatings({rating_avg: 4, rating_star: 5, review_count: 2}, 'shopee'), {review_count: 2});
});
test('số lượng: số không nguyên, quá an toàn và chuỗi rút gọn -> bỏ', () => {
 for (const value of [1.5, Number.MAX_SAFE_INTEGER + 1, '1,000', '1k', -1])
  assert.deepEqual(parseProductRatings({review_count: value}, 'tiki'), {});
 assert.deepEqual(parseProductRatings({review_count: Number.MAX_SAFE_INTEGER}, 'tiki'), {review_count: Number.MAX_SAFE_INTEGER});
});
test('dữ liệu thiếu và nền tảng lạ -> không tự điền', () => {
 for (const row of [null, {}, [], {seller_rating: 5}, {rating_avg: ' '}]) assert.deepEqual(parseProductRatings(row, 'tiki'), {});
 assert.deepEqual(parseProductRatings({rating_avg: 5}, 'unknown'), {});
});
test('bằng chứng: nguồn và thời gian đầy đủ -> gắn từng giá trị', () => {
 const result = ratingFields({rating_avg: 0, review_count: 0, is_freeship: false}, 'tiki', proof);
 assert.equal(result.fieldEvidence.rating_avg.value, 0);
 assert.equal(result.fieldEvidence.reviewCount.source_url, proof.sourceUrl);
 assert.equal(result.fieldEvidence.freeship.observed_at, proof.observedAt);
 assert.equal(result.freeship, false);
});
test('bằng chứng: thiếu nguồn hoặc thời gian có múi giờ -> bỏ toàn bộ', () => {
 for (const change of [{sourceUrl: ''}, {productUrl: 'http://example.com'}, {observedAt: '2026-11-07T03:00:00'}])
  assert.deepEqual(ratingFields({rating_avg: 5}, 'tiki', {...proof, ...change}), {});
});
test('giao hàng: cờ trùng, mâu thuẫn và sai kiểu -> chỉ giữ cờ rõ ràng', () => {
 assert.equal(ratingFields({freeship: true, free_shipping: 'true'}, 'tiki', proof).freeship, true);
 for (const row of [{freeship: true, free_shipping: false}, {freeship: 1}, {freeship: 'yes'}])
  assert.deepEqual(ratingFields(row, 'tiki', proof), {});
});
test('snapshot: bằng chứng sát 72 giờ còn hiệu lực, đúng 72 giờ bị bỏ', async () => {
 const row = (await snapshotSample()).catalog.records[0];
 const productUrl = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
 const withAge = age => {
  const fields = ratingFields({rating_avg: 4, review_count: 2}, row.platform, {sourceUrl: productUrl, productUrl, observedAt: new Date(now - age).toISOString(), provider: 'fixture'});
  return {...row, ...fields, fieldEvidence: {...row.fieldEvidence, ...fields.fieldEvidence}};
 };
 assert.equal(snapshotRatingFields(withAge(72 * 3600000 - 1), '/go/fixture', {now}).rating_avg, 4);
 assert.deepEqual(snapshotRatingFields(withAge(72 * 3600000), '/go/fixture', {now}), {});
 assert.deepEqual(snapshotRatingFields(withAge(-1), '/go/fixture', {now}), {});
 assert.deepEqual(snapshotRatingFields(withAge(0), '', {now}), {});
 const changed = withAge(0); changed.fieldEvidence.rating_avg.value = 3;
 assert.deepEqual(snapshotRatingFields(changed, '/go/fixture', {now}), {});
});
