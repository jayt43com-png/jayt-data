export const now = Date.parse('2026-11-16T04:00:00Z');
export const coupon = (id = 'voucher-1') => ({
 id, voucher_id: id, platform: 'shopee', code: 'CUNGMA', scope: 'toan_san',
 source: 'fixture', observed_at: '2026-11-16T03:00:00Z',
 classification: {kind: 'AMOUNT', discount_value: 15000, discount_percentage: null,
  max_value: null, minimum_spend: 100000, new_customer_only: false,
  all_categories: true, categories: null}
});

export function priceSample() {
 const c = coupon();
 c.expires_at = '2026-11-16T05:00:00Z';
 const voucher = {id: 'shopee:' + c.id, code: c.code, status: 'AVAILABLE',
  source: {label: 'fixture', checkedAt: c.observed_at, goPath: '/go/snapshot-fixture-voucher'}, expiresAt: c.expires_at};
 const item = {id: 'deal-1', platform: 'shopee', priceVnd: 100000,
  goPath: '/go/snapshot-fixture-deal', price_after_coupon: 85000,
  best_coupon: {voucher_id: voucher.id, code: c.code, discount_vnd: 15000}};
 return {coupons: [c], snapshot: {shelves: [{id: 'deals', items: [item]}, {id: 'vouchers-shopee', items: [voucher]}]}};
}
