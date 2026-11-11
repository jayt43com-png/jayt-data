import test from 'node:test';
import assert from 'node:assert/strict';
import {tonightBudget, TONIGHT_BUDGETS} from '../lib/tonight-budget.mjs';

const now = Date.parse('2026-11-12T10:30:00+07:00'), HOUR = 3600000;
const week = hours => ({week: Object.fromEntries(Array.from({length: 7}, (_, d) => [d, hours]))});
const base = (id, extra = {}) => ({id, title: 'Điểm ' + id, status: 'AVAILABLE', goPath: '/go/snapshot-' + id,
 source: {label: 'nguon.vn', goPath: '/go/snapshot-' + id}, expires_at: new Date(now + 6 * HOUR).toISOString(),
 lat: 16.06, lng: 108.22, district: 'hai-chau', ...extra});
const open = {schedule: week([['06:00', '23:00']]), checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + 6 * HOUR).toISOString()};
function snapshot({meals = [], cafes = [], cinemas = []} = {}) {
 return {shelves: [{id: 'danang-places', items: meals}, {id: 'danang-coffee', items: cafes}, {id: 'danang-cinemas', items: cinemas}]};
}
const meal = (id, price, extra) => base(id, {priceVnd: price, openingHours: open, ...extra});
const cafe = (id, price, extra) => base(id, {priceVnd: price, openingHours: open, ...extra});
const film = (id, price, extra) => base(id, {ticket_price: price, ticketPriceSource: {expiresAt: new Date(now + 6 * HOUR).toISOString()},
 nextShowtimes: [new Date(now + 9 * HOUR).toISOString()], ...extra});

test('150K cho 2 người: quán 40K + cà phê 30K mỗi người -> 140K, đủ nguồn và Chỉ đường', () => {
 const out = tonightBudget(snapshot({meals: [meal('m1', 40000)], cafes: [cafe('c1', 30000)]}), {budgetVnd: 150000, now});
 assert.equal(out.length, 1);
 assert.equal(out[0].total_vnd, 140000);
 assert.equal(out[0].total_estimated, true);
 assert.deepEqual(out[0].stops.map(s => s.kind), ['meal', 'cafe']);
 for (const s of out[0].stops) { assert.ok(s.goPath.startsWith('/go/')); assert.match(s.directions, /^https:\/\/www\.google\.com\/maps\/dir\//); }
 assert.equal(out[0].stops[0].estimated, true);
});
test('biên ngân sách: tổng đúng bằng mức -> nhận; hơn 1đ -> không có gói', () => {
 const s = snapshot({meals: [meal('m1', 45000)], cafes: [cafe('c1', 30000)]});
 assert.equal(tonightBudget(s, {budgetVnd: 150000, now})[0].total_vnd, 150000);
 const over = snapshot({meals: [meal('m1', 45001)], cafes: [cafe('c1', 30000)]});
 assert.deepEqual(tonightBudget(over, {budgetVnd: 150000, now}), []);
});
test('thiếu giá tham khảo -> quán không vào gói, không điền giá', () => {
 const out = tonightBudget(snapshot({meals: [meal('m1', null), meal('m2', 0)], cafes: [cafe('c1', 30000)]}), {now});
 assert.deepEqual(out, []);
});
test('rạp: vé thật x2 + suất sau bữa tối 90 phút; suất sớm hơn hoặc hôm khác bị loại', () => {
 const ok = tonightBudget(snapshot({meals: [meal('m1', 30000)], cinemas: [film('f1', 45000)]}), {budgetVnd: 150000, now});
 assert.equal(ok[0].total_vnd, 150000);
 assert.equal(ok[0].stops[1].estimated, false);
 const early = film('f1', 45000, {nextShowtimes: [new Date(now + 6.5 * HOUR).toISOString(), new Date(now + 30 * HOUR).toISOString()]});
 assert.deepEqual(tonightBudget(snapshot({meals: [meal('m1', 30000)], cinemas: [early]}), {budgetVnd: 150000, now}), []);
});
test('khác khu hoặc thiếu vị trí -> không ghép; cùng quận không tọa độ -> ghép', () => {
 const far = cafe('c1', 30000, {lat: 16.25, lng: 108.2, district: 'lien-chieu'});
 assert.deepEqual(tonightBudget(snapshot({meals: [meal('m1', 40000)], cafes: [far]}), {now}), []);
 const noGeo = {lat: undefined, lng: undefined};
 assert.equal(tonightBudget(snapshot({meals: [meal('m1', 40000, noGeo)], cafes: [cafe('c1', 30000, noGeo)]}), {now}).length, 1);
 const noLoc = {lat: undefined, lng: undefined, district: undefined};
 assert.deepEqual(tonightBudget(snapshot({meals: [meal('m1', 40000, noLoc)], cafes: [cafe('c1', 30000, noLoc)]}), {now}), []);
});
test('hết hạn, đóng cửa lúc ăn tối, thiếu nguồn, fixture -> loại', () => {
 const closed = meal('m1', 40000, {openingHours: {...open, schedule: week([['06:00', '16:00']])}});
 const stale = cafe('c1', 30000, {expires_at: new Date(now - 1).toISOString()});
 const noSource = cafe('c2', 30000, {goPath: undefined});
 const fixture = cafe('c3', 30000, {fixtureOnly: true});
 for (const m of [closed]) assert.deepEqual(tonightBudget(snapshot({meals: [m], cafes: [cafe('c9', 30000)]}), {now}), []);
 assert.deepEqual(tonightBudget(snapshot({meals: [meal('m1', 40000)], cafes: [stale, noSource, fixture]}), {now}), []);
 assert.equal(tonightBudget(snapshot({meals: [meal('m1', 40000)], cafes: [fixture]}), {now, allowFixtures: true}).length, 1);
});
test('nhiều quán -> tối đa 3 gói, mỗi quán một gói, ưu tiên dùng hết ngân sách; đầu vào không bị sửa', () => {
 const s = snapshot({meals: ['a', 'b', 'c', 'd'].map((id, i) => meal(id, 30000 + i * 5000)), cafes: [cafe('c1', 20000), cafe('c2', 25000)]});
 const before = structuredClone(s), out = tonightBudget(s, {budgetVnd: 150000, now});
 assert.equal(out.length, 3);
 assert.equal(new Set(out.map(p => p.stops[0].id)).size, 3);
 assert.ok(out[0].total_vnd >= out[1].total_vnd && out.every(p => p.total_vnd <= 150000));
 assert.deepEqual(s, before);
});
test('đầu vào sai -> ném lỗi; mốc tiền chuẩn 100K/150K/250K; snapshot rỗng -> []', () => {
 assert.deepEqual([...TONIGHT_BUDGETS], [100000, 150000, 250000]);
 assert.throws(() => tonightBudget({}, {budgetVnd: 0, now}), /TONIGHT_INPUT_INVALID/);
 assert.throws(() => tonightBudget({}, {now: NaN}), /TONIGHT_INPUT_INVALID/);
 assert.deepEqual(tonightBudget({}, {now}), []);
});