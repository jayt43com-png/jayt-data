import {sourceTime} from './data-window.mjs';
export {sourceTime};

export const DAY = 86400000, OFFSET = 7 * 3600000;
export const plain = value => typeof value === 'string' && value.trim().length > 0 && !/[<>\u0000-\u001f]/.test(value);
export const validId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value);
export function httpsSource(value, fixtureOnly = false) {
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash && url.hostname.includes('.') &&
   !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) &&
   (fixtureOnly || !/(?:^|\.)(?:invalid|test|example|example\.com|example\.net|localhost)$/.test(url.hostname));
 } catch { return false; }
}
export const localDate = now => new Date(now + OFFSET).toISOString().slice(0, 10);
export const dateTime = (date, time) => sourceTime(`${date}T${time}:00+07:00`);
export const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(dateTime(date, '00:00'));
const clock = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function evidenceValid(row, now, ttl, fixtureOnly = false) {
 const verified = sourceTime(row?.verified_at), expires = sourceTime(row?.expires_at);
 return row?.status === 'verified' && plain(row.verified_by) && httpsSource(row.source_url, fixtureOnly) &&
  ['official_site', 'partner_email', 'gov_portal'].includes(row.source_type) &&
  verified <= now && now < Math.min(expires, verified + ttl) && expires > verified &&
  (fixtureOnly || row.fixtureOnly !== true);
}

export function validEventPayload(value, {fixtureOnly = false} = {}) {
 if (!value || typeof value !== 'object' || Array.isArray(value) ||
     Object.keys(value).some(key => !['title', 'location', 'starts_at', 'ends_at', 'booking_url'].includes(key)) ||
     !plain(value.title) || !plain(value.location)) return false;
 const start = sourceTime(value.starts_at), end = sourceTime(value.ends_at);
 return Number.isFinite(start) && Number.isFinite(end) && end > start &&
  (!value.booking_url || httpsSource(value.booking_url, fixtureOnly));
}

// Fourteen local calendar dates, today included. Never advance the evidence clock.
// Missing/invalid exception evidence suppresses that occurrence for review.
export function expandRecurringEvents({rules = [], exceptions = [], fixtureOnly = false} = {}, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(rules) || !Array.isArray(exceptions)) throw Error('RECURRING_INPUT_INVALID');
 const records = [], held = [], midnight = dateTime(localDate(now), '00:00');
 const horizon = midnight + 14 * DAY;
 const ids = rules.map(rule => rule?.id);
 for (const rule of rules) {
  const season = rule?.season;
  if (!validId(rule?.id) || ids.filter(id => id === rule.id).length !== 1 || !plain(rule.title) || !plain(rule.location) ||
      !Array.isArray(rule.days) || !rule.days.length || new Set(rule.days).size !== rule.days.length || rule.days.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
      !clock(rule.start_time) || !clock(rule.end_time) || typeof rule.ends_next_day !== 'boolean' ||
      (!rule.ends_next_day && rule.end_time <= rule.start_time) || (rule.ends_next_day && rule.end_time > rule.start_time) ||
      !validDate(season?.from) || !validDate(season?.through) || season.from > season.through ||
      rule.booking_url && !httpsSource(rule.booking_url, fixtureOnly) || !evidenceValid(rule, now, 30 * DAY, fixtureOnly)) {
   held.push({id: rule?.id ?? null, reason: 'RULE_OR_EVIDENCE_INVALID'}); continue;
  }
  // Include yesterday only for an ongoing overnight occurrence.
  for (let delta = -1; delta < 14; delta++) {
   const date = localDate(midnight + delta * DAY), weekday = new Date(midnight + delta * DAY + OFFSET).getUTCDay();
   if (date < season.from || date > season.through || !rule.days.includes(weekday)) continue;
   const changes = exceptions.filter(change => change?.event_id === rule.id && change.date === date);
   let timing = rule, change = null;
   if (changes.length) {
    change = changes[0];
    if (changes.length !== 1 || !['cancel', 'reschedule'].includes(change.action) || !evidenceValid(change, now, 30 * DAY, fixtureOnly) ||
        change.action === 'reschedule' && (!clock(change.start_time) || !clock(change.end_time) || typeof change.ends_next_day !== 'boolean' ||
         !change.ends_next_day && change.end_time <= change.start_time || change.ends_next_day && change.end_time > change.start_time)) {
     held.push({id: rule.id, date, reason: 'EXCEPTION_OR_EVIDENCE_INVALID'}); continue;
    }
    if (change.action === 'cancel') { held.push({id: rule.id, date, reason: 'CANCELLED', source_url: change.source_url, verified_at: change.verified_at}); continue; }
    timing = change;
   }
   const start = dateTime(date, timing.start_time), end = dateTime(date, timing.end_time) + (timing.ends_next_day ? DAY : 0);
   const evidenceEnd = Math.min(sourceTime(rule.expires_at), sourceTime(rule.verified_at) + 30 * DAY,
    change ? Math.min(sourceTime(change.expires_at), sourceTime(change.verified_at) + 30 * DAY) : Infinity);
   if (end <= now || start >= horizon || start >= evidenceEnd) continue;
   const verified_at = change?.verified_at ?? rule.verified_at;
   records.push({id: `${rule.id}-${date}`, event_id: rule.id, date, title: rule.title, location: rule.location,
    starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
    expires_at: new Date(Math.min(end, evidenceEnd)).toISOString(), verified_at, verified_by: change?.verified_by ?? rule.verified_by,
    source_url: change?.source_url ?? rule.source_url, rule_source_url: rule.source_url, rule_verified_at: rule.verified_at,
    status: 'verified', source_type: change?.source_type ?? rule.source_type, booking_url: rule.booking_url ?? null,
    schedule_label: `theo lịch định kỳ, kiểm lúc ${verified_at}`, exception: change?.action ?? null});
  }
 }
 for (const change of exceptions) if (!rules.some(rule => rule?.id === change?.event_id) || !validDate(change?.date))
  held.push({id: change?.event_id ?? null, reason: 'EXCEPTION_ID_OR_DATE_INVALID'});
 records.sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
 return {schema: 'jayt-recurring-events-v1', fixtureOnly, prepared_at: new Date(now).toISOString(),
  window: {from: localDate(now), through: localDate(horizon - 1), timezone: 'Asia/Ho_Chi_Minh'}, records, held};
}
