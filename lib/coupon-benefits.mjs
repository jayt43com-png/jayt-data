import {sourceTime} from './data-window.mjs';
import {voucherMinimumFromContent} from './vouchers/voucher-normalizer.mjs';

const plain = value => typeof value === 'string' ? value.normalize('NFC').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
const present = value => value !== undefined && value !== null && value !== '';
export function couponNumber(value) {
 if (!present(value)) return null;
 return (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
}
function amount(text, pattern) {
 const matches = [...text.matchAll(pattern)];
 if (matches.length !== 1) return null;
 const [, digits, unit] = matches[0];
 if (!/^(?:\d+|\d{1,3}(?:[.]\d{3})+|\d{1,3}(?:[,]\d{3})+)$/.test(digits)) return null;
 return Number(digits.replace(/[.,]/g, '')) * (/^(k|nghìn)$/iu.test(unit) ? 1000 : 1);
}

// Only explicit source fields or unambiguous phrases. No category/benefit guesses
// from merchant, coupon code, product name or a product feed.
export function classifyCoupon(row, coupon = {}) {
 const get = key => coupon[key] ?? row[key];
 const title = plain(row.name), description = plain(coupon.coupon_desc), terms = plain(row.content);
 const text = [title, description, terms].filter(Boolean).join(' ');
 const benefitText = description || title;
 const ship = /\bfreeship\b|miễn phí (?:vận chuyển|giao hàng|ship)/iu;
 const negatedShip = /(?:không|chưa|hết|ngoại trừ|trừ|không bao gồm)\s+(?:có\s+|còn\s+|áp dụng\s+)?(?:mã\s+)?(?:freeship|miễn phí (?:vận chuyển|giao hàng|ship))/iu.test(text);
 const freeship = typeof get('freeship') === 'boolean' ? get('freeship') : negatedShip ? false : ship.test(text) ? true : null;
 const monetary = couponNumber(get('discount_value')), percent = couponNumber(get('discount_percentage'));
 const value = monetary === null || monetary === 0 ? amount(benefitText, /giảm\s+([\d.,]+)\s*(k|nghìn|đ|₫|vnd)(?![\p{L}\d])/giu) ?? monetary : monetary;
 const percentage = percent === null || percent === 0 ? amount(benefitText, /giảm\s+(\d+)\s*(%)/giu) ?? percent : percent;
 const tiki = ['tiki', 'tikivn'].includes(row.merchant ?? row.platform);
 const minimumIn = text => tiki ? voucherMinimumFromContent(text) : amount(text, /(?:đơn(?: hàng)? (?:từ|tối thiểu))\s+([\d.,]+)\s*(k|nghìn|đ|₫|vnd)(?![\p{L}\d])/giu);
 // Captured AT rows use min_spend=0 as a placeholder despite a positive
 // minimum in their terms. Preserve the explicit terms instead of promising 0.
 const minimumFor = (source, text) => {
  const value = couponNumber(source.minimum_spend ?? source.min_spend);
  return value === null || value === 0 ? minimumIn(text) ?? value : value;
 };
 // Tiki names/descriptions can be truncated at the decimal point (1.8 triệu -> 1đ).
 // Full content recovers placeholders and enforces stricter minimums.
 const tikiMinimum = () => {
  const value = couponNumber(coupon.minimum_spend ?? coupon.min_spend);
  if (value !== null && value !== 0) return Math.max(value, minimumIn(terms) ?? value);
  const rowValue = couponNumber(row.minimum_spend ?? row.min_spend);
  const full = rowValue === null || rowValue === 0 ? minimumIn(terms) : Math.max(rowValue, minimumIn(terms) ?? rowValue), perCode = minimumIn(description);
  // A stricter per-code condition still applies; a shortened label cannot lower CONTENT.
  return full === null || perCode === null ? full : Math.max(full, perCode);
 };
 const minimum = tiki ? tikiMinimum() : minimumFor(coupon, description) ?? minimumFor(row, terms);
 const capIn = text => amount(text, /tối đa\s+([\d.,]+)\s*(k|nghìn|đ|₫|vnd)(?![\p{L}\d])/giu);
 const cap = couponNumber(coupon.max_value) ?? capIn(description) ?? couponNumber(row.max_value) ?? capIn(title);
 const coinValue = couponNumber(get('coin_value')), coinPercentage = couponNumber(get('coin_percentage')), coinCap = couponNumber(get('coin_cap'));
 const coins = coinValue > 0 || coinPercentage > 0 || /hoàn\s+(?:[\d.,]+\s*%?\s*)?xu/iu.test(benefitText) ? true : null;
 // Resolve each eligibility condition at coupon level before row defaults.
 const categoriesFor = (source, text) => {
  const names = Array.isArray(source.categories) ? source.categories.flatMap(category => typeof category === 'string' ? [category] : [category?.category_name_show]).filter(Boolean).map(plain) : [];
  const categories = names.length ? names : plain(source.category) ? [plain(source.category)] : null;
  const books = categories?.some(category => /^(?:sách|books|nhà sách tiki)(?:\s*>|$)/iu.test(category)) || /(?:chỉ )?áp dụng (?:cho )?(?:ngành |danh mục )?sách(?:\s|[.,;]|$)/iu.test(text) ? true : null;
  if (categories || books) return {categories: categories ?? ['Sách'], books, all_categories: false};
  return /(?:mọi ngành|tất cả (?:ngành hàng|danh mục))/iu.test(text) ? {categories: null, books: null, all_categories: true} : null;
 };
 const {categories, books, all_categories: allCategories} = categoriesFor(coupon, description) ?? categoriesFor(row, terms) ?? {categories: null, books: null, all_categories: null};
 const customerFor = (source, text) => typeof source.new_customer_only === 'boolean' ? source.new_customer_only : /(?:chỉ (?:áp dụng |dành )?cho|dành (?:riêng )?cho) (?:khách hàng mới|người (?:dùng|mua) mới)|đơn (?:hàng )?đầu tiên/iu.test(text) ? true : /(?:mọi|tất cả) khách hàng/iu.test(text) ? false : null;
 const newCustomer = customerFor(coupon, description) ?? customerFor(row, title + ' ' + terms);
 const kind = freeship === true ? 'FREESHIP' : coins === true ? 'COINS' : value > 0 && percentage > 0 ? 'AMBIGUOUS' : value > 0 ? 'AMOUNT' : percentage > 0 ? 'PERCENT' : null;
 return {kind, freeship, money_off: value > 0 ? true : null, percent_off: percentage > 0 ? true : null, coins, books,
  new_customer_only: newCustomer, categories: categories ?? (books ? ['Sách'] : null), all_categories: allCategories,
  discount_value: value, discount_percentage: percentage, max_value: cap, minimum_spend: minimum,
  coin_value: coinValue, coin_percentage: coinPercentage, coin_cap: coinCap};
}

const vnd = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
// basket: {amount, coupons, now, shipping_fee?, category?, shop_id?, is_new_customer?}
// Unknown eligibility/caps never become a guaranteed saving. Coins are not cash.
export function bestCouponForBasket(basket, platform) {
 if (!basket || !Number.isSafeInteger(basket.amount) || basket.amount <= 0 || !Array.isArray(basket.coupons)) throw Error('BASKET_INVALID');
 const now = basket.now ?? Date.now();
 if (!Number.isFinite(now)) throw Error('BASKET_INVALID');
 const candidates = [];
 for (const record of basket.coupons) {
  if (record.platform !== platform || record.validation !== 'PUBLISHED' || record.classification?.kind === 'COINS') continue;
  if (!(sourceTime(record.not_before) <= now && sourceTime(record.stop_display_at) > now && sourceTime(record.expires_at) > now)) continue;
  const c = record.classification;
  if (!c || c.minimum_spend === null || basket.amount < c.minimum_spend) continue;
  if (c.new_customer_only === true && basket.is_new_customer !== true || c.new_customer_only === null) continue;
  if (record.scope === 'shop' && String(basket.shop_id ?? '') !== record.shop_id || !['shop', 'toan_san'].includes(record.scope)) continue;
  const categoryMatches = c.categories?.some(category => plain(category).toLowerCase() === plain(basket.category).toLowerCase()) ||
   c.books === true && /^(sách|sach|books)$/iu.test(plain(basket.category));
  if (c.all_categories !== true && !categoryMatches) continue;
  let saving, basis;
  if (c.kind === 'FREESHIP') {
   if (!Number.isSafeInteger(basket.shipping_fee) || basket.shipping_fee < 0) continue;
   const shippingCap = c.max_value ?? c.discount_value;
   if (!(shippingCap > 0)) continue;
   saving = Math.min(basket.shipping_fee, shippingCap); basis = 'phí vận chuyển';
  } else if (c.kind === 'AMOUNT') {
   saving = Math.min(basket.amount, c.discount_value, c.max_value ?? Infinity); basis = 'giá trị đơn';
  } else if (c.kind === 'PERCENT') {
   if (c.max_value === null) continue;
   saving = Math.min(basket.amount, Math.floor(basket.amount * c.discount_percentage / 100), c.max_value); basis = 'giá trị đơn';
  } else continue;
  if (!(saving > 0)) continue;
  candidates.push({record, saving, basis});
 }
 candidates.sort((a, b) => b.saving - a.saving || a.record.expires_at.localeCompare(b.record.expires_at) || a.record.id.localeCompare(b.record.id));
 const best = candidates[0];
 return best ? {coupon: best.record, discount_vnd: best.saving, reason: `Giảm ${vnd(best.saving)} ${best.basis} cho giỏ ${vnd(basket.amount)}; đã đối chiếu điều kiện nguồn.`, other_count: candidates.length - 1} :
  {coupon: null, discount_vnd: 0, reason: 'Chưa có mã đủ điều kiện đã biết cho giỏ này.', other_count: 0};
}
