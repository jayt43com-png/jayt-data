import {freshWindow, sourceTime} from './data-window.mjs';
import {restoreDanangNames, isBlockedUnaccentedVenueName} from './danang-name-vi-restore.mjs';

const DAY = 86400000, TTL = 90 * DAY, OFFSET = 7 * 3600000;
const clock = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
const missing = reason => ({status: 'MISSING', label: 'chưa có', reason});
const text = value => typeof value === 'string' && value.trim() && !/[<>]/.test(value) ? value.trim() : null;
function evidence(value, now) {
 if (!value || !freshWindow(value.observed_at, value.expires_at, now, TTL)) return false;
 try { const url = new URL(value.source_url); return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash; } catch { return false; }
}
function projectPrice(price, now) {
 if (!evidence(price, now)) return missing('MENU_SOURCE_MISSING_OR_EXPIRED');
 if (price.currency !== 'VND' || price.unit !== 'person' || !Number.isSafeInteger(price.min) || !Number.isSafeInteger(price.max) || price.min <= 0 || price.max < price.min) return missing('PERSON_PRICE_INVALID');
 return {status: 'AVAILABLE', min: price.min, max: price.max, currency: 'VND', unit: 'person',
  source_url: price.source_url, observed_at: price.observed_at,
  expires_at: new Date(Math.min(sourceTime(price.expires_at), sourceTime(price.observed_at) + TTL)).toISOString()};
}
function projectHours(hours, now) {
 if (!evidence(hours, now)) return missing('HOURS_SOURCE_MISSING_OR_EXPIRED');
 if (!Array.isArray(hours.intervals) || !hours.intervals.length) return missing('HOURS_INVALID');
 const intervals = [];
 for (const interval of hours.intervals) {
  const open = clock(interval?.open), close = clock(interval?.close), days = interval?.days;
  if (!Number.isFinite(open) || !Number.isFinite(close) || !Array.isArray(days) || !days.length || days.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
      typeof interval.closes_next_day !== 'boolean' || !interval.closes_next_day && close <= open || interval.closes_next_day && close > open) return missing('HOURS_INVALID');
  intervals.push({...interval, start: open, end: close + (interval.closes_next_day ? 1440 : 0)});
 }
 const local = new Date(now + OFFSET), day = local.getUTCDay();
 const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET;
 const today = intervals.filter(interval => interval.days.includes(day));
 const spans = [];
 for (const delta of [-1, 0]) for (const interval of intervals) {
  if (interval.days.includes((day + delta + 7) % 7)) spans.push({interval, start: midnight + delta * DAY + interval.start * 60000, end: midnight + delta * DAY + interval.end * 60000});
 }
 const active = spans.filter(span => span.start <= now && span.end > now).sort((a, b) => b.end - a.end)[0];
 const last = [...today].sort((a, b) => b.end - a.end)[0];
 const isLate = (interval, threshold) => interval.end > Math.max(interval.start, threshold);
 return {status: 'AVAILABLE', isOpen: Boolean(active), openLate: today.some(interval => isLate(interval, 21 * 60)),
  openNight: today.some(interval => isLate(interval, 23 * 60)), closeTime: active?.interval.close ?? last?.close ?? null,
  closesNextDay: active?.interval.closes_next_day ?? last?.closes_next_day ?? null,
  closesAt: active ? new Date(active.end).toISOString() : null,
  source_url: hours.source_url, observed_at: hours.observed_at,
  expires_at: new Date(Math.min(sourceTime(hours.expires_at), sourceTime(hours.observed_at) + TTL)).toISOString()};
}

// Prices and hours expire independently; missing menu data never erases valid hours.
export function projectDanangVenues(input, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(input?.venues)) throw Error('DN_VENUES_INPUT_INVALID');
 const restored = restoreDanangNames([...input.venues, ...(Array.isArray(input.cinemas) ? input.cinemas : [])]).venues.slice(0, input.venues.length);
 const venues = [], held = [], seen = new Set();
 for (const [index, venue] of restored.entries()) {
  if (!text(venue?.id) || !text(venue?.name) || seen.has(venue.id)) { held.push({row: index + 1, reason: 'VENUE_ID_OR_NAME_INVALID'}); continue; }
  if (isBlockedUnaccentedVenueName(venue.name)) { held.push({row: index + 1, venue_id: venue.id, reason: 'VENUE_NAME_UNACCENTED_NO_SOURCE'}); continue; }
  seen.add(venue.id);
  const dishes = [], seenDishes = new Set();
  for (const dish of Array.isArray(venue.dishes) ? venue.dishes : []) {
   if (!text(dish?.id) || !text(dish?.name) || seenDishes.has(dish.id)) { held.push({venue_id: venue.id, reason: 'DISH_ID_OR_NAME_INVALID'}); continue; }
   seenDishes.add(dish.id);
   const price = venue.closed === true ? missing('VENUE_CLOSED') : projectPrice(dish.price_per_person, now);
   dishes.push({id: dish.id, name: dish.name, price_per_person: price.status === 'AVAILABLE' ? price : null,
    priceState: price.status, priceLabel: price.status === 'MISSING' ? price.label : null, priceReason: price.reason ?? null});
  }
  const hours = venue.closed === true ? missing('VENUE_CLOSED') : projectHours(venue.hours, now);
  venues.push({id: venue.id, name: venue.name, dishes, hours: hours.status === 'AVAILABLE' ? hours : null,
   hoursState: hours.status, hoursLabel: hours.status === 'MISSING' ? hours.label : null, hoursReason: hours.reason ?? null,
   openLate: hours.status === 'AVAILABLE' ? hours.openLate : null, openNight: hours.status === 'AVAILABLE' ? hours.openNight : null,
   closeTime: hours.status === 'AVAILABLE' ? hours.closeTime : null});
 }
 return {job: 'dn-venues', fixtureOnly: input.fixtureOnly === true, writes: 0, venues, held,
  prices: venues.reduce((sum, venue) => sum + venue.dishes.filter(dish => dish.priceState === 'AVAILABLE').length, 0),
  hours: venues.filter(venue => venue.hoursState === 'AVAILABLE').length};
}
