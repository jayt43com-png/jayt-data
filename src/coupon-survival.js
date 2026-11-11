import {validRecopy} from '../lib/coupon-survival-engine.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';

export const SURVIVAL_WRITE = `INSERT INTO coupon_survival_rollup (platform, coupon_id, bucket_at, rapid_recopy_bounce)
 VALUES (?, ?, ?, 1) ON CONFLICT(platform, coupon_id, bucket_at)
 DO UPDATE SET rapid_recopy_bounce = rapid_recopy_bounce + 1`;

const response = (status, error) => new Response(error ? JSON.stringify({error}) : null, {status,
 headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});

// Abuse limits (isolate memory only; the IP is used as a map key for counting and is never stored in D1 or logged).
export const IP_LIMIT = 20, IP_WINDOW_MS = 60000, WRITE_CAP = 300, WRITE_WINDOW_MS = 300000, IP_MAP_MAX = 5000;
const ipHits = new Map();
let writeWindow = {start: 0, count: 0};
export function resetSurvivalLimits() { ipHits.clear(); writeWindow = {start: 0, count: 0}; }
function ipLimited(request, now) {
 const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
 const hit = ipHits.get(ip);
 if (!hit || now - hit.start >= IP_WINDOW_MS) {
  if (ipHits.size >= IP_MAP_MAX) for (const [key, value] of ipHits) if (now - value.start >= IP_WINDOW_MS) ipHits.delete(key);
  if (ipHits.size >= IP_MAP_MAX) return true; // full map of live windows: fail closed rather than grow
  ipHits.set(ip, {start: now, count: 1}); return false;
 }
 hit.count++; return hit.count > IP_LIMIT;
}
function writeCapped(now) {
 if (now - writeWindow.start >= WRITE_WINDOW_MS) writeWindow = {start: now, count: 0};
 if (writeWindow.count >= WRITE_CAP) return true;
 writeWindow.count++; return false;
}

// Aggregate only. Never inspect/store IP, cookies, user agent or device identifiers.
export async function couponSurvivalFetch(request, {db, now = Date.now()} = {}) {
 if (new URL(request.url).pathname !== '/studio-api/coupon-survival') return null;
 if (request.method !== 'POST') return response(405, 'METHOD_NOT_ALLOWED');
 if (ipLimited(request, now)) return response(429, 'RATE_LIMITED');
 const origin = request.headers.get('Origin');
 if (origin && origin !== new URL(request.url).origin) return response(403, 'ORIGIN_INVALID');
 if (Number(request.headers.get('Content-Length')) > 2048) return response(413, 'BODY_TOO_LARGE');
 let event;
 try {
  const body = await request.text();
  if (body.length > 2048) return response(413, 'BODY_TOO_LARGE');
  event = JSON.parse(body);
 } catch { return response(400, 'EVENT_INVALID'); }
 if (!validRecopy(event)) return response(400, 'EVENT_INVALID');
 if (writeCapped(now)) return response(204); // global ceiling reached: acknowledge, do not touch D1
 try {
  // Accept only codes actually offered by the published, affiliate-verified snapshot.
  const stored = await db.prepare(SNAPSHOT_READ).first();
  const {snapshot} = JSON.parse(stored.payload);
  const shelf = snapshot.shelves.find(s => s.id === 'vouchers-' + event.platform);
  if (snapshot.fixtureOnly || ![event.coupon_id, event.next_coupon_id].every(id => shelf?.items.some(item =>
   item.id === event.platform + ':' + id && item.status === 'AVAILABLE' && Date.parse(item.expiresAt) > now))) return response(400, 'COUPON_INVALID');
  // Schema is installed by migration, never by a customer's request.
  await db.batch([
   db.prepare(SURVIVAL_WRITE).bind(event.platform, event.coupon_id, now),
   db.prepare('DELETE FROM coupon_survival_rollup WHERE bucket_at < ?').bind(now - 1800000)
  ]);
  return response(204);
 } catch { return response(503, 'SIGNAL_UNAVAILABLE'); }
}
