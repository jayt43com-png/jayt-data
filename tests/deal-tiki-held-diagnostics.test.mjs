import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {runDealJob} from '../scripts/deal-feed-job.mjs';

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
