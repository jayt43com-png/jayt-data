import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {communityForSnapshot, readCommunity} from '../lib/community.mjs';
import {communityFetch, recordCommunity} from '../src/community.js';
import {snapshotFetch} from '../src/snapshot.js';
import {trafficFetch} from '../src/traffic.js';
import {trafficDay} from '../lib/traffic.mjs';
import {schemaErrors, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const seed = JSON.parse(await readFile('tests/fixtures/V2-317/events.json', 'utf8'));
const as_of = new Date(now).toISOString();
async function fixture() {
 const input = await snapshotSample();
 for (const row of input.feeds.coupons.records) row.code += '-' + row.platform;
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const item = snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items).find(i => i.status === 'AVAILABLE');
 return {input, snapshot, item};
}
function counts(item, total = 20) {
 return {as_of, rows: [{coupon_id: item.id, type: seed.type, day: trafficDay(now), total}]};
}
function database(snapshot) {
 const sqlite = new DatabaseSync(':memory:');
 return readFile('migrations/v2-317-community.sql', 'utf8').then(sql => {
  sqlite.exec(sql); sqlite.exec(sql);
  const query = async (sql, args = []) => sql.trim().startsWith('SELECT') ? {results: sqlite.prepare(sql).all(...args)} : sqlite.prepare(sql).run(...args);
  const db = {prepare(sql) { let args = []; return {bind(...values) {args = values; return this;},
   async run() {return sqlite.prepare(sql).run(...args);}, async first() {return {payload: JSON.stringify({snapshot})};}}; }};
  return {sqlite, query, env: {JAYT_DATA_DB: db}};
 });
}
const request = (body, headers = {}) => new Request('https://jayt.local/studio-api/copy-code', {
 method: 'POST', headers: {Origin: 'https://jayt.local', ...headers}, body: JSON.stringify(body)});

test('ngưỡng: null, 19/20, 20/20, 21/20 -> snapshot ẩn hoặc số nguyên chính xác', async () => {
 const {input, item} = await fixture();
 for (const [minimum, total, expected] of [[null, 20, undefined], [20, 19, undefined], [20, 20, 20], [20, 21, 21]]) {
  const result = buildSnapshot({...input, communityCounts: counts(item, total)}, {now, allowFixtures: true, communityMinimum: minimum});
  assert.deepEqual(result.community, expected === undefined ? undefined : {[item.code]: {copies_24h: expected, as_of}});
 }
 assert.equal(buildSnapshot({...input, communityCounts: counts(item)}, {now, allowFixtures: true}).community, undefined);
});
test('nguồn: thiếu, cũ, tương lai, sai tổng, trùng nhóm -> không phát community', async () => {
 const {snapshot, item} = await fixture(), valid = counts(item);
 for (const bad of [undefined, {}, {...valid, as_of: new Date(now - 1).toISOString()}, {...valid, as_of: new Date(now + 1).toISOString()},
  {...valid, rows: []}, {...valid, rows: [valid.rows[0], valid.rows[0]]},
  ...[0, -1, 19.99, '20', Number.MAX_SAFE_INTEGER + 1].map(total => counts(item, total)),
  {...valid, rows: [{...valid.rows[0], day: '2026-02-31'}]}, {...valid, rows: [{...valid.rows[0], email: 'private@example.com'}]}])
  assert.equal(communityForSnapshot(snapshot, bad, 20, {now}), undefined);
 for (const minimum of [0, -1, 1.5, '20']) assert.equal(communityForSnapshot(snapshot, valid, minimum, {now}), undefined);
});
test('danh tính: trùng code khác id, mã lạ, hôm qua, go -> không tăng số chép hôm nay', async () => {
 const {snapshot, item} = await fixture(), valid = counts(item);
 for (const changes of [{coupon_id: 'unknown'}, {type: 'go'}, {day: trafficDay(now - 86400000)}])
  assert.equal(communityForSnapshot(snapshot, {...valid, rows: [{...valid.rows[0], ...changes}]}, 20, {now}), undefined);
 const target = snapshot.shelves.find(s => s.id.startsWith('vouchers-') && s.items.length);
 target.items.push({...item, id: item.id + '-other-shop'});
 assert.equal(communityForSnapshot(snapshot, valid, 20, {now}), undefined);
 target.items.pop(); item.code = 'MÃ,ĐÚNG';
 assert.deepEqual(communityForSnapshot(snapshot, valid, 20, {now}), {'MÃ,ĐÚNG': {copies_24h: 20, as_of}});
});
test('biên tải: quá giới hạn và toàn bản ghi lỗi -> ẩn; tổng lớn hợp lệ -> giữ đúng', async () => {
 const {snapshot, item} = await fixture(), valid = counts(item);
 assert.equal(communityForSnapshot(snapshot, {...valid, rows: Array(100001).fill(valid.rows[0])}, 20, {now}), undefined);
 assert.equal(communityForSnapshot(snapshot, {...valid, rows: Array(1000).fill(null)}, 20, {now}), undefined);
 assert.equal(communityForSnapshot(snapshot, counts(item, 90000), 20, {now})[item.code].copies_24h, 90000);
 await assert.rejects(readCommunity(async () => ({results: Array(100001).fill({})}), {now}), /HELD/);
});
test('quyền riêng tư: endpoint chỉ nhận couponId đã xuất bản; không lưu dữ liệu cá nhân', async () => {
 const {snapshot, item} = await fixture(); snapshot.fixtureOnly = false;
 const {sqlite, env, query} = await database(snapshot);
 try {
  for (let i = 0; i < 20; i++) assert.equal((await communityFetch(request({couponId: item.id}, {
   Cookie: 'secret', 'CF-Connecting-IP': '203.0.113.1', 'User-Agent': 'private phone', Referer: 'https://example.com/?email=secret'}), env, {now})).status, 204);
  for (const body of [{couponId: item.id, email: 'secret'}, {couponId: 'private@example.com'}, {}, null])
   assert.ok([400, 409].includes((await communityFetch(request(body), env, {now})).status));
  const aggregate = await readCommunity(query, {now});
  assert.equal(aggregate.rows[0].total, 20);
  const output = communityForSnapshot(snapshot, aggregate, 20, {now});
  assert.equal(output[item.code].copies_24h, 20);
  const stored = sqlite.prepare('SELECT * FROM community_events').all();
  assert.deepEqual(Object.keys(stored[0]).sort(), ['coupon_id', 'observed_at', 'type']);
  assert.doesNotMatch(JSON.stringify([stored, aggregate, output]), /secret|203\.0\.113|private|@|Cookie|https?:/i);
 } finally {sqlite.close();}
});
test('thu thập: bot, quyền riêng tư, khác origin, fixture, hết hạn -> không đếm', async () => {
 const {snapshot, item} = await fixture(); snapshot.fixtureOnly = false;
 const {sqlite, env} = await database(snapshot);
 try {
  for (const headers of [{'User-Agent': 'Googlebot'}, {DNT: '1'}, {'Sec-GPC': '1'}, {'Sec-Purpose': 'prefetch'}])
   await communityFetch(request({couponId: item.id}, headers), env, {now});
  assert.equal((await communityFetch(request({couponId: item.id}, {Origin: 'https://other.test'}), env, {now})).status, 403);
  assert.equal((await communityFetch(new Request('https://jayt.local/studio-api/copy-code'), env, {now})).status, 405);
  assert.equal((await communityFetch(request({couponId: item.id}), {...env, TRAFFIC_DISABLED: '1'}, {now})).status, 503);
  snapshot.fixtureOnly = true;
  assert.equal((await communityFetch(request({couponId: item.id}), env, {now})).status, 409);
  snapshot.fixtureOnly = false; item.expiresAt = as_of;
  assert.equal((await communityFetch(request({couponId: item.id}), env, {now})).status, 409);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_events').get().n, 0);
 } finally {sqlite.close();}
});
test('cửa sổ: đúng 24h bị loại, tương lai không tính, go tách copy theo ngày', async () => {
 const {snapshot, item} = await fixture(), {sqlite, env, query} = await database(snapshot);
 try {
  for (const [type, clock] of [['copy_code', now], ['go', now], ['copy_code', now - 86400000], ['copy_code', now + 1]])
   await recordCommunity(request({}), env, {couponId: item.id, type, now: clock});
  const result = await readCommunity(query, {now});
  assert.deepEqual(result.rows.map(row => [row.type, row.day, row.total]).sort(), [['copy_code', trafficDay(now), 1], ['go', trafficDay(now), 1]]);
  assert.equal(communityForSnapshot(snapshot, result, 1, {now})[item.code].copies_24h, 1);
 } finally {sqlite.close();}
});
test('schema và quay lui: thừa dữ liệu cá nhân, thiếu giờ, phân số -> lỗi; ngưỡng null ẩn bundle cũ', async () => {
 const {snapshot, item} = await fixture();
 const output = {...snapshot, community: {[item.code]: {copies_24h: 20, as_of}}};
 assert.deepEqual(schemaErrors(output, schema), []);
 for (const value of [{copies_24h: 20}, {copies_24h: 19.5, as_of}, {copies_24h: 20, as_of, visitor: 'secret'}])
  assert.ok(schemaErrors({...snapshot, community: {[item.code]: value}}, schema).length);
 assert.equal(currentSnapshot(output, {now}).community, undefined);
});
test('nối /go: chuyển affiliate giữ nguyên và ghi go tách khỏi copy', async () => {
 const {snapshot, item, input} = await fixture(); snapshot.fixtureOnly = false;
 for (const link of input.links) {link.fixtureOnly = false; link.redirect_report.fixtureOnly = false; link.redirect_report.mode = 'HOST';}
 const {sqlite, env} = await database(snapshot);
 // The existing traffic table is independent of the new event source.
 sqlite.exec(await readFile('migrations/v2-292-traffic.sql', 'utf8'));
 try {
  const response = await snapshotFetch(new Request('https://jayt.local' + item.goPath), {data: snapshot, routes: input.links, now, env});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), input.links.find(link => link.goPath === item.goPath).aff_link);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM community_events WHERE type = 'go'").get().n, 1);
 } finally {sqlite.close();}
});
test('nối recordCommunity: có/không waitUntil, ghi thành công/lỗi -> giữ affiliate và xử lý hàng đợi', async t => {
 const warning = t.mock.method(console, 'warn', () => {});
 for (const background of [false, true]) for (const unavailable of [false, true]) {
  const {snapshot, item, input} = await fixture(); snapshot.fixtureOnly = false;
  for (const link of input.links) {link.fixtureOnly = false; link.redirect_report.fixtureOnly = false; link.redirect_report.mode = 'HOST';}
  const {sqlite, env} = await database(snapshot), pending = [];
  sqlite.exec(await readFile('migrations/v2-292-traffic.sql', 'utf8'));
  if (unavailable) sqlite.exec('DROP TABLE community_events');
  try {
   const ctx = background ? {waitUntil(task) {pending.push(task);}} : undefined;
   const response = await snapshotFetch(new Request('https://jayt.local' + item.goPath), {data: snapshot, routes: input.links, now, env, ctx});
   await Promise.all(pending);
   assert.equal(response.status, 302);
   assert.equal(response.headers.get('Location'), input.links.find(link => link.goPath === item.goPath).aff_link);
   assert.equal(pending.length, background ? 2 : 0);
   if (!unavailable) assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM community_events WHERE type = 'go'").get().n, 1);
  } finally {sqlite.close();}
 }
 assert.deepEqual(warning.mock.calls.map(call => call.arguments), [['COMMUNITY_WRITE_UNAVAILABLE'], ['COMMUNITY_WRITE_UNAVAILABLE']]);
});

test('hàng đợi đầy: chặn ghi, giữ affiliate; kỳ gộp xóa quá hạn để phục hồi', async () => {
 const {snapshot, item} = await fixture(); snapshot.fixtureOnly = false;
 const {sqlite, env, query} = await database(snapshot);
 try {
  sqlite.exec('DROP TRIGGER community_capacity');
  sqlite.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000)
   INSERT INTO community_events SELECT 'fixture', 'copy_code', '${as_of}' FROM n`);
  sqlite.exec(await readFile('migrations/v2-317-community.sql', 'utf8'));
  assert.equal((await communityFetch(request({couponId: item.id}), env, {now})).status, 503);
  await readCommunity(query, {now: now + 86400000});
  assert.equal((await communityFetch(request({couponId: item.id}), env, {now})).status, 204);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_events').get().n, 1);
  assert.equal((await trafficFetch(request({couponId: item.id}), {...env, TRAFFIC_DISABLED: '1'})).status, 503);
 } finally {sqlite.close();}
});
