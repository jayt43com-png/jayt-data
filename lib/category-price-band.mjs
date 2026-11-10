import {sourceTime} from './data-window.mjs';
import {catalogSubType, catalogRejection} from './catalog-hygiene-and-diversity.mjs';
import {observedPrice} from './list-price-evidence.mjs';
import {auditPriceIntegrity} from './price-integrity-auditor.mjs';
import {platformKey} from './fair-ranking.mjs';

export function recordCategoryId(record) {
 if (!record || typeof record !== 'object') return null;
 const explicit = record.category_id ?? record.categoryId ?? record.category_key ?? record.subType ?? record.sub_type;
 if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
 if (typeof explicit === 'number') return String(explicit);
 const sub = catalogSubType(record);
 if (sub) return sub;
 const cat = record.category ?? record.cate ?? record.category_name;
 if (typeof cat === 'string' && cat.trim()) return cat.trim();
 return null;
}

export function recordPrice(record) {
 const price = observedPrice(record) ?? record.priceVnd ?? record.salePrice ?? record.price_vnd;
 return Number.isSafeInteger(price) && price > 0 ? price : null;
}

export function recordHasEvidence(record, {now = Date.now(), allowFixtures = false} = {}) {
 if (!record || typeof record !== 'object') return false;
 if (record.fixtureOnly === true && !allowFixtures) return false;
 if (record.historical === true) return false;
 if (record.stock === 0 || record.in_stock === false || record.has_inventory === false) return false;
 if (catalogRejection(record)) return false;
 const price = recordPrice(record);
 if (!price) return false;
 const observed = sourceTime(record.observed_at ?? record.observedAt ?? record.source?.checkedAt ?? record.verified_at);
 if (Number.isFinite(observed) && (observed > now || now - observed > 72 * 3600000)) return false;
 const expiry = sourceTime(record.expires_at ?? record.expiresAt ?? record.conservative_time_window?.stop_display_at);
 if (Number.isFinite(expiry) && expiry <= now) return false;
 const audit = auditPriceIntegrity(record, {now});
 if (audit.code === 'SUSPECTED_BAIT_VARIANT') return false;
 return true;
}

export function calculatePercentile(sortedValues, p) {
 if (!sortedValues || !sortedValues.length) return null;
 const n = sortedValues.length;
 if (n < 8) return null;
 const pos = p * n;
 if (Number.isInteger(pos)) {
  return Math.round((sortedValues[pos - 1] + sortedValues[pos]) / 2);
 }
 return sortedValues[Math.floor(pos)];
}

export function pricePosition(price, band) {
 if (!band || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
 if (typeof band.min !== 'number' || typeof band.max !== 'number') return null;
 if (band.min >= band.max || (band.n ?? 0) < 8) return null;
 if (price < band.min) return 'rẻ';
 if (price > band.max) return 'đắt';
 return 'vừa';
}

export function calculateCategoryPriceBands(records = [], {now = Date.now(), allowFixtures = false} = {}) {
 const byCategory = new Map();
 const latestById = new Map();
 for (const row of records) {
  if (!row || typeof row !== 'object') continue;
  if (!recordHasEvidence(row, {now, allowFixtures})) continue;
  const platform = platformKey(row);
  const id = String(row.id ?? row.product_id ?? '');
  if (!id) continue;
  const key = platform + ':' + id;
  const observed = sourceTime(row.observed_at ?? row.observedAt ?? row.source?.checkedAt) || 0;
  const prev = latestById.get(key);
  if (!prev || observed > prev.observed) {
   latestById.set(key, {row, observed});
  }
 }
 for (const {row} of latestById.values()) {
  const categoryId = recordCategoryId(row);
  if (!categoryId) continue;
  const price = recordPrice(row);
  if (!price) continue;
  if (!byCategory.has(categoryId)) byCategory.set(categoryId, []);
  byCategory.get(categoryId).push({price, row});
 }
 const bands = new Map();
 const as_of = new Date(now).toISOString();
 for (const [categoryId, items] of byCategory.entries()) {
  if (items.length < 8) continue;
  const prices = items.map(item => item.price).sort((a, b) => a - b);
  const min = calculatePercentile(prices, 0.25);
  const max = calculatePercentile(prices, 0.75);
  if (min == null || max == null || min >= max) continue;
  bands.set(categoryId, {min, max, n: items.length, as_of});
 }
 return bands;
}

export function attachCategoryPriceBands(shelves = [], bands = new Map(), {productSources = new Map(), now = Date.now()} = {}) {
 for (const shelf of shelves) {
  for (const item of shelf.items ?? []) {
   const raw = productSources.get(item.id) ?? item;
   const catId = recordCategoryId(raw) ?? recordCategoryId(item);
   if (catId && bands.has(catId)) {
    const band = bands.get(catId);
    if (band && band.min < band.max && band.n >= 8 && Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0) {
     const pos = pricePosition(item.priceVnd, band);
     if (pos) {
      item.category_price_band = band;
      item.price_position = pos;
      if (raw.category_id ?? item.category_id) {
       item.category_id = raw.category_id ?? item.category_id;
      }
      continue;
     }
    }
   }
   delete item.category_price_band;
   delete item.price_position;
  }
 }
 return shelves;
}
