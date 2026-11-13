import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {COLUMNS, parseLedgerCsv} from '../lib/editorial-ledger-csv.mjs';
import {collectEditorialLedger, ledgerSql} from '../lib/editorial-ledger.mjs';
import {collectShowtimes, parseShowtimesCsv, SHOWTIME_COLUMNS} from '../lib/showtimes.mjs';
import {DAY, expandRecurringEvents} from '../lib/recurring-events.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {buildEntertainmentInventory, collectThinCinemaFacts} from '../lib/entertainment-inventory.mjs';
import {runEntertainmentJob} from '../scripts/entertainment-job.mjs';
import {now, evidence, showtimes, fallback, rule, exceptions, eventRow, preview, input, links, linkConfig} from '../fixtures/entertainment.sample.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const clone = value => structuredClone(value);
const csv = (rows, columns) => columns.join(',') + '\n' + rows.map(row => columns.map(key => `"${String(row[key] ?? '').replaceAll('"', '""')}"`).join(',')).join('\n') + '\n';
const collect = (rows = showtimes, options = {}) => collectShowtimes(rows, {now, fixtureOnly: true, ...options});
const schedule = (options = {}, at = now) => expandRecurringEvents({fixtureOnly: true, rules: [rule], exceptions, ...options}, {now: at});
const ledger = (rows = [eventRow], at = now) => collectEditorialLedger(rows, {preview, now: at});
const build = (options = {}, at = now) => buildEntertainmentInventory({...input, ledger: ledger(), ...options}, {now: at, config: linkConfig});

test('M1: quick CSV reads quoted Vietnamese movie names and UTF-16 Excel; all five cinemas survive', () => {
 const rows = showtimes.map(row => ({...row, movie: 'Phim mẫu, "Việt"'}));
 for (const bytes of [Buffer.from(csv(rows, SHOWTIME_COLUMNS)), Buffer.from('\uFEFF' + csv(rows, SHOWTIME_COLUMNS), 'utf16le')]) {
  const parsed = parseShowtimesCsv(bytes).map(row => ({...row, show_date: '2026-12-30'}));
  assert.equal(collect(parsed).records.length, 5);
  assert.equal(parsed[0].movie, 'Phim mẫu, "Việt"');
 }
 assert.throws(() => parseShowtimesCsv(Buffer.from('cinema_id,movie\ncgv,test\n')), /CSV_HEADER_INVALID/);
 assert.equal(parseLedgerCsv(Buffer.from(COLUMNS.join(',') + '\n')).length, 0);
});

test('M1: exact 24h cutoff, no elapsed starts, only today in Vietnam and 18h–22h', () => {
 const row = {...showtimes[0], verified_at: '2026-12-29T10:00:00Z'};
 assert.equal(collect([row], {now: now - 1}).records.length, 1);
 assert.equal(collect([row]).records.length, 0);
 assert.equal(collect([row]).held[0].reason, 'EXPIRED_24H');
 const at = Date.parse('2026-12-30T12:30:00Z');
 assert.deepEqual(collect([showtimes[0]], {now: at}).records[0].showtimes, ['2026-12-30T15:00:00.000Z']);
 assert.equal(collect([showtimes[0]], {now: Date.parse('2026-12-30T15:00:00Z')}).records.length, 0);
 assert.equal(collect([{...showtimes[0], show_date: '2026-12-29'}]).held[0].reason, 'NOT_TODAY');
 for (const time of ['17:59', '22:01', '23:00', '18:00|18:00', '18:60', '']) assert.equal(collect([{...showtimes[0], showtimes: time}]).records.length, 0);
 const midnightVN = Date.parse('2026-12-30T17:01:00Z');
 assert.equal(collect([showtimes[0]], {now: midnightVN}).held[0].reason, 'NOT_TODAY');
});

test('M1: invalid source, dates, ratings, external booking, drafts and conflicts are held independently', () => {
 for (const patch of [{source_url: ''}, {source_url: 'http://source.invalid'}, {booking_url: 'https://evil.example.invalid/tickets'},
  {verified_by: ''}, {verified_at: '2026-12-31T00:00:00Z'}, {verified_at: '2026-12-30T00:30:00'},
  {verified_at: '2026-02-30T00:00:00Z'}, {show_date: '2026-02-30'}, {age_rating: ''}, {status: 'draft_agy'}, {cinema_id: 'unknown'}]) {
  assert.equal(collect([{...showtimes[0], ...patch}, showtimes[1]]).records.length, 1, JSON.stringify(patch));
 }
 assert.equal(collect([showtimes[0], {...showtimes[0], age_rating: 'T18'}]).records.length, 0);
 assert.equal(collect([showtimes[0]], {fixtureOnly: false}).records.length, 0);
});

test('M2: fourteen local dates across year boundary; cancellation and changed hours preserve sourced label', () => {
 const result = schedule();
 assert.deepEqual(result.window, {from: '2026-12-30', through: '2027-01-12', timezone: 'Asia/Ho_Chi_Minh'});
 assert.deepEqual(result.records.map(row => row.date), ['2027-01-02', '2027-01-03', '2027-01-08', '2027-01-09', '2027-01-10']);
 assert.ok(result.held.some(row => row.reason === 'CANCELLED' && row.date === '2027-01-01'));
 const changed = result.records[0];
 assert.equal(changed.starts_at, '2027-01-02T13:00:00.000Z');
 assert.equal(changed.source_url, exceptions[1].source_url);
 assert.equal(changed.rule_source_url, rule.source_url);
 assert.equal(changed.schedule_label, `theo lịch định kỳ, kiểm lúc ${exceptions[1].verified_at}`);
 const later = schedule({}, Date.parse('2027-01-02T13:30:00Z'));
 assert.ok(later.records.every(row => Date.parse(row.ends_at) > Date.parse('2027-01-02T13:30:00Z')));
 assert.equal(later.records.some(row => row.date === '2027-01-02'), false);
});

test('M2: leap day, season bounds, overnight, evidence expiry and malformed exceptions fail closed', () => {
 const ev = {...evidence, verified_at: '2028-02-28T00:00:00Z', expires_at: '2028-03-20T00:00:00Z'};
 const daily = {...rule, ...ev, days: [0, 1, 2, 3, 4, 5, 6], season: {from: '2028-02-29', through: '2028-03-02'}};
 const at = Date.parse('2028-02-28T10:00:00Z');
 assert.deepEqual(schedule({rules: [daily], exceptions: []}, at).records.map(row => row.date), ['2028-02-29', '2028-03-01', '2028-03-02']);
 const overnight = {...rule, days: [0, 1, 2, 3, 4, 5, 6], start_time: '23:00', end_time: '02:00', ends_next_day: true};
 assert.equal(schedule({rules: [overnight], exceptions: []}, Date.parse('2026-12-30T18:00:00Z')).records[0].date, '2026-12-30');
 for (const patch of [{source_url: ''}, {status: 'draft_agy'}, {start_time: '99:00'}, {season: {from: '2026-02-30', through: '2027-01-01'}},
  {verified_at: '2026-12-31T00:00:00Z'}, {expires_at: '2026-12-30T09:00:00Z'}]) assert.equal(schedule({rules: [{...rule, ...patch}]}).records.length, 0);
 const invalidCancel = schedule({exceptions: [{...exceptions[0], source_url: ''}]});
 assert.equal(invalidCancel.records.some(row => row.date === '2027-01-01'), false);
 assert.ok(invalidCancel.held.some(row => row.reason === 'EXCEPTION_OR_EVIDENCE_INVALID'));
 assert.equal(schedule({exceptions: [exceptions[0], exceptions[0]]}).records.some(row => row.date === '2027-01-01'), false);
 assert.equal(schedule({rules: [rule, rule]}).records.length, 0);
 const short = {...rule, expires_at: '2027-01-02T00:00:00Z'};
 assert.ok(schedule({rules: [short], exceptions: []}).records.every(row => row.date < '2027-01-02'));
});

test('M2: nhiều quy tắc và dữ liệu thiếu -> giữ đúng các lần xuất hiện hợp lệ', () => {
 const rules = Array.from({length: 24}, (_, i) => ({...rule, id: `event-${i}`}));
 const expected = rules.flatMap(item => schedule({rules: [item], exceptions: []}).records.map(row => row.id)).sort();
 const invalid = {...rule, id: 'invalid', source_url: ''};
 const result = schedule({rules: [...rules, invalid], exceptions: []});
 assert.deepEqual(result.records.map(row => row.id).sort(), expected);
 assert.deepEqual(result.held.map(row => row.id), [invalid.id]);
 assert.equal(result.held[0].reason, 'RULE_OR_EVIDENCE_INVALID');
 assert.deepEqual(schedule({rules: [], exceptions: []}).records, []);
});

test('M3: one-off events use V2-259 ledger and expire at the exact end, without a 30-day truncation', () => {
 const result = ledger();
 assert.equal(result.records.length, 1);
 assert.equal(result.records[0].type, 'event_once');
 assert.equal(result.records[0].expires_at, '2026-12-30T15:00:00.000Z');
 assert.equal(ledger([eventRow], Date.parse(eventRow.expires_at)).records.length, 0);
 for (const patch of [{expires_at: ''}, {expires_at: '2026-12-30T16:00:00Z'}, {value: '{}'}, {source_type: 'menu_photo_by_jayt'},
  {unit: 'UTC'}, {field: 'random'}, {status: 'draft_agy'}, {value: JSON.stringify({...JSON.parse(eventRow.value), id: 'injected-id'})},
  {value: JSON.stringify({...JSON.parse(eventRow.value), starts_at: eventRow.expires_at})}])
  assert.equal(ledger([{...eventRow, ...patch}]).records.length, 0, JSON.stringify(patch));
 const later = {...JSON.parse(eventRow.value), starts_at: '2027-02-01T12:00:00Z', ends_at: '2027-02-01T13:00:00Z'};
 assert.equal(ledger([{...eventRow, value: JSON.stringify(later), expires_at: later.ends_at}]).records[0].expires_at, '2027-02-01T13:00:00.000Z');
 assert.doesNotMatch(ledgerSql(result), /INSERT|DELETE|BEGIN/);
 const forged = clone(result); forged.records[0].expires_at = '2027-01-20T00:00:00Z';
 assert.equal(build({ledger: forged}).status.events.one_off, 0);
 assert.equal(build({}, Date.parse(eventRow.expires_at)).status.events.one_off, 0);
});

test('M4: thin block retains cheap day, weekly movie and all five shortcuts from verified fixtures', () => {
 const result = build({showtimes: []});
 assert.equal(result.films.length, 0);
 assert.equal(result.cinemaBlock.visible, true);
 assert.equal(result.cinemaBlock.mode, 'THIN_DATA');
 assert.equal(result.cinemaBlock.status, 'COMPLETE');
 assert.equal(result.cinemaBlock.cheapDays.length, 1);
 assert.equal(result.cinemaBlock.hotMovies.length, 1);
 assert.equal(result.cinemaBlock.shortcuts.length, 5);
 assert.equal(result.status.honestyGate.status, 'PASS');
 assert.equal(result.status.affiliateGate.status, 'PASS');
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.ok(result.cinemaBlock.shortcuts.every(row => row.needs_affiliate && !Object.keys(row.publicLinks).length));
 assert.equal(collectThinCinemaFacts(fallback.map(row => ({...row, status: 'draft_agy'})), {now, fixtureOnly: true}).records.length, 0);
 const stale = build({showtimes: [], recurring: {}, ledger: null}, now + 7 * DAY);
 assert.equal(stale.cinemaBlock.cheapDays.length, 0);
 assert.equal(stale.cinemaBlock.hotMovies.length, 0);
 assert.equal(stale.cinemaBlock.shortcuts.length, 5);
 assert.equal(stale.cinemaBlock.status, 'MISSING_VERIFIED_DATA');
 const empty = buildEntertainmentInventory({}, {now});
 assert.equal(empty.cinemaBlock.visible, true);
 assert.equal(empty.cinemaBlock.status, 'MISSING_VERIFIED_DATA');
 assert.equal(empty.status.honestyGate.status, 'NO_DATA');
 assert.equal(empty.publication, 'HELD_MISSING_DATA');
 assert.ok(empty.status.films.cinemas.every(cinema => cinema.needs_affiliate));
});

test('fallback inventory: input around 20, missing evidence and duplicate ids -> retain exactly valid facts', () => {
 const base = fallback.find(row => row.kind === 'cheap_day');
 for (const size of [19, 20, 21]) {
  const rows = Array.from({length: size}, (_, i) => ({...base, id: `cheap-${i}`}));
  rows[0] = {...rows[0], source_url: ''};
  rows.push({...rows[1]});
  const result = build({showtimes: [], fallback: rows, recurring: {}, ledger: null});
  assert.deepEqual(result.cinemaBlock.cheapDays.map(row => row.id), rows.slice(2, size).map(row => row.id));
  assert.deepEqual(result.held.map(row => row.reason).sort(),
   ['FALLBACK_EVIDENCE_INVALID', 'FALLBACK_IDENTITY_INVALID', 'FALLBACK_IDENTITY_INVALID'].sort());
 }
});

test('affiliate-gate: emitted links require issued affiliate ownership and captured final tracking', () => {
 const result = build({links});
 assert.equal(Object.keys(result.goRoutes).length, 5);
 assert.equal(result.status.affiliateGate.status, 'PASS');
 assert.equal(result.status.affiliateGate.redirectVerification, 'FIXTURE_CAPTURE_ONLY');
 assert.ok(result.films.every(row => row.publicLinks.booking.startsWith('/go/')));
 assert.equal(result.publication, 'HELD_FIXTURE');
 const options = {links, now, fixtureOnly: true, config: linkConfig};
 assert.equal(entertainmentAction(showtimes[0].booking_url, {...options, fixtureOnly: false}).href, null);
 for (const mutate of [
  row => { row.goPath = 'https://cgv.example.invalid/TEST_ONLY'; },
  row => { row.aff_link = row.destination_url; },
  row => { row.redirect_report.results[0].final_url = row.destination_url; },
  row => { row.redirect_report.results[0].source_url = 'https://cgv.example.invalid/OTHER'; },
  row => { row.redirect_report.results[0].steps = []; },
  row => { row.redirect_report.checked_at = '2026-12-01T00:00:00Z'; },
  row => { row.redirect_report.checked_at = '2027-01-01T00:00:00Z'; },
  row => { row.redirect_report.results[0].http_status = 403; }
 ]) {
  const altered = clone(links); mutate(altered[0]);
  assert.equal(entertainmentAction(showtimes[0].booking_url, {...options, links: altered}).href, null);
 }
 assert.equal(entertainmentAction(showtimes[0].booking_url, {...options, links: [links[0], links[0]]}).href, null);
 const duplicate = clone(links); duplicate[1].goPath = duplicate[0].goPath;
 assert.equal(entertainmentAction(showtimes[0].booking_url, {...options, links: duplicate}).href, null);
});

test('job: dated CSV + shared ledger + status JSON, broken daily file does not erase fallback', async () => {
 const dir = await mkdtemp(path.resolve('.tmp-entertainment-'));
 try {
  const showtimesDir = path.join(dir, 'showtimes'), ledgerDir = path.join(dir, 'ledger'), outputDir = path.join(dir, 'output');
  await mkdir(showtimesDir); await mkdir(ledgerDir);
  await writeFile(path.join(showtimesDir, '2026-12-30.csv'), csv(showtimes, SHOWTIME_COLUMNS));
  await writeFile(path.join(showtimesDir, '2026-12-29.csv'), 'bad,header\n');
  await writeFile(path.join(ledgerDir, 'events.csv'), csv([eventRow], COLUMNS));
  const inputFile = path.join(dir, 'input.json'), previewFile = path.join(dir, 'preview.json');
  await writeFile(inputFile, JSON.stringify({schema: 'jayt-dn-entertainment-input-v1', ...input, links: []}));
  await writeFile(previewFile, JSON.stringify(preview));
  const result = await runEntertainmentJob({showtimesDir, ledgerDir, inputFile, previewFile, outputDir, now});
  assert.equal(result.films.length, 5); assert.equal(result.status.events.one_off, 1);
  assert.equal(result.writes, 0); assert.equal(result.publication, 'HELD_FIXTURE');
  assert.ok(result.held.some(row => row.file === '2026-12-29.csv' && row.reason === 'CSV_HEADER_INVALID'));
  assert.equal(JSON.parse(await readFile(path.join(outputDir, 'films.status.json'), 'utf8')).fresh, 5);
  assert.equal(JSON.parse(await readFile(path.join(outputDir, 'events.status.json'), 'utf8')).one_off, 1);
  await writeFile(path.join(showtimesDir, '2026-12-30.csv'), 'bad,header\n');
  const thin = await runEntertainmentJob({showtimesDir, ledgerDir, inputFile, previewFile, now});
  assert.equal(thin.cinemaBlock.shortcuts.length, 5);
  assert.equal(thin.cinemaBlock.mode, 'THIN_DATA');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('job: absent production sources are explicit, never replaced by test data; unsafe CLI flags fail', async () => {
 // The repository now contains a real preview; test absence in an isolated directory.
 const dir = await mkdtemp(path.join(process.env.TEMP || '/tmp', 'jayt-entertainment-missing-'));
 try {
 const result = await runEntertainmentJob({now, ledgerDir: dir, showtimesDir: path.join(dir, 'showtimes'),
  inputFile: path.join(dir, 'entertainment.json'), previewFile: path.join(dir, 'preview.json')});
 assert.equal(result.fixtureOnly, false);
 assert.equal(result.films.length, 0);
 assert.equal(result.events.length, 0);
 assert.equal(result.cinemaBlock.shortcuts.length, 0);
 assert.equal(result.publication, 'HELD_MISSING_DATA');
 assert.ok(result.status.missing_inputs.includes('preview-local-discovery.json'));
 for (const args of [['--Execute'], ['--now', 'bad'], ['--now', '2026-12-30T10:00:00Z', '--now', '2026-12-30T10:00:00Z']]) {
  const run = spawnSync(process.execPath, ['scripts/entertainment-job.mjs', ...args], {encoding: 'utf8'});
  assert.equal(run.status, 1); assert.match(run.stderr, /ENTERTAINMENT_/);
 }
 } finally { await rm(dir, {recursive: true, force: true}); }
});
