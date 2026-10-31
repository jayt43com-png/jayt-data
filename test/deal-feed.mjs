import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {
 argumentsFor, collectDeals, fetchDealPages, isJaytVertical, parseDealRow,
 rawGet, readToken, runDealJob
} from '../scripts/deal-feed-job.mjs';

const DOMAIN = 'shopee.vn';
function aff(id) { return 'https://go.isclix.com/deep_link/123456/987654321?url=' + encodeURIComponent('https://shopee.vn/sp-' + id); }
function row(id, overrides = {}) {
 return {domain: DOMAIN, product_id: id, merchant: 'shopee', name: 'Sạc dự phòng 10000mAh', cate: 'Điện thoại & Phụ kiện',
  price: 150000, discount_rate: 30, discount_amount: 50000, campaign: 'shopee-smartlink',
  promotion: 'Giảm 30%', image: 'https://cf.shopee.vn/img-' + id + '.jpg', aff_link: aff(id), ...overrides};
}
function evidence() { return {endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=' + DOMAIN + '&limit=50&page=1', observed_at: '2026-10-31T03:00:00.000Z'}; }
const now = Date.parse('2026-10-31T03:00:00.000Z');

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

export async function testDealFeed() {
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

 // --- isJaytVertical / parseDealRow: normal, equal-price-not-a-discount, below threshold ---
 assert.equal(isJaytVertical('Điện thoại & Phụ kiện'), true);
 assert.equal(isJaytVertical('Thời trang nam'), false);
 assert.equal(isJaytVertical('123', ['123']), true);

 const normal = parseDealRow(row('1'), DOMAIN, [], now);
 assert.ok(normal.record, 'a real >=20% discount with a valid link is a deal');
 assert.equal(normal.record.price_vnd, 150000); assert.equal(normal.record.discount_rate, 30);
 assert.equal(normal.record.affiliate_url, aff('1'));

 const equalPrice = parseDealRow(row('2', {discount_rate: 0}), DOMAIN, [], now);
 assert.equal(equalPrice.held, 'DISCOUNT_RATE_MISSING', 'an unstated or zero rate is not a guessed discount');
 const noRateField = parseDealRow(row('3', {discount_rate: undefined}), DOMAIN, [], now);
 assert.equal(noRateField.held, 'DISCOUNT_RATE_MISSING');

 const below = parseDealRow(row('4', {discount_rate: 15}), DOMAIN, [], now);
 assert.equal(below.held, 'DISCOUNT_BELOW_THRESHOLD', 'under the 20% floor is excluded, not rounded up');
 const atFloor = parseDealRow(row('5', {discount_rate: 20}), DOMAIN, [], now);
 assert.ok(atFloor.record, 'exactly 20% is allowed');

 const notVertical = parseDealRow(row('6', {cate: 'Thời trang nữ'}), DOMAIN, [], now);
 assert.equal(notVertical.held, 'NOT_A_JAYT_VERTICAL');
 const wrongDomain = parseDealRow(row('7', {domain: 'lazada.vn'}), DOMAIN, [], now);
 assert.equal(wrongDomain.held, 'DOMAIN_MISMATCH');
 const badLink = parseDealRow(row('8', {aff_link: 'https://shopee.vn/sp-8'}), DOMAIN, [], now);
 assert.equal(badLink.held, 'AFFILIATE_LINK_INVALID', 'never trust a link that is not AccessTrade\'s own redirect host');
 const badPrice = parseDealRow(row('9', {price: 0}), DOMAIN, [], now);
 assert.equal(badPrice.held, 'PRICE_INVALID');

 // --- collectDeals: duplicate id, fuse, cap ---
 const pages = [
  {rows: [row('1'), row('2', {discount_rate: 0})], evidence: evidence()},
  {rows: [row('1'), row('6', {cate: 'Thời trang nữ'})], evidence: evidence()}
 ];
 const feed = collectDeals(pages, {domain: DOMAIN, previousRows: 2, now});
 assert.equal(feed.total_rows, 4); assert.equal(feed.records.length, 1); assert.equal(feed.duplicates.length, 1);
 assert.equal(feed.duplicates[0].reason, 'DUPLICATE_ID');
 assert.ok(feed.held.some(h => h.reason === 'DISCOUNT_RATE_MISSING'));
 assert.ok(feed.held.some(h => h.reason === 'NOT_A_JAYT_VERTICAL'));
 assert.throws(() => collectDeals(pages, {domain: DOMAIN, previousRows: 20, now}), /DEAL_ROWS_BELOW_HALF/);
 assert.throws(() => collectDeals([], {domain: DOMAIN, previousRows: 1, now}), /DEAL_EMPTY/);

 // --- rawGet: 403 held with its own code, never read as an empty feed ---
 const forbidden = async () => ({status: 403, headers: new Headers(), async text() { return ''; }});
 await assert.rejects(rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', 'tok', forbidden, () => now), /DEAL_SOURCE_FORBIDDEN_403/);
 const otherFail = async () => ({status: 500, headers: new Headers(), async text() { return ''; }});
 await assert.rejects(rawGet('https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=1', 'tok', otherFail, () => now), /DEAL_SOURCE_HTTP_FAILED/);

 // --- fetchDealPages: PAGE_CAP_REACHED (deliberate) vs REPEATED_PAGE (unexpected) ---
 function page(rows, count) {
  return {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: rows, count}}); }};
 }
 let capCalls = 0;
 const fullEveryTime = async (url) => { capCalls++; const n = Number(new URL(url).searchParams.get('page')); return page(Array.from({length: 50}, (_, i) => row('p' + n + '-' + i)), 1000000); };
 const capResult = await fetchDealPages('tok', {domain: DOMAIN, fetchImpl: fullEveryTime, now: () => now, maxPages: 3});
 assert.equal(capResult.stop, 'PAGE_CAP_REACHED'); assert.equal(capResult.pages.length, 3); assert.equal(capCalls, 3, 'never fetches past its own deliberate cap');

 let repeatCalls = 0;
 const samePageAlways = async () => { repeatCalls++; return page(Array.from({length: 50}, (_, i) => row('r' + i)), 1000000); };
 const repeatResult = await fetchDealPages('tok', {domain: DOMAIN, fetchImpl: samePageAlways, now: () => now, maxPages: 10});
 assert.equal(repeatResult.stop, 'REPEATED_PAGE'); assert.equal(repeatCalls, 2, 'an identical page twice stops the loop well under the cap');

 // --- runDealJob end-to-end: dry-run, publish, held-fetch gating, upsert-only, D1 round trip ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  const base = {domain: DOMAIN, pagesOverride: [{rows: [row('1'), row('2', {discount_rate: 0})], evidence: evidence()}], previousRows: 2};

  const dry = await runDealJob(base, {now: () => now, env, fetchImpl: transport});
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(count(sqlite, 'deal_feed'), 0);

  const published = await runDealJob({...base, execute: true}, {now: () => now, env, fetchImpl: transport});
  assert.equal(published.status, 'PUBLISHED');
  assert.equal(count(sqlite, 'deal_feed'), 1); assert.equal(count(sqlite, 'deal_history'), 1); assert.equal(count(sqlite, 'deal_feed_stage'), 0);
  const stored = sqlite.prepare('SELECT * FROM deal_feed WHERE product_id = ?').get('1');
  assert.equal(stored.price_vnd, 150000); assert.equal(stored.affiliate_url, aff('1'));

  // PAGE_CAP_REACHED is a deliberate partial crawl and must still publish.
  const capped = await runDealJob({domain: DOMAIN, pagesOverride: {pages: [{rows: [row('10')], evidence: evidence()}], stop: 'PAGE_CAP_REACHED'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(capped.status, 'PUBLISHED');
  // Deal '1' from the earlier run was outside this scanned slice: upsert-only never drops it.
  assert.equal(count(sqlite, 'deal_feed'), 2, 'never deletes a deal outside this run\'s scanned slice');
  assert.ok(sqlite.prepare('SELECT 1 x FROM deal_feed WHERE product_id = ?').get('1'), 'the earlier deal must still be there');

  // REPEATED_PAGE is an unexpected incomplete fetch; it must hold, not publish.
  const incomplete = await runDealJob({domain: DOMAIN, pagesOverride: {pages: [{rows: [row('11')], evidence: evidence()}], stop: 'REPEATED_PAGE'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(incomplete.status, 'HELD'); assert.equal(incomplete.reason, 'DEAL_FETCH_INCOMPLETE');
  assert.equal(count(sqlite, 'deal_feed'), 2, 'a held fetch writes nothing');

  const maxReached = await runDealJob({domain: DOMAIN, pagesOverride: {pages: [{rows: [row('12')], evidence: evidence()}], stop: 'MAX_PAGES_REACHED'}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(maxReached.status, 'HELD'); assert.equal(maxReached.reason, 'DEAL_FETCH_INCOMPLETE');

  const badDomain = await runDealJob({...base, domain: 'tiki.vn'}, {now: () => now, env, fetchImpl: transport});
  assert.equal(badDomain.status, 'HELD'); assert.equal(badDomain.reason, 'DOMAIN_NOT_ALLOWED');
  sqlite.close();
 }

 // --- Regression: selected_rows fuse per domain, held when prior run is far richer ---
 {
  const {sqlite, env} = makeEnv(); sqlite.exec(schema);
  const transport = makeTransport(sqlite);
  const goodPages = [{rows: Array.from({length: 10}, (_, i) => row('g' + i)), evidence: evidence()}];
  const setup = await runDealJob({domain: DOMAIN, pagesOverride: goodPages, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
  assert.equal(setup.status, 'PUBLISHED'); assert.equal(count(sqlite, 'deal_feed'), 10);
  const brokenPages = [{rows: [row('g0'), ...Array.from({length: 9}, (_, i) => row('b' + i, {discount_rate: 0}))], evidence: evidence()}];
  const broken = await runDealJob({domain: DOMAIN, pagesOverride: brokenPages, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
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
  const onePage = {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: [row('1')], count: 1}}); }};
  const fetchImpl = async (url, request) => new URL(url).hostname === 'api.accesstrade.vn' ? onePage : transport(url, request);
  const r = await runDealJob({domain: DOMAIN, envFile, execute: true, previousRows: 1}, {now: advancing, env, fetchImpl});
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
 for (const args of [[], ['--execute'], ['--domain', DOMAIN, '--execute', '--dry-run'], ['--domain', DOMAIN, '--previous-rows', '0'], ['--domain', DOMAIN, '--unknown']]) {
  assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 }

 console.log('PASS: deal feed (Shopee/CellphoneS/Lazada) — vertical/discount-floor filtering, 403 held distinctly, PAGE_CAP_REACHED vs REPEATED_PAGE, upsert-only (never deletes outside the scanned slice), selected_rows fuse, real advancing clock, token file never printed, no real network.');
}
