import {sourceTime} from './data-window.mjs';

const platforms = new Set(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']);
const idOK = value => typeof value === 'string' && /^[A-Za-z0-9_:-]{1,160}$/.test(value);
const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

// Heuristic ranking only: this is not a measured probability or remaining quota.
export function survivalScore(coupon, {now, events = [], rollups = []} = {}) {
 if (!coupon || !idOK(coupon.id) || !platforms.has(coupon.platform) || !Number.isFinite(now)) return 0;
 const start = sourceTime(coupon.not_before ?? coupon.starts_at), end = sourceTime(coupon.expires_at);
 if (!(start <= now && end > now)) return 0;
 const minutes = (now - start) / 60000, duration = (end - start) / 60000;
 const scope = ['flash', 'day', 'week'].includes(coupon.window_scope) ? coupon.window_scope : null;
 // Source scope wins; short validity alone does not make a daily code a flash code.
 const flash = scope ? scope === 'flash' : duration <= 120;
 const horizon = flash ? 90 : scope === 'week' || !scope && duration > 1440 ? 10080 : 1440;
 const c = coupon.classification ?? {};
 const depth = c.kind === 'PERCENT' ? (c.discount_percentage ?? 0) / 100 :
  c.minimum_spend > 0 ? (c.discount_value ?? 0) / c.minimum_spend : 0;
 let alive = 0, dead = 0, bounces = 0;
 const seen = new Set();
 for (const event of events) {
  const at = sourceTime(event.created_at ?? event.occurred_at), id = event.id ?? event.event_id;
  if (!id || seen.has(id) || event.platform !== coupon.platform || String(event.coupon_id) !== String(coupon.id) ||
   !(at <= now && at >= now - 7200000)) continue;
  seen.add(id);
  if (event.type === 'report_alive' || event.type === 'used_success') alive++;
  if (event.type === 'report_dead') dead++;
  if (validRecopy(event) && at >= now - 1800000) bounces++;
 }
 for (const row of rollups) {
  if (row.platform !== coupon.platform || String(row.coupon_id) !== String(coupon.id) ||
   !(row.bucket_at <= now && row.bucket_at >= now - 1800000)) continue;
  // Rollups contain only implicit events; explicit votes remain in their own feed.
  bounces += count(row.rapid_recopy_bounce);
 }
 let score = 95 - Math.min(75, minutes / horizon * (flash ? 75 : 35)) - Math.min(15, Math.max(0, depth) * 15);
 if (alive + dead) score = Math.min(score, 100 * (alive + 1) / (alive + dead + 2));
 if (bounces >= 4) score = Math.min(score, 39);
 return Math.max(0, Math.min(100, Math.round(score)));
}

export function rankSurvivingCoupons(ranking) {
 if (!ranking.length || ranking[0].coupon.survivalScore >= 40) return ranking;
 const best = ranking.map((entry, index) => ({entry, index})).filter(({entry}) => entry.coupon.survivalScore >= 40)
  .sort((a, b) => b.entry.coupon.survivalScore - a.entry.coupon.survivalScore || b.entry.discount_vnd - a.entry.discount_vnd)[0];
 if (!best) return ranking;
 const result = [...ranking];
 [result[0], result[best.index]] = [result[best.index], result[0]];
 return result;
}

// Caller supplies and retains state; neither input nor external storage is changed.
export function trackRecopy(state = {}, copy, now) {
 if (!platforms.has(copy?.platform) || !idOK(copy?.coupon_id) || !Number.isFinite(now))
  return {state, event: null};
 const previous = state[copy.platform];
 const elapsed = now - (previous?.at ?? now);
 const candidate = {type: 'rapid_recopy_bounce', platform: copy.platform,
  coupon_id: previous?.coupon_id, next_coupon_id: copy.coupon_id, elapsed_ms: elapsed};
 return {state: {...state, [copy.platform]: {coupon_id: copy.coupon_id, at: now}},
  event: validRecopy(candidate) ? candidate : null};
}

export function validRecopy(event) {
 return event?.type === 'rapid_recopy_bounce' && platforms.has(event.platform) && idOK(event.coupon_id) &&
  idOK(event.next_coupon_id) && event.coupon_id !== event.next_coupon_id &&
  Number.isFinite(event.elapsed_ms) && event.elapsed_ms >= 10000 && event.elapsed_ms <= 60000;
}

