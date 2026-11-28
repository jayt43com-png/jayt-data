import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {tikiSourceOutput} from '../src/tiki.js';
import {fetchDealPages, runDealJob, parseDealRow} from '../scripts/deal-feed-job.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11480/source.json', import.meta.url), 'utf8'));
const now = () => Date.parse(fixture.observed_at);
const pages = rows => [{rows, evidence: {observed_at: fixture.observed_at, source: 'fixture'}}];
const products = count => Array.from({length: count}, (_, i) => ({...fixture.product, product_id: String(100001 + i),
 aff_link: fixture.product.aff_link.replaceAll('100001', String(100001 + i))}));
const productApi = async url => new Response(JSON.stringify({id: Number(new URL(url).pathname.split('/').pop()),
 price: 350000, current_seller: {price: 350000}, inventory_status: 'available'}),
 {headers: {'content-type': 'application/json', date: new Date(now()).toUTCString()}});

for (const [count, status] of [[282, 'PASS'], [141, 'PASS'], [140, 'HELD'], [0, 'HELD'], [undefined, 'HELD'], [-1, 'HELD']]) {
 test(`nguồn-hàng: ${count} bản ghi -> ${status} tại nửa trung vị 282`, () => {
  const result = tikiSourceOutput(count);
  assert.equal(result.status, status);
  assert.equal(result.minimum_records, 141);
  assert.equal(result.median_records, 282);
  assert.equal(result.layer, 'nguon-hang');
 });
}
test('nguồn-hàng: đủ số nhưng nguồn lỗi -> HELD', () => {
 assert.equal(tikiSourceOutput(282, {failed: true}).status, 'HELD');
});

test('parser Tiki: đủ nguồn và affiliate -> giữ giá; thiếu link/giá, trùng id -> loại', async () => {
 assert.equal(parseDealRow(fixture.product, 'tiki.vn', [], now()).record.price_vnd, 350000);
 for (const patch of [{aff_link: undefined}, {discount: 0}, {update_time: undefined}]) {
  assert.equal(parseDealRow({...fixture.product, ...patch}, 'tiki.vn', [], now()).record, undefined);
 }
 const out = await runDealJob({domain: 'tiki.vn', pagesOverride: pages([...products(141), fixture.product])},
  {now, fetchImpl: productApi});
 assert.equal(out.status, 'DRY_RUN');
 assert.equal(out.records, 141);
 assert.equal(out.duplicates, 1);
 assert.equal(out.output_contract.status, 'PASS');
});

test('nguồn-hàng: trang JSON hỏng giữa hai trang -> lỗi rõ, không bỏ qua', async () => {
 let calls = 0;
 await assert.rejects(fetchDealPages('fixture', {domain: 'tiki.vn', now, maxPages: 3,
  fetchImpl: async () => new Response(++calls === 2 ? fixture.malformed : JSON.stringify({data: products(50)}),
   {headers: {'content-type': 'application/json'}})}), /DEAL_SOURCE_JSON_INVALID/);
 assert.equal(calls, 2);
});

for (const [name, status, body] of [['rỗng', 200, fixture.empty], ['403', 403, fixture.error],
 ['lỗi API', 200, fixture.error], ['đổi cấu trúc', 200, fixture.changed], ['JSON hỏng', 200, fixture.malformed],
 ['500', 500, fixture.error]]) {
 test(`nguồn-hàng: ${name} -> giữ bản tốt, không ghi, LEO_THANG`, async t => {
  const dir = await mkdtemp(new URL('../.tmp-source-contract-', import.meta.url));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const envFile = join(dir, 'fixture.env');
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
  const prior = {catalog: {records: [{...fixture.product, platform: 'tiki', id: 'fixture-good', fixtureOnly: false}]}, links: []};
  const sql = [];
  const result = await runDealJob({execute: true, domain: 'tiki.vn', envFile, noPace: true, extraWaits: []}, {
   now, stateDir: dir, env: {},
   fetchImpl: async () => new Response(typeof body === 'string' ? body : JSON.stringify(body),
    {status, headers: {'content-type': 'application/json'}}),
   query: async (statement) => { sql.push(statement); assert.match(statement, /^SELECT/); return {results: [{retained_records: 1}]}; }
  });
  assert.equal(result.status, 'HELD');
  assert.equal(result.records, 1);
  assert.equal(result.output_contract.status, 'HELD');
  assert.equal(result.output_contract.observed_records, 0);
  assert.equal(result.escalation, 'LEO_THANG');
  assert.equal(result.exit_code, 1);
  assert.equal(sql.length, 1);
  const merged = mergeSnapshotFeeds({}, prior, {}, {'deal-tiki': result}, {now: now()});
  assert.deepEqual(merged.catalog.records, prior.catalog.records);
 });
}

test('nguồn-hàng: xoay trang, 140 món hoặc cổng bỏ hết -> HELD trước mọi ghi', async () => {
 for (const afterGate of [false, true]) {
  const statements = [];
  const result = await runDealJob({execute: true, domain: 'tiki.vn', startPage: 20,
   pagesOverride: pages(products(afterGate ? 141 : 140))}, {now, env: {}, fetchImpl: productApi,
   query: async sql => { statements.push(sql); assert.match(sql, /^SELECT/); return {results: [{retained_records: 3}]}; },
   beforePublish: async () => ({acceptedRecords: []})});
  assert.equal(result.status, 'HELD');
  assert.equal(result.reason, 'DEAL_OUTPUT_CONTRACT_BELOW_HALF');
  assert.equal(result.records, 3);
  assert.equal(result.output_contract.observed_records, afterGate ? 0 : 140);
  assert.equal(result.output_contract.minimum_records, 141);
  assert.equal(statements.length, 1);
 }
});

test('nguồn-hàng: mọi API sản phẩm lỗi -> giữ bản tốt và đo dưới ngưỡng', async () => {
 let calls = 0;
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages(products(141))}, {
  now, fetchImpl: async () => { calls++; return new Response('{}', {status: 403}); }
 });
 assert.equal(calls, 30);
 assert.equal(result.status, 'HELD');
 assert.equal(result.output_contract.observed_records, 111);
 assert.equal(result.price_check.reasons.PRODUCT_HTTP, 30);
});

test('CLI nguồn-hàng: fixture rỗng -> mã thoát 1 và LEO_THANG', async t => {
 const dir = await mkdtemp(new URL('../.tmp-source-cli-', import.meta.url));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const file = join(dir, 'empty.json');
 await writeFile(file, JSON.stringify(fixture.empty));
 const child = spawnSync(process.execPath, ['scripts/deal-feed-job.mjs', '--domain', 'tiki.vn',
  '--dry-run', '--feed-file', file], {encoding: 'utf8', timeout: 15000});
 assert.equal(child.status, 1);
 assert.match(child.stderr, /LEO_THANG/);
 assert.equal(JSON.parse(child.stdout).status, 'HELD');
});

test('nguồn-hàng: feed-file có món hoặc execute -> không gọi mạng, không ghi', async t => {
 const dir = await mkdtemp(new URL('../.tmp-source-file-', import.meta.url));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const file = join(dir, 'feed.json');
 await writeFile(file, JSON.stringify({data: products(50)}));
 let calls = 0;
 for (const execute of [false, true]) {
  const result = await runDealJob({domain: 'tiki.vn', feedFile: file, execute}, {now, env: {},
   fetchImpl: async () => { calls++; throw Error('REAL_NETWORK_FORBIDDEN'); }});
  assert.equal(result.status, 'HELD');
  assert.equal(result.exit_code, 1);
  if (execute) assert.equal(result.reason, 'DEAL_FIXTURE_EXECUTE_FORBIDDEN');
 }
 assert.equal(calls, 0);
});

test('nguồn-hàng: chỉ đếm bản giữ lại còn mới, không gia hạn hay sửa dữ liệu', async t => {
 const db = new DatabaseSync(':memory:');
 t.after(() => db.close());
 db.exec('CREATE TABLE deal_feed (domain TEXT, source_updated_at TEXT, observed_at TEXT)');
 const insert = db.prepare('INSERT INTO deal_feed VALUES (?, ?, ?)');
 for (const [domain, source, observed] of [['tiki.vn', now(), now()], ['tiki.vn', now() - 72 * 3600000, now()],
  ['tiki.vn', now() + 1, now()], ['tiki.vn', now(), now() + 1], ['cellphones.com.vn', now(), now()]]) {
  insert.run(domain, new Date(source).toISOString(), new Date(observed).toISOString());
 }
 const before = db.prepare('SELECT * FROM deal_feed').all();
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages([])}, {now,
  query: async (sql, params) => ({results: db.prepare(sql).all(...params)})});
 assert.equal(result.records, 1);
 assert.equal(result.output_contract.observed_records, 0);
 assert.deepEqual(db.prepare('SELECT * FROM deal_feed').all(), before);
});
