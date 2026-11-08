import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {freshTime} from './importers/shopee-csv-importer.mjs';

export const PLATFORM_TARGETS = Object.freeze({shopee: .30, tiktokshop: .20, lazada: .20, tiki: .15, partners: .15});
const aliases = {'tikivn': 'tiki', 'tiktok': 'tiktokshop', 'tiktok shop': 'tiktokshop', 'tiktok-shop': 'tiktokshop', 'cellphones_cps': 'cellphones', 'lazaffiliate': 'lazada'};
export function platformKey(record) {
 const key = String(record.platform || record.merchant || record.partner || '').trim().toLowerCase();
 return aliases[key] || key;
}
const money = value => Number.isSafeInteger(value) && value > 0 ? value : null;

// Normalization retains the captured clock; a successful offline gate is not live verification.
export function prepareOffer(record, options = {}) {
 const now = options.now ?? Date.now();
 if (!record || !Number.isFinite(now) || !record.id || !record.name?.trim()) return {reason: 'INVALID_OFFER'};
 const platform = platformKey(record), observed_at = record.observed_at || record.observedAt;
 if (record.historical === true || !freshTime(observed_at, now)) return {reason: 'STALE_OR_HISTORICAL_OFFER'};
 if (record.status && !['AVAILABLE', 'PUBLISHED', 'READY_OFFLINE'].includes(record.status)) return {reason: 'UPSTREAM_UNAVAILABLE'};
 const price = money(record.observedPrice ?? record.price_vnd ?? record.priceVnd ?? record.salePrice);
 const range = record.priceKind === 'VARIANT_RANGE' && money(record.priceMin) && money(record.priceMax) && record.priceMax >= record.priceMin;
 const window = record.conservative_time_window;
 const partnerOffer = ['PARTNER_OFFER', 'COPY_CODE'].includes(record.kind) && record.terms?.trim() &&
  Date.parse(window?.not_before) <= now && Date.parse(window?.stop_display_at) > now;
 if (!price && !range && !partnerOffer) return {reason: 'MISSING_PRICE'};
 const aff_link = record.aff_link || record.affiliate_url || record.affiliateUrl || options.goRoutes?.[record.goPath];
 let destination;
 try { destination = new URL(aff_link).searchParams.get('url'); } catch {}
 const product_url = record.product_url || record.source_url || record.sourceUrl || destination;
 const publicLinks = Object.fromEntries(Object.entries(record.publicLinks || {}).map(([key, link]) => [key, link === product_url ? aff_link : link]));
 const merchant = record.merchant ? platformKey({platform: record.merchant}) : platform;
 const normalized = {...record, platform, merchant, observed_at, aff_link, product_url, publicLinks};
 if (record.stock === 0 || record.has_inventory === false) return {reason: 'SOURCE_OUT_OF_STOCK'};
 const gate = guardRecord(normalized, {...options, now});
 if (gate.status !== 'AVAILABLE') return {reason: gate.reasons.join(',')};
 normalized.aff_link = options.goRoutes?.[aff_link] || aff_link;
 return {record: normalized, price, platform};
}

export function compareCustomerBenefit(a, b) {
 const price = row => row.observedPrice ?? row.price_vnd ?? row.priceVnd ?? row.salePrice ?? Infinity;
 // No commission, sales estimates or guessed coupon deductions enter this order.
 return price(a) - price(b) || Date.parse(b.observed_at || b.observedAt) - Date.parse(a.observed_at || a.observedAt) || String(a.id).localeCompare(String(b.id));
}

// Weighted deficit scheduling redistributes unavailable quotas without fabricating stock.
export function fairPlatformInterleave(records, options = {}) {
 const buckets = Object.fromEntries(Object.keys(PLATFORM_TARGETS).map(key => [key, []]));
 const counts = Object.fromEntries(Object.keys(buckets).map(key => [key, 0])), seen = new Set(), output = [];
 const offers = records.map(input => prepareOffer(input, options)).filter(offer => offer.record)
  .sort((a, b) => compareCustomerBenefit(a.record, b.record));
 for (const offer of offers) {
  (buckets[offer.platform] || buckets.partners).push(offer.record);
 }
 const groupKey = row => row.canonical_group_key || JSON.stringify([row.platform, row.id]);
 while (Object.values(buckets).some(bucket => bucket.length)) {
  // Keep cross-platform candidates until a quota slot actually chooses the product.
  for (const bucket of Object.values(buckets)) {
   while (bucket.length && seen.has(groupKey(bucket[0]))) bucket.shift();
  }
  let available = Object.keys(buckets).filter(key => buckets[key].length);
  if (!available.length) break;
  if (output.length < 20 && counts.tiki >= 5 && available.some(key => key !== 'tiki')) available = available.filter(key => key !== 'tiki');
  const totalWeight = available.reduce((sum, key) => sum + PLATFORM_TARGETS[key], 0);
  available.sort((a, b) => ((output.length + 1) * PLATFORM_TARGETS[b] / totalWeight - counts[b]) -
   ((output.length + 1) * PLATFORM_TARGETS[a] / totalWeight - counts[a]) || compareCustomerBenefit(buckets[a][0], buckets[b][0]));
  const selected = available[0];
  const row = buckets[selected].shift();
  seen.add(groupKey(row)); output.push(row); counts[selected]++;
 }
 return output;
}
