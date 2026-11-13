import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as original from '../lib/visitor48h.mjs';

const now = Date.parse('2026-11-10T00:00:00Z');
const at = time => Date.parse(`2026-11-10T${time}:00+07:00`);
const hours = [{days: [2], open: '08:00', close: '10:00'}];
const item = {id: 'fixture', title: 'Fixture', kind: 'event', eventDate: '2026-11-10', priceVnd: 1, source_ref: 'fixture', source: 'fixture', observed_at: '2026-11-10T00:00:00Z'};
const items = result => result.days.flatMap(day => day.slots.flatMap(slot => slot.items));

const checks = {
 localDate: fn => assert.equal(fn(0), '1970-01-01'),
 addDays: fn => assert.equal(fn('2026-11-10', 1), '2026-11-11'),
 isTicketOrTransport: fn => assert.equal(fn({type: 'ticket'}), true),
 isIntervalsOpen: fn => assert.equal(fn(hours, at('10:00')), false),
 isPlaceOpenAt: fn => assert.equal(fn({}, now), true),
 visitor48h: fn => assert.equal(items(fn('2026-11-10', {places: [item]}, {now}))[0].priceVnd, 1)
};

test('localDate: gia tri bien va dau vao sai', () => {
 checks.localDate(original.localDate);
 assert.equal(original.localDate(-1), '1970-01-01');
 for (const value of [null, '', NaN, Infinity]) assert.equal(original.localDate(value), null);
 assert.throws(() => original.localDate(Number.MAX_VALUE), RangeError);
});
test('addDays: buoc am, khong va dau vao sai', () => {
 checks.addDays(original.addDays);
 assert.equal(original.addDays('2026-11-10', 0), '2026-11-10');
 assert.equal(original.addDays('2026-11-10', -1), '2026-11-09');
 for (const value of ['', null, 'bad']) assert.equal(original.addDays(value, 1), null);
 assert.equal(original.addDays('2026-11-10', NaN), null);
 assert.equal(original.addDays('2026-11-10', Number.MAX_VALUE), null);
});
test('isTicketOrTransport: ve va dau vao sai', () => {
 checks.isTicketOrTransport(original.isTicketOrTransport);
 for (const value of [null, '', 0, -1, Number.MAX_VALUE, {}, {title: 'cafe'}]) assert.equal(original.isTicketOrTransport(value), false);
 assert.equal(original.isTicketOrTransport({bucket: 'tickets'}), true);
});
test('isIntervalsOpen: ranh gio va dau vao sai', () => {
 checks.isIntervalsOpen(original.isIntervalsOpen);
 assert.equal(original.isIntervalsOpen(hours, at('08:00')), true);
 for (const value of [null, [], 0, -1, Number.MAX_VALUE, [{}]]) assert.equal(original.isIntervalsOpen(value, now), false);
 assert.equal(original.isIntervalsOpen(hours, NaN), false);
});
test('isPlaceOpenAt: lich rong va dau vao sai', () => {
 checks.isPlaceOpenAt(original.isPlaceOpenAt);
 assert.equal(original.isPlaceOpenAt({schedule: {intervals: hours}}, at('08:00')), true);
 assert.equal(original.isPlaceOpenAt({schedule: {intervals: hours}}, at('10:00')), false);
 for (const value of [null, undefined]) assert.throws(() => original.isPlaceOpenAt(value, now), TypeError);
 for (const value of [0, -1, Number.MAX_VALUE, '']) assert.equal(original.isPlaceOpenAt(value, now), true);
});
test('visitor48h: du lieu rong, gia bien va dau vao sai', () => {
 checks.visitor48h(original.visitor48h);
 for (const value of [null, '']) assert.equal(original.visitor48h(value, {}, {now}).dayStart, original.localDate(now));
 assert.equal(original.visitor48h(-1, {}, {now}).dayStart, '1970-01-01');
 assert.equal(original.visitor48h(0, {}, {now}).dayStart, '1970-01-01');
 assert.throws(() => original.visitor48h(Number.MAX_VALUE, {}, {now}), RangeError);
 for (const price of [-1, null, Number.MAX_VALUE]) assert.deepEqual(items(original.visitor48h('2026-11-10', {places: [{...item, priceVnd: price}]}, {now})), []);
 assert.equal(items(original.visitor48h('2026-11-10', {places: [{...item, priceVnd: 0}]}, {now}))[0].priceVnd, 0);
});

const mutations = {
 localDate: ['timestamp + OFFSET', 'timestamp - OFFSET'],
 addDays: ['n * 86400000', 'n * 0'],
 isTicketOrTransport: ["item.type === 'ticket'", "item.type === 'other'"],
 isIntervalsOpen: ['minuteOfDay >= startMin && minuteOfDay < endMin', 'minuteOfDay >= startMin && minuteOfDay <= endMin'],
 isPlaceOpenAt: ['if (!schedule) return true;', 'if (!schedule) return false;'],
 visitor48h: ['priceVnd: it.priceVnd,', 'priceVnd: 0,']
};
for (const [name, [before, after]] of Object.entries(mutations)) {
 test(`${name}: dot bien tren ban sao -> test bat loi`, async () => {
  let source = await readFile(new URL('../lib/visitor48h.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes(before));
  source = source.replace(before, after).replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(`../lib/${path.slice(2)}`, import.meta.url).href}'`);
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  checks[name](original[name]);
  assert.throws(() => checks[name](mutant[name]), assert.AssertionError);
 });
}
