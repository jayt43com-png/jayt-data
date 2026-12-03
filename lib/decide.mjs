import {upcomingVerifiedSale} from './sale-calendar.mjs';
import {platformKey} from './fair-ranking.mjs';
import {copyGate} from './copy-gate.mjs';
import {sourceTime} from './data-window.mjs';
import {matchCoupons} from './coupon-matcher.mjs';
import {listPriceEvidence, observedPrice, priceObservationsFor} from './list-price-evidence.mjs';
import {auditPriceIntegrity} from './price-integrity-auditor.mjs';
import {declaredPercentSale} from './declared-sale.mjs';

const DAY = 86400000;
export const DECISION_LABELS = Object.freeze(['Nên mua', 'Mua được, có mã', 'Nên đợi', 'Chưa đủ căn cứ']);
// N defaults to 3 independent source instants and can never fall below 2.
// Listing discounts and coupons do not bypass this minimum history requirement.
export function decide(record, options = {}) {
 const now = options.now ?? Date.now(), minimum = options.minObservations ?? 3;
 if (!Number.isInteger(minimum) || minimum < 2) throw Error('MIN_OBSERVATIONS_INVALID');
 const price = observedPrice(record), captured = sourceTime(record.observed_at ?? record.observedAt);
 const points = priceObservationsFor(record, {...options, now: Math.min(now, captured)})
  .filter(point => sourceTime(point.observed_at) >= now - 30 * DAY);
 const low = points.length ? Math.min(...points.map(point => point.price_vnd)) : null;
 let priceIntegrity;
 const result = (label, reason, code, canClaimLowest = false) => {
  if (!copyGate(label) || !copyGate(reason)) throw Error('DECISION_COPY_INVALID');
  return {label, reason, code, pointCount: points.length, minObservations: minimum, low30d: low, canClaimLowest,
   ...(priceIntegrity ? {priceIntegrity} : {})};
 };
 if (!price || !Number.isFinite(now) || !(captured <= now && now - captured <= 3 * DAY) ||
     record.historical === true || [record.expires_at, record.expiresAt].some(expiry => expiry != null && !(sourceTime(expiry) > now)) ||
     [record.source_updated_at, record.sourceUpdatedAt, record.priceSource?.observed_at, record.priceSource?.source_updated_at]
      .some(time => time != null && !(sourceTime(time) <= captured && now - sourceTime(time) <= 3 * DAY)) ||
     ![record.product_url, record.source_url, record.sourceUrl, record.priceSource?.source_url].some(url => {
      try { return new URL(url).protocol === 'https:'; } catch { return false; }
     })) return result(DECISION_LABELS[3], 'Bạn xem giá và điều kiện tại sàn trước khi chọn.', 'CURRENT_SOURCE_REQUIRED');
 priceIntegrity = auditPriceIntegrity(record, options);
 if (!priceIntegrity.eligible) return result(DECISION_LABELS[2],
  priceIntegrity.code === 'SUSPECTED_BAIT_VARIANT' ? 'Giá có thể thuộc phụ kiện hoặc biến thể khác; bạn kiểm tra lại trước khi chọn.' :
   'Giá bán cao hơn trung vị 30 ngày trên 5%; bạn nên đợi mức giá tốt hơn.', priceIntegrity.code);
 const listing = listPriceEvidence(record, options);
 const declaredPct = record.declaredSalePct ?? record.sale_pct_declared;
 const declared = declaredPct !== undefined ? declaredPercentSale({priceVnd: price, pct: declaredPct, platform: platformKey(record)}) : null;
 const under15 = Boolean(
  (listing.strikePrice && BigInt(price) * 100n > BigInt(listing.strikePrice) * 85n) ||
  (declared && declared.sale_pct_declared < 15)
 );
 const sale = under15
  ? upcomingVerifiedSale(options.saleCalendar, platformKey(record), {now, fixtureOnly: record.fixtureOnly === true}) : null;
 if (sale) {
  const local = new Date(sourceTime(sale.start) + 7 * 3600000).toISOString();
  const date = local.slice(8, 10) + '.' + local.slice(5, 7), time = local.slice(14, 16) === '00' ? Number(local.slice(11, 13)) + 'h' : local.slice(11, 16);
  const reason = `Khoan mua hôm nay · Đợi ${time} ${date}. Giá hiện giảm dưới 15% theo nguồn; bạn so lại khi sale mở.`;
  if (!copyGate(reason)) throw Error('WAIT_FOR_SALE_COPY_INVALID');
  return {...result(DECISION_LABELS[2], reason, 'WAIT_FOR_SALE'), waitForSale: {
   eventId: sale.id, platform: sale.platform, startsAt: sale.start, verifiedAt: sale.verifiedAt,
   evaluatedAt: new Date(now).toISOString(), verifiedExpiresAt: sale.start}};
 }
 if (points.length < minimum || priceIntegrity.observationDays < 3) return result(DECISION_LABELS[3], 'Bạn xem giá và điều kiện tại sàn trước khi chọn.', 'MORE_OBSERVATIONS_REQUIRED');
 if (listing.suspectedInflation) return result(DECISION_LABELS[2], 'Giá niêm yết vừa tăng; bạn đợi mức giá rõ ràng hơn.', 'LISTING_JUMP_WITHIN_14_DAYS');
 if (price <= low) return result(DECISION_LABELS[0], 'Giá không cao hơn các mốc đã kiểm trong 30 ngày.', 'AT_OBSERVED_30_DAY_LOW', true);
 if (listing.strikePrice && BigInt(price) * 100n <= BigInt(listing.strikePrice) * 80n) {
  return result(DECISION_LABELS[0], 'Giảm ít nhất 20% so với giá niêm yết vừa kiểm từ nguồn.', 'SOURCED_DISCOUNT_AT_LEAST_20');
 }
 const coupons = [...(record.suggestedCoupons || []), ...(options.coupons || [])];
 if (matchCoupons(record, coupons, options).applicable.length) {
  return result(DECISION_LABELS[1], 'Có mã khớp món này; bạn xem điều kiện trước khi dùng.', 'APPLICABLE_COUPON');
 }
 return result(DECISION_LABELS[2], 'Giá đang cao hơn mức đã kiểm trong 30 ngày; bạn đợi thêm.', 'ABOVE_OBSERVED_30_DAY_LOW');
}

// Offline honesty gate for the public pricing projection, including comparison
// offers. Evidence provenance is already rewritten to the validated affiliate.
export function validatePriceHonesty(offer) {
 const need = (ok, reason) => { if (!ok) throw Error(reason); };
 const decision = offer?.decision, evidence = offer?.listPriceEvidence;
 need(decision && DECISION_LABELS.includes(decision.label) && typeof decision.reason === 'string' && decision.reason.length > 0 &&
  copyGate(decision.label) && copyGate(decision.reason), 'PRICE_DECISION_REQUIRED');
 need(Number.isInteger(decision.pointCount) && decision.pointCount >= 0 && Number.isInteger(decision.minObservations) &&
  decision.minObservations >= 2 && typeof decision.canClaimLowest === 'boolean', 'PRICE_HISTORY_COUNT_INVALID');
 need(decision.pointCount >= decision.minObservations || decision.label === DECISION_LABELS[3] ||
  ['WAIT_FOR_SALE', 'SUSPECTED_BAIT_VARIANT', 'SALE_PRICE_ABOVE_30_DAY_MEDIAN'].includes(decision.code), 'PRICE_LABEL_WITHOUT_HISTORY');
 if (decision.priceIntegrity) {
  const audit = decision.priceIntegrity;
  need(!audit.priceIntegrityBadge || audit.observationDays >= 3 && audit.eligible, 'INTEGRITY_BADGE_WITHOUT_HISTORY');
  need(audit.eligible || decision.label === DECISION_LABELS[2] && !decision.canClaimLowest && decision.code === audit.code,
   'PRICE_INTEGRITY_BLOCK_BYPASSED');
 }
 if (decision.code === 'WAIT_FOR_SALE') {
  const wait = decision.waitForSale;
  const under15 = Boolean(
   (offer.strikePrice && BigInt(offer.price) * 100n > BigInt(offer.strikePrice) * 85n) ||
   (Number.isInteger(offer.declaredSalePct) && offer.declaredSalePct >= 10 && offer.declaredSalePct < 15)
  );
  need(decision.label === DECISION_LABELS[2] && !decision.canClaimLowest && copyGate(decision.reason) && wait &&
   wait.startsAt === wait.verifiedExpiresAt && sourceTime(wait.verifiedAt) <= sourceTime(wait.evaluatedAt) &&
   sourceTime(wait.startsAt) > sourceTime(wait.evaluatedAt) && sourceTime(wait.startsAt) - sourceTime(wait.evaluatedAt) <= 72 * 3600000 &&
   under15, 'WAIT_FOR_SALE_EVIDENCE_INVALID');
 }
 if (offer.strikePrice != null) {
  need(Number.isSafeInteger(offer.strikePrice) && offer.strikePrice > offer.price && evidence?.status === 'AVAILABLE' &&
   evidence.strikePrice === offer.strikePrice && evidence.sourceUrl && evidence.sourceKind &&
   Number.isFinite(sourceTime(evidence.observedAt)) && evidence.suspectedInflation === false, 'UNSOURCED_STRIKE_PRICE');
 }
 need(offer.listingPrice === offer.strikePrice, 'LISTING_STRIKE_MISMATCH');
 if (decision.canClaimLowest || /giá thấp nhất/iu.test(decision.label + ' ' + decision.reason)) {
  need(decision.pointCount >= Math.max(2, decision.minObservations) && decision.label === DECISION_LABELS[0] &&
   Number.isSafeInteger(decision.low30d) && offer.price > 0 && offer.price <= decision.low30d, 'LOWEST_CLAIM_WITHOUT_HISTORY');
 }
 if (decision.label === DECISION_LABELS[0]) need(decision.canClaimLowest ||
  offer.strikePrice && BigInt(offer.price) * 100n <= BigInt(offer.strikePrice) * 80n, 'BUY_LABEL_WITHOUT_EVIDENCE');
 return true;
}
