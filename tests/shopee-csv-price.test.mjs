import test from 'node:test';
import assert from 'node:assert/strict';
import {importShopeeCsv} from '../lib/importers/shopee-csv-importer.mjs';
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';

const now = Date.parse('2026-11-14T05:00:00Z'), obs = '2026-11-14T04:00:00Z';
const URL1 = 'https://shopee.vn/product/125656249/4139541873';
const feedRow = (price, discount, url = URL1) => ({domain: 'shopee.vn', url, name: 'Remote tivi', cate: 'Công nghệ', price, discount, image: 'https://cf.shopee.vn/file/x',
 update_time: '14-11-2026T01:30:22', aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(url)});
const feed = rows => ({success: true, observed_at: obs, data: rows});
const csv = rows => 'item id,shop id,giá niêm yết,giá bán,rating,sold,exported at\n' + rows.join('\n') + '\n';

test('CSV Shopee: giá niêm yết và giá bán đọc thành số nguyên; sale > niêm yết hoặc không phải số -> loại dòng', () => {
 const out = importShopeeCsv(csv(['4139541873,125656249,100000,70000,4.8,120,' + obs, '1,2,50000,60000,,,' + obs, '3,4,abc,100,,,' + obs]), {now});
 assert.equal(out.records.length, 1); assert.equal(out.records[0].listing_price, 100000); assert.equal(out.records[0].sale_price, 70000);
 assert.deepEqual(out.held.map(h => h.reason), ['SHOPEE_CSV_PRICE_INVALID', 'SHOPEE_CSV_PRICE_INVALID']);
});
test('giá bán rác của feed (14đ) + CSV có giá bán thật -> món nhận giá của CSV, nguồn SHOPEE_AFFILIATE_CSV', () => {
 const out = collectShopeeProducts(feed([feedRow(100000, 14)]), {now, csv: [{text: csv(['4139541873,125656249,100000,70000,,,' + obs]), source: 'x.csv'}]});
 assert.equal(out.records.length, 1);
 const r = out.records[0];
 assert.equal(r.observedPrice, 70000); assert.equal(r.listingPrice, 100000); assert.equal(r.priceSource.provider, 'SHOPEE_AFFILIATE_CSV');
 assert.equal(r.discountEvidence.source_kind, 'SHOPEE_AFFILIATE_CSV');
});
test('không có CSV -> giá rác vẫn bị loại; CSV cũ hơn 3 ngày -> không dùng', () => {
 assert.equal(collectShopeeProducts(feed([feedRow(100000, 14)]), {now}).records.length, 0);
 const old = '2026-11-01T00:00:00Z';
 const out = collectShopeeProducts(feed([feedRow(100000, 14)]), {now, csv: [{text: csv(['4139541873,125656249,100000,70000,,,' + old]), source: 'old.csv'}]});
 assert.equal(out.records.length, 0);
});
test('heldCounts: số món bị loại theo lý do mỗi lượt nạp', () => {
 const out = collectShopeeProducts(feed([feedRow(100000, 14), feedRow(100000, 0, 'https://shopee.vn/product/1/2'), feedRow(100000, 70000, 'https://shopee.vn/product/3/4')]), {now});
 assert.equal(out.records.length, 1);
 assert.deepEqual(out.heldCounts, {IMPLAUSIBLE_SALE_PRICE: 1, NO_SALE_PRICE: 1});
});