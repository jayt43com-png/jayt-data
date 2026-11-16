import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readCommunity, communityForSnapshot} from '../lib/community.mjs';
import {trafficDay} from '../lib/traffic.mjs';

const now = Date.parse('2026-11-14T12:00:00Z');
const as_of = new Date(now).toISOString();
const snapshot = {shelves: [{id: 'vouchers-test', items: [{id: 'item', code: 'MA', status: 'AVAILABLE'}]}]};
const row = {coupon_id: 'item', type: 'copy_code', day: trafficDay(now), total: 1};
const input = {as_of, rows: [row]};
const options = {now};
const queryFor = results => async sql => sql.startsWith('SELECT') ? {results} : {};

async function mutant(from, to) {
 const source = await readFile(new URL('../lib/community.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(from));
 const changed = source.replace(from, to).replace("'./traffic.mjs'", JSON.stringify(new URL('../lib/traffic.mjs', import.meta.url).href));
 return import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
}

test('readCommunity: rỗng và thời điểm 0 hoặc âm -> giữ đúng thời gian và thứ tự truy vấn', async () => {
 for (const clock of [0, -1, now]) {
  const calls = [];
  const result = await readCommunity(async (sql, args) => { calls.push({sql, args}); return {results: []}; }, {now: clock});
  assert.deepEqual(result, {rows: [], as_of: new Date(clock).toISOString()});
  assert.match(calls[0].sql, /^DELETE/);
  assert.match(calls[1].sql, /^SELECT/);
  assert.deepEqual(calls[1].args, [new Date(clock - 86400000).toISOString(), result.as_of]);
 }
});

test('readCommunity: kết quả null hoặc sai kiểu -> từ chối', async () => {
 for (const result of [null, {}, {results: null}, {results: 0}, {results: 'wrong'}])
  await assert.rejects(readCommunity(async sql => sql.startsWith('SELECT') ? result : {}, options), /COMMUNITY_READ_HELD/);
 await assert.rejects(readCommunity(null, options), TypeError);
});

test('readCommunity: giới hạn tải -> nhận đúng biên và từ chối vượt biên', async () => {
 const rows = Array(100000).fill(row);
 assert.strictEqual((await readCommunity(queryFor(rows), options)).rows, rows);
 await assert.rejects(readCommunity(queryFor([...rows, row]), options), /COMMUNITY_READ_HELD/);
});

test('readCommunity: đột biến giới hạn -> kiểm tra biên bắt được lỗi', async () => {
 const changed = await mutant('result.results.length > 100000', 'result.results.length >= 100000');
 const rows = Array(100000).fill(row);
 await assert.rejects(assert.doesNotReject(async () => {
  assert.strictEqual((await changed.readCommunity(queryFor(rows), options)).rows, rows);
 }), assert.AssertionError);
});

test('communityForSnapshot: ngưỡng và tổng tại biên -> xuất đúng hoặc ẩn', () => {
 assert.deepEqual(communityForSnapshot(snapshot, input, 1, options), {MA: {copies_24h: 1, as_of}});
 for (const threshold of [null, 0, -1, Number.MAX_SAFE_INTEGER + 1])
  assert.equal(communityForSnapshot(snapshot, input, threshold, options), undefined);
 assert.equal(communityForSnapshot(snapshot, {...input, rows: []}, 1, options), undefined);
 assert.deepEqual(communityForSnapshot(snapshot, {...input, rows: [{...row, total: Number.MAX_SAFE_INTEGER}]}, 1, options),
  {MA: {copies_24h: Number.MAX_SAFE_INTEGER, as_of}});
});

test('communityForSnapshot: đầu vào sai và dòng sai -> ẩn', () => {
 for (const bad of [null, {}, {...input, as_of: 'wrong'}, {...input, rows: null},
  {...input, rows: [null]}, {...input, rows: [{...row, total: 0}]},
  {...input, rows: [{...row, total: -1}]}, {...input, rows: [{...row, extra: true}]},
  {...input, rows: [row, row]}, {...input, rows: Array(100001).fill(row)}])
  assert.equal(communityForSnapshot(snapshot, bad, 1, options), undefined);
});

test('communityForSnapshot: đột biến ngưỡng -> kiểm tra bằng ngưỡng bắt được lỗi', async () => {
 const changed = await mutant('count >= threshold', 'count > threshold');
 assert.equal(changed.communityForSnapshot(snapshot, input, 1, options), undefined);
 assert.throws(() => assert.deepEqual(changed.communityForSnapshot(snapshot, input, 1, options), {MA: {copies_24h: 1, as_of}}), assert.AssertionError);
});
