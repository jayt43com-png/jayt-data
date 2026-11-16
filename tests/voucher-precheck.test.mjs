import test from 'node:test';
import assert from 'node:assert/strict';
import {voucherPrecheck, voucherHonestyGate} from '../lib/voucher-precheck.mjs';
import {coupon, priceSample, now} from './fixtures/V2-10561/vouchers.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {peakWindow, shieldInput} from '../lib/peak-sale-shield.mjs';

test('voucher-precheck: đủ điều kiện -> giữ đúng mức tối thiểu và giá trị', () => {
 const row = coupon(), result = voucherPrecheck([row]);
 assert.equal(result.status, 'PASS');
 assert.equal(result.records[0].classification.minimum_spend, 100000);
 assert.equal(result.records[0].classification.discount_value, 15000);
 assert.deepEqual(result.held, []);
 assert.deepEqual(row, coupon());
});
const invalid = [
 ['thiếu min_spend', c => { delete c.classification.minimum_spend; }, 'MINIMUM_UNKNOWN'],
 ['min_spend null', c => { c.classification.minimum_spend = null; }, 'MINIMUM_UNKNOWN'],
 ['min_spend chuỗi', c => { c.classification.minimum_spend = '100000'; }, 'MINIMUM_UNKNOWN'],
 ['min_spend âm', c => { c.classification.minimum_spend = -1; }, 'MINIMUM_UNKNOWN'],
 ['thiếu phân khúc khách', c => { c.classification.new_customer_only = null; }, 'CUSTOMER_UNKNOWN'],
 ['thiếu ngành', c => { c.classification.all_categories = null; }, 'CATEGORY_UNKNOWN'],
 ['ngành mảng rỗng', c => { c.classification.all_categories = false; c.classification.categories = []; }, 'CATEGORY_UNKNOWN'],
 ['ngành dạng chuỗi nối', c => { c.classification.all_categories = false; c.classification.categories = 'Sách,Điện thoại'; }, 'CATEGORY_UNKNOWN'],
 ['thiếu scope', c => { delete c.scope; }, 'SCOPE_UNKNOWN'],
 ['shop thiếu id', c => { c.scope = 'shop'; }, 'SHOP_UNKNOWN'],
 ['shop id không', c => { c.scope = 'shop'; c.shop_id = 0; }, 'SHOP_UNKNOWN'],
 ['scope ngành thiếu tên ngành', c => { c.scope = 'category'; }, 'CATEGORY_UNKNOWN'],
 ['phần trăm thiếu trần', c => { Object.assign(c.classification, {kind: 'PERCENT', discount_value: null, discount_percentage: 10}); }, 'BENEFIT_UNKNOWN'],
 ['đã HELD từ nguồn', c => { c.status = 'HELD'; }, 'UPSTREAM_HELD']
];
for (const [name, change, reason] of invalid) test(`voucher-precheck: ${name} -> HELD, không bịa mặc định`, () => {
 const row = coupon(); change(row);
 const result = voucherPrecheck([row]);
 assert.deepEqual(result.records, []);
 assert.equal(result.held[0].status, 'HELD');
 assert.ok(result.held[0].reasons.includes(reason));
 assert.deepEqual(result.held[0].classification, row.classification);
 assert.equal(row.status, name === 'đã HELD từ nguồn' ? 'HELD' : undefined);
});
test('voucher-precheck: min_spend bằng 0, khách mới, ngành tiếng Việt -> giữ điều kiện thật', () => {
 const row = coupon(); Object.assign(row.classification, {minimum_spend: 0, new_customer_only: true, all_categories: false, categories: ['Sách']});
 row.scope = 'category';
 assert.equal(voucherPrecheck([row]).records[0].classification.minimum_spend, 0);
 assert.deepEqual(voucherPrecheck([row]).records[0].classification.categories, ['Sách']);
});
test('voucher-precheck: mẫu shop đầy đủ -> giữ; thêm giới hạn khách -> HELD', () => {
 const row = coupon(); Object.assign(row, {scope: 'shop', shop_id: '123', description: 'Giảm 15000đ cho đơn tối thiểu 100000đ'});
 Object.assign(row.classification, {new_customer_only: null, all_categories: null});
 assert.equal(voucherPrecheck([row]).records[0].id, row.id);
 row.description += ' chỉ dành cho khách mới';
 assert.deepEqual(voucherPrecheck([row]).records, []);
});
test('voucher-precheck: freeship và xu có điều kiện -> giữ riêng, không biến thành tiền mặt', () => {
 const rows = ['FREESHIP', 'COINS'].map(kind => { const row = coupon(kind); row.classification.kind = kind; return row; });
 assert.deepEqual(voucherPrecheck(rows).records.map(c => c.classification.kind), ['FREESHIP', 'COINS']);
});
test('voucher-precheck: trùng code khác voucher_id và shop -> giữ riêng danh tính', () => {
 const rows = ['shop-1', 'shop-2'].map(id => ({...coupon(id), scope: 'shop', shop_id: id}));
 assert.deepEqual(voucherPrecheck(rows).records.map(c => c.voucher_id), rows.map(c => c.voucher_id));
});
test('voucher-precheck: mảng rỗng, tất cả lỗi và tải lớn -> cách ly đủ, vẫn xử lý mã tốt cuối', () => {
 assert.deepEqual(voucherPrecheck([]), {status: 'PASS', records: [], held: []});
 const bad = Array.from({length: 5000}, (_, i) => { const row = coupon('bad-' + i); row.classification.minimum_spend = null; return row; });
 assert.equal(voucherPrecheck(bad).held.length, bad.length);
 const result = voucherPrecheck([...bad, coupon('good')]);
 assert.equal(result.held.length, bad.length);
 assert.deepEqual(result.records.map(c => c.id), ['good']);
 assert.doesNotThrow(() => voucherPrecheck([null, {}, coupon()]));
});
test('honesty-gate: min_spend bằng đúng giá -> PASS giá sau mã 85000', () => {
 const {snapshot, coupons} = priceSample();
 assert.equal(voucherHonestyGate(snapshot, {coupons, now}).status, 'PASS');
 assert.equal(snapshot.shelves[0].items[0].price_after_coupon, 85000);
});
test('honesty-gate: làm hỏng min_spend nhưng vẫn tính giá sau mã -> FAIL', () => {
 const {snapshot, coupons} = priceSample();
 delete coupons[0].classification.minimum_spend;
 const result = voucherHonestyGate(snapshot, {coupons, now});
 assert.equal(result.status, 'FAIL');
 assert.ok(result.errors.includes('VOUCHER_PRICE_WITHOUT_CONDITIONS'));
});
test('honesty-gate: sai giá, sai mã, giá 0, vừa hết hạn -> FAIL', () => {
 for (const change of [
  s => { s.snapshot.shelves[0].items[0].price_after_coupon = 84999; },
  s => { s.snapshot.shelves[0].items[0].best_coupon.voucher_id = 'shopee:other'; },
  s => { s.snapshot.shelves[0].items[0].price_after_coupon = 0; },
  s => { s.coupons[0].expires_at = new Date(now).toISOString(); }
 ]) {
  const sample = priceSample(); change(sample);
  assert.equal(voucherHonestyGate(sample.snapshot, {coupons: sample.coupons, now}).status, 'FAIL');
 }
});
test('honesty-gate: rỗng và nhiều mã lỗi lọt kệ -> PASS rỗng, FAIL mọi mã lọt', () => {
 assert.equal(voucherHonestyGate({shelves: []}, {now}).status, 'PASS');
 const {snapshot, coupons} = priceSample();
 snapshot.shelves[1].items = Array.from({length: 100}, (_, i) => ({...snapshot.shelves[1].items[0], id: 'shopee:bad-' + i}));
 assert.equal(voucherHonestyGate(snapshot, {coupons, now}).status, 'FAIL');
});
test('build-snapshot: thiếu điều kiện -> bỏ mã khỏi kệ, giỏ, giá sau mã; giữ món và link mua', async () => {
 const input = await snapshotSample();
 for (const row of input.feeds.coupons.records) row.classification.minimum_spend = null;
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 assert.ok(snapshot.shelves.find(s => s.id === 'deals').items.some(i => i.goPath));
 assert.ok(snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).every(s => s.items.every(i => !i.code)));
 assert.ok(snapshot.shelves.flatMap(s => s.items).every(i => !i.best_coupon && i.price_after_coupon === undefined));
 for (const platforms of Object.values(snapshot.bestCouponByBasket)) for (const basket of Object.values(platforms)) assert.equal(basket.couponId, null);
});
test('bản dự phòng: đủ điều kiện và min 0 -> giữ; thiếu min hoặc nguồn mới HELD -> không phục hồi mã', async () => {
 const shift = value => typeof value === 'string' && /^2026-\d\d-\d\dT/.test(value) ? new Date(Date.parse(value) + 4 * 86400000).toISOString() :
  Array.isArray(value) ? value.map(shift) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shift(v)])) : value;
 const input = shift(await snapshotSample()), clock = snapshotNow + 4 * 86400000, options = {now: clock, allowFixtures: true};
 const original = {schema: 'jayt-golden-snapshot-v1', input, links: input.links,
  snapshot: buildSnapshot(input, options), window: peakWindow(input.saleCalendar, options)};
 for (const condition of ['known', 'zero', 'missing', 'current-held']) {
  const golden = structuredClone(original), fresh = {fixtureOnly: true, saleCalendar: input.saleCalendar};
  if (condition === 'missing') for (const row of golden.input.feeds.coupons.records) row.classification.minimum_spend = null;
  if (condition === 'zero') for (const row of golden.input.feeds.coupons.records) row.classification.minimum_spend = 0;
  if (condition === 'current-held') fresh.feeds = {coupons: {records: [null, ...input.feeds.coupons.records.map(row => ({...row, classification: {...row.classification, minimum_spend: null}}))]}};
  const snapshot = buildSnapshot(shieldInput(fresh, golden, {...options, failedPlatforms: ['shopee', 'tiki']}), options);
  const vouchers = snapshot.shelves.filter(s => s.id === 'vouchers-shopee' || s.id === 'vouchers-tiki').flatMap(s => s.items).filter(i => i.code);
  if (condition === 'known' || condition === 'zero') assert.ok(vouchers.length > 0, condition);
  else assert.deepEqual(vouchers, [], condition);
 }
});
