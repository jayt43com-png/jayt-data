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
 if (record(skus)) {
  const sku = skus;
  const {now = Date.now()} = options;
  const id = value => typeof value === 'string' && value.trim() ? value.trim() : Number.isSafeInteger(value) && value >= 0 ? String(value) : '';
  const money = value => Number.isSafeInteger(value) && value >= 0;
  const time = value => typeof value === 'string' ? Date.parse(value) : NaN;
  const text = value => typeof value === 'string' && value.trim().length > 0;
  const shopId = value => (typeof value === 'string' && /^\d+$/.test(value) || money(value)) ? String(value) : '';
  // An explicit null is unknown, so it must not fall through to an alias.
  const field = (row, key, alias) => row[key] === undefined ? row[alias] : row[key];

  // Returns one independently evidenced deal per applicable voucher; code is not identity.
  if (!sku || !Array.isArray(vouchers) || !Number.isFinite(now) || !text(sku.merchant) || !shopId(sku.shop_id) || !money(sku.price_vnd) || sku.price_vnd === 0 || !text(sku.source) || !(time(sku.observed_at) <= now)) return [];
  return vouchers.flatMap(v => {
   if (!v || !id(v.voucher_id) || typeof v.code !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(v.code) || v.merchant !== sku.merchant || !text(v.source) || !(time(v.observed_at) <= now)) return [];
   const checked = time(v.checked_at), expires = time(v.expires_at);
   if (!Number.isFinite(checked) || checked > now || now - checked >= 86400000 || !(expires > now)) return [];
   if (['starts_at', 'not_before'].some(key => v[key] != null && !(time(v[key]) <= now)) ||
       v.stop_display_at != null && !(time(v.stop_display_at) > now)) return [];
   const scope = v.scope, shop = shopId(v.shop_id);
   if (!['shop', 'platform_wide', 'toan_san', 'category'].includes(scope) || !shop ||
       scope === 'shop' && shop === '0' ||
       ['platform_wide', 'toan_san'].includes(scope) && shop !== '0' ||
       shop !== '0' && shop !== shopId(sku.shop_id)) return [];
   const c = v.classification ?? v;
   const minimum = field(c, 'min_spend_vnd', 'minimum_spend');
   const newUser = field(c, 'new_user_only', 'new_customer_only');
   const categories = field(c, 'category_ids', 'categories');
   if (!money(minimum) || sku.price_vnd < minimum || typeof newUser !== 'boolean' || newUser && sku.is_new_customer !== true) return [];
   if (categories !== undefined && !Array.isArray(categories) || categories === undefined && c.all_categories !== true) return [];
   if (scope === 'category' || categories?.length > 0 || c.all_categories === false) {
    const skuCategories = Array.isArray(sku.category_ids) ? sku.category_ids : [sku.category_id];
    if (!Array.isArray(categories) || !categories.length || !categories.some(category => id(category) && skuCategories.some(value => id(value) === id(category)))) return [];
   }
   if (v.payment_method != null && v.payment_method !== '' && (!text(v.payment_method) || v.payment_method !== sku.payment_method)) return [];
   if (v.remain_true === true && (!money(v.remain) || v.remain === 0)) return [];
   const kind = c.discount_type === undefined ? c.kind : {fixed:'AMOUNT', percent:'PERCENT'}[c.discount_type];
   const value = field(c, 'discount_value_vnd', 'discount_value');
   const percent = c.discount_type === 'percent' ? c.discount_value : c.discount_percentage;
   const maximum = field(c, 'max_discount_vnd', 'max_value');
   let discount;
   if (kind === 'AMOUNT' && money(value) && value > 0) discount = value;
   else if (kind === 'PERCENT' && money(percent) && percent > 0 && percent <= 100 && money(maximum) && maximum > 0) discount = Math.min(Number(BigInt(sku.price_vnd) * BigInt(percent) / 100n), maximum);
   else return [];
   const after = sku.price_vnd - discount;
   const terms = field(v, 'terms_summary', 'description');
   if (discount <= 0 || after <= 0 || !text(terms)) return [];
   return [{...sku, evidence_level: 'VOUCHER_VERIFIED', voucher_id: v.voucher_id, discount_applied_vnd: discount, price_after_voucher_vnd: after,
    voucherEvidence: {voucher_id: v.voucher_id, code: v.code, shop_id: v.shop_id, min_spend_vnd: minimum, discount_applied_vnd: discount,
     price_after_voucher_vnd: after, terms_summary: terms, source: v.source, observed_at: v.observed_at, checked_at: v.checked_at, expires_at: v.expires_at}}];
  });
 }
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
