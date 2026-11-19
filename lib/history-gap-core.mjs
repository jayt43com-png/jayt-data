import {sourceTime} from './data-window.mjs';

export const HISTORY_GAP_SCHEMA = 'jayt-price-history-gap-v1';
export const DEFAULT_WINDOW_DAYS = 30;

const DAY_MS = 86400000;
const VN_OFFSET_MS = 7 * 3600000;

export function vietnamDayIndex(ms) {
 return Math.floor((ms + VN_OFFSET_MS) / DAY_MS);
}

export function vietnamDayString(dayIndex) {
 return new Date(dayIndex * DAY_MS).toISOString().slice(0, 10);
}

function normalizePlatform(value) {
 const raw = typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : 'unknown';
 if (raw === 'tiktok' || raw === 'tiktok shop' || raw === 'tiktok-shop') return 'tiktokshop';
 if (raw === 'tikivn') return 'tiki';
 if (raw === 'cellphones_cps') return 'cellphones';
 if (raw === 'lazaffiliate') return 'lazada';
 return raw;
}

function hasSource(point) {
 const src = point?.source ?? point?.source_url;
 return typeof src === 'string' && src.trim().length > 0;
}

function validateOptions(now, windowDays) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
  throw Error('HISTORY_GAP_CLOCK_INVALID');
 }
 if (!Number.isSafeInteger(windowDays) || windowDays < 1) {
  throw Error('HISTORY_GAP_WINDOW_INVALID');
 }
}

export function classifyGapBucket(observedDays, missingDays) {
 if (observedDays <= 0) return 'empty';
 if (missingDays === 0) return 'continuous';
 if (missingDays <= 2) return 'gap_1_2';
 return 'gap_3_plus';
}

// Read-only analysis of one SKU's price observations in the trailing Vietnam-time window.
// Never backfills missing days or mutates input observations.
export function analyzeSkuHistory(observations, {now = Date.now(), windowDays = DEFAULT_WINDOW_DAYS, includeFixtures = false} = {}) {
 validateOptions(now, windowDays);
 if (!Array.isArray(observations)) throw Error('HISTORY_GAP_INPUT_INVALID');

 const windowEndDay = vietnamDayIndex(now);
 const windowStartDay = windowEndDay - (windowDays - 1);
 const skipped = {missing_source: 0, invalid_time: 0, outside_window: 0, conflicted: 0, fixture_only: 0};
 const daySet = new Set();

 for (const point of observations) {
  if (!point || typeof point !== 'object') { skipped.invalid_time++; continue; }
  if (point.conflicted === true) { skipped.conflicted++; continue; }
  if (!includeFixtures && point.fixtureOnly === true) { skipped.fixture_only++; continue; }
  if (!hasSource(point)) { skipped.missing_source++; continue; }
  const at = sourceTime(point.observed_at);
  if (!Number.isFinite(at) || at > now) { skipped.invalid_time++; continue; }
  const day = vietnamDayIndex(at);
  if (day < windowStartDay || day > windowEndDay) { skipped.outside_window++; continue; }
  daySet.add(day);
 }

 const days = [...daySet].sort((a, b) => a - b);
 if (days.length === 0) {
  return {
   observed_days: 0,
   missing_days: 0,
   max_gap_days: 0,
   first_day: null,
   last_day: null,
   bucket: 'empty',
   skipped
  };
 }

 let missingDays = 0;
 let maxGapDays = 0;
 for (let i = 1; i < days.length; i++) {
  const gap = days[i] - days[i - 1] - 1;
  if (gap > 0) {
   missingDays += gap;
   if (gap > maxGapDays) maxGapDays = gap;
  }
 }

 return {
  observed_days: days.length,
  missing_days: missingDays,
  max_gap_days: maxGapDays,
  first_day: vietnamDayString(days[0]),
  last_day: vietnamDayString(days[days.length - 1]),
  bucket: classifyGapBucket(days.length, missingDays),
  skipped
 };
}

function emptyPlatformRow(platform) {
 return {
  platform,
  total_skus: 0,
  active_skus: 0,
  empty_skus: 0,
  continuous: 0,
  gap_1_2: 0,
  gap_3_plus: 0,
  max_gap_days: 0
 };
}

// Group flat observations or pre-grouped SKU entries by platform and gap bucket.
export function buildHistoryGapReport(entries, {now = Date.now(), windowDays = DEFAULT_WINDOW_DAYS, includeFixtures = false, source = 'price-history'} = {}) {
 validateOptions(now, windowDays);
 if (!Array.isArray(entries)) throw Error('HISTORY_GAP_INPUT_INVALID');

 const windowEndDay = vietnamDayIndex(now);
 const windowStartDay = windowEndDay - (windowDays - 1);
 const skuGroups = new Map();
 const skipped = {invalid_identity: 0, missing_source: 0, invalid_time: 0, outside_window: 0, conflicted: 0, fixture_only: 0};

 for (const entry of entries) {
  if (!entry || typeof entry !== 'object') { skipped.invalid_identity++; continue; }
  if (!Array.isArray(entry.observations) && !includeFixtures && entry.fixtureOnly === true) {
   skipped.fixture_only++;
   continue;
  }
  const itemId = typeof entry.item_id === 'string' ? entry.item_id.trim() : '';
  if (!itemId) { skipped.invalid_identity++; continue; }
  const platform = normalizePlatform(entry.platform);
  const variantKey = entry.variant_key ?? null;
  const sellerKey = entry.seller_key ?? null;
  const key = JSON.stringify([platform, itemId, variantKey, sellerKey]);
  if (!skuGroups.has(key)) {
   skuGroups.set(key, {platform, item_id: itemId, variant_key: variantKey, seller_key: sellerKey, observations: []});
  }
  const group = skuGroups.get(key);
  if (Array.isArray(entry.observations)) {
   for (const obs of entry.observations) group.observations.push(obs);
  } else {
   group.observations.push(entry);
  }
 }

 const platforms = new Map();
 const totals = {total_skus: 0, active_skus: 0, empty_skus: 0, continuous: 0, gap_1_2: 0, gap_3_plus: 0, max_gap_days: 0};

 for (const group of skuGroups.values()) {
  const analysis = analyzeSkuHistory(group.observations, {now, windowDays, includeFixtures});
  skipped.missing_source += analysis.skipped.missing_source;
  skipped.invalid_time += analysis.skipped.invalid_time;
  skipped.outside_window += analysis.skipped.outside_window;
  skipped.conflicted += analysis.skipped.conflicted;
  skipped.fixture_only += analysis.skipped.fixture_only;

  if (!platforms.has(group.platform)) platforms.set(group.platform, emptyPlatformRow(group.platform));
  const row = platforms.get(group.platform);
  row.total_skus++;
  totals.total_skus++;
  if (analysis.bucket === 'empty') {
   row.empty_skus++;
   totals.empty_skus++;
  } else {
   row.active_skus++;
   totals.active_skus++;
   row[analysis.bucket]++;
   totals[analysis.bucket]++;
   if (analysis.max_gap_days > row.max_gap_days) row.max_gap_days = analysis.max_gap_days;
   if (analysis.max_gap_days > totals.max_gap_days) totals.max_gap_days = analysis.max_gap_days;
  }
 }

 const asOf = new Date(now).toISOString();
 return {
  schema: HISTORY_GAP_SCHEMA,
  as_of: asOf,
  observed_at: asOf,
  source,
  window_days: windowDays,
  window_start_day: vietnamDayString(windowStartDay),
  window_end_day: vietnamDayString(windowEndDay),
  totals,
  platforms: [...platforms.values()].sort((a, b) => a.platform.localeCompare(b.platform)),
  skipped
 };
}
