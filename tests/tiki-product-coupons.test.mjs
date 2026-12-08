import test from 'node:test';
import assert from 'node:assert/strict';
import {tikiIds, toApplicable, applyTikiCoupons, attachTikiCoupons} from '../scripts/tiki-product-coupons.mjs';

const NOW = Date.parse('2026-12-08T10:00:00Z');
const EXP = Math.floor(Date.parse('2026-12-31T16:59:59Z') / 1000);
const rule = (o) => ({status: 'active', out_of_stock: false, coupon_code: 'C', expired_at: EXP, tags: [], seller_id: 0, rule_id: 1, ...o});

test('tikiIds lay mpid/spid tu sourceUrl', () => {
  assert.deepEqual(tikiIds('https://tiki.vn/x-p73124602.html?spid=1734499'), {mpid: '73124602', spid: '1734499'});
  assert.deepEqual(tikiIds('https://tiki.vn/x-p5.html'), {mpid: '5', spid: '5'});
  assert.equal(tikiIds('https://tiki.vn/khac'), null);
});

test('toApplicable: phan tram co tran, so tien, het han, khach moi, chua du don', () => {
  assert.equal(toApplicable(rule({simple_action: 'by_percent', discount_amount: 10, discount_max: 5000, min_amount: 30000}), 97500, NOW).save_vnd, 5000);
  assert.equal(toApplicable(rule({simple_action: 'by_percent', discount_amount: 10, discount_max: null, min_amount: 0}), 40000, NOW).save_vnd, 4000);
  assert.equal(toApplicable(rule({simple_action: 'cart_fixed', discount_amount: 20000, min_amount: 500000}), 400000, NOW).eligible, false);
  assert.equal(toApplicable(rule({simple_action: 'cart_fixed', discount_amount: 8000, tags: ['KH mới']}), 300000, NOW).new_user_only, true);
  assert.equal(toApplicable(rule({simple_action: 'cart_fixed', discount_amount: 8000, expired_at: 1}), 300000, NOW), null);
  assert.equal(toApplicable(rule({simple_action: 'cart_fixed', discount_amount: 8000, status: 'inactive'}), 300000, NOW), null);
  assert.equal(toApplicable(rule({simple_action: 'cart_fixed', discount_amount: 8000, seller_id: 13868}), 300000, NOW).scope, 'shop');
});

test('applyTikiCoupons: chon ma ai cung dung bot nhieu nhat, khong tru ma khach moi', () => {
  const deal = {platform: 'Tiki', priceVnd: 600000};
  const out = applyTikiCoupons(deal, [
    rule({coupon_code: 'NEW', simple_action: 'cart_fixed', discount_amount: 50000, tags: ['KH mới']}),
    rule({coupon_code: 'A', simple_action: 'cart_fixed', discount_amount: 10000, min_amount: 500000}),
    rule({coupon_code: 'B', simple_action: 'cart_fixed', discount_amount: 20000, min_amount: 500000, short_title: 'Giảm 20K'}),
    rule({coupon_code: 'BIG', simple_action: 'cart_fixed', discount_amount: 300000, min_amount: 2000000}),
  ], NOW);
  assert.equal(out.best_coupon.code, 'B');
  assert.equal(out.price_after_coupon, 580000);
  assert.equal(out.final_price_view.finalPriceVnd, 580000);
  assert.equal(out.final_price_view.steps[0].code, 'B');
  assert.equal(out.coupons_applicable.length, 4);
  assert.equal(out.coupons_applicable.find((x) => x.code === 'NEW').condition_text, 'Chỉ cho tài khoản Tiki mới');
});

test('applyTikiCoupons: chi co ma khach moi -> khong co gia sau ma; deal da co final_price_view giu nguyen', () => {
  const only = applyTikiCoupons({platform: 'Tiki', priceVnd: 400000}, [rule({simple_action: 'cart_fixed', discount_amount: 8000, tags: ['KH mới']})], NOW);
  assert.equal(only.final_price_view, undefined); assert.equal(only.coupons_applicable.length, 1);
  const fpv = {finalPriceVnd: 1};
  assert.equal(applyTikiCoupons({platform: 'Tiki', priceVnd: 400000, final_price_view: fpv}, [rule({simple_action: 'cart_fixed', discount_amount: 8000})], NOW).final_price_view, fpv);
});

test('attachTikiCoupons: chi dong vao deal Tiki, dem bao cao', async () => {
  const bundle = {liveDealsMulti: [{platform: 'Tiki', priceVnd: 100000, sourceUrl: 'x-p1.html'}, {platform: 'Shopee', priceVnd: 100000}, {platform: 'Tiki', priceVnd: 100000, sourceUrl: 'x-p2.html'}]};
  const fetcher = async (d) => (d.sourceUrl === 'x-p1.html' ? [rule({simple_action: 'cart_fixed', discount_amount: 5000})] : null);
  const rep = await attachTikiCoupons(bundle, {fetcher, now: NOW});
  assert.deepEqual([rep.tiki, rep.read, rep.failed, rep.withPrice], [2, 1, 1, 1]);
  assert.equal(bundle.liveDealsMulti[0].final_price_view.finalPriceVnd, 95000);
  assert.equal(bundle.liveDealsMulti[1].final_price_view, undefined);
});
