import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {visitor48h, isIntervalsOpen, isTicketOrTransport, localDate, addDays} from '../lib/visitor48h.mjs';

const now = Date.parse('2026-11-10T00:00:00Z');
const at = time => Date.parse(`2026-11-10T${time}:00+07:00`);
const place = (overrides = {}) => ({id: 'quan', title: 'Quán thử', kind: 'restaurant', priceVnd: 25000, source_ref: 'fixture', source: 'fixture', observed_at: '2026-11-10T00:00:00Z', ...overrides});
const result = places => visitor48h('2026-11-10', {places}, {now});
const items = output => output.days.flatMap(day => day.slots.flatMap(slot => slot.items));
const hours = [{days: [2], open: '08:00', close: '10:00'}];

function checkHours(fn) {
 assert.equal(fn(hours, at('07:59')), false);
 assert.equal(fn(hours, at('08:00')), true);
 assert.equal(fn(hours, at('09:59')), true);
 assert.equal(fn(hours, at('10:00')), false);
}

function checkPrice(fn) {
 const output = fn('2026-11-10', {places: [place({kind: 'event', eventDate: '2026-11-10', priceVnd: -1})]}, {now});
 assert.deepEqual(items(output), []);
}

test('giờ mở: trước, tại và sau hai ranh giới -> đúng trạng thái', () => checkHours(isIntervalsOpen));
test('giờ mở: rỗng, sai định dạng và sai thứ -> đóng', () => {
 for (const value of [null, [], [{}], [{days: [2], open: '24:00', close: '10:00'}], [{days: [3], open: '08:00', close: '10:00'}]]) assert.equal(isIntervalsOpen(value, at('08:00')), false);
});
test('giờ mở: qua nửa đêm -> mở trước giờ đóng và đóng tại giờ đóng', () => {
 const overnight = [{days: [2], open: '22:00', close: '02:00', closes_next_day: true}];
 assert.equal(isIntervalsOpen(overnight, at('23:00')), true);
 assert.equal(isIntervalsOpen(overnight, at('01:59')), true);
 assert.equal(isIntervalsOpen(overnight, at('02:00')), false);
});
test('ngày địa phương: qua năm và đầu vào hỏng -> ngày đúng hoặc null', () => {
 assert.equal(localDate(Date.parse('2026-12-31T17:00:00Z')), '2027-01-01');
 assert.equal(addDays('2026-12-31', 1), '2027-01-01');
 assert.equal(localDate(NaN), null);
 assert.equal(addDays('không phải ngày', 1), null);
});
test('vé: nhận diện vé vận chuyển và giữ món thường', () => {
 for (const value of [{bucket: 'tickets'}, {tag: 'V2-282'}, {title: 'Vé xe'}, {title: 'sightseeing ticket'}]) assert.equal(isTicketOrTransport(value), true);
 for (const value of [null, {}, {title: 'Phim chiếu rạp'}, {title: 'Quán cà phê'}]) assert.equal(isTicketOrTransport(value), false);
});
test('lịch trình: món đủ dữ liệu -> giá và nguồn đúng', () => {
 const output = result([place()]);
 assert.equal(output.dayStart, '2026-11-10');
 assert.equal(output.days[1].date, '2026-11-11');
 assert.equal(output.estimatedCostVnd, 25000);
 assert.equal(items(output)[0].source_ref, 'fixture');
 assert.equal(items(output)[0].title, 'Quán thử');
});
test('lịch trình: thiếu nguồn, tên, giá hoặc vé -> loại', () => {
 const invalid = [place({source_ref: '', id: 'a'}), place({title: ' ', id: 'b'}), place({priceVnd: null, id: 'c'}), place({priceVnd: -1, id: 'd'}), place({priceVnd: 1.5, id: 'e'}), place({priceVnd: Number.MAX_SAFE_INTEGER + 1, id: 'f'}), place({type: 'ticket', id: 'g'})];
 assert.deepEqual(items(result(invalid)), []);
 checkPrice(visitor48h);
});
test('lịch trình: giá không và giá nguyên an toàn lớn nhất -> xử lý theo loại', () => {
 const output = result([place({id: 'zero', kind: 'event', priceVnd: 0, eventDate: '2026-11-10'}), place({id: 'max', priceVnd: Number.MAX_SAFE_INTEGER})]);
 assert.deepEqual(new Set(items(output).map(item => item.id)), new Set(['zero', 'max']));
 assert.equal(output.estimatedCostVnd, Number.MAX_SAFE_INTEGER);
});
test('lịch trình: rỗng, nhiều mục lỗi và trùng id -> không lặp hoặc phát sinh món', () => {
 assert.equal(result([]).totalSlotsFilled, 0);
 assert.deepEqual(items(result(Array.from({length: 2000}, (_, i) => place({id: String(i), priceVnd: -1})))), []);
 const selected = items(result([place(), place()]));
 assert.deepEqual(selected.map(item => item.id), ['quan']);
});
test('suất phim: đúng ngày và đầu khung -> chọn, cuối khung và sai ngày -> bỏ', () => {
 const film = showtimes => place({id: 'phim', kind: 'cinema', showtimes});
 const start = '2026-11-10T14:00:00+07:00';
 const output = result([film([start])]);
 assert.equal(items(output)[0].showtime, start);
 assert.equal(output.days[0].slots[0].slot, 'chieu');
 assert.deepEqual(items(result([film(['2026-11-10T23:00:00+07:00'])])), []);
 assert.deepEqual(items(result([film(['2026-11-12T15:00:00+07:00', 'hỏng'])])), []);
});
test('lịch trình: nhiều món lỗi xen món hợp lệ -> chỉ giữ món có nguồn và giá', () => {
 const invalid = Array.from({length: 2000}, (_, i) => place({id: `loi-${i}`, source_ref: '', priceVnd: -1}));
 const output = result([...invalid, place({id: 'hop-le', priceVnd: 42000})]);
 assert.deepEqual(items(output).map(item => [item.id, item.priceVnd, item.source_ref]), [['hop-le', 42000, 'fixture']]);
 assert.equal(output.estimatedCostVnd, 42000);
});
test('đột biến: bỏ chặn giá âm và đổi biên giờ đóng -> kiểm thử bắt cả hai', async () => {
 let source = await readFile(new URL('../lib/visitor48h.mjs', import.meta.url), 'utf8');
 source = source.replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, new URL('../lib/visitor48h.mjs', import.meta.url)).href}'`);
 const load = text => import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
 const priceMutation = source.replace('price < 0', 'price < -1');
 const hourMutation = source.replace('minuteOfDay >= startMin && minuteOfDay < endMin', 'minuteOfDay >= startMin && minuteOfDay <= endMin');
 assert.notEqual(priceMutation, source);
 assert.notEqual(hourMutation, source);
 const priceModule = await load(priceMutation);
 const hourModule = await load(hourMutation);
 assert.throws(() => checkPrice(priceModule.visitor48h), assert.AssertionError);
 assert.throws(() => checkHours(hourModule.isIntervalsOpen), assert.AssertionError);
});
