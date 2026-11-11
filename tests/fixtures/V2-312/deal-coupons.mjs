export const now = Date.parse('2026-11-11T03:00:00Z');
export const iso = time => new Date(time).toISOString();
export function sample() {
 const checked_at = iso(now - 3600000), expires_at = iso(now + 3600000);
 const coupon = {id: 'fixture-voucher', code: 'FIXTURE', platform: 'shopee', scope: 'toan_san',
  source: 'fixture', observed_at: checked_at, checked_at, expires_at,
  classification: {kind: 'AMOUNT', discount_value: 15000, discount_percentage: null,
   max_value: null, minimum_spend: 50000, all_categories: true, categories: null, new_customer_only: false}};
 const voucher = {id: 'shopee:fixture-voucher', code: coupon.code, platform: 'shopee', status: 'AVAILABLE',
  expiresAt: expires_at, source: {label: 'fixture', checkedAt: checked_at, goPath: '/go/snapshot-fixture'}};
 const deal = {id: 'shopee:fixture-deal', platform: 'shopee', priceVnd: 239000};
 return {deal, coupons: [coupon], voucherItems: [voucher], rawSource: {id: 'fixture-deal', shop_id: 123, category: 'Sách'}, now};
}
