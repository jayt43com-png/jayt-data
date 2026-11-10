import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {parseProductRatings, ratingFields, snapshotRatingFields} from '../lib/product-ratings.mjs';
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts} from '../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts, parseLazAffiliateCsv} from '../scripts/lazada-feed-job.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
import {parseTikiDetails} from '../scripts/enrich-tiki-pdp.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const json = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
const now = Date.parse('2026-11-07T03:00:00Z'), at = new Date(now).toISOString();
test('five product source shapes retain exact numbers, zero and independent missing fields', () => {
 const cases = [
  ['shopee', {item_rating: {rating_star: '4.8'}, rating_count: '42'}],
  ['tiktokshop', {product_rating: '4.8', review_count_total: 42}],
  ['lazada', {ratingAverage: 4.8, reviewCount: '42'}],
  ['tiki', {rating_average: 4.8, review_count: 42}],
  ['cellphones', {aggregateRating: {ratingValue: '4.8', reviewCount: '42'}}]
 ];
 for (const [platform, row] of cases) {
  assert.deepEqual(parseProductRatings(row, platform), {rating_avg: 4.8, review_count: 42});
  assert.deepEqual(parseProductRatings({rating_avg: 0, review_count: 0}, platform), {rating_avg: 0, review_count: 0});
  assert.deepEqual(parseProductRatings({seller_rating: 5, sold_count: 99}, platform), {});
  assert.deepEqual(parseProductRatings({rating_avg: 4.8}, platform), {rating_avg: 4.8});
  for (const value of [null, '', 'chưa thu thập', '1.2k', true, -1, Infinity]) assert.deepEqual(parseProductRatings({rating_avg: value, review_count: value}, platform), {});
  assert.deepEqual(parseProductRatings({rating_avg: 6, review_count: 1.5}, platform), {});
  assert.deepEqual(parseProductRatings({rating_avg: 4.8, review_count: 42, reviewCount: 43}, platform), {rating_avg: 4.8});
 }
});
test('all five production parsers forward source ratings with product-bound proof', async () => {
 const shopee = await json('fixtures/at-datafeed-shopee.sample.json');
 const tiktok = await json('fixtures/tiktokshop-product-feeds.sample.json');
 for (const [feed, collect] of [[shopee, collectShopeeProducts], [tiktok, collectTikTokShopProducts]]) {
  feed.data = [{...feed.data[0], rating_avg: '4.8', review_count: '42', sold: '1101', productSold: 1101, sold_count: 1101, units_sold: 1101, freeship: true}];
  const result = collect(feed, {now});
  assert.equal(result.records.length, 1, JSON.stringify(result.held));
  const row = result.records[0];
  assert.equal(row.rating_avg, 4.8); assert.equal(row.review_count, 42);
  assert.equal(row.sold, 1101); assert.equal(row.freeship, true);
  assert.equal(guardRecord(row, {now}).status, 'AVAILABLE');
  const visible = snapshotRatingFields(row, '/go/fixture', {now});
  assert.equal(visible.rating_avg, 4.8); assert.equal(visible.ratingSource.goPath, '/go/fixture');
  assert.deepEqual(snapshotRatingFields(row, '/go/fixture', {now: now + 73 * 3600000}), {});
  delete row.fieldEvidence.rating_avg;
  assert.equal(snapshotRatingFields(row, '/go/fixture', {now}).rating_avg, undefined);
 }
 const csv = await readFile(new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8');
 const lazada = parseLazAffiliateCsv(csv)[0];
 const laz = collectLazadaProducts({lazaffiliate: {observed_at: at, data: [{...lazada, rating_avg: 4.8, review_count: 42, sold: '1100', freeship: 'false'}]}}, {now});
 assert.equal(laz.records.length, 1, JSON.stringify(laz.held));
 assert.equal(laz.records[0].rating_avg, 4.8); assert.equal(laz.records[0].review_count, 42);
 assert.equal(laz.records[0].sold, 1100); assert.equal(laz.records[0].freeship, false);
 const url = 'https://cellphones.com.vn/fixture-rating.html';
 const cell = parseDealRow({domain: 'cellphones.com.vn', product_id: 'fixture-rating', name: 'Củ sạc mẫu', price: 500000, discount: 350000,
  discount_rate: .3, status_discount: 1, update_time: '07-11-2026T09:00:00', rating_avg: 4.8, review_count: 42,
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url=' + encodeURIComponent(url)}, 'cellphones.com.vn', [], now);
 assert.ok(cell.record, cell.held); assert.equal(cell.record.rating_avg, 4.8); assert.equal(cell.record.review_count, 42);
 assert.equal(guardRecord(cell.record, {now}).status, 'AVAILABLE');
 const tiki = parseTikiDetails({id: 1, current_seller: {name: 'Mẫu', product_id: 2}, rating_average: 4.8, review_count: 42, quantity_sold: {value: 1099}, is_freeship: true},
  {id: '1', spid: '2', product_url: 'https://tiki.vn/mau-p1.html?spid=2', api: 'https://tiki.vn/api/v2/products/1?spid=2'}, at);
 assert.equal(tiki.rating_avg, 4.8); assert.equal(tiki.review_count, 42);
 assert.equal(tiki.sold, 1099); assert.equal(tiki.freeship, true);
 const missing = parseTikiDetails({id: 1, current_seller: {name: 'Mẫu', product_id: 2}}, {id: '1', spid: '2'}, at);
 assert.ok(!('rating_avg' in missing) && !('review_count' in missing));
 assert.deepEqual(ratingFields({rating_avg: 4.8}, 'tiki'), {});
});
test('Q11 snapshot carries only sourced ratings and hides expired metrics independently of the product', async () => {
 const input = await snapshotSample(), row = input.catalog.records[0];
 const productUrl = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
 const evidence = ratingFields({rating_avg: 4.8, review_count: 42}, row.platform,
  {sourceUrl: productUrl, productUrl, observedAt: new Date(snapshotNow - 71 * 3600000).toISOString(), provider: 'FIXTURE'});
 assert.equal(evidence.rating_avg, 4.8);
 Object.assign(row, {...evidence, fieldEvidence: {...row.fieldEvidence, ...evidence.fieldEvidence}});
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now: snapshotNow, links: input.links, allowFixtures: true}).status, 'PASS');
 const item = snapshot.shelves[0].items.find(item => item.id === row.platform + ':' + row.id);
 assert.ok(item); assert.equal(item.rating_avg, 4.8); assert.equal(item.review_count, 42);
 assert.equal(item.ratingSource.goPath, item.goPath);
 // A live projection drops old rating fields without injecting placeholder text.
 snapshot.fixtureOnly = false;
 const projected = currentSnapshot(snapshot, {now: snapshotNow + 2 * 3600000, links: input.links.map(link => ({...link, fixtureOnly: false}))});
 const visible = projected.shelves[0].items.find(value => value.id === item.id);
 assert.ok(visible); assert.ok(!('rating_avg' in visible) && !('review_count' in visible) && !('ratingSource' in visible));
});
