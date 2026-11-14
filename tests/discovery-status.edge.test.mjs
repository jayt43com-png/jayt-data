import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {discoveryStatus} from '../lib/discovery-status.mjs';
import {DISCOVERY_BUCKETS} from '../src/discovery.js';

const makeResult = (records = []) => ({records, fixtureOnly: false, publication: 'READY_TO_PUBLISH', affiliateGate: {held_actions: []}});
const complete = () => Object.entries(DISCOVERY_BUCKETS).flatMap(([bucket, minimum]) =>
 Array.from({length: minimum}, (_, i) => ({bucket, id: `${bucket}-${i}`})));
const run = (result, now = 0) => discoveryStatus(result, {now});

test('discoveryStatus: rỗng và thời điểm 0 -> thiếu dữ liệu', () => {
 const output = run(makeResult());
 assert.equal(output.status, 'NEEDS_DATA');
 assert.equal(output.prepared_at, '1970-01-01T00:00:00.000Z');
 assert.deepEqual(output.needsData.map(row => row.bucket_key), Object.keys(DISCOVERY_BUCKETS));
 assert.ok(output.needsData.every(row => row.reason === 'INSUFFICIENT_CURRENT_SOURCE_RECORDS'));
});

test('discoveryStatus: đủ ngưỡng và sẵn sàng -> sẵn sàng offline', () => {
 const output = run(makeResult(complete()), -1);
 assert.equal(output.status, 'READY_OFFLINE');
 assert.deepEqual(output.needsData, []);
 assert.equal(output.prepared_at, '1969-12-31T23:59:59.999Z');
});

test('discoveryStatus: dưới ngưỡng một bản ghi -> thiếu đúng nhóm', () => {
 const records = complete();
 const removed = records.pop();
 const output = run(makeResult(records));
 assert.deepEqual(output.needsData.map(row => row.bucket_key), [removed.bucket]);
 assert.equal(output.needsData[0].reason, 'INSUFFICIENT_CURRENT_SOURCE_RECORDS');
});

test('discoveryStatus: fixture ở đầu vào hoặc bản ghi -> không tính là dữ liệu thật', () => {
 const records = complete();
 for (const input of [{...makeResult(records), fixtureOnly: true}, makeResult(records.map(row => ({...row, fixtureOnly: true})) )]) {
  const output = run(input);
  assert.equal(output.status, 'NEEDS_DATA');
  assert.ok(output.needsData.every(row => row.reason === 'FIXTURE_IS_NOT_LIVE_DATA'));
  assert.equal(output.needsData.length, Object.keys(DISCOVERY_BUCKETS).length);
 }
});

test('discoveryStatus: chưa xác nhận và link bị giữ -> nêu lý do và mã link', () => {
 const records = complete();
 const input = {...makeResult(records), publication: 'HELD', affiliateGate: {held_actions: [records[0].id]}};
 const output = run(input, 8640000000000000);
 assert.equal(output.prepared_at, '+275760-09-13T00:00:00.000Z');
 assert.ok(output.needsData.every(row => row.reason === 'FINAL_TRACKING_NOT_WITNESSED'));
 assert.deepEqual(output.needsData.find(row => row.bucket_key === records[0].bucket).missingRedirects, [records[0].id]);
});

test('discoveryStatus: đầu vào null hoặc thiếu records -> báo lỗi', () => {
 assert.throws(() => run(null), TypeError);
 assert.throws(() => run({affiliateGate: {held_actions: []}}), TypeError);
});

test('discoveryStatus: records sai kiểu hoặc thiếu cổng affiliate -> báo lỗi', () => {
 assert.throws(() => run(makeResult(0)), TypeError);
 assert.throws(() => run({...makeResult([{bucket: 'books', id: 'x'}]), affiliateGate: null}), TypeError);
});

test('discoveryStatus: đột biến ngưỡng >= thành > -> test bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/discovery-status.mjs', import.meta.url), 'utf8');
 const original = 'rows.length >= minimum && verified';
 assert.ok(source.includes(original));
 const dependency = new URL('../src/discovery.js', import.meta.url).href;
 const mutated = source.replace("'../src/discovery.js'", JSON.stringify(dependency)).replace(original, 'rows.length > minimum && verified');
 const {discoveryStatus: mutant} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => assert.equal(mutant(makeResult(complete()), {now: 0}).status, 'READY_OFFLINE'), assert.AssertionError);
});
