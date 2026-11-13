import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {collectEditorialLedger, ledgerSql, previewVenues} from '../lib/editorial-ledger.mjs';

const now = Date.parse('2026-11-08T00:00:00Z');
const preview = {fixtureOnly: true, venues: [{id: 'cafe', kind: 'cafe'}]};
const row = {venue_id: 'cafe', type: 'venue_price', field: 'price_per_person', unit: 'VND/person', value: '1000', status: 'verified', source_url: 'https://menu.example.test/item', source_type: 'official_site', verified_by: 'JayT', verified_at: '2026-11-01T00:00:00Z'};
const collect = (rows, options = {}) => collectEditorialLedger(rows, {preview, now, ...options});
const reason = (patch, options) => collect([{...row, ...patch}], options).held[0]?.reason;

test('giá: trong khoảng -> xuất số; ngoài khoảng và dữ liệu hỏng -> giữ lại', () => {
 for (const value of ['1000', '2000000']) assert.equal(collect([{...row, value}]).records[0].value, Number(value));
 for (const value of ['999', '2000001', '9007199254740992']) assert.equal(reason({value}), 'PRICE_OUTSIDE_GROUP_RANGE');
 for (const value of ['', '-1', '1.5', null]) assert.equal(reason({value}), 'PRICE_INVALID');
});

test('nguồn: fixture hợp lệ -> nhận; thiếu hoặc URL hỏng -> giữ lại', () => {
 assert.equal(collect([row]).records[0].source_url, row.source_url);
 for (const source_url of ['', 'http://menu.example.test/x', 'https://user:pass@menu.example.test/x', 'https://menu.example.test/x#frag', 'https://127.0.0.1/x']) assert.equal(reason({source_url}), 'SOURCE_URL_REQUIRED_OR_INVALID');
 assert.equal(reason({}, {preview: {...preview, fixtureOnly: false}}), 'SOURCE_URL_REQUIRED_OR_INVALID');
});

test('hạn: trước ranh giới -> nhận; đúng và sau ranh giới -> hết hạn', () => {
 const expiry = Date.parse(row.verified_at) + 30 * 86400000;
 assert.equal(collect([row], {now: expiry - 1}).records[0].expires_at, new Date(expiry).toISOString());
 for (const time of [expiry, expiry + 1]) assert.equal(reason({}, {now: time}), 'EXPIRED');
 assert.equal(reason({verified_at: ''}), 'TIME_INVALID');
});

test('đầu vào: rỗng, hỏng và nhiều dòng lỗi -> kết quả rõ ràng', () => {
 assert.deepEqual(previewVenues({}), []);
 assert.throws(() => previewVenues({venues: [preview.venues[0], preview.venues[0]]}), /PREVIEW_IDENTITY_INVALID/);
 assert.throws(() => collect(null), /LEDGER_INPUT_INVALID/);
 assert.throws(() => collect([], {now: NaN}), /LEDGER_INPUT_INVALID/);
 assert.throws(() => collect([], {units: {units: [{id: 'x'}, {id: 'x'}]}}), /UNITS_INPUT_INVALID/);
 const empty = collect([]);
 assert.deepEqual(empty.records, []);
 assert.equal(empty.opc.honestyGate, 'PASS');
 const bad = Array.from({length: 2000}, () => ({...row, source_url: ''}));
 const result = collect([...bad, row]);
 assert.equal(result.held.length, bad.length);
 assert.equal(result.records[0].value, 1000);
 assert.equal(result.writes, 0);
 assert.doesNotMatch(ledgerSql(result), /INSERT|DELETE|BEGIN/);
});

test('trùng khóa: hai bản xác minh -> giữ cả hai; bản nháp không chặn bản thật', () => {
 const duplicate = collect([row, {...row, value: '2000'}]);
 assert.deepEqual(duplicate.records, []);
 assert.deepEqual(duplicate.held.map(item => item.reason), ['DUPLICATE_VERIFIED_FIELD', 'DUPLICATE_VERIFIED_FIELD']);
 const mixed = collect([row, {...row, status: 'draft_agy'}]);
 assert.equal(mixed.records[0].value, 1000);
 assert.equal(mixed.held[0].reason, 'DRAFT_NOT_PUBLISHABLE');
});

test('đơn vị: giá có đăng ký -> xuất giá; thiếu hoặc sai đơn vị -> giữ lại', () => {
 const units = {units: [{id: 'kg'}]};
 const unitRow = {...row, type: 'unit_price', field: 'kg', unit: 'VND/kg', value: '12000'};
 const accepted = collect([unitRow], {units});
 assert.equal(accepted.conversionUnits[0].price_vnd, 12000);
 assert.equal(accepted.conversionUnits[0].needsPrice, false);
 for (const invalid of [{...unitRow, field: 'litre', unit: 'VND/litre'}, {...unitRow, unit: 'VND/litre'}]) {
  const result = collect([invalid], {units});
  assert.equal(result.held[0].reason, 'UNIT_NOT_IN_REGISTRY');
  assert.equal(result.conversionUnits[0].reason, 'SOURCED_UNIT_PRICE_MISSING');
 }
 assert.equal(collect([], {units}).conversionUnits[0].needsPrice, true);
});

test('giá ngoại lệ: đúng năm lần -> nhận; vượt ngưỡng với ba giá đối chiếu -> giữ lại', () => {
 const venues = ['a', 'b', 'c', 'd'].map(id => ({id, kind: 'cafe'}));
 const options = {preview: {fixtureOnly: true, venues}};
 const rows = venues.map((venue, i) => ({...row, venue_id: venue.id, value: i === 3 ? '5000' : '1000'}));
 assert.equal(collect(rows, options).records.find(item => item.venue_id === 'd').value, 5000);
 const result = collect([...rows.slice(0, 3), {...rows[3], value: '5001'}], options);
 assert.equal(result.held.find(item => item.venue_id === 'd').reason, 'PRICE_OUTLIER_VS_GROUP');
 assert.equal(collect([rows[0], rows[1], {...rows[3], value: '5001'}], options).records.length, 3);
});

test('SQL: nguồn thật hợp lệ -> ghi an toàn; thiếu preview hoặc fixture -> không ghi', () => {
 const realPreview = {venues: preview.venues};
 const result = collect([{...row, source_url: 'https://danang.gov.vn/menu', verified_by: "O'Brien"}], {preview: realPreview});
 assert.equal(result.publication, 'READY_OFFLINE');
 assert.match(ledgerSql(result), /O''Brien/);
 assert.match(ledgerSql(result), /INSERT INTO dn_editorial_ledger/);
 assert.doesNotMatch(ledgerSql(collect([row])), /INSERT|DELETE|BEGIN/);
 assert.doesNotMatch(ledgerSql(collect([], {preview: {venues: []}})), /INSERT|DELETE|BEGIN/);
});

async function mutant(before, after) {
 const url = new URL('../lib/editorial-ledger.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2, 'điều kiện đột biến phải tồn tại đúng một lần');
 source = source.replace(before, after).replaceAll("from './", `from '${new URL('../lib/', import.meta.url).href}`);
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

test('đột biến: bỏ ranh giới giá tối thiểu -> phép kiểm phải thất bại', async () => {
 const changed = await mutant('price < min || price > max', 'price < 0 || price > max');
 const check = fn => assert.equal(fn([{...row, value: '999'}], {preview, now}).held[0]?.reason, 'PRICE_OUTSIDE_GROUP_RANGE');
 check(collectEditorialLedger);
 assert.throws(() => check(changed.collectEditorialLedger), assert.AssertionError);
});

test('đột biến: cho phép hết hạn đúng thời điểm -> phép kiểm phải thất bại', async () => {
 const changed = await mutant('if (expires <= now)', 'if (expires < now)');
 const expiry = Date.parse(row.verified_at) + 30 * 86400000;
 const check = fn => assert.equal(fn([row], {preview, now: expiry}).held[0]?.reason, 'EXPIRED');
 check(collectEditorialLedger);
 assert.throws(() => check(changed.collectEditorialLedger), assert.AssertionError);
});
