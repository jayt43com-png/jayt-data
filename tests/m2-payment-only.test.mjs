// 10/12 M2: ưu đãi chỉ dành cho thẻ/ví/trả góp không được trừ vào giá cuối của mọi khách.
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCouponCandidate, PAYMENT_ONLY_RE} from '../lib/item-coupon-matcher.mjs';

const now = Date.parse('2026-12-10T05:00:00Z');
const base = {platform: 'cellphones', scope: 'platform_wide', kind: 'AMOUNT', value: 600000, min_spend: 4000000,
 expires_at: '2026-12-31T16:59:59Z', checked_at: '2026-12-10T04:00:00Z', goPath: '/go/snapshot-' + 'a'.repeat(24), code: 'CPS600'};

test('thẻ Mastercard Vikki (chữ hoa) -> không ghép', () => {
 assert.equal(normalizeCouponCandidate({...base, title: 'GIẢM NGAY 600.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI DIGITAL BANK'}, {now}), null);
});
test('trả góp, thẻ ghi nợ, ví -> không ghép', () => {
 for (const title of ['VIB trả góp 0%: giảm 1.000.000đ', 'Techcombank thẻ ghi nợ: giảm 10% tối đa 500.000đ', 'Giảm 50K khi thanh toán qua ZaloPay'])
  assert.ok(PAYMENT_ONLY_RE.test(title), title);
});
test('mã sàn thường vẫn ghép (âm tính giả = 0)', () => {
 for (const title of ['Mã Shopee 7311250K · Giảm 30% tối đa 50.000đ', 'Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ', 'Voucher Lazada Max giảm giá 6% tối đa 10K cho đơn từ 80K', 'Áp dụng cho mọi phương thức thanh toán'])
  assert.equal(PAYMENT_ONLY_RE.test(title), false, title);
 assert.ok(normalizeCouponCandidate({...base, title: 'Giảm 600K đơn từ 4 triệu'}, {now}));
});
