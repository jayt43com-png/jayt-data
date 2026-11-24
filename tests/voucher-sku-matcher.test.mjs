import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {matchVouchersToSkus} from '../lib/vouchers/voucher-sku-matcher.mjs';
import {matchVoucherDeal} from '../lib/vouchers/voucher-deal-matcher.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10588/matcher.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.now);
const sku = changes => ({...structuredClone(fixture.sku), ...changes});
const voucher = changes => ({...structuredClone(fixture.voucher), ...changes});
const match = (v = [voucher()], s = [sku()]) => matchVouchersToSkus(v, s, {now});
const empty = (result, reason) => {
 assert.deepEqual(result.cards, []);
 assert.deepEqual(result.unmatched_by_reason, {[reason]: 1});
};

test('shop: cùng shop -> đúng tiền, bằng chứng và đường mua có sẵn', () => {
 const {cards, unmatched_by_reason} = match();
 assert.equal(cards[0].discount_applied_vnd, 60000);
 assert.equal(cards[0].price_after_voucher_vnd, 540000);
 assert.equal(cards[0].go_path, fixture.sku.go_path);
 assert.deepEqual(cards[0], matchVoucherDeal(sku(), voucher(), {now}));
 assert.deepEqual(unmatched_by_reason, {});
});
test('shop: khác shop -> loại đúng lý do', () => empty(match([voucher({shop_id: '2'})]), 'no_matching_shop'));
test('shop: thiếu hoặc danh sách shop -> không đoán shop', () => {
 for (const shop_id of [null, undefined, '331748,2', false]) empty(match([voucher({shop_id})]), 'no_matching_shop');
});
test('shop: số và chuỗi cùng shop, trùng SKU -> chỉ một thẻ', () => {
 assert.deepEqual(match([voucher({shop_id: 331748})], [sku(), sku()]).cards.map(c => c.discount_applied_vnd), [60000]);
});
test('danh tính SKU: cùng mã hàng khác shop -> giữ đúng thẻ và giá từng shop', () => {
 const result = match([voucher(), voucher({voucher_id: 'other-shop', shop_id: '2'})],
  [sku(), sku({shop_id: '2', price_vnd: 700000})]);
 assert.deepEqual(result.cards.map(c => [c.shop_id, c.voucher_id, c.price_after_voucher_vnd]),
  [['331748', 'fixture-voucher', 540000], ['2', 'other-shop', 630000]]);
 assert.deepEqual(result.unmatched_by_reason, {});
});
test('danh tính SKU: shop số và chuỗi tương đương -> không nhân đôi thẻ', () => {
 const result = match([voucher()], [sku(), sku({shop_id: 331748})]);
 assert.deepEqual(result.cards.map(c => c.price_after_voucher_vnd), [540000]);
 assert.deepEqual(result.unmatched_by_reason, {});
});
test('danh tính SKU: thiếu shop -> chỉ mã toàn sàn được áp, không đoán shop', () => {
 const inventory = [sku({shop_id: undefined}), sku({shop_id: null})];
 empty(match([voucher()], inventory), 'no_matching_shop');
 const result = match([voucher({scope: 'platform_wide', shop_id: 0})], inventory);
 assert.deepEqual(result.cards.map(c => c.price_after_voucher_vnd), [540000]);
});
test('danh tính SKU: nhiều shop dùng cùng mã hàng -> xử lý độc lập mọi shop', () => {
 const inventory = Array.from({length: 96}, (_, index) => sku({shop_id: String(index + 1)}));
 const result = match([voucher({scope: 'platform_wide', shop_id: 0})], inventory);
 assert.deepEqual(result.cards.map(c => [c.shop_id, c.price_after_voucher_vnd]),
  inventory.map(s => [s.shop_id, 540000]));
 assert.deepEqual(result.unmatched_by_reason, {});
});
test('ngưỡng: giá thấp hơn một đồng -> không ghép', () => empty(match([voucher({min_spend_vnd: 600001})]), 'min_spend_exceeds_price'));
test('ngưỡng: bằng giá và bằng 0 có nguồn -> ghép đúng', () => {
 for (const min_spend_vnd of [0, 600000]) assert.equal(match([voucher({min_spend_vnd})]).cards[0].discount_applied_vnd, 60000);
});
test('ngưỡng: thiếu, null hoặc sai kiểu -> bỏ, không mượn bí danh', () => {
 for (const min_spend_vnd of [null, undefined, -1, 0.5, '100000']) {
  const v = voucher({min_spend_vnd});
  if (min_spend_vnd === null) v.min_spend = 100000;
  empty(match([v]), 'missing_min_spend');
 }
});
test('ngưỡng: min_spend tường minh -> chuyển sang API matcher, giữ đầu vào', () => {
 const v = voucher({min_spend_vnd: undefined, min_spend: 600000}), before = structuredClone(v);
 assert.equal(match([v]).cards[0].voucherEvidence.min_spend_vnd, 600000);
 assert.deepEqual(v, before);
});
test('hạn: hết hạn đúng now hoặc trước now -> loại', () => {
 for (const delta of [0, -1]) empty(match([voucher({expires_at: new Date(now + delta).toISOString()})]), 'expired');
});
test('hạn: còn 1ms -> nhận; kiểm cũ quá 24 giờ -> loại', () => {
 assert.equal(match([voucher({expires_at: new Date(now + 1).toISOString()})]).cards[0].discount_applied_vnd, 60000);
 empty(match([voucher({checked_at: new Date(now - 86400001).toISOString()})]), 'not_applicable');
});
test('toàn sàn: shop 0 -> ghép cùng sàn dù SKU khác shop', () => {
 assert.deepEqual(match([voucher({scope: 'platform_wide', shop_id: 0})], [sku(), sku({id: 'other', shop_id: '2'})]).cards.map(c => c.discount_applied_vnd), [60000, 60000]);
});
test('toàn sàn: khác sàn hoặc thiếu scope -> không ghép', () => {
 empty(match([voucher({merchant: 'tiki', scope: 'platform_wide', shop_id: 0})]), 'no_matching_merchant');
 empty(match([voucher({scope: null})]), 'missing_scope');
 empty(match([voucher({scope: 'platform_wide'})]), 'not_applicable');
});
test('sàn: trường platform tường minh -> hỗ trợ Shopee và Tiki, không ghép chéo', () => {
 for (const platform of ['shopee', 'tiki']) {
  assert.equal(match([voucher({merchant: undefined, platform})], [sku({merchant: undefined, platform})]).cards[0].price_after_voucher_vnd, 540000);
 }
 empty(match([voucher({platform: 'tiki'})], [sku({platform: 'shopee'})]), 'no_matching_merchant');
});
test('mã tốt nhất: nhiều mã trên cùng SKU -> chọn tiền giảm thực lớn nhất', () => {
 const v = [voucher(), voucher({voucher_id: 'fixed', discount_type: 'fixed', discount_value: 70000})];
 const result = match(v);
 assert.equal(result.cards[0].voucher_id, 'fixed');
 assert.equal(result.cards[0].discount_applied_vnd, 70000);
 assert.deepEqual(result.unmatched_by_reason, {superseded_by_better_voucher: 1});
});
test('mã tốt nhất: trần phần trăm và giỏ 100K/300K/500K -> chọn theo tiền thật', () => {
 const v = [voucher({voucher_id: 'percent', max_discount_vnd: 40000}), voucher({voucher_id: 'fixed', discount_type: 'fixed', discount_value: 25000})];
 for (const [price_vnd, id, saving] of [[100000, 'fixed', 25000], [300000, 'percent', 30000], [500000, 'percent', 40000]]) {
  const c = match(v, [sku({price_vnd})]).cards[0];
  assert.equal(c.voucher_id, id); assert.equal(c.discount_applied_vnd, saving);
 }
});
test('mã tốt nhất: hòa tiền -> hạn lâu hơn rồi danh tính ổn định', () => {
 const a = voucher({voucher_id: 'a'}), b = voucher({voucher_id: 'b', expires_at: '2026-11-19T05:00:00Z'});
 assert.equal(match([a, b]).cards[0].voucher_id, 'b');
 assert.equal(match([b, a]).cards[0].voucher_id, 'b');
 assert.equal(match([voucher({voucher_id: 'b'}), a]).cards[0].voucher_id, 'a');
 assert.equal(match([voucher({voucher_id: 'b', expires_at: '2026-11-18T12:00:00+07:00'}), a]).cards[0].voucher_id, 'a');
});
test('danh tính: trùng code khác id, shop hoặc sàn -> giữ từng SKU độc lập', () => {
 const v = [voucher(), voucher({voucher_id: 'other', shop_id: '2'}), voucher({merchant: 'tiki'})];
 const s = [sku(), sku({id: 'other', shop_id: '2'}), sku({merchant: 'tiki'})];
 assert.deepEqual(match(v, s).cards.map(c => [c.merchant, c.voucher_id]), [['shopee', 'fixture-voucher'], ['shopee', 'other'], ['tiki', 'fixture-voucher']]);
});
test('ngành: có ngành tiếng Việt thật -> nhận; sai, thiếu hoặc null -> loại', () => {
 const v = voucher({scope: 'category', shop_id: 0, category_ids: ['Sách']});
 assert.equal(match([v], [sku({category_id: 'Sách'})]).cards[0].discount_applied_vnd, 60000);
 for (const category_id of ['Cà phê', undefined]) empty(match([v], [sku({category_id})]), 'not_applicable');
 empty(match([voucher({category_ids: null})]), 'not_applicable');
});
test('điều kiện: khách mới, thanh toán, freeship và thiếu trần -> dùng đúng matcher', () => {
 for (const patch of [{new_user_only: null}, {new_user_only: true}, {payment_method: 'bank'}, {discount_type: 'freeship'}, {max_discount_vnd: null}]) empty(match([voucher(patch)]), 'not_applicable');
 assert.equal(match([voucher({new_user_only: true})], [sku({is_new_user: true})]).cards[0].discount_applied_vnd, 60000);
});
test('giá sau mã: còn 1đ -> giữ; bằng 0 hoặc âm -> loại', () => {
 assert.equal(match([voucher({discount_type: 'fixed', discount_value: 599999, max_discount_vnd: null})]).cards[0].price_after_voucher_vnd, 1);
 for (const discount_value of [600000, 600001]) empty(match([voucher({discount_type: 'fixed', discount_value, max_discount_vnd: null})]), 'not_applicable');
});
test('nguồn: thiếu nguồn, giờ kiểm hoặc mã có dấu phẩy -> loại', () => {
 for (const patch of [{source: null}, {observed_at: null}, {checked_at: null}, {code: 'A,B'}]) empty(match([voucher(patch)]), 'not_applicable');
 empty(match([voucher()], [sku({source: null})]), 'not_applicable');
});
test('phân loại cũ: dùng matchVoucherDeal -> thống nhất tiền và nguồn bằng chứng', () => {
 const c = match([voucher({discount_type: undefined, classification: {kind: 'PERCENT', discount_percentage: 10, new_customer_only: false, all_categories: true, freeship: false}})]).cards[0];
 assert.equal(c.price_after_voucher_vnd, 540000);
 assert.equal(c.voucherEvidence.source, 'fixture');
 assert.equal(c.voucherEvidence.checked_at, fixture.voucher.checked_at);
});
for (const merchant of ['Highlands', 'The Coffee House', 'Samsung Student', 'Vexere', 'Kim Dong', 'CellphoneS']) {
 test(`merchant ${merchant}: cùng đối tác -> ghép; đối tác khác -> loại`, () => {
  const v = voucher({merchant, platform: 'accesstrade', scope: 'platform_wide', shop_id: 0});
  assert.equal(match([v], [sku({merchant, platform: 'accesstrade'})]).cards[0].discount_applied_vnd, 60000);
  empty(match([v], [sku({merchant: 'other', platform: 'accesstrade'})]), 'no_matching_merchant');
 });
}
test('merchant AT: platform tùy chọn không thay danh tính đối tác -> vẫn ghép đúng', () => {
 for (const merchant of ['highlands', 'thecoffeehouse', 'samsung-student', 'vexere', 'kimdong', 'cellphones']) {
  const v = voucher({merchant, scope: 'platform_wide', shop_id: 0});
  assert.equal(match([v], [sku({merchant, platform: 'accesstrade'})]).cards[0].discount_applied_vnd, 60000);
  assert.equal(match([{...v, platform: 'accesstrade'}], [sku({merchant})]).cards[0].discount_applied_vnd, 60000);
 }
});
test('fixture nhiều nguồn: hai SKU mỗi merchant -> đủ thẻ có mã và bằng chứng nguồn fixture', t => {
 const merchants = ['shopee', 'tiki', 'Highlands', 'The Coffee House', 'Samsung Student', 'Vexere', 'Kim Dong', 'CellphoneS'];
 const v = merchants.map(merchant => voucher({merchant, scope: 'platform_wide', shop_id: 0}));
 const s = merchants.flatMap(merchant => [sku({merchant, id: 'a'}), sku({merchant, id: 'b'})]);
 const result = match(v, s);
 assert.equal(result.cards.length, s.length);
 assert.ok(result.cards.every(c => c.voucherEvidence.code === 'FIXTURE' && c.voucherEvidence.source === 'fixture' && c.price_after_voucher_vnd === 540000));
 assert.deepEqual(result.unmatched_by_reason, {});
 t.diagnostic(`${result.cards.length} thẻ fixture; không phải bằng chứng E4 thật.`);
});
test('đầu vào: rỗng, null, thiếu danh tính và đồng hồ lỗi -> không tạo thẻ', () => {
 assert.deepEqual(match([], []), {cards: [], unmatched_by_reason: {}});
 assert.deepEqual(matchVouchersToSkus(null, null, {now}), {cards: [], unmatched_by_reason: {}});
 empty(match([null]), 'invalid_voucher');
 empty(match([voucher({merchant: null})]), 'missing_identity');
 empty(match([voucher({voucher_id: null})]), 'missing_identity');
 empty(match([voucher()], [sku({id: null})]), 'no_matching_merchant');
 empty(matchVouchersToSkus([voucher()], [sku()], {now: NaN}), 'invalid_now');
});
test('biên tải: hàng nghìn mã lỗi rồi mã hợp lệ -> vẫn xử lý, không sửa dữ liệu hoặc gọi mạng', () => {
 const v = [...Array.from({length: 6782}, () => voucher({min_spend_vnd: null})), voucher()];
 const s = [sku()], before = structuredClone(s), fetch = globalThis.fetch;
 globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
 try {
  const result = match(v, s);
  assert.equal(result.cards[0].discount_applied_vnd, 60000);
  assert.equal(result.unmatched_by_reason.missing_min_spend, v.length - 1);
  assert.deepEqual(s, before); assert.equal(v[0].min_spend_vnd, null);
 } finally { globalThis.fetch = fetch; }
});
test('test bắt lỗi: đảo lựa chọn lợi nhất -> oracle bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/vouchers/voucher-sku-matcher.mjs', import.meta.url), 'utf8');
 const before = 'benefit(a) > benefit(b)';
 assert.ok(source.includes(before));
 const mutated = source.replace(before, 'benefit(a) < benefit(b)').replace("'./voucher-deal-matcher.mjs'", JSON.stringify(new URL('../lib/vouchers/voucher-deal-matcher.mjs', import.meta.url).href));
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 const v = [voucher(), voucher({voucher_id: 'better', discount_type: 'fixed', discount_value: 70000})];
 const oracle = fn => assert.equal(fn(v, [sku()], {now}).cards[0].discount_applied_vnd, 70000);
 oracle(matchVouchersToSkus);
 assert.throws(() => oracle(mutant.matchVouchersToSkus), assert.AssertionError);
});
test('mẫu raw-feed: chạy khi có capture và báo số thẻ, không dùng fixture làm E4 thật', async t => {
 const directory = new URL('../state/raw-feed-samples/', import.meta.url);
 let names;
 try { names = (await readdir(directory)).filter(name => /^vouchers-.*\.json$/.test(name)); }
 catch (error) { if (error.code === 'ENOENT') return t.skip('Thiếu state/raw-feed-samples/vouchers-*.json và SKU thật; chưa chứng minh 15 thẻ E4.'); throw error; }
 if (!names.length) return t.skip('Không có capture vouchers-*.json.');
 for (const name of names) {
  const payload = JSON.parse(await readFile(new URL(name, directory), 'utf8'));
  const rows = Array.isArray(payload) ? payload : payload.vouchers ?? payload.data?.data ?? payload.data;
  assert.ok(Array.isArray(rows), name);
  // Raw rows without normalized eligibility/SKU evidence must not produce verified cards.
  const result = matchVouchersToSkus(rows, payload.skus ?? [], {now});
  t.diagnostic(`${name}: ${rows.length} voucher, ${result.cards.length} thẻ; SKU nguồn: ${payload.skus?.length ?? 0}`);
  assert.ok(result.cards.every(c => c.price_after_voucher_vnd > 0 && c.voucherEvidence.source));
 }
});
