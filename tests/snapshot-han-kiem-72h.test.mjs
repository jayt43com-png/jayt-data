// 07/12 TĐH: món có lần kiểm còn dưới 90 phút là đủ 72 giờ thì không vào snapshot (HONESTY_WINDOW trượt khi cổng chạy lại lúc lên web).
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, SNAPSHOT_MIN_REMAINING_MS} from '../lib/site-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000;
const sachKiemTruoc = async msTruoc => {
 const input = await snapshotSample();
 input.books.records = input.books.records.map(row => ({...row, observed_at: new Date(now - msTruoc).toISOString()}));
 return buildSnapshot(input, {now, allowFixtures: true});
};
const coSach = snapshot => snapshot.shelves.find(shelf => shelf.id === 'books').items.some(item => item.id.endsWith('TESTONLY-book'));

test('hằng số đệm là 90 phút', () => {
 assert.equal(SNAPSHOT_MIN_REMAINING_MS, 90 * 60000);
});

test('dương: kiểm 70 giờ trước (còn 2 giờ) thì vẫn lên kệ', async () => {
 assert.equal(coSach(await sachKiemTruoc(70 * HOUR)), true);
});

test('âm: kiểm 71 giờ trước (còn 1 giờ) thì không lên kệ', async () => {
 assert.equal(coSach(await sachKiemTruoc(71 * HOUR)), false);
});

test('biên: còn đúng 90 phút thì không lên, còn 90 phút + 1 ms thì lên', async () => {
 assert.equal(coSach(await sachKiemTruoc(72 * HOUR - SNAPSHOT_MIN_REMAINING_MS)), false);
 assert.equal(coSach(await sachKiemTruoc(72 * HOUR - SNAPSHOT_MIN_REMAINING_MS - 1)), true);
});

test('ca 07/12 21:30: món kiểm 71,5 giờ trước, cổng chạy lại sau 50 phút không còn HONESTY_WINDOW', async () => {
 const snapshot = await sachKiemTruoc(71.5 * HOUR);
 assert.equal(coSach(snapshot), false);
 const later = validateSnapshot(snapshot, schema, {now: now + 50 * 60000, allowFixtures: true});
 assert.equal(later.errors.includes('HONESTY_WINDOW'), false);
});
