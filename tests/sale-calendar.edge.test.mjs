import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SALE_COLUMNS, rollingJourney, refreshSaleCalendar, upcomingVerifiedSale, parseSaleCsv, importAccessTrade, importAccessTradeCsv, buildSaleCalendar} from '../lib/sale-calendar.mjs';

const now = Date.parse('2026-11-10T17:00:00Z');
const start = new Date(now + 3600000).toISOString();
const end = new Date(now + 7200000).toISOString();
const event = {id: 'sale', platform: 'shopee', event: '11.11', title: '11.11'};
const proof = {platform: 'shopee', event: '11.11', start, end, source_url: 'https://shopee.vn/fixture', verified_at: new Date(now).toISOString()};
const calendar = () => buildSaleCalendar({events: [event], editorial: [proof]}, {now});
const map = Object.fromEntries(SALE_COLUMNS.map(k => [k, k]));
const csv = Buffer.from(SALE_COLUMNS.join(',') + '\n' + SALE_COLUMNS.map(k => proof[k]).join(',') + '\n');

test('rollingJourney: sự kiện hợp lệ và ranh giới giờ -> hành động đúng', () => {
 const rows = calendar().studio.events;
 assert.equal(rollingJourney(rows, {now})[0].action, 'ADD_TO_CART');
 assert.equal(rollingJourney(rows, {now: Date.parse(start)})[0].action, 'CHECK_PRICE');
 assert.equal(rollingJourney([], {now: 0})[0].action, 'REVIEW_SAVED');
 assert.equal(rollingJourney([], {now: -1})[0].action, 'REVIEW_SAVED');
});
test('rollingJourney: đầu vào sai -> từ chối', () => {
 assert.throws(() => rollingJourney(null, {now}));
 assert.throws(() => rollingJourney([], {now: Infinity}), /SALE_INPUT_INVALID/);
 assert.throws(() => rollingJourney([], {now: 1e20}));
});
test('refreshSaleCalendar: dựng lại và hết hạn -> giữ rồi loại sự kiện', () => {
 assert.equal(refreshSaleCalendar(calendar(), {now}).studio.events[0].id, 'sale');
 assert.deepEqual(refreshSaleCalendar(calendar(), {now: Date.parse(end)}).studio.events, []);
});
test('refreshSaleCalendar: lịch sai -> từ chối', () => {
 for (const value of [null, 0, -1, 1e20, {}]) assert.throws(() => refreshSaleCalendar(value, {now}));
 assert.throws(() => refreshSaleCalendar(calendar(), {now: Infinity}));
});
test('upcomingVerifiedSale: đúng sàn và ranh giới -> chọn sự kiện', () => {
 assert.equal(upcomingVerifiedSale(calendar(), 'shopee', {now}).id, 'sale');
 assert.equal(upcomingVerifiedSale(calendar(), 'shopee', {now: Date.parse(start)}), null);
 assert.equal(upcomingVerifiedSale(null, 'shopee', {now: 0}), null);
 assert.equal(upcomingVerifiedSale(calendar(), 'tiki', {now}), null);
});
test('upcomingVerifiedSale: dữ liệu sai -> không chọn hoặc báo lỗi', () => {
 assert.equal(upcomingVerifiedSale(calendar(), null, {now}), null);
 assert.equal(upcomingVerifiedSale(calendar(), -1, {now}), null);
 assert.throws(() => upcomingVerifiedSale({}, 'shopee', {now}));
 assert.throws(() => upcomingVerifiedSale(calendar(), 'shopee', {now: 1e20}));
});
test('parseSaleCsv: hàng hợp lệ và rỗng -> đọc đúng', () => {
 assert.equal(parseSaleCsv(csv)[0].event, '11.11');
 assert.deepEqual(parseSaleCsv(Buffer.from(SALE_COLUMNS.join(',') + '\n')), []);
});
test('parseSaleCsv: dữ liệu sai -> từ chối', () => {
 for (const value of [null, 0, -1, 1e20, Buffer.from(''), Buffer.from('wrong,header\na,b\n')]) assert.throws(() => parseSaleCsv(value));
 assert.throws(() => parseSaleCsv(Buffer.from(SALE_COLUMNS.join(',') + ',fixtureOnly\n' + SALE_COLUMNS.map(k => proof[k]).join(',') + ',yes\n')), /SALE_FIXTURE_FLAG_INVALID/);
});
test('importAccessTrade: ánh xạ rõ và mảng rỗng -> chuyển đúng', () => {
 assert.equal(importAccessTrade({data: [proof], fieldMap: map, fixtureOnly: true})[0].fixtureOnly, true);
 assert.deepEqual(importAccessTrade({data: [], fieldMap: map}), []);
});
test('importAccessTrade: ánh xạ hoặc dữ liệu sai -> từ chối', () => {
 for (const data of [null, 0, -1, 1e20, '']) assert.throws(() => importAccessTrade({data, fieldMap: map}), /MAPPING_REQUIRED/);
 assert.throws(() => importAccessTrade({data: [], fieldMap: {...map, end: 'start'}}), /MAPPING_REQUIRED/);
 assert.throws(() => importAccessTrade({data: [], fieldMap: {}}), /MAPPING_REQUIRED/);
});
test('importAccessTradeCsv: ánh xạ đúng và rỗng -> chuyển đúng', () => {
 assert.equal(importAccessTradeCsv(csv, {fieldMap: map})[0].source_type, 'accesstrade');
 assert.deepEqual(importAccessTradeCsv(Buffer.from(SALE_COLUMNS.join(',') + '\n'), {fieldMap: map}), []);
});
test('importAccessTradeCsv: dữ liệu hoặc ánh xạ sai -> từ chối', () => {
 for (const value of [null, 0, -1, 1e20, Buffer.from('')]) assert.throws(() => importAccessTradeCsv(value, {fieldMap: map}));
 assert.throws(() => importAccessTradeCsv(csv, {fieldMap: {}}), /MAPPING_REQUIRED/);
 assert.throws(() => importAccessTradeCsv(Buffer.from('bad,header\na,b'), {fieldMap: map}), /CSV_HEADER_INVALID/);
});

// Mutants live only in data URLs; relative imports still point to the real dependencies.
const source = await readFile(new URL('../lib/sale-calendar.mjs', import.meta.url), 'utf8');
async function mutant(before, after) {
 assert.ok(source.includes(before));
 const code = source.replace(before, after).replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, new URL('../lib/sale-calendar.mjs', import.meta.url)).href}'`);
 return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}
const mutations = [
 ['rollingJourney', "row.status === 'verified'", "row.status !== 'verified'", m => assert.equal(m.rollingJourney(calendar().studio.events, {now})[0].action, 'ADD_TO_CART')],
 ['refreshSaleCalendar', "row.status === 'verified').map(row => row.evidence)", "row.status !== 'verified').map(row => row.evidence)", m => assert.equal(m.refreshSaleCalendar(calendar(), {now}).studio.events[0]?.id, 'sale')],
 ['upcomingVerifiedSale', 'sourceTime(row.start) > now && sourceTime(row.start) - now <= 72 * HOUR', 'sourceTime(row.start) < now && sourceTime(row.start) - now <= 72 * HOUR', m => assert.equal(m.upcomingVerifiedSale(calendar(), 'shopee', {now})?.id, 'sale')],
 ['parseSaleCsv', "row.fixtureOnly === 'true'", "row.fixtureOnly === 'false'", m => assert.equal(m.parseSaleCsv(Buffer.from(SALE_COLUMNS.join(',') + ',fixtureOnly\n' + SALE_COLUMNS.map(k => proof[k]).join(',') + ',true\n'))[0].fixtureOnly, true)],
 ['importAccessTrade', "source_type: 'accesstrade', fixtureOnly: fixtureOnly === true", "source_type: 'accesstrade', fixtureOnly: fixtureOnly === false", m => assert.equal(m.importAccessTrade({data: [proof], fieldMap: map, fixtureOnly: true})[0].fixtureOnly, true)],
 ['importAccessTradeCsv', 'const data = parseLedgerCsv(bytes, {columns: Object.values(fieldMap)});', 'const data = [];', m => assert.equal(m.importAccessTradeCsv(csv, {fieldMap: map})[0]?.event, '11.11')]
];
for (const [name, before, after, verify] of mutations) test(`${name}: đột biến điều kiện -> test phát hiện`, async () => {
 const changed = await mutant(before, after);
 assert.throws(() => verify(changed), assert.AssertionError);
});
