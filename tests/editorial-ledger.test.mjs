import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, writeFile, mkdir, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {COLUMNS, parseLedgerCsv} from '../lib/editorial-ledger-csv.mjs';
import {collectEditorialLedger, ledgerSql} from '../lib/editorial-ledger.mjs';
import {evaluateHours, validateHours} from '../lib/editorial-ledger-hours.mjs';
import {runEditorialLedgerJob} from '../scripts/editorial-ledger-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const root = new URL('../', import.meta.url), now = Date.parse('2026-11-08T15:00:00Z');
const rows = parseLedgerCsv(await readFile(new URL('fixtures/dn-ledger/ledger.csv', root)));
const preview = JSON.parse(await readFile(new URL('fixtures/dn-ledger/preview.json', root), 'utf8'));
const units = JSON.parse(await readFile(new URL('fixtures/dn-ledger/units.json', root), 'utf8'));
const collect = (input = rows, options = {}) => collectEditorialLedger(input, {preview, units, now, ...options});
const base = rows.find(row => row.type === 'venue_price');
const week = (open = '07:00', close = '22:00') => ({week: Object.fromEntries(Array.from({length: 7}, (_, day) => [day, [[open, close]]]))});
const encode = records => COLUMNS.join(',') + '\n' + records.map(row => COLUMNS.map(key => '"' + String(row[key] ?? '').replaceAll('"', '""') + '"').join(',')).join('\n') + '\n';

test('73 fixture rows: only 61 verified sourced fresh facts survive; fixtures never publish', () => {
 assert.equal(rows.length, 73);
 const result = collect();
 assert.equal(result.records.length, 61);
 assert.equal(result.held.length, 12);
 assert.equal(result.opc.honestyGate, 'PASS');
 assert.equal(result.fixtureOnly, true);
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(result.writes, 0);
 assert.ok(result.records.every(row => row.status === 'verified' && row.source_url && Date.parse(row.expires_at) > now));
 assert.ok(result.held.some(row => row.reason === 'DRAFT_NOT_PUBLISHABLE'));
 assert.ok(result.held.some(row => row.reason === 'EXPIRED'));
 assert.ok(result.held.some(row => row.reason === 'SOURCE_URL_REQUIRED_OR_INVALID'));
 assert.ok(result.held.some(row => row.reason === 'PRICE_OUTSIDE_GROUP_RANGE'));
 assert.doesNotMatch(ledgerSql(result), /INSERT|DELETE|BEGIN/);
 assert.deepEqual(result.publicLinks, {});
});

test('expiry is based on source time: 30/7 days, short explicit expiry, no run-time extension', () => {
 for (const [type, ttl] of [['venue_price', 30], ['cinema_price', 7], ['venue_hours', 30], ['cafe_attr', 30], ['unit_price', 30]]) {
  const row = rows.find(row => row.type === type);
  const expected = Date.parse(row.verified_at) + ttl * 86400000;
  assert.equal(Date.parse(collect([row]).records[0].expires_at), expected);
  assert.equal(Date.parse(collect([{...row, expires_at: '2027-12-01T00:00:00Z'}]).records[0].expires_at), expected);
  assert.equal(collect([row], {now: expected}).records.length, 0);
  assert.equal(collect([row], {now: expected - 1}).records.length, 1);
  assert.equal(collect([{...row, expires_at: '2026-11-09T00:00:00Z'}]).records[0].expires_at, '2026-11-09T00:00:00.000Z');
 }
});

test('invalid records cannot erase independent valid facts or masquerade as verified', () => {
 for (const patch of [
  {source_url: ''}, {source_url: 'http://menu.example.invalid/x'}, {source_url: 'https://user:password@menu.example.invalid/x'},
  {source_type: 'foody'}, {verified_by: ''}, {verified_by: '<script>'}, {status: 'draft_agy'}, {status: 'VERIFIED'},
  {verified_at: '2026-11-09T00:00:00Z'}, {verified_at: '2026-11-07T00:00:00'}, {verified_at: '2026-11-31T00:00:00Z'},
  {expires_at: 'bad'}, {expires_at: '2026-11-01T00:00:00Z'}, {venue_id: 'unknown'},
  {unit: 'VND/group'}, {value: '-1'}, {value: '35.000'}, {value: 'NaN'}, {value: '9999999999'}
 ]) {
  const result = collect([{...base, ...patch}, rows.find(row => row.type === 'venue_hours')]);
  assert.equal(result.records.length, 1, JSON.stringify(patch));
  assert.equal(result.records[0].type, 'venue_hours');
  assert.equal(result.held.length, 1);
 }
 assert.equal(collect([{...base, status: 'draft_agy', source_url: ''}]).held[0].reason, 'DRAFT_NOT_PUBLISHABLE');
 assert.equal(collect([{...base, verified_at: '2026/11/07 00:00'}]).records.length, 0);
});

test('all source types work, reserved fixture domains never pass real mode', () => {
 for (const source_type of ['official_site', 'menu_photo_by_jayt', 'partner_email', 'gov_portal']) assert.equal(collect([{...base, source_type}]).records.length, 1);
 const options = {preview: {...preview, fixtureOnly: false}, units: {...units, fixtureOnly: false}};
 assert.equal(collect([base], options).records.length, 0);
 assert.equal(collect([{...base, source_url: 'https://danang.gov.vn/TEST_ONLY_NOT_A_REAL_SOURCE'}], options).records.length, 1);
});

test('group outliers and conflicting duplicate fields are held without input-order preference', () => {
 const prices = rows.filter(row => row.type === 'venue_price' && row.field === 'price_per_person').slice(0, 4);
 const result = collect(prices.map((row, i) => ({...row, value: i === 3 ? '900000' : '30000'})));
 assert.equal(result.records.length, 3);
 assert.equal(result.held[0].reason, 'PRICE_OUTLIER_VS_GROUP');
 const draft = {...prices[3], value: '1', status: 'draft_agy'};
 assert.equal(collect([...prices.slice(0, 3), draft]).records.length, 3);
 assert.equal(collect([base, {...base, value: '40000'}]).records.length, 0);
 assert.equal(collect([base, {...base, value: '40000'}]).held.length, 2);
 assert.equal(collect([{...base, status: 'draft_agy'}, base]).records.length, 1);
});

test('unit prices require a sourced fresh verified fact and exact registry ID/denomination', () => {
 const result = collect();
 assert.equal(result.conversionUnits.filter(unit => unit.needsPrice === false).length, 3);
 assert.deepEqual(result.opc.needsPrice, ['bus_ride']);
 const row = rows.find(row => row.type === 'unit_price' && row.field === 'coffee_cup');
 for (const patch of [{source_url: ''}, {status: 'draft_agy'}, {verified_at: '2026-08-01T00:00:00Z'}, {unit: 'VND/lunch'}, {field: 'invented'}]) {
  assert.equal(collect([{...row, ...patch}]).conversionUnits.find(unit => unit.id === 'coffee_cup').needsPrice, true);
 }
 const ambiguous = collect([row, {...row, venue_id: 'fixture-cafe-2'}]);
 assert.equal(ambiguous.conversionUnits.find(unit => unit.id === 'coffee_cup').reason, 'AMBIGUOUS_UNIT_PRICE');
 assert.equal(collect([row], {units: {units: []}}).records.length, 0);
});

test('openNow/openLate/closeAt: exact boundaries, overnight, day off, split shifts, timezone rollover', () => {
 const cases = [
  ['before open', week(), '2026-11-08T06:59:59+07:00', false, true, null],
  ['at open', week(), '2026-11-08T07:00:00+07:00', true, true, '2026-11-08T15:00:00.000Z'],
  ['before close', week(), '2026-11-08T21:59:59+07:00', true, true, '2026-11-08T15:00:00.000Z'],
  ['at close', week(), '2026-11-08T22:00:00+07:00', false, true, null],
  ['21 is not after 21', week('07:00', '21:00'), '2026-11-08T20:00:00+07:00', true, false, '2026-11-08T14:00:00.000Z'],
  ['21:01 is late', week('07:00', '21:01'), '2026-11-08T20:00:00+07:00', true, true, '2026-11-08T14:01:00.000Z'],
  ['opens late', week('22:00', '02:00'), '2026-11-08T22:00:00+07:00', true, true, '2026-11-08T19:00:00.000Z'],
  ['overnight carry', week('18:00', '02:00'), '2026-11-09T01:59:59+07:00', true, true, '2026-11-08T19:00:00.000Z'],
  ['overnight close', week('18:00', '02:00'), '2026-11-09T02:00:00+07:00', false, true, null],
  ['UTC date differs', week('18:00', '02:00'), '2026-11-08T18:00:00Z', true, true, '2026-11-08T19:00:00.000Z']
 ];
 const dayOff = week(); dayOff.week[0] = [];
 cases.push(['weekly Sunday off', dayOff, '2026-11-08T12:00:00+07:00', false, false, null]);
 const holiday = {...week('18:00', '02:00'), exceptions: {'2026-11-09': []}};
 cases.push(['holiday blocks carry', holiday, '2026-11-09T01:00:00+07:00', false, false, null],
  ['holiday clips previous night', holiday, '2026-11-08T23:00:00+07:00', true, true, '2026-11-08T17:00:00.000Z']);
 const override = {...week(), exceptions: {'2026-11-08': [['09:00', '20:00']]}};
 cases.push(['holiday special hours', override, '2026-11-08T19:00:00+07:00', true, false, '2026-11-08T13:00:00.000Z']);
 const split = week(); split.week[0] = [['07:00', '12:00'], ['17:00', '23:00']];
 cases.push(['split shift break', split, '2026-11-08T13:00:00+07:00', false, true, null],
  ['split second shift', split, '2026-11-08T18:00:00+07:00', true, true, '2026-11-08T16:00:00.000Z']);
 const joined = week(); joined.week[0] = [['07:00', '12:00'], ['12:00', '22:00']];
 cases.push(['adjacent shifts', joined, '2026-11-08T11:00:00+07:00', true, true, '2026-11-08T15:00:00.000Z']);
 const allDay = week('00:00', '24:00');
 cases.push(['24/7 has no invented close', allDay, '2026-11-08T12:00:00+07:00', true, true, null]);
 const closed = {week: Object.fromEntries(Array.from({length: 7}, (_, day) => [day, []]))};
 cases.push(['all days closed', closed, '2026-11-08T23:00:00+07:00', false, false, null]);
 for (const [name, hours, at, openNow, openLate, closeAt] of cases) assert.deepEqual(evaluateHours(hours, Date.parse(at)),
  {timeZone: 'Asia/Ho_Chi_Minh', openNow, openLate, closeAt}, name);
 assert.equal(cases.length, 19);
});

test('invalid schedules reject rather than guessing missing days or invalid holiday dates', () => {
 for (const hours of [null, {}, {week: {'0': []}}, {week: Array(7).fill([])}, week('24:00', '02:00'), week('12:00', '12:00'), week('9:00', '22:00'),
  {...week(), exceptions: {'2026-02-30': []}}, {...week(), exceptions: []}, {...week(), extra: true}]) {
  assert.equal(validateHours(hours), false, JSON.stringify(hours));
  assert.throws(() => evaluateHours(hours, now), /HOURS_INVALID/);
 }
});

test('missing checklist covers each venue independently; expired hours mean unknown, false wifi is known', () => {
 const result = collect([]);
 assert.equal(result.missing.length, 12);
 assert.ok(result.missing.find(row => row.venue_id === 'fixture-cafe-1').missing.includes('outlets'));
 assert.ok(result.missing.find(row => row.venue_id === 'fixture-cinema-1').missing.includes('cinema_price'));
 assert.equal(result.venues[0].openNow, null);
 const cafe = rows.filter(row => row.venue_id === 'fixture-cafe-1');
 const known = collect(cafe.map(row => row.type === 'cafe_attr' ? {...row, value: 'false'} : row));
 assert.ok(!known.missing.some(row => row.venue_id === 'fixture-cafe-1'));
 assert.equal(collect(cafe.filter(row => row.field !== 'quiet')).missing.find(row => row.venue_id === 'fixture-cafe-1').missing.includes('cafe_attr_min_3'), true);
 assert.equal(collect([base], {preview: undefined}).opc.status, 'MISSING_PREVIEW');
 assert.throws(() => collect([], {preview: {venues: [preview.venues[0], preview.venues[0]]}}), /PREVIEW_IDENTITY_INVALID/);
 assert.throws(() => collect([], {preview: {venues: [{kind: 'cafe'}]}}), /PREVIEW_IDENTITY_INVALID/);
 assert.throws(() => collect([], {units: {units: [{}]}}), /UNITS_INPUT_INVALID/);
});

test('CSV handles Excel BOM, UTF16, delimiters, quotes/newlines; malformed input fails closed', () => {
 const input = [{...base, verified_by: 'Tên có dấu, "đã kiểm"'}];
 assert.deepEqual(parseLedgerCsv(Buffer.from('\uFEFF' + encode(input))), input);
 assert.deepEqual(parseLedgerCsv(Buffer.from('\uFEFF' + encode(input), 'utf16le')), input);
 const semicolon = encode([{...base, verified_by: 'Tên có dấu'}]).replaceAll(',', ';');
 assert.deepEqual(parseLedgerCsv(Buffer.from(semicolon)), [{...base, verified_by: 'Tên có dấu'}]);
 const multiline = [{...base, verified_by: 'Dòng một\nDòng hai'}];
 assert.deepEqual(parseLedgerCsv(Buffer.from(encode(multiline))), multiline);
 for (const csv of ['', COLUMNS.join(',') + ',type\n', COLUMNS.join(',') + '\nonly,one\n', COLUMNS.join(',') + '\n"unclosed', COLUMNS.join(',') + '\n"closed"bad']) assert.throws(() => parseLedgerCsv(Buffer.from(csv)), /CSV_/);
});

test('dry-run SQL executes in memory, quotes evidence safely, and removes old draft/expired facts', () => {
 // Deliberately synthetic path in a local test only, never output as live evidence.
 const row = {...base, source_url: 'https://danang.gov.vn/TEST_ONLY_NOT_A_REAL_SOURCE', verified_by: "O'Brien"};
 const options = {preview: {...preview, fixtureOnly: false}, units: {...units, fixtureOnly: false}};
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(ledgerSql(collect([row], options)));
  const stored = db.prepare('SELECT payload FROM dn_editorial_ledger').get();
  assert.equal(JSON.parse(stored.payload).verified_by, "O'Brien");
  db.exec(ledgerSql(collect([{...row, status: 'draft_agy'}], options)));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM dn_editorial_ledger').get().n, 0);
  db.exec(ledgerSql(collect([row], options)));
  db.exec(ledgerSql(collect([{...row, verified_at: '2026-01-01T00:00:00Z'}], options)));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM dn_editorial_ledger').get().n, 0);
 } finally { db.close(); }
 assert.doesNotMatch(ledgerSql(collect([], {preview: undefined, units: {units: []}})), /DELETE|INSERT|BEGIN/);
});

test('job writes offline artifacts and precise held file locations; fixtures stay held through CLI', async () => {
 const temp = await mkdtemp(new URL('../.tmp-ledger-', import.meta.url));
 try {
  const outputDir = path.join(temp, 'output');
  const result = await runEditorialLedgerJob({ledgerDir: new URL('fixtures/dn-ledger/', root), previewFile: new URL('fixtures/dn-ledger/preview.json', root),
   unitsFile: new URL('fixtures/dn-ledger/units.json', root), outputDir, now});
  assert.equal(result.records.length, 61);
  assert.equal(result.held[0].file, 'ledger.csv');
  assert.equal(result.held[0].row, 63);
  const status = JSON.parse(await readFile(path.join(outputDir, 'opc-status.json'), 'utf8'));
  assert.equal(status.honestyGate, 'PASS');
  assert.equal(status.publication, 'HELD_FIXTURE');
  assert.equal(status.writes, 0);
  assert.doesNotMatch(await readFile(path.join(outputDir, 'd1-dry-run.sql'), 'utf8'), /INSERT|DELETE/);
  for (const name of ['records.json', 'conversion-units.json', 'missing.json']) assert.ok(JSON.parse(await readFile(path.join(outputDir, name), 'utf8')));
  const cli = spawnSync(process.execPath, ['scripts/editorial-ledger-job.mjs', '--dry-run', '--fixture', '--ledger-dir', 'fixtures/dn-ledger',
   '--preview', 'fixtures/dn-ledger/preview.json', '--units', 'fixtures/dn-ledger/units.json', '--now', '2026-11-08T15:00:00Z'], {cwd: fileURLToPath(root), encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).honestyGate, 'PASS');
  const forbidden = spawnSync(process.execPath, ['scripts/editorial-ledger-job.mjs', '-Execute'], {cwd: fileURLToPath(root), encoding: 'utf8'});
  assert.equal(forbidden.status, 1);
  const emptyDir = path.join(temp, 'empty'); await mkdir(emptyDir);
  await writeFile(path.join(emptyDir, 'template.csv'), COLUMNS.join(',') + '\n');
  const missing = await runEditorialLedgerJob({ledgerDir: emptyDir, previewFile: path.join(temp, 'absent.json'), unitsFile: path.join(temp, 'absent-units.json'), now});
  assert.equal(missing.opc.status, 'MISSING_PREVIEW');
  assert.equal(missing.opc.units_status, 'MISSING_UNIT_REGISTRY');
  assert.equal(missing.records.length, 0);
 } finally { await rm(temp, {recursive: true, force: true}); }
});
