import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {ratingFields, snapshotRatingFields} from '../lib/product-ratings.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';
import {parseInboxCsv, mergeInboxRecords} from '../lib/importers/inbox-csv.mjs';
import {verifyTikiDeals, TIKI_PRICE_CHECK_LIMIT} from '../scripts/deal-feed-job.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-314/meta.json', import.meta.url), 'utf8'));
const input = await snapshotSample();
const keys = ['rating', 'rating_count', 'sold', 'freeship'];
function sourced(raw, platform, clock = fixture.observed_at) {
 const seed = structuredClone(input.catalog.records.find(row => row.platform === platform));
 for (const key of ['rating_avg', 'review_count', 'rating', 'reviewCount', 'sold', 'sold_count', 'productSold', 'units_sold', 'freeship']) delete seed[key];
 const productUrl = seed.product_url ?? new URL(seed.aff_link).searchParams.get('url');
 const fields = ratingFields(raw, platform, {sourceUrl: productUrl, productUrl, observedAt: clock, provider: 'FIXTURE'});
 return {...seed, ...fields, fieldEvidence: {...seed.fieldEvidence, ...fields.fieldEvidence}};
}
for (const example of fixture.cases) {
 test(`meta ${example.platform}: nguồn đủ -> giữ chính xác từng số trên snapshot`, () => {
  const row = sourced(example.raw, example.platform);
  const snapshot = buildSnapshot({...input, catalog: {...input.catalog, records: [row]}}, {now, allowFixtures: true});
  const item = snapshot.shelves[0].items.find(item => item.id === row.platform + ':' + row.id);
  assert.ok(item);
  for (const key of keys) {
   if (Object.hasOwn(example, key)) assert.equal(item[key], example[key]);
   else assert.equal(Object.hasOwn(item, key), false);
  }
  assert.equal(item.meta_fetched_at, new Date(fixture.observed_at).toISOString());
  assert.ok(item.rating <= example.rating);
  if (example.sold !== undefined) assert.ok(item.sold <= example.sold);
  assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 });
 test(`meta ${example.platform}: thiếu nguồn -> vắng trường, không null hay số mặc định`, () => {
  const row = sourced({}, example.platform);
  assert.deepEqual(snapshotRatingFields(row, '/go/snapshot-test', {now}), {});
  for (const raw of [{sold: '1.1k', freeship: 'yes'}, {sold: -1, freeship: 1}, {sold: 1.1, freeship: []}, {sold: '1,100', freeship: null}]) {
   const result = snapshotRatingFields(sourced(raw, example.platform), '/go/snapshot-test', {now});
   assert.equal(Object.hasOwn(result, 'sold'), false);
   assert.equal(Object.hasOwn(result, 'freeship'), false);
  }
 });
}
test('meta: số không, false và xung đột alias -> không làm tròn hay suy diễn', () => {
 const project = raw => snapshotRatingFields(sourced(raw, 'shopee'), '/go/snapshot-test', {now});
 assert.equal(project({sold: 0, freeship: false}).sold, 0);
 assert.equal(project({sold: 0, freeship: false}).freeship, false);
 assert.deepEqual(project({sold: 12, sold_count: 13, freeship: true, free_shipping: false}), {});
 assert.deepEqual(project({review_count: 1000}), {review_count: 1000, rating_count: 1000,
  ratingSource: {checkedAt: new Date(fixture.observed_at).toISOString(), goPath: '/go/snapshot-test'}, meta_fetched_at: new Date(fixture.observed_at).toISOString()});
});
test('meta: biên 72 giờ và tương lai -> bỏ meta, không gia hạn theo snapshot', () => {
 for (const age of [72 * 3600000 - 1, 72 * 3600000, 72 * 3600000 + 1, -1]) {
  const row = sourced({rating_avg: 4.89, review_count: 42, sold: 1101, freeship: true}, 'shopee', new Date(now - age).toISOString());
  const result = snapshotRatingFields(row, '/go/snapshot-test', {now});
  assert.equal(Object.hasOwn(result, 'meta_fetched_at'), age >= 0 && age < 72 * 3600000);
 }
});
test('meta: bằng chứng bị sửa, thiếu, sai sản phẩm và thiếu affiliate -> không phát meta', () => {
 for (const mutate of [row => row.sold++, row => delete row.fieldEvidence.sold,
  row => { row.fieldEvidence.sold.source_url = 'https://shopee.vn/product/1/2'; },
  row => { row.fieldEvidence.freeship.value = false; }]) {
  const row = sourced({sold: 1101, freeship: true}, 'shopee'); mutate(row);
  assert.deepEqual(snapshotRatingFields(row, '/go/snapshot-test', {now}), {});
 }
 assert.deepEqual(snapshotRatingFields(sourced({sold: 1}, 'shopee'), null, {now}), {});
});
test('meta: đọc snapshot quá hạn -> xóa trường nhưng giữ sản phẩm; cổng bắt schema sai', () => {
 const row = sourced({rating_avg: 4.89, review_count: 42, sold: 1101, freeship: true}, 'shopee', new Date(now - 71 * 3600000).toISOString());
 const snapshot = buildSnapshot({...input, catalog: {...input.catalog, records: [row]}}, {now, allowFixtures: true});
 snapshot.fixtureOnly = false;
 const links = input.links.map(link => ({...link, fixtureOnly: false}));
 const projected = currentSnapshot(snapshot, {now: now + 3600000, links});
 const item = projected.shelves[0].items.find(item => item.id === row.platform + ':' + row.id);
 assert.ok(item);
 for (const key of [...keys, 'meta_fetched_at', 'rating_avg', 'review_count', 'ratingSource']) assert.equal(Object.hasOwn(item, key), false);
 const original = snapshot.shelves[0].items[0];
 for (const change of [{sold: null}, {sold: -1}, {sold: 1.5}, {rating: 5.1}, {rating_count: null}, {freeship: 'true'},
  {meta_fetched_at: new Date(now - 72 * 3600000).toISOString()}, {meta_fetched_at: undefined}, {rating: 4.99}]) {
  const bad = structuredClone(snapshot); Object.assign(bad.shelves[0].items[0], original, change);
  assert.equal(validateSnapshot(bad, schema, {now, links, allowFixtures: true}).status, 'FAIL');
 }
});
test('meta: tải lớn toàn lỗi -> không đưa số giả vào đầu ra', () => {
 const rows = Array.from({length: 2000}, () => sourced({sold: Number.MAX_SAFE_INTEGER + 1, rating_avg: 6, freeship: 'yes'}, 'shopee'));
 for (const row of rows) assert.deepEqual(snapshotRatingFields(row, '/go/snapshot-test', {now}), {});
});
test('meta CSV: Shopee và Lazada -> số bán và freeship đi qua parser thật', async () => {
 const csv = await readFile(new URL('../fixtures/shopee-affiliate-export.sample.csv', import.meta.url), 'utf8');
 const lines = csv.trim().split(/\r?\n/);
 const withShipping = lines.map((line, index) => line + (index ? ',true' : ',freeship')).join('\n');
 const feed = JSON.parse(await readFile(new URL('../fixtures/at-datafeed-shopee.sample.json', import.meta.url), 'utf8'));
 const result = collectShopeeProducts(feed, {now, csv: [{text: withShipping, source: 'fixture'}]});
 assert.equal(result.records[0].sold, 125); assert.equal(result.records[0].freeship, true);
 assert.equal(result.records[0].fieldEvidence.sold.observed_at, '2026-11-07T02:30:00.000Z');
 for (const platform of ['shopee', 'lazada']) {
  const file = platform === 'shopee' ? 'shopee-en.csv' : 'lazada-en.csv';
  const text = await readFile(new URL('../fixtures/inbox/' + file, import.meta.url), 'utf8');
  const boundary = text.indexOf('\n');
  const augmented = text.slice(0, boundary).trimEnd() + (platform === 'shopee' ? ',sold,freeship\n' : ',freeship\n') +
   text.slice(boundary + 1).trimEnd() + (platform === 'shopee' ? ',1101,false\n' : ',false\n');
  const parsed = parseInboxCsv(Buffer.from(augmented), {platform, source: 'fixture', now});
  assert.ok(parsed.records.length, JSON.stringify(parsed.held));
  assert.equal(parsed.records[0].sold, platform === 'shopee' ? 1101 : 1234); assert.equal(parsed.records[0].freeship, false);
 }
});
test('meta CSV: thiếu sao và trùng khóa freeship mâu thuẫn -> giữ sao feed, loại meta CSV', async () => {
 const feed = JSON.parse(await readFile(new URL('../fixtures/at-datafeed-shopee.sample.json', import.meta.url), 'utf8'));
 feed.data = [{...feed.data[0], rating_avg: 4.89}];
 const header = 'Item ID,Shop ID,Sold,Freeship,Exported At\n';
 const line = '900001,800001,125,true,2026-11-07T02:30:00Z\n';
 const project = text => collectShopeeProducts(feed, {now, csv: [{text, source: 'fixture'}]}).records[0];
 const row = project(header + line);
 assert.equal(row.rating_avg, 4.89); assert.equal(row.sold, 125); assert.equal(row.freeship, true);
 assert.equal(row.fieldEvidence.rating_avg.provider, 'ACCESSTRADE_DATAFEED');
 assert.equal(row.fieldEvidence.sold.provider, 'SHOPEE_AFFILIATE_CSV');
 const conflicting = project(header + line + line.replace(',true,', ',false,'));
 assert.equal(conflicting.rating_avg, 4.89);
 assert.equal(Object.hasOwn(conflicting, 'sold'), false); assert.equal(Object.hasOwn(conflicting, 'freeship'), false);
});

for (const platform of ['shopee', 'lazada']) for (const scenario of ['đủ trường', 'thiếu sold', 'mới cũ từng trường', '0 và false']) {
 test(`merge CSV ${platform}: ${scenario} -> giữ giá và nguồn riêng từng trường`, async () => {
  const text = await readFile(new URL('../fixtures/inbox/' + (platform === 'shopee' ? 'shopee-en.csv' : 'lazada-en.csv'), import.meta.url), 'utf8');
  const lines = text.trim().split(/\r?\n/);
  const parsed = parseInboxCsv(Buffer.from(lines[0] + ',freeship\n' + lines[1] + ',false\n'), {platform, source: 'fixture', now});
  const csv = parsed.records[0];
  assert.ok(csv, JSON.stringify(parsed.held));
  const oldClock = new Date(now - 2 * 3600000).toISOString();
  const currentMeta = ratingFields({rating_avg: 4.87, sold: 9000, freeship: true}, platform,
   {sourceUrl: csv.product_url, productUrl: csv.product_url, observedAt: oldClock, provider: 'FEED_FIXTURE'});
  const current = {...csv, ...currentMeta, fieldEvidence: {...csv.fieldEvidence, ...currentMeta.fieldEvidence}};
  const raw = scenario === 'thiếu sold' ? {freeship: false} : {sold: scenario === '0 và false' ? 0 : 1101, freeship: false};
  const csvMeta = ratingFields(raw, platform, {sourceUrl: csv.product_url, productUrl: csv.product_url,
   observedAt: new Date(now - 3600000).toISOString(), provider: 'CSV_FIXTURE'});
  for (const key of ['rating_avg', 'rating', 'review_count', 'reviewCount', 'sold', 'freeship']) delete csv[key];
  csv.marketplaceEvidence = undefined; csv.fieldEvidence = {};
  Object.assign(csv, csvMeta);
  if (scenario === 'mới cũ từng trường') {
   const newer = ratingFields({sold: 9000}, platform, {sourceUrl: csv.product_url, productUrl: csv.product_url,
    observedAt: new Date(now - 1000).toISOString(), provider: 'NEW_FEED_FIXTURE'});
   Object.assign(current.fieldEvidence, newer.fieldEvidence);
  }
  const result = mergeInboxRecords({records: [current], held: []}, [csv], {platform, now});
  const row = result.records[0], meta = snapshotRatingFields(row, '/go/snapshot-fixture', {now});
  assert.equal(meta.rating, 4.87);
  assert.equal(meta.sold, ['thiếu sold', 'mới cũ từng trường'].includes(scenario) ? 9000 : raw.sold);
  assert.equal(meta.freeship, false);
  assert.equal(row.fieldEvidence.rating_avg.provider, 'FEED_FIXTURE');
  assert.equal(row.fieldEvidence.freeship.provider, 'CSV_FIXTURE');
  assert.equal(row.fieldEvidence.sold.provider, scenario === 'mới cũ từng trường' ? 'NEW_FEED_FIXTURE' : scenario === 'thiếu sold' ? 'FEED_FIXTURE' : 'CSV_FIXTURE');
  assert.equal(row.observedPrice, current.observedPrice); assert.equal(row.aff_link, current.aff_link);
  assert.equal(row.marketplaceEvidence.rating_avg, 4.87);
 });
}

for (const scenario of ['đủ meta', 'thiếu meta', 'sai sản phẩm', 'nguồn cũ']) {
 test(`Tiki tự động: ${scenario} -> chỉ meta API hợp lệ tới snapshot`, async () => {
  const row = sourced({}, 'tiki');
  row.affiliate_url = row.aff_link;
  const target = new URL(new URL(row.aff_link).searchParams.get('url'));
  const id = target.pathname.match(/-p(\d+)\.html/)[1];
  row.product_id = id; row.price_vnd = 100000; row.listing_price_vnd = 200000;
  const raw = scenario === 'thiếu meta' ? {} : {rating_average: 4.59, review_count: 39, quantity_sold: {value: 1098}, is_freeship: false};
  const feed = {records: [row], held: []};
  let calls = 0;
  await verifyTikiDeals(feed, {now: () => now, fetchImpl: async () => {
   calls++;
   return new Response(JSON.stringify({...raw, id: scenario === 'sai sản phẩm' ? 0 : Number(id), price: 100000,
    current_seller: {price: 100000, product_id: target.searchParams.get('spid')}, inventory_status: 'available'}),
   {headers: {'content-type': 'application/json', date: new Date(scenario === 'nguồn cũ' ? now - 73 * 3600000 : now).toUTCString()}});
  }});
  assert.equal(calls, 1);
  const snapshot = buildSnapshot({...input, catalog: {...input.catalog, records: feed.records}}, {now, allowFixtures: true});
  const item = snapshot.shelves[0].items.find(item => item.id === 'tiki:' + row.id);
  if (['sai sản phẩm', 'nguồn cũ'].includes(scenario)) { assert.equal(item, undefined); assert.ok(feed.held.length); }
  else if (scenario === 'thiếu meta') { assert.ok(item); assert.equal(Object.hasOwn(item, 'meta_fetched_at'), false); }
  else {
   assert.ok(item); assert.equal(item.sold, 1098); assert.equal(item.rating, 4.59); assert.equal(item.rating_count, 39);
   assert.equal(item.freeship, false); assert.equal(item.meta_fetched_at, new Date(now).toISOString());
   assert.equal(row.fieldEvidence.sold.provider, 'TIKI_API_V2');
   assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
  }
 });
}

test('Tiki tự động: vượt trần và tất cả API lỗi -> giữ phần chưa gọi, không thêm meta', async () => {
 const row = sourced({}, 'tiki');
 const feed = {records: Array.from({length: TIKI_PRICE_CHECK_LIMIT + 1}, (_, index) =>
  ({...row, product_id: String(index), affiliate_url: row.aff_link, price_vnd: 100000, listing_price_vnd: 200000})), held: []};
 let calls = 0;
 const stats = await verifyTikiDeals(feed, {now: () => now, fetchImpl: async () => { calls++; return new Response('', {status: 503}); }});
 assert.equal(calls, 1); assert.equal(stats.checked, TIKI_PRICE_CHECK_LIMIT); assert.equal(stats.unchecked, 1);
 assert.equal(feed.held.length, stats.checked);
 assert.deepEqual(feed.records.map(record => snapshotRatingFields(record, '/go/snapshot-fixture', {now})), [{}]);
});
