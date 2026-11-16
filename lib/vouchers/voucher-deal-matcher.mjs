// Match only vouchers whose restrictions and monetary benefit are known.
function matchClassifiedVoucherDeal(sku, voucher, now = Date.now()) {
 const c = voucher?.classification ?? voucher;
 const id = value => value == null ? '' : String(value).trim();
 const money = value => Number.isSafeInteger(value) && value >= 0;
 const shopId = value => typeof value === 'number' ? (money(value) ? String(value) : null) :
  typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) ? value : null;
 const shop = shopId(voucher?.shop_id), skuShop = shopId(sku?.shop_id);
 const min = voucher?.min_spend_vnd === undefined ? c?.minimum_spend : voucher.min_spend_vnd;
 const cap = voucher?.max_discount_vnd === undefined ? c?.max_value : voucher.max_discount_vnd;
 const checked = Date.parse(voucher?.checked_at);
 const expiry = Date.parse(voucher?.expires_at);
 if (!Number.isFinite(now) || !sku || !voucher || !id(sku.merchant) || sku.merchant !== voucher.merchant ||
     !id(voucher.voucher_id) || !id(voucher.code) || !id(voucher.source) ||
     !Number.isFinite(Date.parse(voucher.observed_at)) || Date.parse(voucher.observed_at) > now || !Number.isFinite(checked) ||
     !Number.isFinite(expiry) || checked > now || now - checked >= 86400000 || expiry <= now ||
     !Number.isFinite(Date.parse(sku.observed_at)) || Date.parse(sku.observed_at) > now || !id(sku.source) ||
     !money(sku.price_vnd) || sku.price_vnd === 0 || !money(min) || sku.price_vnd < min ||
     c.new_customer_only !== false || c.all_categories !== true || c.freeship !== false ||
     !id(voucher.terms_summary ?? voucher.description)) return null;
 if (voucher.scope === 'shop') {
  if (!shop || shop === '0' || !skuShop || shop !== skuShop) return null;
 } else if (!['platform_wide', 'toan_san'].includes(voucher.scope) || shop !== '0') return null;
 let discount;
 if (c.kind === 'PERCENT') {
  const percent = c.discount_percentage;
  if (!money(percent) || percent === 0 || percent > 100 || !money(cap) || cap === 0) return null;
  discount = Math.min(Number(BigInt(sku.price_vnd) * BigInt(percent) / 100n), cap);
 } else if (c.kind === 'AMOUNT') {
  discount = c.discount_value;
 } else return null;
 if (!money(discount) || discount === 0 || discount >= sku.price_vnd) return null;
 return {...sku, evidence_level: 'VOUCHER_VERIFIED', voucherEvidence: {
  code: voucher.code, shop_id: voucher.scope === 'shop' ? voucher.shop_id : 0,
  min_spend_vnd: min, discount_applied_vnd: discount,
  price_after_voucher_vnd: sku.price_vnd - discount,
  terms_summary: voucher.terms_summary ?? voucher.description,
 }};
}

const DAY = 86400000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const money = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const time = value => typeof value === 'string' && text(value) ? Date.parse(value) : NaN;
const shopId = value => Number.isSafeInteger(value) && value >= 0 ? String(value) :
 typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) ? value : null;
const categoryId = value => text(value) || money(value);
const platformOrder = {shopee: 0, tiktokshop: 1, lazada: 2, tiki: 3, tikivn: 3};

// Internal normalized input, not a snapshot-v1 item. Money is integer VND;
// discount_type is percent or fixed, discount_value is the percentage or VND.
// Unknown eligibility stays unknown: callers must supply scope, new_user_only,
// category_ids ([] means unrestricted), source, observed_at, checked_at and expiry.
export function matchVoucherDeal(sku, voucher, options = {}) {
 // Preserve the classified-voucher API alongside normalized voucher inputs.
 if (voucher?.classification || voucher?.kind || options === null || typeof options !== 'object') {
  return matchClassifiedVoucherDeal(sku, voucher,
   options !== null && typeof options === 'object' ? options.now ?? Date.now() : options);
 }
 const {now = Date.now()} = options;
 if (!record(sku) || !record(voucher) || !Number.isFinite(now)) return null;
 if (!text(sku.merchant) || sku.merchant !== voucher.merchant || !money(sku.price_vnd) || sku.price_vnd <= 0) return null;
 if (!text(sku.source) || !text(voucher.source) || !text(voucher.voucher_id) ||
     !text(voucher.code) || !/^[A-Za-z0-9_-]{1,100}$/.test(voucher.code) || !text(voucher.terms_summary)) return null;

 const observed = time(voucher.observed_at), checked = time(voucher.checked_at), expires = time(voucher.expires_at);
 if (!(time(sku.observed_at) <= now && observed <= now && checked <= now &&
       now - checked <= DAY && expires > now)) return null;
 for (const key of ['starts_at', 'not_before']) if (voucher[key] != null && !(time(voucher[key]) <= now)) return null;
 if (voucher.stop_display_at != null && !(time(voucher.stop_display_at) > now)) return null;
 if (sku.expires_at != null && !(time(sku.expires_at) > now)) return null;

 const voucherShop = shopId(voucher.shop_id), skuShop = shopId(sku.shop_id);
 if (voucherShop === null || !['shop', 'platform_wide', 'category'].includes(voucher.scope)) return null;
 if (voucher.scope === 'shop' && voucherShop === '0') return null;
 if (voucher.scope === 'platform_wide' && voucherShop !== '0') return null;
 if (voucherShop !== '0' && voucherShop !== skuShop) return null;
 if (typeof voucher.new_user_only !== 'boolean' || voucher.new_user_only && sku.is_new_user !== true) return null;
 if (!Array.isArray(voucher.category_ids) || !voucher.category_ids.every(categoryId)) return null;
 if (voucher.scope === 'category' && voucher.category_ids.length === 0) return null;
 if (voucher.category_ids.length > 0) {
  const categories = Array.isArray(sku.category_ids) ? sku.category_ids : [sku.category_id];
  if (!categories.some(id => categoryId(id) && voucher.category_ids.some(allowed => String(allowed) === String(id)))) return null;
 }
 if (voucher.payment_method != null && voucher.payment_method !== sku.payment_method) return null;
 if (voucher.remain_true === true && (!money(voucher.remain) || voucher.remain === 0)) return null;
 if (!money(voucher.min_spend_vnd) || sku.price_vnd < voucher.min_spend_vnd ||
     !money(voucher.discount_value) || voucher.discount_value <= 0) return null;

 let discount;
 if (voucher.discount_type === 'percent') {
  if (voucher.discount_value > 100 || !money(voucher.max_discount_vnd)) return null;
  discount = Math.min(Number(BigInt(sku.price_vnd) * BigInt(voucher.discount_value) / 100n), voucher.max_discount_vnd);
 } else if (voucher.discount_type === 'fixed') {
  if (voucher.max_discount_vnd != null && !money(voucher.max_discount_vnd)) return null;
  discount = Math.min(voucher.discount_value, voucher.max_discount_vnd ?? voucher.discount_value);
 } else return null; // Shipping, coins and unknown benefits are not money off a SKU.
 if (discount <= 0 || discount >= sku.price_vnd) return null;

 const priceAfter = sku.price_vnd - discount;
 const voucherEvidence = {
  voucher_id: voucher.voucher_id, code: voucher.code, shop_id: voucher.shop_id,
  min_spend_vnd: voucher.min_spend_vnd, discount_applied_vnd: discount,
  price_after_voucher_vnd: priceAfter, terms_summary: voucher.terms_summary,
  source: voucher.source, observed_at: voucher.observed_at,
  checked_at: voucher.checked_at, expires_at: voucher.expires_at
 };
 return {...sku, voucher_id: voucher.voucher_id, evidence_level: 'VOUCHER_VERIFIED',
  discount_applied_vnd: discount, price_after_voucher_vnd: priceAfter, voucherEvidence};
}

// Keep distinct voucher IDs even when shops reuse a code; rank by real money off.
export function matchVoucherDeals(skus = [], vouchers = [], options = {}) {
 if (!Array.isArray(skus) || !Array.isArray(vouchers)) return [];
 const deals = [];
 for (const sku of skus) for (const voucher of vouchers) {
  const deal = matchVoucherDeal(sku, voucher, options);
  if (deal) deals.push(deal);
 }
 return deals.sort((a, b) => b.discount_applied_vnd - a.discount_applied_vnd ||
  time(b.voucherEvidence.expires_at) - time(a.voucherEvidence.expires_at) ||
  (platformOrder[a.merchant] ?? 4) - (platformOrder[b.merchant] ?? 4) ||
  a.voucher_id.localeCompare(b.voucher_id) || String(a.id ?? '').localeCompare(String(b.id ?? '')));
}
