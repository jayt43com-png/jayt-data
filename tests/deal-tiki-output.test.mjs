import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {collectDeals, fetchDealPages, parseDealRow, runDealJob} from '../scripts/deal-feed-job.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11473/tiki-null-metadata.json', import.meta.url), 'utf8'));
const cases = JSON.parse(await readFile(new URL('./fixtures/V2-11504/tiki-metadata-cases.json', import.meta.url), 'utf8'));
const now = () => Date.parse(fixture.observed_at);
// Deliberately small, varied synthetic cases: not a captured production feed.
// Production cause/count must be checked against real feed/logs in phase 2.
const products = cases.cases.map(({id, ...patch}) => ({...fixture.product, ...patch,
 source: cases.source, observed_at: cases.observed_at, product_id: id,
 aff_link: fixture.product.aff_link.replaceAll(fixture.product.product_id, id)}));
const pages = records => [{rows: records, evidence: {source: 'fixture', observed_at: fixture.observed_at}}];
const collect = records => collectDeals(pages(records), {domain: 'tiki.vn', previousRows: 1, now: now()});
const parse = patch => parseDealRow({...fixture.product, ...patch}, 'tiki.vn', [], now());
const productApi = async url => {
 const id = new URL(url).pathname.split('/').pop();
 const product = products.find(row => row.product_id === id);
 assert.ok(product, 'Product API fixture must match an explicit case');
 return new Response(JSON.stringify({id: Number(id),
 price: product.discount, current_seller: {price: product.discount}, inventory_status: 'available'}),
 {headers: {'content-type': 'application/json', date: new Date(now()).toUTCString()}});
};

for (const value of [null, undefined, '', '  ']) {
 test(`Tiki trạng thái thiếu ${JSON.stringify(value)}: đủ hai giá -> giữ đúng giá và nguồn`, () => {
  const record = parse({status_discount: value, discount_rate: 0.3}).record;
  assert.ok(record);
  assert.equal(record.price_vnd, fixture.product.discount);
  assert.equal(record.listing_price_vnd, fixture.product.price);
  assert.equal(record.discountEvidence.source_url, record.affiliate_url);
  assert.equal(record.observed_at, fixture.observed_at);
 });
}
for (const value of [0, '0', false]) {
 test(`Tiki trạng thái ngừng ${JSON.stringify(value)}: đủ giá -> loại`, () => {
  assert.equal(parse({status_discount: value, discount_rate: 0.3}).held, 'DEAL_STATUS_INACTIVE');
 });
}
for (const value of [null, undefined, '', '  ']) {
 test(`Tiki tỷ lệ thiếu ${JSON.stringify(value)}: đủ hai giá -> tính 30 từ giá quan sát`, () => {
  const record = parse({status_discount: 1, discount_rate: value}).record;
  assert.ok(record);
  assert.equal(record.discount_rate, 30);
  assert.equal(record.discountEvidence.listingPrice, 500000);
  assert.equal(record.discountEvidence.salePrice, 350000);
 });
}
for (const value of [0, 'không phải số', 30, 0.8]) {
 test(`Tiki tỷ lệ có nhưng sai ${JSON.stringify(value)}: đủ giá -> loại`, () => {
  assert.equal(parse({status_discount: 1, discount_rate: value}).record, undefined);
 });
}
for (const patch of [{price: null}, {discount: null}, {discount: 0}, {discount: 500000},
 {aff_link: undefined}, {update_time: undefined}, {update_time: '01-11-2026'}]) {
 test(`Tiki thiếu chứng cứ ${JSON.stringify(patch)}: metadata trống -> vẫn loại`, () => {
  assert.equal(parse(patch).record, undefined);
 });
}
test('Tiki biên 20%: giá thật đủ ngưỡng -> giữ; dưới một đồng -> loại', () => {
 assert.equal(parse({discount: 400000}).record.discount_rate, 20);
 assert.equal(parse({discount: 400001}).held, 'DISCOUNT_BELOW_THRESHOLD');
});
test('Phạm vi parser: metadata thiếu ở sàn khác -> giữ quy tắc cũ', () => {
 const row = {...fixture.product, domain: 'lazada.vn', status_discount: 1,
  aff_link: fixture.product.aff_link.replace('4348614231480407268', '5087153089503673507').replace('tiki.vn', 'lazada.vn')};
 assert.equal(parseDealRow(row, row.domain, [row.cate], now()).held, 'DISCOUNT_RATE_MISSING');
 assert.equal(parseDealRow({...row, status_discount: null, discount_rate: 0.3}, row.domain, [row.cate], now()).held, 'DEAL_STATUS_INACTIVE');
});
test('Tiki tải hỗn hợp: nhiều dòng lỗi và trùng id -> giữ các dòng hợp lệ phía sau', () => {
 const valid = products;
 const bad = valid.map(row => ({...row, product_id: 'bad-' + row.product_id, discount: 0}));
 const result = collect([...bad, ...valid, valid[0]]);
 assert.equal(result.records.length, valid.length);
 assert.equal(result.held.length, bad.length);
 assert.equal(result.duplicates.length, 1);
 assert.ok(result.records.every(row => row.discountEvidence && row.affiliate_url.includes('/4348614231480407268?')));
 assert.throws(() => collect([]), /DEAL_EMPTY/);
 assert.throws(() => collect(bad), /DEAL_NO_SELECTION/);
});
test('Tiki phễu offline: các ca metadata và giá khác nhau -> giữ đúng từng món, hợp đồng fixture PASS', async () => {
 const requests = [];
 const fetched = await fetchDealPages('fixture', {domain: 'tiki.vn', now, fetchImpl: async url => {
  const page = Number(new URL(url).searchParams.get('page'));
  requests.push(page);
  return new Response(JSON.stringify({data: {data: products.slice((page - 1) * 50, page * 50), count: products.length}}),
   {headers: {'content-type': 'application/json'}});
 }});
 const feed = collectDeals(fetched.pages, {domain: 'tiki.vn', previousRows: products.length, now: now()});
 assert.equal(requests.length, Math.ceil(products.length / 50));
 assert.equal(feed.records.length, products.length);
 assert.deepEqual(feed.records.map(row => [row.product_id, row.price_vnd, row.listing_price_vnd, row.discount_rate]),
  products.map(row => [row.product_id, row.discount, row.price, Math.round((row.price - row.discount) / row.price * 100)]));
 const result = await runDealJob({domain: 'tiki.vn', pagesOverride: fetched},
  {now, fetchImpl: productApi, sourceMedian: cases.test_median_records});
 assert.equal(result.status, 'DRY_RUN');
 assert.equal(result.records, feed.records.length);
 assert.equal(result.output_contract.median_records, cases.test_median_records);
 assert.equal(result.output_contract.status, 'PASS');
 assert.equal(result.output_contract.observed_records, feed.records.length);
 assert.equal(result.exit_code, 0);
 assert.equal(result.price_check.checked, feed.records.length);
 assert.equal(result.price_check.matched, result.price_check.checked);
});
for (const offset of [0, -1]) {
 test(`Tiki biên hợp đồng ${offset}: nửa trung vị -> ${offset ? 'HELD' : 'PASS'}`, async () => {
  const count = cases.test_median_records / 2 + offset;
  const result = await runDealJob({domain: 'tiki.vn', pagesOverride: pages(products.slice(0, count))},
   {now, fetchImpl: productApi, sourceMedian: cases.test_median_records});
  assert.equal(result.output_contract.status, offset ? 'HELD' : 'PASS');
  assert.equal(result.output_contract.observed_records, count);
  assert.equal(result.exit_code, offset ? 1 : 0);
 });
}
test('Tiki lỗi nguồn: rỗng, 403, JSON hỏng -> không ghi, mã 1 và LEO_THANG', async t => {
 const dir = await mkdtemp(new URL('../.tmp-tiki-output-', import.meta.url));
 t.after(() => rm(dir, {recursive: true, force: true}));
 const envFile = join(dir, 'fixture.env');
 await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
 for (const [status, body] of [[200, '{"data":[]}'], [403, '{}'], [200, '{broken']]) {
  const result = await runDealJob({domain: 'tiki.vn', envFile}, {now,
   fetchImpl: async () => new Response(body, {status, headers: {'content-type': 'application/json'}})});
  assert.equal(result.status, 'HELD');
  assert.equal(result.output_contract.observed_records, 0);
  assert.equal(result.exit_code, 1);
  assert.equal(result.escalation, 'LEO_THANG');
 }
 const file = join(dir, 'empty.json');
 await writeFile(file, '{"data":[]}');
 const child = spawnSync(process.execPath, ['scripts/deal-feed-job.mjs', '--domain', 'tiki.vn', '--dry-run', '--feed-file', file],
  {encoding: 'utf8', timeout: 15000});
 assert.equal(child.status, 1);
 assert.match(child.stderr, /LEO_THANG/);
});
