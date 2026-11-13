import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {previewVenues, collectEditorialLedger, ledgerSql} from '../lib/editorial-ledger.mjs';

const now = Date.parse('2026-11-08T00:00:00Z');
const preview = {venues: [{id: 'cafe', kind: 'cafe'}]};
const row = {venue_id: 'cafe', type: 'venue_price', field: 'price_per_person', unit: 'VND/person', value: '1000', status: 'verified', source_url: 'https://danang.gov.vn/menu', source_type: 'official_site', verified_by: "O'Brien", verified_at: '2026-11-01T00:00:00Z'};
const collect = (rows, options = {}) => collectEditorialLedger(rows, {preview, now, ...options});

async function mutant(before, after) {
 const url = new URL('../lib/editorial-ledger.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2);
 source = source.replace(before, after).replaceAll("from './", `from '${new URL('../lib/', import.meta.url).href}`);
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

test('preview: rỗng và null -> danh sách rỗng', () => {
 for (const value of [null, {}, {venues: []}, {venues: 0}]) assert.deepEqual(previewVenues(value), []);
 assert.deepEqual(previewVenues(preview), preview.venues);
});

test('preview: danh tính sai và giới hạn độ dài -> từ chối', () => {
 for (const venue of [null, {id: '', kind: 'cafe'}, {id: -1, kind: 'cafe'}, {id: 'a'.repeat(101), kind: 'cafe'}, {id: 'a', kind: 'unknown'}]) {
  assert.throws(() => previewVenues({venues: [venue]}), /PREVIEW_IDENTITY_INVALID/);
 }
 assert.equal(previewVenues({venues: [{id: 'a'.repeat(100), kind: 'cafe'}]})[0].id.length, 100);
 assert.throws(() => previewVenues({venues: [preview.venues[0], preview.venues[0]]}), /PREVIEW_IDENTITY_INVALID/);
});

test('ledger: giá biên và sai -> nhận hoặc giữ đúng lý do', () => {
 for (const value of ['1000', '2000000']) assert.equal(collect([{...row, value}]).records[0].value, Number(value));
 for (const value of ['0', '999', '2000001', '9007199254740992']) assert.equal(collect([{...row, value}]).held[0].reason, 'PRICE_OUTSIDE_GROUP_RANGE');
 for (const value of [null, '', '-1']) assert.equal(collect([{...row, value}]).held[0].reason, 'PRICE_INVALID');
});

test('ledger: đầu vào rỗng, sai và thời gian biên -> kết quả hoặc lỗi', () => {
 assert.deepEqual(collect([]).records, []);
 for (const rows of [null, 0, {}]) assert.throws(() => collect(rows), /LEDGER_INPUT_INVALID/);
 for (const time of [NaN, Infinity]) assert.throws(() => collect([], {now: time}), /LEDGER_INPUT_INVALID/);
 for (const time of [0, -1]) assert.equal(collect([], {now: time}).prepared_at, new Date(time).toISOString());
 assert.throws(() => collect([], {now: Number.MAX_VALUE}), RangeError);
 assert.throws(() => collect([], {units: null}), /UNITS_INPUT_INVALID/);
});

test('SQL: danh sách rỗng và dữ liệu hợp lệ -> giao dịch và thoát dấu nháy', () => {
 const empty = ledgerSql(collect([]));
 assert.match(empty, /BEGIN;/);
 assert.doesNotMatch(empty, /INSERT INTO/);
 const sql = ledgerSql(collect([row]));
 assert.match(sql, /INSERT INTO dn_editorial_ledger/);
 assert.match(sql, /O''Brien/);
 assert.match(sql, /COMMIT;/);
});

test('SQL: fixture, thiếu preview và đầu vào sai -> không xuất dữ liệu hoặc báo lỗi', () => {
 for (const result of [collect([row], {fixtureOnly: true}), collect([], {preview: null})]) assert.doesNotMatch(ledgerSql(result), /BEGIN;|DELETE FROM|INSERT INTO/);
 for (const input of [null, {}, {fixtureOnly: false, opc: {status: 'READY'}, records: null}]) assert.throws(() => ledgerSql(input), TypeError);
});

test('đột biến preview: bỏ kiểm trùng -> phép kiểm bắt lỗi', async () => {
 const changed = await mutant('|| ids.has(venue.id)', '|| false');
 const check = fn => assert.throws(() => fn({venues: [preview.venues[0], preview.venues[0]]}), /PREVIEW_IDENTITY_INVALID/);
 check(previewVenues);
 assert.throws(() => check(changed.previewVenues), assert.AssertionError);
});

test('đột biến ledger: nới giá tối thiểu -> phép kiểm bắt lỗi', async () => {
 const changed = await mutant('price < min || price > max', 'price < 0 || price > max');
 const check = fn => assert.equal(fn([{...row, value: '999'}], {preview, now}).held[0]?.reason, 'PRICE_OUTSIDE_GROUP_RANGE');
 check(collectEditorialLedger);
 assert.throws(() => check(changed.collectEditorialLedger), assert.AssertionError);
});

test('đột biến SQL: bỏ chặn fixture -> phép kiểm bắt lỗi', async () => {
 const changed = await mutant('if (result.fixtureOnly) return header', 'if (false) return header');
 const result = collect([row], {fixtureOnly: true});
 const check = fn => assert.doesNotMatch(fn(result), /BEGIN;|DELETE FROM|INSERT INTO/);
 check(ledgerSql);
 assert.throws(() => check(changed.ledgerSql), assert.AssertionError);
});
