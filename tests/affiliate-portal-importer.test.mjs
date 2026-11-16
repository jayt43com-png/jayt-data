import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {importAffiliatePortal} from '../lib/importers/affiliate-portal-importer.mjs';

const now = Date.parse('2026-11-07T04:00:00Z');
const observed_at = '2026-11-07T03:00:00Z';
const options = {platform: 'lazada', source: 'fixture', now};
const row = (extra = {}) => ({product_id: '123', price: '187000', observed_at, ...extra});
const run = rows => importAffiliatePortal(rows, options);

test('Shopee CSV: mẫu không có giá -> giữ các dòng', () => {
 const text = readFileSync(new URL('../fixtures/shopee-affiliate-export.sample.csv', import.meta.url), 'utf8');
 const out = importAffiliatePortal(text, {...options, platform: 'shopee', format: 'csv'});
 assert.equal(out.records.length, 0); assert.ok(out.held.every(x => x.reason === 'PRICE_INVALID')); assert.equal(out.held.length, 2);
});
test('Shopee CSV: có giá thật và dấu phẩy trong tên -> chuẩn hóa', () => {
 const text = `item_id,shop_id,sale_price,listing_price,observed_at,name,in_stock\n123,456,"187,000","200,000",${observed_at},"Tên, thử",true\n`;
 const {records} = importAffiliatePortal(text, {...options, platform: 'shopee', format: 'csv'});
 assert.deepEqual(records[0], {platform: 'shopee', item_id: '123', shop_id: '456', price_vnd: 187000, listing_price_vnd: 200000, in_stock: true, provider: 'affiliate_portal_export', source: 'fixture', observed_at: new Date(observed_at).toISOString()});
});
test('Lazada JSON: dữ liệu đủ -> giá và nguồn đúng', () => {
 const {records} = importAffiliatePortal(JSON.stringify([row({listing_price: 200000, in_stock: false})]), options);
 assert.equal(records[0].price_vnd, 187000); assert.equal(records[0].listing_price_vnd, 200000); assert.equal(records[0].in_stock, false); assert.equal(records[0].provider, 'affiliate_portal_export');
});
test('Giá: thiếu, không hợp lệ, bằng không hoặc lớn hơn niêm yết -> giữ', () => {
 const out = run([row({price: ''}), row({price: 'abc'}), row({price: 0}), row({price: 201, listing_price: 200})]);
 assert.equal(out.records.length, 0); assert.deepEqual(out.held.map(x => x.reason), Array(4).fill('PRICE_INVALID'));
});
test('Danh tính: dòng trùng -> giữ dòng sau, id khác vẫn nhận', () => {
 const out = run([row(), row(), row({product_id: '124'}), row({product_id: ''})]);
 assert.deepEqual(out.records.map(x => x.item_id), ['123', '124']); assert.deepEqual(out.held.map(x => x.reason), ['DUPLICATE', 'IDENTITY_INVALID']);
});
test('Giá: dấu nghìn và thập phân không lẻ đồng -> số nguyên; lẻ đồng -> giữ', () => {
 const out = run([row({price: '187.000,00'}), row({product_id: '124', price: '187,000.00'}), row({product_id: '125', price: '187.50'})]);
 assert.deepEqual(out.records.map(x => x.price_vnd), [187000, 187000]); assert.equal(out.held[0].reason, 'PRICE_INVALID');
});
test('Nguồn và giờ: thiếu hoặc cũ -> từ chối; ranh giới ba ngày -> nhận', () => {
 assert.throws(() => importAffiliatePortal([row()], {...options, source: ''}), /SOURCE_INVALID/);
 const out = run([row({observed_at: ''}), row({product_id: '124', observed_at: '2026-11-04T03:59:59Z'}), row({product_id: '125', observed_at: '2026-11-04T04:00:00Z'})]);
 assert.deepEqual(out.held.map(x => x.reason), ['TIME_INVALID', 'TIME_INVALID']); assert.equal(out.records[0].item_id, '125');
});
test('Tải: nhiều dòng lỗi và mảng rỗng -> không sinh dữ liệu', () => {
 assert.equal(run([]).records.length, 0);
 const out = run(Array.from({length: 100}, (_, i) => row({product_id: String(i + 1), price: ''})));
 assert.equal(out.records.length, 0); assert.equal(out.held.length, 100);
});
