import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {resolverSample, now} from '../fixtures/link-resolver.sample.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import {resolverFetch} from '../src/resolve.js';
import {trafficItem} from '../src/traffic.js';
import worker from '../src/index.js';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const migration = await readFile('migrations/v2-292-traffic.sql', 'utf8');
const resolverMigration = await readFile('migrations/0278_resolver_links.sql', 'utf8');
// Existing synthetic receipts exercise production gates only inside this test.
const bundle = () => JSON.parse(JSON.stringify(resolverSample().bundle), (key, value) =>
 key === 'fixtureOnly' ? false : key === 'mode' && value === 'FIXTURE' ? 'HOST' : value);
const request = (path, options = {}) => new Request('https://jayt.local' + path, options);
function setup() {
 const sql = new DatabaseSync(':memory:');
 sql.exec(migration); sql.exec(migration); sql.exec(resolverMigration);
 sql.exec('CREATE TABLE community_events (coupon_id TEXT, type TEXT, observed_at TEXT)');
 const db = {prepare(query) {
  let args = [];
  return {bind(...values) { args = values; return this; },
   async first() { return sql.prepare(query).get(...args); },
   async run() { return sql.prepare(query).run(...args); }};
 }};
 const pending = [], ctx = {waitUntil(task) { pending.push(task); }};
 return {sql, env: {JAYT_DATA_DB: db}, ctx, pending};
}
const total = sql => sql.prepare('SELECT COALESCE(SUM(total), 0) AS n FROM traffic_daily').get().n;
const couponGo = (link, resolver, state, options = {}) => snapshotFetch(request(link.goPath, options.request), {
 data: {fixtureOnly: false, shelves: []}, routes: [], resolver, now, env: state.env, ctx: state.ctx, ...options});
function legacyLink(state, platform = 'tiki') {
 const entry = bundle().links.find(link => link.platform === platform), id = 'a'.repeat(40);
 entry.goPath = '/go/resolve-' + id;
 state.sql.prepare('INSERT INTO resolver_links VALUES (?, ?, ?)').run(id, new Date(now + 3600000).toISOString(), JSON.stringify(entry));
 return entry;
}

for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki']) {
 test(`mã ngoài kệ ${platform}: affiliate hợp lệ -> chuyển hướng và đếm đúng một`, async () => {
  const state = setup(), resolver = bundle(), link = resolver.links.find(link => link.platform === platform);
  try {
   const response = await couponGo(link, resolver, state); await Promise.all(state.pending);
   assert.equal(response.status, 302); assert.equal(response.headers.get('Location'), link.aff_link);
   assert.equal(response.headers.get('Cache-Control'), 'no-store');
   const row = state.sql.prepare('SELECT * FROM traffic_daily').get();
   assert.equal(row?.total, 1); assert.equal(row.platform, platform);
   assert.equal(row.item, await trafficItem(resolver.coupons.find(c => c.source_url === link.destination_url).id, platform));
   assert.equal(state.sql.prepare('SELECT COUNT(*) AS n FROM community_events').get().n, 1);
  } finally { state.sql.close(); }
 });
 test(`resolver cũ ${platform}: affiliate hợp lệ -> chuyển hướng và đếm đúng một`, async () => {
  const state = setup(), entry = legacyLink(state, platform);
  try {
   const response = await resolverFetch(request(entry.goPath), state.env, {now, ctx: state.ctx});
   await Promise.all(state.pending);
   assert.equal(response.status, 302); assert.equal(response.headers.get('Location'), entry.aff_link);
   assert.equal(total(state.sql), 1);
   assert.equal(state.sql.prepare('SELECT platform FROM traffic_daily').get().platform, platform);
  } finally { state.sql.close(); }
 });
}

test('Worker: resolver cũ nhận context thật -> waitUntil ghi đúng một lượt', async context => {
 const state = setup(), entry = legacyLink(state);
 context.mock.timers.enable({apis: ['Date'], now});
 try {
  const response = await worker.fetch(request(entry.goPath), state.env, state.ctx);
  assert.equal(response.status, 302); assert.equal(response.headers.get('Location'), entry.aff_link);
  assert.equal(state.pending.length, 1); await Promise.all(state.pending);
  assert.equal(total(state.sql), 1);
 } finally { context.mock.timers.reset(); state.sql.close(); }
});

test('mã ngoài kệ: mất bằng chứng hoặc đến đúng hạn -> từ chối và không đếm', async () => {
 const state = setup();
 try {
  for (const change of ['missing', 'expired']) {
   const resolver = bundle(), link = resolver.links[0];
   if (change === 'missing') delete link.redirect_report;
   const response = await couponGo(link, resolver, state, change === 'expired' ? {now: now + 3600000} : {});
   assert.equal(response.status, 410);
  }
  await Promise.all(state.pending); assert.equal(total(state.sql), 0);
 } finally { state.sql.close(); }
});

test('resolver cũ: mất bằng chứng hoặc đến đúng hạn -> từ chối và không đếm', async () => {
 const state = setup(), entry = legacyLink(state);
 try {
  assert.equal((await resolverFetch(request(entry.goPath), state.env, {now: now + 3600000})).status, 410);
  delete entry.redirect_report;
  state.sql.prepare('UPDATE resolver_links SET payload = ?').run(JSON.stringify(entry));
  assert.equal((await resolverFetch(request(entry.goPath), state.env, {now})).status, 410);
  assert.equal(total(state.sql), 0);
 } finally { state.sql.close(); }
});

test('đếm bấm: HEAD, POST, bot, tải trước và quyền riêng tư -> không đếm', async () => {
 const state = setup(), resolver = bundle(), link = resolver.links[0], entry = legacyLink(state);
 try {
  for (const headers of [{DNT: '1'}, {'Sec-GPC': '1'}, {'User-Agent': 'Googlebot'}, {'Sec-Purpose': 'prefetch'}]) {
   assert.equal((await couponGo(link, resolver, state, {request: {headers}})).status, 302);
   assert.equal((await resolverFetch(request(entry.goPath, {headers}), state.env, {now, ctx: state.ctx})).status, 302);
  }
  assert.equal((await resolverFetch(request(entry.goPath, {method: 'HEAD'}), state.env, {now})).status, 302);
  assert.equal((await resolverFetch(request(entry.goPath, {method: 'POST'}), state.env, {now})).status, 405);
  assert.equal((await couponGo(link, resolver, state, {request: {method: 'POST'}})).status, 405);
  await Promise.all(state.pending); assert.equal(total(state.sql), 0);
 } finally { state.sql.close(); }
});

test('đếm bấm: lặp cùng mã -> cộng đủ; D1 đầy hoặc thiếu bảng -> vẫn tới affiliate', async () => {
 const state = setup(), resolver = bundle(), link = resolver.links[0], entry = legacyLink(state), warn = console.warn;
 console.warn = () => {};
 try {
  for (let i = 0; i < 20; i++) assert.equal((await couponGo(link, resolver, state)).status, 302);
  await Promise.all(state.pending); assert.equal(total(state.sql), 20);
  state.sql.exec('UPDATE traffic_control SET rows_used = 1000000');
  // A new legacy counter cannot fit, but the existing coupon counter still can.
  let response = await resolverFetch(request(entry.goPath), state.env, {now, ctx: state.ctx});
  assert.equal(response.status, 302); assert.equal(response.headers.get('Location'), entry.aff_link);
  await couponGo(link, resolver, state); await Promise.all(state.pending); assert.equal(total(state.sql), 21);
  state.sql.exec('DROP TABLE traffic_daily');
  const responses = await Promise.all(Array.from({length: 20}, () => resolverFetch(request(entry.goPath), state.env, {now, ctx: state.ctx})));
  await Promise.all(state.pending);
  assert.ok(responses.every(response => response.status === 302 && response.headers.get('Location') === entry.aff_link));
 } finally { console.warn = warn; state.sql.close(); }
});

test('chính sách: hai trang có công bố affiliate, tiếng Việt và HTML đóng đủ -> Worker trả 200', async () => {
 for (const path of ['/terms', '/privacy', '/terms/', '/privacy/']) {
  const response = await worker.fetch(request(path), {}), html = await response.text();
  assert.equal(response.status, 200); assert.match(response.headers.get('Content-Type'), /text\/html; charset=utf-8/);
  assert.match(html, /lang="vi"/); assert.match(html, /name="viewport"/);
  assert.match(html, /hoa hồng/); assert.match(html, /affiliate/); assert.match(html, /liên kết nguồn/);
  assert.doesNotMatch(html, /https?:\/\//);
  const stack = [];
  for (const [, closing, tag] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) {
   if (['meta', 'link', 'br', 'hr'].includes(tag)) continue;
   if (closing) assert.equal(stack.pop(), tag); else stack.push(tag);
  }
  assert.deepEqual(stack, []);
 }
 const html = await (await worker.fetch(request('/privacy'), {})).text();
 assert.match(html, /DNT: 1/); assert.match(html, /Sec-GPC: 1/); assert.match(html, /loại khỏi bộ đếm/);
});

test('chính sách: HEAD, phương thức sai, trang vắng và query lạ -> đúng hợp đồng', async () => {
 const head = await worker.fetch(request('/privacy', {method: 'HEAD'}), {});
 assert.equal(head.status, 200); assert.equal(await head.text(), '');
 assert.equal((await worker.fetch(request('/terms', {method: 'POST'}), {})).status, 405);
 assert.equal((await worker.fetch(request('/unknown-policy'), {})).status, 404);
 const html = await (await worker.fetch(request('/terms?next=https://evil.test/private'), {})).text();
 assert.doesNotMatch(html, /evil|private/);
});

test('chính sách: tải 100 yêu cầu -> nội dung nhất quán và không truy cập D1', async () => {
 const responses = await Promise.all(Array.from({length: 100}, () => worker.fetch(request('/privacy'), {
  JAYT_DATA_DB: {prepare() { throw Error('POLICY_MUST_NOT_QUERY_D1'); }}
 })));
 assert.ok(responses.every(response => response.status === 200));
 const bodies = await Promise.all(responses.map(response => response.text()));
 assert.equal(new Set(bodies).size, 1);
});

test('triển khai: migration bộ đếm trước Worker và kiểm mới trong workflow -> nối vào kỳ thật', async () => {
 const workflow = await readFile('.github/workflows/deploy-workers.yml', 'utf8');
 const apply = workflow.indexOf('--file migrations/v2-292-traffic.sql');
 assert.ok(apply > 0 && apply < workflow.indexOf('- name: Deploy jayt-data worker'));
 assert.match(workflow, /node --test tests\/go-click-disclosure\.test\.mjs/);
 assert.match(await readFile('.github/workflows/traffic-daily.yml', 'utf8'), /node scripts\/traffic-snapshot-job\.mjs/);
});
