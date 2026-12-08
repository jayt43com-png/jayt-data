import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {liveCouponToStackCoupon, buildDealFinalPriceView} from '../lib/deals-final-price-view.mjs';

const NOW = Date.parse('2026-12-08T10:00:00Z');
const shopCoupon = (o = {}) => ({platform: 'Shopee', title: '[Deerma Official Store]-Giảm 30,000 VNĐ cho đơn tối thiểu 200,000 VNĐ', description: 'Chỉ áp tại gian hàng Deerma Official Store. Đơn tối thiểu 200.000đ.', code: 'DEER30', discount_type: 'amount', scope: 'shop', shopId: '324877062', benefit_vnd: 30000, min_spend_vnd: 200000, min_known: true, expires_at: '2026-12-20T00:00:00Z', ...o});

test('ma shop co shopId duoc chuyen sang scope shop (ten shop trong ngoac khong bi coi la doi tac thanh toan)', () => {
  const c = liveCouponToStackCoupon(shopCoupon(), NOW);
  assert.equal(c.scope, 'shop'); assert.equal(c.shop_id, '324877062'); assert.equal(c.value, 30000);
});

test('ma shop: khong shopId, shop Tiki gia, the/ngan hang, khach moi -> bo', () => {
  assert.equal(liveCouponToStackCoupon(shopCoupon({shopId: null}), NOW), null);
  assert.equal(liveCouponToStackCoupon(shopCoupon({shopId: 'tiki-brand-1'}), NOW), null);
  assert.equal(liveCouponToStackCoupon(shopCoupon({description: 'Thanh toán thẻ VPBank'}), NOW), null);
  assert.equal(liveCouponToStackCoupon(shopCoupon({description: 'Chỉ cho khách hàng mới'}), NOW), null);
});

test('ma shop chi ghep dung gian hang', () => {
  const rules = JSON.parse(readFileSync(new URL('../config/stacking-rules.json', import.meta.url), 'utf8'));
  const pool = [liveCouponToStackCoupon(shopCoupon(), NOW)];
  const hit = buildDealFinalPriceView({platform: 'Shopee', priceVnd: 300000, shop_id: '324877062'}, pool, rules, {now: NOW});
  assert.equal(hit?.savedVnd, 30000);
  const miss = buildDealFinalPriceView({platform: 'Shopee', priceVnd: 300000, shop_id: '1'}, pool, rules, {now: NOW});
  assert.equal(miss, null);
});
