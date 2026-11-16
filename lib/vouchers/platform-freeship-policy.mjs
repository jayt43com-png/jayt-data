import {sourceTime} from '../data-window.mjs';

const WINDOW_MS = 72 * 3600000;
const unchanged = () => ({allow: false, expiresAt: null, reason: 'NOT_APPLICABLE'});

// Proposal only, pending Argon SAFE. allow grants this expiry exception alone;
// source, scope, affiliate and other publication checks must still pass.
// NOT_APPLICABLE means leave the existing expiry and gate decision unchanged.
// expiresAt is a display cutoff, never a known provider expiry or countdown.
// now is an explicit epoch-millisecond clock; input rows are never modified.
export function platformFreeshipPolicy(row, now) {
 if (!row || typeof row !== 'object' || Array.isArray(row)) return unchanged();
 const coupons = row.coupons;
 if (coupons !== undefined && (!Array.isArray(coupons) || coupons.length > 1)) return unchanged();
 const coupon = coupons?.[0];
 const get = key => coupon?.[key] ?? row[key];
 const code = coupon?.coupon_code ?? row.code;
 if (![1, '1'].includes(get('prior_type')) || typeof code !== 'string' ||
     !/^FSV-[A-Za-z0-9_-]+$/.test(code)) return unchanged();
 // Explicit shop/category restrictions cannot become a platform-wide exception.
 if ([row.scope, coupon?.scope].some(scope => scope != null && scope !== 'platform_wide') ||
     [row.shop_id, coupon?.shop_id].some(id => id != null && id !== 0 && id !== '0')) return unchanged();
 const end = get('end_time');
 if (!Number.isFinite(sourceTime(end)) || Number(end.slice(0, 4)) < 2036) return unchanged();
 if (!Number.isFinite(now)) return {allow: false, expiresAt: null, reason: 'INVALID_CLOCK'};
 const observed = sourceTime(row.observed_at);
 if (!Number.isFinite(observed) || observed > now) {
  return {allow: false, expiresAt: null, reason: 'INVALID_OBSERVED_AT'};
 }
 const expiresAt = new Date(observed + WINDOW_MS).toISOString();
 return {allow: now < observed + WINDOW_MS, expiresAt,
  reason: now < observed + WINDOW_MS ? 'UNKNOWN_EXPIRY_CAPPED_72H' : 'OBSERVATION_WINDOW_EXPIRED'};
}
