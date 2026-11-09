import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {PRICE_SCOPE, RANGE_PRICE_SCOPE, argumentsFor, collectTikTokShopProducts, parseTikTokShopRow, runTikTokShopFeedJob, validateTikTokShopRecord} from '../scripts/tiktokshop-feed-job.mjs';

// Synthetic feed cases plus the historical catalog sample; neither is live redirect evidence.
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const feedFile = new URL('../fixtures/tiktokshop-product-feeds.sample.json', import.meta.url);
const feed = JSON.parse(await readFile(feedFile, 'utf8'));
const sourceSample = JSON.parse((await readFile(new URL('../docs-argon/mau-TikTok_Shop.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
const now = Date.parse('2026-11-07T04:00:00Z');
const parse = patch => parseTikTokShopRow({...feed.data[0], ...patch}, {observedAt: feed.observed_at, now});
const collect = patch => collectTikTokShopProducts({...feed, ...patch}, {now});

test('all 15 documented structural cases pass parser and validator expectations', () => {
 assert.equal(feed.fixtureOnly, true);
 assert.match(feed.fixtureNote, /not a captured API response/);
 assert.equal(feed.data.length, 15);
 const expected = [null, null, null, null, null, null, null, null, 'MISSING_AFF_LINK', 'AFFILIATE_LINK_INVALID',
  'PRICE_INVALID', 'PRICE_INVALID', 'SOLD_INVALID', 'NOT_VND_OR_VN', 'SOLD_INVALID'];
 const before = JSON.stringify(feed);
 for (const [index, row] of feed.data.entries()) {
  const result = parseTikTokShopRow(row, {observedAt: feed.observed_at, now});
  assert.equal(result.held ?? null, expected[index], row.fixtureCase);
  if (result.record) assert.equal(validateTikTokShopRecord(result.record, {now}).status, 'AVAILABLE', row.fixtureCase);
 }
 const result = collect();
 assert.equal(result.records.length, 8);
 assert.equal(result.held.length, 7);
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(result.writes, 0);
 assert.equal(JSON.stringify(feed), before);
});

test('maps exact source price/range, title, shop, image, category and scoped sales', () => {
 const records = collect().records;
 assert.equal(records[0].name, feed.data[0].title);
 assert.equal(records[0].sellerName, feed.data[0].shop.name);
 assert.equal(records[0].image, feed.data[0].image_url);
 assert.equal(records[0].category, feed.data[0].category);
 for (const record of records) assert.equal(record.priceScope, record.priceKind === 'VARIANT_RANGE' ? RANGE_PRICE_SCOPE : PRICE_SCOPE);
 assert.equal(records[0].observedPrice, 99000);
 assert.equal(records[1].observedPrice, 99000);
 assert.equal(records[2].observedPrice, null);
 assert.equal(records[2].priceMin, 99000);
 assert.equal(records[2].priceMax, 120000);
 assert.equal(records[2].priceKind, 'VARIANT_RANGE');
 assert.equal(records[3].priceKind, 'VARIANT_RANGE');
 assert.equal(records[7].marketplaceEvidence.productSold, feed.data[7].productSold);
 assert.equal(records[4].marketplaceEvidence.productSold, 50);
 assert.equal(records[5].marketplaceEvidence.productSold, 0);
 assert.equal(records[6].marketplaceEvidence, null);
 for (const record of records) {
  assert.equal(record.marketplaceEvidence?.rating ?? null, null);
  assert.equal(record.marketplaceEvidence?.reviewCount ?? null, null);
  assert.equal('stock' in record, false);
  assert.equal('countdown' in record, false);
  assert.equal(record.listingPrice, record.priceKind === 'VARIANT_RANGE' ? null : 120000);
 }
});

test('equal range keeps the unselected-variant scope of the real catalog sample', () => {
 const record = collect().records[3];
 assert.equal(record.name, sourceSample.name);
 assert.equal(record.category, sourceSample.category);
 assert.equal(record.priceMin, sourceSample.priceMin);
 assert.equal(record.priceMax, sourceSample.priceMax);
 assert.equal(record.observedPrice, sourceSample.observedPrice);
 assert.equal(record.priceScope, sourceSample.priceScope);
 assert.equal(record.marketplaceEvidence, null);
 for (const patch of [{observedPrice: record.priceMin}, {priceScope: PRICE_SCOPE}, {priceKind: 'FIXED'}]) {
  assert.equal(validateTikTokShopRecord({...record, ...patch}, {now}).status, 'HELD');
 }
});

test('capture time never refreshes either spelling of the source observation time', () => {
 for (const key of ['observed_at', 'observedAt']) {
  assert.equal(parse({[key]: sourceSample.observedAt}).held, 'SOURCE_TIME_INVALID');
  assert.equal(parse({[key]: 'not-a-date'}).held, 'SOURCE_TIME_INVALID');
  assert.equal(parse({[key]: '2026-11-07T03:30:00Z'}).held, 'SOURCE_TIME_INVALID');
  const record = parse({[key]: '2026-11-07T02:00:00Z'}).record;
  assert.equal(record.source_updated_at, '2026-11-07T02:00:00.000Z');
  assert.equal(record.fieldEvidence['marketplaceEvidence.productSold'].observed_at, record.source_updated_at);
 }
 assert.equal(parse({observed_at: '2026-11-07T02:00:00Z', observedAt: '2026-11-07T01:00:00Z'}).record.source_updated_at, '2026-11-07T01:00:00.000Z');
 assert.equal(parse({observed_at: feed.observed_at, observedAt: sourceSample.observedAt}).held, 'SOURCE_TIME_INVALID');
});

test('raw commission is separate from public records and never converted to money', () => {
 const result = collect();
 assert.deepEqual(result.internal[7], {id: result.records[7].id, commission: {rate: '5.00'}});
 assert.equal(result.internal[0].commission.rate, '999999');
 assert.equal(JSON.stringify(result.records).includes('commission'), false);
 assert.equal(validateTikTokShopRecord({...result.records[0], commission: {rate: 5}}, {now}).status, 'HELD');
});

test('requires an issued link, preserves target and rebinds publisher to JayT', () => {
 const row = feed.data[0];
 const record = parse({aff_link: row.aff_link.replace('/7056405346456083290/', '/123/')}).record;
 assert.equal(new URL(record.aff_link).pathname, '/deep_link/7056405346456083290/6648523843406889655');
 assert.equal(new URL(record.aff_link).searchParams.get('url'), row.product_url);
 assert.equal(record.publicLinks.source, record.aff_link);
 for (const aff_link of [undefined, '', row.product_url, row.aff_link.replace('6648523843406889655', '123'),
  row.aff_link + '&url=x', row.aff_link + '&extra=x', row.aff_link.replace('fixture', 'other'),
  row.aff_link.replace('https:', 'http:'), row.aff_link.replace('go.isclix.com', 'go.isclix.com.evil.invalid')]) {
  assert.ok(parse({aff_link}).held);
 }
});

test('mutation checks catch missing sales provenance, fabricated sales and wrong price scope', () => {
 const record = parse({}).record;
 for (const patch of [{fieldEvidence: {}}, {marketplaceEvidence: {...record.marketplaceEvidence, productSold: 999}},
  {priceScope: 'LIVE_VOUCHER'}, {aff_link: record.product_url}, {publicLinks: {source: record.product_url}},
  {priceMin: 1}, {observedPrice: null}, {currency: 'USD'}, {observedAt: '2026-10-01T00:00:00Z'}]) {
  assert.equal(validateTikTokShopRecord({...record, ...patch}, {now}).status, 'HELD');
 }
 const proof = record.fieldEvidence['marketplaceEvidence.productSold'];
 assert.equal(proof.value, 50);
 assert.equal(proof.product_url, record.product_url);
 assert.equal(proof.observed_at, record.source_updated_at);
 assert.equal(validateTikTokShopRecord({...record, fieldEvidence: {'marketplaceEvidence.productSold': {...proof, product_url: 'https://www.tiktok.com/other'}}}, {now}).status, 'HELD');
});

test('invalid/missing values never turn into fabricated prices or marketplace numbers', () => {
 for (const value of [true, [], {}, -1, 1.5, '1k', '1e3', Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal(parse({units_sold: value}).held, 'SOLD_INVALID');
  assert.equal(parse({sales_price: value}).held, 'PRICE_INVALID');
 }
 for (const patch of [{priceMin: 99000}, {priceMax: 120000}, {product_id: 900001}, {currency: 'USD'},
  {currency: undefined}, {sale_region: 'US'}, {shop: {}}, {image_url: null}, {category: ''}, {title: '<script>'},
  {observed_at: '2026-10-01T00:00:00Z'}, {observed_at: '2026-11-07T03:30:00Z'}]) assert.ok(parse(patch).held);
 assert.equal(parse({rating: 5, stock: 99, countdown: 10}).record.marketplaceEvidence.rating, null);
 assert.equal(parseTikTokShopRow(null).held, 'ROW_INVALID');
 for (const record of [null, 1, 'bad', []]) assert.equal(validateTikTokShopRecord(record, {now}).status, 'HELD');
 assert.throws(() => collect({observed_at: '2026-10-01T00:00:00Z'}), /TIME_INVALID/);
 assert.throws(() => collect({success: false}), /ENVELOPE_INVALID/);
 assert.throws(() => collect({data: {items: 'not rows'}}), /ENVELOPE_INVALID/);
 const nested = collect({data: {products: [feed.data[0]]}});
 assert.equal(nested.records.length, 1);
 const repeated = collect({data: [feed.data[0], feed.data[0]]});
 assert.equal(repeated.records.length, 1);
 assert.equal(repeated.held[0].reason, 'DUPLICATE_PRODUCT');
 assert.equal(collect({data: [feed.data[8]]}).status, 'HELD');
 assert.equal(collect({data: []}).status, 'HELD');
});

test('job reads a local capture only; rejects execute flags and hides private error paths', async () => {
 const result = await runTikTokShopFeedJob({feedFile, now});
 assert.equal(result.records.length, 8);
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.deepEqual(argumentsFor(['--feed', 'capture.json']), {feedFile: 'capture.json'});
 for (const args of [[], ['--execute'], ['--feed'], ['--feed', '--execute'], ['--feed', 'x', '--execute']]) assert.throws(() => argumentsFor(args), /ARGUMENT_INVALID/);
 await assert.rejects(runTikTokShopFeedJob(), /FILE_REQUIRED/);
 for (const args of [['--execute'], ['--feed', 'missing-private-capture.json']]) {
  const child = spawnSync(process.execPath, ['scripts/tiktokshop-feed-job.mjs', ...args], {encoding: 'utf8'});
  assert.equal(child.status, 1);
  assert.equal(child.stdout, '');
  assert.equal(child.stderr, 'TIKTOKSHOP_FEED_JOB_FAILED\n');
 }
});
