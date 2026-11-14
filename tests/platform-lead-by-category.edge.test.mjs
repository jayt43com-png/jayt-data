import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {leadWeek, platformLeadByCategory, currentPlatformLeads} from '../lib/platform-lead-by-category.mjs';
import {categoryRows, now} from './fixtures/V2-322/catalog.mjs';

const hour = 3600000;
const rows = () => categoryRows('edge', 5).filter(row => ['tiki', 'shopee'].includes(row.platform));
const build = input => platformLeadByCategory(input, {now, allowFixtures: true});
const entry = changes => ({platform: 'tiki', pairs: 5, median_gap_vnd: 1, as_of: new Date(now).toISOString(), ...changes});
async function mutant(before, after) {
 const file = new URL('../lib/platform-lead-by-category.mjs', import.meta.url);
 const source = await readFile(file, 'utf8');
 assert.ok(source.includes(before));
 const copy = source.replace(before, after).replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, file).href}'`);
 return import('data:text/javascript;base64,' + Buffer.from(copy).toString('base64'));
}

test('leadWeek: ranh giới tuần Việt Nam -> đúng thứ hai', () => {
 const monday = Date.parse('2026-11-15T17:00:00Z');
 assert.equal(leadWeek(monday - 1), '2026-11-09');
 assert.equal(leadWeek(monday), '2026-11-16');
 assert.equal(leadWeek(0), '1969-12-29');
 assert.equal(leadWeek(null), '1969-12-29');
 assert.equal(leadWeek(-1), '1969-12-29');
 assert.match(leadWeek(8640000000000000 - 7 * hour), /^\+275760-/);
});
test('leadWeek: đầu vào sai -> báo lỗi ngày', () => {
 for (const value of ['', 'không phải ngày', undefined, Infinity, 8640000000000000])
  assert.throws(() => leadWeek(value), RangeError);
});
test('leadWeek: đổi múi giờ -> kiểm tra bắt lỗi', async () => {
 const changed = await mutant('now + 7 * 3600000', 'now + 6 * 3600000');
 const check = fn => assert.equal(fn(Date.parse('2026-11-15T17:00:00Z')), '2026-11-16');
 check(leadWeek);
 assert.throws(() => check(changed.leadWeek), assert.AssertionError);
});

test('platformLeadByCategory: đủ cặp và dữ liệu rỗng -> kết quả đúng', () => {
 assert.equal(build(rows()).edge.median_gap_vnd, 5000);
 assert.deepEqual(build([]), {});
 assert.deepEqual(build([null, {}, {id: 0, platform: 'unknown'}]), {});
 for (const price of [0, -1, null]) {
  const input = rows(); input[0].salePrice = price;
  assert.deepEqual(build(input), {});
 }
 const input = rows(); input[0].salePrice = Number.MAX_SAFE_INTEGER;
 assert.equal(build(input).edge.platform, 'tiki');
});
test('platformLeadByCategory: đầu vào sai -> báo lỗi', () => {
 assert.throws(() => build(null), TypeError);
 assert.throws(() => build(42), TypeError);
});
test('platformLeadByCategory: lọc xung đột, hạn, trạng thái và fixture -> loại cặp', () => {
 const input = rows();
 assert.deepEqual(build([...input, {...input[0], salePrice: input[0].salePrice + 1}]), {});
 for (const change of [{expires_at: new Date(now).toISOString()}, {status: 'SOLD_OUT'}, {category: '<bad>'}, {fixtureOnly: true}]) {
  const modified = rows(); Object.assign(modified[0], change);
  const options = {now, allowFixtures: !change.fixtureOnly};
  if (change.fixtureOnly) for (const row of modified) row.source = 'live';
  assert.deepEqual(platformLeadByCategory(modified, options), {});
 }
 assert.deepEqual(platformLeadByCategory(rows(), {now}), {});
 assert.ok(platformLeadByCategory(rows(), {now, allowFixtures: true}).edge);
 assert.ok(platformLeadByCategory(rows(), {now: now + 72 * hour, allowFixtures: true}).edge);
 assert.deepEqual(platformLeadByCategory(rows(), {now: now + 72 * hour + 1, allowFixtures: true}), {});
});
test('platformLeadByCategory: đổi ngưỡng cặp -> kiểm tra bắt lỗi', async () => {
 const changed = await mutant('pairs.length >= 5', 'pairs.length >= 4');
 const input = categoryRows('edge', 4).filter(row => ['tiki', 'shopee'].includes(row.platform));
 const check = fn => assert.deepEqual(fn(input, {now, allowFixtures: true}), {});
 check(platformLeadByCategory);
 assert.throws(() => check(changed.platformLeadByCategory), assert.AssertionError);
});

test('currentPlatformLeads: ranh giới số và độ tươi -> chỉ giữ hợp lệ', () => {
 assert.deepEqual(currentPlatformLeads({}, {now}), {});
 assert.deepEqual(currentPlatformLeads({x: entry({as_of: new Date(now - 72 * hour).toISOString()})}, {now}).x.pairs, 5);
 for (const change of [{pairs: 0}, {pairs: -1}, {pairs: null}, {median_gap_vnd: 0}, {median_gap_vnd: -1}, {median_gap_vnd: null}, {as_of: new Date(now - 72 * hour - 1).toISOString()}])
  assert.deepEqual(currentPlatformLeads({x: entry(change)}, {now}), {});
 assert.equal(currentPlatformLeads({x: entry({pairs: Number.MAX_SAFE_INTEGER, median_gap_vnd: Number.MAX_SAFE_INTEGER})}, {now}).x.platform, 'tiki');
});
test('currentPlatformLeads: đầu vào sai -> báo lỗi hoặc loại', () => {
 assert.throws(() => currentPlatformLeads(null, {now}), TypeError);
 assert.deepEqual(currentPlatformLeads({x: null, y: entry({platform: 'unknown'}), z: entry({as_of: 'sai'})}, {now}), {});
});
test('currentPlatformLeads: đổi ngưỡng cặp -> kiểm tra bắt lỗi', async () => {
 const changed = await mutant('entry.pairs >= 5', 'entry.pairs >= 4');
 const check = fn => assert.deepEqual(fn({x: entry({pairs: 4})}, {now}), {});
 check(currentPlatformLeads);
 assert.throws(() => check(changed.currentPlatformLeads), assert.AssertionError);
});
