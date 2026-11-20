import {sourceTime} from './data-window.mjs';
import {platformKey} from './fair-ranking.mjs';
import {couponScopeKind} from './voucher-scope-rank.mjs';
import {matchVoucherDeal} from './vouchers/voucher-deal-matcher.mjs';

const TWO_HOURS = 2 * 60 * 60 * 1000;
const RANK = {platform_wide: 0, category: 1, shop: 2};
const identity = value => typeof value === 'string' && value.trim() ? value :
 Number.isSafeInteger(value) && value >= 0 ? String(value) : null;

/** Standalone selection of normalized voucher/SKU inputs (not snapshot-v1 items).
 * matchVoucherDeal owns eligibility, source checks and monetary conditions.
 * platform is an alias for merchant; platform scope aliases are accepted.
 * Only real expires_at is used, never refresh_by or snapshot expiresAt.
 * Counts describe retained, applicable vouchers; platformWideCount excludes category.
 * No workflow or snapshot publication is performed here.
 */
export function prioritizePlatformWideVouchers(vouchers = [], deals = [], {now = Date.now()} = {}) {
 if (!Array.isArray(vouchers) || !Array.isArray(deals) || !Number.isFinite(now)) {
  throw new TypeError('PLATFORM_WIDE_VOUCHER_INPUT_INVALID');
 }
 const inventory = new Map(), byPlatform = {}, retained = [], seen = new Set();
 for (const deal of deals) {
  if (!deal || typeof deal !== 'object' || Array.isArray(deal)) continue;
  const platform = platformKey(deal), id = identity(deal.item_id ?? deal.id ?? deal.sku_id);
  if (!platform || id === null) continue;
  const entries = inventory.get(platform) ?? [];
  entries.push({deal: {...deal, merchant: platform},
   key: JSON.stringify([platform, identity(deal.shop_id), id])});
  inventory.set(platform, entries);
 }
 for (const [index, voucher] of vouchers.entries()) {
  if (!voucher || typeof voucher !== 'object' || Array.isArray(voucher)) continue;
  const platform = platformKey(voucher), scope = couponScopeKind(voucher);
  if (!platform) continue;
  if (!Object.hasOwn(byPlatform, platform)) {
   Object.defineProperty(byPlatform, platform, {value: {platformWideCount: 0, validVoucherCount: 0}, enumerable: true});
  }
  const expiry = sourceTime(voucher.expires_at), id = identity(voucher.voucher_id);
  if (id === null || !Object.hasOwn(RANK, scope) || !(expiry - now >= TWO_HOURS)) continue;
  if (voucher.stop_display_at != null && !(sourceTime(voucher.stop_display_at) - now >= TWO_HOURS)) continue;
  const key = JSON.stringify([platform, id]);
  if (seen.has(key)) continue;
  const normalized = {...voucher, voucher_id: id, merchant: platform, scope,
   min_spend_vnd: voucher.min_spend_vnd === undefined ? voucher.min_spend : voucher.min_spend_vnd};
  const matches = new Set();
  for (const entry of inventory.get(platform) ?? []) {
   if (matchVoucherDeal(entry.deal, normalized, {now})) matches.add(entry.key);
  }
  // No applicable deal means no usable ticket, including broad-scope vouchers.
  if (!matches.size) continue;
  seen.add(key);
  retained.push({voucher: {...voucher, matched_deals_count: matches.size}, rank: RANK[scope], index});
  byPlatform[platform].validVoucherCount++;
  if (scope === 'platform_wide') byPlatform[platform].platformWideCount++;
 }
 retained.sort((a, b) => a.rank - b.rank || a.index - b.index);
 return {vouchers: retained.map(entry => entry.voucher), byPlatform};
}
