import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {savedPriceCandidates, ALERT_TABLES, alertDay} from '../lib/saved-price-alerts.mjs';
import {runSavedPriceAlerts, savedPushFetch} from '../src/saved-price-alerts.js';
import {sendWebPush, validPushSubscription} from '../lib/web-push.mjs';
import worker from '../src/index.js';

const seed = JSON.parse(await readFile('tests/fixtures/V2-324/prices.json', 'utf8'));
const token = 'a'.repeat(64), other = 'b'.repeat(64);
const b64 = value => Buffer.from(value).toString('base64url');
const from64 = value => Buffer.from(value, 'base64url');
const vapid = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', vapid.privateKey);
const keys = {VAPID_PUBLIC_KEY: b64(Buffer.concat([Buffer.from([4]), from64(jwk.x), from64(jwk.y)])),
 VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: 'mailto:fixture@example.com'};
const receiver = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
const sub = {endpoint: 'https://fcm.googleapis.com/fixture', keys: {
 p256dh: b64(await crypto.subtle.exportKey('raw', receiver.publicKey)), auth: b64(new Uint8Array(16).fill(7))}};

async function fixture() {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 snapshot.fixtureOnly = false;
 for (const route of input.links) {route.fixtureOnly = false; route.redirect_report.fixtureOnly = false; route.redirect_report.mode = 'HOST';}
 const item = snapshot.shelves.flatMap(shelf => shelf.items).find(item => item.status === 'AVAILABLE' && item.priceVnd);
 item.bestCouponInline = undefined;
 snapshot.productDetails = [{itemId: item.id, observed_at: item.source.checkedAt,
  price_series: seed.multipliers.map((multiple, i) => ({price_vnd: Math.round(item.priceVnd * multiple), source: seed.source,
   observed_at: new Date(now - (i + 1) * 86400000).toISOString(), goPath: item.goPath}))}];
 return {snapshot, routes: input.links, item};
}
function database(bundle) {
 const sqlite = new DatabaseSync(':memory:'); sqlite.exec(ALERT_TABLES); sqlite.exec(ALERT_TABLES);
 let sends = 0;
 const db = {async exec(sql) {sqlite.exec(sql);}, prepare(sql) {
  let args = [];
  return {bind(...values) {args = values; return this;},
   async first() {if (sql.includes('site_snapshot_current')) return {payload: JSON.stringify(bundle)}; return sqlite.prepare(sql).get(...args);},
   async all() {return {results: sqlite.prepare(sql).all(...args)};},
   async run() {const result = sqlite.prepare(sql).run(...args); return {meta: {changes: Number(result.changes)}};}};
 }, async batch(statements) {return Promise.all(statements.map(s => s.run()));}};
 const env = {...keys, JAYT_DATA_DB: db};
 const options = {now, async send() {sends++; return {status: 'SENT'};}};
 const save = (id, who = token) => {
  sqlite.prepare('INSERT OR IGNORE INTO saved_push_channels VALUES (?,?)').run(who, JSON.stringify(sub));
  sqlite.prepare('INSERT INTO saved_push_items VALUES (?,?,?)').run(who, id, bundle.item.priceVnd + 100);
 };
 return {sqlite, env, options, save, sends: () => sends};
}
test('chạm đáy: đủ bằng chứng -> một tin, chạy lại cùng ngày -> im', async () => {
 const bundle = await fixture(), db = database(bundle);
 try {
  db.save(bundle.item.id);
  const candidates = savedPriceCandidates(bundle, {now});
  assert.equal(candidates[0].payload.data.price_min_30d, bundle.item.priceVnd);
  assert.equal(candidates[0].event, 'min30');
  assert.deepEqual(await runSavedPriceAlerts(db.env, db.options), {status: 'OK', queued: 1, sent: 1});
  assert.equal((await runSavedPriceAlerts(db.env, db.options)).sent, 0);
  assert.equal(db.sends(), 1);
  assert.equal(db.sqlite.prepare('SELECT status FROM saved_push_outbox').get().status, 'sent');
 } finally {db.sqlite.close();}
});

test('giảm so với lúc lưu: Worker chỉ gửi cho người lưu ở giá cao hơn -> một tin', async () => {
 const bundle = await fixture(), db = database(bundle), same = 'c'.repeat(64);
 try {
  db.save(bundle.item.id);
  db.save(bundle.item.id, other);
  db.save(bundle.item.id, same);
  db.sqlite.prepare('UPDATE saved_push_items SET saved_price_vnd=? WHERE token=?').run(bundle.item.priceVnd - 1, other);
  db.sqlite.prepare('UPDATE saved_push_items SET saved_price_vnd=? WHERE token=?').run(bundle.item.priceVnd, same);
  assert.deepEqual(await runSavedPriceAlerts(db.env, db.options), {status: 'OK', queued: 1, sent: 1});
  assert.deepEqual(db.sqlite.prepare('SELECT token,status FROM saved_push_outbox').all().map(row => ({...row})),
   [{token, status: 'sent'}]);
  assert.equal(db.sends(), 1);
 } finally {db.sqlite.close();}
});
test('chạm đáy: chưa tới đáy, thiếu nguồn/giờ, dưới bảy điểm, trộn nguồn, tương lai -> không gửi', async () => {
 for (const change of [b => b.item.priceVnd++, b => b.snapshot.productDetails = [],
  b => b.snapshot.productDetails[0].price_series.pop(),
  b => b.snapshot.productDetails[0].price_series[0].source = null,
  b => b.snapshot.productDetails[0].price_series[0].source = 'other',
  b => b.snapshot.productDetails[0].price_series[0].observed_at = new Date(now + 1).toISOString(),
  b => b.snapshot.productDetails[0].price_series[0].observed_at = 'invalid',
  b => b.snapshot.productDetails[0].price_series[0].price_vnd = 0,
  b => b.item.source.checkedAt = null,
  b => b.routes[0].status = 'unverified',
  b => b.snapshot.fixtureOnly = true]) {
  const bundle = await fixture(); change(bundle);
  // Select only this saved item; other shelf items may legitimately qualify.
  const db = database(bundle); db.save(bundle.item.id);
  try {await runSavedPriceAlerts(db.env, db.options); assert.equal(db.sends(), 0);} finally {db.sqlite.close();}
 }
});
test('biên lịch sử: đúng 30 ngày được tính, quá 1ms bị loại; trùng giờ -> loại', async () => {
 const b = await fixture(), series = b.snapshot.productDetails[0].price_series;
 series[0].observed_at = new Date(now - 30 * 86400000).toISOString();
 assert.equal(savedPriceCandidates(b, {now})[0].event, 'min30');
 series[0].observed_at = new Date(now - 30 * 86400000 - 1).toISOString();
 assert.equal(savedPriceCandidates(b, {now}).some(c => c.item_id === b.item.id), false);
 series[0].observed_at = series[1].observed_at;
 assert.equal(savedPriceCandidates(b, {now}).some(c => c.item_id === b.item.id), false);
});
test('mã áp được: mã đã ghép, còn hạn, kiểm dưới 24 giờ -> một tin; thiếu/cũ/hết hạn/0đ -> im', async () => {
 for (const patch of [null, {discountVnd: 0}, {remainingVnd: 0}, {couponId: null},
  {expiresAt: new Date(now).toISOString()}, {source: {checkedAt: new Date(now - 86400000).toISOString()}}, {source: null}]) {
  const b = await fixture(); b.snapshot.productDetails = [];
  const voucher = b.snapshot.shelves.find(s => s.id === 'vouchers-' + b.item.platform).items.find(i => i.code && i.goPath);
  b.item.bestCouponInline = {couponId: voucher.id, code: voucher.code, discountVnd: 1, remainingVnd: b.item.priceVnd - 1,
   terms: voucher.terms, source: {...voucher.source}, expiresAt: voucher.expiresAt, ...patch};
  const db = database(b); db.save(b.item.id);
  try {assert.equal((await runSavedPriceAlerts(db.env, db.options)).sent, patch === null ? 1 : 0);} finally {db.sqlite.close();}
 }
});
test('ưu tiên mã: Worker có cả mã và đáy giá, giá bằng hoặc cao hơn lúc lưu -> gửi mã cho đúng người', async () => {
 const b = await fixture(), db = database(b);
 const voucher = b.snapshot.shelves.find(s => s.id === 'vouchers-' + b.item.platform).items.find(i => i.code && i.goPath);
 b.item.bestCouponInline = {couponId: voucher.id, code: voucher.code, discountVnd: 1, remainingVnd: b.item.priceVnd - 1,
  terms: voucher.terms, source: {...voucher.source}, expiresAt: voucher.expiresAt};
 try {
  for (const [who, savedPrice] of [[token, b.item.priceVnd], [other, b.item.priceVnd - 1]]) {
   db.save(b.item.id, who);
   db.sqlite.prepare('UPDATE saved_push_items SET saved_price_vnd=? WHERE token=?').run(savedPrice, who);
  }
  const delivered = [];
  assert.deepEqual(await runSavedPriceAlerts(db.env, {...db.options, async send(subscription, payload) {
   assert.deepEqual(subscription, sub); delivered.push(payload); return {status: 'SENT'};
  }}), {status: 'OK', queued: 2, sent: 2});
  const rows = db.sqlite.prepare('SELECT token,payload,status FROM saved_push_outbox ORDER BY token').all();
  assert.deepEqual(rows.map(row => row.token), [token, other]);
  for (const [i, row] of rows.entries()) {
   const payload = JSON.parse(row.payload);
   assert.equal(row.status, 'sent');
   assert.equal(payload.data.event, 'coupon');
   assert.equal(payload.data.best_coupon, voucher.id);
   assert.equal(payload.data.price_min_30d, undefined);
   assert.equal(payload.data.url, b.item.goPath);
   assert.equal(payload.data.expires_at, voucher.expiresAt);
   assert.deepEqual(delivered[i], payload);
  }
  assert.deepEqual(await runSavedPriceAlerts(db.env, db.options), {status: 'SILENT', queued: 0, sent: 0});
 } finally {db.sqlite.close();}
});

test('ưu tiên mã: thiếu danh tính hoặc hết hạn đúng giờ -> chỉ gửi đáy giá cho người lưu giá cao hơn', async () => {
 for (const patch of [{couponId: null}, {expiresAt: new Date(now).toISOString()}]) {
  const b = await fixture(), db = database(b), higher = 'c'.repeat(64);
  const voucher = b.snapshot.shelves.find(s => s.id === 'vouchers-' + b.item.platform).items.find(i => i.code && i.goPath);
  b.item.bestCouponInline = {couponId: voucher.id, code: voucher.code, discountVnd: 1, remainingVnd: b.item.priceVnd - 1,
   terms: voucher.terms, source: {...voucher.source}, expiresAt: voucher.expiresAt, ...patch};
  try {
   for (const [who, savedPrice] of [[token, b.item.priceVnd], [other, b.item.priceVnd - 1], [higher, b.item.priceVnd + 1]]) {
    db.save(b.item.id, who);
    db.sqlite.prepare('UPDATE saved_push_items SET saved_price_vnd=? WHERE token=?').run(savedPrice, who);
   }
   assert.deepEqual(await runSavedPriceAlerts(db.env, db.options), {status: 'OK', queued: 1, sent: 1});
   const rows = db.sqlite.prepare('SELECT token,payload,status FROM saved_push_outbox').all();
   assert.deepEqual(rows.map(row => row.token), [higher]);
   const payload = JSON.parse(rows[0].payload);
   assert.equal(rows[0].status, 'sent');
   assert.equal(payload.data.event, 'min30');
   assert.equal(payload.data.price_min_30d, b.item.priceVnd);
   assert.equal(payload.data.best_coupon, undefined);
   assert.equal(db.sends(), 1);
  } finally {db.sqlite.close();}
 }
});

test('giới hạn: bốn món cùng người -> ba tin; người khác độc lập; ngày Việt Nam mới -> gửi lại', async () => {
 const b = await fixture(), shelf = b.snapshot.shelves.find(s => s.items.includes(b.item));
 for (let i = 1; i < 4; i++) {
  const item = {...b.item, id: b.item.id + '-' + i}; shelf.items.push(item);
  b.snapshot.productDetails.push({...b.snapshot.productDetails[0], itemId: item.id});
 }
 const db = database(b);
 try {
  for (const item of shelf.items.filter(i => i.id.startsWith(b.item.id))) db.save(item.id);
  db.save(b.item.id, other);
  assert.equal((await runSavedPriceAlerts(db.env, db.options)).sent, 4);
  assert.equal(db.sqlite.prepare('SELECT count(*) n FROM saved_push_outbox WHERE token=?').get(token).n, 3);
  assert.equal((await runSavedPriceAlerts(db.env, db.options)).sent, 0);
  assert.notEqual(alertDay(now), alertDay(now + 86400000));
  b.snapshot.generatedAt = new Date(now + 86400000).toISOString();
  for (const item of shelf.items) item.expiresAt = new Date(now + 2 * 86400000).toISOString();
  assert.equal((await runSavedPriceAlerts(db.env, {...db.options, now: now + 86400000})).sent, 4);
 } finally {db.sqlite.close();}
});
test('thiếu khóa/kênh, tắt cờ, lỗi lưu trữ -> SILENT không throw', async () => {
 for (const env of [{}, keys, {...keys, JAYT_DATA_DB: {}}, {...keys, SAVED_PUSH_DISABLED: '1'},
  {...keys, VAPID_PUBLIC_KEY: ''}, {...keys, VAPID_PRIVATE_KEY: ''}, {...keys, VAPID_SUBJECT: ''}]) {
  assert.equal((await runSavedPriceAlerts(env)).status, 'SILENT');
 }
 assert.equal((await sendWebPush(null, {}, keys)).status, 'SILENT');
 assert.equal((await sendWebPush(sub, {}, {...keys, VAPID_PRIVATE_KEY: 'invalid'})).status, 'SILENT');
});
test('đồng thời và lỗi gửi: chỉ claim một lần, không vượt hạn mức, món sau vẫn được xử lý', async () => {
 const b = await fixture(), db = database(b); db.save(b.item.id);
 try {
  await Promise.all([runSavedPriceAlerts(db.env, db.options), runSavedPriceAlerts(db.env, db.options)]);
  assert.equal(db.sends(), 1);
  db.sqlite.exec('DELETE FROM saved_push_outbox');
  assert.equal((await runSavedPriceAlerts(db.env, {...db.options, send() {throw Error('offline');}})).sent, 0);
  assert.equal((await runSavedPriceAlerts(db.env, db.options)).sent, 0);
  assert.equal(db.sends(), 1);
 } finally {db.sqlite.close();}
});
test('biên tải: 101 đăng ký -> tối đa 100; outbox đầy -> không gửi; dữ liệu rỗng -> im', async () => {
 const b = await fixture(), db = database(b);
 try {
  const ids = Array.from({length: 101}, (_, i) => 'fixture:' + i);
  for (const id of ids) db.save(id);
  const savedIds = db.sqlite.prepare('SELECT item_id FROM saved_push_items ORDER BY item_id').all().map(row => row.item_id);
  assert.ok(savedIds.includes(ids[0]));
  assert.ok(!savedIds.includes(ids.at(-1)));
  assert.ok(savedIds.length < ids.length);
  assert.deepEqual(savedIds, ids.slice(0, savedIds.length).sort());
  db.sqlite.exec('DELETE FROM saved_push_items'); db.save(b.item.id);
  db.sqlite.exec(`DROP TRIGGER saved_push_daily_limit;
   WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000)
   INSERT INTO saved_push_outbox SELECT 'full',cast(x AS TEXT),'${alertDay(now)}','{}','2099-01-01','failed' FROM n`);
  assert.equal((await runSavedPriceAlerts(db.env, db.options)).queued, 0);
  assert.deepEqual(savedPriceCandidates({snapshot: {fixtureOnly: false, generatedAt: new Date(now).toISOString(), shelves: []}}, {now}), []);
 } finally {db.sqlite.close();}
});
const request = (path, body, extra = {}) => new Request('https://jayt.local/studio-api/saved-push/' + path,
 {method: 'POST', headers: {Origin: 'https://jayt.local', Authorization: 'Bearer ' + token, ...extra}, body: JSON.stringify(body)});
test('đăng ký: chỉ lưu item_id + giá; không nhận dữ liệu cá nhân; hủy kênh dừng gửi', async () => {
 const b = await fixture(), db = database(b);
 try {
  assert.equal((await savedPushFetch(request('channel', sub), db.env, {now})).status, 200);
  const body = {item_id: b.item.id, saved_price_vnd: b.item.priceVnd};
  assert.equal((await savedPushFetch(request('item', body), db.env, {now})).status, 200);
  assert.deepEqual(Object.keys(db.sqlite.prepare('SELECT * FROM saved_push_items').get()).sort(), ['item_id', 'saved_price_vnd', 'token']);
  for (const patch of [{email: 'secret'}, {saved_price_vnd: 0}, {saved_price_vnd: null}, {item_id: null}])
   assert.equal((await savedPushFetch(request('item', {...body, ...patch}), db.env, {now})).status, 400);
  assert.equal((await savedPushFetch(request('item', body, {Origin: 'https://evil.local'}), db.env, {now})).status, 403);
  assert.equal((await savedPushFetch(request('item', body, {Authorization: 'Bearer email@example.org'}), db.env, {now})).status, 400);
  assert.equal((await savedPushFetch(request('item', {...body, saved_price_vnd: body.saved_price_vnd + 1}), db.env, {now})).status, 409);
  assert.equal((await savedPushFetch(request('channel', {endpoint: 'http://127.0.0.1', keys: sub.keys}), db.env, {now})).status, 400);
  const del = new Request(request('channel', {}), {method: 'DELETE'});
  assert.equal((await savedPushFetch(del, db.env, {now})).status, 200);
  assert.equal((await runSavedPriceAlerts(db.env, db.options)).sent, 0);
 } finally {db.sqlite.close();}
});
test('Web Push: POST mã hóa giải được và JWT đúng chữ ký; HTTP 410/lỗi -> không throw', async () => {
 let wire;
 const payload = {title: 'Món kiểm thử', body: 'fixture', data: {url: '/go/snapshot-fixture'}};
 assert.equal((await sendWebPush(sub, payload, keys, {now, fetchImpl: async (url, init) => {
  wire = init; assert.equal(url, sub.endpoint); return new Response(null, {status: 201});
 }})).status, 'SENT');
 assert.equal(wire.redirect, 'error');
 const jwt = /t=([^,]+)/.exec(wire.headers.Authorization)[1], parts = jwt.split('.');
 assert.equal(await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, vapid.publicKey, from64(parts[2]), Buffer.from(parts.slice(0, 2).join('.'))), true);
 assert.equal(JSON.parse(from64(parts[1])).aud, 'https://fcm.googleapis.com');
 const data = wire.body, salt = data.slice(0, 16), local = data.slice(21, 86);
 const peer = await crypto.subtle.importKey('raw', local, {name: 'ECDH', namedCurve: 'P-256'}, false, []);
 const shared = await crypto.subtle.deriveBits({name: 'ECDH', public: peer}, receiver.privateKey, 256);
 const derive = async (secret, salt, info, n) => crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info},
  await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), n * 8);
 const ikm = await derive(shared, from64(sub.keys.auth), Buffer.concat([Buffer.from('WebPush: info\0'), from64(sub.keys.p256dh), local]), 32);
 const key = await crypto.subtle.importKey('raw', await derive(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
 const decoded = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: await derive(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)}, key, data.slice(86)));
 assert.equal(decoded.at(-1), 2);
 assert.deepEqual(JSON.parse(Buffer.from(decoded.slice(0, -1))), payload);
 assert.equal((await sendWebPush(sub, payload, keys, {now, fetchImpl: async () => new Response(null, {status: 410})})).gone, true);
 assert.equal((await sendWebPush(sub, payload, keys, {now, fetchImpl: async () => {throw Error('offline');}})).status, 'SILENT');
 assert.equal(validPushSubscription({...sub, endpoint: 'https://evil.local'}), false);
 assert.equal((await sendWebPush(sub, {...payload, data: {expires_at: new Date(now).toISOString()}}, keys,
  {now, fetchImpl() {throw Error('must stay silent');}})).status, 'SILENT');
 assert.equal((await sendWebPush(sub, {...payload, data: {expires_at: new Date(now + 2000).toISOString()}}, keys,
  {now, fetchImpl: async (_, init) => {assert.equal(init.headers.TTL, '2'); return new Response(null, {status: 201});}})).status, 'SENT');
});
test('nối Worker: nhắc chạy trong hai cron hằng ngày sẵn có (không thêm cron mới); thiếu kênh -> SILENT', async () => {
 assert.equal((await runSavedPriceAlerts({})).status, 'SILENT');
 const response = await worker.fetch(request('channel', sub), {});
 assert.equal((await response.json()).status, 'SILENT');
 const config = await readFile('wrangler.toml', 'utf8');
 assert.match(config, /crons = \["0 23 \* \* \*", "0 11 \* \* \*"\]/);
 assert.doesNotMatch(config, /\*\/5/, 'no extra cron: D1 reads stay inside the daily budget');
});
test('hợp đồng: đổi điều kiện chạm đáy <= thành < -> assertion bắt được lỗi', async () => {
 const location = pathToFileURL(resolve('lib/saved-price-alerts.mjs'));
 const source = (await readFile(location, 'utf8'))
  .replace(/from '(\.[^']+)'/g, (_, specifier) => "from '" + new URL(specifier, location).href + "'")
  .replace('item.priceVnd <= price_min_30d', 'item.priceVnd < price_min_30d');
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const bundle = await fixture();
 assert.equal(savedPriceCandidates(bundle, {now})[0].event, 'min30');
 assert.throws(() => assert.equal(mutant.savedPriceCandidates(bundle, {now}).find(c => c.item_id === bundle.item.id)?.event, 'min30'),
  {code: 'ERR_ASSERTION'});
});
