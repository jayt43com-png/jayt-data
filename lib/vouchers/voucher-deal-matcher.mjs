const id = value => typeof value === 'string' && value.trim() ? value.trim() : Number.isSafeInteger(value) && value >= 0 ? String(value) : '';
const money = value => Number.isSafeInteger(value) && value >= 0;
const time = value => typeof value === 'string' ? Date.parse(value) : NaN;
const text = value => typeof value === 'string' && value.trim().length > 0;
const shopId = value => (typeof value === 'string' && /^\d+$/.test(value) || money(value)) ? String(value) : '';
// An explicit null is unknown, so it must not fall through to an alias.
const field = (row, key, alias) => row[key] === undefined ? row[alias] : row[key];

// Returns one independently evidenced deal per applicable voucher; code is not identity.
export function matchVoucherDeals(sku, vouchers, {now = Date.now()} = {}) {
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
