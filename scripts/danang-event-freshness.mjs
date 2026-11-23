// Read-only event audit. Dates come from the snapshot or venue-events, never from refresh deadlines.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const OFFSET = 7 * 3600000;
const calendarDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
 Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString().slice(0, 10) === value;
const zonedTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
 calendarDate(value.slice(0, 10)) ? Date.parse(value) : NaN;

function vietnamDay(now) {
 const time = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : zonedTime(now);
 if (!Number.isFinite(time)) throw Error('EVENT_NOW_INVALID');
 return new Date(time + OFFSET).toISOString().slice(0, 10);
}

function eventDay(event, dateField, timeField) {
 // An explicitly invalid date must not be repaired with another field.
 if (event?.[dateField] !== undefined) return calendarDate(event[dateField]) ? event[dateField] : null;
 const value = event?.[timeField];
 if (calendarDate(value)) return value;
 const time = zonedTime(value);
 return Number.isFinite(time) ? vietnamDay(time) : null;
}

export function classifyEvent(event, now = Date.now()) {
 const today = vietnamDay(now);
 const start = eventDay(event, 'start_date', 'starts_at');
 const end = eventDay(event, 'end_date', 'ends_at');
 if (!start) return {status: 'NO_DATE', reason: 'START_DATE_MISSING_OR_INVALID'};
 if (!end) return {status: 'NO_DATE', reason: 'END_DATE_MISSING_OR_INVALID'};
 if (end < start) return {status: 'NO_DATE', reason: 'END_BEFORE_START'};
 if (end < today) return {status: 'ENDED', reason: 'END_DATE_BEFORE_TODAY_VN'};
 return {status: start > today ? 'UPCOMING' : 'ONGOING', reason: null};
}

export function filterLiveEvents(events, now = Date.now()) {
 if (!Array.isArray(events)) throw Error('EVENTS_INPUT_INVALID');
 vietnamDay(now);
 return events.filter(event => ['UPCOMING', 'ONGOING'].includes(classifyEvent(event, now).status));
}

export function summarizeEvents(events, now = Date.now()) {
 if (!Array.isArray(events)) throw Error('EVENTS_INPUT_INVALID');
 const counts = {UPCOMING: 0, ONGOING: 0, ENDED: 0, NO_DATE: 0}, excluded = [];
 for (const event of events) {
  const result = classifyEvent(event, now);
  counts[result.status]++;
  if (result.status === 'ENDED' || result.status === 'NO_DATE') excluded.push({id: event?.id ?? null, title: event?.title ?? null, ...result});
 }
 return {today: vietnamDay(now), counts, excluded};
}

export async function auditEventFreshness({input = 'state/site-snapshot.json', now = Date.now()} = {}) {
 const data = JSON.parse((await readFile(input, 'utf8')).replace(/^\uFEFF/, ''));
 const events = Array.isArray(data) ? data : data?.events ?? data?.shelves?.find(shelf => shelf.id === 'danang-events')?.items;
 return summarizeEvents(events, now);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
   if (!['--input', '--now'].includes(args[i]) || !args[i + 1]) throw Error('Usage: --input <snapshot-or-venue-events.json> --now <ISO-with-offset>');
   options[args[i].slice(2)] = args[i + 1];
  }
  console.log(JSON.stringify(await auditEventFreshness(options), null, 1));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
