import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const row = () => sampleDeal(301, 'Ly giữ nhiệt', 'Nhà cửa');
const run = rows => marketplaceDeals({records: rows, fixtureOnly: true}, {now});
const raw = () => { const {price_vnd, listing_price_vnd, ...item} = row(); return {...item, price: listing_price_vnd, discount: price_vnd}; };

test('giá: đuôi thập phân bằng không -> nhận đúng giá', () => {
 for (const suffix of ['.0', '.00']) {
  const result = run([{...raw(), price: '100000' + suffix, discount: '80000' + suffix}]);
  assert.equal(result.records[0].price_vnd, 80000);
  assert.equal(result.records[0].listing_price_vnd, 100000);
 }
});
test('giá: thiếu hoặc sai định dạng -> giữ lại', () => {
 for (const discount of [undefined, 0, '0.00', '80000.01', '80000.000']) assert.equal(run([{...raw(), discount}]).held[0]?.reason, 'AT_SALE_PRICE_MISSING');
});
test('tỷ lệ: hai thang đúng ngưỡng -> nhận, sai hoặc thiếu giá -> giữ', () => {
 for (const discount_rate of [0.2, 20, '0.20', '20']) assert.equal(run([{...raw(), discount_rate}]).records[0].price_vnd, 80000);
 assert.equal(run([{...raw(), discount_rate: 22}]).held[0]?.reason, 'DISCOUNT_RATE_MISMATCH');
 assert.equal(run([{...raw(), discount: undefined, discount_rate: 20}]).held[0]?.reason, 'AT_SALE_PRICE_MISSING');
});
test('giá AT: mẫu Shopee tỷ lệ một -> giữ cả lô, vẫn xử lý dòng hợp lệ', () => {
 const rows = Array.from({length: 200}, (_, i) => ({...raw(), id: `bad-${i}`, discount: i < 170 ? 0 : 7 + i % 18, discount_rate: 1}));
 const result = run([...rows, raw()]);
 assert.equal(result.held.length, rows.length);
 assert.ok(result.held.every(item => item.reason === 'AT_SALE_PRICE_MISSING'));
 assert.equal(result.records[0].price_vnd, 80000);
});
test('lọc rác: khách sạn và b độc lập -> giữ, từ bình thường -> nhận', () => {
 for (const title of ['Khách sạn đẹp', 'khach san gia re', 'Món B']) assert.equal(run([{...row(), title}]).held[0]?.reason, 'DEAL_CATEGORY_INVALID');
 assert.equal(run([{...row(), title: 'Bình giữ nhiệt'}]).records[0].price_vnd, 80000);
 assert.equal(run([{...row(), category: ''}]).held[0]?.reason, 'DEAL_CATEGORY_INVALID');
 assert.deepEqual(run([]).records, []);
});
test('đột biến: bỏ chặn giá AT tỷ lệ một -> kiểm thử phát hiện', async () => {
 const url = new URL('../lib/marketplace-deals.mjs', import.meta.url);
 const original = await readFile(url, 'utf8');
 let changed = original.replace(' || Number(row.discount_rate) === 1', '');
 assert.notEqual(changed, original);
 for (const path of ['../config/campaign-permissions.json', './data-window.mjs', './fixture-http.mjs', './importers/shopee-csv-importer.mjs', '../src/discovery.js', './truth-and-affiliate-guard.mjs']) changed = changed.replace(path, new URL(path, url).href);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.notEqual(mutant.marketplaceDeals({records: [{...raw(), discount: 7, discount_rate: 1}], fixtureOnly: true}, {now}).held[0]?.reason, 'AT_SALE_PRICE_MISSING');
});
