import {matchVoucherDeal} from './voucher-deal-matcher.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identity = value => typeof value === 'string' && value.trim() ? value :
 Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
const segment = row => row.merchant;
const normalize = row => ({...row, merchant: row.merchant === undefined ? row.platform : row.merchant});
const minimum = row => row.min_spend_vnd !== undefined ? row.min_spend_vnd :
 row.min_spend !== undefined ? row.min_spend : row.classification?.minimum_spend;
const benefit = card => card.voucherEvidence.discount_applied_vnd;
const better = (a, b) => benefit(a) > benefit(b) || benefit(a) === benefit(b) &&
 (Date.parse(a.voucherEvidence.expires_at) > Date.parse(b.voucherEvidence.expires_at) ||
  Date.parse(a.voucherEvidence.expires_at) === Date.parse(b.voucherEvidence.expires_at) && a.voucher_id < b.voucher_id);

/** Reverse lookup of normalized vouchers. Internal candidates, not snapshot publication.
 * Unknown minimums stay unknown; matchVoucherDeal owns eligibility and money rules.
 * unmatched_by_reason counts vouchers with no selected card, including losing vouchers.
 */
export function matchVouchersToSkus(vouchers = [], skus = [], {now = Date.now()} = {}) {
 const unmatched_by_reason = {}, winners = new Map(), matched = new Set();
 const reject = reason => { unmatched_by_reason[reason] = (unmatched_by_reason[reason] ?? 0) + 1; };
 const rows = Array.isArray(vouchers) ? vouchers : [];
 if (!Number.isFinite(now)) return {cards: [], unmatched_by_reason: rows.length ? {invalid_now: rows.length} : {}};
 const inventory = new Map();
 for (const row of Array.isArray(skus) ? skus : []) {
  if (!record(row)) continue;
  const sku = normalize(row), id = identity(sku.item_id ?? sku.id ?? sku.sku_id);
  if (!identity(sku.merchant) || !id) continue;
  const key = segment(sku), entries = inventory.get(key) ?? [];
  entries.push({sku, key: JSON.stringify([sku.platform ?? sku.merchant, key, identity(sku.shop_id), id])});
  inventory.set(key, entries);
 }
 const applicable = [];
 for (const row of rows) {
  if (!record(row)) { reject('invalid_voucher'); continue; }
  const voucher = normalize(row), min = minimum(voucher);
  if (!Number.isSafeInteger(min) || min < 0) { reject('missing_min_spend'); continue; }
  if (!identity(voucher.merchant) || !identity(voucher.voucher_id)) { reject('missing_identity'); continue; }
  if (!voucher.scope) { reject('missing_scope'); continue; }
  // Canonical aliases are supplied only when present in the source, never defaulted.
  voucher.min_spend_vnd = min;
  const entries = (inventory.get(segment(voucher)) ?? []).filter(({sku}) =>
   voucher.platform === undefined || sku.platform === undefined || voucher.platform === sku.platform);
  if (!entries.length) { reject('no_matching_merchant'); continue; }
  const shops = voucher.scope === 'shop' ? entries.filter(({sku}) =>
   identity(voucher.shop_id) !== null && identity(sku.shop_id) === identity(voucher.shop_id)) : entries;
  if (!shops.length) { reject('no_matching_shop'); continue; }
  const candidates = shops.filter(({sku}) => Number.isSafeInteger(sku.price_vnd) && sku.price_vnd >= min);
  if (!candidates.length) { reject('min_spend_exceeds_price'); continue; }
  let found = false;
  const token = applicable.length;
  for (const {sku, key} of candidates) {
   const deal = matchVoucherDeal(sku, voucher, {now});
   if (!deal) continue;
   found = true;
   // The classified API keeps money in voucherEvidence; expose the same card shape.
   const card = {...deal, voucher_id: voucher.voucher_id,
    discount_applied_vnd: deal.voucherEvidence.discount_applied_vnd,
    price_after_voucher_vnd: deal.voucherEvidence.price_after_voucher_vnd,
    voucherEvidence: {...deal.voucherEvidence, voucher_id: voucher.voucher_id,
     source: voucher.source, observed_at: voucher.observed_at,
     checked_at: voucher.checked_at, expires_at: voucher.expires_at}};
   const previous = winners.get(key);
   if (!previous || better(card, previous.card)) winners.set(key, {card, token});
  }
  if (found) applicable.push(voucher);
  else reject(Date.parse(voucher.expires_at) <= now ? 'expired' : 'not_applicable');
 }
 for (const {token} of winners.values()) matched.add(token);
 applicable.forEach((_, token) => { if (!matched.has(token)) reject('superseded_by_better_voucher'); });
 return {cards: [...winners.values()].map(({card}) => card), unmatched_by_reason};
}
