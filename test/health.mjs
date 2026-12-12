import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import worker, {runHealth} from '../src/health.js';

const START = Date.parse('2026-11-01T10:00:00Z');
const HOME = 'https://jayt43.com/';
const COMMERCE = HOME + 'studio-api/studio/commerce';
const commerceSnapshot = (count = 105) => ({schema:'jayt-studio-commerce-snapshot-v1',
 catalog:{items:Array.from({length:count}, (_, i) => ({id:'synthetic-item-' + i, platform:['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'][i % 5]}))}});
const withoutPlatforms = (...names) => { const body = commerceSnapshot(200); body.liveDeals = body.catalog.items.filter(item => !names.includes(item.platform)); body.catalog = {items:[]}; return body; };

export async function testHealth() {
 const sqlite = new DatabaseSync(':memory:');
 sqlite.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
 sqlite.exec(await readFile(new URL('../schema.health.sql', import.meta.url), 'utf8'));
 sqlite.exec('CREATE TABLE IF NOT EXISTS site_snapshot_current (id INTEGER PRIMARY KEY, generated_at TEXT NOT NULL, payload TEXT NOT NULL)');
 const db = {
  prepare(sql) {
   const statement = sqlite.prepare(sql);
   let params = [];
   const query = {
    bind(...values) { params = values; return query; },
    async first() { return statement.get(...params) ?? null; },
    async run() { return {success:true, meta:statement.run(...params)}; }
   };
   return query;
  }
 };
 // Runtime-only synthetic secrets: never use a real bot or recipient.
 const token = '1:' + crypto.randomUUID(), chat = crypto.randomUUID();
 const env = {JAYT_DATA_DB:db, TELEGRAM_BOT_TOKEN:token, TELEGRAM_CHAT_ID:chat};
 let clock = START, homeStatus = 200, commerceStatus = 200, telegramStatus = 200;
 let homeBody = '<!doctype html><html><body>Giả lập</body></html>';
 let commerceBody = commerceSnapshot(), telegramBody = {ok:true};
 let telegramError = false, webError = false, stallHome = false, stallTelegram = false, stallBody = false;
 let homeType = 'text/html', commerceType = 'application/json';
 let holdHome, releaseHome;
 const sent = [], calls = [];
 const state = () => sqlite.prepare('SELECT * FROM health_state').get();
 const restoreData = () => {
  sqlite.exec('DELETE FROM data_runs; DELETE FROM deal_feed; DELETE FROM site_snapshot_current;');
  const stamp = new Date(clock).toISOString();
  sqlite.prepare('INSERT INTO site_snapshot_current (id, generated_at, payload) VALUES (1, ?, ?)').run(stamp, '{}');
  sqlite.prepare('INSERT INTO data_runs (started_at, finished_at, status, records) VALUES (?, ?, ?, ?)').run(stamp, stamp, 'PUBLISHED', 1);
  sqlite.prepare(`INSERT INTO deal_feed (domain, product_id, name, price_vnd, listing_price_vnd,
   affiliate_url, source_updated_at, observed_at, run_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
   .run('example.test', 'synthetic', 'Món giả lập', 1, 1, 'https://example.test/', stamp, stamp, 'synthetic');
 };
 const transport = async (url, options) => {
  calls.push({url, options});
  assert.equal(options.redirect, 'manual'); assert.equal(options.cache, 'no-store');
  assert.ok(options.signal instanceof AbortSignal);
  if (url === HOME || url === COMMERCE) {
   assert.equal(options.method, 'GET');
   assert.equal(options.headers.Authorization, undefined);
   if (webError) throw Error(token);
   if (url === HOME) {
    if (holdHome) await holdHome;
    if (stallHome) return new Promise(() => {});
    if (stallBody) return new Response(new ReadableStream({start() {}, cancel() {}}), {headers:{'Content-Type':homeType}});
    return new Response(homeBody, {status:homeStatus, headers:{'Content-Type':homeType}});
   }
   return new Response(typeof commerceBody === 'string' ? commerceBody : JSON.stringify(commerceBody), {status:commerceStatus, headers:{'Content-Type':commerceType}});
  }
  assert.equal(url, 'https://api.telegram.org/bot' + token + '/sendMessage');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/json');
  const body = JSON.parse(options.body);
  assert.equal(body.chat_id, chat);
  assert.equal(body.disable_web_page_preview, true);
  assert.ok(body.text.includes(HOME)); assert.ok(body.text.includes('Giờ kiểm: '));
  assert.ok(!body.text.includes(token)); assert.equal(body.parse_mode, undefined);
  sent.push(body.text);
  if (telegramError) throw Error(url);
  if (stallTelegram) return new Promise(() => {});
  return new Response(JSON.stringify(telegramBody), {status:telegramStatus, headers:{'Content-Type':'application/json'}});
 };
 const run = (extraEnv = {}) => runHealth({...env, ...extraEnv}, {fetchImpl:transport, now:() => clock});
 const reset = () => {
  sqlite.exec('DELETE FROM health_state');
  clock = START; restoreData();
  homeStatus = commerceStatus = telegramStatus = 200;
  commerceBody = commerceSnapshot(); telegramBody = {ok:true};
  homeBody = '<html><body>Giả lập</body></html>';
  webError = telegramError = stallHome = stallTelegram = stallBody = false;
  homeType = 'text/html'; commerceType = 'application/json';
  sent.length = calls.length = 0;
 };
 const code = (result, id) => result.checks.find(check => check.id === id).code;
 const old = age => new Date(clock - age).toISOString();
 try {
  reset();
  assert.equal((await run()).status, 'OK');
  assert.equal(state().notified_signature, '[]'); assert.equal(state().notified_at, null);
  assert.equal(sent.length, 0, 'First healthy check establishes a quiet baseline');
  homeStatus = 503;
  assert.equal((await run()).notified, true);
  assert.equal(sent.length, 1); assert.ok(sent[0].includes('CẢNH BÁO'));
  assert.equal(state().lease_token, null);
  clock += 300000;
  assert.equal((await run()).notified, false); assert.equal(sent.length, 1);
  homeStatus = 200;
  assert.equal((await run()).status, 'OK');
  assert.equal(sent.length, 2); assert.ok(sent[1].includes('ĐÃ HỒI PHỤC'));
  await run(); assert.equal(sent.length, 2);
  homeStatus = 500;
  await run(); assert.equal(sent.length, 3, 'A new incident after recovery alerts again');
  commerceBody = commerceSnapshot(0);
  await run(); assert.equal(sent.length, 4, 'An additional failed check is a state change');
  homeStatus = 200;
  await run(); assert.equal(sent.length, 5); assert.ok(sent[4].includes('CẢNH BÁO'), 'Partial recovery remains an alert');

  reset(); homeStatus = 302;
  assert.equal(code(await run(), 'home'), 'HEALTH_HTTP');
  reset(); webError = true;
  const webFailure = await run();
  assert.equal(code(webFailure, 'home'), 'HEALTH_CHECK_FAILED');
  assert.equal(code(webFailure, 'commerce'), 'HEALTH_CHECK_FAILED');
  assert.ok(!state().details.includes(token));
  reset(); homeType = 'application/json';
  assert.equal(code(await run(), 'home'), 'HEALTH_CONTENT_TYPE');
  reset(); homeBody = '';
  assert.equal(code(await run(), 'home'), 'HEALTH_BODY_MISSING');
  reset(); commerceStatus = 500;
  assert.equal(code(await run(), 'commerce'), 'HEALTH_HTTP');
  reset(); commerceType = 'text/html';
  assert.equal(code(await run(), 'commerce'), 'HEALTH_CONTENT_TYPE');
  for (const [body, expected] of [
   [commerceSnapshot(0), 'HEALTH_COMMERCE_TOO_FEW'],
   [{...commerceSnapshot(), schema:'wrong-schema'}, 'HEALTH_COMMERCE_SCHEMA'],
   [{catalog:commerceSnapshot().catalog}, 'HEALTH_COMMERCE_SCHEMA'],
   [null, 'HEALTH_COMMERCE_SCHEMA'],
   [commerceSnapshot().catalog.items, 'HEALTH_COMMERCE_SCHEMA'],
   [{...commerceSnapshot(), catalog:undefined}, 'HEALTH_COMMERCE_SHAPE'],
   [{...commerceSnapshot(), catalog:null}, 'HEALTH_COMMERCE_SHAPE'],
   [{...commerceSnapshot(), catalog:{items:{length:105}}}, 'HEALTH_COMMERCE_SHAPE'],
   [{schema:commerceSnapshot().schema, items:commerceSnapshot().catalog.items}, 'HEALTH_COMMERCE_SHAPE'],
   ['{bad', 'HEALTH_CHECK_FAILED']]) {
   reset(); commerceBody = body;
   assert.equal(code(await run(), 'commerce'), expected);
  }
  reset();
  for (const count of [100, 105, 101]) {
   commerceBody = commerceSnapshot(count);
   assert.equal((await run()).status, 'OK');
   assert.equal(JSON.parse(state().details).find(check => check.id === 'commerce').items, count);
   assert.equal(sent.length, 0, 'Healthy item count changes do not notify');
  }
  commerceBody = commerceSnapshot(99);
  assert.equal(code(await run(), 'commerce'), 'HEALTH_COMMERCE_TOO_FEW');
  assert.equal(sent.length, 1);
  clock += 300000;
  await run(); assert.equal(sent.length, 1, 'The same short catalog does not notify twice');
  commerceBody = commerceSnapshot(100);
  assert.equal((await run()).status, 'OK');
  assert.equal(sent.length, 2); assert.ok(sent[1].includes('ĐÃ HỒI PHỤC'));
  reset(); commerceBody = 'x'.repeat(2 * 1024 * 1024 + 1);
  assert.equal(code(await run(), 'commerce'), 'HEALTH_TOO_LARGE');

  reset();
  sqlite.prepare('UPDATE data_runs SET finished_at = ?').run(old(14 * 3600000));
  assert.equal((await run()).status, 'OK', 'Exactly 14 hours is allowed');
  clock++;
  assert.equal(code(await run(), 'data_runs'), 'HEALTH_DATA_RUN_STALE');
  reset();
  // 11/12 M3: one held attempt (AccessTrade hang) keeps the fresh publication customers still see; three held in a row alert.
  sqlite.prepare('INSERT INTO data_runs (started_at, finished_at, status, records) VALUES (?, ?, ?, ?)').run(old(0), old(0), 'HELD', 0);
  assert.equal(code(await run(), 'data_runs'), undefined, 'one held attempt behind a fresh publication is not an alert');
  sqlite.prepare('INSERT INTO data_runs (started_at, finished_at, status, records) VALUES (?, ?, ?, ?)').run(old(0), old(0), 'HELD', 0);
  sqlite.prepare('INSERT INTO data_runs (started_at, finished_at, status, records) VALUES (?, ?, ?, ?)').run(old(0), old(0), 'HELD', 0);
  assert.equal(code(await run(), 'data_runs'), 'HEALTH_DATA_RUN_NOT_PUBLISHED');
  for (const stamp of ['invalid', old(-1000), '2026-11-01 10:00:00']) {
   reset(); sqlite.prepare('UPDATE data_runs SET finished_at = ?').run(stamp);
   assert.equal(code(await run(), 'data_runs'), 'HEALTH_DATA_RUN_STALE');
  }
  reset(); sqlite.exec('DELETE FROM data_runs');
  assert.equal(code(await run(), 'data_runs'), 'HEALTH_DATA_RUN_MISSING');
  reset();
  sqlite.prepare('UPDATE deal_feed SET observed_at = ?, source_updated_at = ?').run(old(3 * 86400000), old(3 * 86400000));
  assert.equal((await run()).status, 'OK', 'Exactly 3 days is allowed');
  clock++;
  assert.equal(code(await run(), 'deal_feed'), 'HEALTH_DEAL_FEED_STALE');
  reset(); sqlite.prepare('UPDATE deal_feed SET source_updated_at = ?').run(old(3 * 86400000 + 1));
  assert.equal(code(await run(), 'deal_feed'), 'HEALTH_DEAL_FEED_STALE', 'A fresh download cannot disguise an old source');
  reset(); sqlite.prepare('UPDATE deal_feed SET observed_at = ?').run(old(3 * 86400000 + 1));
  assert.equal(code(await run(), 'deal_feed'), 'HEALTH_DEAL_FEED_STALE');
  reset(); sqlite.prepare('UPDATE deal_feed SET source_updated_at = ?').run(old(-1));
  assert.equal(code(await run(), 'deal_feed'), 'HEALTH_DEAL_FEED_STALE');
  reset(); sqlite.exec('DELETE FROM deal_feed');
  assert.equal(code(await run(), 'deal_feed'), 'HEALTH_DEAL_FEED_MISSING');

  // 12/12 M1 (TĐH): gói khách đọc cũ quá 3 giờ, hoặc một sàn bằng 0, là LỖI. Ca thật 12/12: gói 14,6 giờ, Lazada + TikTok = 0 mà báo tốt.
  reset(); sqlite.prepare('UPDATE site_snapshot_current SET generated_at = ?').run(old(3 * 3600000));
  assert.equal((await run()).status, 'OK', 'Exactly 3 hours is allowed');
  clock++;
  assert.equal(code(await run(), 'snapshot'), 'HEALTH_SNAPSHOT_STALE');
  reset(); sqlite.exec('DELETE FROM site_snapshot_current');
  assert.equal(code(await run(), 'snapshot'), 'HEALTH_SNAPSHOT_MISSING');
  reset(); commerceBody = withoutPlatforms('Lazada', 'TikTok');
  sqlite.prepare('UPDATE site_snapshot_current SET generated_at = ?').run(old(14.6 * 3600000));
  const incident = await run();
  assert.equal(incident.status, 'ALERT');
  assert.equal(code(incident, 'commerce'), undefined, 'tong so mon van du 100');
  assert.equal(code(incident, 'platforms'), 'HEALTH_PLATFORM_ZERO'); assert.equal(code(incident, 'snapshot'), 'HEALTH_SNAPSHOT_STALE');
  assert.ok(sent.at(-1).includes('0 món: Lazada, TikTok')); assert.ok(sent.at(-1).includes('cũ 14.6 giờ'));
  reset(); commerceBody = withoutPlatforms();
  assert.equal((await run()).status, 'OK', 'du 5 san o liveDeals');
  reset(); commerceStatus = 500;
  assert.equal(code(await run(), 'platforms'), 'HEALTH_PLATFORM_UNKNOWN', 'khong doc duoc thi khong bao on');

  // Retry an unacknowledged transition next cron, then stay quiet after ack.
  for (const mode of ['http', 'api', 'transport', 'missing-secret']) {
   reset(); await run(); homeStatus = 500;
   if (mode === 'http') telegramStatus = 500;
   if (mode === 'api') telegramBody = {ok:false, description:token};
   if (mode === 'transport') telegramError = true;
   const overrides = mode === 'missing-secret' ? {TELEGRAM_BOT_TOKEN:undefined} : {};
   await assert.rejects(run(overrides), {message:'HEALTH_TELEGRAM_FAILED'});
   assert.equal(state().notified_signature, '[]');
   assert.equal(state().notification_error, 'HEALTH_TELEGRAM_FAILED');
   assert.equal(state().lease_token, null);
   assert.ok(!JSON.stringify(state()).includes(token));
   telegramStatus = 200; telegramBody = {ok:true}; telegramError = false;
   clock += 300000;
   assert.equal((await run()).notified, true);
   const count = sent.length;
   await run(); assert.equal(sent.length, count);
   assert.equal(state().notification_error, null);
  }
  reset(); homeStatus = 500;
  assert.equal((await run()).notified, true, 'First unhealthy run alerts without needing a healthy baseline');
  reset(); await run(); homeStatus = 500; telegramError = true;
  await assert.rejects(run()); homeStatus = 200; telegramError = false;
  assert.equal((await run()).notified, false, 'No recovery spam for an incident never delivered');
  assert.equal(state().notification_error, null);

  // Real SQLite verifies the lease/CAS: two overlapping invocations send once.
  reset(); homeStatus = 503;
  holdHome = new Promise(resolve => { releaseHome = resolve; });
  const first = run();
  await Promise.resolve();
  assert.equal((await run()).status, 'SKIPPED');
  releaseHome(); await first; holdHome = undefined;
  assert.equal(sent.length, 1);
  sqlite.prepare('UPDATE health_state SET lease_token = ?, lease_until = ?').run('terminated', clock + 120000);
  assert.equal((await run()).status, 'SKIPPED');
  clock += 120001;
  assert.equal((await run()).notified, false, 'A terminated invocation cannot block later crons');

  reset(); homeStatus = 503;
  holdHome = new Promise(resolve => { releaseHome = resolve; });
  const superseded = run();
  await Promise.resolve();
  holdHome = undefined;
  clock += 120001;
  assert.equal((await run()).notified, true);
  releaseHome();
  assert.equal((await superseded).status, 'SKIPPED', 'An expired owner cannot overwrite or notify after a successor');
  assert.equal(sent.length, 1);

  reset();
  const brokenDB = {prepare(sql) {
   if (sql.includes('FROM data_runs')) throw Error(token);
   return db.prepare(sql);
  }};
  assert.equal(code(await run({JAYT_DATA_DB:brokenDB}), 'data_runs'), 'HEALTH_CHECK_FAILED');
  assert.ok(!state().details.includes(token));

  // Exercise both stalled fetch and stalled body without real-time waits.
  const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
  try {
   globalThis.setTimeout = (fn, delay) => { assert.equal(delay, 10000); return set(fn, 0); };
   for (const body of [false, true]) {
    reset(); stallHome = !body; stallBody = body;
    assert.equal(code(await run(), 'home'), 'HEALTH_TIMEOUT');
   }
   reset(); homeStatus = 503; stallTelegram = true;
   await assert.rejects(run(), {message:'HEALTH_TELEGRAM_FAILED'});
   assert.equal(state().notified_signature, null);
   assert.equal(state().lease_token, null);
  } finally { globalThis.setTimeout = set; globalThis.clearTimeout = clear; }

  reset();
  const originalFetch = globalThis.fetch, originalNow = Date.now;
  let pending;
  try {
   globalThis.fetch = transport; Date.now = () => clock;
   worker.scheduled({}, env, {waitUntil(promise) { pending = promise; }});
   await pending;
   assert.equal(state().signature, '[]');
   assert.equal((await worker.fetch(new Request(HOME))).status, 404);
   homeStatus = 500; telegramError = true;
   worker.scheduled({}, env, {waitUntil(promise) { pending = promise; }});
   await assert.rejects(pending, {message:'HEALTH_RUN_FAILED'});
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }

  const toml = await readFile(new URL('../wrangler.health.toml', import.meta.url), 'utf8');
  for (const part of ['name = "jayt-health"', 'main = "src/health.js"', 'crons = ["0 * * * *"]',
   'binding = "JAYT_DATA_DB"', 'database_id = "e96bd0b5-d582-476b-84bb-be2ab1d2bc7f"']) assert.ok(toml.includes(part));
  assert.ok(!toml.includes('TELEGRAM_BOT_TOKEN')); assert.ok(!toml.includes('TELEGRAM_CHAT_ID'));
  assert.ok(!toml.includes('HEALTH_COMMERCE_'), 'Commerce contract is fixed by the task');
  for (const name of ['src/health.js', 'wrangler.health.toml', 'schema.health.sql', 'test/health.mjs', 'README.md']) {
   const source = await readFile(new URL('../' + name, import.meta.url), 'utf8');
   assert.ok(!source.includes(token)); assert.ok(!source.includes(chat));
   assert.ok(!source.includes('\r'), 'LF required: ' + name);
  }
 } finally { sqlite.close(); }
 console.log('PASS: health web failure/recovery, commerce shape/count, stale/missing data, Telegram failure/retry, D1 lease and scheduled entry; mocked transport only.');
}

// V2-242: DONE, thay V2-21; đối chiếu ../../../BACKLOG.md:3101-3107 ngày 17/11/2026.
// Mục thay thế ở repo cc-cloud hoàn thành mã/kiểm thử và outbox, chưa deploy.
// V2-21 chỉ triển khai sau khi xác nhận bot/chat Chủ tịch chọn và được duyệt deploy;
// kiểm thử cục bộ dưới đây không xác nhận triển khai hay gửi Telegram thật.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 await testHealth();
}
