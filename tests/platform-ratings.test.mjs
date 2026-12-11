// 12/12 M4 (TĐH CT-02): sao CellphoneS từ JSON-LD trang món tới thẻ snapshot đúng luật bằng chứng; không số thật thì không có sao.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPlatformRating} from '../lib/platform-ratings.mjs';
import {snapshotRatingFields} from '../lib/product-ratings.mjs';

const NOW = Date.UTC(2026, 11, 12, 3, 0, 0);
const iso = (ms) => new Date(ms).toISOString();
const url = 'https://cellphones.com.vn/tai-nghe-havit-h100d.html';
const file = (over = {}) => ({provider: 'CELLPHONES_PDP_JSONLD', ratings: {'cellphones:cellphones.com.vn:123': {rating_avg: 4.8, review_count: 132, sourceUrl: url, observedAt: iso(NOW - 3600000), ...over}}});
const row = {id: 'cellphones.com.vn:123', platform: 'cellphones', name: 'Tai nghe', product_url: url};

test('có số thật của sàn, đọc < 72 giờ: gắn sao kèm fieldEvidence', () => {
  const r = withPlatformRating(row, file(), NOW);
  assert.equal(r.rating_avg, 4.8); assert.equal(r.review_count, 132);
  assert.equal(r.fieldEvidence.rating_avg.value, 4.8);
  assert.equal(r.fieldEvidence.review_count.source_url, url);
  assert.equal(r.marketplaceEvidence.provider, 'CELLPHONES_PDP_JSONLD');
});

test('snapshotRatingFields ra marketplaceEvidence đúng món khi bản ghi AVAILABLE', () => {
  const aff = 'https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url=' + encodeURIComponent(url);
  const r = withPlatformRating({...row, status: 'AVAILABLE', aff_link: aff, affiliate_url: aff}, file(), NOW);
  const s = snapshotRatingFields(r, '/go/abc', {now: NOW});
  assert.ok(s.marketplaceEvidence, 'phải có marketplaceEvidence');
  assert.equal(s.marketplaceEvidence.productId, 'cellphones:cellphones.com.vn:123');
  assert.deepEqual(s.marketplaceEvidence.rating, {value: 4.8, max: 5, count: 132});
  assert.equal(s.rating, 4.8); assert.equal(s.rating_count, 132);
  assert.equal(s.ratingSource.goPath, '/go/abc');
});

test('không số thật / quá 72 giờ / số hỏng / link lạ / sàn khác: giữ nguyên, không sao', () => {
  assert.equal(withPlatformRating(row, null, NOW), row);
  assert.equal(withPlatformRating(row, file({observedAt: iso(NOW - 73 * 3600000)}), NOW), row);
  assert.equal(withPlatformRating(row, file({observedAt: iso(NOW + 60000)}), NOW), row);
  assert.equal(withPlatformRating(row, file({rating_avg: 5.5}), NOW), row);
  assert.equal(withPlatformRating(row, file({review_count: 0}), NOW), row);
  assert.equal(withPlatformRating(row, file({sourceUrl: 'https://evil.example/x.html'}), NOW), row);
  const sp = {...row, platform: 'shopee'};
  assert.equal(withPlatformRating(sp, file(), NOW), sp);
  assert.equal(withPlatformRating({...row, id: 'cellphones.com.vn:999'}, file(), NOW).rating_avg, undefined);
});
