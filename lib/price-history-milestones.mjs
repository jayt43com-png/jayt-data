import {sourceTime} from './data-window.mjs';

import {tagObservation} from './price-observation-source-tag.mjs';

// V2-10822: real price milestones for the detail page (first seen, 30-day low/high, 7 days ago, now) from the feed's own observations, one value per
// Vietnam calendar day. Under 7 days of history there is no 30-day claim (no low_30d / high_30d). Only explicit feed sources count.
const DAY = 86400000, HOUR = 3600000, MIN_DAYS = 7;
const FEED_KINDS = new Set(['feed', 'ACCESSTRADE_DATAFEED', 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED',
 'ACCESSTRADE_TIKTOK_FEED_ORIGINAL_PRICE_OBSERVED', 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEED',
 'LAZADA_OPEN_API_PRICE_OBSERVED']);
const whole = value => Number.isSafeInteger(value) && value > 0;
const dayOf = time => Math.floor((time + 7 * HOUR) / DAY);
const mark = point => ({price_vnd: point.price_vnd, observed_at: point.observed_at});

export function priceMilestones(observations, {now = Date.now()} = {}) {
 if (!Array.isArray(observations) || !Number.isFinite(now)) return null;
 const daily = new Map();
 for (const point of observations) {
  const at = sourceTime(point?.observed_at);
  if (!whole(point?.price_vnd) || !Number.isFinite(at) || at > now || now - at >= 30 * DAY || !FEED_KINDS.has(point.source_kind)) continue;
  if (['candidate', 'manual'].includes(tagObservation(point))) continue;
  const previous = daily.get(dayOf(at));
  if (!previous || at > previous.at) daily.set(dayOf(at), {at, point});
 }
 const list = [...daily.values()].sort((a, b) => a.at - b.at);
 if (!list.length) return null;
 const last = list.at(-1), ago = [...list].reverse().find(entry => entry.at <= last.at - 7 * DAY && entry.at >= last.at - 8 * DAY);
 const out = {days_observed: list.length, first: mark(list[0].point), current_vnd: last.point.price_vnd, price_7d_ago: ago ? mark(ago.point) : null};
 if (list.length >= MIN_DAYS) {
  const low = list.reduce((best, entry) => entry.point.price_vnd < best.point.price_vnd ? entry : best), high = list.reduce((best, entry) => entry.point.price_vnd > best.point.price_vnd ? entry : best);
  Object.assign(out, {low_30d: mark(low.point), high_30d: mark(high.point)});
 }
 return out;
}

// What changed for an item the shopper saved: a drop needs a real fall of at least 1%; a code is new only when it was not there at save time.
export function savedItemChange({saved_price_vnd, current_vnd, coupon_ids_at_save = [], coupon_ids_now = []} = {}) {
 const drop = whole(saved_price_vnd) && whole(current_vnd) ? saved_price_vnd - current_vnd : 0;
 const had = new Set(coupon_ids_at_save ?? []), fresh = [...new Set(coupon_ids_now ?? [])].filter(id => !had.has(id));
 const dropped = drop > 0 && drop * 100 >= saved_price_vnd;
 return {dropped, drop_vnd: dropped ? drop : 0, new_coupon_ids: fresh};
}
