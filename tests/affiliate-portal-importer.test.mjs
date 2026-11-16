import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {importAffiliatePortal} from '../lib/importers/affiliate-portal-importer.mjs';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';
const observed_at = new Date(now - 1000).toISOString();
const opts = {platform: 'shopee', source: 'fixture', now, format: 'json'};
const row = () => ({...sampleDeal(301, 'Bình giữ nhiệt', 'Nhà cửa'), observed_at, price_vnd: '80000', listing_price_vnd: '100000', in_stock: true});
const run = rows => importAffiliatePortal(rows, opts);
test('giá và nguồn: đủ bằng chứng -> đi qua marketplaceDeals', () => {
 const out = run([row()]);
 assert.equal(out.records[0].price_vnd, 80000);
 assert.equal(out.records[0].listing_price_vnd, 100000);
 assert.equal(out.records[0].priceSource.provider, 'affiliate_portal_export');
 const result = marketplaceDeals({...out, fixtureOnly: true}, {now});
 assert.equal(result.records[0]?.price_vnd, 80000, JSON.stringify(result.held));
});
test('giá và nguồn: thiếu giá hoặc giờ -> giữ lại', () => {
 const a = row(); delete a.price_vnd; const b = {...row(), observed_at: ''};
 assert.deepEqual(run([a, b]).held.map(x => x.reason), ['PORTAL_PRICE_INVALID', 'PORTAL_TIME_INVALID']);
});
test('giá và nguồn: giá không hợp lệ hoặc vượt niêm yết -> giữ lại', () => {
 for (const value of [0, -1, '12.3', '100001']) assert.equal(run([{...row(), price_vnd: value}]).held[0].reason, 'PORTAL_PRICE_INVALID');
 assert.equal(run([{...row(), listing_price_vnd: undefined}]).records[0].listing_price_vnd, undefined);
});
test('giá và nguồn: nhiều dòng lỗi và mảng rỗng -> không chặn dòng tốt', () => {
 const out = run([...Array.from({length: 100}, () => ({...row(), price_vnd: 0})), row()]);
 assert.equal(out.held.length, 100); assert.equal(out.records[0].price_vnd, 80000); assert.deepEqual(run([]).records, []);
});
test('CSV hai sàn: mẫu không có giá bị giữ; dấu phẩy trong tên được giữ', async () => {
 const text = await readFile(new URL('../fixtures/shopee-affiliate-export.sample.csv', import.meta.url), 'utf8');
 assert.ok(importAffiliatePortal(text, {...opts, format: 'csv', now: Date.parse('2026-11-07T03:00:00Z')}).held.every(x => x.reason === 'PORTAL_PRICE_INVALID'));
 const laz = await readFile(new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8');
 const out = importAffiliatePortal(laz, {...opts, platform: 'lazada', format: 'csv', now: Date.parse('2026-11-07T04:00:00Z')});
 assert.equal(out.records[0].price_vnd, 187000); assert.match(out.records[0].name, /,/);
});
test('tồn kho: true, false và thiếu -> giữ đúng bằng chứng', () => {
 for (const value of [true, false, 'true', 'false', undefined]) {
  const result = run([{...row(), in_stock: value}]).records[0];
  assert.equal(result.in_stock, value === undefined ? undefined : value === true || value === 'true');
 }
});
test('đột biến: bỏ chặn giá thiếu -> phép kiểm phát hiện', async () => {
 const url = new URL('../lib/importers/affiliate-portal-importer.mjs', import.meta.url);
 const original = await readFile(url, 'utf8');
 const changed = original.replace('if (!price_vnd || listing', 'if (false || listing').replace("'./shopee-csv-importer.mjs'", JSON.stringify(new URL('./shopee-csv-importer.mjs', url).href));
 assert.notEqual(changed, original);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const bad = {...row(), price_vnd: 0};
 assert.throws(() => assert.equal(mutant.importAffiliatePortal([bad], opts).held[0]?.reason, 'PORTAL_PRICE_INVALID'));
});
