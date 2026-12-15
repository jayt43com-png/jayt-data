import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {recordTraffic, trafficFetch, trafficItem} from '../src/traffic.js';
import {trafficDay, trafficSnapshot, currentTraffic, trafficSource} from '../lib/traffic.mjs';
import {runTrafficSnapshot} from '../scripts/traffic-snapshot-job.mjs';
import {buildDashboardData} from '../scripts/build-dashboard.mjs';
import {selectDeals} from '../scripts/deal-selector.mjs';
import {dealSelectorSample, now as sampleNow} from '../fixtures/deal-selector.sample.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import {runInNewContext} from 'node:vm';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const migration = await readFile('migrations/v2-292-traffic.sql', 'utf8');
const now = Date.parse('2026-11-09T18:00:00Z');
const startedAt = '2026-11-08T00:00:00.000Z';
function setup() {
 const sqlite = new DatabaseSync(':memory:'); sqlite.exec(migration); sqlite.exec(migration);
 sqlite.prepare('UPDATE traffic_control SET started_at = ?').run(startedAt);
 const db = {prepare(sql) {
  let args = [];
  const statement = {bind(...values) { args = values; return statement; },
   async run() { return sqlite.prepare(sql).run(...args); },
   async first() { return sqlite.prepare(sql).get(...args); },
   async all() { return {results: sqlite.prepare(sql).all(...args)}; }};
  return statement;
 }};
 const query = async (sql, args = []) => /^(SELECT|WITH)/i.test(sql.trim()) ? {results: sqlite.prepare(sql).all(...args)} : {results: [], ...sqlite.prepare(sql).run(...args)};
 return {sqlite, db, query, env: {JAYT_DATA_DB: db}};
}
const request = (headers = {}) => new Request('https://jayt.local/go/snapshot-TESTONLY', {headers: {'User-Agent': 'Mozilla Mobile', ...headers}});
const rows = sqlite => sqlite.prepare('SELECT * FROM traffic_daily').all();

test('200 synthetic requests: exact VN days, platforms, items, sources, devices and funnel', async () => {
 const {sqlite, env} = setup();
 try {
  const requests = Array.from({length: 200}, (_, i) => i);
  for (const i of requests) {
   await recordTraffic(request({Referer: i % 2 ? 'https://google.com/search?q=private' : 'https://facebook.com/private'}), env,
    {kind: i < 120 ? 'view' : 'click', platform: ['Shopee', 'TikTok Shop', 'Lazada', 'Tiki'][i % 4], id: 'TESTONLY-' + i % 4,
     now: i % 2 ? now : now - 86400000});
  }
  const snapshot = trafficSnapshot(rows(sqlite), {now, startedAt, fixtureOnly: true});
  assert.deepEqual(Object.keys(snapshot.days).sort(), ['2026-11-09', '2026-11-10']);
  const count = predicate => requests.filter(predicate).length;
  for (const [date, day] of Object.entries(snapshot.days)) {
   const onDay = i => trafficDay(i % 2 ? now : now - 86400000) === date;
   const views = count(i => onDay(i) && i < 120), clicks = count(i => onDay(i) && i >= 120);
   assert.equal(day.views, views); assert.equal(day.clicks, clicks); assert.equal(day.clicksPerView, clicks / views);
   assert.equal(day.byDevice.mobile.clicks, clicks);
  }
  for (const [date, platform, remainder] of [['2026-11-10', 'tiktokshop', 1], ['2026-11-10', 'tiki', 3],
   ['2026-11-09', 'shopee', 0], ['2026-11-09', 'lazada', 2]])
   assert.equal(snapshot.days[date].byPlatform[platform].clicks, count(i => i >= 120 && i % 4 === remainder));
  assert.equal(snapshot.days['2026-11-10'].byItem[await trafficItem('TESTONLY-3', 'Tiki')].clicks, count(i => i >= 120 && i % 4 === 3));
  assert.equal(snapshot.days['2026-11-10'].bySource.search.clicks, count(i => i >= 120 && i % 2 === 1));
  assert.equal(snapshot.days['2026-11-09'].bySource.social.clicks, count(i => i >= 120 && i % 2 === 0));
  assert.equal(currentTraffic(snapshot, now), null, 'fixtures cannot become real OPC counts');
 } finally { sqlite.close(); }
});

test('IP, cookies, full agents, URLs and body identifiers never reach storage or output; grep gate', async () => {
 const {sqlite, env} = setup();
 try {
  await recordTraffic(request({'CF-Connecting-IP': '203.0.113.52', 'X-Forwarded-For': '203.0.113.53', Cookie: 'advertising=PRIVATE',
   Referer: 'https://google.com/?email=private@example.com', 'User-Agent': 'PrivateDevice Mobile 123'}), env,
   {kind: 'click', platform: 'Tiki', id: 'TESTONLY', now});
  const response = await trafficFetch(new Request('https://jayt.local/studio-api/view', {method: 'POST', headers: {Origin: 'https://jayt.local'},
   body: JSON.stringify({source: 'private@example.com', identity: 'PERSONAL'})}), env);
  assert.equal(response.status, 204);
  const stored = JSON.stringify(rows(sqlite));
  assert.doesNotMatch(stored, /203\.0\.113|PRIVATE|PrivateDevice|PERSONAL|@|https?:|Cookie/i);
  for (const file of ['src/traffic.js', 'lib/traffic.mjs', 'traffic-client.js', 'migrations/v2-292-traffic.sql']) {
   const source = await readFile(file, 'utf8');
   assert.doesNotMatch(source, /CF-Connecting-IP|X-Forwarded-For|headers\.get\(['"]Cookie|document\.cookie|localStorage|sessionStorage|set-cookie/i, file);
  }
 } finally { sqlite.close(); }
});

test('bot, prefetch, privacy opt-outs, wrong methods and cross-site beacons add no counts', async () => {
 const {sqlite, env} = setup();
 try {
  for (const headers of [{'User-Agent': 'Googlebot'}, {'Sec-Purpose': 'prefetch'}, {DNT: '1'}, {'Sec-GPC': '1'}])
   await recordTraffic(request(headers), env, {kind: 'view', now});
  await recordTraffic(request(), {...env, TRAFFIC_DISABLED: '1'}, {kind: 'view', now});
  assert.equal((await trafficFetch(new Request('https://jayt.local/studio-api/view'), env)).status, 405);
  assert.equal((await trafficFetch(new Request('https://jayt.local/studio-api/view', {method: 'POST', headers: {Origin: 'https://evil.test'}}), env)).status, 403);
  assert.equal(rows(sqlite).length, 0);
  sqlite.exec('UPDATE traffic_control SET enabled = 0');
  await recordTraffic(request(), env, {kind: 'view', now}); assert.equal(rows(sqlite).length, 0);
  assert.equal(trafficSource('https://google.com.evil.test', 'https://jayt.local'), 'other');
 } finally { sqlite.close(); }
});

test('hard capacity is atomic; existing counters still work; TTL and snapshot rollback', async () => {
 const {sqlite, env, query} = setup(), dir = await mkdtemp(join(tmpdir(), 'traffic-'));
 try {
  await recordTraffic(request(), env, {kind: 'view', now});
  sqlite.exec('UPDATE traffic_control SET rows_used = 1000000');
  await assert.rejects(recordTraffic(request(), env, {kind: 'click', id: 'new', now}), /TRAFFIC_CAPACITY/);
  await recordTraffic(request(), env, {kind: 'view', now});
  assert.equal(rows(sqlite)[0].total, 2);
  sqlite.exec('UPDATE traffic_control SET rows_used = 1');
  await recordTraffic(request(), env, {kind: 'view', now: now - 35 * 86400000});
  const outputFile = join(dir, 'traffic-snapshot.json');
  const accepted = await runTrafficSnapshot({query, now, outputFile});
  assert.equal(accepted.days[trafficDay(now)].views, 2);
  assert.equal(rows(sqlite).length, 1); assert.equal(sqlite.prepare('SELECT rows_used FROM traffic_control').get().rows_used, 1);
  const original = await readFile(outputFile, 'utf8');
  await assert.rejects(runTrafficSnapshot({query: async () => { throw Error('D1 unavailable'); }, now, outputFile}));
  assert.equal(await readFile(outputFile, 'utf8'), original);
  await runTrafficSnapshot({query, now, outputFile});
  assert.equal(await readFile(outputFile + '.previous', 'utf8'), original);
  const overBudget = async (sql, args) => sql.startsWith('SELECT COUNT') ? {results: [{n: 3500000}]} : query(sql, args);
  await assert.rejects(runTrafficSnapshot({query: overBudget, now, outputFile}), /D1_ROW_BUDGET/);
  assert.equal(await readFile(outputFile, 'utf8'), original);
 } finally { sqlite.close(); await rm(dir, {recursive: true, force: true}); }
});

test('real counter snapshot reaches OPC; stale, tampered and fixture snapshots do not', async () => {
 const {sqlite, env, query} = setup(), dir = await mkdtemp(join(tmpdir(), 'traffic-opc-'));
 try {
  await recordTraffic(request(), env, {kind: 'view', now});
  await recordTraffic(request(), env, {kind: 'click', platform: 'Shopee', id: 'TESTONLY', now});
  const traffic = await runTrafficSnapshot({query, now, outputFile: join(dir, 'traffic-snapshot.json')});
  const data = buildDashboardData({traffic, now});
  assert.equal(data.go.todayClicks, 1); assert.equal(data.go.views, 1); assert.equal(data.go.byPlatform.shopee, 1);
  assert.equal(data.go.clicksPerView, 1);
  assert.deepEqual(data.go.bySource.direct, {views: 1, clicks: 1});
  assert.deepEqual(data.go.bySource.search, {views: 0, clicks: 0});
  assert.deepEqual(data.go.byDevice.mobile, {views: 1, clicks: 1});
  assert.deepEqual(buildDashboardData({now}).go.byDevice.mobile, {views: null, clicks: null});
  for (const invalid of [{...traffic, fixtureOnly: true}, {...traffic, generatedAt: 'invalid'}, {...traffic, generatedAt: new Date(now - 27 * 3600000).toISOString()},
   {...traffic, days: {...traffic.days, [trafficDay(now)]: {...traffic.days[trafficDay(now)], clicks: 500}}}])
   assert.equal(buildDashboardData({traffic: invalid, now}).go.todayClicks, null);
  assert.throws(() => trafficSnapshot([{...rows(sqlite)[0], item: 'private@example.com'}], {now, startedAt}), /HONESTY/);
 } finally { sqlite.close(); await rm(dir, {recursive: true, force: true}); }
});

test('honesty rejects invalid dates, impossible dimensions, unsafe totals and pre-measurement rows', () => {
 const row = {day: trafficDay(now), kind: 'view', platform: 'site', item: 'page', source: 'direct', device: 'mobile', total: 1};
 for (const changed of [{day: '2026-02-31'}, {day: '2026-11-07'}, {platform: 'shopee'}, {kind: 'click'},
  {item: 'a'.repeat(32)}]) {
  assert.throws(() => trafficSnapshot([{...row, ...changed}], {now, startedAt}), /HONESTY/);
 }
 assert.throws(() => trafficSnapshot([{...row, total: Number.MAX_SAFE_INTEGER}, row], {now, startedAt}), /HONESTY/);
 const snapshot = trafficSnapshot([row], {now, startedAt});
 const day = snapshot.days[row.day];
 assert.equal(currentTraffic({...snapshot, days: {...snapshot.days, '2026-11-11': day}}, now), null);
 assert.equal(currentTraffic({...snapshot, days: {...snapshot.days, '2026-02-31': day}}, now), null);
 assert.equal(currentTraffic({...snapshot, days: {[row.day]: {...day, byPlatform: {shopee: {views: 1, clicks: 0}}}}}, now), null);
 assert.equal(currentTraffic({...snapshot, days: {[row.day]: {...day, byDevice: []}}}, now), null);
 assert.equal(currentTraffic(snapshot, now + 86400000), null, 'yesterday cannot invent today counters');
});

test('invalid database counts hold publication and preserve the accepted snapshot', async () => {
 const {sqlite, env, query} = setup(), dir = await mkdtemp(join(tmpdir(), 'traffic-budget-'));
 try {
  await recordTraffic(request(), env, {kind: 'view', now});
  const outputFile = join(dir, 'traffic-snapshot.json');
  await runTrafficSnapshot({query, now, outputFile});
  const original = await readFile(outputFile, 'utf8');
  for (const n of [undefined, null, -1, '100', Number.MAX_SAFE_INTEGER + 1]) {
   const invalid = async (sql, args) => sql.startsWith('SELECT COUNT') ? {results: [{n}]} : query(sql, args);
   await assert.rejects(runTrafficSnapshot({query: invalid, now, outputFile}), /D1_ROW_COUNT_INVALID/);
   assert.equal(await readFile(outputFile, 'utf8'), original);
  }
 } finally { sqlite.close(); await rm(dir, {recursive: true, force: true}); }
});

test('only verified successful snapshot redirects count, including waitUntil; failure preserves affiliate action', async () => {
 const {sqlite, env} = setup();
 try {
  const input = await snapshotSample(), data = buildSnapshot(input, {now: snapshotNow, allowFixtures: true}), routes = input.links;
  data.fixtureOnly = false;
  for (const link of routes) { link.fixtureOnly = false; link.redirect_report.fixtureOnly = false; link.redirect_report.mode = 'HOST'; }
  const item = data.shelves.flatMap(s => s.items).find(item => item.goPath), pending = [];
  const req = new Request('https://jayt.local' + item.goPath);
  const response = await snapshotFetch(req, {data, routes, now: snapshotNow, env, ctx: {waitUntil(task) { pending.push(task); }}});
  assert.equal(response.status, 302); await Promise.all(pending);
  assert.equal(rows(sqlite).reduce((sum, row) => sum + row.total, 0), 1);
  const rawId = item.id.slice(item.platform.length + 1);
  assert.equal(rows(sqlite)[0].item, await trafficItem(rawId, routes.find(route => route.goPath === item.goPath).platform));
  assert.equal(response.headers.get('Location'), routes.find(route => route.goPath === item.goPath).aff_link);
  assert.equal((await snapshotFetch(req, {data, routes, now: snapshotNow + 10 * 86400000, env})).status, 410);
  assert.equal(rows(sqlite).reduce((sum, row) => sum + row.total, 0), 1);
  const broken = {JAYT_DATA_DB: {prepare() { throw Error('private failure'); }}};
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await snapshotFetch(req, {data, routes, now: snapshotNow, env: broken})).status, 302); }
  finally { console.warn = warn; }
 } finally { sqlite.close(); }
});

test('browser signal sends one view after visible render, without advertising storage or refresh inflation', async () => {
 const code = (await readFile('traffic-client.js', 'utf8')).replace(/^import[^\n]*\n/, '').replace('export function', 'function');
 const calls = [], context = {document: {visibilityState: 'hidden', referrer: 'https://google.com/search?q=private'}, navigator: {},
  location: {origin: 'https://jayt.local'}, trafficSource, fetch: (...args) => { calls.push(args); return Promise.resolve(); }};
 runInNewContext(code + '\nsignalPageView();', context); assert.equal(calls.length, 0);
 context.document.visibilityState = 'visible';
 runInNewContext('signalPageView(); signalPageView();', context);
 assert.equal(calls.length, 1); assert.equal(calls[0][0], '/studio-api/view');
 assert.equal(calls[0][1].body, '{"source":"search"}'); assert.equal(calls[0][1].credentials, 'omit');
});

test('accepted behavior raises eligible deals only; stale data leaves ranking unchanged', async () => {
 const input = await dealSelectorSample(), baseline = selectDeals(input, {now: sampleNow, allowFixtures: true});
 const row = baseline.ranking[0], hash = await trafficItem(row.id, row.platform);
 const traffic = trafficSnapshot([{day: trafficDay(sampleNow), kind: 'click', platform: row.platform, item: hash, source: 'internal', device: 'mobile', total: 100}],
  {now: sampleNow, startedAt: new Date(sampleNow - 86400000).toISOString()});
 const changed = selectDeals(input, {now: sampleNow, allowFixtures: true, traffic});
 assert.equal(changed.ranking.find(item => item.id === row.id).score, row.score + 66);
 assert.deepEqual(new Set(changed.ranking.map(item => item.id)), new Set(baseline.ranking.map(item => item.id)));
 assert.deepEqual(selectDeals(input, {now: sampleNow, allowFixtures: true, traffic: {...traffic, fixtureOnly: true}}), baseline);
});

test('15/12 giam doc D1: nho so dem theo bang, 5-7 ngay dem lai, bang moi dem ngay, gan tran thi dem moi ngay', async () => {
 const {sqlite, query} = setup(), dir = await mkdtemp(join(tmpdir(), 'traffic-bang-')), truoc = process.env.JAYT_TRAFFIC_COUNT_DAILY;
 process.env.JAYT_TRAFFIC_COUNT_DAILY = '1';
 try {
  let dem = [], gia = null; const D = 86400000, outputFile = join(dir, 'traffic-snapshot.json');
  const q = async (sql, args) => { if (!sql.startsWith('SELECT COUNT')) return query(sql, args); dem.push(sql); return gia ? {results: [{n: gia}]} : query(sql, args); };
  const a = await runTrafficSnapshot({query: q, now, outputFile}), so = dem.length;
  assert.ok(so >= 2); assert.equal(Object.keys(a.storage.tables).length, so);
  dem = []; const b = await runTrafficSnapshot({query: q, now: now + 2 * D, outputFile});
  assert.equal(dem.length, 0); assert.equal(b.storage.databaseRows, a.storage.databaseRows); assert.equal(b.storage.countedAt, a.storage.countedAt);
  sqlite.exec('CREATE TABLE bang_moi (x INTEGER); INSERT INTO bang_moi VALUES (1), (2), (3)');
  const c = await runTrafficSnapshot({query: q, now: now + 3 * D, outputFile});
  assert.deepEqual(dem, ['SELECT COUNT(*) AS n FROM "bang_moi"']); assert.equal(c.storage.databaseRows, a.storage.databaseRows + 3);
  dem = []; gia = Math.ceil(1800000 / (so + 1)); await runTrafficSnapshot({query: q, now: now + 12 * D, outputFile});
  assert.equal(dem.length, so + 1);
  dem = []; await runTrafficSnapshot({query: q, now: now + 13 * D, outputFile}); assert.equal(dem.length, so + 1, 'tu 50% tran: dem lai moi ngay');
  dem = []; gia = 3500000; await assert.rejects(runTrafficSnapshot({query: q, now: now + 14 * D, outputFile}), /D1_ROW_BUDGET/);
 } finally { if (truoc === undefined) delete process.env.JAYT_TRAFFIC_COUNT_DAILY; else process.env.JAYT_TRAFFIC_COUNT_DAILY = truoc; sqlite.close(); await rm(dir, {recursive: true, force: true}); }
});
