import {itemPrice, matchCoupons} from './coupon-matcher.mjs';
import {sourceTime} from './data-window.mjs';

const hasSource = record => typeof record?.source === 'string' && record.source.trim().length > 0;

// Shipping is a separate cost; coins and cashback are not treated as cash.
export function effectivePrice(item, {coupons = [], shipping = null, now = Date.now(), ...options} = {}) {
 if (!item || !Number.isFinite(now)) return null;
 const price = itemPrice(item);
 if (price === null || !hasSource(item) || !(sourceTime(item.observed_at) <= now) ||
     item.expires_at != null && !(sourceTime(item.expires_at) > now)) return null;
 // Adapt contract scopes to the legacy matcher without widening category eligibility.
 const normalizedCoupons = (Array.isArray(coupons) ? coupons : []).map(coupon => coupon?.scope === 'platform_wide' ?
  {...coupon, scope: 'toan_san'} : coupon?.scope === 'category' ?
  {...coupon, scope: 'toan_san', classification: {...coupon.classification, all_categories: false}} : coupon);
 const candidates = matchCoupons(item, normalizedCoupons, {now, ...options}).applicable
  .filter(({coupon, discount_vnd}) => {
   const checked = sourceTime(coupon.checked_at ?? coupon.observed_at);
   return typeof coupon.voucher_id === 'string' && coupon.voucher_id.trim().length > 0 &&
    checked <= now && now - checked < 86400000 && discount_vnd < price;
  })
  .sort((a, b) => b.discount_vnd - a.discount_vnd || sourceTime(b.coupon.expires_at) - sourceTime(a.coupon.expires_at));
 const best = candidates[0], discount = best?.discount_vnd ?? 0;
 const validShipping = shipping && Number.isSafeInteger(shipping.fee) && shipping.fee >= 0 &&
  Number.isSafeInteger(shipping.discount) && shipping.discount >= 0 && hasSource(shipping) &&
  sourceTime(shipping.observed_at) <= now && sourceTime(shipping.expires_at) > now &&
  Number.isSafeInteger(price - discount + Math.max(0, shipping.fee - shipping.discount));
 const shippingFee = validShipping ? shipping.fee : null;
 const shippingDiscount = validShipping ? Math.min(shipping.fee, shipping.discount) : null;
 return {price, coupon: best ? {voucher_id: best.coupon.voucher_id, discount} : null,
  itemPrice: price - discount, shippingFee, shippingDiscount,
  effectivePrice: validShipping ? price - discount + (shippingFee - shippingDiscount) : null,
  breakdown: [{kind: 'ITEM', amount: price}, {kind: 'COUPON', amount: -discount},
   ...(validShipping ? [{kind: 'SHIPPING', amount: shippingFee}, {kind: 'FREESHIP', amount: -shippingDiscount}] : [])],
  omitted: ['COINS', 'CASHBACK']};
}
