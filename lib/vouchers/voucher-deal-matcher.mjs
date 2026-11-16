const id = value => typeof value === 'string' && value.trim() ? value.trim() : Number.isSafeInteger(value) && value >= 0 ? String(value) : '';
const money = value => Number.isSafeInteger(value) && value >= 0;
const time = value => typeof value === 'string' ? Date.parse(value) : NaN;

// Returns one independently evidenced deal per applicable voucher; code is not identity.
export function matchVoucherDeals(sku, vouchers, {now = Date.now()} = {}) {
 if (!sku || !Array.isArray(vouchers) || !Number.isFinite(now) || !id(sku.merchant) || !id(sku.shop_id) || !money(sku.price_vnd) || sku.price_vnd === 0 || !sku.source || !Number.isFinite(time(sku.observed_at))) return [];
 return vouchers.flatMap(v => {
  if (!v || !id(v.voucher_id) || !id(v.code) || v.merchant !== sku.merchant || !v.source || !Number.isFinite(time(v.observed_at))) return [];
  const checked = time(v.checked_at), expires = time(v.expires_at);
  if (!Number.isFinite(checked) || checked > now || now - checked >= 86400000 || !(expires > now)) return [];
  const scope = v.scope, shop = id(v.shop_id);
  if (scope === 'shop' ? !shop || shop === '0' || shop !== id(sku.shop_id) : !['platform_wide', 'toan_san'].includes(scope) || shop !== '0') return [];
  const c = v.classification ?? v;
  const minimum = c.min_spend_vnd ?? c.minimum_spend;
  const newUser = c.new_user_only ?? c.new_customer_only;
  const categories = c.category_ids ?? c.categories;
  if (!money(minimum) || sku.price_vnd < minimum || typeof newUser !== 'boolean' || newUser && sku.is_new_customer !== true) return [];
  if (c.all_categories !== true && (!Array.isArray(categories) || !categories.includes(sku.category_id))) return [];
  const kind = c.kind, value = c.discount_value_vnd ?? c.discount_value, percent = c.discount_percentage;
  let discount;
  if (kind === 'AMOUNT' && money(value) && value > 0) discount = value;
  else if (kind === 'PERCENT' && money(percent) && percent > 0 && percent <= 100 && money(c.max_discount_vnd ?? c.max_value) && (c.max_discount_vnd ?? c.max_value) > 0) discount = Math.min(Math.floor(sku.price_vnd * percent / 100), c.max_discount_vnd ?? c.max_value);
  else return [];
  const after = sku.price_vnd - discount;
  const terms = v.terms_summary ?? v.description;
  if (discount <= 0 || after <= 0 || typeof terms !== 'string' || !terms.trim()) return [];
  return [{...sku, evidence_level: 'VOUCHER_VERIFIED', voucher_id: v.voucher_id, voucherEvidence: {code: v.code, shop_id: v.shop_id, min_spend_vnd: minimum, discount_applied_vnd: discount, price_after_voucher_vnd: after, terms_summary: terms}}];
 });
}
