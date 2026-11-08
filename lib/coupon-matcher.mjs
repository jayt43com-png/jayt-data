import {sourceTime} from './data-window.mjs';
import {platformKey} from './fair-ranking.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {https} from './importers/shopee-csv-importer.mjs';

const text = value => typeof value === 'string' ? value.normalize('NFC').trim().toLowerCase() : '';
const integer = value => Number.isSafeInteger(value) && value >= 0;
export const itemPrice = item => {
 const price = item.observedPrice ?? item.price_vnd ?? item.priceVnd ?? item.salePrice;
 return Number.isSafeInteger(price) && price > 0 && item.priceKind !== 'VARIANT_RANGE' ? price : null;
};

// Monetary discounts only: shipping and coins are separate benefits, never cash off an item.
export function discountAmount(benefit, amount) {
 if (!integer(amount) || !benefit) return null;
 const {kind, discount_value: value, discount_percentage: percentage, max_value: cap} = benefit;
 if ([value, percentage].some(number => number != null && !integer(number))) return null;
 if (cap != null && !integer(cap)) return null;
 if (kind === 'AMOUNT' && integer(value) && value > 0 && !(percentage > 0)) return Math.min(amount, value, cap ?? amount);
 if (kind === 'PERCENT' && integer(percentage) && percentage > 0 && percentage <= 100 && !(value > 0) && integer(cap)) {
  return Math.min(amount, Math.floor(Number(BigInt(amount) * BigInt(percentage) / 100n)), cap);
 }
 return null;
}

export function matchCoupons(item, coupons = [], options = {}) {
 const now = options.now ?? Date.now();
 if (!Number.isFinite(now) || !Array.isArray(coupons)) throw Error('COUPON_MATCH_INPUT_INVALID');
 const applicable = [], rejected = [], amount = itemPrice(item), platform = platformKey(item);
 for (const coupon of coupons) {
  const reasons = [], c = coupon?.classification;
  const reject = reason => reasons.push(reason);
  if (!coupon || !c) { rejected.push({id: coupon?.id ?? null, reasons: ['CLASSIFICATION_MISSING']}); continue; }
  if (!amount) reject('SELECTED_VARIANT_PRICE_REQUIRED');
  if (platformKey(coupon) !== platform) reject('PLATFORM_MISMATCH');
  if (coupon.validation !== 'PUBLISHED' || typeof coupon.code !== 'string' || !coupon.code.trim()) reject('COUPON_NOT_VALIDATED');
  if ((coupon.fixtureOnly === true || coupon.publication === 'HELD_FIXTURE') && item.fixtureOnly !== true) reject('FIXTURE_COUPON');
  const observed = sourceTime(coupon.observed_at), start = sourceTime(coupon.not_before ?? coupon.starts_at);
  const end = sourceTime(coupon.expires_at), stop = sourceTime(coupon.stop_display_at);
  if (!(observed <= now && now - observed < 3 * 86400000)) reject('SOURCE_STALE_OR_FUTURE');
  if (!(start <= now && start < end)) reject('NOT_STARTED_OR_UNDATED');
  if (!(end > now && stop > now)) reject('EXPIRED_OR_UNDATED');
  if (!https(coupon.source_url || coupon.product_url)) reject('SOURCE_MISSING_OR_INVALID');
  if (coupon.item_id != null && String(coupon.item_id) !== String(item.id) ||
      coupon.product_url && coupon.product_url !== item.product_url) reject('PRODUCT_MISMATCH');
  if (!['shop', 'toan_san'].includes(coupon.scope)) reject('SCOPE_UNKNOWN');
  if (coupon.scope === 'shop' && (!coupon.shop_id || item.shop_id == null || String(coupon.shop_id) !== String(item.shop_id))) reject('SHOP_MISMATCH');
  if (!integer(c.minimum_spend)) reject('MINIMUM_UNKNOWN');
  else if (amount < c.minimum_spend) reject('MINIMUM_NOT_MET');
  if (c.all_categories !== true && !(Array.isArray(c.categories) && c.categories.some(category => text(category) === text(item.category))) &&
      !(c.books === true && /^(sách|sach|books)$/u.test(text(item.category)))) reject('CATEGORY_MISMATCH_OR_UNKNOWN');
  if (c.new_customer_only !== false && !(c.new_customer_only === true && options.is_new_customer === true)) reject('CUSTOMER_ELIGIBILITY_UNKNOWN');
  if (coupon.payment_method && coupon.payment_method !== options.paymentMethod) reject('PAYMENT_METHOD_REQUIRED');
  const discount = discountAmount(c, amount);
  if (!(discount > 0)) reject('MONETARY_BENEFIT_UNKNOWN');
  const gate = guardRecord(coupon, {...options, now});
  if (gate.status !== 'AVAILABLE') reasons.push(...gate.reasons);
  if (reasons.length) rejected.push({id: coupon.id ?? null, code: coupon.code, reasons: [...new Set(reasons)]});
  else applicable.push({coupon, discount_vnd: discount, reason: `Giảm ${new Intl.NumberFormat('vi-VN').format(discount)}đ; đã đối chiếu sàn, ngành, shop, giá trị đơn và thời hạn.`});
 }
 applicable.sort((a, b) => b.discount_vnd - a.discount_vnd || sourceTime(a.coupon.expires_at) - sourceTime(b.coupon.expires_at) || String(a.coupon.id).localeCompare(String(b.coupon.id)));
 return {applicable, rejected};
}
