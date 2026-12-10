import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {openLocalDelta, contentHash, priceObservationStatements} from '../lib/local-delta-sync.mjs';
import {runCouponJob} from '../scripts/coupon-job.mjs';
import {runDealJob} from '../scripts/deal-feed-job.mjs';
import {couponRows, dealRows, observedAt, publisherId} from './fixtures/local-delta-sync.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
const noFetch = () => assert.fail('No network allowed');
const sample = {id: '1', price_vnd: 10000, observed_at: observedAt, source_kind: 'offline-fixture', source_url: '/go/offline-fixture', item_id: 'catalog-fixture', nested: {b: 2, a: 1}};
const recent = [{total_rows: 1000, selected_rows: 1000}];

test('1000 coupons: unchanged = 0 D1 statements; 25 changes = 5 batched writes (10/12 M2: 5 rows x 17 params <= 100) and 0 SELECTs', async () => {
 const stateDir = await mkdtemp(new URL('../.tmp-delta-coupon-', import.meta.url));
 const db = new DatabaseSync(':memory:'); db.exec(schema);
 const calls = [];
 const query = async (sql, params = []) => {
  calls.push(sql);
  const s = db.prepare(sql);
  return s.columns().length ? {results: s.all(...params)} : {results: [], meta: s.run(...params)};
 };
 const options = {publisherId, execute: true, previousRows: 1000};
 let clock = Date.parse(observedAt);
 const rows = couponRows();
 const run = (batch = rows, extra = {}) => runCouponJob({...options, pagesOverride: [{rows: batch,
  evidence: {endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false', observed_at: new Date(clock).toISOString()}}], ...extra},
 {stateDir, query, now: () => clock, env: {}, fetchImpl: noFetch});
 try {
  assert.equal((await run()).status, 'PUBLISHED');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 1000);
  calls.length = 0; clock += 3600000;
  assert.equal((await run()).changed_records, 0); assert.equal(calls.length, 0);
  const updated = structuredClone(rows);
  for (const row of updated.slice(0, 25)) row.coupons[0].coupon_desc = 'Điều kiện mẫu đã đổi';
  const result = await run(updated);
  assert.equal(result.status, 'PUBLISHED'); assert.equal(result.changed_records, 25);
  assert.equal(calls.length, 5); assert.ok(calls.every(sql => sql.startsWith('INSERT INTO coupon_feed_shopee')));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM coupon_feed_shopee WHERE description = 'Điều kiện mẫu đã đổi'").get().n, 25);
  assert.equal(db.prepare('SELECT observed_at FROM coupon_feed_shopee WHERE id = ?').get('999').observed_at, observedAt);
  const path = stateDir + '/coupon-shopee.json', saved = await readFile(path, 'utf8');
  calls.length = 0;
  assert.equal((await run(rows, {execute: false})).status, 'DRY_RUN');
  assert.equal(await readFile(path, 'utf8'), saved); assert.equal(calls.length, 0);
  const removed = await run(updated.slice(1), {previousRows: 999});
  assert.equal(removed.status, 'PUBLISHED'); assert.equal(removed.removed_records, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee WHERE id = ?').get('0').n, 0);
  calls.length = 0;
  const held = await run(updated.slice(0, 400), {previousRows: 1});
  assert.equal(held.reason, 'COUPON_ROWS_BELOW_HALF'); assert.equal(calls.length, 0);
  // Failure must not advance cache; a retry still writes the changed record.
  const stable = await readFile(path, 'utf8');
  const failingRows = structuredClone(updated.slice(1)); failingRows[0].name += ' thay đổi';
  const failing = await runCouponJob({...options, previousRows: 999, pagesOverride: [{rows: failingRows, evidence: {endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false', observed_at: observedAt}}]},
   {stateDir, now: () => clock, env: {}, fetchImpl: noFetch, query: async () => { throw Error('D1_REQUEST_FAILED'); }});
  assert.equal(failing.status, 'HELD'); assert.equal(await readFile(path, 'utf8'), stable);
  assert.equal((await run(failingRows, {previousRows: 999})).changed_records, 1);
  calls.length = 0; clock += 48 * 3600000;
  const renewed = await run(failingRows, {previousRows: 999});
  assert.equal(renewed.status, 'PUBLISHED'); assert.equal(renewed.changed_records, 999, 'expired conservative cutoffs must be refreshed, never silently left dead');
 } finally { db.close(); await rm(stateDir, {recursive: true, force: true}); }
});

test('deal job: local history, only real price changes, partial pages preserve other deals', async () => {
 const stateDir = await mkdtemp(new URL('../.tmp-delta-deal-', import.meta.url));
 const historyDir = stateDir + '/history';
 const db = new DatabaseSync(':memory:'); db.exec(schema);
 const calls = [];
 const query = async (sql, params = []) => {
  calls.push(sql); const s = db.prepare(sql);
  return s.columns().length ? {results: s.all(...params)} : {results: [], meta: s.run(...params)};
 };
 let clock = Date.parse(observedAt);
 const rows = dealRows();
 const run = (batch = rows, extra = {}) => runDealJob({domain: 'cellphones.com.vn', execute: true, previousRows: 1, historyDir,
  pagesOverride: [{rows: batch, evidence: {observed_at: new Date(clock).toISOString()}}], ...extra},
 {stateDir, query, now: () => clock, env: {}, fetchImpl: noFetch});
 try {
  const first = await run(); assert.equal(first.status, 'PUBLISHED', JSON.stringify(first));
  assert.deepEqual(await readdir(historyDir), ['cellphones.fixture.jsonl']);
  calls.length = 0; clock += 3600000;
  assert.equal((await run()).changed_records, 0); assert.equal(calls.length, 1, 'schema probe only');
  calls.length = 0;
  const changed = structuredClone(rows);
  changed[0].discount = 300000; changed[0].discount_rate = 0.4;
  changed[1].name += ' tên mới';
  const result = await run(changed); assert.equal(result.status, 'PUBLISHED'); assert.equal(result.changed_records, 2);
  // CellphoneS also updates its catalog and appends the changed catalog price.
  assert.equal(calls.length, 7); assert.equal(calls.filter(sql => sql.startsWith('SELECT')).length, 1);
  for (const [table, count] of [['catalog_items', 2], ['deal_feed', 2], ['deal_history', 1], ['price_observations', 1]]) {
   assert.equal(calls.filter(sql => sql.startsWith('INSERT INTO ' + table + ' (')).length, count);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 1001);
  // History may succeed before an upsert fails. Later retries must not duplicate it.
  changed[0].discount = 240000; changed[0].discount_rate = 0.52; clock += 3600000;
  const failed = await runDealJob({domain: 'cellphones.com.vn', execute: true, previousRows: 1, historyDir,
   pagesOverride: [{rows: changed, evidence: {observed_at: new Date(clock).toISOString()}}]},
  {stateDir, env: {}, now: () => clock, fetchImpl: noFetch, query: async (sql, params) => {
   if (sql.startsWith('INSERT INTO deal_feed (')) throw Error('D1_REQUEST_FAILED');
   return query(sql, params);
  }});
  assert.equal(failed.status, 'HELD');
  assert.equal(db.prepare('SELECT price_vnd FROM deal_feed WHERE product_id = ?').get(String(changed[0].product_id)).price_vnd, 300000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 1002);
  clock += 3600000; // A new observation time (and job run ID) on retry.
  assert.equal((await run(changed)).status, 'PUBLISHED');
  assert.equal(db.prepare('SELECT price_vnd FROM deal_feed WHERE product_id = ?').get(String(changed[0].product_id)).price_vnd, 240000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 1002);
  // A changed listing price/discount with the same sale price is not a new observation.
  calls.length = 0; changed[0].price = 600000; changed[0].discount_rate = 0.6;
  assert.equal((await run(changed)).changed_records, 1); assert.equal(calls.length, 3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 1002);
  // Returning to an earlier price must still append exactly one observation.
  changed[0].discount = 300000; changed[0].discount_rate = 0.5; clock += 3600000;
  assert.equal((await run(changed)).changed_records, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_history').get().n, 1003);
  assert.equal(db.prepare('SELECT price_vnd FROM deal_history ORDER BY id DESC LIMIT 1').get().price_vnd, 300000);
  calls.length = 0; clock += 3600000;
  assert.equal((await run(changed)).changed_records, 0); assert.equal(calls.length, 1, 'schema probe only');
  const extra = dealRows(1); extra[0].product_id = 'new-id';
  const partial = await run(extra, {minFirstRun: 1});
  assert.equal(partial.status, 'HELD'); assert.equal(partial.reason, 'DEAL_ROWS_BELOW_HALF');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, 1000);
 } finally { db.close(); await rm(stateDir, {recursive: true, force: true}); }
});

test('hash cache: canonical content, price observations, locks, corrupt cache and scope isolation', async () => {
 const stateDir = await mkdtemp(new URL('../.tmp-delta-cache-', import.meta.url));
 const options = {stateDir, jobName: 'unit', scope: 'db-one', records: [sample]};
 try {
  assert.equal(contentHash(sample), contentHash({...sample, nested: {a: 1, b: 2}, observed_at: '2026-11-08T00:00:00Z'}));
  let delta = await openLocalDelta({...options, dryRun: true});
  assert.equal(delta.changed.length, 1); await delta.close(); assert.deepEqual(await readdir(stateDir), []);
  delta = await openLocalDelta(options);
  await assert.rejects(openLocalDelta(options), /DELTA_JOB_LOCKED/);
  assert.equal(priceObservationStatements(delta).length, 1);
  await delta.commit(recent); await delta.close();
  delta = await openLocalDelta({...options, records: [{...sample, nested: {a: 2}, observed_at: '2026-11-07T03:00:00Z'}]});
  assert.equal(delta.changed.length, 1); assert.equal(priceObservationStatements(delta).length, 0); await delta.close();
  delta = await openLocalDelta({...options, records: [{...sample, price_vnd: 9000}]});
  assert.equal(priceObservationStatements(delta).length, 1); await delta.close();
  // The observation SQL runs against the real schema and its catalog FK.
  const db = new DatabaseSync(':memory:'); db.exec(schema);
  db.prepare('INSERT INTO catalog_items (id, platform, updated_at) VALUES (?, ?, ?)').run(sample.item_id, 'offline-fixture', observedAt);
  const statements = priceObservationStatements(delta);
  for (const statement of [...statements, ...statements]) db.prepare(statement.sql).run(...statement.params);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM price_observations').get().n, 1); db.close();
  delta = await openLocalDelta({...options, retainMissing: true, records: []});
  assert.deepEqual(delta.removed, []); await delta.commit(recent); await delta.close();
  delta = await openLocalDelta(options); assert.equal(delta.changed.length, 0); await delta.close();
  delta = await openLocalDelta({...options, scope: 'db-two'}); assert.equal(delta.initial, true); await delta.close();
  await writeFile(stateDir + '/unit.json', '{broken');
  await assert.rejects(openLocalDelta(options), /DELTA_CACHE_INVALID/);
  assert.ok(!(await readdir(stateDir)).includes('unit.json.lock'));
 } finally { await rm(stateDir, {recursive: true, force: true}); }
});

test('hash cache: orphaned lock file older than 10 minutes -> reclaimed, fresh lock still refused', async () => {
 const {utimes, writeFile: put} = await import('node:fs/promises');
 const stateDir = await mkdtemp(new URL('../.tmp-delta-orphan-', import.meta.url));
 const options = {stateDir, jobName: 'unit', scope: 'db-one', records: [sample]};
 try {
  const lock = stateDir.replace(/[\\/]$/, '') + '/unit.json.lock';
  await put(lock, '');
  await assert.rejects(openLocalDelta(options), /DELTA_JOB_LOCKED/);
  const old = new Date(Date.now() - 20 * 60000); await utimes(lock, old, old);
  const delta = await openLocalDelta(options);
  await delta.close();
  assert.deepEqual((await readdir(stateDir)).filter(name => name.endsWith('.lock')), []);
 } finally { await rm(stateDir, {recursive: true, force: true}); }
});
