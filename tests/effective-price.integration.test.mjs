import test from 'node:test';
import assert from 'node:assert/strict';
import {matchBestCouponForDeal, attachDealCoupons} from '../lib/deal-coupon-matcher.mjs';
import {priceInput} from './fixtures/V2-10354/effective-price.mjs';
import {now, iso} from './fixtures/V2-312/deal-coupons.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const match = input => matchBestCouponForDeal(input.deal, input);

test('giá cuối: đủ dữ liệu -> 224000 tiền món, 234000 gồm ship và breakdown khớp', () => {
 const result = match(priceInput()).calculation;
 assert.equal(result.price, 239000);
 assert.equal(result.itemPrice, 224000);
 assert.equal(result.effectivePrice, 234000);
 assert.deepEqual(result.coupon, {voucher_id: 'shopee:fixture-voucher', discount: 15000});
 assert.deepEqual(result.breakdown, [{kind: 'ITEM', amount: 239000}, {kind: 'COUPON', amount: -15000},
  {kind: 'SHIPPING', amount: 30000}, {kind: 'FREESHIP', amount: -20000}]);
 assert.equal(result.breakdown.reduce((sum, step) => sum + step.amount, 0), result.effectivePrice);
 assert.deepEqual(result.omitted, ['COINS', 'CASHBACK']);
});

for (const [name, change] of [
 ['thiếu ship', input => { delete input.rawSource.shipping; }],
 ['thiếu phí ship', input => { delete input.rawSource.shipping.fee; }],
 ['thiếu mức hỗ trợ', input => { delete input.rawSource.shipping.discount; }],
 ['thiếu nguồn ship', input => { delete input.rawSource.shipping.source; }],
 ['thiếu giờ ship', input => { delete input.rawSource.shipping.observed_at; }],
 ['thiếu hạn ship', input => { delete input.rawSource.shipping.expires_at; }],
 ['phí âm', input => { input.rawSource.shipping.fee = -1; }],
 ['hỗ trợ âm', input => { input.rawSource.shipping.discount = -1; }],
 ['ship quan sát tương lai', input => { input.rawSource.shipping.observed_at = iso(now + 1); }],
 ['ship hết hạn đúng giờ', input => { input.rawSource.shipping.expires_at = iso(now); }]
]) test(`giá cuối: ${name} -> tổng chưa biết, giữ giá sau mã và lý do bỏ xu`, () => {
 const input = priceInput(); change(input);
 const result = match(input).calculation;
 assert.equal(result.itemPrice, 224000);
 assert.equal(result.effectivePrice, null);
 assert.equal(result.shippingDiscount, null);
 assert.deepEqual(result.breakdown.map(step => step.amount), [239000, -15000]);
 assert.deepEqual(result.omitted, ['COINS', 'CASHBACK']);
});

test('giá cuối: thiếu nguồn hoặc giờ giá món -> không tạo breakdown từ nguồn voucher', () => {
 for (const field of ['source', 'observed_at']) {
  const input = priceInput(); delete input.rawSource[field]; delete input.deal.source;
  const best = match(input);
  assert.equal(best.calculation, null);
  assert.equal(best.discount_vnd, 15000);
 }
});

test('nguồn giá: thiếu giờ ở nguồn riêng -> không mượn giờ snapshot; thiếu cặp riêng -> dùng cặp snapshot', () => {
 const input = priceInput(); delete input.rawSource.observed_at;
 assert.equal(match(input).calculation, null);
 delete input.rawSource.source;
 assert.equal(match(input).calculation.itemPrice, 224000);
 input.deal.source.checkedAt = iso(now + 1);
 assert.equal(match(input).calculation, null);
});

test('freeship: hỗ trợ dưới, bằng, vượt phí và phí 0 -> chỉ trừ phí thực', () => {
 for (const [fee, discount, expected] of [[30000, 0, 254000], [30000, 29999, 224001],
  [30000, 30000, 224000], [30000, 30001, 224000], [0, 30000, 224000]]) {
  const input = priceInput(); Object.assign(input.rawSource.shipping, {fee, discount});
  const result = match(input).calculation;
  assert.equal(result.effectivePrice, expected);
  assert.equal(result.itemPrice, 224000);
  assert.equal(result.shippingDiscount, Math.min(fee, discount));
 }
});

test('mã còn áp được: hết hạn, thiếu phạm vi, ngưỡng vượt giá -> không ghép', () => {
 for (const patch of [{expires_at: iso(now)}, {scope: null},
  {classification: {...priceInput().coupons[0].classification, minimum_spend: 239001}}]) {
  const input = priceInput(); Object.assign(input.coupons[0], patch);
  assert.equal(match(input), null);
 }
});

test('mã tốt nhất: giỏ 100000, 300000, 500000 -> chọn giảm thực, giữ danh tính khi trùng code', () => {
 for (const [amount, expectedId, expectedDiscount] of [[100000, 'small', 10000],
  [300000, 'percent', 30000], [500000, 'large', 50000]]) {
  const input = priceInput(); input.deal.priceVnd = amount;
  input.coupons = [
   ['small', 0, {kind: 'AMOUNT', discount_value: 10000}],
   ['percent', 300000, {kind: 'PERCENT', discount_value: null, discount_percentage: 10, max_value: 30000}],
   ['large', 500000, {kind: 'AMOUNT', discount_value: 50000}]
  ].map(([id, minimum_spend, benefit]) => ({...input.coupons[0], id,
   classification: {...input.coupons[0].classification, ...benefit, minimum_spend}}));
  input.voucherItems = input.coupons.map(coupon => ({...input.voucherItems[0], id: `shopee:${coupon.id}`}));
  const result = match(input).calculation;
  assert.equal(result.coupon.voucher_id, `shopee:${expectedId}`);
  assert.equal(result.coupon.discount, expectedDiscount);
  assert.equal(result.itemPrice, amount - expectedDiscount);
  assert.equal(result.effectivePrice, amount - expectedDiscount + 10000);
 }
});

test('tải: 2000 mã sai và một mã đúng -> vẫn có tổng đúng; toàn lỗi -> không ghép', () => {
 const input = priceInput(), valid = input.coupons[0];
 input.coupons = [...Array.from({length: 2000}, (_, i) => ({...valid, id: `bad-${i}`, scope: null})), valid];
 assert.equal(match(input).calculation.effectivePrice, 234000);
 input.coupons.pop(); assert.equal(match(input), null);
 input.coupons = []; assert.equal(match(input), null);
});

test('nối snapshot: hai kệ dùng giá món sau mã, không lấy freeship trừ giá món', () => {
 const input = priceInput();
 const snapshot = {shelves: ['deals', 'quick-picks'].map(id => ({id, items: [{...input.deal}]}))};
 snapshot.shelves.push({id: 'vouchers-shopee', items: input.voucherItems});
 const sources = new Map([[input.deal.id, input.rawSource]]);
 attachDealCoupons(snapshot, {...input, sources});
 for (const shelf of snapshot.shelves.slice(0, 2)) {
  assert.equal(shelf.items[0].price_after_coupon, 224000);
  assert.equal(shelf.items[0].best_coupon.discount_vnd, 15000);
 }
 delete input.rawSource.shipping;
 attachDealCoupons(snapshot, {...input, sources});
 assert.equal(snapshot.shelves[0].items[0].price_after_coupon, 224000);
});

test('nguồn giá thiếu: giữ nhánh cũ, thông tin mã và đường mua', () => {
 const input = priceInput(); delete input.deal.source; delete input.rawSource.source;
 const item = {...input.deal, goPath: '/go/snapshot-fixture-deal'};
 const snapshot = {shelves: [{id: 'deals', items: [item]}, {id: 'vouchers-shopee', items: input.voucherItems}]};
 attachDealCoupons(snapshot, {...input, sources: new Map([[item.id, input.rawSource]])});
 assert.equal(item.price_after_coupon, 224000);
 assert.equal(item.goPath, '/go/snapshot-fixture-deal');
 assert.equal(item.best_coupon.voucher_id, 'shopee:fixture-voucher');
});

test('build tự động: giá sau mã tới snapshot hiện có -> schema hợp lệ, không thêm trường công khai', async () => {
 const input = await snapshotSample();
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 const items = snapshot.shelves.flatMap(shelf => shelf.items).filter(item => item.best_coupon);
 assert.ok(items.length > 0);
 for (const item of items) {
  assert.equal(item.price_after_coupon, item.priceVnd - item.best_coupon.discount_vnd);
  assert.equal(Object.hasOwn(item, 'calculation'), false);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});
