import {sourceTime} from './data-window.mjs';
import {expandRecurringEvents} from './recurring-events.mjs';

export const DAY = 86400000;
export const TIMELINE_KINDS = Object.freeze(['sale', 'event', 'movie', 'payday']);

const cleanText = (value, max = 160) => {
 if (typeof value !== 'string') return '';
 const stripped = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
 if (/[<>]|https?:\/\/|javascript:|data:/i.test(stripped)) return '';
 return stripped.slice(0, max);
};

// The public snapshot never carries a raw source URL (site-snapshot rule), so the reference keeps host and path without the scheme.
const cleanSourceRef = value => typeof value === 'string' && value.trim().length > 0 && !/[<>]/.test(value) ? value.trim().replace(/^https?:\/\//i, '') : null;

export function buildWeekTimeline(input = {}, {now = Date.now(), allowFixtures = false} = {}) {
 if (!Number.isFinite(now)) throw Error('TIMELINE_CLOCK_INVALID');
 const horizon = now + 7 * DAY;
 const milestones = [];
 const seen = new Set();

 function add(rawAt, kind, rawLabel, rawSourceRef) {
  if (!TIMELINE_KINDS.includes(kind)) return;
  const atTime = sourceTime(rawAt);
  if (!Number.isFinite(atTime) || atTime <= now || atTime > horizon) return;
  const source_ref = cleanSourceRef(rawSourceRef);
  if (!source_ref) return;
  const label = cleanText(rawLabel);
  if (!label) return;
  const at = new Date(atTime).toISOString();
  const key = `${at}|${kind}|${label}|${source_ref}`;
  if (seen.has(key)) return;
  seen.add(key);
  milestones.push({at, kind, label, source_ref});
 }

 const saleCalendar = input.saleCalendar;
 if (saleCalendar) {
  const records = Array.isArray(saleCalendar.records) ? saleCalendar.records :
   Array.isArray(saleCalendar.events) ? saleCalendar.events :
   Array.isArray(saleCalendar.studio?.events) ? saleCalendar.studio.events : [];
  for (const row of records) {
   if (row.status !== undefined && row.status !== 'verified') continue;
   if (row.fixtureOnly === true && !allowFixtures) continue;
   const start = row.start ?? row.starts_at ?? row.at;
   const source = row.evidence?.source_url ?? row.source_url ?? row.source_ref;
   const label = row.title ?? row.event ?? row.label;
   const isPayday = /payday|ngày lương/i.test((row.event ?? '') + ' ' + (row.title ?? '') + ' ' + (row.id ?? ''));
   add(start, isPayday ? 'payday' : 'sale', label, source);
  }
 }

 const payday = input.payday;
 if (payday) {
  const records = Array.isArray(payday) ? payday : Array.isArray(payday.records) ? payday.records : [];
  for (const row of records) {
   if (row.fixtureOnly === true && !allowFixtures) continue;
   if (row.status !== undefined && row.status !== 'verified') continue;
   const start = row.at ?? row.start ?? row.starts_at;
   const source = row.source_ref ?? row.source_url ?? row.evidence?.source_url;
   const label = row.label ?? row.title ?? 'Ngày lương';
   add(start, 'payday', label, source);
  }
 }

 const entertainmentEvents = input.entertainment?.events ?? input.danang?.entertainment?.events ?? input.events ?? [];
 if (Array.isArray(entertainmentEvents)) {
  for (const row of entertainmentEvents) {
   if (row.fixtureOnly === true && !allowFixtures) continue;
   if (row.status !== undefined && row.status !== 'verified') continue;
   const start = row.starts_at ?? row.start ?? row.at;
   const source = row.source_url ?? row.source_ref ?? row.booking_url ?? row.rule_source_url;
   const label = row.title ?? row.name ?? row.label;
   add(start, 'event', label, source);
  }
 }

 const recurring = input.recurringEvents ?? input.recurring;
 if (recurring?.rules && Array.isArray(recurring.rules)) {
  try {
   const expanded = expandRecurringEvents({...recurring, fixtureOnly: allowFixtures}, {now});
   for (const row of expanded.records ?? []) {
    add(row.starts_at, 'event', row.title, row.source_url ?? row.rule_source_url);
   }
  } catch { /* Bỏ qua recurring không hợp lệ trong input phụ */ }
 }

 const films = input.entertainment?.films ?? input.danang?.entertainment?.films ?? input.films ?? input.movies ?? [];
 if (Array.isArray(films)) {
  for (const row of films) {
   if (row.fixtureOnly === true && !allowFixtures) continue;
   if (row.status !== undefined && row.status !== 'verified') continue;
   const source = row.source_url ?? row.source_ref ?? row.booking_url ?? row.destination_url;
   const label = row.movie ?? row.title ?? row.name ?? row.label;
   if (Array.isArray(row.showtimes) && row.showtimes.length) {
    for (const time of row.showtimes) {
     add(time, 'movie', label, source);
    }
   } else if (row.starts_at ?? row.start ?? row.at) {
    add(row.starts_at ?? row.start ?? row.at, 'movie', label, source);
   }
  }
 }

 const hotMovies = input.entertainment?.cinemaBlock?.hotMovies;
 if (Array.isArray(hotMovies)) {
  for (const row of hotMovies) {
   if (row.fixtureOnly === true && !allowFixtures) continue;
   if (row.status !== undefined && row.status !== 'verified') continue;
   const source = row.destination_url ?? row.source_url ?? row.source_ref;
   const label = row.movie ?? row.title ?? row.name;
   const start = row.starts_at ?? row.start ?? row.release_date ?? row.at;
   if (start) add(start, 'movie', label, source);
  }
 }

 if (Array.isArray(input.week_timeline)) {
  for (const row of input.week_timeline) {
   const start = row.at ?? row.start ?? row.starts_at;
   const source = row.source_ref ?? row.source_url;
   const label = row.label ?? row.title;
   add(start, row.kind, label, source);
  }
 }

 milestones.sort((a, b) => sourceTime(a.at) - sourceTime(b.at) || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
 return milestones;
}
