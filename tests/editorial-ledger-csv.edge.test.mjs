import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {COLUMNS, parseLedgerCsv} from '../lib/editorial-ledger-csv.mjs';

const bytes = text => Buffer.from(text, 'utf8');
const header = COLUMNS.join(',');
const row = value => [value, ...COLUMNS.slice(1).map(() => '')].join(',');
const parse = text => parseLedgerCsv(bytes(text));

test('CSV: header hợp lệ và giá trị biên -> giữ nguyên chuỗi', () => {
 const values = ['0', '-1', '999999999999999999999999999999', ''];
 const rows = parse(`${header}\n${values.map(row).join('\n')}`);
 assert.deepEqual(rows.map(item => item.type), values);
 assert.equal(rows[0].venue_id, '');
});

test('CSV: header không có dòng dữ liệu -> mảng rỗng', () => {
 assert.deepEqual(parse(header), []);
});

test('CSV: byte rỗng và kiểu đầu vào sai -> báo lỗi', () => {
 assert.throws(() => parse(''), /CSV_HEADER_INVALID/);
 for (const input of [null, 0, -1, Number.MAX_VALUE, 'csv']) {
  assert.throws(() => parseLedgerCsv(input), TypeError);
 }
});

test('CSV: header thiếu hoặc trùng cột -> báo lỗi', () => {
 assert.throws(() => parse(COLUMNS.slice(1).join(',')), /CSV_HEADER_INVALID/);
 assert.throws(() => parse([...COLUMNS.slice(0, -1), COLUMNS[0]].join(',')), /CSV_HEADER_INVALID/);
});

test('CSV: dòng thiếu hoặc thừa cột -> báo đúng dòng', () => {
 assert.throws(() => parse(`${header}\nx`), /CSV_WIDTH_INVALID_ROW_2/);
 assert.throws(() => parse(`${header}\n${row('ok')}\n${row('x')},extra`), /CSV_WIDTH_INVALID_ROW_3/);
});

test('CSV: dấu phân cách, dấu nháy và tiếng Việt -> giải mã đúng', () => {
 const csv = `${COLUMNS.join(';')}\r\n"Đà Nẵng; ""mới""";${COLUMNS.slice(1).map(() => '').join(';')}`;
 assert.equal(parse(csv)[0].type, 'Đà Nẵng; "mới"');
});

test('CSV: dấu nháy sai hoặc byte null -> báo lỗi', () => {
 assert.throws(() => parse(`${header}\n"unfinished`), /CSV_QUOTING_INVALID/);
 assert.throws(() => parse(`${header}\n"closed"x`), /CSV_QUOTING_INVALID/);
 assert.throws(() => parse(`${header}\n\0`), /CSV_ENCODING_INVALID/);
});

test('CSV: đột biến điều kiện độ rộng -> kiểm thử bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/editorial-ledger-csv.mjs', import.meta.url), 'utf8');
 const original = 'row.length !== header.length';
 assert.ok(source.includes(original));
 const mutant = source.replace(original, 'row.length === header.length');
 const {parseLedgerCsv: mutated} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 const checkWidth = fn => assert.throws(() => fn(bytes(`${header}\nx`)), /CSV_WIDTH_INVALID_ROW_2/);
 checkWidth(parseLedgerCsv);
 assert.throws(() => checkWidth(mutated), assert.AssertionError);
});

test('CSV: UTF-16LE có BOM và cột tùy chọn -> đọc đúng giá trị', () => {
 const csv = '\uFEFFname;value\r\nĐà Nẵng;0';
 assert.deepEqual(parseLedgerCsv(Buffer.from(csv, 'utf16le'), {columns: ['name', 'value']}), [{name: 'Đà Nẵng', value: '0'}]);
});

test('CSV: UTF-8 không hợp lệ -> từ chối giải mã', () => {
 assert.throws(() => parseLedgerCsv(Uint8Array.from([0xff])), TypeError);
});
