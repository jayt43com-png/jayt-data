import {discountAmount} from './coupon-matcher.mjs';
import {matchBestCouponForDeal, openShopVoucher} from './deal-coupon-matcher.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const key = row => `${row.platform}:${row.id}`;

// classification is the source adapter's result. Unknown conditions stay unknown;
// the existing, exact shop template is the only source-backed segment exception.
export function voucherPrecheck(records = []) {
 if (!Array.isArray(records)) throw Error('VOUCHER_PRECHECK_INPUT_INVALID');
 const accepted = [], held = [];
 for (const row of records) {
  const reasons = [], c = row?.classification, open = openShopVoucher(row);
  if (!row || !row.id || !text(row.code) || !['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].includes(row.platform)) reasons.push('IDENTITY_UNKNOWN');
  if (row?.status === 'HELD' || row?.state === 'HELD') reasons.push('UPSTREAM_HELD');
  if (!['toan_san', 'platform_wide', 'shop', 'category'].includes(row?.scope)) reasons.push('SCOPE_UNKNOWN');
  if (row?.scope === 'shop' && !(text(row.shop_id) && row.shop_id.trim() !== '0' || integer(row.shop_id) && row.shop_id > 0)) reasons.push('SHOP_UNKNOWN');
  if (!integer(c?.minimum_spend)) reasons.push('MINIMUM_UNKNOWN');
  if (typeof c?.new_customer_only !== 'boolean' && !(open && c?.new_customer_only == null)) reasons.push('CUSTOMER_UNKNOWN');
  const categories = Array.isArray(c?.categories) && c.categories.length > 0 && c.categories.every(text);
  const categoryKnown = categories || c?.books === true;
  if (!(c?.all_categories === true || categoryKnown || open && c?.all_categories == null) || row?.scope === 'category' && !categoryKnown) reasons.push('CATEGORY_UNKNOWN');
  if (!['AMOUNT', 'PERCENT', 'FREESHIP', 'COINS'].includes(c?.kind) ||
      ['AMOUNT', 'PERCENT'].includes(c?.kind) && !(discountAmount(c, Number.MAX_SAFE_INTEGER) > 0)) reasons.push('BENEFIT_UNKNOWN');
  if (reasons.length) held.push({...row, status: 'HELD', reasons});
  else accepted.push(row);
 }
 return {status: 'PASS', records: accepted, held};
}

// Recompute the published claim from source records, never from its own price.
export function voucherHonestyGate(snapshot, {coupons = [], sources = new Map(), now = Date.now()} = {}) {
 const checked = voucherPrecheck(coupons), eligible = new Set(checked.records.map(key)), errors = [];
 const vouchers = (snapshot?.shelves ?? []).filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items);
 for (const voucher of vouchers) if (voucher.code && !eligible.has(voucher.id)) errors.push('VOUCHER_PRECHECK_BYPASSED');
 for (const shelf of snapshot?.shelves ?? []) for (const item of shelf.items) {
  if (item.price_after_coupon === undefined && item.best_coupon === undefined) continue;
  const best = matchBestCouponForDeal(item, {coupons: checked.records, voucherItems: vouchers, rawSource: sources.get(item.id), now});
  if (!best || item.best_coupon?.voucher_id !== best.voucher.id || item.best_coupon?.code !== best.coupon.code ||
      item.best_coupon?.discount_vnd !== best.discount_vnd || item.price_after_coupon !== item.priceVnd - best.discount_vnd ||
      !(item.price_after_coupon > 0)) errors.push('VOUCHER_PRICE_WITHOUT_CONDITIONS');
 }
 return {status: errors.length ? 'FAIL' : 'PASS', errors: [...new Set(errors)]};
}
