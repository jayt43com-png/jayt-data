// Match only vouchers whose restrictions and monetary benefit are known.
export function matchVoucherDeal(sku, voucher, now = Date.now()) {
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
