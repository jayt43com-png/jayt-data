import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, stat, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildCinemaShowtimeFreshness as build, runCinemaShowtimeFreshness as run} from '../scripts/cinema-showtime-freshness.mjs';

const now = '2026-11-19T23:59:59+07:00';
const poster = 'https://cinema.example.invalid/poster.jpg';
const row = (extra = {}) => ({cinema_id: 'cgv', cinema_name: 'CGV Đà Nẵng', title: 'Phim, Việt',
 showtimes: ['2026-11-20T00:00:00+07:00'], ticket_price_vnd: 65000, source: 'fixture',
 observed_at: '2026-11-19T10:00:00Z', poster_url: poster, ...extra});
const ledger = {records: [{source_url: poster, status: 'ACTIVE', aiGenerated: false}]};
const report = (rows, options = {}) => build(rows, {now, ledger, ...options});

test('suất còn hiệu lực: tương lai và đúng giờ -> giữ số suất, không đếm quá giờ', () => {
 const result = report([row({showtimes: [now, '2026-11-20T00:00:00+07:00']})]);
 assert.equal(result.totals.upcoming_showtimes, 2);
 assert.equal(result.totals.elapsed_showtimes, 0);
 assert.equal(result.totals.missing_showtime, 0);
 assert.equal(result.totals.missing_ticket_price, 0);
 assert.equal(result.totals.missing_source, 0);
 assert.equal(result.totals.missing_observed_at, 0);
 assert.equal(result.totals.poster_without_active_ledger, 0);
});

test('suất vừa qua: trước một mili giây -> đếm quá giờ theo từng chi nhánh', () => {
 const result = report([row({showtimes: ['2026-11-19T23:59:58.999+07:00']}), row({cinema_name: 'CGV khác'})]);
 assert.equal(result.totals.cinemas, 2);
 assert.equal(result.totals.elapsed_showtimes, 1);
 assert.equal(result.totals.cinemas_with_elapsed_showtimes, 1);
 assert.equal(result.cinemas.find(row => row.cinema_name === 'CGV Đà Nẵng').elapsed_showtimes, 1);
});

test('qua nửa đêm: HH:mm cần ngày thật -> không gán ngày hôm nay', () => {
 const rows = [row({show_date: '2026-11-19', showtimes: '23:59|00:01'}),
  row({show_date: '2026-11-20', showtimes: '00:00'})];
 const result = report(rows, {now: '2026-11-19T17:00:00Z'});
 assert.equal(result.today_vn, '2026-11-20');
 assert.equal(result.totals.elapsed_showtimes, 2);
 assert.equal(result.totals.upcoming_showtimes, 1);
 assert.deepEqual(report(rows, {now: new Date('2026-11-20T00:00:00+07:00')}), result);
});

test('thiếu giờ: rỗng, sai lịch, không múi giờ, giờ đơn thiếu ngày -> đếm thiếu', () => {
 for (const showtimes of [undefined, [], '', [null], ['2026-02-30T20:00:00Z'], ['2026-11-19T25:00:00Z'],
  ['2026-11-19T23:59:59'], ['00:00']]) {
  const result = report([row({showtimes})]);
  assert.equal(result.totals.missing_showtime, 1, JSON.stringify(showtimes));
  assert.equal(result.totals.upcoming_showtimes, 0);
  assert.equal(result.totals.elapsed_showtimes, 0);
 }
 assert.equal(report([row({show_date: '2026-02-30', showtimes: '18:00|19:00'})]).totals.missing_showtime, 2);
});

test('giá vé: thiếu, không hữu hạn, âm và bằng 0 -> đếm thiếu; giá dương -> đủ', () => {
 for (const ticket_price_vnd of [undefined, null, 0, -1, '65000', NaN, Infinity]) {
  assert.equal(report([row({ticket_price_vnd})]).totals.missing_ticket_price, 1);
 }
 for (const ticket_price_vnd of [1, 65000]) assert.equal(report([row({ticket_price_vnd})]).totals.missing_ticket_price, 0);
});

test('nguồn và ngày lấy: thiếu từng trường, ngày sai hoặc tương lai -> đếm riêng', () => {
 assert.equal(report([row({source: undefined})]).totals.missing_source, 1);
 assert.equal(report([row({source: '', source_url: 'fixture'})]).totals.missing_source, 0);
 for (const observed_at of [undefined, '', 'bad', '2026-02-30T00:00:00Z', '2026-11-20T00:00:00+07:00']) {
  assert.equal(report([row({observed_at})]).totals.missing_observed_at, 1);
 }
 assert.equal(report([row({observed_at: now})]).totals.missing_observed_at, 0);
 assert.equal(report([row({observed_at: undefined, verified_at: now})]).totals.missing_observed_at, 0);
 assert.equal(report([row({observed_at: '', verified_at: now})]).totals.missing_observed_at, 1);
});

test('poster: REMOVED, thiếu, khác URL, ảnh AI hoặc ledger rỗng -> đếm không ACTIVE', () => {
 for (const records of [[], [{source_url: poster, status: 'REMOVED'}], [{source_url: poster, status: 'MISSING'}],
  [{source_url: poster + '?other', status: 'ACTIVE'}], [{source_url: poster, status: 'ACTIVE', aiGenerated: true}],
  [...ledger.records, {source_url: poster, status: 'REMOVED'}], [{source_url: poster, status: 'REMOVED'}, ...ledger.records]]) {
  assert.equal(report([row()], {ledger: {records}}).totals.poster_without_active_ledger, 1);
 }
 assert.equal(report([row({poster_url: undefined})]).totals.poster_without_active_ledger, 1);
 assert.equal(report([row()], {ledger: {images: [{url: poster, status: 'ACTIVE'}]}}).totals.poster_without_active_ledger, 0);
});

test('rạp không có suất: danh mục thật và mảng rỗng -> giữ rạp, không bịa suất', () => {
 const cinemas = [{id: 'osm-1', name: 'CGV Đà Nẵng'}, {id: 'osm-2', name: 'Rạp khác'}];
 const result = report([row()], {cinemas});
 assert.equal(result.totals.cinemas, cinemas.length);
 assert.equal(result.totals.cinemas_without_showtimes, 1);
 assert.equal(result.cinemas.find(row => row.cinema_id === 'osm-1').upcoming_showtimes, 1);
 assert.equal(report([], {cinemas}).totals.cinemas_without_showtimes, cinemas.length);
 assert.equal(report([row({showtimes: []})]).totals.cinemas_without_showtimes, 1);
 assert.equal(report([]).totals.cinemas, 0);
});

test('biên tải: tất cả hàng lỗi và hàng đúng cuối -> đếm đủ, không sửa đầu vào', () => {
 const bad = Array.from({length: 2000}, () => row({showtimes: [null], ticket_price_vnd: 0, source: '', observed_at: '', poster_url: ''}));
 const rows = [...bad, row()], before = structuredClone(rows), result = report(rows);
 for (const field of ['missing_showtime', 'missing_ticket_price', 'missing_source', 'missing_observed_at', 'poster_without_active_ledger']) {
  assert.equal(result.totals[field], bad.length);
 }
 assert.equal(result.totals.upcoming_showtimes, 1);
 assert.equal(report(bad).totals.missing_showtime, bad.length);
 assert.deepEqual(rows, before);
});

test('đầu vào: cấu trúc sai, rạp thiếu danh tính hoặc đồng hồ sai -> báo lỗi', () => {
 for (const input of [null, {}, 'rows']) assert.throws(() => report(input), /CINEMA_INPUT_INVALID/);
 for (const value of ['bad', '2026-11-19T00:00:00', NaN, new Date(NaN)]) assert.throws(() => report([], {now: value}), /CINEMA_CLOCK_INVALID/);
 assert.throws(() => report([null]), /CINEMA_IDENTITY_INVALID/);
 assert.throws(() => report([], {cinemas: [{}]}), /CINEMA_IDENTITY_INVALID/);
 assert.throws(() => report([], {ledger: {}}), /CINEMA_LEDGER_INVALID/);
});

async function files(t) {
 const dir = await mkdtemp(join(tmpdir(), 'cinema-freshness-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const options = {input: join(dir, 'sessions.json'), venues: join(dir, 'venues.json'), ledger: join(dir, 'ledger.json'), output: join(dir, 'out.json'), now};
 for (const [file, data] of [[options.input, {records: [row()]}], [options.venues, {cinemas: []}], [options.ledger, ledger]]) {
  await writeFile(file, JSON.stringify(data));
 }
 return options;
}

test('chạy độc lập: hai lần cùng phân loại -> giữ byte và mtime; qua giờ -> đổi', async t => {
 const options = await files(t), first = await run(options);
 const bytes = await readFile(options.output, 'utf8'), before = await stat(options.output, {bigint: true});
 assert.equal(first.changed, true);
 assert.equal((await run({...options, now: '2026-11-19T23:59:59.500+07:00'})).changed, false);
 assert.equal(await readFile(options.output, 'utf8'), bytes);
 assert.equal((await stat(options.output, {bigint: true})).mtimeNs, before.mtimeNs);
 const result = await run({...options, now: '2026-11-20T00:00:00.001+07:00'});
 assert.equal(result.changed, true);
 assert.equal(result.report.totals.elapsed_showtimes, 1);
 assert.equal(await readFile(options.input, 'utf8'), JSON.stringify({records: [row()]}));
});

test('tệp thiếu: ghi rõ đầu vào thiếu; JSON hỏng hoặc ghi đè nguồn -> lỗi giữ bản trước', async t => {
 const options = await files(t);
 await rm(options.input); await rm(options.ledger);
 const result = await run(options);
 assert.deepEqual(result.report.missing_inputs, [options.input, options.ledger]);
 const before = await readFile(options.output, 'utf8');
 await writeFile(options.input, '{');
 await assert.rejects(run(options), SyntaxError);
 assert.equal(await readFile(options.output, 'utf8'), before);
 for (const output of [options.input, options.venues, options.ledger]) await assert.rejects(run({...options, output}), /CINEMA_OUTPUT_OVERWRITES_INPUT/);
});

test('CLI: đường dẫn thử -> đếm đúng, lần hai không đổi; tham số sai -> thoát 1', async t => {
 const options = await files(t), script = resolve('scripts/cinema-showtime-freshness.mjs');
 const args = Object.entries(options).flatMap(([key, value]) => ['--' + key, value]);
 for (const changed of [true, false]) {
  const result = spawnSync(process.execPath, [script, ...args], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).changed, changed);
  assert.equal(JSON.parse(result.stdout).upcoming_showtimes, 1);
 }
 for (const args of [['--unknown', 'value'], ['--now'], ['--now', now, '--now', now], ['--now', 'bad']]) {
  const result = spawnSync(process.execPath, [script, ...args], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.notEqual(result.stderr.trim(), '');
 }
});
