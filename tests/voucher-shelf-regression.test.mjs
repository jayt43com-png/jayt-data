import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {buildSnapshot, couponRecords} from '../scripts/build-snapshot.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {voucherPrecheck} from '../lib/voucher-precheck.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

{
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

test('couponRecords: 20 coupon thô -> phân loại đúng số tiền, giữ điều kiện chưa biết là null', () => {
 const input = inputFor(), before = structuredClone(input), rows = input.feeds.coupons.records;
 assert.ok(rows.every(row => !Object.hasOwn(row, 'classification')));
 assert.deepEqual(couponRecords(input, now, {precheck: false}), rows);
 const unclassified = voucherPrecheck(rows);
 assert.deepEqual(unclassified.records, []);
 assert.deepEqual(unclassified.held.map(row => row.id), rows.map(row => row.id));
 assert.ok(unclassified.held.every(row => row.reasons.includes('MINIMUM_UNKNOWN') && row.reasons.includes('BENEFIT_UNKNOWN')));
 const records = couponRecords(input, now);
 assert.deepEqual(records.map(row => row.id).sort(), rows.map(row => row.id).sort());
 assert.deepEqual(voucherPrecheck(records), {status: 'PASS', records, held: []});
 for (const row of records) {
  const raw = rows.find(item => item.id === row.id);
  assert.deepEqual(row.classification, {minimum_spend: raw.minimum_spend, kind: 'AMOUNT',
   discount_value: raw.discount_value, discount_percentage: null, max_value: null,
   new_customer_only: null, all_categories: null});
 }
 assert.deepEqual(input, before);
});

test('couponRecords/voucherPrecheck: phân loại trước cổng -> giữ coupon thô trên kệ và hub', () => {
 const input = inputFor(), rows = input.feeds.coupons.records, before = structuredClone(input);
 // Feeding raw records straight to the gate reproduces the empty-shelf regression.
 const premature = voucherPrecheck(rows);
 assert.deepEqual(premature.records, []);
 assert.deepEqual(premature.held.map(row => row.id), rows.map(row => row.id));
 assert.ok(premature.held.every(row => row.reasons.includes('MINIMUM_UNKNOWN') && row.reasons.includes('BENEFIT_UNKNOWN')));
 const classified = couponRecords(input, now), checked = voucherPrecheck(classified);
 assert.deepEqual(checked.records.map(row => row.id), rows.map(row => row.id));
 assert.deepEqual(checked.held, []);
 assert.deepEqual(checked.records, classified);
 assertKept(build(input), rows);
 assert.deepEqual(input, before);
});

test('couponRecords: thiếu minimum_spend hoặc discount 0 -> chỉ giữ coupon tốt cuối lô', () => {
 const input = inputFor(), rows = input.feeds.coupons.records, good = structuredClone(rows.at(-1));
 for (const [i, row] of rows.entries()) {
  if (i % 2) row.discount_value = 0;
  else delete row.minimum_spend;
 }
 assert.deepEqual(couponRecords(input, now), []);
 rows.push({...good, id: 'fixture-good-last', voucher_id: 'fixture-good-last'});
 assert.deepEqual(couponRecords(input, now).map(row => row.id), ['fixture-good-last']);
});

test('couponRecords: FSV AccessTrade thật toàn sàn với hạn 2038 -> qua cổng hạn nhưng bị precheck giữ lại', () => {
 const captured = JSON.parse(readFileSync(new URL('./fixtures/real/at-shopee-freeship-rows.json', import.meta.url), 'utf8'));
 const rawRows = captured.rows.filter(row => row.coupons[0].coupon_code.startsWith('FSV-'));
 assert.ok(rawRows.length > 0);
 // Project the provider rows to feed fields, as coupon-job does; no provider countdown enters the feed.
 const realRows = rawRows.map(row => ({id: row.id, platform: row.merchant, scope: 'toan_san', shop_id: row.shop_id,
  title: row.name, description: row.coupons[0].coupon_desc, discount_value: row.discount_value,
  discount_percentage: row.discount_percentage, max_value: row.max_value, aff_link: row.aff_link,
  end_time: row.end_time, prior_type: row.prior_type,
  code: row.coupons[0].coupon_code, minimum_spend: row.min_spend, source: 'fixture', observed_at,
  expires_at: null, expiry_known: false, current_feed: true, is_next_day_coupon: false,
  provider_status: row.status, raw_shop_id: row.shop_id, source_url: row.link,
  source_endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'}));
 for (const row of realRows) {
  assert.equal(Object.hasOwn(row, 'classification'), false);
  assert.equal(row.end_time, '2038/01/18');
  assert.equal(guardRecord(row, {now}).status, 'AVAILABLE');
 }
 const input = inputFor(), good = structuredClone(input.feeds.coupons.records);
 input.feeds.coupons.records.unshift(...realRows);
 const before = structuredClone(input);
 assert.deepEqual(couponRecords(input, now).map(row => row.id).sort(), good.map(row => row.id).sort());
 assertKept(build(input), good);
 assert.deepEqual(input, before);
 input.feeds.coupons.records = realRows;
 assert.deepEqual(couponRecords(input, now), []);
 assertKept(build(input), []);
});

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
 ['minimum_spend âm dù mô tả có số hợp lệ', row => { row.minimum_spend = -1; }],
 ['minimum_spend không nguyên', row => { row.minimum_spend = 0.5; }],
 ['discount 0', row => { row.discount_value = 0; }],
 ['discount âm dù mô tả có số hợp lệ', row => { row.discount_value = -1; }],
 ['discount không nguyên', row => { row.discount_value = 0.5; }],
 ['status HELD từ nguồn', row => { row.status = 'HELD'; }],
 ['state HELD từ nguồn', row => { row.state = 'HELD'; }],
 ['thiếu scope', row => { delete row.scope; }],
 ['thiếu shop_id', row => { delete row.shop_id; }],
 ['phần trăm có trần 0', row => { row.discount_value = 0; row.discount_percentage = 10; }]
]) test(`coupon thô: ${name} -> giữ lại để kiểm, không lên kệ và hub; mã tốt vẫn còn`, () => {
 const input = inputFor(), rows = input.feeds.coupons.records;
 change(rows[0]);
 assert.deepEqual(couponRecords(input, now).map(row => row.id).sort(), rows.slice(1).map(row => row.id).sort());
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

test('coupon thô AT thật: FSV và club hạn 2038 -> precheck giữ ngoài kệ, 20 mã shop vẫn còn', async () => {
 const captured = JSON.parse(await readFile(new URL('./fixtures/real/at-shopee-freeship-rows.json', import.meta.url), 'utf8'));
 const input = inputFor(), shops = input.feeds.coupons.records;
 // Project captured API fields into the raw feed shape; no classification or redirect evidence is invented.
 const records = captured.rows.map(row => ({id: row.id, platform: row.merchant, code: row.coupons[0].coupon_code,
  scope: 'toan_san', shop_id: null, raw_shop_id: row.shop_id, prior_type: row.prior_type,
  title: row.name, description: row.content, minimum_spend: row.min_spend,
  discount_value: row.discount_value, discount_percentage: row.discount_percentage, max_value: row.max_value,
  source: 'fixture', observed_at, source_url: row.link, affiliate_url: row.aff_link, fixtureOnly: true,
  end_time: row.end_time, expires_at: null, expiry_known: false, current_feed: true,
  provider_status: row.status, is_next_day_coupon: false,
  source_endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'}));
 assert.ok(records.some(row => row.code.startsWith('FSV-') && row.prior_type === 1));
 assert.ok(records.some(row => row.prior_type === 2));
 assert.ok(records.every(row => row.end_time.startsWith('2038/') && !Object.hasOwn(row, 'classification')));
 // Confirm this includes a row accepted by the expiry guard: rejection is not just an invalid date/link.
 assert.equal(guardRecord(records[0], {now}).status, 'AVAILABLE');
 input.feeds.coupons.records = [...records, ...shops];
 const before = structuredClone(input);
 assert.deepEqual(couponRecords(input, now).map(row => row.id).sort(), shops.map(row => row.id).sort());
 assertKept(build(input), shops);
 assert.deepEqual(input, before);
 input.feeds.coupons.records = records;
 assert.deepEqual(couponRecords(input, now), []);
 assertKept(build(input), []);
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
}

{
globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const options = {now, allowFixtures: true};
const shelf = snapshot => snapshot.shelves.find(s => s.id === 'vouchers-shopee');
const hubItems = snapshot => Object.values(snapshot.voucherHub?.segments ?? {}).flat();

// Synthetic raw feed rows are deliberately built here, without classification.
// Only the existing offline affiliate redirect evidence is reused; never publish.
async function rawInput() {
 const sample = await snapshotSample(), link = sample.links.find(row => row.platform === 'shopee');
 const observed_at = new Date(now - 3600000).toISOString();
 const records = Array.from({length: 20}, (_, i) => {
  const minimum_spend = [40000, 100000, 300000][i % 3], discount_value = 10000 + i * 100;
  return {id: `fixture-shop-${i}`, platform: 'shopee', merchant: 'shopee', scope: 'shop', shop_id: String(1000 + i),
   code: `FIXTURE-${i}`, title: `[Gian hàng mẫu ${i}]-Giảm ${discount_value}đ`,
   description: `Giảm ${discount_value}đ cho đơn tối thiểu ${minimum_spend}đ`,
   minimum_spend, discount_value, max_value: 0, source: 'fixture', fixtureOnly: true,
   observed_at, checked_at: observed_at, expires_at: new Date(now + 3600000).toISOString(),
   source_url: link.destination_url, aff_link: link.aff_link};
 });
 return {fixtureOnly: true, links: [link], feeds: {coupons: {records}}};
}

function assertPublished(snapshot, rows) {
 assert.deepEqual(shelf(snapshot).items.map(item => item.id).sort(), rows.map(row => `shopee:${row.id}`).sort());
 assert.equal(snapshot.voucherHub?.shopVouchersCount ?? 0, rows.length);
 assert.deepEqual(hubItems(snapshot).map(item => item.voucher_id).sort(), rows.map(row => row.id).sort());
}

test('coupon thô: 20 mã shop không classification -> kệ Shopee và hub còn mã có đường mua', async () => {
 const input = await rawInput(), before = structuredClone(input), rows = input.feeds.coupons.records;
 assert.ok(rows.every(row => !Object.hasOwn(row, 'classification') && row.max_value === 0));
 const snapshot = buildSnapshot(input, options);
 assert.ok(shelf(snapshot).items.length > 0);
 assert.ok(snapshot.voucherHub.shopVouchersCount > 0);
 assertPublished(snapshot, rows);
 assert.equal(shelf(snapshot).status, 'READY');
 assert.equal(snapshot.voucherHub.platformVouchersCount, 0);
 assert.ok(Object.values(snapshot.voucherHub.segments).every(items => items.length > 0));
 assert.ok(shelf(snapshot).items.every(item => item.status === 'AVAILABLE' && item.goPath === input.links[0].goPath &&
  item.source.goPath === item.goPath && item.source.checkedAt === rows[0].observed_at && item.terms.startsWith('Chỉ áp cho shop này. ')));
 assert.equal(hubItems(snapshot).find(item => item.voucher_id === rows[0].id).savingVnd, rows[0].discount_value);
 assert.deepEqual(input, before);
});

test('coupon thô: minimum_spend thiếu hoặc null -> giữ lại ngoài kệ và hub, mã tốt vẫn hiện', async () => {
 const input = await rawInput(), rows = input.feeds.coupons.records;
 delete rows[0].minimum_spend;
 rows[1].minimum_spend = null;
 assertPublished(buildSnapshot(input, options), rows.slice(2));
});

test('coupon thô: discount_value bằng 0, max_value bằng 0 -> giữ lại ngoài kệ và hub', async () => {
 const input = await rawInput(), rows = input.feeds.coupons.records;
 rows[0].discount_value = 0;
 rows[0].description = `Giảm 0đ cho đơn tối thiểu ${rows[0].minimum_spend}đ`;
 assertPublished(buildSnapshot(input, options), rows.slice(1));
});

test('coupon thô: minimum_spend bằng 0 có nguồn -> giữ mã, không tuyên bố đơn tối thiểu 0đ', async () => {
 const input = await rawInput(), rows = input.feeds.coupons.records;
 rows[0].minimum_spend = 0;
 rows[0].description = `Giảm ${rows[0].discount_value}đ cho đơn tối thiểu 0đ`;
 const snapshot = buildSnapshot(input, options);
 assertPublished(snapshot, rows);
 const item = hubItems(snapshot).find(item => item.voucher_id === rows[0].id);
 assert.equal(item.min_known, false);
 assert.equal(item.savingVnd, rows[0].discount_value);
 assert.doesNotMatch(item.terms, /tối thiểu\s+0/iu);
});

test('coupon thô: trùng code khác id và shop -> giữ riêng cả hai danh tính', async () => {
 const input = await rawInput(), rows = input.feeds.coupons.records;
 rows[1].code = rows[0].code;
 assertPublished(buildSnapshot(input, options), rows);
});

test('coupon thô: FSV toàn sàn hạn mẫu 2038 thiếu điều kiện -> không lọt kệ, không làm rỗng mã shop', async () => {
 const input = await rawInput(), rows = input.feeds.coupons.records;
 const fsv = {...rows[0], id: 'fixture-fsv', code: 'FSV-395349433270272', scope: 'toan_san', shop_id: 0, raw_shop_id: 0,
  prior_type: 1, title: 'Mã vận chuyển mẫu', description: 'Miễn phí vận chuyển', minimum_spend: 0, discount_value: 0,
  end_time: '2038/01/18', expires_at: null, expiry_known: false, current_feed: true, provider_status: 1,
  is_next_day_coupon: false, source_endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'};
 // The expiry guard accepts this specific placeholder; unknown benefit/conditions still must not bypass precheck.
 assert.equal(guardRecord(fsv, {now}).status, 'AVAILABLE');
 input.feeds.coupons.records = [...rows, fsv];
 const snapshot = buildSnapshot(input, options);
 assertPublished(snapshot, rows);
 assert.equal(snapshot.voucherHub.platformVouchersCount, 0);
 assert.ok(shelf(snapshot).items.every(item => !/^FSV-/u.test(item.code) && !/2038/u.test(item.expiresAt)));
});

test('coupon thô: hết hạn đúng now -> loại; còn một mili giây -> giữ', async () => {
 const input = await rawInput(), rows = input.feeds.coupons.records;
 rows[0].expires_at = new Date(now).toISOString();
 rows[1].expires_at = new Date(now + 1).toISOString();
 assertPublished(buildSnapshot(input, options), rows.slice(1));
});

test('coupon thô: 20 mã lỗi hoặc mảng rỗng -> không xuất mã; mã tốt cuối hàng vẫn được xử lý', async () => {
 const input = await rawInput(), good = structuredClone(input.feeds.coupons.records[0]);
 good.id = 'fixture-good-last';
 for (const row of input.feeds.coupons.records) delete row.minimum_spend;
 for (const records of [[], input.feeds.coupons.records]) {
  const snapshot = buildSnapshot({...input, feeds: {coupons: {records}}}, options);
  assert.deepEqual(shelf(snapshot).items, []);
  assert.equal(shelf(snapshot).status, 'EMPTY');
  assert.ok(shelf(snapshot).emptyReason);
  assert.equal(snapshot.voucherHub?.shopVouchersCount ?? 0, 0);
 }
 input.feeds.coupons.records.push(good);
 assertPublished(buildSnapshot(input, options), [good]);
});
}
