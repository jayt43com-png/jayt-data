import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {test} from 'node:test';
import {D1Sim} from '../test/d1-sim.mjs';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {cellphonesD1, cellphonesD1Diagnostics} from '../lib/cellphones-d1.mjs';
import {dealRows, observedAt} from './fixtures/local-delta-sync.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
const legacySchema = await readFile(new URL('./fixtures/cellphones-production.sql', import.meta.url), 'utf8');
const token = 'private-offline-token';
async function harness(count = 12, deals = 8, schemaOverride = schema) {
 const db = new DatabaseSync(':memory:'); db.exec(schemaOverride);
 const stateDir = await mkdtemp(new URL('../.tmp-cellphones-d1-', import.meta.url));
 // Keep feed history isolated from parallel jobs and the repository's history.
 const historyDir = stateDir + '-history';
 const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000000', CLOUDFLARE_API_TOKEN_V3: token};
 const rows = dealRows(count).map((r, i) => i < deals ? r : {...r, discount: r.price, discount_rate: 0, status_discount: 0});
 const calls = [], requests = [], limits = {statementParams: 100, requestParams: Infinity, singleEnvelope: false};
 let clock = Date.parse(observedAt), fault, afterCommitFault, failureStatus = 403;
 const fetchImpl = async (url, request) => {
  assert.equal(new URL(url).hostname, 'api.cloudflare.com');
  assert.equal(request.method, 'POST'); assert.equal(request.redirect, 'manual');
  const payload = JSON.parse(request.body), batch = Array.isArray(payload) ? payload : [payload];
  requests.push({batch, bytes: Buffer.byteLength(request.body)});
  calls.push(...batch.map(q => ({...q, bytes: Buffer.byteLength(JSON.stringify(q))})));
  if (limits.singleEnvelope && Array.isArray(payload)) return bad(400, 'invalid request envelope', 7400);
  if (batch.some(q => q.params.length > limits.statementParams) || batch.reduce((n, q) => n + q.params.length, 0) > limits.requestParams) return bad(400, 'too many SQL variables', 7400);
  const failed = batch.find(q => fault?.(q.sql));
  if (failed) return {status: failureStatus, json: async () => ({success: false, errors: [{code: 7500, message: token + failed.sql + JSON.stringify(failed.params)}]})};
  let result;
  try {
   result = batch.map(({sql, params}) => {
    const stmt = db.prepare(sql);
    return stmt.columns().length ? {success: true, results: stmt.all(...params)} : {success: true, results: [], meta: stmt.run(...params)};
   });
  } catch (error) { return bad(400, error.message, 7500); }
  if (afterCommitFault?.(batch)) return {status: 503, json: async () => ({success: false, errors: [{code: 7500, message: token}]})};
  return {status: 200, json: async () => ({success: true, result})};
 };
 return {db, rows, calls, requests, stateDir, limits, setNow: value => { clock = value; }, setFault: (value, status = 403) => { fault = value; failureStatus = status; }, advance: () => { clock += 3600000; },
  setAfterCommitFault: value => { afterCommitFault = value; },
  run: () => runDealJob({domain: 'cellphones.com.vn', execute: true, minFirstRun: 1, historyDir,
   pagesOverride: [{rows, evidence: {observed_at: new Date(clock).toISOString()}}]}, {env, fetchImpl, stateDir, now: () => clock,
    d1Options: {logFile: join(stateDir, 'FEED_JOBS.log'), sleep: async () => {}}}),
  close: async () => { db.close(); await rm(stateDir, {recursive: true, force: true}); await rm(historyDir, {recursive: true, force: true}); }};
}

test('1000 synthetic CellphoneS rows use bounded batches; warm delta writes zero', async () => {
 const h = await harness(1000, 320);
 try {
  const result = await h.run();
  assert.equal(result.status, 'PUBLISHED', JSON.stringify(result));
  const deals = h.rows.filter(row => row.status_discount !== 0).length, references = h.rows.length - deals;
  assert.equal(result.records, deals); assert.equal(result.reference_records, references);
  assert.equal(h.calls.length, 2 + h.rows.length * 2 + references + deals * 2, 'schema, baseline, catalog, removals, deals, history and observations');
  assert.ok(h.calls.every(c => c.params.length <= 15 && c.bytes < 10000));
  assert.ok(h.requests.every(r => r.batch.length <= 20 && r.bytes <= 48000));
  assert.equal(h.requests.length, h.calls.length, 'one supported REST object per SQL');
  h.calls.length = 0; h.advance();
  const warm = await h.run();
  assert.equal(warm.status, 'PUBLISHED'); assert.equal(warm.changed_records, 0); assert.equal(h.calls.length, 1, 'only the schema probe; no writes');
  h.calls.length = 0;
  h.rows[0].discount = 300000; h.rows[0].discount_rate = 0.4;
  h.rows[1].name += ' tên mới';
  assert.equal((await h.run()).changed_records, 2);
  assert.equal(h.calls.length, 7, 'schema probe, two catalog/deal upserts, one history and one price observation');
 } finally { await h.close(); }
});

for (const [phase, prefix] of [
 ['SCHEMA_READ', 'SELECT name FROM sqlite_master'], ['BASELINE_READ', 'SELECT total_rows'], ['CATALOG_UPSERT', 'INSERT INTO catalog_items'],
 ['DEAL_REMOVE', 'DELETE FROM deal_feed'], ['DEAL_DELTA', 'INSERT INTO deal_feed ('],
 ['PRICE_OBSERVATION', 'INSERT INTO price_observations']
]) test('CellphoneS D1 failure at ' + phase + ' keeps safe diagnostics and retries from uncommitted cache', async () => {
 const h = await harness();
 try {
  h.setFault(sql => sql.startsWith(prefix));
  const result = await h.run(), failed = h.calls.at(-1), request = h.requests.at(-1);
  assert.equal(result.status, 'HELD'); assert.equal(result.reason, 'D1_REQUEST_FAILED');
  assert.equal(result.d1_failure, 'HTTP'); assert.equal(result.d1_http_status, 403);
  assert.deepEqual(result.d1_error_codes, [7500]); assert.equal(result.d1_attempts, 1);
  assert.equal(result.d1_phase, phase); assert.ok(result.d1_statements >= h.calls.length && result.d1_statements <= h.calls.length + 7);
  assert.equal(result.d1_request_bytes, request.bytes); assert.equal(result.d1_parameter_count, request.batch.reduce((n, q) => n + q.params.length, 0));
  assert.equal(result.d1_batch_size, request.batch.length); assert.equal(result.d1_retries, 0);
  const logged = JSON.parse((await readFile(join(h.stateDir, 'FEED_JOBS.log'), 'utf8')).trim());
  for (const key of ['d1_phase', 'd1_http_status', 'd1_message', 'd1_batch_size', 'd1_request_bytes', 'd1_retries']) assert.equal(logged[key], result[key]);
  for (const secret of [token, failed.sql, h.rows[0].name, h.rows[0].aff_link]) assert.ok(!JSON.stringify(result).includes(secret));
  assert.deepEqual(await readdir(h.stateDir), ['FEED_JOBS.log'], 'failure neither commits cache nor leaves a lock');
  h.setFault(null);
  assert.equal((await h.run()).status, 'PUBLISHED');
  for (const [table, count] of [['catalog_items', 12], ['deal_feed', 8], ['deal_history', 8], ['price_observations', 12]]) {
   assert.equal(h.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, count, 'recovery has no duplicates in ' + table);
  }
  h.calls.length = 0; h.advance();
  assert.equal((await h.run()).changed_records, 0); assert.equal(h.calls.length, 1, 'only the schema probe; no writes');
 } finally { await h.close(); }
});

test('CellphoneS failed update preserves prior hash cache and recovers price history once', async () => {
 const h = await harness();
 try {
  assert.equal((await h.run()).status, 'PUBLISHED');
  const cachePath = join(h.stateDir, 'catalog-cellphones.com.vn.json');
  const before = await readFile(cachePath, 'utf8');
  h.rows[0].discount = 300000; h.rows[0].discount_rate = 0.4; h.advance();
  h.setFault(sql => sql.startsWith('INSERT INTO deal_feed ('));
  assert.equal((await h.run()).d1_phase, 'DEAL_DELTA');
  assert.equal(await readFile(cachePath, 'utf8'), before);
  h.setFault(null); h.advance();
  assert.equal((await h.run()).status, 'PUBLISHED');
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 9);
  assert.equal(h.db.prepare("SELECT price_vnd FROM deal_feed WHERE product_id = '0'").get().price_vnd, 300000);
 } finally { await h.close(); }
});

test('CellphoneS inherits bounded D1 retries and recovers from a transient failure', async () => {
 const h = await harness();
 try {
  h.setFault(() => true, 503);
  const held = await h.run();
  assert.equal(held.reason, 'D1_REQUEST_FAILED'); assert.equal(held.d1_attempts, 3);
  assert.equal(held.d1_statements, 1, 'logical statements exclude transport retries');
  assert.equal(h.calls.length, 3); assert.equal(new Set(h.calls.map(c => JSON.stringify(c))).size, 1);
  assert.deepEqual(await readdir(h.stateDir), ['FEED_JOBS.log']);
  let failures = 0;
  h.setFault(() => failures++ === 0, 503);
  assert.equal((await h.run()).status, 'PUBLISHED');
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 8);
 } finally { await h.close(); }
});

test('CellphoneS safely replays smaller batches when D1 committed but the response was lost', async () => {
 const h = await harness(), failed = new Set();
 try {
  h.setAfterCommitFault(batch => {
   const prefix = ['INSERT INTO catalog_items', 'INSERT INTO deal_history', 'INSERT INTO price_observations'].find(p => batch[0].sql.startsWith(p));
   if (!prefix || failed.has(prefix)) return false;
   failed.add(prefix); return true;
  });
  assert.equal((await h.run()).status, 'PUBLISHED'); assert.equal(failed.size, 3);
  for (const [table, count] of [['catalog_items', 12], ['deal_feed', 8], ['deal_history', 8], ['price_observations', 12]]) assert.equal(h.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, count);
  h.calls.length = 0; h.advance();
  assert.equal((await h.run()).changed_records, 0); assert.equal(h.calls.length, 1, 'only the schema probe; no writes');
 } finally { await h.close(); }
});

async function writerHarness(respond) {
 const dir = await mkdtemp(new URL('../.tmp-cellphones-writer-', import.meta.url));
 const logFile = join(dir, 'FEED_JOBS.log'), requests = [], waits = [];
 const query = cellphonesD1({CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000000', CLOUDFLARE_API_TOKEN_V3: token}, async (url, request) => {
  const payload = JSON.parse(request.body), batch = Array.isArray(payload) ? payload : [payload];
  requests.push({batch, bytes: Buffer.byteLength(request.body), signal: request.signal});
  return respond(batch, requests.length, request);
 }, {logFile, now: () => Date.parse(observedAt), sleep: async ms => waits.push(ms), timeoutMs: 5});
 return {query, requests, waits, log: async () => (await readFile(logFile, 'utf8')).trim().split('\n').map(JSON.parse), close: () => rm(dir, {recursive: true, force: true})};
}
const ok = batch => ({status: 200, json: async () => ({success: true, result: batch.map(() => ({success: true, results: []}))})});
const bad = (status, message, code = 7500) => ({status, json: async () => ({success: false, errors: [{code, message}]})});
for (const count of [359, 543]) test(`${count} offline CellphoneS rows publish under D1 parameter limits`, async () => {
 const h = await harness(count, count);
 h.limits.requestParams = 100; h.limits.singleEnvelope = count === 543;
 try {
  const result = await h.run();
  assert.equal(result.status, 'PUBLISHED', JSON.stringify(result));
  for (const table of ['catalog_items', 'deal_feed', 'deal_history', 'price_observations']) assert.equal(h.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, count);
  assert.ok(h.requests.every(r => r.batch.length <= 8 && r.batch.reduce((n, q) => n + q.params.length, 0) <= 100));
  h.calls.length = 0; h.advance();
  assert.equal((await h.run()).changed_records, 0); assert.equal(h.calls.length, 1, 'only the schema probe; no writes');
 } finally { await h.close(); }
});

for (const legacy of [false, true]) test('captured CellphoneS prices and affiliate links survive ' + (legacy ? 'legacy' : 'catalog') + ' D1 publication twice', async () => {
 const {liveDeals} = JSON.parse(await readFile(new URL('../test/fixtures/commerce-sample.json', import.meta.url), 'utf8'));
 const source = liveDeals.filter(r => r.domain === 'cellphones.com.vn');
 assert.ok(source.length > 0);
 const h = await harness(0, 0, legacy ? legacySchema : schema);
 h.setNow(Date.parse(source[0].observedAt)); h.limits.requestParams = 100; h.limits.singleEnvelope = true;
 h.rows.push(...source.map(r => {
  const vn = new Date(Date.parse(r.sourceUpdatedAt) + 7 * 3600000).toISOString();
  return {domain: r.domain, product_id: r.id.slice(r.domain.length + 1), merchant: r.merchant, name: r.name,
   cate: r.category, price: r.listingPriceVnd, discount: r.priceVnd, discount_rate: r.discountRate / 100,
   aff_link: r.affiliateUrl, image: r.image, update_time: `${vn.slice(8, 10)}-${vn.slice(5, 7)}-${vn.slice(0, 4)}${vn.slice(10, 19)}`};
 }));
 try {
  for (let attempt = 0; attempt < 2; attempt++) {
   const result = await h.run();
   assert.equal(result.status, 'PUBLISHED', JSON.stringify(result)); assert.equal(result.records, source.length);
   assert.equal(h.db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, source.length);
   await assert.rejects(readFile(join(h.stateDir, 'FEED_JOBS.log')), {code: 'ENOENT'});
   h.advance();
  }
  for (const r of source) {
   const row = h.db.prepare('SELECT price_vnd, listing_price_vnd, affiliate_url, source_updated_at FROM deal_feed WHERE product_id = ?').get(r.id.slice(r.domain.length + 1));
   assert.equal(row.price_vnd, r.priceVnd); assert.equal(row.listing_price_vnd, r.listingPriceVnd);
   assert.equal(row.source_updated_at, r.sourceUpdatedAt);
   assert.ok(row.affiliate_url.startsWith('https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url='));
   assert.equal(new URL(row.affiliate_url).searchParams.get('url'), new URL(r.affiliateUrl).searchParams.get('url'));
  }
 } finally { await h.close(); }
});

test('single REST envelopes prevent the legacy HTTP 400 code 7400 batch failure', async () => {
 const h = await writerHarness((batch, call, request) => Array.isArray(JSON.parse(request.body)) ? bad(400, token, 7400) : ok(batch));
 try {
  await enqueue(h.query); await h.query.flush();
  assert.deepEqual(h.requests.map(r => r.batch.length), Array(8).fill(1));
  const before = h.requests.length;
  await enqueue(h.query, 2); await h.query.flush();
  assert.deepEqual(h.requests.slice(before).map(r => r.batch.length), [1, 1]);
  await assert.rejects(h.log(), {code: 'ENOENT'}, 'success creates no failure log');
  assert.deepEqual(h.waits, []);
 } finally { await h.close(); }
});

for (const message of [token, 'syntax error', 'too many SQL variables']) test('HTTP 400 code 7400 stops on a rejected single statement: ' + message.replace(token, 'opaque'), async () => {
 const h = await writerHarness(() => bad(400, message, 7400));
 try {
  await h.query('INSERT INTO private_table VALUES (?)', [token], 'CATALOG_UPSERT');
  await assert.rejects(h.query.flush(), error => cellphonesD1Diagnostics(error).d1_attempts === 1);
  assert.equal(h.requests.length, 1); assert.deepEqual(h.waits, []);
 } finally { await h.close(); }
});

test('D1 caps each statement at 100 bound parameters before transport', async () => {
 const h = await writerHarness(ok);
 try {
  const sql = n => `INSERT INTO private_table VALUES (${Array(n).fill('?').join(', ')})`;
  await h.query(sql(100), Array(100).fill(token), 'CATALOG_UPSERT'); await h.query.flush();
  assert.equal(h.requests.length, 1);
  await assert.rejects(h.query(sql(101), Array(101).fill(token), 'CATALOG_UPSERT'), error => {
   const d = cellphonesD1Diagnostics(error);
   return d.d1_message === 'D1_REQUEST_TOO_LARGE' && d.d1_parameter_count === 101 && d.d1_attempts === 1;
  });
  assert.equal(h.requests.length, 1, 'an oversized statement never reaches D1');
 } finally { await h.close(); }
});
async function enqueue(query, count = 8, text = 'private_parameter') {
 for (let i = 0; i < count; i++) await query('INSERT INTO private_table VALUES (?)', [text + i], 'CATALOG_UPSERT');
}

for (const failure of [429, 503, 'transport', 'timeout', 'busy', 'D1_TIMEOUT']) test('CellphoneS retries a transient single REST request: ' + failure, async () => {
 const h = await writerHarness((batch, call) => {
  if (call > 1) return ok(batch);
  if (failure === 'transport') throw Error(token);
  if (failure === 'timeout') throw Object.assign(Error(token), {name: 'TimeoutError'});
  if (failure === 'D1_TIMEOUT') return bad(200, 'time limit exceeded');
  if (failure === 'D1_REQUEST_TOO_LARGE') return bad(400, 'request too large');
  return bad(failure === 'busy' ? 200 : failure, failure === 'busy' ? 'SQLITE_BUSY ' + token : token);
 });
 try {
  await enqueue(h.query); await h.query.flush();
  assert.deepEqual(h.requests.map(r => r.batch.length), Array(9).fill(1));
  assert.deepEqual(h.waits, [250]);
  assert.deepEqual(h.requests[1].batch, h.requests[0].batch, 'retry preserves SQL and parameters');
  assert.notEqual(h.requests[0].signal, h.requests[1].signal);
  const log = await h.log(); assert.equal(log.length, 1);
  assert.equal(log[0].d1_batch_size, 1); assert.equal(log[0].d1_retries, 0);
  assert.equal(log[0].d1_request_bytes, h.requests[0].bytes);
  for (const secret of [token, 'private_table', 'private_parameter']) assert.ok(!JSON.stringify(log).includes(secret));
 } finally { await h.close(); }
});

for (const [status, message] of [[503, token], [200, 'time limit exceeded']]) test('CellphoneS stops at three attempts for a failing single request: ' + status, async () => {
 const h = await writerHarness(() => bad(status, message));
 try {
  await assert.rejects(async () => { await enqueue(h.query); await h.query.flush(); }, error => {
   const d = cellphonesD1Diagnostics(error);
   assert.equal(d.d1_attempts, 3); assert.equal(d.d1_retries, 2); assert.equal(d.d1_batch_size, 1);
   return true;
  });
  assert.deepEqual(h.requests.map(r => r.batch.length), [1, 1, 1]);
  assert.deepEqual(h.waits, [250, 500]);
  const logs = await h.log();
  assert.deepEqual(logs.map(r => [r.d1_batch_size, r.d1_retries]), [[1, 0], [1, 1], [1, 2]]);
 } finally { await h.close(); }
});

for (const status of [200, 400, 413, 503]) test('CellphoneS does not retry a single statement rejected for size: ' + status, async () => {
 const h = await writerHarness(() => bad(status, 'request too large'));
 try {
  await enqueue(h.query, 1);
  await assert.rejects(h.query.flush(), error => cellphonesD1Diagnostics(error).d1_message === 'D1_REQUEST_TOO_LARGE');
  assert.equal(h.requests.length, 1); assert.deepEqual(h.waits, []);
 } finally { await h.close(); }
});

test('CellphoneS retries a single timed out statement within the attempt limit', async () => {
 const h = await writerHarness(() => bad(200, 'time limit exceeded'));
 try {
  await enqueue(h.query, 1);
  await assert.rejects(h.query.flush(), error => {
   const d = cellphonesD1Diagnostics(error);
   return d.d1_message === 'D1_TIMEOUT' && d.d1_attempts === 3;
  });
  assert.deepEqual(h.requests.map(r => r.batch.length), [1, 1, 1]);
  assert.deepEqual(h.waits, [250, 500]);
 } finally { await h.close(); }
});

test('CellphoneS bounds retries independently for each queued statement', async () => {
 const attempts = new Map();
 const h = await writerHarness(batch => {
  const key = batch[0].params[0], count = (attempts.get(key) ?? 0) + 1;
  attempts.set(key, count); return count < 3 ? bad(503, token) : ok(batch);
 });
 try {
  await enqueue(h.query); await h.query.flush();
  assert.deepEqual(h.requests.map(r => r.batch.length), Array.from(attempts.values()).flatMap(count => Array(count).fill(1)));
  assert.ok([...attempts.values()].every(count => count === 3));
  assert.deepEqual(h.waits, Array.from({length: 8}, () => [250, 500]).flat());
  assert.equal((await h.log()).length, 16);
 } finally { await h.close(); }
});

for (const [status, message, label] of [[403, 'Forbidden ' + token, 'D1_PERMISSION'], [429, 'daily read quota exceeded ' + token, 'D1_QUOTA_OR_BUDGET'], [200, 'no such table: private_table ' + token, 'D1_SCHEMA_OR_SQL']]) test('CellphoneS does not retry permanent failures: ' + label, async () => {
 const h = await writerHarness(() => bad(status, message));
 try {
  await assert.rejects(async () => { await enqueue(h.query); await h.query.flush(); }, error => cellphonesD1Diagnostics(error).d1_message === label);
  assert.equal(h.requests.length, 1); assert.deepEqual(h.waits, []);
  assert.equal((await h.log())[0].d1_message, label);
 } finally { await h.close(); }
});

test('CellphoneS respects UTF-8 byte bounds and rejects a single oversized statement locally', async () => {
 const h = await writerHarness(ok);
 try {
  await enqueue(h.query, 12, 'đ'.repeat(3000)); await h.query.flush();
  assert.ok(h.requests.length > 1); assert.ok(h.requests.every(r => r.bytes <= 48000));
  const before = h.requests.length;
  await assert.rejects(enqueue(h.query, 1, 'đ'.repeat(25000)), error => cellphonesD1Diagnostics(error).d1_message === 'D1_REQUEST_TOO_LARGE');
  assert.equal(h.requests.length, before, 'oversized item never reaches D1');
  assert.equal((await h.log())[0].d1_batch_size, 1);
 } finally { await h.close(); }
});

test('assumed legacy contract reproduces 12-bind catalog failure; writer publishes twice without D1 failure', async () => {
 const catalog = await harness(24, 24), legacy = await harness(26, 24, legacySchema);
 try {
  assert.equal((await catalog.run()).status, 'PUBLISHED');
  const oldUpsert = catalog.calls.find(q => q.sql.startsWith('INSERT INTO catalog_items'));
  assert.equal(oldUpsert.params.length, 12);
  const sim = new D1Sim({schema: legacySchema});
  try {
   const failure = await sim.fetch('', {body: JSON.stringify({sql: oldUpsert.sql, params: oldUpsert.params})});
   assert.equal(failure.status, 400);
   const body = await failure.json();
   assert.equal(body.errors[0].code, 7500);
   assert.match(body.errors[0].message, /no such table: catalog_items/);
  } finally { sim.close(); }
  for (let attempt = 0; attempt < 2; attempt++) {
   const result = await legacy.run();
   assert.equal(result.status, 'PUBLISHED', JSON.stringify(result));
   assert.equal(result.records, legacy.rows.filter(row => row.status_discount !== 0).length); assert.equal(result.reference_records, 0);
   assert.equal(result.storage, 'LEGACY_DEAL_FEED');
   assert.equal(legacy.db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, legacy.rows.filter(row => row.status_discount !== 0).length);
   assert.equal(legacy.db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, legacy.rows.filter(row => row.status_discount !== 0).length);
   assert.ok(legacy.calls.every(q => !/INSERT INTO (catalog_items|price_observations)/.test(q.sql)));
   assert.deepEqual(await readdir(legacy.stateDir), ['catalog-cellphones.com.vn.json'], 'no failure log');
   legacy.calls.length = 0; legacy.advance();
  }
  // A former deal becoming a reference must remove that deal, not publish a fake discount.
  legacy.rows[0].discount = legacy.rows[0].price;
  legacy.rows[0].discount_rate = 0; legacy.rows[0].status_discount = 0;
  assert.equal((await legacy.run()).records, legacy.rows.filter(row => row.status_discount !== 0).length);
  assert.equal(legacy.db.prepare("SELECT COUNT(*) n FROM deal_feed WHERE product_id = '0'").get().n, 0);
  // Adding the catalog later must replay unchanged rows, including references.
  legacy.db.exec(schema);
  const upgraded = await legacy.run();
  assert.equal(upgraded.status, 'PUBLISHED'); assert.equal(upgraded.changed_records, legacy.rows.length);
  assert.equal(legacy.db.prepare('SELECT COUNT(*) n FROM catalog_items').get().n, legacy.rows.length);
  assert.equal(legacy.db.prepare('SELECT COUNT(*) n FROM price_observations').get().n, legacy.rows.length);
 } finally { await catalog.close(); await legacy.close(); }
});

// Existing but incompatible catalogs must remain HELD; never hide a schema error.
test('missing catalog column returns HTTP 400/7500 with 12 binds and no legacy fallback', async () => {
 const h = await harness(24, 24);
 try {
  h.db.exec('ALTER TABLE catalog_items RENAME COLUMN specs_json TO unavailable_specs_json');
  const result = await h.run();
  assert.equal(result.status, 'HELD');
  assert.equal(result.d1_phase, 'CATALOG_UPSERT');
  assert.equal(result.d1_message, 'D1_SCHEMA_OR_SQL');
  assert.equal(result.d1_http_status, 400);
  assert.deepEqual(result.d1_error_codes, [7500]);
  assert.equal(result.d1_parameter_count, 12);
  assert.equal(result.d1_attempts, 1);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, 0);
  assert.deepEqual(await readdir(h.stateDir), ['FEED_JOBS.log']);
 } finally { await h.close(); }
});
