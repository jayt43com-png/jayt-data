import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {couponVotesFetch} from '../src/coupon-votes.js';
import worker from '../src/index.js';
import {readCouponVotes} from '../lib/coupon-votes.mjs';
import {SNAPSHOT_TABLE, SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import {optimizeCoupons} from '../lib/coupon-basket-optimizer.mjs';
import {optimizerSample, now, config} from '../fixtures/coupon-basket-optimizer.sample.mjs';

globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const migration = await readFile('migrations/v2-279-coupon-votes.sql', 'utf8');
function setup() {
 const sqlite = new DatabaseSync(':memory:');
 sqlite.exec(migration); sqlite.exec(migration); sqlite.exec(SNAPSHOT_TABLE);
 const input = optimizerSample();
 const snapshot = {fixtureOnly: false, shelves: ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].map(platform => ({
  id: 'vouchers-' + platform, items: input.records.filter(row => row.platform === platform).map(row => ({
   id: platform + ':' + row.id, platform, code: row.code, status: 'AVAILABLE',
   source: {checkedAt: new Date(now - 10800000).toISOString()}, expiresAt: new Date(now + 3600000).toISOString()
  }))}))};
 const save = () => sqlite.prepare(SNAPSHOT_WRITE).run(new Date(now).toISOString(), JSON.stringify({snapshot}));
 save();
 const db = {prepare(sql) {
  let args = [];
  const statement = {bind(...values) {args = values; return statement;},
   async run() {return sqlite.prepare(sql).run(...args);},
   async first() {return sqlite.prepare(sql).get(...args);}};
  return statement;
 }};
 const query = async (sql, args) => ({results: sqlite.prepare(sql).all(...args)});
 return {sqlite, input, snapshot, save, query, env: {JAYT_DATA_DB: db}};
}
const request = (body, {origin = 'https://jayt.local', ...headers} = {}) => new Request('https://jayt.local/studio-api/coupon-vote', {
 method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body)
});
const body = (i = 0) => ({eventId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
 couponId: 'shopee:TESTONLY_shopee_38', type: 'report_dead'});

test('D1 endpoint: 200 coupon fixture / 30 real stored events quarantine every reported main with backups', async () => {
 const {sqlite, input, query, env} = setup();
 try {
  for (const [i, event] of input.events.entries()) {
   const payload = {...body(i), couponId: event.platform + ':' + event.coupon_id, type: event.type};
   assert.equal((await couponVotesFetch(request(payload), env, {now: Date.parse(event.created_at)})).status, 204);
   // Retrying the same submission never creates a second event.
   assert.equal((await couponVotesFetch(request(payload), env, {now})).status, 204);
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_votes').get().n, 30);
  const votes = await readCouponVotes(query, {now});
  assert.equal(votes.events.length, 20); // five old + five future events excluded
  const output = optimizeCoupons({...input, events: votes.events}, {now, config});
  assert.equal(output.recheckQueue.length, 5);
  assert.equal(output.coupons.filter(row => row.freeshipHighlight).length, 40);
  for (const cells of Object.values(output.bestCouponByBasket)) for (const cell of Object.values(cells)) {
   assert.ok(cell.coupon.id.endsWith('_37'));
   assert.ok(cell.backupCoupons.length);
   assert.ok(cell.ranking.every(entry => !entry.coupon.id.endsWith('_38')));
  }
  assert.deepEqual(sqlite.prepare('PRAGMA table_info(coupon_votes)').all().map(row => row.name),
   ['id', 'coupon_id', 'platform', 'type', 'created_at']);
 } finally {sqlite.close();}
});

test('invalid, cross-site, unknown, expired and fixture votes do not persist; disabled and storage errors are explicit', async () => {
 const {sqlite, snapshot, save, env} = setup();
 try {
  assert.equal(await couponVotesFetch(new Request('https://jayt.local/other'), env), null);
  assert.equal((await couponVotesFetch(new Request('https://jayt.local/studio-api/coupon-vote'), env)).status, 405);
  assert.equal((await couponVotesFetch(request(body(), {origin: 'https://evil.local'}), env, {now})).status, 403);
  for (const invalid of [{...body(), type: 'other'}, {...body(), eventId: 'visitor'}, {...body(), ip: 'private'},
   {...body(), couponId: 1}]) assert.equal((await couponVotesFetch(request(invalid), env, {now})).status, 400);
  assert.equal((await couponVotesFetch(request({...body(), couponId: 'shopee:unknown'}), env, {now})).status, 409);
  assert.equal((await couponVotesFetch(request(body()), env, {now: now + 3600000})).status, 409);
  snapshot.fixtureOnly = true; save();
  assert.equal((await couponVotesFetch(request(body()), env, {now})).status, 409);
  assert.equal((await couponVotesFetch(request(body()), {...env, COUPON_VOTES_DISABLED: '1'}, {now})).status, 503);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_votes').get().n, 0);
  sqlite.exec('DROP TABLE site_snapshot_current');
  assert.equal((await couponVotesFetch(request(body()), env, {now})).status, 503);
 } finally {sqlite.close();}
});

test('reader fails closed on missing D1 table, invalid response or truncated vote history', async () => {
 const {sqlite, query} = setup();
 try {
  sqlite.exec('DROP TABLE coupon_votes');
  await assert.rejects(readCouponVotes(query, {now}));
  await assert.rejects(readCouponVotes(async () => ({}), {now}));
  await assert.rejects(readCouponVotes(async () => ({results: Array(100001)}), {now}));
 } finally {sqlite.close();}
});

test('worker dispatch exposes the vote endpoint before unrelated handlers', async () => {
 assert.equal((await worker.fetch(request(body()), {COUPON_VOTES_DISABLED: '1'}, {})).status, 503);
});

// V2-11526 / KC-03: complete the offline vote contract in the existing CI suite.
for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
 test(`KC-03 lưu phiếu: ${platform} dùng được và báo chết -> giữ đúng mã, loại và giờ`, async () => {
  const {sqlite, snapshot, env} = setup();
  try {
   const item = snapshot.shelves.find(shelf => shelf.id === 'vouchers-' + platform).items[0];
   const eventId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
   const payload = {eventId, couponId: item.id, type: 'used_success'};
   assert.equal((await couponVotesFetch(request(payload), env, {now})).status, 204);
   // A retry cannot change the original vote's type, timestamp or coupon.
   assert.equal((await couponVotesFetch(request({...payload, type: 'report_dead'}), env, {now: now + 1})).status, 204);
   assert.equal((await couponVotesFetch(request({...payload, eventId: body(1).eventId, type: 'report_dead'}), env, {now})).status, 204);
   assert.deepEqual((await readCouponVotes(async (sql, args) => ({results: sqlite.prepare(sql).all(...args)}), {now})).events.map(row => ({...row})), [
    {id: body(1).eventId, coupon_id: item.id.slice(platform.length + 1), platform, type: 'report_dead', created_at: new Date(now).toISOString()},
    {id: eventId.toLowerCase(), coupon_id: item.id.slice(platform.length + 1), platform, type: 'used_success', created_at: new Date(now).toISOString()}
   ]);
  } finally {sqlite.close();}
 });
}

for (const [name, change] of [
 ['thiếu nguồn', item => {delete item.source;}],
 ['giờ kiểm ở tương lai', item => {item.source.checkedAt = new Date(now + 1).toISOString();}],
 ['hết hạn đúng hiện tại', item => {item.expiresAt = new Date(now).toISOString();}],
 ['thiếu mã', item => {delete item.code;}],
 ['chưa có affiliate', item => {item.status = 'NEEDS_AFFILIATE';}],
 ['sai sàn', item => {item.platform = 'unknown';}],
 ['sai tiền tố định danh', item => {item.id = 'tiki:TESTONLY_shopee_38';}]
]) {
 test(`KC-03 điều kiện mã: ${name} -> từ chối và không ghi phiếu`, async () => {
  const {sqlite, snapshot, save, env} = setup();
  try {
   const item = snapshot.shelves[0].items.find(item => item.id === body().couponId);
   change(item); save();
   assert.equal((await couponVotesFetch(request({...body(), couponId: item.id}), env, {now})).status, 409);
   assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_votes').get().n, 0);
  } finally {sqlite.close();}
 });
}

test('KC-03 điều kiện mã: giờ kiểm đúng hiện tại, còn hạn một mili giây -> nhận phiếu', async () => {
 const {sqlite, snapshot, save, env} = setup();
 try {
  const item = snapshot.shelves[0].items.find(item => item.id === body().couponId);
  item.source.checkedAt = new Date(now).toISOString();
  item.expiresAt = new Date(now + 1).toISOString(); save();
  assert.equal((await couponVotesFetch(request(body()), env, {now})).status, 204);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_votes').get().n, 1);
 } finally {sqlite.close();}
});

test('KC-03 nội dung: JSON hỏng, thiếu trường và dữ liệu cá nhân -> không ghi phiếu', async () => {
 const {sqlite, env} = setup();
 try {
  const rawRequest = raw => new Request('https://jayt.local/studio-api/coupon-vote', {
   method: 'POST', headers: {Origin: 'https://jayt.local', 'Content-Type': 'application/json'}, body: raw
  });
  for (const raw of ['{', 'null', '[]', ...['eventId', 'couponId', 'type'].map(key => {
   const payload = body(); delete payload[key]; return JSON.stringify(payload);
  }), JSON.stringify({...body(), visitorId: 'private'})]) {
   assert.equal((await couponVotesFetch(rawRequest(raw), env, {now})).status, 400);
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_votes').get().n, 0);
 } finally {sqlite.close();}
});

test('KC-03 giới hạn tải: 512 ký tự -> nhận; 513 hoặc khai báo quá ngưỡng -> không ghi thêm', async () => {
 const {sqlite, env} = setup();
 try {
  const rawRequest = (size, headers = {}) => new Request('https://jayt.local/studio-api/coupon-vote', {
   method: 'POST', headers: {Origin: 'https://jayt.local', 'Content-Type': 'application/json', ...headers},
   body: JSON.stringify(body()).padEnd(size, ' ')
  });
  assert.equal((await couponVotesFetch(rawRequest(512), env, {now})).status, 204);
  assert.equal((await couponVotesFetch(rawRequest(513), env, {now})).status, 413);
  assert.equal((await couponVotesFetch(rawRequest(512, {'Content-Length': '513'}), env, {now})).status, 403);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_votes').get().n, 1);
 } finally {sqlite.close();}
});

test('KC-03 lưu trữ: bảng phiếu lỗi -> báo không khả dụng, giữ snapshot đã chấp nhận', async () => {
 const {sqlite, env} = setup();
 try {
  const before = sqlite.prepare('SELECT payload FROM site_snapshot_current').get().payload;
  sqlite.exec('DROP TABLE coupon_votes');
  const response = await couponVotesFetch(request(body()), env, {now});
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(sqlite.prepare('SELECT payload FROM site_snapshot_current').get().payload, before);
 } finally {sqlite.close();}
});

async function checkVoteWindow(reader) {
 const {sqlite, query} = setup();
 try {
  const offsets = [-7200001, -7200000, -1, 0, 1];
  for (const [i, offset] of offsets.entries()) sqlite.prepare('INSERT INTO coupon_votes VALUES (?, ?, ?, ?, ?)')
   .run(String(i), 'fixture', 'shopee', 'report_dead', new Date(now + offset).toISOString());
  assert.deepEqual((await reader(query, {now})).events.map(row => row.id), ['1', '2', '3']);
 } finally {sqlite.close();}
}

test('KC-03 cửa sổ phiếu: hai ranh giới được nhận, cũ và tương lai một mili giây bị loại', async () => {
 await checkVoteWindow(readCouponVotes);
});

test('KC-03 đột biến: bỏ ranh giới hai giờ -> test cửa sổ bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/coupon-votes.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('created_at >= ?', 'created_at > ?');
 assert.notEqual(mutated, source);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 await assert.rejects(checkVoteWindow(copy.readCouponVotes), {code: 'ERR_ASSERTION'});
});
