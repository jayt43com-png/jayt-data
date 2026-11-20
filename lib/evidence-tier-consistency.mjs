import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {evidenceFor} from './evidence-engine.mjs';
import {EVIDENCE_TIERS} from './data-rule-gate.mjs';
import {sourceTime} from './data-window.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const money = value => Number.isSafeInteger(value) && value > 0;
const priceOf = item => item?.price_vnd ?? item?.observedPrice ?? item?.priceVnd ?? item?.salePrice;
const observedOf = item => item?.observed_at ?? item?.observedAt ?? item?.source?.checkedAt;
const sourceOf = item => typeof item?.source === 'string' ? item.source : item?.source?.label;
const originalOf = item => item?.price_original ?? item?.original_price ?? item?.listing_price_vnd ?? item?.listingPrice;
const historyTiers = new Set(['E1', 'E2', 'E3']);

function inspect(item, now) {
 const tier = item?.evidence_tier;
 // Old snapshots without tiers are counted separately, never promoted.
 if (tier == null || tier === '') return {tier: null, allowed_tier: null, missing_fields: [], reasons: [], skipped: true};
 const missing = [], reasons = [];
 const require = (field, valid) => { if (!valid) missing.push(field); };
 require('id', text(item.item_id ?? item.id));
 require('platform', text(item.platform));
 require('priceVnd', money(priceOf(item)));
 require('source', text(sourceOf(item)));
 require('observed_at/source.checkedAt', Number.isFinite(sourceTime(observedOf(item))));
 const current = {...item, item_id: item.item_id ?? item.id, source: sourceOf(item),
  price_vnd: priceOf(item), observed_at: observedOf(item)};
 const raw = item.price_history ?? item.history;
 const nested = raw == null;
 const points = nested ? item.sparkline : raw;
 // A sparkline belongs to its parent item. Its own source/time/price remain
 // mandatory; never copy these from the current observation or fill days.
 const history = Array.isArray(points) ? points.map(point => nested ? {
  item_id: current.item_id, platform: current.platform, variant_key: current.variant_key,
  seller_key: current.seller_key, source_url: current.source_url, source_kind: current.source_kind,
  ...point, source: sourceOf(point), observed_at: observedOf(point), price_vnd: priceOf(point),
 } : point) : [];
 if (historyTiers.has(tier)) {
  require('price_history_days', Number.isSafeInteger(item.price_history_days) && item.price_history_days >= 0);
  require('price_history/sparkline', Array.isArray(points) && points.length > 0);
  for (const [index, point] of history.entries()) {
   require(`history[${index}].source`, text(sourceOf(point)));
   require(`history[${index}].observed_at`, Number.isFinite(sourceTime(observedOf(point))));
   require(`history[${index}].price_vnd`, money(priceOf(point)));
  }
 }
 if (tier === 'E4') {
  const coupon = item.best_coupon;
  for (const field of ['voucher_id', 'code']) require(`best_coupon.${field}`, text(coupon?.[field]));
  require('best_coupon.discount_vnd', money(coupon?.discount_vnd));
  require('best_coupon.expires_at', Number.isFinite(sourceTime(coupon?.expires_at)));
  require('best_coupon.source.label', text(coupon?.source?.label));
  require('best_coupon.source.checkedAt', Number.isFinite(sourceTime(coupon?.source?.checkedAt)));
  require('best_coupon.source.goPath', text(coupon?.source?.goPath));
  require('price_after_coupon', money(item.price_after_coupon));
 }
 if (tier === 'E7') {
  require('price_original', money(originalOf(item)));
  // Snapshot v1 does not retain raw paired-price proof. Do not manufacture it
  // from a crossed-out price: report the missing proof for upstream inspection.
  const proof = item.discountEvidence;
  require('discountEvidence.basis', text(proof?.basis));
  require('discountEvidence.listingPrice', money(proof?.listingPrice));
  require('discountEvidence.salePrice', money(proof?.salePrice));
  require('discountEvidence.source_url', text(proof?.source_url));
  require('discountEvidence.observedAt', Number.isFinite(sourceTime(proof?.observedAt)));
 }
 const actual = evidenceFor(current, history, {now});
 // A stronger history tier cannot validate a broken coupon or paired-price
 // claim. Reuse the engine without the earlier alternatives for these tiers.
 const claimed = tier === 'E4' ? evidenceFor(current, [], {now}) : tier === 'E7' ?
  evidenceFor({...current, best_coupon: undefined}, [], {now}) : actual;
 const rank = EVIDENCE_TIERS.indexOf(tier), actualRank = EVIDENCE_TIERS.indexOf(actual.tier);
 if (rank === -1) reasons.push('UNSUPPORTED_TIER: E5/E6 have no approved rule; tier must be in ' + EVIDENCE_TIERS.join(','));
 else if (actualRank === -1 || rank < actualRank)
  reasons.push(`TIER_EXCEEDS_EVIDENCE: claimed=${tier}, allowed=${actual.tier ?? 'none'}; price/history/source/time/coupon/paired-price proof do not establish the claim`);
 else if ((tier === 'E4' || tier === 'E7') && claimed.tier !== tier)
  reasons.push(`CLAIMED_TIER_NOT_ESTABLISHED: claimed=${tier}; its coupon/paired-price proof is invalid despite allowed=${actual.tier}`);
 if (historyTiers.has(tier) && Number.isSafeInteger(item.price_history_days)) {
  const minimum = tier === 'E3' ? 3 : 7;
  if (item.price_history_days < minimum) reasons.push(`HISTORY_DAYS_BELOW_TIER: ${item.price_history_days}<${minimum}`);
  if (item.price_history_days > actual.price_history_days)
   reasons.push(`HISTORY_DAYS_EXCEED_OBSERVATIONS: ${item.price_history_days}>${actual.price_history_days}`);
 }
 if (missing.length) reasons.push('REQUIRED_FIELDS_MISSING_OR_INVALID: ' + missing.join(', '));
 return {tier, allowed_tier: actual.tier, missing_fields: missing, reasons,
  overclaim: reasons.some(reason => !reason.startsWith('REQUIRED_FIELDS_')), skipped: false};
}

// Read-only audit of the deals shelf, at snapshot generation time by default.
// Counts are per item, not per field; an item can have both issue types.
export function checkEvidenceTierConsistency(snapshot, {now = snapshot?.generatedAt ?? Date.now()} = {}) {
 if (!Array.isArray(snapshot?.shelves)) throw Error('EVIDENCE_SNAPSHOT_INVALID');
 const end = now instanceof Date ? now.getTime() : typeof now === 'string' ? sourceTime(now) : now;
 if (!Number.isFinite(end)) throw Error('EVIDENCE_CLOCK_INVALID');
 const platforms = new Map(), issues = [];
 const totals = {items: 0, OVERCLAIM: 0, MISSING_FIELD: 0, without_evidence_tier: 0};
 for (const shelf of snapshot.shelves) {
  if (shelf?.id !== 'deals') continue;
  if (!Array.isArray(shelf.items)) throw Error('EVIDENCE_SNAPSHOT_INVALID');
  for (const item of shelf.items) {
   const rawPlatform = text(item?.platform) ? item.platform.trim().toLowerCase() : 'unknown';
   const platform = rawPlatform === 'tiktok' ? 'tiktokshop' : rawPlatform;
   if (!platforms.has(platform)) platforms.set(platform, {platform, ...totals, items: 0,
    OVERCLAIM: 0, MISSING_FIELD: 0, without_evidence_tier: 0});
   const stats = platforms.get(platform), result = inspect(item, end);
   for (const counts of [stats, totals]) {
    counts.items++;
    if (result.overclaim) counts.OVERCLAIM++;
    if (result.missing_fields.length) counts.MISSING_FIELD++;
    if (result.skipped) counts.without_evidence_tier++;
   }
   if (result.reasons.length) issues.push({id: item?.item_id ?? item?.id ?? null, platform,
    codes: [...(result.overclaim ? ['OVERCLAIM'] : []), ...(result.missing_fields.length ? ['MISSING_FIELD'] : [])], ...result});
  }
 }
 return {as_of: new Date(end).toISOString(), totals,
  platforms: [...platforms.values()].sort((a, b) => a.platform.localeCompare(b.platform)), issues};
}

// Standalone caller only; workflow integration is a separate scoped item.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length > 3) throw Error('Usage: node lib/evidence-tier-consistency.mjs [snapshot.json]');
  const snapshot = JSON.parse((await readFile(process.argv[2] ?? 'src/site-snapshot.json', 'utf8')).replace(/^\uFEFF/, ''));
  const report = checkEvidenceTierConsistency(snapshot);
  console.log(JSON.stringify(report));
  if (report.totals.OVERCLAIM || report.totals.MISSING_FIELD) process.exitCode = 1;
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
