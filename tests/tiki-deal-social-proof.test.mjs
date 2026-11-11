import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {verifyTikiDeals, TIKI_PRICE_CHECK_LIMIT} from '../scripts/deal-feed-job.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {selectDeals} from '../scripts/deal-selector.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-425/tiki-product.json', import.meta.url), 'utf8'));
const input = await snapshotSample();
function seed() {
 const row = structuredClone(input.catalog.records.find(row => row.platform === 'tiki'));
 for (const key of ['rating_avg', 'rating', 'review_count', 'reviewCount', 'rating_count', 'sold']) delete row[key];
 row.affiliate_url = row.aff_link;
 const target = new URL(new URL(row.aff_link).searchParams.get('url'));
 row.product_id = target.pathname.match(/-p(\d+)\.html/)[1];
 row.price_vnd = 100000; row.listing_price_vnd = 200000;
 return row;
}
async function project(raw, rows = [seed()], fail = false) {
 const feed = {records: rows, held: []}, requests = [];
 const stats = await verifyTikiDeals(feed, {now: () => now, fetchImpl: async url => {
  requests.push(url);
  if (fail) return new Response('', {status: 503});
  const endpoint = new URL(url), id = endpoint.pathname.split('/').at(-1);
  return new Response(JSON.stringify({...raw, id: Number(id), price: 100000, inventory_status: 'available',
   current_seller: {price: 100000, product_id: endpoint.searchParams.get('spid')}}),
  {headers: {'content-type': 'application/json', date: new Date(fixture.observed_at).toUTCString()}});
 }});
 const catalog = {...input.catalog, records: feed.records};
 const snapshot = buildSnapshot({...input, catalog}, {now, allowFixtures: true});
 return {feed, stats, requests, snapshot, item: snapshot.shelves[0].items.find(item => item.id === 'tiki:' + rows[0]?.id)};
}
const metrics = [['rating_average', 'rating_avg', 4.59], ['review_count', 'rating_count', 39], ['quantity_sold', 'sold', 1098]];
test('Tiki missing API metrics clear existing feed values and evidence', async () => {
 for (const missing of [...metrics.map(metric => [metric]), metrics]) {
  const existing = (await project(fixture.product)).feed.records[0];
  const raw = {...fixture.product};
  for (const [apiKey] of missing) delete raw[apiKey];
  const {feed, item, snapshot} = await project(raw, [existing]);
  assert.ok(item);
  for (const [, key] of missing) {
   assert.equal(Object.hasOwn(item, key), false);
   const aliases = key === 'rating_avg' ? ['rating_avg', 'rating'] : key === 'rating_count' ? ['review_count', 'reviewCount', 'rating_count'] : ['sold'];
   for (const alias of aliases) {
    assert.equal(Object.hasOwn(feed.records[0], alias), false);
    assert.equal(Object.hasOwn(feed.records[0].marketplaceEvidence, alias), false);
    for (const prefix of ['', 'marketplaceEvidence.']) assert.equal(Object.hasOwn(feed.records[0].fieldEvidence, prefix + alias), false);
   }
  }
  for (const metric of metrics.filter(metric => !missing.includes(metric))) assert.equal(item[metric[1]], metric[2]);
  assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
  const selection = selectDeals({...input.catalog, records: feed.records}, {now, allowFixtures: true});
  assert.ok(selection.ranking.length > 0); assert.equal(selection.honestyGate.status, 'PASS');
 }
});
for (const [apiKey, key, value] of metrics) {
 test(`Tiki ${key}: đủ trường API -> snapshot giữ đúng số và nguồn`, async () => {
  const result = await project(fixture.product);
  assert.equal(result.item[key], value);
  const proof = result.feed.records[0].fieldEvidence[key === 'rating_count' ? 'review_count' : key];
  assert.equal(proof.value, value); assert.equal(proof.provider, 'TIKI_API_V2');
  assert.equal(proof.observed_at, new Date(fixture.observed_at).toISOString());
  assert.equal(result.item.meta_fetched_at, proof.observed_at);
  assert.equal(result.requests.length, 1);
  assert.equal(validateSnapshot(result.snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
  const selection = selectDeals({...input.catalog, records: result.feed.records}, {now, allowFixtures: true});
  assert.ok(selection.ranking.length > 0); assert.equal(selection.honestyGate.status, 'PASS');
 });
 test(`Tiki ${key}: thiếu trường API có alias -> không đoán số`, async () => {
  const raw = {...fixture.product, rating_avg: 5, reviewCount: 500, sold: 5000}; delete raw[apiKey];
  const {item} = await project(raw);
  assert.ok(item); assert.equal(Object.hasOwn(item, key), false);
  for (const [, otherKey, otherValue] of metrics.filter(([other]) => other !== apiKey)) assert.equal(item[otherKey], otherValue);
 });
 test(`Tiki ${key}: null hoặc số không hợp lệ -> trường vắng mặt`, async () => {
  for (const value of [null, -1, '1,100', key === 'rating_avg' ? 5.1 : 1.5]) {
   const raw = {...fixture.product, [apiKey]: apiKey === 'quantity_sold' ? {value, text: 'Đã bán 1,1k'} : value};
   const {item} = await project(raw);
   assert.ok(item); assert.equal(Object.hasOwn(item, key), false);
  }
 });
 test(`Tiki ${key}: biên hợp lệ -> giữ nguyên số`, async () => {
  const boundary = key === 'rating_avg' ? 5 : 0;
  const {item} = await project({...fixture.product, [apiKey]: apiKey === 'quantity_sold' ? {value: boundary} : boundary});
  assert.equal(item[key], boundary);
 });
}
test('Tiki lượt gọi: quá 30 sản phẩm khác nhau -> giữ trần và không gán meta phần chưa gọi', async () => {
 const rows = Array.from({length: TIKI_PRICE_CHECK_LIMIT + 5}, (_, i) => {
  const row = seed(), target = `https://tiki.vn/fixture-p${10000 + i}.html`;
  const link = new URL(row.affiliate_url); link.searchParams.set('url', target);
  return {...row, product_id: String(10000 + i), affiliate_url: link.href};
 });
 const {feed, stats, requests} = await project(fixture.product, rows);
 assert.equal(requests.length, TIKI_PRICE_CHECK_LIMIT); assert.equal(stats.calls, requests.length);
 assert.equal(stats.unchecked, rows.length - stats.checked);
 assert.equal(feed.records.filter(row => row.sold === 1098).length, stats.checked);
 assert.ok(feed.records.slice(stats.checked).every(row => !Object.hasOwn(row, 'sold')));
});
test('Tiki lượt gọi: toàn lỗi và quá trần -> xử lý hết phần đã chọn, giữ phần chưa gọi', async () => {
 const rows = Array.from({length: TIKI_PRICE_CHECK_LIMIT + 2}, (_, i) => {
  const row = seed(), link = new URL(row.affiliate_url);
  link.searchParams.set('url', `https://tiki.vn/fixture-p${20000 + i}.html`);
  return {...row, product_id: String(20000 + i), affiliate_url: link.href};
 });
 const {feed, stats, requests} = await project(fixture.product, rows, true);
 assert.equal(requests.length, TIKI_PRICE_CHECK_LIMIT); assert.equal(stats.held, stats.checked);
 assert.equal(feed.records.length, stats.unchecked); assert.ok(feed.records.every(row => row.sold === undefined));
});
test('Tiki lượt gọi: trùng sản phẩm -> dùng lại phản hồi, không thêm lượt', async () => {
 const {feed, requests} = await project(fixture.product, [seed(), seed()]);
 assert.equal(requests.length, 1); assert.ok(feed.records.every(row => row.sold === 1098));
});
