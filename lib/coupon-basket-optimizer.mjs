import {bestCouponForBasket} from './coupon-benefits.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {sourceTime} from './data-window.mjs';
import {discountAmount} from './coupon-matcher.mjs';
import {bestPriceForDeal, voucherConditionCoverage} from './voucher-conditions.mjs';

export const BASKETS = [100000, 300000, 500000, 1000000];
export const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const payment = row => ['VNPAY', 'MOMO', 'ZALOPAY'].includes(String(row.payment_method).toUpperCase());
const key = row => JSON.stringify([row.platform, row.id, row.code]);
// A provider may issue a new record id for the same code. Shop codes remain separate.
export const couponScopeKey = row => ['toan_san', 'shop'].includes(row.scope) ?
 JSON.stringify([row.platform, row.code, row.scope, row.scope === 'shop' ? String(row.shop_id ?? '') : null]) : null;

// V2-263 interchange: {id, coupon_id, platform, type, created_at}.
// Keep quarantined codes out until an explicit source recheck, even after votes age out.
export function optimizeCoupons({records = [], events = [], recheckQueue = [], deals = [], fixtureOnly = false} = {}, options = {}) {
 const now = options.now ?? Date.now();
 if (!Number.isFinite(now) || ![records, events, recheckQueue, deals].every(Array.isArray)) throw Error('OPTIMIZER_INPUT_INVALID');
 const seen = new Set(), votes = new Map(), queued = new Map(recheckQueue.map(row => [key(row), row]));
 // Upgrade older queue entries only when the original record proves their scope.
 for (const [identity, held] of queued) {
  const row = records.find(row => key(row) === identity);
  if (!couponScopeKey(held) && row) queued.set(identity, {...held, scope: row.scope, shop_id: row.shop_id ?? null});
 }
 for (const event of events) {
  const at = sourceTime(event.created_at ?? event.occurred_at), eventId = event.id ?? event.event_id;
  if (event.type !== 'report_dead' || !eventId || seen.has(String(eventId)) || !(at <= now && at >= now - 7200000)) continue;
  seen.add(String(eventId));
  const groups = new Set(records.filter(row => row.platform === event.platform && String(row.id) === String(event.coupon_id))
   .map(row => couponScopeKey(row) ?? key(row)));
  for (const identity of groups) {
   const group = votes.get(identity) ?? [];
   group.push(at); votes.set(identity, group);
  }
 }
 const unique = new Set();
 for (const row of records) {
  if (!row || !PLATFORMS.includes(row.platform) || !row.id || !row.code || unique.has(key(row))) throw Error('OPTIMIZER_RECORD_INVALID');
  unique.add(key(row));
  const identity = key(row), reports = votes.get(couponScopeKey(row) ?? identity) ?? [];
  if (reports.length >= 3) queued.set(identity, {id: row.id, code: row.code, platform: row.platform,
   scope: row.scope, shop_id: row.shop_id ?? null,
   reason: 'COMMUNITY_REPORT_DEAD', reportCount: reports.length, last_report_at: new Date(Math.max(...reports)).toISOString()});
 }
 const matchesHold = (row, identity, held) => key(row) === identity ||
  couponScopeKey(row) !== null && couponScopeKey(row) === couponScopeKey(held);
 for (const row of records) if (row.recheck_status === 'VALID' && sourceTime(row.rechecked_at) <= now) {
  for (const [identity, held] of queued) if (matchesHold(row, identity, held) && sourceTime(row.rechecked_at) > sourceTime(held.last_report_at)) queued.delete(identity);
 }
 const coupons = records.map(row => {
  return {...row, freeshipHighlight: row.classification?.freeship === true || row.classification?.kind === 'FREESHIP',
   optimizerStatus: [...queued].some(([identity, held]) => matchesHold(row, identity, held)) ? 'RECHECK_REQUIRED' : 'CANDIDATE'};
 });
 const eligible = coupons.filter(row => Number.isSafeInteger(row.classification?.minimum_spend) && row.classification.minimum_spend >= 0 &&
  row.classification.new_customer_only === false && row.classification.all_categories === true && row.scope === 'toan_san' &&
  row.optimizerStatus !== 'RECHECK_REQUIRED' &&
  (fixtureOnly || row.fixtureOnly !== true && row.publication !== 'HELD_FIXTURE') && guardRecord(row, {...options, now}).status === 'AVAILABLE');
 const bestCouponByBasket = {};
 // One or two real dead reports lower priority; three still require a source recheck above.
 const reportCount = row => (votes.get(couponScopeKey(row) ?? key(row)) ?? []).filter(at =>
  !(row.recheck_status === 'VALID' && sourceTime(row.rechecked_at) <= now && sourceTime(row.rechecked_at) > at)).length;
 for (const amount of BASKETS) {
  bestCouponByBasket[amount] = {};
  for (const platform of PLATFORMS) {
   const rank = (list, basketAmount = amount) => {
    const codes = new Set();
    return list.flatMap(row => {
    if (!(discountAmount(row.classification, basketAmount) > 0)) return [];
    const result = bestCouponForBasket({amount: basketAmount, coupons: [row], now}, platform);
    return result.coupon ? [{coupon: row, discount_vnd: result.discount_vnd}] : [];
   }).sort((a, b) => reportCount(a.coupon) - reportCount(b.coupon) || b.discount_vnd - a.discount_vnd || sourceTime(a.coupon.expires_at) - sourceTime(b.coupon.expires_at) || String(a.coupon.id).localeCompare(String(b.coupon.id)))
    .filter(entry => { const code = couponScopeKey(entry.coupon); if (codes.has(code)) return false; codes.add(code); return true; });
   };
   // No assumed shipping fee, category, shop or new-customer eligibility.
   const ranking = rank(eligible.filter(row => !payment(row) && !row.payment_method));
   const selected = ranking[0] ?? null;
   const paymentPromo = selected ? rank(eligible.filter(row => payment(row) && couponScopeKey(row) !== couponScopeKey(selected.coupon) && row.stackable_with_platform_coupon === true &&
    row.stackability_source_url === row.source_url), amount - selected.discount_vnd)[0] ?? null : null;
   bestCouponByBasket[amount][platform] = {coupon: selected?.coupon ?? null, discount_vnd: selected?.discount_vnd ?? 0,
    backupCoupons: ranking.slice(1, 4), backupReason: ranking.length > 1 ? null : 'Chưa có mã dự phòng đủ điều kiện đã biết.',
    paymentPromo, ranking, reason: selected ? 'Đã đối chiếu điều kiện nguồn cho cỡ giỏ.' : 'Chưa có mã đủ điều kiện đã biết cho giỏ này.'};
  }
 }
 const deal_price_results = deals.map(deal => ({id: deal.id ?? null, ...bestPriceForDeal(deal, coupons, {now})}));
 return {schema: 'jayt-coupons-optimized-v1', generatedAt: new Date(now).toISOString(), fixtureOnly,
  voteSource: events.length ? 'EVENTS_PROVIDED' : 'MISSING_OR_EMPTY', coupons, bestCouponByBasket, recheckQueue: [...queued.values()],
  condition_coverage: voucherConditionCoverage(coupons), ...(deals.length ? {deal_price_results} : {}),
  gate: 'PASS', affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_REQUIRED_FOR_PUBLICATION'};
}

export const BASKET_EMPTY_REASON_CLEAN = 'Giỏ này hiện không có mã phù hợp.';

// Public metadata must resolve to the same code on the redirect-verified voucher shelf.
export function publicBasketTable(optimized, shelves, {emptyReason} = {}) {
 const fallbackReason = typeof emptyReason === 'string' && emptyReason.trim()
  ? emptyReason.trim() : 'Chưa có mã đủ điều kiện đã xác minh cho giỏ này.';
 const itemFor = row => row && shelves.find(shelf => shelf.id === 'vouchers-' + row.platform)?.items.find(item =>
  item.id === row.platform + ':' + row.id && item.status === 'AVAILABLE' &&
  typeof item.code === 'string' && item.code.trim() !== '' && item.code === row.code);
 return Object.fromEntries(BASKETS.map(amount => [amount, Object.fromEntries(PLATFORMS.map(platform => {
  const cell = optimized.bestCouponByBasket[amount][platform];
  const ranking = cell.ranking.filter(entry => itemFor(entry.coupon));
  const best = ranking[0], promo = best?.coupon.id === cell.coupon?.id && cell.paymentPromo && itemFor(cell.paymentPromo.coupon) ? cell.paymentPromo : null;
  return [platform, {couponId: best ? itemFor(best.coupon).id : null, discount_vnd: best?.discount_vnd ?? 0,
   backupCoupons: ranking.slice(1, 4).map(entry => ({couponId: itemFor(entry.coupon).id, discount_vnd: entry.discount_vnd})),
   paymentPromo: promo ? {couponId: itemFor(promo.coupon).id, discount_vnd: promo.discount_vnd, method: promo.coupon.payment_method} : null,
   reason: best ? cell.reason : fallbackReason}];
 }))]));
}

export function refreshBasketTable(table, shelves, {emptyReason} = {}) {
 const explicitFallback = typeof emptyReason === 'string' && emptyReason.trim() ? emptyReason.trim() : null;
 const available = new Map(PLATFORMS.map(platform => [platform, new Set((shelves.find(shelf => shelf.id === 'vouchers-' + platform)?.items ?? []).filter(item => item.status === 'AVAILABLE').map(item => item.id))]));
 return Object.fromEntries(BASKETS.map(amount => [amount, Object.fromEntries(PLATFORMS.map(platform => {
  const cell = table[amount][platform];
  const ranked = [{couponId: cell.couponId, discount_vnd: cell.discount_vnd}, ...cell.backupCoupons].filter(entry => available.get(platform).has(entry.couponId));
  const best = ranked[0];
  const empty = explicitFallback ?? (!cell.couponId && typeof cell.reason === 'string' && cell.reason.trim()
   ? cell.reason : 'Chưa có mã đủ điều kiện đã xác minh cho giỏ này.');
  return [platform, {couponId: best?.couponId ?? null, discount_vnd: best?.discount_vnd ?? 0, backupCoupons: ranked.slice(1),
   paymentPromo: best?.couponId === cell.couponId && cell.paymentPromo && available.get(platform).has(cell.paymentPromo.couponId) ? cell.paymentPromo : null,
   reason: best ? cell.reason : empty}];
 }))]));
}
