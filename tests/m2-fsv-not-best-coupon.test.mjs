// 11/12 M2 (M7 hỏi): mã FSV- của Shopee là freeship khách phải lưu, không gõ được -> không được làm best_coupon cho nút "Chép mã và mua".
import test from 'node:test';
import assert from 'node:assert/strict';
import {matchItemCoupons, normalizeCouponCandidate} from '../lib/item-coupon-matcher.mjs';

const now = Date.parse('2026-12-11T03:00:00Z');
const fsv = {platform: 'shopee', code: 'FSV-505453823524864', title: 'Mã Shopee đơn từ 45K', kind: 'AMOUNT', discount_type: 'amount', discount_vnd: 20000, min_spend: 45000, scope: 'platform_wide', status: 'AVAILABLE', expiresAt: '2026-12-31T16:59:59Z', goPath: '/go/snapshot-1a5e04dc25693e4741f59198', source: {checkedAt: '2026-12-11T02:00:00Z'}};
const item = {id: 'shopee:1', platform: 'shopee', status: 'AVAILABLE', priceVnd: 300000, shop_id: '9'};

test('FSV- thiếu chữ freeship ở tên/loại: không thành best_coupon', () => {
 const out = matchItemCoupons(item, [fsv], {now});
 assert.equal(out.best_coupon, null);
 assert.equal(out.price_after_coupon, null);
});

test('FSV- chỉ được nhận như freeship khi bật includeFreeship', () => {
 assert.equal(normalizeCouponCandidate(fsv, {now}), null);
});

test('mã thường cùng dữ liệu vẫn ghép được (không chặn nhầm)', () => {
 const out = matchItemCoupons(item, [{...fsv, code: 'SHOPEE20K', source: {...fsv.source, label: 'shopee.vn'}}], {now});
 assert.equal(out.best_coupon?.code, 'SHOPEE20K');
 assert.equal(out.price_after_coupon, 280000);
});
