import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {sourceTime} from './data-window.mjs';
import {parseLedgerCsv} from './editorial-ledger-csv.mjs';
import {plainText, vietnamDay} from './daily-picks.mjs';
import {platformKey} from './fair-ranking.mjs';
import {NOTIFICATION_CHANNELS, recipientDayKey} from './notification-outbox.mjs';
import {copyGate} from './copy-gate.mjs';

export const SALE_PLATFORMS = Object.freeze(['shopee', 'tiktokshop', 'lazada', 'tiki']);
export const SALE_COLUMNS = Object.freeze(['platform', 'event', 'start', 'end', 'source_url', 'verified_at']);
const HOUR = 3600000, DAY = 24 * HOUR;
const domains = {shopee: ['shopee.vn'], tiktokshop: ['tiktok.com', 'tiktokshop.com'], lazada: ['lazada.vn'], tiki: ['tiki.vn']};
const labels = {shopee: 'Shopee', tiktokshop: 'TikTok Shop', lazada: 'Lazada', tiki: 'Tiki'};
const iso = time => new Date(time).toISOString();
const digest = text => createHash('sha256').update(text).digest('hex');
const idValid = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value);
const clean = value => typeof value === 'string' && value.length > 0 && value === plainText(value);

function sourceValid(row) {
 try {
  const url = new URL(row.source_url), hosts = row.source_type === 'accesstrade' ? ['accesstrade.vn'] : domains[row.platform] ?? [];
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
   hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host));
 } catch { return false; }
}

function evidenceValid(row, now) {
 const start = sourceTime(row?.start), end = sourceTime(row?.end), checked = sourceTime(row?.verified_at);
 return row?.verified !== false && SALE_PLATFORMS.includes(row?.platform) && clean(row.event) && sourceValid(row) &&
  ['accesstrade', 'campaign_page'].includes(row.source_type) && Number.isFinite(start) && end > start && end > now &&
  checked <= now && checked < end && (!row.theme || clean(row.theme)) &&
  (row.datePrecision === undefined || row.datePrecision === 'day');
}

// Only published occurrences are eligible; a civil date never becomes a clock.
export function nextSaleWindow(now = Date.now(), calendar = JSON.parse(readFileSync(new URL('../config/sale-calendar.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''))) {
 const instant = now instanceof Date ? now.getTime() : typeof now === 'string' ? Date.parse(now) : now;
 if (!Number.isFinite(instant) || !Array.isArray(calendar?.events)) throw Error('SALE_WINDOW_INPUT_INVALID');
 const dateValid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
 const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
 const valid = calendar.events.flatMap(row => {
  if (!SALE_PLATFORMS.includes(row?.platform) || !clean(row.event) || !(sourceValid({platform: row.platform, source_url: row.source, source_type: row.source_type}) && ['campaign_page', 'accesstrade'].includes(row.source_type)) || !Number.isFinite(timestamp(row.observed_at)) || timestamp(row.observed_at) > instant || !dateValid(row.date)) return [];
  const start = timestamp(row.starts_at), end = timestamp(row.ends_at), timed = Number.isFinite(start) && Number.isFinite(end);
  if ((row.starts_at != null || row.ends_at != null) && (!timed || end <= start || vietnamDay(start) !== row.date)) return [];
  const dayStart = Date.parse(row.date + 'T00:00:00+07:00');
  if ((timed ? end : dayStart + DAY) <= instant) return [];
  const label = `${row.event} · ${row.date.split('-').reverse().join('/')}`;
  if (!copyGate(label)) return [];
  return [{...row, label, ...(timed ? {} : {starts_at: undefined, ends_at: undefined}), sortAt: timed ? start : dayStart}];
 });
 valid.sort((a, b) => a.sortAt - b.sortAt || SALE_PLATFORMS.indexOf(a.platform) - SALE_PLATFORMS.indexOf(b.platform));
 if (!valid.length) return null;
 const {sortAt, source, ...result} = valid[0];
 if (result.starts_at === undefined) delete result.starts_at;
 if (result.ends_at === undefined) delete result.ends_at;
 return result;
}
// Calendar occasions are planning hints, never evidence of a campaign or price.
export function rollingJourney(events = [], {now = Date.now()} = {}) {
 if (!Number.isFinite(now)) throw Error('SALE_INPUT_INVALID');
 const midnight = sourceTime(`${vietnamDay(now)}T00:00:00+07:00`);
 const verified = events.filter(row => row.status === 'verified' && row.verified !== false &&
  sourceTime(row.verifiedAt) <= now && sourceTime(row.end) > now && sourceTime(row.end) > sourceTime(row.start))
  .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
 return Array.from({length: 14}, (_, index) => {
  const from = midnight + index * DAY, through = from + DAY, date = vietnamDay(from);
  const day = Number(date.slice(8)), month = Number(date.slice(5, 7));
  const today = verified.filter(row => sourceTime(row.start) < through && sourceTime(row.end) > from);
  // Civil campaign ranges describe availability, not a release hour. They must
  // not hide preparation for a separately verified sale milestone.
  const timedToday = today.filter(row => row.datePrecision !== 'day');
  const timedTarget = timedToday[0] ?? verified.find(row => row.datePrecision !== 'day' && sourceTime(row.start) >= through);
  const occasion = day === month ? 'DOUBLE_DAY' : [15, 25].includes(day) ? 'PAYDAY' : 'DAILY';
  const action = timedToday.length ? index === 0 && sourceTime(timedTarget.start) > now ? 'ADD_TO_CART' : 'CHECK_PRICE' : timedTarget ? sourceTime(timedTarget.start) - Math.max(now, from) <= DAY ? 'ADD_TO_CART' : 'SAVE_CODES' : today.length ? 'CHECK_PRICE' : 'REVIEW_SAVED';
  const actions = {CHECK_PRICE: 'So giá và điều kiện trước khi chốt', ADD_TO_CART: 'Bỏ giỏ món cần mua, kiểm điều kiện mã',
   SAVE_CODES: 'Lưu mã phù hợp trước giờ mở sale', REVIEW_SAVED: 'Xem lại món đã lưu và ngân sách'};
  const milestone = index === 0 && timedTarget ? (sourceTime(timedTarget.start) > now ? timedTarget.start : timedTarget.end) : null;
  const theme = today[0]?.theme || (today.length ? today[0].title : 'Chọn món đáng tiền');
  return {date, theme: copyGate(theme) ? theme : 'Chọn món đáng tiền', occasion,
   action, actionText: actions[action], eventIds: today.map(row => row.id),
   timeSlots: today.filter(row => row.datePrecision !== 'day').map(row => ({eventId: row.id, platform: row.platform, startsAt: row.start, endsAt: row.end})),
   ...(today.some(row => row.datePrecision === 'day') ? {dateRanges: today.filter(row => row.datePrecision === 'day').map(row => ({
    eventId: row.id, platform: row.platform, title: row.title, startsOn: vietnamDay(sourceTime(row.start)), endsOn: vietnamDay(sourceTime(row.end) - 1)}))} : {}),
   verified: Boolean(milestone), targetEventId: milestone ? timedTarget.id : null,
   verifiedExpiresAt: milestone, countdownSeconds: milestone ? Math.floor((sourceTime(milestone) - now) / 1000) : null};
 });
}

// Re-project retained source records at the build clock; never roll old timers forward.
export function refreshSaleCalendar(calendar, {now = Date.now()} = {}) {
 // Check the original envelope before using its retained provenance.
 validateSaleHonesty({...calendar, studio: {...calendar.studio, rolling14DayJourney: undefined}}, {now: sourceTime(calendar.prepared_at)});
 return buildSaleCalendar({fixtureOnly: calendar.studio.publication === 'HELD_FIXTURE',
  events: calendar.records.map(row => ({id: row.id, platform: row.platform, event: row.event, title: row.title, fixtureOnly: row.fixtureOnly})),
  notices: calendar.records.filter(row => row.status === 'verified').map(row => row.evidence)}, {now});
}

export function upcomingVerifiedSale(calendar, platform, {now = Date.now(), fixtureOnly = false} = {}) {
 if (!calendar) return null;
 const current = refreshSaleCalendar(calendar, {now});
 return current.studio.events.find(row => row.datePrecision !== 'day' && row.platform === platform && (fixtureOnly || !row.fixtureOnly) &&
  sourceTime(row.start) > now && sourceTime(row.start) - now <= 72 * HOUR &&
  (() => {
   const match = (row.event + ' ' + row.title).match(/(?:^|[^0-9])(1[0-2]|[1-9])[./]\1(?:[^0-9]|$)/u);
   const date = vietnamDay(sourceTime(row.start));
   return match && Number(date.slice(5, 7)) === Number(match[1]) && Number(date.slice(8)) === Number(match[1]);
  })()) ?? null;
}

// This is the editorial interchange schema, not a claimed AccessTrade API schema.
export function parseSaleCsv(bytes) {
 let rows;
 for (const optional of [[], ['theme'], ['fixtureOnly'], ['theme', 'fixtureOnly']]) {
  try { rows = parseLedgerCsv(bytes, {columns: [...SALE_COLUMNS, ...optional]}); break; }
  catch (error) { if (error.message !== 'CSV_HEADER_INVALID') throw error; }
 }
 if (!rows) throw Error('CSV_HEADER_INVALID');
 return rows.map(row => {
  if (row.fixtureOnly !== undefined && !['true', 'false'].includes(row.fixtureOnly)) throw Error('SALE_FIXTURE_FLAG_INVALID');
  return {...row, platform: platformKey(row), ...(row.fixtureOnly !== undefined ? {fixtureOnly: row.fixtureOnly === 'true'} : {})};
 });
}

// Explicit mappings prevent guessing undocumented announcement API/CSV fields.
// The caller supplies a local snapshot of data[], never a URL to fetch.
export function importAccessTrade({data, fieldMap, fixtureOnly = false} = {}) {
 const fields = [...SALE_COLUMNS, ...(fieldMap?.theme ? ['theme'] : [])];
 if (!Array.isArray(data) || !fieldMap || Object.keys(fieldMap).some(key => !fields.includes(key)) ||
     fields.some(key => typeof fieldMap[key] !== 'string' || !fieldMap[key].trim()) ||
     new Set(Object.values(fieldMap)).size !== fields.length) throw Error('AT_NOTICE_MAPPING_REQUIRED');
 return data.map(row => ({...Object.fromEntries(fields.map(key => [key, row?.[fieldMap[key]]])),
  platform: platformKey({platform: row?.[fieldMap.platform]}),
  source_type: 'accesstrade', fixtureOnly: fixtureOnly === true || row?.fixtureOnly === true}));
}

export function importAccessTradeCsv(bytes, {fieldMap, fixtureOnly = false} = {}) {
 // Validate the mapping first, before treating any header as a provider field.
 importAccessTrade({data: [], fieldMap});
 const data = parseLedgerCsv(bytes, {columns: Object.values(fieldMap)});
 return importAccessTrade({data, fieldMap, fixtureOnly});
}

// Internal records retain provenance. The studio projection deliberately has no
// external URL: a source URL is evidence, never an unwrapped customer action.
export function buildSaleCalendar({events = [], notices = [], editorial = [], fixtureOnly = false} = {}, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(events) || !Array.isArray(notices) || !Array.isArray(editorial)) throw Error('SALE_INPUT_INVALID');
 const evidence = [...notices, ...editorial.map(row => ({...row, source_type: 'campaign_page'}))];
 const held = [], records = [], ids = events.map(event => event?.id);
 for (const event of events) {
  if (!idValid(event?.id) || ids.filter(id => id === event.id).length !== 1 || !SALE_PLATFORMS.includes(event.platform) ||
      !clean(event.event) || !clean(event.title)) {
   held.push({id: idValid(event?.id) ? event.id : null, reason: 'EVENT_INVALID_OR_DUPLICATE'}); continue;
  }
  const fixture = fixtureOnly || event.fixtureOnly === true;
  const matching = evidence.filter(row => row?.platform === event.platform && row.event === event.event &&
   (fixture || row.fixtureOnly !== true));
  // The most recently checked notice wins; equal-time conflicting dates are held.
  matching.sort((a, b) => sourceTime(b.verified_at) - sourceTime(a.verified_at));
  const latest = matching[0], peers = latest ? matching.filter(row => sourceTime(row.verified_at) === sourceTime(latest.verified_at)) : [];
  const conflict = peers.some(row => sourceTime(row.start) !== sourceTime(latest.start) || sourceTime(row.end) !== sourceTime(latest.end) ||
   (row.theme || '') !== (latest.theme || '') || row.datePrecision !== latest.datePrecision);
  const record = {id: event.id, platform: event.platform, event: event.event, title: event.title,
   status: 'unverified', start: null, end: null, verified_at: null, theme: null,
   fixtureOnly: fixture, evidence: null};
  if (event.verified !== false && latest && evidenceValid(latest, now) && matching.every(row => Number.isFinite(sourceTime(row.verified_at))) && !conflict) Object.assign(record, {status: 'verified', start: iso(sourceTime(latest.start)), end: iso(sourceTime(latest.end)),
   verified_at: iso(sourceTime(latest.verified_at)), theme: latest.theme || null, fixtureOnly: fixture || latest.fixtureOnly === true,
   ...(latest.datePrecision === 'day' ? {datePrecision: 'day'} : {}), evidence: {...latest}});
  else held.push({id: event.id, reason: conflict ? 'CONFLICTING_SALE_EVIDENCE' : 'VERIFIED_SOURCE_REQUIRED'});
  records.push(record);
 }
 const midnight = sourceTime(`${vietnamDay(now)}T00:00:00+07:00`), horizon = midnight + 14 * DAY;
 const publicEvents = records.filter(row => row.status === 'verified' && sourceTime(row.start) < horizon && sourceTime(row.end) > now)
  .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)).map(row => ({
   id: row.id, platform: row.platform, event: row.event, title: row.title, status: row.status,
   start: row.start, end: row.end, verifiedAt: row.verified_at, theme: row.theme,
   ...(row.datePrecision === 'day' ? {datePrecision: 'day'} : {}),
   countdownSeconds: row.datePrecision !== 'day' && sourceTime(row.start) > now ? Math.floor((sourceTime(row.start) - now) / 1000) : null,
   fixtureOnly: row.fixtureOnly}));
 const days = Array.from({length: 14}, (_, index) => {
  const date = vietnamDay(midnight + index * DAY), next = midnight + (index + 1) * DAY;
  return {date, platforms: Object.fromEntries(SALE_PLATFORMS.map(platform => [platform,
   publicEvents.filter(row => row.platform === platform && sourceTime(row.start) < next && sourceTime(row.end) > next - DAY).map(row => row.id)]))};
 });
 const result = {schema: 'jayt-sale-verification-v1', prepared_at: iso(now), records, held,
  studio: {schema: 'jayt-sale-calendar-sync-v1', generatedAt: iso(now), timezone: 'Asia/Ho_Chi_Minh',
   publication: fixtureOnly || publicEvents.some(row => row.fixtureOnly) ? 'HELD_FIXTURE' : 'READY_OFFLINE',
   window: {from: vietnamDay(now), through: vietnamDay(horizon - 1)}, events: publicEvents, days, rolling14DayJourney: rollingJourney(publicEvents, {now})}};
 validateSaleHonesty(result, {now});
 return result;
}

export function validateSaleHonesty(result, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(result?.records) || !Array.isArray(result?.studio?.events)) throw Error('SALE_HONESTY_INPUT_INVALID');
 for (const row of result.records) {
  if (row.status !== 'verified') {
   if (row.countdownSeconds != null || row.countdown != null) throw Error('UNVERIFIED_COUNTDOWN');
   continue;
  }
  const proof = row.evidence;
  if (!evidenceValid(proof, now) || proof.platform !== row.platform || proof.event !== row.event ||
      sourceTime(proof.start) !== sourceTime(row.start) || sourceTime(proof.end) !== sourceTime(row.end) ||
      sourceTime(proof.verified_at) !== sourceTime(row.verified_at) || (proof.theme || null) !== row.theme ||
      proof.datePrecision !== row.datePrecision || proof.fixtureOnly === true && row.fixtureOnly !== true) throw Error('SALE_EVIDENCE_INVALID');
 }
 for (const row of result.studio.events) {
  const internal = result.records.find(item => item.id === row.id);
  if (row.status !== 'verified' || internal?.status !== 'verified') throw Error('UNVERIFIED_COUNTDOWN');
  if (row.start !== internal.start || row.end !== internal.end || row.platform !== internal.platform || row.event !== internal.event ||
      row.title !== internal.title || row.theme !== internal.theme || row.verifiedAt !== internal.verified_at || row.fixtureOnly !== internal.fixtureOnly ||
      row.datePrecision !== internal.datePrecision ||
      row.countdownSeconds !== (row.datePrecision !== 'day' && sourceTime(row.start) > now ? Math.floor((sourceTime(row.start) - now) / 1000) : null)) throw Error('SALE_COUNTDOWN_INVALID');
 }
 if (result.studio.rolling14DayJourney && JSON.stringify(result.studio.rolling14DayJourney) !==
     JSON.stringify(rollingJourney(result.studio.events, {now}))) throw Error('SALE_JOURNEY_INVALID');
 if (JSON.stringify(result.studio).match(/https?:\/\//iu)) throw Error('UNWRAPPED_SALE_LINK');
 if (result.studio.events.some(row => row.fixtureOnly) && result.studio.publication !== 'HELD_FIXTURE') throw Error('SALE_FIXTURE_PUBLICATION');
 return true;
}

// Run at least every minute with the previous successful poll timestamp. Exact
// 24h/1h thresholds are crossed once; missed polls never invent a fresh start.
// saved_reminder deliberately shares V2-241's unique customer/day index.
export function saleReminderOutbox(result, subscriptions, {channel, existing = [], now = Date.now(), since = now - 60000} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(since) || since >= now || !NOTIFICATION_CHANNELS.includes(channel) ||
     !Array.isArray(subscriptions) || !Array.isArray(existing)) throw Error('SALE_REMINDER_INPUT_INVALID');
 validateSaleHonesty(result, {now});
 if (result.studio.publication === 'HELD_FIXTURE') return [];
 const day = vietnamDay(now), occupied = new Set(existing.filter(row => row.day === day && row.recipient_day_key).map(row => row.recipient_day_key));
 const groups = new Map();
 for (const sub of subscriptions) {
  if (sub?.remind !== true || !(sourceTime(sub.opted_in_at) <= now)) continue;
  let key;
  try { key = recipientDayKey(sub.anonymous_key, day); } catch { continue; }
  if (occupied.has(key)) continue;
  const row = result.studio.events.find(event => event.id === sub.event_id && event.platform === sub.platform);
  if (!row || row.fixtureOnly || row.datePrecision === 'day' || sourceTime(row.start) <= now) continue;
  const leads = [24, 1].filter(hours => {
   const due = sourceTime(row.start) - hours * HOUR;
   return since < due && vietnamDay(due) === day && sourceTime(sub.opted_in_at) <= due;
  });
  if (!leads.length) continue;
  const due = sourceTime(row.start) - leads[0] * HOUR, crossed = due <= now;
  if (!groups.has(key)) groups.set(key, {crossed: false, events: new Map()});
  const group = groups.get(key);
  group.crossed ||= crossed;
  // The first crossed milestone bundles today's other reminders. Those events
  // keep their actual start, never claim a false 24h/1h remaining countdown.
  group.events.set(row.id, {id: row.id, platform: row.platform, title: row.title, start: row.start, end: row.end,
   verifiedAt: row.verifiedAt, theme: row.theme, leadHours: crossed ? leads[0] : null, groupedEarly: !crossed});
 }
 return [...groups].filter(([, group]) => group.crossed).sort(([a], [b]) => a.localeCompare(b)).map(([key, {events}]) => {
  const items = [...events.values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const markdown = items.map(item => `${labels[item.platform]} · ${item.title}: bắt đầu ${new Date(item.start).toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh'})}.`).join('\n');
  return {id: digest(['saved_reminder', day, key, ''].join(':')), type: 'saved_reminder',
   content: {schema: 'jayt-sale-reminder-v1', items, markdown}, channel, status: 'pending', day,
   recipient_day_key: key, created_at: iso(now), expires_at: iso(Math.min(...items.map(item => sourceTime(item.start))))};
 });
}
