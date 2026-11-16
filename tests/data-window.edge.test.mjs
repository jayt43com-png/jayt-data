import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sourceTime, freshWindow } from '../lib/data-window.mjs';

const observed = '2024-02-29T00:00:00Z';
const expires = '2024-03-01T00:00:00Z';
const start = Date.parse(observed);
const end = Date.parse(expires);

function checkOffsetBoundary(parse) {
 assert.equal(parse('2024-01-01T00:00:00+14:00'), Date.parse('2024-01-01T00:00:00+14:00'));
 assert.ok(Number.isNaN(parse('2024-01-01T00:00:00+14:01')));
}

function checkTtlBoundary(fresh) {
 assert.equal(fresh(observed, expires, start + 1, 2), true);
 assert.equal(fresh(observed, expires, start + 1, 1), false);
}

test('sourceTime: ngay hop le va gio Viet Nam -> mili giay dung', () => {
 assert.equal(sourceTime(observed), start);
 assert.equal(sourceTime('2024/02/29 07:00'), start);
 assert.equal(sourceTime('1970/01/01'), -25200000);
});
test('sourceTime: rong va kieu sai -> NaN', () => {
 for (const value of ['', null, 0, -1, Number.MAX_VALUE, {}, []]) assert.ok(Number.isNaN(sourceTime(value)));
});
test('sourceTime: ngay va gio khong hop le -> NaN', () => {
 for (const value of ['2023-02-29T00:00:00Z', '2024-04-31T00:00:00Z', '2024-01-01T24:00:00Z', '2024-01-01T00:60:00Z', '2024-01-01T00:00:60Z', '2024-01-01']) assert.ok(Number.isNaN(sourceTime(value)), value);
});
test('sourceTime: bien mui gio -> chap nhan gioi han', () => {
 checkOffsetBoundary(sourceTime);
 for (const value of ['2024-01-01T00:00:00+15:00', '2024-01-01T00:00:00-01:60']) assert.ok(Number.isNaN(sourceTime(value)));
});
test('freshWindow: trong cua so -> true', () => {
 assert.equal(freshWindow(observed, expires, start, 1), true);
 assert.equal(freshWindow(observed, expires, end - 1, Number.MAX_VALUE), true);
});
test('freshWindow: moc Unix va thoi gian am -> tinh theo mili giay', () => {
 const before = '1969-12-31T23:59:59Z';
 const after = '1970-01-01T00:00:01Z';
 assert.equal(freshWindow(before, after, -1, 1000), true);
 assert.equal(freshWindow(before, after, 0, 1001), true);
 assert.equal(freshWindow(before, after, 0, 1000), false);
});
test('freshWindow: bien TTL -> chi nho hon moi hop le', () => {
 checkTtlBoundary(freshWindow);
 for (const ttl of [0, -1, null, NaN]) assert.equal(freshWindow(observed, expires, start, ttl), false);
});
test('freshWindow: thoi diem hien tai sai hoac truoc quan sat -> false', () => {
 for (const now of [NaN, Infinity, -Infinity, null, '', start - 1, Number.MAX_VALUE]) assert.equal(freshWindow(observed, expires, now, Number.MAX_VALUE), false);
});
test('freshWindow: het han va han khong sau quan sat -> false', () => {
 assert.equal(freshWindow(observed, expires, end, Number.MAX_VALUE), false);
 assert.equal(freshWindow(observed, observed, start, 1), false);
 assert.equal(freshWindow(observed, '2024-02-28T00:00:00Z', start, 1), false);
});
test('freshWindow: thieu hoac sai ngay -> false', () => {
 for (const value of ['', null, 0, '2024-02-30T00:00:00Z']) {
  assert.equal(freshWindow(value, expires, start, 1), false);
  assert.equal(freshWindow(observed, value, start, 1), false);
 }
});
test('sourceTime: dot bien gioi han mui gio -> test bat loi', async () => {
 const original = await readFile(new URL('../lib/data-window.mjs', import.meta.url), 'utf8');
 const mutated = original.replace('=== 14 &&', '=== 15 &&');
 assert.notEqual(mutated, original);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => checkOffsetBoundary(copy.sourceTime), assert.AssertionError);
});
test('freshWindow: dot bien bien TTL -> test bat loi', async () => {
 const original = await readFile(new URL('../lib/data-window.mjs', import.meta.url), 'utf8');
 const mutated = original.replace('now - observed < ttl', 'now - observed <= ttl');
 assert.notEqual(mutated, original);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => checkTtlBoundary(copy.freshWindow), assert.AssertionError);
});
