import {parseOsmHours} from './osm-hours.mjs';
import {sourceTime} from './data-window.mjs';

const DAY = 86400000, OFFSET = 7 * 3600000, TTL = 72 * 3600000;
const accented = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu;
const text = value => typeof value === 'string' && value.trim() && !/[<>]|https?:\/\/|javascript:|data:/i.test(value) ? value.trim() : null;
const clock = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
export const OPENING_HOURS_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d(?:, (?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d)*$/;

// Format validated source intervals (or a weekly {week} schedule) into unified HH:MM-HH:MM ranges for the local day.
export function formatOpeningHours(hoursInput, now = Date.now()) {
 const time = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : sourceTime(now);
 if (!Number.isFinite(time) || !Number.isFinite(new Date(time + OFFSET).getTime())) return null;
 const local = new Date(time + OFFSET), day = local.getUTCDay();
 let intervals = null;
 if (Array.isArray(hoursInput) && hoursInput.length) {
  intervals = [];
  for (const interval of hoursInput) {
   const open = clock(interval?.open), close = clock(interval?.close), days = interval?.days;
   if (!Number.isFinite(open) || !Number.isFinite(close) || !Array.isArray(days) || !days.length ||
       days.some(d => !Number.isInteger(d) || d < 0 || d > 6) || typeof interval.closes_next_day !== 'boolean' ||
       (!interval.closes_next_day && close <= open) || (interval.closes_next_day && close > open)) return null;
   intervals.push({open: interval.open, close: interval.close, openMin: open, days});
  }
 } else if (hoursInput && typeof hoursInput === 'object' && hoursInput.week && typeof hoursInput.week === 'object' && !Array.isArray(hoursInput.week)) {
  intervals = [];
  for (let d = 0; d < 7; d++) {
   const pairs = hoursInput.week[d];
   if (!Array.isArray(pairs)) return null;
   for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const rawClose = pair[1] === '24:00' ? '23:59' : pair[1];
    const open = clock(pair[0]), close = clock(rawClose);
    if (!Number.isFinite(open) || !Number.isFinite(close) || pair[0] === pair[1]) return null;
    intervals.push({open: pair[0], close: rawClose, openMin: open, days: [d]});
   }
  }
  if (!intervals.length) return null;
 } else return null;
 let chosen = [];
 for (let delta = 0; delta < 7; delta++) {
  const targetDay = (day + delta) % 7;
  const matches = intervals.filter(item => item.days.includes(targetDay));
  if (matches.length) { chosen = matches; break; }
 }
 if (!chosen.length) return null;
 const ranges = [...new Set(chosen.sort((a, b) => a.openMin - b.openMin || a.close.localeCompare(b.close)).map(item => `${item.open}-${item.close}`))];
 const formatted = ranges.join(', ');
 return formatted.length <= 60 && OPENING_HOURS_PATTERN.test(formatted) ? formatted : null;
}
function evidence(value, now) {
 if (!value || !(sourceTime(value.observed_at) <= now && now - sourceTime(value.observed_at) < TTL) ||
     value.expires_at != null && !(sourceTime(value.expires_at) > now)) return false;
 try {
  const url = new URL(value.source_url);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash && !/[\s<>"'\\]/.test(value.source_url);
 } catch { return false; }
}

// Only source fields are copied. A person-price range is not a dish price.
export function venueFields(osmVenue, now = Date.now()) {
 const result = {}, time = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : sourceTime(now);
 if (!osmVenue || !Number.isFinite(time) || !Number.isFinite(new Date(time + OFFSET).getTime())) return result;
 const name = text(osmVenue.tags?.['name:vi']);
 if (name && accented.test(name.normalize('NFC'))) result.name_vi = name;
 const price = osmVenue.price_ref;
 if (text(price?.item) && Number.isSafeInteger(price.price_vnd) && price.price_vnd > 0 &&
     evidence({...price, observed_at: price.observed_at ?? osmVenue.observed_at, expires_at: price.expires_at ?? osmVenue.expires_at}, time))
  result.price_ref = {item: price.item.trim(), price_vnd: price.price_vnd, source_url: price.source_url};
 // 21/11 DN3THUOCTINH: price_range (menu/price page with a public https source) and cafe attributes read from real OSM tags.
 // Nothing is guessed: outlet/quiet have no OSM tag, so they are listed as missing instead of invented.
 const pr = osmVenue.price_per_person;
 if (Number.isSafeInteger(pr?.min) && Number.isSafeInteger(pr?.max) && pr.min > 0 && pr.max >= pr.min && evidence({...pr, observed_at: pr.observed_at ?? osmVenue.observed_at, expires_at: pr.expires_at ?? osmVenue.expires_at}, time))
  result.price_range = {min_vnd: pr.min, max_vnd: pr.max, unit: pr.unit === 'cup' ? 'cup' : 'person', source_url: pr.source_url, observedAt: new Date(sourceTime(pr.observed_at ?? osmVenue.observed_at)).toISOString()};
 if (evidence(osmVenue.hours, time)) {
  const tags = osmVenue.tags ?? {}, found = [], at = new Date(sourceTime(osmVenue.hours.observed_at)).toISOString(), url = osmVenue.hours.source_url;
  if (/^(?:wlan|wifi)$/i.test(tags.internet_access ?? '')) found.push({key: 'wifi', label: 'Có wifi'});
  if (/^yes$/i.test(tags.air_conditioning ?? '')) found.push({key: 'aircon', label: 'Máy lạnh'});
  if (/^yes$/i.test(tags.outdoor_seating ?? '')) found.push({key: 'outdoor', label: 'Chỗ ngồi ngoài trời'});
  if (found.length) result.attributes = found.map(a => ({...a, source_url: url, observedAt: at}));
  if (osmVenue.category === 'cafe') result.attributes_missing = ['outlet', 'quiet'];
 }
 const hours = osmVenue.hours;
 if (!evidence(hours, time)) return result;
 const intervals = hours.intervals ?? parseOsmHours(osmVenue.tags?.opening_hours);
 if (!Array.isArray(intervals) || !intervals.length) return result;
 const sourceHours = osmVenue.tags?.opening_hours;
 const sourceIntervals = parseOsmHours(sourceHours);
 const sourceCloses = sourceIntervals ? sourceHours.trim() === '24/7' ? ['24:00'] : [...sourceHours.matchAll(/-(\d{1,2}:\d{2})/g)].map(match => match[1]) : [];
 const local = new Date(time + OFFSET), day = local.getUTCDay();
 const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET;
 const spans = [];
 for (const [index, interval] of intervals.entries()) {
  const open = clock(interval?.open), close = clock(interval?.close), days = interval?.days;
  if (!Number.isFinite(open) || !Number.isFinite(close) || !Array.isArray(days) || !days.length ||
      days.some(d => !Number.isInteger(d) || d < 0 || d > 6) || typeof interval.closes_next_day !== 'boolean' ||
      (!interval.closes_next_day && close <= open) || (interval.closes_next_day && close > open)) return result;
  // The parser maps both 23:59 and 24:00 to 23:59; keep the source distinction.
  const source = sourceIntervals?.[index];
  const sameInterval = source && source.open === interval.open && source.close === interval.close &&
   source.closes_next_day === interval.closes_next_day && source.days.join(',') === days.join(',');
  const end = (close === 1439 && sameInterval && sourceCloses[index] === '24:00' ? 1440 : close) + (interval.closes_next_day ? 1440 : 0);
  for (let delta = -1; delta <= 7; delta++) if (days.includes((day + delta + 7) % 7))
   spans.push({start: midnight + delta * DAY + open * 60000, end: midnight + delta * DAY + end * 60000});
 }
 spans.sort((a, b) => a.start - b.start || a.end - b.end);
 const merged = [];
 for (const span of spans) {
  const last = merged.at(-1);
  if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
  else merged.push({...span});
 }
 const active = osmVenue.closed === true ? null : merged.find(span => span.start <= time && time < span.end);
 result.open_now = Boolean(active);
 // A continuously open weekly schedule has no finite closing time to claim.
 if (active && active.end - active.start < 7 * DAY) result.open_until = new Date(active.end).toISOString();
 if (osmVenue.closed !== true) {
  const openingHours = formatOpeningHours(intervals, time);
  if (openingHours) result.opening_hours = openingHours;
 }
 return result;
}
