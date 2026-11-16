import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {matchVoucherDeal, matchVoucherDeals} from '../lib/vouchers/voucher-deal-matcher.mjs';

// Synthetic inputs stay in this test: the item permits exactly two changed files.
// FIXTURE is a test code, never a claim that a live voucher exists.
const now = Date.parse('2026-11-16T03:00:00Z');
const iso = offset => new Date(now + offset).toISOString();
const sku = overrides => ({id: 'fixture-sku', merchant: 'shopee', shop_id: 331748,
 price_vnd: 600000, source: 'fixture', observed_at: iso(-1000), ...overrides});
const voucher = overrides => ({voucher_id: 'fixture-voucher', code: 'FIXTURE', merchant: 'shopee',
 shop_id: 331748, scope: 'shop', min_spend_vnd: 100000, discount_type: 'percent', discount_value: 10,
 max_discount_vnd: 150000, new_user_only: false, category_ids: [],
 terms_summary: 'Giảm 10%, tối đa 150.000đ cho đơn từ 100.000đ. Chỉ áp cho shop này.',
 source: 'fixture', observed_at: iso(-2000), checked_at: iso(-1000), expires_at: iso(3600000), ...overrides});
const match = (item = sku(), code = voucher(), options = {now}) => matchVoucherDeal(item, code, options);

test('tiền thật: SKU 600K, giảm 10% trần 150K -> giảm 60000, còn 540000', () => {
 const result = match();
 assert.equal(result.discount_applied_vnd, 60000);
 assert.equal(result.price_after_voucher_vnd, 540000);
 assert.equal(result.evidence_level, 'VOUCHER_VERIFIED');
 assert.deepEqual(result.voucherEvidence, {
  voucher_id: 'fixture-voucher', code: 'FIXTURE', shop_id: 331748, min_spend_vnd: 100000,
  discount_applied_vnd: 60000, price_after_voucher_vnd: 540000,
  terms_summary: voucher().terms_summary, source: 'fixture', observed_at: iso(-2000),
  checked_at: iso(-1000), expires_at: iso(3600000)
 });
});

for (const [name, changes] of [
 ['khác shop 424715', {shop_id: 424715}], ['thiếu shop', {shop_id: undefined}],
 ['shop null', {shop_id: null}], ['shop dạng danh sách', {shop_id: '331748,424715'}],
 ['shop số không hợp lệ', {shop_id: -1}], ['shop boolean', {shop_id: true}],
 ['shop 0 nhưng scope shop', {shop_id: 0}], ['scope thiếu', {scope: undefined}],
 ['scope chưa biết', {scope: 'unknown'}], ['toàn sàn nhưng shop cụ thể', {scope: 'platform_wide'}],
 ['khác merchant', {merchant: 'tikivn'}], ['merchant thiếu', {merchant: undefined}]
]) test(`phạm vi: ${name} -> không ghép`, () => assert.equal(match(sku(), voucher(changes)), null));

test('phạm vi: shop dạng chuỗi trùng ID số -> ghép đúng shop', () => {
 assert.equal(match(sku(), voucher({shop_id: '331748'})).discount_applied_vnd, 60000);
 assert.equal(match(sku({shop_id: '331748'})).discount_applied_vnd, 60000);
 assert.equal(match(sku({shop_id: 424715})), null);
});
test('phạm vi: shop 0 có scope toàn sàn -> ghép được shop khác cùng merchant', () => {
 for (const shop_id of [0, '0']) assert.equal(match(sku({shop_id: 424715}), voucher({shop_id, scope: 'platform_wide'})).price_after_voucher_vnd, 540000);
 assert.equal(match(sku({merchant: 'tikivn'}), voucher({shop_id: 0, scope: 'platform_wide'})), null);
 assert.equal(match(sku({merchant: 'tikivn'}), voucher({merchant: 'tikivn', shop_id: 0, scope: 'platform_wide'})).discount_applied_vnd, 60000);
});

test('đơn tối thiểu: bằng đúng ngưỡng hoặc 0 -> áp đúng tiền', () => {
 for (const min_spend_vnd of [0, 600000]) assert.equal(match(sku(), voucher({min_spend_vnd})).discount_applied_vnd, 60000);
});
for (const value of [600001, null, undefined, -1, '100000', NaN, Infinity, 0.5]) {
 test(`đơn tối thiểu: ${String(value)} không đủ hoặc chưa biết -> không ghép`, () => assert.equal(match(sku(), voucher({min_spend_vnd: value})), null));
}
test('phần trăm: vượt trần hoặc đúng trần -> không vượt max_discount_vnd', () => {
 assert.equal(match(sku({price_vnd: 2000000})).discount_applied_vnd, 150000);
 assert.equal(match(sku({price_vnd: 1500000})).discount_applied_vnd, 150000);
 assert.equal(match(sku({price_vnd: 600001})).discount_applied_vnd, 60000);
 assert.equal(match(sku({price_vnd: Number.MAX_SAFE_INTEGER})).discount_applied_vnd, 150000);
});
for (const value of [null, undefined, -1, '150000', 0, 0.5, NaN]) {
 test(`trần phần trăm: ${String(value)} thiếu hoặc sai -> không ghép`, () => assert.equal(match(sku(), voucher({max_discount_vnd: value})), null));
}
test('tiền cố định: đủ điều kiện, có hoặc không trần -> tính đúng tiền', () => {
 assert.equal(match(sku(), voucher({discount_type: 'fixed', discount_value: 70000, max_discount_vnd: null})).price_after_voucher_vnd, 530000);
 assert.equal(match(sku(), voucher({discount_type: 'fixed', discount_value: 70000, max_discount_vnd: 50000})).discount_applied_vnd, 50000);
 assert.equal(match(sku(), voucher({discount_type: 'fixed', discount_value: 70000, max_discount_vnd: -1})), null);
});
test('giá sau mã: 1đ, bằng giá, vượt giá -> chỉ giữ giá dương', () => {
 const fixed = voucher({discount_type: 'fixed', max_discount_vnd: null});
 assert.equal(match(sku(), {...fixed, discount_value: 599999}).price_after_voucher_vnd, 1);
 for (const discount_value of [600000, 600001]) assert.equal(match(sku(), {...fixed, discount_value}), null);
 assert.equal(match(sku(), voucher({discount_value: 100, max_discount_vnd: 600000})), null);
 assert.equal(match(sku(), voucher({discount_value: 100, max_discount_vnd: 599999})).price_after_voucher_vnd, 1);
});
test('loại lợi ích: freeship, xu, loại lạ và mức sai -> không trừ vào giá món', () => {
 for (const discount_type of ['freeship', 'coins', null, undefined, 'unknown']) assert.equal(match(sku(), voucher({discount_type})), null);
 for (const discount_value of [0, -1, 101, 1.5, '10', null, undefined, Infinity]) assert.equal(match(sku(), voucher({discount_value})), null);
});
test('giá SKU: thiếu, bằng 0, sai kiểu hoặc vượt số an toàn -> không có deal', () => {
 for (const price_vnd of [null, undefined, 0, -1, 1.5, '600000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.equal(match(sku({price_vnd})), null);
 assert.equal(match(sku({price_vnd: 1}), voucher({min_spend_vnd: 0, discount_type: 'fixed', discount_value: 1})), null);
});

test('điều kiện khách: đã biết hoặc xác nhận khách mới -> ghép đúng', () => {
 assert.equal(match().discount_applied_vnd, 60000);
 assert.equal(match(sku({is_new_user: true}), voucher({new_user_only: true})).discount_applied_vnd, 60000);
 for (const new_user_only of [null, undefined, true, 'false']) assert.equal(match(sku(), voucher({new_user_only})), null);
});
test('điều kiện ngành: tiếng Việt, ID số và ID chuỗi trùng -> ghép đúng', () => {
 assert.equal(match(sku({category_id: 'Sách'}), voucher({scope: 'category', category_ids: ['Sách']})).discount_applied_vnd, 60000);
 assert.equal(match(sku({category_ids: [12]}), voucher({category_ids: ['12']})).discount_applied_vnd, 60000);
 for (const category_ids of [null, undefined, '12,13', [null], [true]]) assert.equal(match(sku(), voucher({category_ids})), null);
 assert.equal(match(sku(), voucher({scope: 'category', category_ids: []})), null);
 assert.equal(match(sku({category_id: 'Điện thoại'}), voucher({category_ids: ['Sách']})), null);
});
test('điều kiện thanh toán: đúng, thiếu hoặc khác -> chỉ ghép khi đúng', () => {
 assert.equal(match(sku({payment_method: 'fixture-bank'}), voucher({payment_method: 'fixture-bank'})).discount_applied_vnd, 60000);
 assert.equal(match(sku(), voucher({payment_method: 'fixture-bank'})), null);
 assert.equal(match(sku({payment_method: 'other'}), voucher({payment_method: 'fixture-bank'})), null);
});
test('lượt còn lại: chỉ tin remain_true đúng boolean -> không bịa số lượt', () => {
 for (const remain_true of [false, undefined, null, 'true']) {
  const result = match(sku(), voucher({remain: 0, remain_true}));
  assert.equal(result.discount_applied_vnd, 60000);
  assert.equal(Object.hasOwn(result.voucherEvidence, 'remain'), false);
  assert.equal(Object.hasOwn(result, 'remain'), false);
 }
 assert.equal(match(sku(), voucher({remain_true: true, remain: 1})).discount_applied_vnd, 60000);
 for (const remain of [0, null, undefined, -1, '1']) assert.equal(match(sku(), voucher({remain_true: true, remain})), null);
});
test('nguồn và bằng chứng: thiếu một trường bắt buộc -> không tạo nhãn xác minh', () => {
 for (const key of ['voucher_id', 'code', 'terms_summary', 'source', 'observed_at', 'checked_at', 'expires_at']) {
  for (const value of [undefined, null, '']) assert.equal(match(sku(), voucher({[key]: value})), null, key);
 }
 for (const key of ['merchant', 'source', 'observed_at']) assert.equal(match(sku({[key]: undefined})), null, key);
 for (const code of ['A,B', ' ', 'A B']) assert.equal(match(sku(), voucher({code})), null);
});
test('thời gian: đúng 24 giờ, bắt đầu đúng giờ và còn hạn 1ms -> được ghép', () => {
 assert.equal(match(sku(), voucher({checked_at: iso(-86400000), starts_at: iso(0), expires_at: iso(1)})).discount_applied_vnd, 60000);
});
test('thời gian: cũ hơn 24 giờ, tương lai, hết hạn và ngày sai -> không ghép', () => {
 for (const changes of [
  {checked_at: iso(-86400001)}, {checked_at: iso(1)}, {observed_at: iso(1)},
  {checked_at: 'bad'}, {observed_at: 'bad'}, {expires_at: 'bad'}, {expires_at: iso(0)},
  {starts_at: iso(1)}, {not_before: iso(1)}, {starts_at: 'bad'}, {stop_display_at: iso(0)}
 ]) assert.equal(match(sku(), voucher(changes)), null);
 assert.equal(match(sku({observed_at: iso(1)})), null);
 assert.equal(match(sku({expires_at: iso(0)})), null);
 assert.equal(match(sku(), voucher(), {now: NaN}), null);
});

test('danh tính: cùng code khác voucher_id và khác shop -> không gộp hay ghép chéo', () => {
 const a = voucher({voucher_id: 'fixture-a'}), b = voucher({voucher_id: 'fixture-b', shop_id: 424715});
 const results = matchVoucherDeals([sku(), sku({id: 'fixture-other', shop_id: 424715})], [a, b], {now});
 assert.deepEqual(results.map(d => [d.id, d.voucher_id]), [['fixture-sku', 'fixture-a'], ['fixture-other', 'fixture-b']]);
 assert.ok(results.every(d => d.shop_id === d.voucherEvidence.shop_id && d.price_after_voucher_vnd === 540000));
});
test('xếp theo tiền thật: cùng bộ mã cho giỏ 100K, 300K, 500K -> thứ tự theo giảm đã áp', () => {
 const codes = [voucher({voucher_id: 'percent', max_discount_vnd: 40000}),
  voucher({voucher_id: 'fixed', discount_type: 'fixed', discount_value: 25000, max_discount_vnd: null})];
 for (const [price_vnd, expected] of [[100000, ['fixed', 'percent']], [300000, ['percent', 'fixed']], [500000, ['percent', 'fixed']]]) {
  const results = matchVoucherDeals([sku({price_vnd})], codes, {now});
  assert.deepEqual(results.map(d => d.voucher_id), expected);
  assert.ok(results[0].discount_applied_vnd >= results[1].discount_applied_vnd);
 }
});
test('xếp hạng hòa: hạn lâu hơn rồi thứ tự sàn -> kết quả ổn định', () => {
 const merchants = ['tiki', 'lazada', 'tiktokshop', 'shopee'];
 const items = merchants.map(merchant => sku({merchant}));
 const codes = merchants.map(merchant => voucher({merchant, voucher_id: merchant}));
 assert.deepEqual(matchVoucherDeals(items, codes, {now}).map(d => d.merchant), [...merchants].reverse());
 codes[0].expires_at = iso(7200000);
 assert.equal(matchVoucherDeals(items, codes, {now})[0].merchant, 'tiki');
});
test('biên tải: mảng rỗng, dữ liệu sai và nhiều SKU bị loại -> vẫn xử lý món hợp lệ', () => {
 assert.deepEqual(matchVoucherDeals([], [voucher()], {now}), []);
 assert.deepEqual(matchVoucherDeals([sku()], [], {now}), []);
 assert.deepEqual(matchVoucherDeals(null, [voucher()], {now}), []);
 assert.deepEqual(matchVoucherDeals([sku()], null, {now}), []);
 assert.equal(match(null), null);
 assert.equal(match(sku(), []), null);
 const invalid = Array.from({length: 200}, () => sku({price_vnd: 0}));
 const results = matchVoucherDeals([...invalid, sku()], [null, voucher()], {now});
 assert.deepEqual(results.map(d => d.price_after_voucher_vnd), [540000]);
 assert.deepEqual(matchVoucherDeals(invalid, [voucher()], {now}), []);
});
test('đầu vào: ghép và xếp hạng -> không sửa SKU hoặc voucher nguồn', () => {
 const item = sku(), code = voucher(), before = structuredClone({item, code});
 matchVoucherDeals([item], [code], {now});
 assert.deepEqual({item, code}, before);
});
test('không gọi mạng: ghép bằng dữ liệu trong bộ nhớ -> không dùng fetch', () => {
 const original = globalThis.fetch;
 globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN'); };
 try { assert.equal(match().discount_applied_vnd, 60000); }
 finally { globalThis.fetch = original; }
});

test('test bắt lỗi: bỏ chặn khác shop hoặc đổi ranh giới min_spend -> oracle thất bại', async () => {
 const source = await readFile(new URL('../lib/vouchers/voucher-deal-matcher.mjs', import.meta.url), 'utf8');
 for (const [before, after, item, code, expected] of [
  ["voucherShop !== '0' && voucherShop !== skuShop", 'false', sku(), voucher({shop_id: 424715}), null],
  ['sku.price_vnd < voucher.min_spend_vnd', 'sku.price_vnd <= voucher.min_spend_vnd', sku(), voucher({min_spend_vnd: 600000}), 60000],
  ['discount >= sku.price_vnd', 'discount > sku.price_vnd', sku(), voucher({discount_type: 'fixed', discount_value: 600000, max_discount_vnd: null}), null]
 ]) {
  assert.ok(source.includes(before));
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(source.replace(before, after)).toString('base64')}`);
  const oracle = fn => assert.equal(fn(item, code, {now})?.discount_applied_vnd ?? null, expected);
  oracle(matchVoucherDeal);
  assert.throws(() => oracle(mutant.matchVoucherDeal), assert.AssertionError);
 }
});
