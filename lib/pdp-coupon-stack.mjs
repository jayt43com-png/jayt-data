import {sourceTime} from './data-window.mjs';

// V2-10820: item + code = the price the shopper really pays, per platform. A code applies only on its own platform (a shop code only to that shop), when it
// was checked within 24 hours, has not expired and its minimum spend is met. final_price_vnd = price_vnd - coupon_saving_vnd, always; the deepest code wins.
const DAY = 86400000, whole = value => Number.isSafeInteger(value) && value > 0;
function discountOf(coupon, price) {
 if (whole(coupon.discount_vnd)) return coupon.discount_vnd;
 const pct = Number(coupon.discount_percentage);
 if (!(pct > 0 && pct <= 100)) return 0;
 const raw = Math.floor(price * pct / 100);
 return whole(coupon.max_value_vnd) ? Math.min(raw, coupon.max_value_vnd) : raw;
}
function usable(coupon, offer, now) {
 if (!coupon || coupon.platform !== offer.platform) return 0;
 if (coupon.scope === 'shop' && (!coupon.shop_id || coupon.shop_id !== offer.shop_id)) return 0;
 const checked = sourceTime(coupon.checked_at), expires = sourceTime(coupon.expires_at);
 if (!(checked <= now && now - checked <= DAY) || !(expires > now)) return 0;
 if ((coupon.min_spend_vnd ?? 0) > offer.price_vnd) return 0;
 const saving = discountOf(coupon, offer.price_vnd);
 return saving > 0 && saving < offer.price_vnd ? saving : 0;
}
export function pdpCouponStack({offers = [], coupons = [], now = Date.now()} = {}) {
 const list = (Array.isArray(coupons) ? coupons : []).filter(Boolean);
 const stack = (Array.isArray(offers) ? offers : []).filter(offer => offer && whole(offer.price_vnd) && offer.platform).map(offer => {
  let best = null;
  for (const coupon of list) {
   const saving = usable(coupon, offer, now);
   if (saving && (!best || saving > best.saving || saving === best.saving && String(coupon.voucher_id) < String(best.coupon.voucher_id))) best = {coupon, saving};
  }
  return {platform: offer.platform, item_id: offer.item_id, price_vnd: offer.price_vnd, go_path: offer.go_path,
   coupon: best ? {voucher_id: best.coupon.voucher_id, code: best.coupon.code, scope: best.coupon.scope, discount_vnd: best.saving, checked_at: best.coupon.checked_at, expires_at: best.coupon.expires_at} : null,
   coupon_saving_vnd: best ? best.saving : 0, final_price_vnd: offer.price_vnd - (best ? best.saving : 0)};
 }).sort((a, b) => a.final_price_vnd - b.final_price_vnd || a.platform.localeCompare(b.platform) || String(a.item_id).localeCompare(String(b.item_id)));
 return {stack, cheapest_platform: stack[0]?.platform ?? null, final_price_vnd: stack[0]?.final_price_vnd ?? null};
}
