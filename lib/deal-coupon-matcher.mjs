import {sourceTime} from './data-window.mjs';
import {platformKey} from './fair-ranking.mjs';
import {classifyCoupon} from './coupon-benefits.mjs';
import {discountAmount} from './coupon-matcher.mjs';
import {effectivePrice} from './effective-price.mjs';

const HOUR = 3600000;

export function determineCouponScope(coupon, classification) {
 if (coupon.scope === 'shop' || (coupon.shop_id != null && coupon.shop_id !== 0 && coupon.shop_id !== '0')) {
  return 'một shop';
 }
 if (coupon.scope === 'category' || coupon.scope === 'nganh' ||
     classification?.all_categories === false ||
     (Array.isArray(classification?.categories) && classification.categories.length > 0) ||
     classification?.books === true) {
  return 'ngành';
 }
 return 'toàn sàn';
}

// 14/11 root cause of "0 coupons match any product": the AccessTrade offer feed gives only "Giảm X cho đơn tối thiểu Y" + shop,
// so every coupon had new_customer_only = null and all_categories = null and the strict gate refused all 4,995. A SHOP voucher whose whole stated
// condition is exactly that template (no new-buyer, payment, app, livestream or follow wording) is, by its own terms, open to every buyer for the whole shop.
const SHOP_TEMPLATE = /^giảm\s+[\d.,]+\s*(?:vnđ|vnd|đ|%)?(?:\s*[-–]?\s*tối đa\s+[\d.,]+\s*(?:vnđ|vnd|đ)?)?\s+cho đơn(?: hàng)? tối thiểu\s+[\d.,]+\s*(?:vnđ|vnd|đ)?\s*\.?$/iu;
const RESTRICTION = /(mới|lần đầu|thanh toán|ví |thẻ|ngân hàng|ứng dụng|\bapp\b|livestream|video|theo dõi|follow|chỉ áp|giới hạn|sản phẩm|danh mục|ngành)/iu;
export function openShopVoucher(coupon) {
 if (coupon?.scope !== 'shop' || !coupon.shop_id) return false;
 const raw = String(coupon.description ?? coupon.title ?? '').replace(/^\s*\[[^\]]*\]\s*-?\s*/u, '').trim();
 return SHOP_TEMPLATE.test(raw) && !RESTRICTION.test(raw);
}
export function matchBestCouponForDeal(deal, {coupons = [], voucherItems = [], rawSource = null, now = Date.now()} = {}) {
 if (!deal || !Number.isSafeInteger(deal.priceVnd) || deal.priceVnd <= 0) return null;
 const dealPlatform = platformKey(deal);
 if (!dealPlatform) return null;

 const candidates = [];

 for (const coupon of coupons) {
  if (platformKey(coupon) !== dealPlatform) continue;

  // 1. Mã phải tồn tại trong kho mã của snapshot
  const voucher = voucherItems.find(v => v.code === coupon.code &&
   v.id === `${dealPlatform}:${coupon.id}`);
  if (!voucher || voucher.status !== 'AVAILABLE' || !voucher.source?.goPath ||
      coupon.optimizerStatus === 'RECHECK_REQUIRED' || coupon.payment_method) continue;

  // 2. Mã còn hạn tại thời điểm dựng
  const voucherExp = sourceTime(voucher.expiresAt);
  const couponExp = sourceTime(coupon.expires_at);
  if (!(voucherExp > now && couponExp > now)) continue;
  if (coupon.stop_display_at != null && !(sourceTime(coupon.stop_display_at) > now)) continue;
  if (coupon.not_before != null && !(sourceTime(coupon.not_before) <= now)) continue;
  if (coupon.starts_at != null && !(sourceTime(coupon.starts_at) <= now)) continue;

  // 3. Mã checked_at không quá 24 giờ
  const checkedAt = sourceTime(coupon.checked_at ?? coupon.observed_at ?? coupon.observedAt ?? coupon.rechecked_at ?? voucher.source?.checkedAt);
  if (!Number.isFinite(checkedAt) || checkedAt > now || (now - checkedAt) > 24 * HOUR) continue;

  // 4. Phân loại mã: chỉ mã tiền mặt (AMOUNT, PERCENT), không nhận mã chỉ dành cho khách mới
  const base = coupon.classification ?? classifyCoupon(coupon, coupon);
  if (!base || (base.kind !== 'AMOUNT' && base.kind !== 'PERCENT')) continue;
  const open = openShopVoucher(coupon);
  const c = open ? {...base, new_customer_only: base.new_customer_only ?? false, all_categories: base.all_categories ?? true} : base;
  if (c.new_customer_only !== false) continue;

  // 5. Điều kiện giá trị tối thiểu: min_spend <= giá deal
  const minSpend = c.minimum_spend;
  if (!Number.isSafeInteger(minSpend) || minSpend < 0 || minSpend > deal.priceVnd) continue;

  // 6. Phạm vi shop / ngành
  if (!['toan_san', 'platform_wide', 'shop', 'category'].includes(coupon.scope)) continue;
  if (coupon.item_id != null && String(coupon.item_id) !== String(rawSource?.id) ||
      coupon.product_url && coupon.product_url !== rawSource?.product_url) continue;
  if (coupon.scope === 'shop' || coupon.shop_id != null && ![0, '0'].includes(coupon.shop_id)) {
   if (!coupon.shop_id || rawSource?.shop_id == null || String(coupon.shop_id) !== String(rawSource.shop_id)) continue;
  }
  if (coupon.scope === 'category' || c.all_categories !== true) {
   if (Array.isArray(c.categories) && c.categories.length > 0) {
    if (!rawSource?.category || !c.categories.some(cat => String(cat).trim().toLowerCase() === String(rawSource.category).trim().toLowerCase())) continue;
   } else if (c.books === true) {
    if (!/^(sách|sach|books)$/iu.test(String(rawSource?.category ?? ''))) continue;
   } else continue;
  }

  // 7. Tính actual_discount
  const discount = discountAmount(c, deal.priceVnd);
  if (!Number.isSafeInteger(discount) || discount <= 0 || discount >= deal.priceVnd) continue;

  const scope = determineCouponScope(coupon, c);
  const expiresAt = new Date(Math.min(voucherExp, couponExp,
   coupon.stop_display_at == null ? Infinity : sourceTime(coupon.stop_display_at))).toISOString();

  candidates.push({
   voucher,
   coupon,
   discount_vnd: discount,
   expires_at: expiresAt,
   checked_at: new Date(checkedAt).toISOString(),
   scope
  });
 }

 if (!candidates.length) return null;

 // Chọn max(actual_discount), hòa thì ưu tiên mã còn hạn lâu hơn, sau đó mã code
 candidates.sort((a, b) => b.discount_vnd - a.discount_vnd ||
  sourceTime(b.expires_at) - sourceTime(a.expires_at) ||
  String(a.voucher.code).localeCompare(String(b.voucher.code)));

 const best = candidates[0];
 // Eligibility was checked above, including snapshot voucher identity and scope.
 // Pass the discounted item price so shipping stays separate, without reapplying a coupon.
 const priceSource = rawSource?.source != null ? rawSource :
  {source: deal.source?.label, observed_at: deal.source?.checkedAt};
 const calculation = effectivePrice({priceVnd: deal.priceVnd - best.discount_vnd,
  source: priceSource.source, observed_at: priceSource.observed_at ?? priceSource.observedAt},
 {now, shipping: rawSource?.shipping});
 return {...best, calculation: calculation ? {...calculation, price: deal.priceVnd,
  coupon: {voucher_id: best.voucher.id, discount: best.discount_vnd},
  breakdown: [{kind: 'ITEM', amount: deal.priceVnd}, {kind: 'COUPON', amount: -best.discount_vnd},
   ...calculation.breakdown.slice(2)]} : null};
}

function attachShelfCoupons(shelf, snapshot, {coupons = [], sources = new Map(), voucherItemsByPlatform, now = Date.now()} = {}) {
 if (!shelf || !Array.isArray(shelf.items)) return;

 for (const item of shelf.items) {
  const platform = platformKey(item);
  const voucherItems = voucherItemsByPlatform.get(platform) ?? [];
  const rawSource = sources.get(item.id);

  const best = matchBestCouponForDeal(item, {coupons, voucherItems, rawSource, now});
  if (best) {
   item.best_coupon = {
    voucher_id: best.voucher.id,
    code: best.voucher.code,
    discount_vnd: best.discount_vnd,
    expires_at: best.expires_at,
    source: {
     label: best.voucher.source.label,
     checkedAt: best.checked_at,
     goPath: best.voucher.source.goPath
    }
   };
   item.price_after_coupon = best.calculation?.itemPrice ?? item.priceVnd - best.discount_vnd;
   item.coupon_scope = best.scope;
  } else {
   delete item.best_coupon;
   delete item.price_after_coupon;
   delete item.coupon_scope;
  }
 }
}

export function attachDealCoupons(snapshot, {coupons = [], sources = new Map(), now = Date.now()} = {}) {
 if (!snapshot || !Array.isArray(snapshot.shelves)) return;

 const voucherItemsByPlatform = new Map();
 for (const shelf of snapshot.shelves) {
  if (shelf.id.startsWith('vouchers-')) {
   const platform = shelf.id.slice('vouchers-'.length);
   voucherItemsByPlatform.set(platform, shelf.items);
  }
 }

 const dealsShelf = snapshot.shelves.find(s => s.id === 'deals');
 if (dealsShelf) {
  attachShelfCoupons(dealsShelf, snapshot, {coupons, sources, voucherItemsByPlatform, now});
 }
 const quickPicks = snapshot.shelves.find(s => s.id === 'quick-picks');
 if (quickPicks) {
  attachShelfCoupons(quickPicks, snapshot, {coupons, sources, voucherItemsByPlatform, now});
 }
}
