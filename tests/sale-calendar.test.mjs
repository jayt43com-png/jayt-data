import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, unlink, rmdir} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {SALE_COLUMNS, SALE_PLATFORMS, parseSaleCsv, importAccessTrade, importAccessTradeCsv,
 buildSaleCalendar, validateSaleHonesty, saleReminderOutbox} from '../lib/sale-calendar.mjs';
import {recipientDayKey, outboxInsert, createChannelAdapter} from '../lib/notification-outbox.mjs';
import {runSaleCalendar} from '../scripts/sale-calendar-job.mjs';

// Every date, notice and device below is synthetic. No live API contract, sale
// date or redirect has been verified by these tests. Unmarked copies exercise
// production branches only in memory, never as a production source file.
const HOUR = 3600000, DAY = 24 * HOUR, KEY = 'a'.repeat(64);
const NOW = Date.parse('2026-11-08T01:00:00Z'), START = Date.parse('2026-11-10T17:00:00Z');
const iso = time => new Date(time).toISOString();
const originalFetch = globalThis.fetch;
globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
test.after(() => { globalThis.fetch = originalFetch; });
const event = (id = 'sale', platform = 'shopee') => ({id, platform, event: '11.11-2026', title: '11.11'});
const proof = (patch = {}) => ({platform: 'shopee', event: '11.11-2026', start: iso(START), end: iso(START + DAY),
 source_url: 'https://shopee.vn/fixture-only', verified_at: iso(NOW), ...patch});
const subscription = (patch = {}) => ({event_id: 'sale', platform: 'shopee', remind: true,
 anonymous_key: KEY, opted_in_at: iso(NOW), ...patch});
const mapped = () => Object.fromEntries(SALE_COLUMNS.map(key => [key, key]));
const build = (now = NOW, patch = {}) => buildSaleCalendar({events: [event()], editorial: [proof()], ...patch}, {now});

test('M1: AT JSON mapping and editorial CSV promote only sourced events; fixture publication held', async () => {
 const sample = JSON.parse(await readFile(new URL('../fixtures/sale-notices.sample.json', import.meta.url), 'utf8'));
 const editorial = parseSaleCsv(await readFile(new URL('../fixtures/sale-verify.sample.csv', import.meta.url)));
 const result = buildSaleCalendar({...sample, notices: importAccessTrade(sample.accessTrade), editorial}, {now: NOW});
 assert.equal(result.records.filter(row => row.status === 'verified').length, 7);
 assert.equal(result.records.find(row => row.id === 'tiktok-payday-2026-11').status, 'unverified');
 assert.equal(result.studio.events.length, 4);
 assert.deepEqual(new Set(result.studio.events.map(row => row.platform)), new Set(SALE_PLATFORMS));
 assert.equal(result.studio.events.find(row => row.platform === 'shopee').theme, 'Sách (mẫu)');
 assert.equal(result.studio.events.find(row => row.platform === 'tiktokshop').theme, null);
 assert.equal(result.studio.publication, 'HELD_FIXTURE');
 assert.equal(validateSaleHonesty(result, {now: NOW}), true);
 assert.doesNotMatch(JSON.stringify(result.studio), /https?:\/\//);
 const due = START - DAY;
 const atReminder = buildSaleCalendar({...sample, notices: importAccessTrade(sample.accessTrade), editorial}, {now: due});
 assert.deepEqual(saleReminderOutbox(atReminder, [subscription({event_id: 'shopee-1111-2026'})], {channel: 'webpush', now: due}), []);
});

test('AT CSV needs explicit mapped columns; UTF-16, semicolon and quoting use the existing parser', () => {
 const fieldMap = {platform: 'merchant', event: 'occasion', start: 'begins', end: 'finishes', source_url: 'notice', verified_at: 'checked'};
 const csv = 'merchant;occasion;begins;finishes;notice;checked\nshopee;11.11-2026;2026-11-11T00:00:00+07:00;2026-11-12T00:00:00+07:00;https://accesstrade.vn/fixture-only;2026-11-08T08:00:00+07:00\n';
 const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csv, 'utf16le')]);
 const notices = importAccessTradeCsv(bytes, {fieldMap, fixtureOnly: true});
 assert.equal(notices[0].source_type, 'accesstrade'); assert.equal(notices[0].fixtureOnly, true);
 assert.equal(importAccessTrade({data: [{...proof(), platform: 'TikTok Shop'}], fieldMap: mapped()})[0].platform, 'tiktokshop');
 assert.equal(build(NOW, {editorial: [], notices, fixtureOnly: true}).records[0].status, 'verified');
 assert.equal(build(NOW, {editorial: [], notices}).records[0].status, 'unverified');
 assert.throws(() => importAccessTrade({data: [{}]}), /MAPPING_REQUIRED/);
 assert.throws(() => importAccessTradeCsv(bytes, {fieldMap: mapped()}), /CSV_HEADER_INVALID/);
 assert.throws(() => importAccessTrade({data: [], fieldMap: {...mapped(), end: 'start'}}), /MAPPING_REQUIRED/);
 const quoted = Buffer.from(SALE_COLUMNS.join(',') + '\nshopee,"11.11, mẫu",2026-11-11T00:00:00+07:00,2026-11-12T00:00:00+07:00,https://shopee.vn/fixture-only,2026-11-08T08:00:00+07:00\n');
 assert.equal(parseSaleCsv(quoted)[0].event, '11.11, mẫu');
 assert.throws(() => parseSaleCsv(Buffer.from('platform,event\nshopee,test')), /CSV_HEADER_INVALID/);
});

test('editorial fixture labels survive parsing and cannot verify real calendar events', async () => {
 const editorial = parseSaleCsv(await readFile(new URL('../fixtures/sale-verify.sample.csv', import.meta.url)));
 assert.ok(editorial.every(row => row.fixtureOnly === true));
 const events = [event('lazada', 'lazada'), event('tiki', 'tiki')];
 const held = buildSaleCalendar({events, editorial}, {now: NOW});
 assert.ok(held.records.every(row => row.status === 'unverified'));
 assert.deepEqual(held.studio.events, []);
 assert.deepEqual(saleReminderOutbox(held, [subscription({event_id: 'lazada', platform: 'lazada'})], {channel: 'webpush', now: NOW}), []);
 const csv = SALE_COLUMNS.join(',') + ',fixtureOnly\n' + SALE_COLUMNS.map(key => proof()[key]).join(',');
 assert.equal(parseSaleCsv(Buffer.from(csv + ',false\n'))[0].fixtureOnly, false);
 assert.throws(() => parseSaleCsv(Buffer.from(csv + ',yes\n')), /SALE_FIXTURE_FLAG_INVALID/);
});

test('source validation rejects malformed, mismatched, unsourced and future evidence; no old fallback', () => {
 for (const patch of [{start: '2026-11-11T00:00:00'}, {start: '2026-02-30T00:00:00Z'}, {end: iso(START)},
  {source_url: 'https://shopee.vn.evil.test/sale'}, {source_url: 'http://shopee.vn/sale'},
  {source_url: 'https://tiki.vn/sale'}, {source_url: 'https://name:secret@shopee.vn/sale'},
  {verified_at: iso(NOW + 1)}, {verified_at: null}, {event: '12.12-2026'}, {theme: 'https://shopee.vn/raw'}, {fixtureOnly: true}]) {
  const result = build(NOW, {editorial: [proof(patch)]});
  assert.equal(result.records[0].status, 'unverified', JSON.stringify(patch));
  assert.equal(result.records[0].start, null); assert.equal(result.studio.events.length, 0);
 }
 const changed = proof({start: iso(START + HOUR), verified_at: iso(NOW + HOUR)});
 assert.equal(build(NOW + HOUR, {editorial: [proof(), changed]}).records[0].start, changed.start);
 assert.equal(build(NOW, {editorial: [proof(), changed]}).records[0].status, 'unverified');
 assert.equal(build(NOW + HOUR, {editorial: [proof(), {...changed, start: null}]}).records[0].status, 'unverified');
 assert.equal(build(NOW, {editorial: [proof(), proof({start: iso(START + HOUR)})]}).records[0].status, 'unverified');
 assert.equal(build(NOW, {events: [{...event(), status: 'verified', countdownSeconds: 10}], editorial: []}).records[0].status, 'unverified');
 assert.equal(build(NOW, {events: [event(), event()]}).records.length, 0);
});

test('M2: fourteen Vietnam calendar days across midnight, month/year and exclusive end boundaries', () => {
 const now = Date.parse('2026-12-25T16:59:59Z'), midnight = Date.parse('2026-12-24T17:00:00Z');
 const events = ['ongoing', 'last', 'outside', 'ended'].map(id => event(id));
 const timings = [[midnight - HOUR, now + 1000], [midnight + 14 * DAY - 1000, midnight + 14 * DAY],
  [midnight + 14 * DAY, midnight + 15 * DAY], [midnight, now]];
 const editorial = events.map((item, index) => proof({event: item.id, start: iso(timings[index][0]), end: iso(timings[index][1])}));
 events.forEach(item => { item.event = item.id; });
 const result = buildSaleCalendar({events, editorial}, {now});
 assert.deepEqual(result.studio.window, {from: '2026-12-25', through: '2027-01-07'});
 assert.equal(result.studio.days.length, 14);
 assert.deepEqual(result.studio.events.map(row => row.id), ['ongoing', 'last']);
 assert.equal(result.studio.events[0].countdownSeconds, null);
 assert.deepEqual(result.studio.days[0].platforms.shopee, ['ongoing']);
 assert.deepEqual(result.studio.days.at(-1).platforms.shopee, ['last']);
 const next = buildSaleCalendar({events, editorial}, {now: now + 1000});
 assert.equal(next.studio.window.from, '2026-12-26');
 assert.ok(next.studio.events.some(row => row.id === 'outside'));
 assert.ok(!next.studio.events.some(row => row.id === 'ongoing'));
});

test('M4 honesty-gate: mutation tests fail for unverified timers, forged dates, sources, themes and raw links', () => {
 assert.equal(validateSaleHonesty(build(), {now: NOW}), true);
 for (const mutate of [
  value => { value.records[0].status = 'unverified'; },
  value => { value.studio.events[0].status = 'unverified'; },
  value => { value.studio.events[0].countdownSeconds++; },
  value => { value.records[0].evidence.start = iso(START + HOUR); },
  value => { value.studio.events[0].theme = 'Tự bịa'; },
  value => { value.studio.events[0].sourceUrl = 'https://shopee.vn/raw'; }
 ]) { const result = build(); mutate(result); assert.throws(() => validateSaleHonesty(result, {now: NOW})); }
 const unknown = build(NOW, {editorial: []}); unknown.records[0].countdownSeconds = 30;
 assert.throws(() => validateSaleHonesty(unknown, {now: NOW}), /UNVERIFIED_COUNTDOWN/);
 assert.equal(build(START).studio.events[0].countdownSeconds, null);
 assert.equal(build(START + DAY).studio.events.length, 0);
 // KC-04 allows a sourced countdown beyond 48h; loading again never resets it.
 assert.equal(build(NOW + 1000).studio.events[0].countdownSeconds, build().studio.events[0].countdownSeconds - 1);
});

test('M3: exact 24h and 1h crossings, explicit opt-in, merged events, device isolation and private content', () => {
 for (const hours of [24, 1]) {
  const due = START - hours * HOUR, options = {channel: 'webpush', now: due, since: due - 60000};
  assert.equal(saleReminderOutbox(build(due - 1), [subscription()], {...options, now: due - 1}).length, 0);
  const rows = saleReminderOutbox(build(due), [subscription(), subscription()], options);
  assert.equal(rows.length, 1); assert.equal(rows[0].content.items[0].leadHours, hours);
  assert.equal(rows[0].expires_at, iso(START));
  assert.equal(rows[0].recipient_day_key, recipientDayKey(KEY, rows[0].day));
  assert.doesNotMatch(JSON.stringify(rows), /anonymous_key|opted_in_at|https?:\/\//);
  assert.equal(saleReminderOutbox(build(due + 1), [subscription()], {...options, now: due + 1, since: due}).length, 0);
  for (const patch of [{remind: false}, {anonymous_key: 'email@example.org'}, {opted_in_at: iso(due + 1)},
   {opted_in_at: null}, {platform: 'tiki'}, {event_id: 'unknown'}]) {
   assert.equal(saleReminderOutbox(build(due), [subscription(patch)], options).length, 0);
  }
 }
 const due = START - DAY, input = {events: [event(), event('sale-tiki', 'tiki')],
  editorial: [proof(), proof({platform: 'tiki', source_url: 'https://tiki.vn/fixture-only'})]};
 const result = buildSaleCalendar(input, {now: due});
 const rows = saleReminderOutbox(result, [subscription(), subscription({platform: 'tiki', event_id: 'sale-tiki'}),
  subscription({anonymous_key: 'b'.repeat(64), email: 'discard-me'})], {channel: 'telegram', now: due});
 assert.equal(rows.length, 2); assert.equal(rows.find(row => row.recipient_day_key === recipientDayKey(KEY, row.day)).content.items.length, 2);
 assert.doesNotMatch(JSON.stringify(rows), /discard-me/);
 assert.deepEqual(saleReminderOutbox(build(START), [subscription()], {channel: 'webpush', now: START, since: START - 2 * DAY}), []);
 assert.throws(() => saleReminderOutbox(result, [], {channel: 'email', now: due}), /INPUT_INVALID/);
});

test('daily quota spans both milestones, channels, all statuses and saved-item reminders; Vietnam reset', () => {
 // Start at 23:30 VN: the two thresholds fall on consecutive VN days.
 const start = Date.parse('2026-11-11T16:30:00Z'), at24 = start - DAY, at1 = start - HOUR;
 const input = {editorial: [proof({start: iso(start), end: iso(start + DAY)})]};
 const first = saleReminderOutbox(build(at24, input), [subscription()], {channel: 'telegram', now: at24});
 // 24h and 1h are 23h apart; for 23:30 start they are on consecutive days.
 assert.notEqual(first[0].day, '2026-11-11');
 const next = saleReminderOutbox(build(at1, input), [subscription()], {channel: 'zalo', now: at1, existing: first});
 assert.equal(next.length, 1); assert.notEqual(next[0].recipient_day_key, first[0].recipient_day_key);
 // A 00:00 start puts both reminders on the preceding VN date.
 const due24 = START - DAY, due1 = START - HOUR;
 const row = saleReminderOutbox(build(due24), [subscription()], {channel: 'telegram', now: due24})[0];
 for (const status of ['pending', 'sent', 'failed']) {
  const existing = [{...row, status, content: {schema: 'jayt-saved-reminder-v1'}}];
  assert.equal(saleReminderOutbox(build(due1), [subscription()], {channel: 'zalo', now: due1, existing}).length, 0);
 }
 // Late polling cannot move yesterday's due into today's quota.
 assert.equal(saleReminderOutbox(build(START - HOUR), [subscription()], {
  channel: 'telegram', now: START - HOUR, since: START - 25 * HOUR,
  existing: [{...row, status: 'sent'}]}).length, 0);
});

test('different-hour reminders on one day are bundled at the first due time; quota suppresses later milestones', () => {
 const now = START - DAY, laterStart = START + 8 * HOUR;
 const input = {events: [event(), {...event('later'), event: 'later-2026'}],
  editorial: [proof(), proof({event: 'later-2026', start: iso(laterStart), end: iso(laterStart + DAY)})]};
 const subs = [subscription(), subscription({event_id: 'later'})];
 const rows = saleReminderOutbox(buildSaleCalendar(input, {now}), subs, {channel: 'telegram', now});
 assert.equal(rows.length, 1); assert.equal(rows[0].content.items.length, 2);
 const early = rows[0].content.items.find(row => row.id === 'later');
 assert.equal(early.groupedEarly, true); assert.equal(early.leadHours, null); assert.equal(early.start, iso(laterStart));
 const later = now + 8 * HOUR;
 assert.equal(saleReminderOutbox(buildSaleCalendar(input, {now: later}), subs, {channel: 'zalo', now: later, existing: rows}).length, 0);
 // Without a crossed threshold, future candidates alone must not create a row.
 assert.deepEqual(saleReminderOutbox(buildSaleCalendar(input, {now: now - HOUR}), subs, {channel: 'telegram', now: now - HOUR}), []);
});

test('V2-241 SQL enforces sale versus saved-item quota under concurrent plans; sender remains a stub', async () => {
 const now = START - HOUR, row = saleReminderOutbox(build(now), [subscription()], {channel: 'telegram', now})[0];
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../migrations/v2-241-daily-picks-outbox.sql', import.meta.url), 'utf8'));
  for (const candidate of [row, row, {...row, id: 'saved-item', channel: 'zalo', content: {schema: 'jayt-saved-reminder-v1'}}]) {
   const plan = outboxInsert(candidate); db.prepare(plan.sql).run(...plan.params);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM notification_outbox').get().n, 1);
  assert.equal(JSON.parse(db.prepare('SELECT content_json FROM notification_outbox').get().content_json).schema, 'jayt-sale-reminder-v1');
  assert.equal((await createChannelAdapter('telegram').send(row, {now})).sent, false);
 } finally { db.close(); }
});

test('local job persists retry-safe outbox, respects shared sent state, exports fixture hold and missing sources', async () => {
 const directory = await mkdtemp(resolve('.tmp-sale-calendar-'));
 const inputFile = join(directory, 'input.json'), editorialFile = join(directory, 'verify.csv'), sharedFile = join(directory, 'shared.json');
 const prefix = join(directory, 'sale'), now = START - HOUR;
 const outputs = ['.verification.json', '.studio.json', '.outbox.json'].map(suffix => prefix + suffix);
 try {
  await writeFile(editorialFile, SALE_COLUMNS.join(',') + '\n' + SALE_COLUMNS.map(key => proof()[key]).join(',') + '\n');
  await writeFile(inputFile, JSON.stringify({events: [event()], editorialFile, subscriptions: [subscription()]}));
  const first = await runSaleCalendar(inputFile, prefix, {now, channel: 'webpush'});
  assert.equal(first.added, 1); assert.equal(first.sent, 0); assert.equal(first.databaseWrites, 0); assert.equal(first.honestyGate, 'PASS');
  assert.equal((await runSaleCalendar(inputFile, prefix, {now, channel: 'zalo'})).added, 0);
  const outbox = JSON.parse(await readFile(outputs[2], 'utf8'));
  assert.equal(outbox.length, 1); outbox[0].status = 'sent'; outbox[0].sent_at = iso(now);
  await writeFile(sharedFile, JSON.stringify(outbox));
  await writeFile(inputFile, JSON.stringify({events: [event()], editorialFile, existingOutboxFile: sharedFile, subscriptions: [subscription()]}));
  await runSaleCalendar(inputFile, prefix, {now, channel: 'webpush'});
  assert.equal(JSON.parse(await readFile(outputs[2], 'utf8'))[0].status, 'sent');
  const fixture = await runSaleCalendar('fixtures/sale-notices.sample.json', prefix, {now: NOW});
  assert.equal(fixture.publication, 'HELD_FIXTURE');
  assert.equal(JSON.parse(await readFile(outputs[1], 'utf8')).days.length, 14);
  await writeFile(inputFile, JSON.stringify({events: [event('lazada', 'lazada')],
   editorialFile: 'fixtures/sale-verify.sample.csv', fixtureOnly: false,
   subscriptions: [subscription({event_id: 'lazada', platform: 'lazada'})]}));
  const heldCsv = await runSaleCalendar(inputFile, prefix, {now: START - DAY, channel: 'webpush'});
  assert.equal(heldCsv.verified, 0); assert.equal(heldCsv.added, 0);
  assert.deepEqual(JSON.parse(await readFile(outputs[1], 'utf8')).events, []);
  await writeFile(inputFile, JSON.stringify({events: [event()], editorialFile: join(directory, 'missing.csv')}));
  const missing = await runSaleCalendar(inputFile, prefix, {now: NOW});
  assert.deepEqual(missing.missing, ['EDITORIAL_SOURCE_MISSING', 'AT_NOTICES_MISSING']);
  assert.equal(missing.verified, 0);
  await assert.rejects(() => runSaleCalendar(inputFile, '../outside-sale', {now}), /LOCAL_FILE_REQUIRED/);
 } finally {
  for (const file of [inputFile, editorialFile, sharedFile, ...outputs]) await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await rmdir(directory);
 }
});
