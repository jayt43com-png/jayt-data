import test from 'node:test';
import assert from 'node:assert/strict';
import {matchVoucherDeal} from '../lib/vouchers/voucher-deal-matcher.mjs';
const now = Date.parse('2026-11-16T12:00:00Z');
const sku = {merchant: 'shopee', shop_id: '331748', price_vnd: 600000, source: 'fixture', observed_at: '2026-11-16T11:00:00Z'};
const voucher = {merchant: 'shopee', voucher_id: 'v1', code: 'SAVE', shop_id: '331748', scope: 'shop', source: 'fixture', observed_at: '2026-11-16T11:00:00Z', checked_at: '2026-11-16T11:00:00Z', expires_at: '2026-11-17T12:00:00Z', terms_summary: 'Shop này', min_spend_vnd: 100000, max_discount_vnd: 150000, classification: {kind: 'PERCENT', discount_percentage: 10, new_customer_only: false, all_categories: true, freeship: false}};
const match = (s = sku, v = voucher) => matchVoucherDeal(s, v, now);
test('giảm phần trăm: đủ điều kiện -> đúng tiền và bằng chứng', () => { const d = match(); assert.equal(d.evidence_level, 'VOUCHER_VERIFIED'); assert.deepEqual(d.voucherEvidence, {code: 'SAVE', shop_id: '331748', min_spend_vnd: 100000, discount_applied_vnd: 60000, price_after_voucher_vnd: 540000, terms_summary: 'Shop này'}); });
test('phạm vi: khác shop hoặc sàn -> không ghép', () => { assert.equal(match({...sku, shop_id: '424715'}), null); assert.equal(match({...sku, merchant: 'tiki'}), null); });
test('ngưỡng: dưới ngưỡng bị chặn, bằng ngưỡng được ghép', () => { assert.equal(match({...sku, price_vnd: 99999}), null); assert.equal(match({...sku, price_vnd: 100000}).voucherEvidence.discount_applied_vnd, 10000); });
test('trần: giảm không vượt trần và thiếu trần bị chặn', () => { assert.equal(match({...sku, price_vnd: 2000000}).voucherEvidence.discount_applied_vnd, 150000); assert.equal(match(sku, {...voucher, max_discount_vnd: null}), null); });
test('giá sau mã: bằng hoặc dưới 0 bị chặn', () => { for (const value of [600000, 600001]) assert.equal(match(sku, {...voucher, classification: {...voucher.classification, kind: 'AMOUNT', discount_value: value}}), null); });
test('phạm vi: toàn sàn shop 0 được ghép, thiếu scope bị chặn', () => { assert.ok(match(sku, {...voucher, scope: 'platform_wide', shop_id: 0})); assert.equal(match(sku, {...voucher, scope: null}), null); assert.equal(match(sku, {...voucher, scope: 'shop', shop_id: 0}), null); });
test('điều kiện: chưa biết hoặc freeship không trừ giá món', () => { for (const patch of [{new_customer_only: null}, {all_categories: null}, {freeship: true}]) assert.equal(match(sku, {...voucher, classification: {...voucher.classification, ...patch}}), null); });
test('nguồn: thiếu danh tính hoặc kiểm quá 24 giờ bị chặn', () => { assert.equal(match(sku, {...voucher, voucher_id: null}), null); assert.equal(match(sku, {...voucher, checked_at: '2026-11-15T12:00:00Z'}), null); });
test('danh tính: hai mã trùng code khác id không bị nhập làm một', () => { assert.ok(match(sku, voucher)); assert.ok(match(sku, {...voucher, voucher_id: 'v2'})); });
test('tải: các voucher lỗi đều bị loại', () => { assert.ok(Array.from({length: 20}, (_, i) => match(sku, {...voucher, shop_id: String(i)})).every(x => x === null)); });

test('shop: số và chuỗi cùng danh tính -> ghép đúng, giữ nguyên đầu vào', () => {
 const before = structuredClone({sku, voucher});
 assert.equal(match({...sku, shop_id: 331748}).voucherEvidence.discount_applied_vnd, 60000);
 assert.equal(match(sku, {...voucher, shop_id: 331748}).voucherEvidence.shop_id, 331748);
 assert.deepEqual({sku, voucher}, before);
});

test('shop: thiếu hoặc sai kiểu dù hai bên giống nhau -> không ghép', () => {
 for (const shop_id of [undefined, null, '', -1, true, 1.5, NaN, Infinity, {}, ['331748'], '331748,424715', '0331748', ' 331748 ']) {
  assert.equal(match({...sku, shop_id}, {...voucher, shop_id}), null, String(shop_id));
 }
});

test('toàn sàn: chỉ số 0 hoặc chuỗi 0 hợp lệ -> ghép đúng tiền', () => {
 for (const scope of ['platform_wide', 'toan_san']) {
  for (const shop_id of [0, '0']) {
   const evidence = match(sku, {...voucher, scope, shop_id}).voucherEvidence;
   assert.equal(evidence.shop_id, 0);
   assert.equal(evidence.discount_applied_vnd, 60000);
   assert.equal(evidence.price_after_voucher_vnd, 540000);
  }
  for (const shop_id of [undefined, null, '', false, [], {}, -1, '00', 331748]) {
   assert.equal(match(sku, {...voucher, scope, shop_id}), null, String(shop_id));
  }
 }
});

test('ngưỡng và trần: null không mượn phân loại, thiếu cả hai -> không ghép', () => {
 const classification = {...voucher.classification, minimum_spend: 100000, max_value: 150000};
 for (const field of ['min_spend_vnd', 'max_discount_vnd']) {
  for (const value of [null, -1, NaN, Infinity, '100000', 0.5]) {
   assert.equal(match(sku, {...voucher, classification, [field]: value}), null, `${field}: ${value}`);
  }
  assert.equal(match(sku, {...voucher, [field]: undefined}), null);
  assert.equal(match(sku, {...voucher, classification, [field]: undefined}).voucherEvidence.discount_applied_vnd, 60000);
 }
 assert.equal(match(sku, {...voucher, min_spend_vnd: 0}).voucherEvidence.discount_applied_vnd, 60000);
});

test('phần trăm: đúng trần, làm tròn xuống và số nguyên an toàn lớn -> đúng từng đồng', () => {
 assert.equal(match({...sku, price_vnd: 1500000}).voucherEvidence.discount_applied_vnd, 150000);
 assert.equal(match({...sku, price_vnd: 600001}).voucherEvidence.discount_applied_vnd, 60000);
 const d = match({...sku, price_vnd: Number.MAX_SAFE_INTEGER}, {...voucher,
  max_discount_vnd: Number.MAX_SAFE_INTEGER, classification: {...voucher.classification, discount_percentage: 33}});
 assert.equal(d.voucherEvidence.discount_applied_vnd, 2972375754064527);
 assert.equal(d.voucherEvidence.price_after_voucher_vnd, 6034823500676464);
 for (const discount_percentage of [undefined, null, 0, -1, 101, 1.5, '10']) {
  assert.equal(match(sku, {...voucher, classification: {...voucher.classification, discount_percentage}}), null);
 }
});

test('giảm cố định: đủ dữ liệu hoặc còn một đồng -> đúng giá, thiếu mức giảm -> loại', () => {
 for (const value of [60000, 599999]) {
  const d = match(sku, {...voucher, classification: {...voucher.classification, kind: 'AMOUNT', discount_value: value}});
  assert.equal(d.voucherEvidence.discount_applied_vnd, value);
  assert.equal(d.voucherEvidence.price_after_voucher_vnd, sku.price_vnd - value);
  assert.ok(d.voucherEvidence.price_after_voucher_vnd > 0);
 }
 for (const discount_value of [undefined, null, 0, -1, '60000', 0.5]) {
  assert.equal(match(sku, {...voucher, classification: {...voucher.classification, kind: 'AMOUNT', discount_value}}), null);
 }
});

test('nguồn và giờ: thiếu nguồn, quan sát tương lai hoặc đồng hồ lỗi -> loại', () => {
 const at = '2026-11-16T12:00:00.000Z', future = '2026-11-16T12:00:00.001Z';
 assert.equal(match({...sku, observed_at: at}, {...voucher, observed_at: at, checked_at: at}).voucherEvidence.price_after_voucher_vnd, 540000);
 for (const observed_at of [undefined, null, 'sai', future]) {
  assert.equal(match({...sku, observed_at}), null);
  assert.equal(match(sku, {...voucher, observed_at}), null);
 }
 for (const source of [undefined, null, '']) {
  assert.equal(match({...sku, source}), null);
  assert.equal(match(sku, {...voucher, source}), null);
 }
 assert.equal(match(sku, {...voucher, checked_at: future}), null);
 assert.equal(match(sku, {...voucher, expires_at: at}), null);
 assert.equal(match(sku, {...voucher, expires_at: future}).voucherEvidence.discount_applied_vnd, 60000);
 assert.equal(match(sku, {...voucher, checked_at: '2026-11-15T12:00:00.001Z'}).voucherEvidence.discount_applied_vnd, 60000);
 for (const clock of [NaN, Infinity, 'invalid', null]) assert.equal(matchVoucherDeal(sku, voucher, clock), null);
});

test('tải: nhiều mã sai shop rồi mã hợp lệ -> vẫn tính đúng mã cuối', () => {
 const vouchers = [...Array.from({length: 1000}, (_, i) => ({...voucher, shop_id: String(i)})), voucher];
 const deals = vouchers.map(v => match(sku, v));
 assert.ok(deals.slice(0, -1).every(d => d === null));
 assert.equal(deals.at(-1).voucherEvidence.discount_applied_vnd, 60000);
 assert.equal(deals.at(-1).voucherEvidence.price_after_voucher_vnd, 540000);
 assert.deepEqual([].map(v => match(sku, v)), []);
});
