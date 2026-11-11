import test from 'node:test';
import assert from 'node:assert/strict';
import {matchBestCouponForDeal, attachDealCoupons} from '../lib/deal-coupon-matcher.mjs';
import {sample, now, iso} from './fixtures/V2-312/deal-coupons.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot, schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const match = input => matchBestCouponForDeal(input.deal, input);
test('giá sau mã: đủ nguồn -> giảm 15000, còn 224000', () => {
 const input = sample(), best = match(input);
 assert.equal(best.discount_vnd, 15000);
 assert.equal(input.deal.priceVnd - best.discount_vnd, 224000);
 assert.equal(best.voucher.id, 'shopee:fixture-voucher');
});
const rejected = [
 ['khác sàn', c => { c.platform = 'lazada'; }],
 ['thiếu scope', c => { delete c.scope; }],
 ['thiếu min_spend', c => { c.classification.minimum_spend = null; }],
 ['min_spend vượt giá', c => { c.classification.minimum_spend = 239001; }],
 ['khách mới chưa biết', c => { c.classification.new_customer_only = null; }],
 ['chỉ khách mới', c => { c.classification.new_customer_only = true; }],
 ['ngành chưa biết', c => { c.classification.all_categories = null; }],
 ['shop thiếu id', c => { c.scope = 'shop'; }],
 ['shop khác', c => { c.scope = 'shop'; c.shop_id = 124; }],
 ['ngành khác', c => { c.scope = 'category'; c.classification.categories = ['Điện thoại']; }],
 ['mã phần trăm thiếu trần', c => { Object.assign(c.classification, {kind: 'PERCENT', discount_value: null, discount_percentage: 15}); }],
 ['phần trăm không nguyên', c => { Object.assign(c.classification, {kind: 'PERCENT', discount_value: null, discount_percentage: 1.5, max_value: 50000}); }],
 ['freeship', c => { c.classification.kind = 'FREESHIP'; }],
 ['giảm bằng giá', c => { c.classification.discount_value = 239000; }],
 ['giảm vượt giá', c => { c.classification.discount_value = 300000; }],
 ['giảm bằng không', c => { c.classification.discount_value = 0; }],
 ['quá 24 giờ một mili giây', c => { c.checked_at = iso(now - 86400001); }],
 ['giờ kiểm tương lai', c => { c.checked_at = iso(now + 1); }],
 ['hết hạn đúng giờ dựng', c => { c.expires_at = iso(now); }],
 ['dừng hiển thị', c => { c.stop_display_at = iso(now); }],
 ['chưa bắt đầu', c => { c.starts_at = iso(now + 1); }],
 ['ngày bắt đầu sai', c => { c.starts_at = 'bad'; }],
 ['cần phương thức thanh toán', c => { c.payment_method = 'VNPAY'; }],
 ['mã bị cách ly', c => { c.optimizerStatus = 'RECHECK_REQUIRED'; }]
];
for (const [name, change] of rejected) test(`điều kiện mã: ${name} -> không ghép`, () => {
 const input = sample(); change(input.coupons[0]); assert.equal(match(input), null);
});
test('ranh giới: min_spend bằng giá, kiểm đúng 24 giờ -> được ghép', () => {
 const input = sample(); input.coupons[0].checked_at = iso(now - 86400000);
 input.coupons[0].classification.minimum_spend = input.deal.priceVnd;
 assert.equal(match(input).discount_vnd, 15000);
});
test('phần trăm: tính từ giá và chặn trần -> 20000', () => {
 const input = sample(); Object.assign(input.coupons[0].classification,
  {kind: 'PERCENT', discount_value: null, discount_percentage: 15, max_value: 20000});
 assert.equal(match(input).discount_vnd, 20000);
});
test('hạn hiển thị: sớm hơn hạn mã -> giá ghép hết hạn cùng lúc', () => {
 const input = sample(); input.coupons[0].stop_display_at = iso(now + 1000);
 assert.equal(match(input).expires_at, iso(now + 1000));
});
test('phạm vi: shop trùng id và ngành tiếng Việt -> ghép đúng nhãn', () => {
 const input = sample(); Object.assign(input.coupons[0], {scope: 'shop', shop_id: '123'});
 assert.equal(match(input).scope, 'một shop');
 Object.assign(input.coupons[0], {scope: 'category', shop_id: null});
 input.coupons[0].classification.categories = ['Sách'];
 assert.equal(match(input).scope, 'ngành');
});
test('danh tính: code trùng khác id -> không mượn voucher của shop khác', () => {
 const input = sample(); input.voucherItems[0].id = 'shopee:other-shop';
 assert.equal(match(input), null);
});
test('nguồn: voucher thiếu link hoặc không khả dụng -> không ghép', () => {
 for (const change of [v => { v.source.goPath = null; }, v => { v.status = 'NEEDS_AFFILIATE'; }]) {
  const input = sample(); change(input.voucherItems[0]); assert.equal(match(input), null);
 }
});
test('xếp hạng: giảm thực lớn nhất, hòa ưu tiên hạn dài -> chọn đúng voucher', () => {
 const input = sample(), second = structuredClone(input.coupons[0]);
 second.id = 'second'; second.expires_at = iso(now + 7200000);
 input.coupons.push(second);
 input.voucherItems.push({...structuredClone(input.voucherItems[0]), id: 'shopee:second', expiresAt: second.expires_at});
 assert.equal(match(input).coupon.id, 'second');
 input.coupons[0].classification.discount_value = 20000;
 assert.equal(match(input).discount_vnd, 20000);
});
test('tải: 2000 mã lỗi và kho rỗng -> xóa trường cũ, giữ hành động', () => {
 const input = sample(), item = {...input.deal, best_coupon: {}, price_after_coupon: 1, coupon_scope: 'toàn sàn', goPath: '/go/snapshot-deal'};
 const snapshot = {shelves: [{id: 'deals', items: [item]}, {id: 'vouchers-shopee', items: input.voucherItems}]};
 attachDealCoupons(snapshot, {now, coupons: Array.from({length: 2000}, () => ({...input.coupons[0], scope: null}))});
 assert.equal(Object.hasOwn(item, 'best_coupon'), false);
 assert.equal(Object.hasOwn(item, 'price_after_coupon'), false);
 assert.equal(Object.hasOwn(item, 'coupon_scope'), false);
 assert.equal(item.goPath, '/go/snapshot-deal');
 attachDealCoupons(snapshot, {now, coupons: []});
 assert.equal(Object.hasOwn(item, 'best_coupon'), false);
});
test('snapshot: build gọi matcher, schema chặn sai id và giá -> không xuất mã sai', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 const item = snapshot.shelves[0].items.find(item => item.best_coupon);
 assert.ok(item);
 assert.equal(schemaErrors(snapshot, schema).length, 0);
 delete item.best_coupon.voucher_id;
 assert.ok(schemaErrors(snapshot, schema).some(error => error.includes('voucher_id')));
 item.best_coupon.voucher_id = 'shopee:wrong';
 assert.ok(validateSnapshot(snapshot, schema, {now: snapshotNow, links: input.links, allowFixtures: true}).errors.includes('BEST_COUPON_NOT_FOUND_IN_SNAPSHOT'));
 item.price_after_coupon = 0;
 assert.ok(schemaErrors(snapshot, schema).some(error => error.includes('minimum')));
});
test('snapshot: tắt ghép mã -> giữ deal và link mua, bỏ toàn bộ trường mã', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true, dealCoupons: false});
 assert.ok(snapshot.shelves[0].items.some(item => item.goPath));
 assert.ok(snapshot.shelves.flatMap(s => s.items).every(item => !Object.hasOwn(item, 'best_coupon')));
});
test('runtime: hết 24 giờ hoặc mất link mã -> gỡ mã, giữ deal', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 snapshot.fixtureOnly = false;
 for (const shelf of snapshot.shelves) for (const item of shelf.items) if (item.best_coupon) {
  item.best_coupon.source.checkedAt = iso(snapshotNow - 86400001);
 }
 const current = currentSnapshot(snapshot, {now: snapshotNow, links: input.links});
 assert.ok(current.shelves[0].items.length);
 assert.ok(current.shelves[0].items.every(item => !item.best_coupon));
 const fresh = buildSnapshot(input, {now: snapshotNow, allowFixtures: true}); fresh.fixtureOnly = false;
 assert.ok(currentSnapshot(fresh, {now: snapshotNow, links: []}).shelves[0].items.every(item => !item.best_coupon));
});
