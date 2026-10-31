import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {
 argumentsFor, collectDeals, fetchDealPages, isJaytVertical, parseDealRow, parseSourceUpdatedAt,
 rawGet, readToken, runDealJob
} from '../scripts/deal-feed-job.mjs';

const DOMAIN = 'shopee.vn';
function aff(id, host = 'shopee.vn') { return 'https://go.isclix.com/deep_link/123456/987654321?url=' + encodeURIComponent('https://' + host + '/sp-' + id); }
// "now" sits just under 1 day after the source's own update_time, well inside the 3-day freshness window.
const now = Date.parse('2026-10-31T10:00:00Z');
function row(id, overrides = {}) {
 // Real CellphoneS row shape (31/10): price is the ORIGINAL price, discount is
 // what the customer actually pays, discount_rate is a 0-1 fraction (0.69 = 69%).
 return {domain: DOMAIN, product_id: id, merchant: 'shopee', name: 'Sạc dự phòng 10000mAh', cate: '',
  price: 500000, discount: 350000, discount_rate: 0.3, status_discount: 1,
  update_time: '31-10-2026', campaign: 'shopee-smartlink', promotion: 'Giảm 30%',
  image: 'https://cf.shopee.vn/img-' + id + '.jpg', aff_link: aff(id), ...overrides};
}
function evidence() { return {endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=' + DOMAIN + '&limit=50&page=1', observed_at: '2026-10-31T10:00:00.000Z'}; }

function makeEnv() {
 const sqlite = new DatabaseSync(':memory:');
 return {sqlite, env: {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: randomUUID(), CLOUDFLARE_API_TOKEN_V3: randomUUID()}};
}
function makeTransport(sqlite) {
 return async (url, request) => {
  const {sql, params} = JSON.parse(request.body);
  const statement = sqlite.prepare(sql);
  const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
  return {status: 200, async json() { return {success: true, result: [result]}; }};
 };
}
const count = (sqlite, table) => sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
// CellphoneS always counts as the vertical; Shopee/Lazada need an approved cate.
const CELLPHONES_APPROVED = [];

export async function testDealFeed() {
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

 // --- parseSourceUpdatedAt: DD-MM-YYYY and DD-MM-YYYYTHH:mm:ss, VN wall clock ---
 assert.equal(new Date(parseSourceUpdatedAt('31-10-2026')).toISOString(), '2026-10-30T17:00:00.000Z');
 assert.equal(new Date(parseSourceUpdatedAt('31-10-2026T08:30:00')).toISOString(), '2026-10-31T01:30:00.000Z');
 assert.equal(parseSourceUpdatedAt('not-a-date'), null);
 assert.equal(parseSourceUpdatedAt('2026-10-31'), null, 'only the real DD-MM-YYYY shape is accepted, never guessed');

 // --- isJaytVertical: CellphoneS is always the vertical; Shopee/Lazada need an approved cate ---
 assert.equal(isJaytVertical('cellphones.com.vn', ''), true);
 assert.equal(isJaytVertical('shopee.vn', ''), false, 'empty cate (real Shopee shape) never defaults to selected');
 assert.equal(isJaytVertical('shopee.vn', 'Điện thoại', []), false, 'no keyword guessing: only an approved exact match counts');
 assert.equal(isJaytVertical('lazada.vn', 'health_and_beauty', ['mobiles_tablets']), false);
 assert.equal(isJaytVertical('lazada.vn', 'mobiles_tablets', ['mobiles_tablets']), true);

 // --- parseDealRow: real field shapes confirmed 31/10 ---
 const normal = parseDealRow(row('1'), DOMAIN, CELLPHONES_APPROVED, now);
 // Shopee's real cate is empty and has no approved list here, so plain Shopee
 // rows hold NOT_A_JAYT_VERTICAL; re-check the same row on cellphones.com.vn
 // (where category never blocks) to exercise the rest of the pipeline.
 assert.equal(normal.held, 'NOT_A_JAYT_VERTICAL');
 const cpRow = (id, overrides = {}) => row(id, {domain: 'cellphones.com.vn', aff_link: aff(id, 'cellphones.com.vn'), ...overrides});
 const cpNormal = parseDealRow(cpRow('1'), 'cellphones.com.vn', [], now);
 assert.ok(cpNormal.record, 'price 500000 -> discount 350000 is a real 30% drop, matches the stated rate');
 assert.equal(cpNormal.record.price_vnd, 350000, 'price_vnd is the price actually paid, not the original price');
 assert.equal(cpNormal.record.listing_price_vnd, 500000);
 assert.equal(cpNormal.record.discount_rate, 30);

 const cellphonesReal = parseDealRow(cpRow('2', {price: 15990000, discount: 4890000, discount_rate: 0.69}), 'cellphones.com.vn', [], now);
 assert.ok(cellphonesReal.record, 'real CellphoneS sample from 31/10');
 assert.equal(cellphonesReal.record.price_vnd, 4890000);
 assert.equal(cellphonesReal.record.listing_price_vnd, 15990000);
 assert.equal(cellphonesReal.record.discount_rate, 69);

 const rateTimes100 = parseDealRow(cpRow('3', {price: 100000, discount: 61000, discount_rate: 0.39}), 'cellphones.com.vn', [], now);
 assert.ok(rateTimes100.record, 'Math.round(0.39) must not be read as 0% and reject every row');
 assert.equal(rateTimes100.record.discount_rate, 39);

 const noSalePrice = parseDealRow(cpRow('4', {discount: 0, discount_rate: 1}), 'cellphones.com.vn', [], now);
 assert.equal(noSalePrice.held, 'NO_SALE_PRICE', 'discount=0, rate=1 (real Shopee shape) is "no price published", never a literal 100% off');

 const equalPrice = parseDealRow(cpRow('5', {discount: 500000, discount_rate: 0}), 'cellphones.com.vn', [], now);
 assert.equal(equalPrice.held, 'DISCOUNT_RATE_MISSING', 'an equal price is never a discount');

 const inactive = parseDealRow(cpRow('6', {status_discount: 0}), 'cellphones.com.vn', [], now);
 assert.equal(inactive.held, 'DEAL_STATUS_INACTIVE');

 const mismatch = parseDealRow(cpRow('7', {discount_rate: 0.9}), 'cellphones.com.vn', [], now);
 assert.equal(mismatch.held, 'DISCOUNT_RATE_MISMATCH', 'a stated rate that contradicts price/discount is held, not trusted blindly');

 const below = parseDealRow(cpRow('8', {price: 100000, discount: 85000, discount_rate: 0.15}), 'cellphones.com.vn', [], now);
 assert.equal(below.held, 'DISCOUNT_BELOW_THRESHOLD');

 // Lazada: update_time 5 years stale (real sample: 15-09-2021 vs. a 31/10/2026 run).
 const stale = parseDealRow(cpRow('9', {update_time: '15-09-2021'}), 'cellphones.com.vn', [], now);
 assert.equal(stale.held, 'SOURCE_STALE', 'a 2021 update_time while JayT runs in 2026 must never look fresh');
 const badClock = parseDealRow(cpRow('10', {update_time: 'garbage'}), 'cellphones.com.vn', [], now);
 assert.equal(badClock.held, 'SOURCE_UPDATED_AT_INVALID');

 const wrongDestination = parseDealRow(cpRow('11', {aff_link: aff('11', 'lazada.vn')}), 'cellphones.com.vn', [], now);
 assert.equal(wrongDestination.held, 'AFFILIATE_LINK_INVALID', 'the aff_link must land back on the row\'s own storefront');
 const realLink = 'https://go.isclix.com/deep_link/4751584435713464237?url=' + encodeURIComponent('https://cellphones.com.vn/p-12');
 assert.ok(parseDealRow(cpRow('12', {aff_link: realLink}), 'cellphones.com.vn', [], now).record, 'real datafeed rows use the single-id deep_link form');
 const extraPath = 'https://go.isclix.com/deep_link/1/2/3?url=' + encodeURIComponent('https://cellphones.com.vn/p-13');
 assert.equal(parseDealRow(cpRow('13', {aff_link: extraPath}), 'cellphones.com.vn', [], now).held, 'AFFILIATE_LINK_INVALID');

 const lazadaRow = (id, overrides = {}) => ({...row(id, {}), domain: 'lazada.vn', aff_link: aff(id, 'lazada.vn'), cate: 'mobiles_tablets', ...overrides});
 const lazadaOk = parseDealRow(lazadaRow('12'), 'lazada.vn', ['mobiles_tablets'], now);
 assert.ok(lazadaOk.record, 'an approved Lazada slug is selected');
 const lazadaUnapproved = parseDealRow(lazadaRow('13', {cate: 'health_and_beauty'}), 'lazada.vn', ['mobiles_tablets'], now);
 assert.equal(lazadaUnapproved.held, 'NOT_A_JAYT_VERTICAL');

 // --- collectDeals: duplicate id, fuse ---
 const pages = [
  {rows: [cpRow('1'), cpRow('x', {discount: 0, discount_rate: 1})], evidence: evidence()},
  {rows: [cpRow('1'), cpRow('y', {status_discount: 0})], evidence: evidence()}
 ];
 const feed = collectDeals(pages, {domain: 'cellphones.com.vn', previousRows: 2, now});
 assert.equal(feed.total_rows, 4); assert.equal(feed.records.length, 1); assert.equal(feed.duplicates.length, 1);
 assert.ok(feed.held.some(h => h.reason === 'NO_SALE_PRICE'));
 assert.ok(feed.held.some(h => h.reason === 'DEAL_STATUS_INACTIVE'));

 // --- rawGet: 403 held with its own code, never read as an empty feed ---
 const forbidden = async () => ({status: 403, headers: new Headers(), async text() { return ''; }});
 await assert.rejects(rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', 'tok', forbidden, () => now), /DEAL_SOURCE_FORBIDDEN_403/);
 const otherFail = async () => ({status: 500, headers: new Headers(), async text() { return ''; }});
 await assert.rejects(rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', 'tok', otherFail, () => now), /DEAL_SOURCE_HTTP_FAILED/);

 // --- fetchDealPages: PAGE_CAP_REACHED (deliberate) vs REPEATED_PAGE (unexpected), --start-page rotation ---
 function page(rows, count) {
  return {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: rows, count}}); }};
 }
 const seenPages = [];
 const fullEveryTime = async (url) => { const n = Number(new URL(url).searchParams.get('page')); seenPages.push(n); return page(Array.from({length: 50}, (_, i) => cpRow('p' + n + '-' + i)), 1000000); };
 const capResult = await fetchDealPages('tok', {domain: 'cellphones.com.vn', fetchImpl: fullEveryTime, now: () => now, maxPages: 3});
 assert.equal(capResult.stop, 'PAGE_CAP_REACHED'); assert.deepEqual(seenPages, [1, 2, 3]);

 seenPages.length = 0;
 const rotated = await fetchDealPages('tok', {domain: 'cellphones.com.vn', fetchImpl: fullEveryTime, now: () => now, maxPages: 2, startPage: 21});
 assert.equal(rotated.stop, 'PAGE_CAP_REACHED'); assert.deepEqual(seenPages, [21, 22], '--start-page must actually rotate which pages are read');

 let repeatCalls = 0;
 const samePageAlways = async () => { repeatCalls++; return page(Array.from({length: 50}, (_, i) => cpRow('r' + i)), 1000000); };
 const repeatResult = await fetchDealPages('tok', {domain: 'cellphones.com.vn', fetchImpl: samePageAlways, now: () => now, maxPages: 10});
 assert.equal(repeatResult.stop, 'REPEATED_PAGE'); assert.equal(repeatCalls, 2);

 // --- runDealJob end-to-end: dry-run, publish, held-fetch gating, upsert-only, D1 round trip ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  const base = {domain: 'cellphones.com.vn', pagesOverride: [{rows: [cpRow('1'), cpRow('x', {discount: 0, discount_rate: 1})], evidence: evidence()}], previousRows: 2, minFirstRun: 1};

  const dry = await runDealJob(base, {now: () => now, env, fetchImpl: transport});
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(count(sqlite, 'deal_feed'), 0);

  const published = await runDealJob({...base, execute: true}, {now: () => now, env, fetchImpl: transport});
  assert.equal(published.status, 'PUBLISHED');
  assert.equal(count(sqlite, 'deal_feed'), 1); assert.equal(count(sqlite, 'deal_history'), 1); assert.equal(count(sqlite, 'deal_feed_stage'), 0);
  const stored = sqlite.prepare('SELECT * FROM deal_feed WHERE product_id = ?').get('1');
  assert.equal(stored.price_vnd, 350000); assert.equal(stored.listing_price_vnd, 500000);

  const capped = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: {pages: [{rows: [cpRow('10')], evidence: evidence()}], stop: 'PAGE_CAP_REACHED'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(capped.status, 'PUBLISHED');
  assert.equal(count(sqlite, 'deal_feed'), 2, 'never deletes a deal outside this run\'s scanned slice');
  assert.ok(sqlite.prepare('SELECT 1 x FROM deal_feed WHERE product_id = ?').get('1'), 'the earlier deal must still be there');

  const incomplete = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: {pages: [{rows: [cpRow('11')], evidence: evidence()}], stop: 'REPEATED_PAGE'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(incomplete.status, 'HELD'); assert.equal(incomplete.reason, 'DEAL_FETCH_INCOMPLETE');
  assert.equal(count(sqlite, 'deal_feed'), 2, 'a held fetch writes nothing');

  const badDomain = await runDealJob({...base, domain: 'tiki.vn'}, {now: () => now, env, fetchImpl: transport});
  assert.equal(badDomain.status, 'HELD'); assert.equal(badDomain.reason, 'DOMAIN_NOT_ALLOWED');
  sqlite.close();
 }

 // --- Regression: selected_rows fuse per domain ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  const goodPages = [{rows: Array.from({length: 10}, (_, i) => cpRow('g' + i)), evidence: evidence()}];
  const setup = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: goodPages, execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(setup.status, 'PUBLISHED'); assert.equal(count(sqlite, 'deal_feed'), 10);
  const brokenPages = [{rows: [cpRow('g0'), ...Array.from({length: 9}, (_, i) => cpRow('b' + i, {discount: 0, discount_rate: 1}))], evidence: evidence()}];
  const broken = await runDealJob({domain: 'cellphones.com.vn', pagesOverride: brokenPages, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(broken.status, 'HELD'); assert.equal(broken.reason, 'DEAL_SELECTED_ROWS_BELOW_HALF');
  assert.equal(count(sqlite, 'deal_feed'), 10, 'the good 10 must survive a held run');
  sqlite.close();
 }

 // --- Regression: clock order, a real advancing clock through the real fetch path ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  let tick = now;
  const advancing = () => (tick += 1000);
  const dir = await mkdtemp(new URL('../.tmp-deal-feed-clock-', import.meta.url));
  const envFile = dir + '/env.collector';
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=secret\n');
  const onePage = {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: [cpRow('1')], count: 1}}); }};
  const fetchImpl = async (url, request) => new URL(url).hostname === 'api.accesstrade.vn' ? onePage : transport(url, request);
  const r = await runDealJob({domain: 'cellphones.com.vn', envFile, execute: true, previousRows: 1, minFirstRun: 1}, {now: advancing, env, fetchImpl});
  assert.equal(r.status, 'PUBLISHED', 'a real advancing clock must not die on the observed_at/requested_at ordering: ' + JSON.stringify(r));
  assert.equal(count(sqlite, 'deal_feed'), 1);
  sqlite.close();
  await rm(dir, {recursive: true, force: true});
 }

 // --- readToken: never printed, missing file/line fail closed ---
 {
  const dir = await mkdtemp(new URL('../.tmp-deal-feed-token-', import.meta.url));
  const envFile = dir + '/env.collector';
  await writeFile(envFile, 'OTHER=x\nACCESSTRADE_API_TOKEN=tok-xyz\n');
  assert.equal(await readToken(envFile), 'tok-xyz');
  await assert.rejects(readToken(dir + '/missing'), /ENOENT|no such file/);
  await writeFile(dir + '/notoken', 'OTHER=x\n');
  await assert.rejects(readToken(dir + '/notoken'), /ACCESSTRADE_API_TOKEN_MISSING/);
  await rm(dir, {recursive: true, force: true});
 }

 // --- argumentsFor ---
 assert.equal(argumentsFor(['--domain', DOMAIN]).execute, undefined);
 assert.equal(argumentsFor(['--domain', DOMAIN, '--execute']).execute, true);
 assert.equal(argumentsFor(['--domain', DOMAIN, '--dry-run']).execute, false);
 assert.equal(argumentsFor(['--domain', DOMAIN, '--start-page', '21']).startPage, 21);
 for (const args of [[], ['--execute'], ['--domain', DOMAIN, '--execute', '--dry-run'], ['--domain', DOMAIN, '--previous-rows', '0'], ['--domain', DOMAIN, '--unknown']]) {
  assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 }

 console.log('PASS: deal feed (Shopee/CellphoneS/Lazada) — real field shapes (price=listing, discount=paid, rate as 0-1 fraction, update_time, empty/slug cate, go.isclix.com destination), 403 held distinctly, PAGE_CAP_REACHED vs REPEATED_PAGE, --start-page rotation, upsert-only, selected_rows fuse, real advancing clock, token file never printed, no real network.');
}
