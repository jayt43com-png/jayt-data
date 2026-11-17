import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
// Reuse only offline affiliate evidence; build the 20 raw feed coupons here.
const link = (await snapshotSample()).links.find(row => row.platform === 'shopee');
const observed_at = new Date(now - 3600000).toISOString();
const inputFor = () => ({fixtureOnly: true, links: [structuredClone(link)], feeds: {coupons: {
 records: Array.from({length: 20}, (_, i) => {
  const minimum_spend = [40000, 100000, 300000][i % 3];
  const description = `Giảm 20,000 VNĐ cho đơn tối thiểu ${minimum_spend.toLocaleString('en-US')} VNĐ`;
  return {id: `fixture-raw-${i}`, voucher_id: `fixture-raw-${i}`, code: `FIXTURE${i}`, platform: 'shopee',
   scope: 'shop', shop_id: String(1000 + i), title: `[Gian hàng mẫu ${i}]-${description}`, description,
   minimum_spend, discount_value: 20000, max_value: 0, source: 'fixture', observed_at,
   expires_at: new Date(now + 3600000).toISOString(), source_url: link.destination_url,
   aff_link: link.aff_link, affiliateEvidence: structuredClone(link.affiliateEvidence), fixtureOnly: true};
 })
}}});
const build = input => buildSnapshot(input, {now, allowFixtures: true});
const shelf = snapshot => snapshot.shelves.find(row => row.id === 'vouchers-shopee').items;
const hubItems = snapshot => Object.values(snapshot.voucherHub?.segments ?? {}).flat();
const ids = rows => rows.map(row => `shopee:${row.id}`).sort();
const assertKept = (snapshot, rows) => {
 assert.deepEqual(shelf(snapshot).map(row => row.id).sort(), ids(rows));
 assert.equal(snapshot.voucherHub?.shopVouchersCount ?? 0, rows.length);
 assert.deepEqual(hubItems(snapshot).map(row => row.voucher_id).sort(), rows.map(row => row.id).sort());
};

test('coupon thô: 20 mã shop không classification, max_value 0 -> kệ và hub đều có mã đúng giá trị', () => {
 const input = inputFor(), rows = input.feeds.coupons.records, before = structuredClone(input);
 assert.ok(rows.every(row => !Object.hasOwn(row, 'classification') && row.max_value === 0));
 const snapshot = build(input);
 assert.ok(shelf(snapshot).length > 0);
 assert.ok(snapshot.voucherHub.shopVouchersCount > 0);
 assertKept(snapshot, rows);
 for (const item of hubItems(snapshot)) {
  const raw = rows.find(row => row.id === item.voucher_id);
  assert.equal(item.value, raw.discount_value);
  assert.equal(item.min_spend, raw.minimum_spend);
  assert.equal(item.shop_id, raw.shop_id);
  assert.equal(item.kind, 'AMOUNT');
  assert.equal(item.goPath, link.goPath);
 }
 assert.ok(shelf(snapshot).every(item => item.goPath === link.goPath && item.source.goPath === link.goPath));
 assert.deepEqual(input, before);
});

for (const [name, change] of [
 ['thiếu min_spend của feed (minimum_spend)', row => { delete row.minimum_spend; }],
 ['minimum_spend null', row => { row.minimum_spend = null; }],
 ['minimum_spend dạng chuỗi', row => { row.minimum_spend = '40000'; }],
 ['discount 0', row => { row.discount_value = 0; }],
 ['thiếu scope', row => { delete row.scope; }],
 ['thiếu shop_id', row => { delete row.shop_id; }],
 ['phần trăm có trần 0', row => { row.discount_value = 0; row.discount_percentage = 10; }]
]) test(`coupon thô: ${name} -> giữ lại để kiểm, không lên kệ và hub; mã tốt vẫn còn`, () => {
 const input = inputFor(), rows = input.feeds.coupons.records;
 change(rows[0]);
 assertKept(build(input), rows.slice(1));
});

test('coupon thô: minimum_spend bằng 0 có trong nguồn -> giữ mã, không tự nhận không điều kiện', () => {
 const input = inputFor(), rows = input.feeds.coupons.records;
 rows[0].minimum_spend = 0;
 rows[0].description = 'Giảm 20,000 VNĐ cho đơn tối thiểu 0 VNĐ';
 const snapshot = build(input);
 assertKept(snapshot, rows);
 const item = hubItems(snapshot).find(row => row.voucher_id === rows[0].id);
 assert.equal(item.min_spend, 0);
 assert.equal(item.min_known, false);
});

test('coupon thô: FSV toàn sàn hạn placeholder 2038 -> không thành mã giảm tiền hay đẩy mất mã shop', () => {
 const input = inputFor(), rows = input.feeds.coupons.records;
 const fsv = {...rows[0], id: 'fixture-fsv', voucher_id: 'fixture-fsv', code: 'FSV-123456', scope: 'toan_san',
  shop_id: '0', raw_shop_id: 0, prior_type: 1, title: 'Mã miễn phí vận chuyển', description: 'Miễn phí vận chuyển',
  discount_value: 0, max_value: 0, minimum_spend: 0, expires_at: '2038-01-19T03:14:07Z'};
 rows.push(fsv);
 const snapshot = build(input);
 assertKept(snapshot, rows.filter(row => row !== fsv));
 assert.equal(snapshot.voucherHub.platformVouchersCount, 0);
 assert.ok(snapshot.shelves.flatMap(row => row.items).every(item => item.code !== fsv.code));
 for (const platforms of Object.values(snapshot.bestCouponByBasket)) {
  for (const basket of Object.values(platforms)) assert.equal(basket.couponId, null);
 }
});

test('coupon thô: trùng code khác id và shop -> giữ riêng cả hai danh tính trên kệ và hub', () => {
 const input = inputFor(), rows = input.feeds.coupons.records;
 rows[1].code = rows[0].code;
 assertKept(build(input), rows);
});

test('coupon thô: mảng rỗng hoặc 20 mã lỗi -> không xuất mã; mã tốt cuối lô vẫn được xử lý', () => {
 const input = inputFor(), rows = input.feeds.coupons.records, good = structuredClone(rows[0]);
 for (const row of rows) delete row.minimum_spend;
 assertKept(build(input), []);
 rows.push({...good, id: 'fixture-good-last', voucher_id: 'fixture-good-last', code: 'FIXTURELAST'});
 assertKept(build(input), rows.slice(-1));
 input.feeds.coupons.records = [];
 assertKept(build(input), []);
});
