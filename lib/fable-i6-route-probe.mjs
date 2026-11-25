import {sourceTime} from './data-window.mjs';

export const PLATFORMS = Object.freeze(['shopee', 'lazada', 'tiki', 'tiktok', 'cellphones']);
export const MIN_REACHED = 1;
export const MAX_MEDIAN_MS = 8000;
export const MIN_SHELF_DEALS = 1;
export const MAX_AGE_HOURS = 72;

const HOUR_MS = 3600000;

function isPlainObject(value) {
 return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasSource(value) {
 if (typeof value === 'string') return value.trim().length > 0;
 return isPlainObject(value) && Object.keys(value).length > 0;
}

function parseIsoTime(value) {
 if (typeof value !== 'string') return NaN;
 const trimmed = value.trim().replace(/(\.\d{3})\d+(Z|[+-]\d{2}:\d{2})$/, '$1$2');
 return sourceTime(trimmed);
}

function normalizePlatform(raw) {
 if (typeof raw !== 'string') return null;
 const key = raw.trim().toLowerCase();
 if (key === 'tiktokshop' || key === 'tiktok-shop' || key === 'tiktok_shop') return 'tiktok';
 if (key === 'cps' || key === 'cellphones.com.vn') return 'cellphones';
 return PLATFORMS.includes(key) ? key : null;
}

function finiteNumber(value, fallback) {
 return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseNow(now) {
 if (now === undefined || now === null) return Date.now();
 if (typeof now === 'number') return Number.isFinite(now) ? now : NaN;
 if (now instanceof Date) return Number.isFinite(now.getTime()) ? now.getTime() : NaN;
 if (typeof now === 'string') return parseIsoTime(now);
 return NaN;
}

function computeMedian(values) {
 const sorted = values
  .filter(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
  .sort((a, b) => a - b);
 if (!sorted.length) return null;
 const mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function extractSampleMs(sample) {
 if (typeof sample === 'number') return Number.isFinite(sample) && sample >= 0 ? sample : null;
 if (!isPlainObject(sample)) return null;
 if (sample.reached === false) return null;
 if (Object.hasOwn(sample, 've') && typeof sample.ve === 'string' && sample.ve.trim().length === 0) return null;
 const candidate = sample.ms ?? sample.trangSanHienMs ?? sample.duration_ms;
 return typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0 ? candidate : null;
}

function extractPlatformEntry(entry) {
 if (!isPlainObject(entry)) {
  return {routeOk: 0, routeTotal: 0, validMs: [], reached: 0, embeddedShelf: null};
 }
 const route = isPlainObject(entry.route) ? entry.route : null;
 const routeOk = route && typeof route.ok === 'number' && Number.isFinite(route.ok) ? route.ok : 0;
 const routeTotal = route && typeof route.total === 'number' && Number.isFinite(route.total) ? route.total : 0;
 const followObj = isPlainObject(entry.follow) ? entry.follow : null;
 const rawSamples = Array.isArray(entry.samples)
  ? entry.samples
  : Array.isArray(followObj?.samples)
   ? followObj.samples
   : null;
 const validMs = rawSamples ? rawSamples.map(extractSampleMs).filter(value => value !== null) : [];
 let reached = validMs.length;
 const explicitReached = typeof entry.reached === 'number' && Number.isFinite(entry.reached) && entry.reached >= 0
  ? entry.reached
  : typeof followObj?.reached === 'number' && Number.isFinite(followObj.reached) && followObj.reached >= 0
   ? followObj.reached
   : null;
 if (explicitReached !== null) {
  reached = rawSamples ? Math.min(explicitReached, validMs.length) : 0;
 }
 const embeddedShelf = typeof entry.shelf === 'number' && Number.isFinite(entry.shelf) && entry.shelf >= 0
  ? entry.shelf
  : typeof entry.shelf_deals === 'number' && Number.isFinite(entry.shelf_deals) && entry.shelf_deals >= 0
   ? entry.shelf_deals
   : null;
 return {routeOk, routeTotal, validMs, reached, embeddedShelf};
}

function mergeRawReport(map, item) {
 if (Array.isArray(item)) {
  for (const row of item) {
   const platform = normalizePlatform(row?.market ?? row?.platform);
   if (!platform) continue;
   const slot = map.get(platform) ?? {route: {ok: 0, total: 0}, samples: []};
   const ms = extractSampleMs(row);
   if (ms !== null) slot.samples.push(ms);
   map.set(platform, slot);
  }
  return;
 }
 if (!isPlainObject(item)) return;
 if (item.mode === 'route' && Array.isArray(item.rows)) {
  for (const row of item.rows) {
   const platform = normalizePlatform(row?.market ?? row?.platform);
   if (!platform) continue;
   const slot = map.get(platform) ?? {route: {ok: 0, total: 0}, samples: []};
   slot.route.total += 1;
   if (row?.ok === true) slot.route.ok += 1;
   map.set(platform, slot);
  }
 }
}

function normalizeRuns(runs) {
 const map = new Map();
 if (Array.isArray(runs)) {
  for (const item of runs) mergeRawReport(map, item);
  return {map, empty: map.size === 0};
 }
 if (!isPlainObject(runs)) return {map, empty: true};

 if (isPlainObject(runs.platforms)) {
  const keys = Object.keys(runs.platforms);
  if (!keys.length) return {map, empty: true};
  for (const [rawKey, value] of Object.entries(runs.platforms)) {
   const platform = normalizePlatform(rawKey);
   if (platform) map.set(platform, value);
  }
  return {map, empty: map.size === 0};
 }

 if (runs.route || runs.clicks || runs.mode === 'route') {
  if (runs.mode === 'route') mergeRawReport(map, runs);
  if (runs.route) mergeRawReport(map, runs.route);
  if (runs.clicks) mergeRawReport(map, runs.clicks);
  return {map, empty: map.size === 0};
 }

 return {map, empty: true};
}

function extractShelfCount(value) {
 if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
 if (Array.isArray(value)) return value.length;
 if (!isPlainObject(value)) return null;
 for (const key of ['deals', 'count', 'shelf', 'shelf_deals', 'total']) {
  if (typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0) return value[key];
 }
 if (Array.isArray(value.items)) return value.items.length;
 return null;
}

function normalizeShelfMap(shelfInput) {
 const map = new Map();
 if (!isPlainObject(shelfInput)) return map;
 let container = null;
 for (const key of ['platforms', 'deals_by_platform', 'by_platform', 'deals', 'counts', 'deal_theo_san']) {
  if (isPlainObject(shelfInput[key])) {
   container = shelfInput[key];
   break;
  }
 }
 if (!container && isPlainObject(shelfInput.numbers?.deals_by_platform)) {
  container = shelfInput.numbers.deals_by_platform;
 }
 if (!container && Array.isArray(shelfInput.checks)) {
  const check = shelfInput.checks.find(row => row?.id === 'deal-theo-san' || row?.name === 'deal-theo-san');
  if (isPlainObject(check?.platforms)) container = check.platforms;
  else if (isPlainObject(check?.counts)) container = check.counts;
  else if (isPlainObject(check?.deals)) container = check.deals;
 }
 if (!container) container = shelfInput;
 for (const [rawKey, value] of Object.entries(container)) {
  const platform = normalizePlatform(rawKey);
  if (!platform) continue;
  const count = extractShelfCount(value);
  if (count !== null) map.set(platform, count);
 }
 return map;
}

function collectProvenance(runs, shelf, nowMs, maxAgeMs) {
 const missingSource = [];
 const stale = [];
 const sources = [];
 const observedList = [];

 const inspect = (label, record, required) => {
  if (!isPlainObject(record)) {
   if (required) missingSource.push(label);
   return;
  }
  const okSource = hasSource(record.source);
  const parsedTime = parseIsoTime(record.observed_at);
  const okTime = Number.isFinite(parsedTime);
  if (!okSource || !okTime) {
   missingSource.push(label);
  } else {
   sources.push(record.source);
   observedList.push({raw: record.observed_at, ms: parsedTime});
   if (!Number.isFinite(nowMs) || parsedTime > nowMs) {
    missingSource.push(label);
   } else if (nowMs - parsedTime > maxAgeMs) {
    stale.push(label);
   }
  }
 };

 inspect('runs', runs, true);
 if (shelf !== undefined && shelf !== null) {
  inspect('shelf', shelf, true);
 } else if (isPlainObject(runs?.shelf) && (Object.hasOwn(runs.shelf, 'source') || Object.hasOwn(runs.shelf, 'observed_at'))) {
  inspect('shelf', runs.shelf, false);
 }

 const uniqueSources = [];
 for (const src of sources) {
  const key = typeof src === 'string' ? src : JSON.stringify(src);
  if (!uniqueSources.some(item => (typeof item === 'string' ? item : JSON.stringify(item)) === key)) {
   uniqueSources.push(src);
  }
 }
 const source = uniqueSources.length === 0
  ? null
  : uniqueSources.length === 1
   ? uniqueSources[0]
   : uniqueSources.every(item => typeof item === 'string')
    ? uniqueSources.join('; ')
    : {runs: runs?.source ?? null, shelf: shelf?.source ?? runs?.shelf?.source ?? null};

 const oldestObserved = observedList.length
  ? observedList.reduce((min, cur) => (cur.ms < min.ms ? cur : min))
  : null;

 return {
  hasMissingSource: missingSource.length > 0,
  isStale: stale.length > 0,
  source,
  observed_at: oldestObserved ? oldestObserved.raw : null
 };
}

/**
 * Chấm tiêu chí I6 đường mua 5 sàn từ biên bản duong-mua và khach-thay.json.
 * Hàm thuần, không gọi mạng, không đột biến dữ liệu đầu vào.
 */
export function probeI6Route({runs, shelf, now, thresholds} = {}) {
 const minReached = finiteNumber(
  thresholds?.MIN_REACHED ?? thresholds?.minReached ?? thresholds?.min_reached,
  MIN_REACHED
 );
 const maxMedianMs = finiteNumber(
  thresholds?.MAX_MEDIAN_MS ?? thresholds?.maxMedianMs ?? thresholds?.max_median_ms,
  MAX_MEDIAN_MS
 );
 const minShelfDeals = finiteNumber(
  thresholds?.MIN_SHELF_DEALS ?? thresholds?.minShelfDeals ?? thresholds?.min_shelf_deals,
  MIN_SHELF_DEALS
 );
 const maxAgeHours = finiteNumber(
  thresholds?.MAX_AGE_HOURS ?? thresholds?.maxAgeHours ?? thresholds?.max_age_hours,
  MAX_AGE_HOURS
 );
 const maxAgeMs = maxAgeHours * HOUR_MS;
 const nowMs = parseNow(now);

 const reasons = [];
 const addReason = code => {
  if (!reasons.includes(code)) reasons.push(code);
 };

 const {map: runMap, empty} = normalizeRuns(runs);
 const shelfSourceObj = shelf !== undefined && shelf !== null ? shelf : runs?.shelf;
 const shelfMap = normalizeShelfMap(shelfSourceObj);
 const provenance = collectProvenance(runs, shelf, nowMs, maxAgeMs);

 if (empty) addReason('DAU_VAO_RONG');
 if (provenance.hasMissingSource) addReason('THIEU_NGUON');
 if (provenance.isStale) addReason('SO_DO_CU');

 const perPlatform = {};
 let passedPlatforms = 0;

 for (const platform of PLATFORMS) {
  const platformReasons = [];
  const shelfFromMap = shelfMap.has(platform) ? shelfMap.get(platform) : null;

  if (!runMap.has(platform)) {
   if (!empty) {
    platformReasons.push(`THIEU_SAN:${platform}`);
    addReason(`THIEU_SAN:${platform}`);
   }
   const shelfDeals = shelfFromMap ?? 0;
   if (!empty && shelfSourceObj !== undefined && shelfSourceObj !== null && shelfDeals < minShelfDeals) {
    platformReasons.push(`KE_THIEU:${platform}`);
    addReason(`KE_THIEU:${platform}`);
   }
   perPlatform[platform] = {
    present: false,
    status: 'FAIL',
    route: {ok: 0, total: 0},
    reached: 0,
    median_ms: null,
    shelf: shelfDeals,
    shelf_deals: shelfDeals,
    reasons: platformReasons
   };
   continue;
  }

  const parsed = extractPlatformEntry(runMap.get(platform));
  const shelfDeals = shelfFromMap ?? parsed.embeddedShelf ?? 0;
  const routeValid = parsed.routeTotal >= 1 && parsed.routeOk === parsed.routeTotal;
  if (!routeValid) {
   platformReasons.push(`ROUTE_LOI:${platform}`);
   addReason(`ROUTE_LOI:${platform}`);
  }

  const medianMs = parsed.validMs.length ? computeMedian(parsed.validMs) : null;
  if (parsed.reached < minReached || medianMs === null) {
   platformReasons.push(`KHONG_TOI_SAN:${platform}`);
   addReason(`KHONG_TOI_SAN:${platform}`);
  } else if (medianMs > maxMedianMs) {
   platformReasons.push(`CHAM:${platform}`);
   addReason(`CHAM:${platform}`);
  }

  if (shelfDeals < minShelfDeals) {
   platformReasons.push(`KE_THIEU:${platform}`);
   addReason(`KE_THIEU:${platform}`);
  }

  const platformStatus = platformReasons.length === 0 ? 'PASS' : 'FAIL';
  if (platformStatus === 'PASS') passedPlatforms += 1;

  perPlatform[platform] = {
   present: true,
   status: platformStatus,
   route: {ok: parsed.routeOk, total: parsed.routeTotal},
   reached: parsed.reached,
   median_ms: medianMs,
   shelf: shelfDeals,
   shelf_deals: shelfDeals,
   reasons: platformReasons
  };
 }

 return {
  criterion: 'I6',
  status: reasons.length === 0 ? 'PASS' : 'FAIL',
  score_or_metric: {
   per_platform: perPlatform,
   passed_platforms: passedPlatforms,
   total_platforms: PLATFORMS.length
  },
  reasons,
  source: provenance.source,
  observed_at: provenance.observed_at
 };
}
