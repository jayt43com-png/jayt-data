import assert from 'node:assert/strict';
import {test} from 'node:test';
import {marketplaceDeals, dealCard, DEAL_TTL} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const row = () => sampleDeal(101, 'Sạc dự phòng', 'Phụ kiện');
const run = rows => marketplaceDeals({fixtureOnly: true, records: rows}, {now});
const rejected = (item, reason) => {
 const result = run([item]);
 assert.deepEqual(result.records, []);
 assert.equal(result.held[0].reason, reason);
};

test('giảm giá: đúng 20 phần trăm -> nhận giá và đường mua affiliate', () => {
 const result = run([row()]);
 assert.equal(result.records[0].price_vnd, 80000);
 assert.equal(result.records[0].listing_price_vnd, 100000);
 assert.deepEqual(result.held, []);
 const card = dealCard(result.records[0]);
 assert.equal(card.source_url, card.go_path);
 assert.equal(card.affiliate_url, undefined);
});

test('giảm giá: thiếu giá, bằng không và dưới ngưỡng -> giữ lại', () => {
 for (const price of [undefined, 0, 80001, '1.5', Number.MAX_SAFE_INTEGER + 1]) {
  const item = row(); item.price_vnd = price;
  rejected(item, 'DISCOUNT_BELOW_20');
 }
});

test('nguồn giá: thiếu nhà cung cấp hoặc hết hạn đúng 72 giờ -> giữ lại', () => {
 const missing = row(); delete missing.priceSource.provider;
 rejected(missing, 'PRICE_PROVENANCE_REQUIRED');
 for (const delta of [DEAL_TTL, DEAL_TTL + 1]) {
  const item = row(); item.source_updated_at = new Date(now - delta).toISOString();
  rejected(item, 'PRICE_SOURCE_STALE_OR_MISSING');
 }
 const fresh = row(); fresh.source_updated_at = new Date(now - DEAL_TTL + 1).toISOString();
 assert.equal(run([fresh]).records[0].expires_at, new Date(now + 1).toISOString());
});

test('hạn và nguồn: hết hạn đúng thời điểm hoặc link sai -> giữ lại', () => {
 const expired = row(); expired.expires_at = new Date(now).toISOString();
 rejected(expired, 'DEAL_EXPIRED');
 const badSource = row(); badSource.source_url = 'https://example.invalid/item';
 rejected(badSource, 'MARKETPLACE_SOURCE_INVALID');
 const rawLink = row(); rawLink.affiliate_url = rawLink.source_url;
 assert.equal(run([rawLink]).records.length, 0);
});

test('trùng lặp: trùng id hoặc URL -> chỉ nhận bản đầu', () => {
 const first = row();
 const sameId = {...row(), source_url: 'https://shopee.vn/product/1/102'};
 const sameUrl = {...row(), id: 'other-id'};
 for (const duplicate of [sameId, sameUrl]) {
  const result = run([first, duplicate]);
  assert.equal(result.records[0].id, first.id);
  assert.equal(result.records.length, 1);
  assert.equal(result.held[0].reason, 'DUPLICATE_DEAL');
 }
});

test('đầu vào: mảng rỗng, sai kiểu và nhiều bản lỗi -> xử lý bản hợp lệ cuối', () => {
 assert.deepEqual(run([]), {records: [], held: [], total: 0});
 assert.equal(marketplaceDeals({records: 'bad'}, {now}).held[0].reason, 'MARKETPLACE_FEED_INVALID');
 const invalid = Array.from({length: 25}, () => ({...row(), price_vnd: 0}));
 const result = run([...invalid, row()]);
 assert.equal(result.held.length, invalid.length);
 assert.equal(result.records[0].price_vnd, 80000);
 assert.equal(result.total, invalid.length + 1);
});
