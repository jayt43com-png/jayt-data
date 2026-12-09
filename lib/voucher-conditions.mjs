const NULL_REASONS = Object.freeze({
 min_spend: 'Nguồn không ghi ngưỡng đơn tối thiểu.',
 max_discount: 'Nguồn không ghi mức giảm tối đa.',
 discount: 'Nguồn không ghi đủ loại và giá trị mức giảm.',
 start_at: 'Nguồn không ghi giờ bắt đầu.',
 end_at: 'Nguồn không ghi hạn kết thúc.',
 usage_left: 'Nguồn không ghi số lượt còn lại.',
 applies_to: 'Nguồn không xác định sản phẩm, danh mục hoặc gian hàng áp dụng.',
 new_user_only: 'Nguồn không xác nhận điều kiện người dùng mới.',
 payment_method: 'Nguồn không ghi phương thức thanh toán bắt buộc.',
 stackable_with: 'Nguồn không xác nhận cách ghép mã.',
 platform: 'Nguồn không xác định sàn áp dụng.'
});

const has = (row, keys) => keys.find(key => Object.hasOwn(row ?? {}, key) && row[key] !== undefined && row[key] !== '');
const safeMoney = value => {
 if (Number.isSafeInteger(value) && value >= 0) return value;
 if (typeof value === 'string' && /^\d+$/.test(value.trim()) && Number.isSafeInteger(Number(value))) return Number(value);
 return null;
};
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const iso = value => {
 if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
 if (typeof value !== 'string' || !value.trim()) return null;
 const time = Date.parse(value);
 return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const ids = value => Array.isArray(value) && value.length ? value.map(String).filter(Boolean) : null;

// This adapter only maps captured fields. Missing information stays null with a reason.
export function normalizeVoucherConditions(source = {}) {
 if (!source || typeof source !== 'object' || Array.isArray(source)) throw Error('VOUCHER_SOURCE_INVALID');
 const value = (keys, convert) => { const key = has(source, keys); return key ? convert(source[key]) : null; };
 const minimum = value(['min_spend', 'minimum_spend', 'minSpend', 'minimumSpend'], safeMoney);
 const cap = value(['max_discount', 'max_discount_vnd', 'max_value', 'maxDiscount', 'max_discount_vnd'], safeMoney);
 const amount = value(['discount_value', 'discount_vnd', 'discount_amount', 'voucherAmount'], safeMoney);
 const percent = value(['discount_percentage', 'discount_pct', 'percent_off'], safeMoney);
 const explicitType = text(source.discount_type ?? source.voucherType)?.toLowerCase();
 const discountType = explicitType === 'percent' || explicitType === 'percentage' ? 'percent' :
  explicitType === 'amount' || explicitType === 'fixed' || explicitType === 'value' ? 'amount' :
  percent !== null && amount === null ? 'percent' : amount !== null && percent === null ? 'amount' : null;
 const discountValue = discountType === 'percent' ? percent : discountType === 'amount' ? amount : null;
 const start = value(['start_at', 'start_time', 'startAt', 'not_before'], iso);
 const end = value(['end_at', 'end_time', 'expires_at', 'expiredAt'], iso);
 const usage = value(['usage_left', 'remaining_uses', 'usage_remaining'], safeMoney);
 const itemIds = ids(source.item_ids ?? source.product_ids ?? source.applies_to_item_ids ?? (source.applies_to?.type === 'item' ? source.applies_to.ids : null));
 const categoryIds = ids(source.category_ids ?? source.applies_to_category_ids ?? (source.applies_to?.type === 'category' ? source.applies_to.ids : null));
 const shop = text(source.shop_id ?? source.shopId);
 const scope = text(source.applies_to?.type ?? source.scope ?? source.applies_to_type)?.toLowerCase();
 let appliesTo = null;
 if (itemIds) appliesTo = {type: 'item', ids: itemIds};
 else if (categoryIds) appliesTo = {type: 'category', ids: categoryIds};
 else if ((shop && shop !== '0') || scope === 'shop' && Array.isArray(source.applies_to?.ids)) appliesTo = {type: 'shop', ids: shop ? [shop] : source.applies_to.ids.map(String)};
 else if (['platform_wide', 'toan_san', 'all', 'platform'].includes(scope)) appliesTo = {type: 'platform', ids: null};
 const newUser = typeof source.new_user_only === 'boolean' ? source.new_user_only :
  typeof source.new_customer_only === 'boolean' ? source.new_customer_only : null;
 const method = text(source.payment_method ?? source.paymentMethod);
 const platform = text(source.platform ?? source.merchant)?.toLowerCase();
 const rawStack = source.stackable_with;
 const stackableWith = rawStack && typeof rawStack === 'object' && !Array.isArray(rawStack) ? {
  platform: typeof rawStack.platform === 'boolean' ? rawStack.platform : null,
  shop: typeof rawStack.shop === 'boolean' ? rawStack.shop : null,
  freeship: typeof rawStack.freeship === 'boolean' ? rawStack.freeship : null
 } : {
  platform: typeof source.stackable_with_platform_coupon === 'boolean' ? source.stackable_with_platform_coupon : null,
  shop: typeof source.stackable_with_shop_coupon === 'boolean' ? source.stackable_with_shop_coupon : null,
  freeship: typeof source.stackable_with_freeship === 'boolean' ? source.stackable_with_freeship : null
 };
 const stackArray = Array.isArray(rawStack) ? rawStack.map(item => String(item).toLowerCase()) : null;
 if (stackArray) for (const field of Object.keys(stackableWith)) if (stackArray.includes(field)) stackableWith[field] = true;
 const stackable = Object.values(stackableWith).some(flag => flag === true || flag === false) ? stackableWith : null;
 const conditions = {min_spend: minimum, max_discount: cap, discount: discountType && discountValue !== null ? {type: discountType, value: discountValue} : null,
  start_at: start, end_at: end, usage_left: usage, applies_to: appliesTo, new_user_only: newUser,
  payment_method: method, stackable_with: stackable, platform};
 const unknown_reasons = Object.fromEntries(Object.entries(conditions).filter(([, field]) => field === null)
  .map(([field]) => [field, NULL_REASONS[field]]));
 return {conditions, unknown_reasons};
}

const conditionsOf = voucher => voucher.conditions ?? normalizeVoucherConditions(voucher).conditions;
const typeOf = voucher => voucher.is_freeship || voucher.kind === 'FREESHIP' ? 'freeship' :
 conditionsOf(voucher).applies_to?.type ?? null;
function eligible(voucher, deal, amount, now) {
 const c = conditionsOf(voucher), reasons = [];
 if (c.platform == null) reasons.push('PLATFORM_UNKNOWN');
 else if (c.platform !== deal.platform) reasons.push('PLATFORM_MISMATCH');
 if (!Number.isSafeInteger(c.min_spend) || amount < c.min_spend) reasons.push(c.min_spend == null ? 'MIN_SPEND_UNKNOWN' : 'MIN_SPEND_NOT_MET');
 if (!c.start_at || !c.end_at) reasons.push('TIME_WINDOW_UNKNOWN');
 else if (Date.parse(c.start_at) > now || Date.parse(c.end_at) <= now) reasons.push('OUTSIDE_TIME_WINDOW');
 if (c.usage_left === 0) reasons.push('NO_USES_LEFT');
 if (c.usage_left == null) reasons.push('USAGE_UNKNOWN');
 if (c.new_user_only == null || c.new_user_only && deal.is_new_user !== true) reasons.push('NEW_USER_ELIGIBILITY_UNKNOWN');
 if (c.payment_method && !['ANY', 'ALL', 'NONE'].includes(c.payment_method.toUpperCase()) && deal.payment_method !== c.payment_method) reasons.push('PAYMENT_METHOD_MISMATCH');
 else if (c.payment_method == null) reasons.push('PAYMENT_METHOD_UNKNOWN');
 const scope = c.applies_to;
 if (!scope) reasons.push('SCOPE_UNKNOWN');
 else if (scope.type === 'shop' && (!deal.shop_id || !scope.ids?.includes(String(deal.shop_id)))) reasons.push('SHOP_MISMATCH');
 else if (scope.type === 'category' && (!deal.category_id || !scope.ids?.includes(String(deal.category_id)))) reasons.push('CATEGORY_MISMATCH');
 else if (scope.type === 'item' && (!deal.item_id || !scope.ids?.includes(String(deal.item_id)))) reasons.push('ITEM_MISMATCH');
 if (typeOf(voucher) === 'freeship' ? c.max_discount == null : !c.discount || c.discount.type === 'percent' && c.max_discount == null) reasons.push('DISCOUNT_UNKNOWN');
 return reasons;
}
function savingFor(voucher, amount, deal) {
 const c = conditionsOf(voucher), type = typeOf(voucher);
 if (type === 'freeship') return Number.isSafeInteger(deal.shipping_fee) && c.max_discount != null ? Math.min(deal.shipping_fee, c.max_discount) : 0;
 return c.discount.type === 'percent' ? Math.min(Math.floor(amount * c.discount.value / 100), c.max_discount) : Math.min(c.discount.value, amount);
}

// Finds the highest evidenced price. Stacking requires both vouchers to explicitly allow the pair.
export function bestPriceForDeal(deal, vouchers, {now = Date.now()} = {}) {
 if (!deal || !Number.isSafeInteger(deal.price) || deal.price <= 0 || !Array.isArray(vouchers) || !Number.isFinite(now)) throw Error('DEAL_PRICE_INPUT_INVALID');
 const evaluated = vouchers.map(voucher => ({voucher, reasons: eligible(voucher, deal, deal.price, now)}));
 const usable = evaluated.filter(row => !row.reasons.length);
 const combos = [[]];
 for (const row of usable) for (const current of [...combos]) {
  if (current.length >= 3 || current.some(entry => typeOf(entry.voucher) === typeOf(row.voucher))) continue;
  const nextType = typeOf(row.voucher), allowed = current.every(entry => {
   const otherType = typeOf(entry.voucher), a = conditionsOf(entry.voucher).stackable_with?.[nextType], b = conditionsOf(row.voucher).stackable_with?.[otherType];
   return a === true && b === true;
  });
  if (allowed) combos.push([...current, row]);
 }
 const permutations = rows => rows.length < 2 ? [rows] : rows.flatMap((row, index) =>
  permutations(rows.filter((_entry, other) => other !== index)).map(rest => [row, ...rest]));
 const candidates = combos.flatMap(combo => permutations(combo)).map(combo => {
  let remaining = deal.price, totalDiscount = 0;
  for (const {voucher} of combo) {
   const saving = savingFor(voucher, remaining, deal);
   if (!(saving > 0)) { totalDiscount = -1; break; }
   totalDiscount += saving; remaining -= saving;
  }
  return {vouchers: combo.map(row => row.voucher), total_discount: Math.max(0, totalDiscount), final_price: deal.price - Math.max(0, totalDiscount)};
 }).filter(row => row.total_discount > 0).sort((a, b) => b.total_discount - a.total_discount || a.vouchers.length - b.vouchers.length);
 const best = candidates[0] ?? {vouchers: [], total_discount: 0, final_price: deal.price};
 return {...best, blocked: evaluated.filter(row => row.reasons.length).map(row => ({id: row.voucher.id ?? null, reasons: row.reasons}))};
}

export function voucherConditionCoverage(vouchers) {
 if (!Array.isArray(vouchers)) throw Error('VOUCHER_SOURCE_INVALID');
 const fields = Object.keys(NULL_REASONS), total = vouchers.length;
 const eligible = vouchers.filter(row => ['min_spend', 'end_at', 'applies_to'].every(field => conditionsOf(row)[field] != null)).length;
 return {total, fields: Object.fromEntries(fields.map(field => [field, {known: vouchers.filter(row => conditionsOf(row)[field] != null).length,
  missing: total - vouchers.filter(row => conditionsOf(row)[field] != null).length, reason: NULL_REASONS[field]}])),
  minimum_time_scope: {known: eligible, missing: total - eligible, percent: total ? eligible / total * 100 : null}};
}
