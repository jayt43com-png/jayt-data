const PRICE_FLOOR = 5_000, PRICE_CEILING = 30_000_000;
const amount = value => {
 if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.0+)?$/.test(value.trim()))) return null;
 const n = Number(value);
 return Number.isSafeInteger(n) ? n : null;
};
const https = value => {
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
 } catch { return null; }
};
const sourceUrl = (row, platform, rawTiktok) => {
 const valid = value => {
  const url = https(value);
  const host = url?.hostname;
  return url && (platform === 'shopee' ? host === 'shopee.vn' : /(^|\.)tiktok\.com$/.test(host)) ? url.href : null;
 };
 if (rawTiktok) return valid(row.detail_link);
 // As in shopeeObservations: prefer the affiliate destination, then the feed URL.
 const wrapper = https(row.aff_link);
 return valid(wrapper?.searchParams.get('url')) ?? valid(row.url);
};
const range = row => [[row.price_min, row.price_max], [row.priceMin, row.priceMax]]
 .some(([min, max]) => (min !== undefined || max !== undefined) &&
  (amount(min) === null || amount(max) === null || amount(min) !== amount(max)));

/** Normalize AT Shopee rows, raw TikTok products or tiktokRows output.
 * item_key uses the same platform:id identity as observe-prices-job.
 * source is server-side provenance, never a customer-facing action URL.
 * now is the caller's feed observation time; no clock default invents freshness.
 * health.junk counts all rejected rows; valid_pct is rounded to two decimals.
 */
export function radarRecords(rows, platform, {now} = {}) {
 if (!['shopee', 'tiktok'].includes(platform)) throw new TypeError('PLATFORM_INVALID');
 if (!Array.isArray(rows)) throw new TypeError('ROWS_INVALID');
 if (!(typeof now === 'number' && Number.isFinite(now)) &&
     !(typeof now === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(now))) throw new TypeError('OBSERVED_AT_INVALID');
 const date = new Date(now);
 if (!Number.isFinite(date.getTime())) throw new TypeError('OBSERVED_AT_INVALID');
 const observed_at = date.toISOString(), records = [], rejected = {}, seen = new Set();
 const reject = reason => { rejected[reason] = (rejected[reason] ?? 0) + 1; };
 for (const row of rows) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) { reject('ROW_INVALID'); continue; }
  const rawTiktok = platform === 'tiktok' && ('original_price' in row || 'detail_link' in row || 'id' in row);
  const id = String(rawTiktok ? row.id ?? '' : row.sku ?? String(row.product_id ?? '').split('_').pop()).trim();
  if (!(platform === 'shopee' ? /^\d{3,}$/ : /^\d{6,}$/).test(id)) { reject('PRODUCT_ID'); continue; }
  if (row.out_of_stock === true || row.out_of_stock === 'true' || row.out_of_stock === 1 ||
      row.has_inventory === false || row.stock === 0 || row.stock === '0' ||
      (rawTiktok && row.has_inventory !== true)) { reject('OUT_OF_STOCK'); continue; }
  const rawPrice = rawTiktok ? row.original_price?.minimum_amount : row.price;
  const price = amount(rawPrice);
  if (range(row) || (typeof rawPrice === 'string' && /[-–—~]/.test(rawPrice.trim().slice(1))) ||
      (rawTiktok && price !== null && amount(row.original_price?.maximum_amount) !== price)) { reject('PRICE_RANGE'); continue; }
  if (price === null) { reject('PRICE_INVALID'); continue; }
  if (price < PRICE_FLOOR) { reject('PRICE_BELOW_FLOOR'); continue; }
  if (price > PRICE_CEILING) { reject('PRICE_ABOVE_CEILING'); continue; }
  const currency = rawTiktok ? row.original_price?.currency ?? row.currency : row.currency;
  if (currency !== undefined && currency !== 'VND') { reject('CURRENCY'); continue; }
  const source = sourceUrl(row, platform, rawTiktok);
  if (!source) { reject('SOURCE_URL'); continue; }
  const item_key = platform + ':' + id;
  if (seen.has(item_key)) { reject('DUPLICATE'); continue; }
  seen.add(item_key);
  records.push({platform, item_key, price, observed_at, source});
 }
 return {records, rejected, health: {rows: rows.length,
  valid_pct: rows.length ? Math.round(records.length / rows.length * 10_000) / 100 : 0,
  junk: rows.length - records.length}};
}
