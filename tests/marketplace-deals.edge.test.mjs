import assert from 'node:assert/strict';
import {test} from 'node:test';
import {marketplaceSource, marketplaceDeals, dealCard, DEAL_TTL} from '../lib/marketplace-deals.mjs';
import {sampleNow as now, sampleDeal} from '../fixtures/coffee-cross-sell.sample.mjs';

const row = () => sampleDeal(301, 'Ly giữ nhiệt', 'Nhà cửa');
const run = rows => marketplaceDeals({records: rows, fixtureOnly: true}, {now});

test('nguồn: URL sàn và đích affiliate -> xác định cùng sàn', () => {
 const item = row();
 assert.equal(marketplaceSource(item).source.href, item.source_url);
 assert.equal(marketplaceSource(item).merchant, 'shopee');
 const {source_url, ...affiliateOnly} = item;
 assert.equal(marketplaceSource(affiliateOnly).source.href, source_url);
 assert.equal(marketplaceSource(affiliateOnly).merchant, 'shopee');
});
test('nguồn: HTTP hoặc miền lạ -> không xác định sàn', () => {
 assert.equal(marketplaceSource({...row(), source_url: 'http://shopee.vn/x'}).merchant, undefined);
 assert.equal(marketplaceSource({...row(), source_url: 'https://example.invalid/x'}).merchant, undefined);
 assert.equal(marketplaceSource({}).merchant, undefined);
});
test('deal: giá đúng ngưỡng -> nhận; thiếu và vượt ngưỡng -> giữ lại', () => {
 const item = row();
 assert.equal(run([item]).records[0].price_vnd, item.price_vnd);
 for (const price of [0, 80001, null]) {
  const result = run([{...item, price_vnd: price}]);
  assert.equal(result.records.length, 0);
  assert.equal(result.held[0].reason, 'DISCOUNT_BELOW_20');
 }
});
test('deal: ranh giới 72 giờ và hết hạn -> giữ lại đúng lúc', () => {
 const item = row();
 const updated = t => ({...item, source_updated_at: new Date(t).toISOString(), priceSource: {...item.priceSource, source_updated_at: new Date(t).toISOString()}});
 assert.equal(run([updated(now - DEAL_TTL + 1)]).records.length, 1);
 assert.equal(run([updated(now - DEAL_TTL)]).held[0].reason, 'PRICE_SOURCE_STALE_OR_MISSING');
 assert.equal(run([{...item, expires_at: new Date(now).toISOString()}]).held[0].reason, 'DEAL_EXPIRED');
});
test('deal: trùng và nhiều dòng lỗi -> giữ dòng hợp lệ, không dừng xử lý', () => {
 const item = row(), other = row();
 other.id = 'other';
 const bad = Array.from({length: 20}, (_, i) => ({...item, id: 'bad-' + i, price_vnd: 0}));
 const result = run([...bad, item, other]);
 assert.equal(result.records.length, 1);
 assert.equal(result.records[0].id, item.id);
 assert.equal(result.held.filter(x => x.reason === 'DISCOUNT_BELOW_20').length, bad.length);
 assert.equal(result.held.at(-1).reason, 'DUPLICATE_DEAL');
 assert.deepEqual(marketplaceDeals({records: {}}, {now}).held, [{reason: 'MARKETPLACE_FEED_INVALID'}]);
 assert.deepEqual(run([]), {records: [], held: [], total: 0});
});
test('thẻ: đường nguồn công khai đi qua go và không lộ affiliate', () => {
 const record = run([row()]).records[0], card = dealCard(record);
 assert.equal(card.source_url, record.go_path);
 assert.equal(card.go_path, record.go_path);
 assert.equal(card.price_vnd, record.price_vnd);
 assert.equal(Object.hasOwn(card, 'affiliate_url'), false);
});
test('thẻ: giữ giá trị biên và không tự tạo trường nguồn nội bộ', () => {
 const card = dealCard({id: 'x', price_vnd: 0, go_path: '/go/discovery?id=x', affiliate_url: 'secret'});
 assert.equal(card.id, 'x');
 assert.equal(card.price_vnd, 0);
 assert.equal(card.source_url, '/go/discovery?id=x');
 assert.equal(Object.hasOwn(card, 'affiliate_url'), false);
});

test('deal: thiếu nhà cung cấp và sai tỷ lệ -> giữ lại, tỷ lệ đúng -> nhận', () => {
 const item = row();
 assert.equal(run([{...item, discount_rate: 20}]).records[0].price_vnd, item.price_vnd);
 assert.equal(run([{...item, discount_rate: 22}]).held[0].reason, 'DISCOUNT_RATE_MISMATCH');
 const missing = {...item, priceSource: {...item.priceSource, provider: undefined}};
 assert.equal(run([missing]).held[0].reason, 'PRICE_PROVENANCE_REQUIRED');
});
test('deal: mã trùng và nguồn trùng -> giữ lại từng dòng sau', () => {
 const item = row();
 const duplicateId = {...item, source_url: 'https://shopee.vn/other'};
 const duplicateSource = {...item, id: 'other'};
 const result = run([item, duplicateId, duplicateSource]);
 assert.equal(result.records[0].id, item.id);
 assert.deepEqual(result.held.map(x => x.reason), ['DUPLICATE_DEAL', 'DUPLICATE_DEAL']);
});

{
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
}
