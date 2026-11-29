import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fetchDealPages, parseDealRow, runDealJob} from '../scripts/deal-feed-job.mjs';
import {tikiSourceOutput} from '../src/tiki.js';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const cases = JSON.parse(await readFile(new URL('./fixtures/V2-11553/payloads.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11473/tiki-null-metadata.json', import.meta.url), 'utf8'));
const now = () => Date.parse(cases.observed_at);
const product = {...fixture.product, source: cases.source, observed_at: cases.observed_at};
const pages = rows => [{rows, evidence: {source: cases.source, observed_at: cases.observed_at}}];
const response = body => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});
const productApi = async () => response({id: Number(product.product_id), price: product.discount,
 current_seller: {price: product.discount}, inventory_status: 'available'});
const fetchProduct = async () => {
 const res = await productApi();
 res.headers.set('date', new Date(now()).toUTCString());
 return res;
};

for (const [field, value] of [['price', [500000]], ['discount', [350000]],
 ['discount_rate', [0.3]], ['status_discount', {}], ['name', ['Sách mẫu']]]) {
 test(`Tiki kiểu trường: ${field} là object -> loại, không ép thành giá hoặc chữ`, () => {
  const result = parseDealRow({...product, [field]: value}, 'tiki.vn', [], now());
  assert.equal(result.record, undefined);
  assert.equal(result.held, 'TIKI_PAYLOAD_INVALID');
 });
}

test('Tiki kiểu trường: giá dạng chuỗi hợp lệ và metadata trống -> giữ đúng giá', () => {
 const result = parseDealRow({...product, price: '500000', discount: '350000'}, 'tiki.vn', [], now());
 assert.equal(result.record.price_vnd, 350000);
 assert.equal(result.record.listing_price_vnd, 500000);
});

test('Tiki kiểu trường tải: 20 giá sai kiểu rồi món hợp lệ -> vẫn kiểm và giữ món sau', async () => {
 const invalid = Array.from({length: 20}, (_, index) => ({...product, product_id: 'bad-' + index, discount: [350000]}));
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages([...invalid, product])},
  {now, fetchImpl: fetchProduct, sourceMedian: 2});
 assert.equal(result.records, 1);
 assert.equal(result.held, invalid.length);
 assert.equal(result.output_contract.status, 'PASS');
});

for (const status of ['HELD', 'PUBLISHED']) {
 test(`Tiki snapshot ${status}: quá 6 giờ, thiếu giờ, giờ tương lai -> loại; đúng biên -> giữ`, () => {
  const rows = [...cases.retained_ages_ms, null].map((age, index) => ({...product, platform: 'tiki',
   id: 'tiki:fixture-' + index, fixtureOnly: true, observed_at: age === null ? undefined : new Date(now() - age).toISOString()}));
  const unrelated = {...product, platform: 'cellphones', id: 'cellphones:fixture', fixtureOnly: true, observed_at: '2026-11-01T00:00:00.000Z'};
  const independent = {...unrelated, platform: 'tiki', domain: undefined, id: 'tiki:independent'};
  const previous = {catalog: {records: [...rows, unrelated, independent]}, links: []};
  const staged = status === 'PUBLISHED' ? {'deal-tiki': {records: [...rows, independent], links: []}} : {};
  const merged = mergeSnapshotFeeds({}, previous, staged, {'deal-tiki': {status}}, {now: now()});
  const expected = rows.filter(row => {
   const age = now() - Date.parse(row.observed_at);
   return age >= 0 && age <= 21600000;
  });
  assert.deepEqual(merged.catalog.records.filter(row => row.domain === 'tiki.vn' && row.platform === 'tiki'), expected);
  assert.deepEqual(merged.catalog.records.find(row => row.platform === 'cellphones'), unrelated);
  assert.deepEqual(merged.catalog.records.find(row => row.id === independent.id), independent);
  assert.equal(previous.catalog.records.length, rows.length + 2);
  assert.equal(Date.parse(buildSnapshot(merged, {now: now(), allowFixtures: true}).generatedAt), now());
 });
}

test('Tiki snapshot tải lỗi: 20 món cũ từ price-job -> loại hết, snapshot vẫn xây đúng giờ', () => {
 const rows = Array.from({length: 20}, (_, index) => ({...product, platform: 'tiki',
  id: 'tiki:fixture-' + index, fixtureOnly: true, observed_at: new Date(now() - 21600001).toISOString()}));
 const merged = mergeSnapshotFeeds({}, {catalog: {records: []}, links: []},
  {'price-job': {records: rows, links: []}}, {'price-job': {status: 'PUBLISHED'}, 'deal-tiki': {status: 'HELD'}}, {now: now()});
 assert.deepEqual(merged.catalog.records, []);
 const snapshot = buildSnapshot(merged, {now: now(), allowFixtures: true});
 assert.equal(Date.parse(snapshot.generatedAt), now());
 assert.ok(snapshot.shelves.every(shelf => shelf.items.every(item => item.platform !== 'tiki')));
});

for (const body of [...cases.invalid_envelopes, {data: {success: false, data: [product]}}]) {
 test(`Tiki schema: ${JSON.stringify(body).slice(0, 75)} -> từ chối trước khi thu thập`, async () => {
  await assert.rejects(fetchDealPages('fixture', {domain: 'tiki.vn', now,
   fetchImpl: async () => response(body)}), /ENVELOPE_REJECTED/);
 });
}

test('Tiki payload hỗn hợp: dòng null và sai kiểu -> giữ món hợp lệ phía sau', async () => {
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages([...cases.invalid_rows, product])},
  {now, fetchImpl: fetchProduct, sourceMedian: 2});
 assert.equal(result.status, 'DRY_RUN');
 assert.equal(result.records, 1);
 assert.equal(result.held, cases.invalid_rows.length);
 assert.equal(result.price_check.matched, 1);
 assert.deepEqual(result.output_contract, {layer: 'nguon-hang', status: 'PASS',
  median_records: 2, minimum_records: 1, observed_records: 1});
 assert.equal(result.exit_code, 0);
});

test('Tiki payload tải lỗi: mọi dòng sai -> HELD rõ lý do, không ghi, LEO_THANG', async () => {
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages(Array(20).fill(null))}, {now});
 assert.equal(result.reason, 'DEAL_NO_SELECTION');
 assert.equal(result.output_contract.status, 'HELD');
 assert.equal(result.output_contract.observed_records, 0);
 assert.equal(result.exit_code, 1);
 assert.equal(result.escalation, 'LEO_THANG');
});

test('Tiki JSON: văn bản chứa NaN -> giữ nguyên; giá NaN -> null và bị loại', async () => {
 const name = 'Sách: NaN và số';
 const text = JSON.stringify({data: [{...product, name}, {...product, product_id: '2', price: 'NaN'}]})
  .replace('"price":"NaN"', '"price":NaN');
 const fetched = await fetchDealPages('fixture', {domain: 'tiki.vn', now,
  fetchImpl: async () => new Response(text, {headers: {'content-type': 'application/json'}})});
 assert.equal(fetched.pages[0].rows[0].name, name);
 assert.equal(fetched.pages[0].rows[1].price, null);
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: fetched},
  {now, fetchImpl: fetchProduct, sourceMedian: 2});
 assert.equal(result.records, 1);
 assert.equal(result.held, 1);
});

for (const median of [0, -1, null, '2', NaN, Infinity, 1.5]) {
 test(`Tiki hợp đồng: trung vị ${median} không hợp lệ -> HELD dù có món`, () => {
  const out = tikiSourceOutput(1, {median});
  assert.equal(out.status, 'HELD');
  assert.equal(out.median_records, null);
  assert.equal(out.minimum_records, null);
  assert.equal(out.observed_records, 1);
 });
}
test('Tiki hợp đồng biên: trung vị lẻ và số món 0 -> kiểm sàn làm tròn lên', () => {
 assert.equal(tikiSourceOutput(1, {median: 3}).status, 'HELD');
 assert.equal(tikiSourceOutput(2, {median: 3}).status, 'PASS');
 assert.equal(tikiSourceOutput(2, {median: 3, failed: true}).status, 'HELD');
 assert.equal(tikiSourceOutput(0, {median: 0}).status, 'HELD');
});

test('Tiki giữ bản cũ: đúng 6 giờ còn mới, quá 1 ms hoặc tương lai -> không tính', async t => {
 const db = new DatabaseSync(':memory:');
 t.after(() => db.close());
 db.exec('CREATE TABLE deal_feed (domain TEXT, source_updated_at TEXT, observed_at TEXT)');
 for (const age of cases.retained_ages_ms) db.prepare('INSERT INTO deal_feed VALUES (?, ?, ?)')
  .run('tiki.vn', cases.observed_at, new Date(now() - age).toISOString());
 const before = db.prepare('SELECT * FROM deal_feed').all();
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages([])}, {now,
  query: async (sql, params) => {
   assert.match(sql, /^SELECT/);
   return {results: db.prepare(sql).all(...params)};
  }});
 assert.equal(result.retained_records, cases.retained_ages_ms.filter(age => age >= 0 && age <= 21600000).length);
 assert.equal(result.output_contract.observed_records, 0);
 assert.equal(result.escalation, 'LEO_THANG');
 assert.deepEqual(db.prepare('SELECT * FROM deal_feed').all(), before);
});

test('Tiki lỗi hai lượt: 403 rồi sai schema -> cảnh báo, không chặn xây snapshot mỗi 2 giờ', async t => {
 const dir = await mkdtemp(new URL('../.tmp-tiki-payload-', import.meta.url));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const envFile = join(dir, 'fixture.env');
 await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
 const previous = {catalog: {records: [{...product, platform: 'tiki', id: 'fixture-good', fixtureOnly: true}]}, links: []};
 for (const [index, status] of [403, 200].entries()) {
  const clock = () => now() + index * 2 * 3600000;
  const result = await runDealJob({domain: 'tiki.vn', envFile}, {now: clock,
   fetchImpl: async () => new Response('{"data":null}', {status, headers: {'content-type': 'application/json'}})});
  assert.equal(result.reason, index ? 'ENVELOPE_REJECTED' : 'DEAL_SOURCE_FORBIDDEN_403');
  assert.equal(result.output_contract.status, 'HELD');
  assert.equal(result.escalation, 'LEO_THANG');
  assert.equal(result.exit_code, 1);
  const merged = mergeSnapshotFeeds({}, previous, {}, {'deal-tiki': result}, {now: clock()});
  assert.deepEqual(merged.catalog.records, previous.catalog.records);
  const snapshot = buildSnapshot(merged, {now: clock(), allowFixtures: true});
  assert.equal(Date.parse(snapshot.generatedAt), clock());
  assert.equal(merged.catalog.records[0].observed_at, cases.observed_at);
 }
});
