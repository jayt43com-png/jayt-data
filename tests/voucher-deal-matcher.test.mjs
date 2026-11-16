import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchVoucherDeals} from '../lib/vouchers/voucher-deal-matcher.mjs';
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
