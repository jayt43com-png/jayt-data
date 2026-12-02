import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {runDealJob, TIKI_PRICE_CHECK_LIMIT} from '../scripts/deal-feed-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11473/tiki-null-metadata.json', import.meta.url), 'utf8'));
// The real job writes an audit relative to cwd; isolate it from other test files.
const originalCwd = process.cwd();
const directory = await mkdtemp(new URL('./fixtures/V2-11583-', import.meta.url));
process.chdir(directory);
after(async () => { process.chdir(originalCwd); await rm(directory, {recursive: true, force: true}); });
const now = () => Date.parse(fixture.observed_at);
const row = (id, patch = {}) => ({...fixture.product, product_id: String(id),
 aff_link: fixture.product.aff_link.replaceAll(fixture.product.product_id, String(id)), ...patch});
const productApi = async url => new Response(JSON.stringify({id: Number(new URL(url).pathname.split('/').pop()),
 price: fixture.product.discount, current_seller: {price: fixture.product.discount}, inventory_status: 'available'}),
 {headers: {'content-type': 'application/json', date: new Date(now()).toUTCString()}});
const run = (rows, dependencies = {}) => runDealJob({domain: 'tiki.vn',
 pagesOverride: [{rows, evidence: {source: 'fixture', observed_at: fixture.observed_at}}]},
 {now, sourceMedian: 2, fetchImpl: productApi, ...dependencies});

test('Tiki chẩn đoán: đủ chứng cứ -> giữ giá, không có lý do loại', async () => {
 const result = await run([row(100001)]);
 assert.equal(result.status, 'DRY_RUN');
 assert.equal(result.records, 1);
 assert.equal(result.output_contract.status, 'PASS');
 assert.equal(result.held, 0);
 assert.deepEqual(result.held_reasons, {});
 assert.equal(result.price_check.results[0].price_vnd, fixture.product.discount);
});

test('Tiki chẩn đoán: thiếu giá bán -> HELD giữ nguyên nhân, không xuất bản', async () => {
 const result = await run([row(100001, {discount: null})]);
 assert.equal(result.reason, 'DEAL_NO_SELECTION');
 assert.equal(result.total_rows, 1);
 assert.equal(result.structured_rows, 0);
 assert.equal(result.held, 1);
 assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: 1});
 assert.equal(result.records, 0);
 assert.equal(result.output_contract.status, 'HELD');
 assert.equal(result.exit_code, 1);
});

test('Tiki chẩn đoán: trùng khóa, thiếu giá và trạng thái ngừng -> đếm đúng từng nguyên nhân', async () => {
 const invalid = row(100001, {discount: null});
 const result = await run([invalid, invalid, row(100002, {status_discount: 0})]);
 assert.equal(result.total_rows, 3);
 assert.equal(result.held, 2);
 assert.equal(result.duplicates, 1);
 assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: 1, DEAL_STATUS_INACTIVE: 1});
 assert.equal(result.exit_code, 1);
});

test('Tiki chẩn đoán tải: mọi dòng sai -> giữ đủ số đếm, không lộ nội dung nguồn', async () => {
 const rows = Array.from({length: 50}, (_, i) => row(100001 + i,
  {discount: null, name: 'Sách, tiếng Việt SECRET_PROVIDER_BODY'}));
 const result = await run(rows);
 assert.equal(result.held, rows.length);
 assert.equal(result.total_rows, rows.length);
 assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: rows.length});
 assert.doesNotMatch(JSON.stringify(result), /SECRET_PROVIDER_BODY|fixture-p100001|go\.isclix/);
 assert.equal(result.exit_code, 1);
});

test('Tiki chẩn đoán biên: dưới nửa trung vị -> giữ số đếm của phễu và hợp đồng HELD', async () => {
 const result = await run([row(100001), row(100002, {discount: null})], {sourceMedian: 3});
 assert.equal(result.reason, 'DEAL_OUTPUT_CONTRACT_BELOW_HALF');
 assert.equal(result.total_rows, 2);
 assert.equal(result.held, 1);
 assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: 1});
 assert.equal(result.output_contract.observed_records, 1);
 assert.equal(result.output_contract.minimum_records, 2);
 assert.equal(result.exit_code, 1);
});

test('Tiki chẩn đoán kiểm giá: API lỗi toàn bộ -> giữ lý do kiểm giá, không ghi D1', async () => {
 const rows = Array.from({length: 20}, (_, i) => row(100001 + i));
 const result = await run(rows, {fetchImpl: async () => new Response('{}', {status: 503})});
 assert.equal(result.reason, 'DEAL_OUTPUT_CONTRACT_BELOW_HALF');
 assert.equal(result.held, rows.length);
 assert.deepEqual(result.held_reasons, {PRODUCT_HTTP: rows.length});
 assert.equal(result.price_check.checked, rows.length);
 assert.equal(result.output_contract.observed_records, 0);
 assert.equal(result.exit_code, 1);
});

test('Tiki chẩn đoán nguồn rỗng: không có dòng -> HELD, không bịa số đếm loại', async () => {
 const result = await run([]);
 assert.equal(result.reason, 'DEAL_EMPTY');
 assert.equal(result.held, undefined);
 assert.equal(result.held_reasons, undefined);
 assert.equal(result.exit_code, 1);
});

test('Tiki chẩn đoán hỗn hợp: lỗi parser, kiểm giá và trùng khóa -> cộng đúng lý do, giữ món tốt', async () => {
 const missingPrice = row(100001, {discount: null});
 const rows = [missingPrice, missingPrice, row(100002, {status_discount: 0}),
  row(100003), row(100004), row(100005)];
 const result = await run(rows, {fetchImpl: async url => {
  const id = new URL(url).pathname.split('/').pop();
  if (id === '100003') return new Response('{}', {status: 503});
  if (id === '100004') return new Response(JSON.stringify({id: Number(id), price: 250000,
   current_seller: {price: 250000}, inventory_status: 'available'}),
   {headers: {'content-type': 'application/json', date: new Date(now()).toUTCString()}});
  return productApi(url);
 }});
 assert.equal(result.status, 'DRY_RUN');
 assert.equal(result.records, 1);
 assert.equal(result.duplicates, 1);
 assert.deepEqual(result.held_reasons,
  {NO_SALE_PRICE: 1, DEAL_STATUS_INACTIVE: 1, PRODUCT_HTTP: 1, TIKI_PRICE_MISMATCH: 1});
 assert.equal(result.held, Object.values(result.held_reasons).reduce((sum, count) => sum + count, 0));
 assert.equal(result.total_rows, result.records + result.held + result.duplicates);
 assert.equal(result.price_check.checked, 3);
 assert.equal(result.price_check.matched, result.records);
 assert.equal(result.output_contract.observed_records, result.records);
 assert.equal(result.output_contract.status, 'PASS');
 assert.equal(result.exit_code, 0);
});

for (const [patch, reason] of [[{aff_link: undefined}, 'AFFILIATE_LINK_INVALID'],
 [{update_time: undefined}, 'SOURCE_UPDATED_AT_INVALID']]) {
 test(`Tiki chẩn đoán thiếu ${Object.keys(patch)[0]}: không đủ nguồn -> HELD trước kiểm giá`, async () => {
  const result = await run([row(100001, patch)], {fetchImpl: () => assert.fail('INVALID_ROW_FETCHED')});
  assert.equal(result.reason, 'DEAL_NO_SELECTION');
  assert.deepEqual(result.held_reasons, {[reason]: 1});
  assert.equal(result.held, 1);
  assert.equal(result.output_contract.observed_records, 0);
  assert.equal(result.output_contract.status, 'HELD');
  assert.equal(result.escalation, 'LEO_THANG');
  assert.equal(result.exit_code, 1);
 });
}

test('Tiki chẩn đoán biên lẻ: đúng sàn nửa trung vị sau loại -> PASS với số đếm thật', async () => {
 const result = await run([row(100001, {discount: null}), row(100002), row(100003)], {sourceMedian: 3});
 assert.equal(result.records, 2);
 assert.equal(result.held, 1);
 assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: 1});
 assert.deepEqual(result.output_contract, {layer: 'nguon-hang', status: 'PASS',
  median_records: 3, minimum_records: 2, observed_records: 2});
 assert.equal(result.exit_code, 0);
});

test('Tiki chẩn đoán giữ bản cũ: kiểm giá làm tụt dưới nửa -> không lấy bản cũ bù hợp đồng mới', async () => {
 const statements = [];
 const result = await run([row(100001), row(100002)], {sourceMedian: 3,
  fetchImpl: url => url.endsWith('/100002') ? new Response('{}', {status: 503}) : productApi(url),
  query: async (sql, params) => {
   statements.push({sql, params});
   assert.match(sql, /^SELECT COUNT\(\*\)/);
   return {results: [{retained_records: 9}]};
  }});
 assert.equal(result.reason, 'DEAL_OUTPUT_CONTRACT_BELOW_HALF');
 assert.equal(result.records, 9);
 assert.equal(result.retained_records, 9);
 assert.deepEqual(result.held_reasons, {PRODUCT_HTTP: 1});
 assert.equal(result.output_contract.observed_records, result.price_check.matched);
 assert.equal(result.output_contract.observed_records, 1);
 assert.equal(result.output_contract.status, 'HELD');
 assert.equal(result.exit_code, 1);
 assert.equal(result.escalation, 'LEO_THANG');
 assert.equal(statements.length, 1);
 assert.equal(statements[0].params[0], 'tiki.vn');
});

test('Tiki chẩn đoán tải hỗn hợp: vượt giới hạn kiểm giá -> xử lý món sau lỗi, không đếm món chưa kiểm là lỗi', async () => {
 const rows = Array.from({length: TIKI_PRICE_CHECK_LIMIT + 5}, (_, i) => row(100001 + i));
 const failedIds = new Set(rows.slice(0, 5).map(row => row.product_id));
 const requested = [];
 const result = await run(rows, {fetchImpl: url => {
  const id = new URL(url).pathname.split('/').pop();
  requested.push(id);
  return failedIds.has(id) ? new Response('{}', {status: 503}) : productApi(url);
 }});
 assert.equal(requested.length, TIKI_PRICE_CHECK_LIMIT);
 assert.equal(result.price_check.checked, requested.length);
 assert.equal(result.price_check.unchecked, rows.length - requested.length);
 assert.equal(result.price_check.matched, requested.length - failedIds.size);
 assert.equal(result.held, failedIds.size);
 assert.deepEqual(result.held_reasons, {PRODUCT_HTTP: failedIds.size});
 assert.equal(result.records, rows.length - failedIds.size);
 assert.equal(result.output_contract.observed_records, result.records);
 assert.equal(result.output_contract.status, 'PASS');
 assert.equal(result.exit_code, 0);
});

test('Tiki chẩn đoán đọc bản cũ lỗi: truy vấn hỏng -> giữ lý do nguồn, không lộ lỗi nhà cung cấp', async () => {
 const result = await run([row(100001, {discount: null})], {query: async () => {
  throw Error('SECRET_PROVIDER_BODY https://tiki.vn/private?token=fixture');
 }});
 assert.equal(result.reason, 'DEAL_NO_SELECTION');
 assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: 1});
 assert.equal(result.records, 0);
 assert.equal(result.retained_records, 0);
 assert.equal(result.output_contract.status, 'HELD');
 assert.equal(result.exit_code, 1);
 assert.doesNotMatch(JSON.stringify(result), /SECRET_PROVIDER_BODY|private|token=/);
});

test('Tiki chẩn đoán số bản cũ: thiếu, sai kiểu hoặc âm -> không ép kiểu, vẫn HELD', async () => {
 for (const retained_records of [undefined, null, '9', -1, 1.5, NaN, Infinity, 0]) {
  const result = await run([row(100001, {discount: null})], {
   query: async () => ({results: [{retained_records}]})});
  assert.equal(result.records, 0);
  assert.equal(result.retained_records, 0);
  assert.equal(result.reason, 'DEAL_NO_SELECTION');
  assert.deepEqual(result.held_reasons, {NO_SALE_PRICE: 1});
  assert.equal(result.output_contract.observed_records, 0);
  assert.equal(result.output_contract.status, 'HELD');
  assert.equal(result.exit_code, 1);
 }
});
