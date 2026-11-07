import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {argumentsFor, parsePage, parseTikTokRow, runTikTokJob} from '../scripts/tiktok-feed-job.mjs';

export async function testTikTokFeed() {
 const row = {title: 'Binh giu nhiet', original_price: 120000, sales_price: 99000, units_sold: 50,
  has_inventory: true, sale_region: 'VN', shop: {name: 'Shop A'}, commission: 999999,
  detail_link: 'https://www.tiktok.com/unverified',
  product_url: 'https://www.tiktok.com/fixture',
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/6648523843406889655?url=https%3A%2F%2Fwww.tiktok.com%2Ffixture'};
 assert.equal(parseTikTokRow(row).record.sales_price, 99000);
 assert.equal(parseTikTokRow({...row, sales_price: '99000', units_sold: '50'}).record.units_sold, 50);
 for (const title of ['astro data factory product', 'ASTRO-data-factory-product', 'Test product', 'testing item', 'demo item', 'dummy item', 'sample product', 'placeholder item', 'sandbox item', 'synthetic item', 'd\u1eef li\u1ec7u th\u1eed']) {
  assert.equal(parseTikTokRow({...row, title}).held, 'TEST_DATA', title);
 }
 for (const mutation of [{has_inventory: false}, {has_inventory: 'true'}, {has_inventory: 1}, {sale_region: 'US'}, {sale_region: ''},
  {units_sold: 49}, {units_sold: true}, {units_sold: 50.5}, {units_sold: null}, {sales_price: 0}, {sales_price: -1},
  {sales_price: true}, {sales_price: []}, {sales_price: 'NaN'}, {sales_price: Infinity}, {sales_price: 1.5},
  {sales_price: Number.MAX_SAFE_INTEGER + 1}, {shop: null}, {title: '<script>'}]) {
  assert.ok(parseTikTokRow({...row, ...mutation}).held, JSON.stringify(mutation));
 }
 for (const original_price of [null, 0, -1, 'NaN', true]) {
  const record = parseTikTokRow({...row, original_price}).record;
  assert.equal(record.original_price, null);
  assert.equal(record.source_price_lower, false);
 }
 for (const original_price of [99000, 90000]) assert.equal(parseTikTokRow({...row, original_price}).record.source_price_lower, false);
 assert.deepEqual(argumentsFor(['--dry-run', '--max-pages', '20']), {dryRun: true, maxPages: 20});
 for (const args of [[], ['--execute'], ['--dry-run', '--execute'], ['--dry-run', '--dry-run'], ['--dry-run', '--max-pages', '21'], ['--dry-run', '--max-pages', '0'], ['--dry-run', '--max-pages', '2.5']]) assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 for (const body of [{}, {success: false, data: []}, {data: {data: 'oops'}}, {data: [], next_page_token: 123}, {data: [], total_count: -1}]) assert.throws(() => parsePage(body));
 assert.deepEqual(parsePage({data: {products: [], total_count: 0}}), {rows: [], total: 0, next: null});
 const directory = await mkdtemp(join(process.cwd(), '.tmp-tiktok-feed-'));
 try {
  const envFile = join(directory, 'env');
  await writeFile(envFile, ['ACCESSTRADE', 'API', 'TOKEN'].join('_') + '=' + 'fixture-only-' + Date.now());
  const options = {dryRun: true, envFile};
  const now = () => Date.parse('2026-11-02T00:00:00Z');
  const calls = [];
  const transport = bodies => async (url, init) => {
   const parsed = new URL(url);
   assert.equal(parsed.origin, 'https://api.accesstrade.vn');
   assert.equal(parsed.pathname, '/v1/tiktokshop_product_feeds');
   assert.equal(parsed.searchParams.get('limit'), '50');
   assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'manual');
   calls.push(parsed);
   assert.ok(bodies.length, 'Unexpected extra request');
   return new Response(JSON.stringify(bodies.shift()), {headers: {'Content-Type': 'application/json'}});
  };
  const first = Array.from({length: 12}, (_, i) => ({...row, title: 'Binh ' + i}));
  const result = await runTikTokJob(options, {now, fetchImpl: transport([
   {data: first.concat([{...row, title: 'astro data factory product'}, {...row, has_inventory: false}]), next_page_token: 'cursor /+&?', total_count: 10000},
   {data: {data: [{...row, original_price: 99000}, {...row, original_price: null}], next_page_token: null, total_count: 10000}}
  ])});
  assert.equal(calls.length, 2);
  assert.equal(calls[0].searchParams.has('page_token'), false);
  assert.equal(calls[1].searchParams.get('page_token'), 'cursor /+&?');
  assert.equal(result.status, 'DRY_RUN'); assert.equal(result.writes, 0);
  assert.equal(result.provider_total_count, 10000); assert.equal(result.scanned, 16);
  assert.equal(result.accepted, 14); assert.equal(result.rejected, 2);
  assert.equal(result.reasons.TEST_DATA, 1); assert.equal(result.sample.length, 10);
  assert.deepEqual(result.price_comparison, {eligible: 14, comparable: 13, lower: 12, lower_ratio: 12 / 14});
  assert.equal(result.observed_at, '2026-11-02T00:00:00.000Z');
  for (const item of result.sample) {
   assert.equal(item.sales_price, 99000); assert.equal(item.units_sold, 50);
   assert.equal(item.shop, 'Shop A'); assert.equal(item.has_inventory, true);
   assert.equal('commission' in item, false); assert.equal('detail_link' in item, false);
   assert.equal('deal' in item, false);
  }
  const capped = await runTikTokJob(options, {now, fetchImpl: transport(Array.from({length: 20}, (_, i) => ({data: [row], next_page_token: 'next-' + i})))});
  assert.equal(capped.pages, 20); assert.equal(capped.stop, 'PAGE_CAP_REACHED');
  assert.equal(capped.accepted, 20); assert.equal(calls.length, 22);
  const one = await runTikTokJob({...options, maxPages: 1}, {now, fetchImpl: transport([{data: [row], next_page_token: 'more'}])});
  assert.equal(one.pages, 1); assert.equal(one.stop, 'PAGE_CAP_REACHED');
  const empty = await runTikTokJob(options, {now, fetchImpl: transport([{data: []}])});
  assert.equal(empty.accepted, 0); assert.equal(empty.price_comparison.lower_ratio, null); assert.deepEqual(empty.sample, []);
  const repeated = await runTikTokJob(options, {now, fetchImpl: transport([{data: [row], next_page_token: 'same'}, {data: [row], next_page_token: 'same'}])});
  assert.equal(repeated.reason, 'TIKTOK_REPEATED_PAGE_TOKEN');
  for (const badOptions of [{...options, execute: true}, {...options, dryRun: false}, {...options, maxPages: 21}]) {
   const bad = await runTikTokJob(badOptions, {fetchImpl: () => assert.fail('Invalid options fetched')});
   assert.equal(bad.reason, 'ARGUMENTS_INVALID');
  }
  const forbidden = await runTikTokJob(options, {fetchImpl: async () => new Response(null, {status: 403})});
  assert.equal(forbidden.reason, 'DEAL_SOURCE_FORBIDDEN_403');
  const failed = await runTikTokJob(options, {fetchImpl: async () => { throw Error('secret credential'); }});
  assert.equal(failed.reason, 'TIKTOK_JOB_FAILED'); assert.ok(!JSON.stringify(failed).includes('secret'));
  const malformed = await runTikTokJob(options, {fetchImpl: async () => new Response('{', {headers: {'Content-Type': 'application/json'}})});
  assert.equal(malformed.reason, 'TIKTOK_JSON_INVALID');
 } finally { await rm(directory, {recursive: true, force: true}); }
 console.log('PASS: TikTok dry-run filters, source price ratio, ten-item sample, cursor pagination, 20-page cap, no writes; mocked transport only.');
}
