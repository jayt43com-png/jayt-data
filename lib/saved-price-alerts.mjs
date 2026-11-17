import {entertainmentAction} from './entertainment-links.mjs';
import {renderCopy} from './copy-bank.mjs';
import {copyGate} from './copy-gate.mjs';

const DAY = 86400000;
const positive = value => Number.isSafeInteger(value) && value > 0;
const fresh = (at, now, age) => Date.parse(at) <= now && now - Date.parse(at) < age;
export const alertDay = now => new Date(now + 7 * 3600000).toISOString().slice(0, 10);

// Read only published facts. Historical points already bind the exact listing
// and source in buildProductDetails; do not use an unproven scalar minimum.
export function savedPriceCandidates({snapshot, routes = []} = {}, {now = Date.now()} = {}) {
 if (!snapshot || snapshot.fixtureOnly !== false || !fresh(snapshot.generatedAt, now, 3 * DAY)) return [];
 const output = [], seen = new Set();
 for (const shelf of snapshot.shelves ?? []) for (const item of shelf.items ?? []) {
  if (!item || seen.has(item.id) || item.status !== 'AVAILABLE' || !positive(item.priceVnd) ||
      !copyGate(item.title) || !fresh(item.source?.checkedAt, now, 3 * DAY) || !(Date.parse(item.expiresAt) > now)) continue;
  const route = routes.find(row => row.goPath === item.goPath);
  if (!route || entertainmentAction(route.destination_url, {links: routes, now}).href !== item.goPath) continue;
  seen.add(item.id);
  const detail = snapshot.productDetails?.find(row => row.itemId === item.id && row.observed_at === item.source.checkedAt);
  const series = detail?.price_series;
  const validSeries = Array.isArray(series) && series.length >= 7 && series.length <= 30 &&
   series.every(row => row && Number.isFinite(Date.parse(row.observed_at))) &&
   new Set(series.map(row => row.observed_at)).size === series.length &&
   new Set(series.map(row => alertDay(Date.parse(row.observed_at)))).size >= 2 &&
   series.every(row => positive(row.price_vnd) && row.source && row.source === series[0].source &&
    row.goPath === item.goPath && Date.parse(row.observed_at) >= now - 30 * DAY && Date.parse(row.observed_at) <= now);
  const price_min_30d = validSeries ? Math.min(...series.map(row => row.price_vnd)) : null;
  // This is the existing, server-matched inline coupon, not a code-only match.
  const coupon = item.bestCouponInline;
  const voucher = snapshot.shelves.find(shelf => shelf.id === 'vouchers-' + item.platform)?.items
   .find(row => row.id === coupon?.couponId);
  const best_coupon = coupon && positive(coupon.discountVnd) && positive(coupon.remainingVnd) &&
   coupon.remainingVnd === item.priceVnd - coupon.discountVnd && coupon.couponId &&
   voucher?.status === 'AVAILABLE' && voucher.code === coupon.code && voucher.terms === coupon.terms &&
   JSON.stringify(voucher.source) === JSON.stringify(coupon.source) && Date.parse(coupon.expiresAt) <= Date.parse(voucher.expiresAt) &&
   fresh(coupon.source?.checkedAt, now, DAY) && Date.parse(coupon.expiresAt) > now &&
   routes.some(row => row.goPath === coupon.source?.goPath &&
    entertainmentAction(row.destination_url, {links: routes, now}).href === row.goPath) ? coupon : null;
  const event = price_min_30d !== null && item.priceVnd <= price_min_30d ? 'min30' : best_coupon ? 'coupon' : null;
  if (!event) continue;
  const body = renderCopy('swipe:price', 0, {price: new Intl.NumberFormat('vi-VN').format(item.priceVnd) + 'đ'});
  if (!copyGate(body)) continue;
  const expires_at = new Date(Math.min(Date.parse(item.expiresAt), Date.parse(item.source.checkedAt) + 3 * DAY,
   event === 'coupon' ? Math.min(Date.parse(coupon.expiresAt), Date.parse(coupon.source.checkedAt) + DAY) : Infinity)).toISOString();
  output.push({item_id: item.id, price_vnd: item.priceVnd, event, expires_at,
   payload: {title: item.title, body, data: {url: item.goPath, event, expires_at, source: item.source.label,
    observed_at: item.source.checkedAt, ...(event === 'min30' ? {price_min_30d} : {best_coupon: best_coupon.couponId})}}});
 }
 return output;
}

// Atomic SQLite triggers below remain the final guard across concurrent crons.
export const ALERT_TABLES = `
CREATE TABLE IF NOT EXISTS saved_push_channels (
 token TEXT PRIMARY KEY, subscription TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS saved_push_items (
 token TEXT NOT NULL REFERENCES saved_push_channels(token) ON DELETE CASCADE,
 item_id TEXT NOT NULL, saved_price_vnd INTEGER NOT NULL CHECK(saved_price_vnd > 0),
 PRIMARY KEY(token, item_id)
);
CREATE TABLE IF NOT EXISTS saved_push_outbox (
 token TEXT NOT NULL, item_id TEXT NOT NULL, day TEXT NOT NULL,
 payload TEXT NOT NULL, expires_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','sending','sent','failed','expired')),
 PRIMARY KEY(token, item_id, day)
);
CREATE TRIGGER IF NOT EXISTS saved_push_daily_limit BEFORE INSERT ON saved_push_outbox
WHEN (SELECT count(*) FROM saved_push_outbox WHERE token = NEW.token AND day = NEW.day) >= 3
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS saved_push_capacity BEFORE INSERT ON saved_push_outbox
WHEN (SELECT count(*) FROM saved_push_outbox) >= 100000
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS saved_push_item_capacity BEFORE INSERT ON saved_push_items
WHEN (SELECT count(*) FROM saved_push_items WHERE token = NEW.token) >= 100
BEGIN SELECT RAISE(IGNORE); END;
`;

export function savedAlertInsert(candidate, day) {
 return {sql: `INSERT OR IGNORE INTO saved_push_outbox (token,item_id,day,payload,expires_at,status)
  SELECT token,item_id,?,?,?,'pending' FROM saved_push_items WHERE item_id=?
  AND (? = 'coupon' OR (? = 'min30' AND saved_price_vnd > ?))`,
  params: [day, JSON.stringify(candidate.payload), candidate.expires_at, candidate.item_id,
   candidate.event, candidate.event, candidate.price_vnd]};
}
