import test from 'node:test';
import assert from 'node:assert/strict';
import {shopeeDeclaredDeals} from '../lib/shopee-history-deals.mjs';
import {declaredPercentSale} from '../lib/declared-sale.mjs';

const NOW = Date.parse('2026-11-23T10:00:00+07:00');
const stamp = '23-11-2026T08:00:00';
const row = (sku, extra = {}) => ({sku, product_id: '322_' + sku, name: 'Áo thun nữ cotton form rộng', price: 120000, discount: 30, image: 'https://cf.shopee.vn/file/abc', shop_name: 'Shop ' + sku, update_time: stamp, url: 'https://shopee.vn/product/1/' + sku,
 aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/1/' + sku), ...extra});

test('dương: dòng có % khai báo 10-50, còn mới, link AccessTrade tới shopee.vn -> bản ghi bậc B chỉ mang %, không có giá gốc', () => {
 const {records} = shopeeDeclaredDeals([row('1000001')], {now: NOW});
 assert.equal(records.length, 1);
 assert.equal(records[0].declaredSalePct, 30); assert.equal(records[0].listing_price_vnd, null); assert.equal(records[0].id, 'shopee:1000001');
 assert.equal('discountEvidence' in records[0], false);
});
test('âm: 0, ngoài 10-50, giá rác, quá cũ, link sai, tên bị loại, ảnh thiếu đều bị giữ lại', () => {
 const rows = [row('2000001', {discount: 0}), row('2000002', {discount: 51}), row('2000003', {discount: 9}), row('2000004', {price: 4000}), row('2000005', {price: 1000001}),
  row('2000006', {update_time: '19-11-2026T08:00:00'}), row('2000007', {aff_link: 'https://evil.example/x'}), row('2000008', {name: 'Thực phẩm chức năng giảm cân'}),
  row('2000009', {image: null}), row('2000010', {discount: 12.5}), row('2000011', {name: 'Áo khoác cũ like new'})];
 const out = shopeeDeclaredDeals(rows, {now: NOW});
 assert.equal(out.records.length, 0); assert.equal(Object.values(out.held).reduce((a, b) => a + b, 0), rows.length);
});
test('biên: 10 và 50 được nhận; tối đa 2 dòng mỗi shop; trùng mã bị bỏ; giới hạn tổng', () => {
 const same = ['3000001', '3000002', '3000003'].map(sku => row(sku, {shop_name: 'Một shop'}));
 assert.equal(shopeeDeclaredDeals(same, {now: NOW}).records.length, 2);
 const edge = shopeeDeclaredDeals([row('4000001', {discount: 10}), row('4000002', {discount: 50}), row('4000001', {discount: 10})], {now: NOW});
 assert.deepEqual(edge.records.map(r => r.declaredSalePct), [50, 10]);
 assert.equal(shopeeDeclaredDeals([row('5000001'), row('5000002'), row('5000003')], {now: NOW, limit: 2}).records.length, 2);
});
test('declaredPercentSale: chỉ nhận số nguyên 10-50, giá 5.000-1.000.000 và sàn đã biết', () => {
 assert.deepEqual(declaredPercentSale({priceVnd: 100000, pct: 25, platform: 'shopee'}), {sale_pct_declared: 25, sale_source: 'Shopee'});
 for (const bad of [{pct: 9}, {pct: 51}, {pct: 25.5}, {pct: '25'}, {pct: 25, priceVnd: 4999}, {pct: 25, priceVnd: 1000001}, {pct: 25, platform: 'ebay'}]) {
  assert.equal(declaredPercentSale({priceVnd: 100000, platform: 'shopee', ...bad}), null, JSON.stringify(bad));
 }
});

test('product_url của ứng viên là URL sản phẩm của chính dòng feed và phải trùng tham số url của link; lệch hoặc không phải /product/<shop>/<item> thì giữ lại', () => {
 const ok = shopeeDeclaredDeals([row('6000001')], {now: NOW}).records[0];
 assert.equal(ok.product_url, 'https://shopee.vn/product/1/6000001');
 assert.equal(shopeeDeclaredDeals([row('6000002', {url: 'https://shopee.vn/product/9/6000002'})], {now: NOW}).records.length, 0);
 assert.equal(shopeeDeclaredDeals([row('6000003', {url: 'https://shopee.vn/search?x=1', aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/search?x=1')})], {now: NOW}).records.length, 0);
});
