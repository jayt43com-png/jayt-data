import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {matchVoucherDeal, matchVoucherDeals} from '../lib/vouchers/voucher-deal-matcher.mjs';

{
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
}

{
const now = Date.parse('2026-11-16T03:00:00Z');
const sku = {merchant:'shopee', shop_id:'12', price_vnd:100000, source:'fixture', observed_at:'2026-11-16T02:00:00Z', category_id:'book'};
const voucher = {voucher_id:'a', code:'SAME', merchant:'shopee', scope:'shop', shop_id:'12', source:'fixture', observed_at:sku.observed_at, checked_at:sku.observed_at, expires_at:'2026-11-17T00:00:00Z', terms_summary:'Điều kiện thử', kind:'AMOUNT', discount_value:20000, min_spend_vnd:100000, new_user_only:false, category_ids:['book']};
const run = (s = sku, vs = [voucher]) => matchVoucherDeals(s, vs, {now});
// Bằng chứng thêm danh tính, nguồn và giờ của mã; giữ nguyên kiểm tra tiền cũ.
test('ghép shop: đủ điều kiện -> số tiền chính xác', () => { const [d] = run(); assert.equal(d.evidence_level,'VOUCHER_VERIFIED'); assert.deepEqual(d.voucherEvidence,{voucher_id:'a',code:'SAME',shop_id:'12',min_spend_vnd:100000,discount_applied_vnd:20000,price_after_voucher_vnd:80000,terms_summary:'Điều kiện thử',source:'fixture',observed_at:voucher.observed_at,checked_at:voucher.checked_at,expires_at:voucher.expires_at}); });
test('phạm vi: khác shop hoặc sàn -> không ghép', () => { assert.deepEqual(run({...sku,shop_id:'13'}),[]); assert.deepEqual(run({...sku,merchant:'tiki'}),[]); assert.deepEqual(run(sku,[{...voucher,scope:undefined}]),[]); });
test('toàn sàn: shop 0 hợp lệ -> ghép đúng sàn', () => { assert.equal(run(sku,[{...voucher,scope:'platform_wide',shop_id:0}])[0].voucherEvidence.shop_id,0); assert.deepEqual(run(sku,[{...voucher,scope:'platform_wide',shop_id:'12'}]),[]); });
test('giới hạn: tối thiểu bằng giá -> ghép; vượt giá -> loại', () => { assert.equal(run().length,1); assert.deepEqual(run({...sku,price_vnd:99999}),[]); assert.deepEqual(run(sku,[{...voucher,min_spend_vnd:null}]),[]); });
test('phần trăm: áp trần -> tính đúng, thiếu trần -> loại', () => { const v = {...voucher,kind:'PERCENT',discount_percentage:50,max_discount_vnd:30000}; assert.equal(run(sku,[v])[0].voucherEvidence.price_after_voucher_vnd,70000); assert.deepEqual(run(sku,[{...v,max_discount_vnd:null}]),[]); });
test('điều kiện: thiếu dữ liệu hoặc hết hạn -> loại', () => { for (const v of [{...voucher,new_user_only:null},{...voucher,category_ids:null},{...voucher,checked_at:'2026-11-15T03:00:00Z'},{...voucher,expires_at:'2026-11-16T03:00:00Z'},{...voucher,source:null},{...voucher,kind:'FREESHIP'},{...voucher,discount_value:100000}]) assert.deepEqual(run(sku,[v]),[]); });
test('danh tính: trùng code khác id -> giữ hai mã', () => { assert.deepEqual(run(sku,[voucher,{...voucher,voucher_id:'b'}]).map(d=>d.voucher_id),['a','b']); });
test('tải: mảng rỗng hoặc toàn mã lỗi -> không có deal', () => { assert.deepEqual(run(sku,[]),[]); assert.deepEqual(run(sku,Array.from({length:200},()=>({...voucher,shop_id:'13'}))),[]); });

// Synthetic normalized records, confined to this offline contract test.
const normalized = {voucher_id:'normalized', code:'THU10', merchant:'shopee', scope:'shop', shop_id:12,
 source:'fixture', observed_at:sku.observed_at, checked_at:sku.observed_at, expires_at:voucher.expires_at,
 terms_summary:'Giảm 10%, tối đa 150.000đ cho đơn từ 600.000đ', discount_type:'percent', discount_value:10,
 max_discount_vnd:150000, min_spend_vnd:600000, new_user_only:false, category_ids:[]};
const product = {...sku, price_vnd:600000};
const match = (v = normalized, s = product) => run(s, [v]);
const iso = offset => new Date(now + offset).toISOString();

test('chuẩn hóa: SKU 600K, giảm 10% trần 150K -> giảm 60000, còn 540000', () => {
 const [deal] = match();
 assert.equal(deal.evidence_level, 'VOUCHER_VERIFIED');
 assert.equal(deal.discount_applied_vnd, 60000);
 assert.equal(deal.price_after_voucher_vnd, 540000);
 assert.deepEqual(deal.voucherEvidence, {voucher_id:normalized.voucher_id, code:'THU10', shop_id:12,
  min_spend_vnd:600000, discount_applied_vnd:60000, price_after_voucher_vnd:540000,
  terms_summary:normalized.terms_summary, source:'fixture', observed_at:normalized.observed_at,
  checked_at:normalized.checked_at, expires_at:normalized.expires_at});
 assert.equal(product.price_vnd, 600000);
 assert.equal(normalized.discount_value, 10);
});

for (const [label, patch] of [
 ['shop khác', {shop_id:13}], ['shop thiếu', {shop_id:undefined}], ['shop null', {shop_id:null}],
 ['shop danh sách', {shop_id:'12,13'}], ['shop âm', {shop_id:-1}], ['shop boolean', {shop_id:true}],
 ['shop không số', {shop_id:'abc'}], ['shop 0 không toàn sàn', {shop_id:0}],
 ['thiếu phạm vi', {scope:undefined}], ['phạm vi lạ', {scope:'unknown'}],
 ['toàn sàn có shop cụ thể', {scope:'platform_wide'}], ['khác sàn', {merchant:'lazada'}],
 ['thiếu sàn', {merchant:undefined}], ['sàn null', {merchant:null}]
]) test(`phạm vi chuẩn hóa: ${label} -> không ghép`, () => assert.deepEqual(match({...normalized, ...patch}), []));

for (const shop_id of [0, '0']) test(`toàn sàn: shop ${typeof shop_id} 0 -> đúng sàn, không nhận SKU sai shop`, () => {
 const v = {...normalized, scope:'platform_wide', shop_id};
 assert.equal(match(v)[0].voucherEvidence.discount_applied_vnd, 60000);
 for (const bad of [undefined, null, false, -1, '12,13', 'abc']) assert.deepEqual(match(v, {...product, shop_id:bad}), []);
 assert.deepEqual(match(v, {...product, merchant:'tiki'}), []);
});

test('shop: id số và chuỗi -> cùng shop', () => assert.equal(match()[0].voucher_id, 'normalized'));

for (const min_spend_vnd of [0, 600000]) test(`ngưỡng chuẩn hóa: ${min_spend_vnd} -> giảm đúng 60000`, () => {
 assert.equal(match({...normalized, min_spend_vnd})[0].voucherEvidence.discount_applied_vnd, 60000);
});
for (const min_spend_vnd of [600001, null, undefined, -1, 1.5, '600000', false, NaN]) {
 test(`ngưỡng chuẩn hóa: ${String(min_spend_vnd)} ${typeof min_spend_vnd} -> không ghép`, () => {
  assert.deepEqual(match({...normalized, min_spend_vnd}), []);
 });
}

for (const [price_vnd, discount_value, max_discount_vnd, expected] of [
 [2000000, 10, 150000, 150000], [1500000, 10, 150000, 150000], [600009, 10, 150000, 60000],
 [Number.MAX_SAFE_INTEGER, 99, Number.MAX_SAFE_INTEGER, 8917127262193581]
]) test(`phần trăm nguyên: ${price_vnd} x ${discount_value}% -> giảm ${expected}`, () => {
 const [deal] = match({...normalized, discount_value, max_discount_vnd}, {...product, price_vnd});
 assert.equal(deal.voucherEvidence.discount_applied_vnd, expected);
 assert.equal(deal.voucherEvidence.price_after_voucher_vnd, price_vnd - expected);
});
for (const patch of [{max_discount_vnd:undefined}, {max_discount_vnd:null}, {max_discount_vnd:0},
 {max_discount_vnd:-1}, {max_discount_vnd:'150000'}, {discount_value:0}, {discount_value:101},
 {discount_value:1.5}, {discount_value:'10'}, {discount_type:'freeship'}, {discount_type:undefined}]) {
 test(`tiền chuẩn hóa: ${JSON.stringify(patch)} -> không ghép`, () => assert.deepEqual(match({...normalized, ...patch}), []));
}
test('tiền cố định: 20000, giá còn một đồng, giảm bằng hoặc vượt giá -> đúng hoặc loại', () => {
 const v = {...normalized, discount_type:'fixed', discount_value:20000};
 assert.equal(match(v)[0].voucherEvidence.price_after_voucher_vnd, 580000);
 assert.equal(match({...v, discount_value:599999})[0].voucherEvidence.price_after_voucher_vnd, 1);
 for (const discount_value of [0, -1, 600000, 600001, null, '20000']) assert.deepEqual(match({...v, discount_value}), []);
});

test('điều kiện null: không lấy bí danh để bỏ qua điều kiện chưa biết -> loại', () => {
 for (const patch of [{min_spend_vnd:null, minimum_spend:0}, {new_user_only:null, new_customer_only:false},
  {category_ids:null, categories:[], all_categories:true}, {max_discount_vnd:null, max_value:150000},
  {terms_summary:null, description:'Điều kiện thử'}]) assert.deepEqual(match({...normalized, ...patch}), []);
});
test('khách mới: đúng đối tượng -> giảm 60000; thiếu hoặc sai đối tượng -> loại', () => {
 const v = {...normalized, new_user_only:true};
 assert.equal(match(v, {...product, is_new_customer:true})[0].voucherEvidence.discount_applied_vnd, 60000);
 for (const is_new_customer of [undefined, false, null, 'true']) assert.deepEqual(match(v, {...product, is_new_customer}), []);
 assert.deepEqual(match({...normalized, new_user_only:null}), []);
});
test('ngành: tiếng Việt trùng -> ghép; sai, thiếu, chuỗi danh sách và mảng rỗng -> loại', () => {
 const v = {...normalized, scope:'category', category_ids:['Sách']};
 assert.equal(match(v, {...product, category_id:'Sách'})[0].voucherEvidence.discount_applied_vnd, 60000);
 for (const category_id of ['book', undefined, 'Sách,book']) assert.deepEqual(match(v, {...product, category_id}), []);
 assert.deepEqual(match({...v, category_ids:[]}), []);
 assert.deepEqual(match({...v, category_ids:'book'}), []);
});

test('nguồn: thiếu, rỗng hoặc tương lai -> không nâng bậc bằng chứng', () => {
 for (const patch of [{source:null}, {source:' '}, {observed_at:undefined}, {observed_at:iso(1)},
  {code:null}, {code:'a,b'}, {voucher_id:null}, {terms_summary:' '}]) assert.deepEqual(match({...normalized, ...patch}), []);
 for (const patch of [{source:null}, {source:' '}, {observed_at:iso(1)}, {price_vnd:0}, {price_vnd:'600000'}]) {
  assert.deepEqual(match(normalized, {...product, ...patch}), []);
 }
});
test('giờ kiểm: trước ngưỡng 24 giờ -> ghép; đúng ngưỡng, sai giờ hoặc tương lai -> loại', () => {
 assert.equal(match({...normalized, checked_at:iso(-86400000 + 1)})[0].voucherEvidence.discount_applied_vnd, 60000);
 for (const checked_at of [iso(-86400000), iso(1), 'bad', null]) assert.deepEqual(match({...normalized, checked_at}), []);
});
test('hạn thật: còn một mili giây -> ghép; hết hạn, chưa bắt đầu hoặc ngừng hiển thị -> loại', () => {
 assert.equal(match({...normalized, expires_at:iso(1), starts_at:iso(0), not_before:iso(0)})[0].voucher_id, 'normalized');
 for (const patch of [{expires_at:iso(0)}, {expires_at:undefined}, {starts_at:iso(1)}, {starts_at:'bad'},
  {not_before:iso(1)}, {stop_display_at:iso(0)}]) assert.deepEqual(match({...normalized, ...patch}), []);
});
test('thanh toán và lượt thật: đủ điều kiện -> ghép; sai phương thức hoặc hết lượt -> loại', () => {
 const v = {...normalized, payment_method:'VNPAY', remain_true:true, remain:1};
 assert.equal(match(v, {...product, payment_method:'VNPAY'})[0].voucher_id, 'normalized');
 assert.deepEqual(match(v), []);
 for (const remain of [0, null, -1, '1']) assert.deepEqual(match({...v, remain}, {...product, payment_method:'VNPAY'}), []);
});
test('tải chuẩn hóa: 1000 mã khác shop trước hai mã trùng code khác id -> giữ đúng hai bằng chứng', () => {
 const invalid = Array.from({length:1000}, (_, i) => ({...normalized, voucher_id:`bad-${i}`, shop_id:13}));
 const deals = run(product, [...invalid, normalized, {...normalized, voucher_id:'other'}]);
 assert.deepEqual(deals.map(deal => deal.voucher_id), ['normalized', 'other']);
 assert.ok(deals.every(deal => deal.voucherEvidence.discount_applied_vnd === 60000));
 assert.deepEqual(run(product, invalid), []);
 for (const vouchers of [null, {}, 'SAME']) assert.deepEqual(run(product, vouchers), []);
});
}

{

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
  ['discount <= 0 || discount >= sku.price_vnd', 'discount <= 0 || discount > sku.price_vnd', sku(), voucher({discount_type: 'fixed', discount_value: 600000, max_discount_vnd: null}), null]
 ]) {
  assert.ok(source.includes(before));
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(source.replace(before, after)).toString('base64')}`);
  const oracle = fn => assert.equal(fn(item, code, {now})?.discount_applied_vnd ?? null, expected);
  oracle(matchVoucherDeal);
  assert.throws(() => oracle(mutant.matchVoucherDeal), assert.AssertionError);
 }
});
}
