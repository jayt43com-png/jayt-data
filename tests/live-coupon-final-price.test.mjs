import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {liveCouponToStackCoupon, singleCodeRulesFor, buildDealFinalPriceView} from '../lib/deals-final-price-view.mjs';

const NOW = Date.parse('2026-12-08T01:00:00Z');
const rules = JSON.parse(readFileSync(new URL('../config/stacking-rules.json', import.meta.url), 'utf8'));
const base = {platform: 'CellphoneS', scope: 'toan_san', min_known: true, min_spend_vnd: 1000000, expires_at: '2026-12-31T16:59:59.000Z', title: 'Giảm 400.000đ', description: 'Áp tại CellphoneS'};

test('liveCouponsMulti -> mã tính giá: tiền, %, freeship', () => {
 assert.deepEqual(
  [liveCouponToStackCoupon({...base, discount_type: 'amount', benefit_vnd: 400000}, NOW)].map(c => [c.scope, c.type, c.value, c.min_spend, c.max_discount]),
  [['platform', 'fixed', 400000, 1000000, null]]);
 const pct = liveCouponToStackCoupon({...base, discount_type: 'percent', pct: 10, upto: 500000}, NOW);
 assert.deepEqual([pct.type, pct.value, pct.max_discount], ['percent', 10, 500000]);
 const ship = liveCouponToStackCoupon({...base, discount_type: 'freeship', isFreeship: true, benefit_vnd: 25000}, NOW);
 assert.equal(ship.scope, 'freeship');
});

test('loại mã không phải ai cũng hưởng hoặc thiếu căn cứ', () => {
 const bo = [
  {...base, discount_type: 'amount', benefit_vnd: 3000000, title: 'Giảm 3 triệu thanh toán bằng thẻ Techcombank'},
  {...base, discount_type: 'amount', benefit_vnd: 50000, description: 'Chỉ cho khách hàng mới'},
  {...base, discount_type: 'amount', benefit_vnd: 50000, min_known: false},
  {...base, discount_type: 'amount', benefit_vnd: 50000, expires_at: '2026-12-01T00:00:00Z'},
  {...base, discount_type: 'percent', pct: 10, upto: null},
  {...base, discount_type: 'amount', benefit_vnd: 0},
  {...base, discount_type: 'amount', benefit_vnd: 50000, scope: 'shop'},
  {...base, discount_type: 'percent', pct: 5, upto: 1000000, title: '[Nam Á Bank] Voucher CellphoneS giảm 5%'},
  {...base, discount_type: 'amount', benefit_vnd: 400000, title: '[Home Credit] Voucher CellphoneS giảm 400K'},
  {...base, platform: 'Lazada', discount_type: 'percent', pct: 10, upto: 75000, title: 'Voucher Lazada Max giảm 10% tối đa 75K'},
  {...base, platform: 'TikTok', discount_type: 'amount', benefit_vnd: 50000, title: 'Voucher TikTok Shop giảm 50K', description: 'Thanh toán bằng thẻ JCB'},
  null
 ];
 for (const c of bo) assert.equal(liveCouponToStackCoupon(c, NOW), null, JSON.stringify(c));
});

test('sàn chưa xác minh luật ghép: đúng 1 mã, không ví; Shopee giữ nguyên luật đã xác minh', () => {
 const cps = singleCodeRulesFor(rules, 'cellphones');
 assert.equal(cps.platforms.CellphoneS.maxAny, 1);
 assert.equal(cps.platforms.CellphoneS.walletOffer, false);
 assert.equal(cps.platforms.CellphoneS.verifiedScope, 'single_code');
 assert.equal(singleCodeRulesFor(rules, 'shopee'), rules);
 assert.equal(rules.platforms.CellphoneS.verified, false, 'không sửa tệp luật gốc');
});

test('Shopee (luật đã xác minh) có giá sau mã toàn sàn; sàn chưa xác minh vẫn không ghi giá', () => {
 const shopee = liveCouponToStackCoupon({...base, platform: 'Shopee', id: 's1', discount_type: 'amount', benefit_vnd: 20000, min_spend_vnd: 150000, title: 'Mã Shopee giảm 20K', description: 'Toàn sàn'}, NOW);
 const fpv = buildDealFinalPriceView({platform: 'shopee', priceVnd: 200000}, [shopee], rules, {now: NOW});
 assert.ok(fpv, 'phải có giá sau mã');
 assert.equal(fpv.finalPriceVnd, 180000);
 assert.equal(buildDealFinalPriceView({platform: 'shopee', priceVnd: 100000}, [shopee], rules, {now: NOW}), null, 'chưa đủ đơn tối thiểu');
 const cps = liveCouponToStackCoupon({...base, id: 'c1', discount_type: 'amount', benefit_vnd: 400000}, NOW);
 assert.equal(buildDealFinalPriceView({platform: 'cellphones', priceVnd: 12000000}, [cps], rules, {now: NOW}), null);
});
test('export-studio-bundle nạp liveCouponsMulti vào kho tính giá', () => {
 const src = readFileSync(new URL('../scripts/export-studio-bundle.mjs', import.meta.url), 'utf8');
 assert.match(src, /liveCouponsMulti\.filter\(duCanCuGia\)\.map\(c => liveCouponToStackCoupon\(c, now\)\)/);
 assert.match(src, /attachFinalPriceViews\(snapshot\.shelves, finalPricePool,/);
});
