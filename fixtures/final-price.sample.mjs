// TEST ONLY: identities/prices below extend the existing overlap stress fixture.
// They are not captured offers, real coupons, or publishable comparison evidence.
import {overlapping105, now} from '../tests/fixtures/multiplatform-105.mjs';
export {now};
export async function finalPriceSample() {
 const records = (await overlapping105()).filter(row => Number(row.model.slice(5)) < 10);
 return {schema: 'jayt-final-price-input-v1', fixtureOnly: true,
  fixtureNote: '10 synthetic canonical groups across 5 platforms; never real-feed acceptance.', records};
}
export function sampleCoupon(item, patch = {}) {
 return {id: 'TESTONLY-COUPON', code: 'TESTONLY20', platform: item.platform, merchant: item.platform,
  fixtureOnly: true, validation: 'PUBLISHED', scope: 'toan_san', shop_id: null,
  source_url: item.product_url, affiliate_url: item.aff_link, affiliateEvidence: item.affiliateEvidence,
  observed_at: item.observed_at || item.observedAt, not_before: '2026-11-06T00:00:00Z',
  expires_at: '2026-11-08T00:00:00Z', stop_display_at: '2026-11-08T00:00:00Z',
  description: 'Mã tự dựng chỉ để kiểm thử, không xuất bản.',
  classification: {kind: 'AMOUNT', discount_value: 20000, discount_percentage: null, max_value: null,
   minimum_spend: 0, all_categories: true, categories: null, new_customer_only: false}, ...patch};
}
export function sampleWallet(item, patch = {}, offerPatch = {}) {
 return {entryMode: 'MANUAL', productId: item.id, sourceUrl: item.product_url,
  observedAt: item.observed_at || item.observedAt, reviewUntil: '2026-11-08T00:00:00Z',
  offers: [{id: 'TESTONLY-PAYMENT', kind: 'AMOUNT', paymentMethod: 'TESTONLY-WALLET',
   minimum_spend: 0, discount_value: 10000, starts_at: '2026-11-06T00:00:00Z',
   expires_at: '2026-11-08T00:00:00Z', stackableWithCoupons: true, ...offerPatch}], ...patch};
}
