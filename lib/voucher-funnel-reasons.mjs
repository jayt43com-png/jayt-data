import {voucherPrecheck} from './voucher-precheck.mjs';
import {sourceTime} from './data-window.mjs';

export const VOUCHER_PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
export const platformKey = value => ({tiktok: 'tiktokshop', tiktok_cps: 'tiktokshop', tikivn: 'tiki'})[value] ?? value;
const text = value => typeof value === 'string' && value.trim() !== '';
const money = value => Number.isSafeInteger(value) && value >= 0;

export function voucherFunnelKey(row, platform = platformKey(row?.platform ?? row?.merchant), shelf = false) {
 let id = row?.voucher_id ?? row?.id;
 if (Number.isSafeInteger(id) && id >= 0) id = String(id);
 if (!text(id) || !VOUCHER_PLATFORMS.includes(platform)) return null;
 if (shelf && row?.voucher_id == null && id.startsWith(platform + ':')) id = id.slice(platform.length + 1);
 return id ? JSON.stringify([platform, id]) : null;
}

// Match build-snapshot's sourceClassified adapter; unknown conditions stay null.
export function funnelPrecheckRow(row) {
 const platform = platformKey(row?.platform ?? row?.merchant), id = row?.voucher_id ?? row?.id;
 const normalized = {...row, platform, id: Number.isSafeInteger(id) && id >= 0 ? String(id) : id};
 if (row?.classification) return normalized;
 const whole = value => money(value) ? value : null;
 const percent = whole(row?.discount_percentage), amount = whole(row?.discount_value);
 return {...normalized, classification: {minimum_spend: whole(row?.minimum_spend ?? row?.min_spend),
  kind: percent > 0 ? 'PERCENT' : amount > 0 ? 'AMOUNT' : null, discount_value: amount,
  discount_percentage: percent, max_value: whole(row?.max_value) || null,
  new_customer_only: null, all_categories: null}};
}

// One terminal reason per row, in funnel order. Precheck detail is preserved in
// its reason key so a reconciliation never masks an unexplained disappearance.
export function voucherFunnelReason(row, {now, onShelf = false} = {}) {
 const checked = voucherPrecheck([funnelPrecheckRow(row)]);
 if (!checked.records.length) {
  const reasons = checked.held[0].reasons;
  return {qua_precheck: false, con_han: false, reason: reasons.includes('SCOPE_UNKNOWN') || reasons.includes('SHOP_UNKNOWN') ? 'missing_scope' : 'precheck_' + reasons[0].toLowerCase()};
 }
 const passed = {qua_precheck: true, con_han: false};
 const expiry = sourceTime(row?.expires_at ?? row?.end_time);
 if (row?.expiry_known === false || !Number.isFinite(expiry) || new Date(expiry).getUTCFullYear() >= 2030) return {...passed, reason: 'missing_expiry'};
 if (expiry <= now) return {...passed, reason: 'expired'};
 passed.con_han = true;
 const checkedAt = sourceTime(row?.checked_at ?? row?.source?.checkedAt);
 if (!Number.isFinite(checkedAt) || checkedAt > now) return {...passed, reason: 'missing_checked_at'};
 if (now - checkedAt > 24 * 3600000) return {...passed, reason: 'checked_over_24h'};
 const minimum = row?.min_spend ?? row?.minimum_spend ?? row?.classification?.minimum_spend;
 const price = row?.price ?? row?.price_vnd ?? row?.priceVnd;
 if (money(minimum) && money(price) && minimum > price) return {...passed, reason: 'min_spend_over_price'};
 return {...passed, reason: onShelf ? null : 'not_on_shelf'};
}
