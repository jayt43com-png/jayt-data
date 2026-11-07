import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {test} from 'node:test';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {dealRows, observedAt} from './fixtures/local-delta-sync.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
const token = 'private-offline-token';
async function harness(count = 12, deals = 8) {
 const db = new DatabaseSync(':memory:'); db.exec(schema);
 const stateDir = await mkdtemp(new URL('../.tmp-cellphones-d1-', import.meta.url));
 const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000000', CLOUDFLARE_API_TOKEN_V3: token};
 const rows = dealRows(count).map((r, i) => i < deals ? r : {...r, discount: r.price, discount_rate: 0, status_discount: 0});
 const calls = [];
 let clock = Date.parse(observedAt), fault, failureStatus = 403;
 const fetchImpl = async (url, request) => {
  assert.equal(new URL(url).hostname, 'api.cloudflare.com');
  assert.equal(request.method, 'POST'); assert.equal(request.redirect, 'manual');
  const {sql, params} = JSON.parse(request.body);
  calls.push({sql, params, bytes: Buffer.byteLength(request.body)});
  if (fault?.(sql)) return {status: failureStatus, json: async () => ({success: false, errors: [{code: 7500, message: token + sql + JSON.stringify(params)}]})};
  const stmt = db.prepare(sql);
  const result = stmt.columns().length ? {success: true, results: stmt.all(...params)} : {success: true, results: [], meta: stmt.run(...params)};
  return {status: 200, json: async () => ({success: true, result: [result]})};
 };
 return {db, rows, calls, stateDir, setFault: (value, status = 403) => { fault = value; failureStatus = status; }, advance: () => { clock += 3600000; },
  run: () => runDealJob({domain: 'cellphones.com.vn', execute: true, minFirstRun: 1,
   pagesOverride: [{rows, evidence: {observed_at: new Date(clock).toISOString()}}]}, {env, fetchImpl, stateDir, now: () => clock}),
  close: async () => { db.close(); await rm(stateDir, {recursive: true, force: true}); }};
}

test('1000 synthetic CellphoneS rows use individual bounded statements; warm delta writes zero', async () => {
 const h = await harness(1000, 320);
 try {
  const result = await h.run();
  assert.equal(result.status, 'PUBLISHED', JSON.stringify(result));
  assert.equal(result.records, 320); assert.equal(result.reference_records, 680);
  assert.equal(h.calls.length, 3321, '1 baseline + 1000 catalog + 680 removals + 640 deal/history + 1000 observations');
  assert.ok(h.calls.every(c => c.params.length <= 15 && c.bytes < 10000));
  h.calls.length = 0; h.advance();
  const warm = await h.run();
  assert.equal(warm.status, 'PUBLISHED'); assert.equal(warm.changed_records, 0); assert.equal(h.calls.length, 0);
  h.rows[0].discount = 300000; h.rows[0].discount_rate = 0.4;
  h.rows[1].name += ' tên mới';
  assert.equal((await h.run()).changed_records, 2);
  assert.equal(h.calls.length, 6, 'two catalog/deal upserts, one history and one price observation');
 } finally { await h.close(); }
});

for (const [phase, prefix] of [
 ['BASELINE_READ', 'SELECT total_rows'], ['CATALOG_UPSERT', 'INSERT INTO catalog_items'],
 ['DEAL_REMOVE', 'DELETE FROM deal_feed'], ['DEAL_DELTA', 'INSERT INTO deal_feed ('],
 ['PRICE_OBSERVATION', 'INSERT INTO price_observations']
]) test('CellphoneS D1 failure at ' + phase + ' keeps safe diagnostics and retries from uncommitted cache', async () => {
 const h = await harness();
 try {
  h.setFault(sql => sql.startsWith(prefix));
  const result = await h.run(), failed = h.calls.at(-1);
  assert.equal(result.status, 'HELD'); assert.equal(result.reason, 'D1_REQUEST_FAILED');
  assert.equal(result.d1_failure, 'HTTP'); assert.equal(result.d1_http_status, 403);
  assert.deepEqual(result.d1_error_codes, [7500]); assert.equal(result.d1_attempts, 1);
  assert.equal(result.d1_phase, phase); assert.equal(result.d1_statements, h.calls.length);
  assert.equal(result.d1_request_bytes, failed.bytes); assert.equal(result.d1_parameter_count, failed.params.length);
  for (const secret of [token, failed.sql, h.rows[0].name, h.rows[0].aff_link]) assert.ok(!JSON.stringify(result).includes(secret));
  assert.deepEqual(await readdir(h.stateDir), [], 'failure neither commits cache nor leaves a lock');
  h.setFault(null);
  assert.equal((await h.run()).status, 'PUBLISHED');
  for (const [table, count] of [['catalog_items', 12], ['deal_feed', 8], ['deal_history', 8], ['price_observations', 12]]) {
   assert.equal(h.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, count, 'recovery has no duplicates in ' + table);
  }
  h.calls.length = 0; h.advance();
  assert.equal((await h.run()).changed_records, 0); assert.equal(h.calls.length, 0);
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
  assert.deepEqual(await readdir(h.stateDir), []);
  let failures = 0;
  h.setFault(() => failures++ === 0, 503);
  assert.equal((await h.run()).status, 'PUBLISHED');
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 8);
 } finally { await h.close(); }
});
