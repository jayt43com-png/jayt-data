import {sourceTime} from './data-window.mjs';

const DAY = 86400000;
const VN_OFFSET = 7 * 3600000;
const MIN_DAYS = 7;

export const PRICE_HISTORY_SUMMARY_TEMPLATES = Object.freeze({
 low_in_days: 'Thấp nhất trong {days_observed} ngày JayT ghi'
});

const nonEmptyText = value => typeof value === 'string' && value.trim().length > 0;
const validMoney = value => Number.isSafeInteger(value) && value > 0;
const vnDayKey = ms => Math.floor((ms + VN_OFFSET) / DAY);

function validSourceValue(value) {
 if (typeof value === 'string') return value.trim().length > 0;
 return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0);
}

function hasObservationSource(row) {
 if (Object.hasOwn(row, 'source')) return validSourceValue(row.source);
 return nonEmptyText(row.source_url);
}

function validIsoTime(value) {
 return typeof value === 'string' && value.includes('T') && Number.isFinite(sourceTime(value));
}

function parseClock(value) {
 if (value instanceof Date) return value.getTime();
 if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
 return validIsoTime(value) ? sourceTime(value) : NaN;
}

function rawPrice(record) {
 return record?.price_vnd ?? record?.price ?? record?.observedPrice ?? record?.priceVnd ?? record?.salePrice;
}

function extractCurrentVnd(deal, options) {
 if (deal) {
  if (Object.hasOwn(deal, 'source') && !validSourceValue(deal.source)) return null;
  if (Object.hasOwn(deal, 'observed_at') && !validIsoTime(deal.observed_at)) return null;
  if (Object.hasOwn(deal, 'observedAt') && !validIsoTime(deal.observedAt)) return null;
  const price = deal.current_vnd ?? rawPrice(deal);
  return validMoney(price) ? price : null;
 }
 if (Object.hasOwn(options, 'source') && !validSourceValue(options.source)) return null;
 if (Object.hasOwn(options, 'observed_at') && !validIsoTime(options.observed_at)) return null;
 if (options.current && typeof options.current === 'object') {
  if (Object.hasOwn(options.current, 'source') && !validSourceValue(options.current.source)) return null;
  if (Object.hasOwn(options.current, 'observed_at') && !validIsoTime(options.current.observed_at)) return null;
  const price = options.current.current_vnd ?? rawPrice(options.current);
  return validMoney(price) ? price : null;
 }
 const price = options.current_vnd ?? options.current ?? options.currentVnd ?? rawPrice(options);
 return validMoney(price) ? price : null;
}

function computePosition(current, low, high) {
 if (current <= low) return 'thap_nhat';
 const span = BigInt(high - low);
 if (10n * BigInt(current - low) <= span) return 'gan_thap';
 if (10n * BigInt(high - current) <= span) return 'cao';
 return 'giua';
}

/**
 * Tóm tắt lịch sử giá cho trang chi tiết từ các quan sát giá đã chuẩn hóa.
 * Chỉ trả về object khi có current_vnd hợp lệ và tối thiểu 7 ngày Việt Nam có nguồn.
 */
export function priceHistorySummary(observations, options = {}, extraOptions = undefined) {
 let rows = observations;
 let opts = options ?? {};
 let deal = null;

 if (!Array.isArray(rows) && rows && typeof rows === 'object') {
  if (Array.isArray(options)) {
   deal = rows;
   rows = options;
   opts = extraOptions ?? {};
  } else if (Array.isArray(rows.observations)) {
   opts = rows;
   rows = rows.observations;
  }
 }
 if (!Array.isArray(rows)) return null;

 const current_vnd = extractCurrentVnd(deal, opts);
 if (!validMoney(current_vnd)) return null;

 let nowMs = null;
 if (opts.now !== undefined && opts.now !== null) {
  nowMs = parseClock(opts.now);
  if (!Number.isFinite(nowMs)) return null;
 }
 const windowDays = opts.windowDays ?? null;
 if (windowDays !== null && (!Number.isFinite(windowDays) || windowDays <= 0)) return null;

 const targetPlatform = opts.platform ?? deal?.platform ?? null;
 const targetItemId = opts.item_id ?? opts.id ?? opts.sku ?? deal?.item_id ?? deal?.id ?? deal?.sku ?? null;
 const rejectFixtures = opts.allowFixtures === false || opts.fixtureOnly === false || deal?.fixtureOnly === false;

 const valid = [];
 for (const row of rows) {
  if (!row || typeof row !== 'object' || row.conflicted === true) continue;
  if (rejectFixtures && (row.fixtureOnly === true || row.source === 'fixture' || row.source_kind === 'FIXTURE_API')) continue;
  if (nonEmptyText(targetPlatform) && (row.platform ?? row.merchant) !== targetPlatform) continue;
  if (targetItemId != null && (row.item_id ?? row.id ?? row.sku) !== targetItemId) continue;
  if (!hasObservationSource(row)) continue;

  const observedRaw = row.observed_at ?? row.observedAt;
  if (!validIsoTime(observedRaw)) continue;
  const at = sourceTime(observedRaw);
  if (nowMs !== null) {
   if (at > nowMs) continue;
   if (windowDays !== null && at <= nowMs - windowDays * DAY) continue;
  }

  const price = rawPrice(row);
  if (!validMoney(price)) continue;
  valid.push({at, observed_at: observedRaw, price});
 }

 const days = new Set(valid.map(point => vnDayKey(point.at)));
 const days_observed = days.size;
 if (days_observed < MIN_DAYS) return null;

 valid.sort((a, b) => a.at - b.at);
 const first_seen = valid[0].observed_at;
 let low_vnd = valid[0].price;
 let low_seen_at = valid[0].observed_at;
 let high_vnd = valid[0].price;

 for (const point of valid) {
  if (point.price <= low_vnd) {
   low_vnd = point.price;
   low_seen_at = point.observed_at;
  }
  if (point.price > high_vnd) high_vnd = point.price;
 }

 const position = computePosition(current_vnd, low_vnd, high_vnd);
 const isLowest = position === 'thap_nhat';
 return {
  days_observed,
  first_seen,
  low_vnd,
  low_seen_at,
  high_vnd,
  current_vnd,
  position,
  text_code: isLowest ? 'low_in_days' : null,
  text_vars: isLowest ? {days_observed} : null
 };
}

export function formatPriceHistorySummaryText(summary) {
 if (!summary || summary.position !== 'thap_nhat' || summary.text_code !== 'low_in_days') return null;
 const days = summary.text_vars?.days_observed;
 if (!Number.isSafeInteger(days) || days < MIN_DAYS || days !== summary.days_observed) return null;
 const template = PRICE_HISTORY_SUMMARY_TEMPLATES[summary.text_code];
 return template ? template.replace('{days_observed}', String(days)) : null;
}
