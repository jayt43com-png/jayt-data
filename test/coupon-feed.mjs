import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {minimum} from '../src/normalize.js';
import {
 APPROVED_COUPON_MERCHANTS, argumentsFor, collectCoupons, DEFAULT_MERCHANT_ID, fetchCouponPages, parseCouponRow,
 readToken, runCouponJob as runCouponJobImpl
} from '../scripts/coupon-job.mjs';

const PUBLISHER_ID = '7056405346456083290';
const ENDPOINT = 'https://api.accesstrade.vn/v1/offers_informations/coupon?limit=50&page=1&is_next_day_coupon=false&merchant=' + DEFAULT_MERCHANT_ID;
const campaignId = '4751584435713464237';

function aff(link) { return 'https://go.isclix.com/deep_link/' + PUBLISHER_ID + '/' + campaignId + '?url=' + encodeURIComponent(link); }

// now sits well inside the explicit window, after observed_at.
const observedIso = '2026-10-30T02:00:00.000Z';
const observedMs = Date.parse(observedIso);
const now = observedMs + 3600000; // +1h

function row(overrides = {}) {
 const link = 'https://shopee.vn/mau-san-pham-' + (overrides.id ?? '1');
 return {
  id: 1, merchant: 'shopee', status: 1, campaign_id: campaignId,
  link, aff_link: aff(link),
  name: '[Shopee] Mã giảm giá đơn từ 200.000đ',
  content: 'Áp dụng cho đơn từ 200.000đ, giảm tối đa 50.000đ.',
  coupons: [{coupon_code: 'SHOPEE50K', coupon_desc: 'Giảm 50.000đ'}],
  // Real rows (31/10) carry start_time/end_time only, civil "YYYY/MM/DD HH:mm".
  start_time: '2026/10/20 00:00', end_time: '2026/11/10 00:00', shop_id: 0,
  discount_value: 50000, discount_percentage: null, max_value: 50000,
  ...overrides
 };
}

function evidence() { return {endpoint: ENDPOINT, observed_at: observedIso}; }

export async function testCouponFeed() {
 // --- token file: read, never printed, missing file/line both fail closed ---
 const dir = await mkdtemp(new URL('../.tmp-coupon-feed-', import.meta.url));
 const cachePaths = new WeakMap();
 let cacheNumber = 0;
 const runCouponJob = (options, deps) => {
  const transport = deps.query || deps.fetchImpl;
  if (!cachePaths.has(transport)) cachePaths.set(transport, dir + '/hash-cache' + '/' + cacheNumber++);
  return runCouponJobImpl(options, {...deps, stateDir: cachePaths.get(transport)});
 };
 const envFile = dir + '/env.collector';
 await writeFile(envFile, 'OTHER_VAR=x\nACCESSTRADE_API_TOKEN=secret-token-abc\nTRAILING=y\n');
 assert.equal(await readToken(envFile), 'secret-token-abc');
 await assert.rejects(readToken(dir + '/missing'), /ENOENT|no such file/);
 await writeFile(dir + '/notoken', 'OTHER_VAR=x\n');
 await assert.rejects(readToken(dir + '/notoken'), /ACCESSTRADE_API_TOKEN_MISSING/);
 await assert.rejects(readToken(''), /ACCESSTRADE_ENV_FILE_REQUIRED/);

 // --- parseCouponRow: normal, expired, missing code, link-only ---
 const normal = parseCouponRow(row({id: '1'}), evidence(), PUBLISHER_ID, now);
 assert.ok(normal.record, 'valid current coupon with a real code is published');
 assert.equal(normal.record.code, 'SHOPEE50K');
 assert.equal(normal.record.minimum_spend, 200000);
 assert.equal(normal.record.discount_value, 50000);
 assert.equal(normal.record.max_value, 50000);
 assert.equal(normal.record.merchant, 'shopee');
 assert.equal(normal.record.source_url, row({id: '1'}).link);

 // Real rows (31/10) phrase the condition as "tối thiểu", not "từ"; minimum()
 // in src/normalize.js only read 3/3,716 of these before this fix.
 const toiThieu = parseCouponRow(row({id: '1b', name: 'Mã giảm giá', content: 'Đơn hàng tối thiểu 45.000đ, giảm ngay 10k.'}), evidence(), PUBLISHER_ID, now);
 assert.equal(toiThieu.record.minimum_spend, 45000, '"tối thiểu" phrasing must parse too, not just "từ"');

 // Provider amounts may be zero: use only explicit, unambiguous title amounts.
 // The first title is the real source example; the others exercise syntax offline.
 for (const [name, value, percentage, min] of [
  ['[Lá Tre Shop 2018]-Giảm 5,000 VNĐ cho đơn tối thiểu 120,000 VNĐ', 5000, null, 120000],
  ['[Lá Tre Shop 2018]-Giảm 5.000 VNĐ cho đơn tối thiểu 120.000 VNĐ', 5000, null, 120000],
  ['Giảm 10% cho đơn từ 45K', null, 10, 45000],
  ['Giảm 15 % cho đơn tối thiểu 120000 VNĐ, tối đa 30.000đ', null, 15, 120000],
  ['Giảm 5K cho đơn từ 45K', 5000, null, 45000],
  ['Giảm 5K cho đơn từ 1.000K', 5000, null, 1000000],
  ['Giảm 5K cho đơn từ 1,000K', 5000, null, 1000000],
  ['GIẢM 5000 vnđ cho đơn từ 45000 vnđ', 5000, null, 45000],
  ['Giảm 1,000,000 VNĐ cho đơn tối thiểu 2.000.000 VNĐ', 1000000, null, 2000000],
  ['Giảm 5K cho đơn từ 45K hoặc tối thiểu 120,000 VNĐ', 5000, null, null],
  ['Giảm 5K cho đơn tối thiểu 120,000 VNĐ hoặc đơn từ 45K', 5000, null, null],
  ['Giảm 5K cho đơn từ 45K hoặc đơn từ 120K', 5000, null, null],
  ['Giảm 5K cho đơn từ 45K hoặc tối thiểu 120K', 5000, null, null],
  ['Giảm 5K cho đơn từ 45K, tối thiểu 45K', 5000, null, 45000],
  ['Giảm 5K cho đơn từ 45K hoặc tối thiểu 120,00K', 5000, null, null],
  ['Giảm 5K cho đơn từ 45K, tối thiểu 45,000 VNĐ', 5000, null, 45000],
  ['Giảm 5K cho đơn từ 45K, tối thiểu 120,00 VNĐ', 5000, null, null],
  ['Ưu đãi riêng shop, xem điều kiện', null, null, null],
  ['Giảm giá cho đơn từ thấp đến cao', null, null, null],
  ['Giảm tối đa 50.000đ', null, null, null],
  ['Giảm đến 10% cho đơn từ 45', null, null, null],
  ['Giảm 5,00 VNĐ cho đơn tối thiểu 120,00 VNĐ', null, null, null],
  ['Giảm 5.000,000 VNĐ cho đơn tối thiểu 120.000,000 VNĐ', null, null, null],
  ['Giảm 101% cho đơn tối thiểu chưa rõ', null, null, null],
  ['Giảm 10.5%', null, null, null],
  ['Giảm 5000 cho đơn tối thiểu 120000', null, null, null],
  ['Giảm 5K hoặc giảm 10K', null, null, null],
  ['Giảm 9007199254740992 VNĐ cho đơn tối thiểu 9007199254740992 VNĐ', null, null, null]
 ]) {
  const parsed = parseCouponRow(row({name, content: '', min_spend: 0, discount_value: 0, discount_percentage: 0, shop_id: 778899}), evidence(), PUBLISHER_ID, now).record;
  assert.equal(parsed.discount_value, value, name);
  assert.equal(parsed.discount_percentage, percentage, name);
  assert.equal(parsed.minimum_spend, min, name);
  assert.equal(parsed.scope, 'shop');
 }
 const missingAmounts = parseCouponRow(row({name: 'Giảm 5,000 VNĐ cho đơn tối thiểu 120,000 VNĐ', content: '', discount_value: null, discount_percentage: undefined}), evidence(), PUBLISHER_ID, now).record;
 assert.equal(missingAmounts.discount_value, 5000);
 const structuredAmounts = parseCouponRow(row({name: 'Giảm 5,000 VNĐ', content: '', discount_value: 7000, discount_percentage: 10}), evidence(), PUBLISHER_ID, now).record;
 assert.equal(structuredAmounts.discount_value, 7000, 'positive structured amounts keep precedence');
 assert.equal(structuredAmounts.discount_percentage, 10);
 assert.equal(minimum('tối thiểu 120,000 VNĐ', 'shopee'), 120000);
 assert.equal(minimum('tối thiểu 120.000 VNĐ', 'shopee'), 120000);
 assert.equal(minimum('đơn từ 45K', 'shopee'), 45000);
 assert.equal(minimum('đơn từ 1.000K', 'shopee'), 1000000);
 assert.equal(minimum('đơn từ 45K hoặc tối thiểu 120K', 'shopee'), null);
 assert.equal(minimum('đơn tối thiểu 120,000 VNĐ. Áp dụng đơn tối thiểu 120.000 VNĐ', 'shopee'), 120000);
 assert.equal(minimum('tối thiểu 120,000 VNĐ hoặc tối thiểu 150,000 VNĐ', 'shopee'), null);
 const conflictingTerms = parseCouponRow(row({name: 'Giảm 5K cho đơn từ 45K', content: 'Áp dụng cho đơn tối thiểu 120,000 VNĐ'}), evidence(), PUBLISHER_ID, now).record;
 assert.equal(conflictingTerms.minimum_spend, null, 'conflicting title and terms must not select one minimum');
 for (const text of ['tối thiểu 120,000 VNĐ', 'đơn tối thiểu 120.000 VNĐ', 'đơn từ 45,000 VND']) {
  assert.equal(minimum(text), null, 'new VNĐ patterns require explicit Shopee scope: ' + text);
  assert.equal(minimum(text, 'tikivn'), null, 'new VNĐ patterns must not change Tiki: ' + text);
 }
 assert.equal(minimum('đơn từ 45K hoặc tối thiểu 120,000 VNĐ', 'tikivn'), 45000, 'Tiki keeps its legacy first-match behavior');
 assert.equal(minimum('đơn từ 1.000K', 'tikivn'), 1000, 'Tiki keeps its legacy K parsing');
 assert.equal(minimum('đơn từ 45K hoặc tối thiểu 120K', 'tikivn'), 45000, 'Shopee conflict detection must not change Tiki');
 for (const [text, expected] of [['đơn hàng từ 499K', 499000], ['đơn từ 1,5 triệu', 1500000], ['đơn từ 1.500.000₫', 1500000], ['đơn hàng tối thiểu 45.000đ', 45000]]) {
  assert.equal(minimum(text), expected, 'existing Tiki amount patterns stay unchanged: ' + text);
  assert.equal(minimum(text, 'tikivn'), expected, 'explicit Tiki scope keeps existing patterns: ' + text);
  assert.equal(minimum(text, 'shopee'), expected, 'Shopee still supports existing patterns: ' + text);
 }

 // Argon P0-1: currentFeedWindow() overwrites not_before with observed_at (its
 // "active at capture" basis); a coupon that has not actually started yet must
 // still be held using windowFor(x)'s own, un-overwritten not_before.
 // Within currentFeedWindow()'s own 14h tolerance for how far start_time may
 // sit past observed_at, so it still resolves a window (not TIME_WINDOW_UNRESOLVED).
 const notStartedYet = parseCouponRow(row({id: '1c', start_time: '2026/10/30 07:00', end_time: '2026/11/10 00:00'}), evidence(), PUBLISHER_ID, now);
 assert.equal(notStartedYet.held, 'NOT_STARTED_YET', 'a real future start must hold even though currentFeedWindow() reports not_before=observed_at');

 const expired = parseCouponRow(row({id: '2', end_time: '2026/10/25 00:00'}), evidence(), PUBLISHER_ID, now);
 assert.equal(expired.held, 'EXPIRED', 'end_time already before now holds as expired');

 const farFuture = parseCouponRow(row({id: '2b', end_time: '2038/01/18 00:00'}), evidence(), PUBLISHER_ID, now);
 assert.ok(farFuture.record, 'a placeholder far-future end_time (seen 31/10) still publishes');
 assert.equal(farFuture.record.expiry_known, false, 'but never claims to know the real expiry');
 assert.equal(farFuture.record.expires_at, null);

 const shopScoped = parseCouponRow(row({id: '2c', shop_id: 778899}), evidence(), PUBLISHER_ID, now);
 assert.equal(shopScoped.record.scope, 'shop'); assert.equal(shopScoped.record.shop_id, '778899');
 const platformScoped = parseCouponRow(row({id: '2d'}), evidence(), PUBLISHER_ID, now);
 assert.equal(platformScoped.record.scope, 'toan_san'); assert.equal(platformScoped.record.shop_id, null);

 const linkOnly = parseCouponRow(row({id: '3', coupons: []}), evidence(), PUBLISHER_ID, now);
 assert.equal(linkOnly.held, 'MISSING_OR_AMBIGUOUS_CODE', 'no real code is a link, not a coupon');

 const twoCodes = parseCouponRow(row({id: '4', coupons: [{coupon_code: 'A'}, {coupon_code: 'B'}]}), evidence(), PUBLISHER_ID, now);
 assert.equal(twoCodes.held, 'MISSING_OR_AMBIGUOUS_CODE', 'ambiguous codes are held, never guessed');

 const badCode = parseCouponRow(row({id: '5', coupons: [{coupon_code: ''}]}), evidence(), PUBLISHER_ID, now);
 assert.equal(badCode.held, 'MISSING_OR_AMBIGUOUS_CODE');

 const wrongMerchant = parseCouponRow(row({id: '6', merchant: 'tikivn'}), evidence(), PUBLISHER_ID, now);
 assert.equal(wrongMerchant.held, 'MERCHANT_MISMATCH');

 const badLink = parseCouponRow(row({id: '7', link: 'https://lazada.vn/x', aff_link: aff('https://lazada.vn/x')}), evidence(), PUBLISHER_ID, now);
 assert.equal(badLink.held, 'LINK_STRUCTURE_INVALID', 'merchant must match the destination host');

 // --- collectCoupons: duplicate id across pages, below-half fuse, cap ---
 const pages = [
  {rows: [row({id: '1'}), row({id: '2', end_time: '2026/10/25 00:00'})], evidence: evidence()},
  {rows: [row({id: '1'}), row({id: '3', coupons: []})], evidence: evidence()} // id '1' repeated
 ];
 const feed = collectCoupons(pages, {publisherId: PUBLISHER_ID, previousRows: 2, now});
 assert.equal(feed.total_rows, 4);
 assert.equal(feed.records.length, 1);
 assert.equal(feed.duplicates.length, 1);
 assert.equal(feed.duplicates[0].id, '1');
 assert.equal(feed.duplicates[0].reason, 'DUPLICATE_ID');
 assert.equal(feed.held.length, 2);
 assert.ok(feed.held.some(h => h.reason === 'EXPIRED'));
 assert.ok(feed.held.some(h => h.reason === 'MISSING_OR_AMBIGUOUS_CODE'));

 assert.throws(() => collectCoupons(pages, {publisherId: PUBLISHER_ID, previousRows: 20, now}), /COUPON_ROWS_BELOW_HALF/);
 assert.throws(() => collectCoupons([], {publisherId: PUBLISHER_ID, previousRows: 1, now}), /COUPON_EMPTY/);
 const allHeld = [{rows: [row({id: '9', coupons: []})], evidence: evidence()}];
 assert.throws(() => collectCoupons(allHeld, {publisherId: PUBLISHER_ID, previousRows: 1, now}), /COUPON_NO_SELECTION/);

 // --- fetchCouponPages: pagination stop conditions, no real network ---
 function page(rows, count) {
  return {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: rows, count}}); }};
 }
 let calls = 0;
 const shortPage = async () => { calls++; return page([row({id: '1'})], 1); };
 const shortResult = await fetchCouponPages('tok', {merchantId: DEFAULT_MERCHANT_ID, fetchImpl: shortPage, now: () => now});
 assert.equal(shortResult.stop, 'SHORT_PAGE'); assert.equal(calls, 1);

 const rowsFrom = (start, length = 50) => Array.from({length}, (_, i) => row({id: String(start + i)}));
 const waits = [], noWait = async ms => { waits.push(ms); };
 const fetchPages = fetchImpl => fetchCouponPages('tok', {merchantId: DEFAULT_MERCHANT_ID, fetchImpl, now: () => now, waitImpl: noWait});
 const job = (fetchImpl, options = {}) => runCouponJob({publisherId: PUBLISHER_ID, envFile, previousRows: 1, ...options}, {now: () => now, fetchImpl, waitImpl: noWait, query: () => assert.fail('Incomplete pagination must not touch D1')});

 // --- all-merchant inventory: offline fixtures, never publication ---
 assert.deepEqual(APPROVED_COUPON_MERCHANTS, ['shopee']);
 assert.ok(Object.isFrozen(APPROVED_COUPON_MERCHANTS));
 const auditOptions = {auditMerchants: true, envFile};
 const auditDeps = {now: () => now, waitImpl: noWait, query: () => assert.fail('Audit must never touch D1')};
 const inventoryRows = Array.from({length: 103}, (_, i) => row({id: String(i + 1),
  merchant: ['shopee', 'tikivn', 'lazada', 'fixture_other'][i % 4],
  coupons: [{coupon_code: 'CODE_' + i}, {coupon_code: 'CODE_' + i}, {coupon_code: ''}]}));
 inventoryRows[101].coupons = inventoryRows[1].coupons; // same code on another offer
 inventoryRows[102].coupons = []; // link-only offer: a row, not a code
 // Last page repeats an id and includes a row with no merchant.
 const auditRequests = [];
 const auditFetch = async url => {
  const u = new URL(url), n = Number(u.searchParams.get('page'));
  assert.equal(u.searchParams.has('merchant'), false, 'inventory must not be scoped to Shopee');
  assert.equal(u.searchParams.get('limit'), '50');
  auditRequests.push(n);
  return page(n < 3 ? inventoryRows.slice((n - 1) * 50, n * 50)
   : [...inventoryRows.slice(100), inventoryRows[0], row({id: '104', merchant: null})], 104);
 };
 const inventory = await runCouponJob(auditOptions, {...auditDeps, fetchImpl: auditFetch});
 assert.equal(inventory.status, 'DRY_RUN'); assert.equal(inventory.complete, true);
 assert.equal(inventory.writes, 0); assert.equal(inventory.unique_rows, 104);
 assert.equal(inventory.unknown_merchant_rows, 1);
 assert.deepEqual(inventory.approved_merchants, ['shopee']);
 assert.deepEqual(auditRequests, [1, 2, 3]);
 assert.deepEqual(inventory.merchants, {shopee: {rows: 26, codes: 26}, tikivn: {rows: 26, codes: 25},
  lazada: {rows: 26, codes: 25}, fixture_other: {rows: 25, codes: 25}});
 assert.ok(!JSON.stringify(inventory).includes('CODE_'), 'JSON contains counts, not coupon codes');
 assert.ok(!JSON.stringify(inventory).includes('secret-token-abc'));
 assert.equal(parseCouponRow(inventoryRows[2], evidence(), PUBLISHER_ID, now).held, 'MERCHANT_MISMATCH');

 let cappedCalls = 0;
 const cappedAudit = await runCouponJob({...auditOptions, maxPages: 2}, {...auditDeps, fetchImpl: async url => {
  cappedCalls++; return auditFetch(url);
 }});
 assert.equal(cappedCalls, 2); assert.equal(cappedAudit.pages_fetched, 2);
 assert.equal(cappedAudit.status, 'HELD'); assert.equal(cappedAudit.stop, 'MAX_PAGES_REACHED');
 assert.equal(cappedAudit.complete, false); assert.equal(cappedAudit.reason, 'COUPON_FETCH_INCOMPLETE');
 assert.equal(cappedAudit.writes, 0); assert.equal(cappedAudit.merchants.lazada.codes, 25);

 const auditHttp = await runCouponJob(auditOptions, {...auditDeps, fetchImpl: async url => {
  if (new URL(url).searchParams.get('page') === '1') return page(inventoryRows.slice(0, 50), 104);
  return {status: 503, headers: new Headers({'content-type': 'application/json'}), text: () => assert.fail('Do not read an HTTP error body')};
 }});
 assert.equal(auditHttp.status, 'HELD'); assert.equal(auditHttp.reason, 'API_HTTP_OR_CONTENT_TYPE');
 assert.equal(auditHttp.pages_fetched, 1); assert.equal(auditHttp.page, 2); assert.equal(auditHttp.writes, 0);
 assert.equal(auditHttp.complete, false);
 const auditError = await runCouponJob(auditOptions, {...auditDeps, fetchImpl: async () => { throw Error('secret-token-abc'); }});
 assert.equal(auditError.reason, 'COUPON_JOB_FAILED'); assert.ok(!JSON.stringify(auditError).includes('secret-token-abc'));
 const auditRepeat = await runCouponJob(auditOptions, {...auditDeps, fetchImpl: async () => page(inventoryRows.slice(0, 50), 104)});
 assert.equal(auditRepeat.stop, 'REPEATED_PAGE'); assert.equal(auditRepeat.status, 'HELD'); assert.equal(auditRepeat.writes, 0);
 const auditGap = await runCouponJob(auditOptions, {...auditDeps, fetchImpl: async () => page([inventoryRows[0]], 104)});
 assert.equal(auditGap.status, 'HELD'); assert.equal(auditGap.complete, false);
 const auditEmpty = await runCouponJob(auditOptions, {...auditDeps, fetchImpl: async () => page([], 0)});
 assert.equal(auditEmpty.status, 'DRY_RUN'); assert.deepEqual(auditEmpty.merchants, {});
 const auditExecute = await runCouponJob({...auditOptions, execute: true}, {...auditDeps, fetchImpl: () => assert.fail('Reject execute before fetching')});
 assert.equal(auditExecute.reason, 'ARGUMENTS_INVALID'); assert.equal(auditExecute.writes, 0);
 assert.deepEqual(argumentsFor(['--audit-merchants', '--max-pages', '2']), {auditMerchants: true, maxPages: 2});
 assert.equal(argumentsFor(['--audit-merchants', '--dry-run']).execute, false);
 for (const args of [
  ['--audit-merchants', '--execute'], ['--execute', '--audit-merchants'], ['--audit-merchants', '--audit-merchants'],
  ['--audit-merchants', '--merchant-id', DEFAULT_MERCHANT_ID], ['--audit-merchants', '--previous-rows', '1'],
  ...['0', '141', '1.5', 'NaN'].map(n => ['--audit-merchants', '--max-pages', n]),
  ['--publisher-id', PUBLISHER_ID, '--max-pages', '2']
 ]) assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);

 // Retry the same page, then continue; even the second retry can recover.
 for (const repeats of [1, 2]) {
  const requested = [];
  let attempts = 0;
  waits.length = 0;
  const recovered = await job(async url => {
   const n = Number(new URL(url).searchParams.get('page')); requested.push(n);
   if (n === 1 || (n === 2 && attempts++ < repeats)) return page(rowsFrom(1), 101);
   return page(n === 2 ? rowsFrom(51) : rowsFrom(101, 1), 101);
  });
  assert.equal(recovered.status, 'DRY_RUN'); assert.equal(recovered.records, 101);
  assert.deepEqual(requested, [1, ...Array(repeats + 1).fill(2), 3], 'retry the failing page without skipping it');
  assert.deepEqual(waits, Array(repeats).fill(250), 'short wait before each retry');
 }

 let repeatCalls = 0;
 waits.length = 0;
 const repeating = async () => {
  repeatCalls++;
  // The same ids in a different order are still the same page.
  return page(repeatCalls % 2 ? rowsFrom(1) : rowsFrom(1).reverse(), 1000);
 };
 const repeatResult = await fetchPages(repeating);
 assert.equal(repeatResult.stop, 'REPEATED_PAGE'); assert.equal(repeatCalls, 4, 'initial page, repeated page, then at most two retries');
 assert.equal(repeatResult.page, 2); assert.equal(repeatResult.pages_fetched, 1);
 assert.deepEqual(waits, [250, 250]);
 const repeatHeld = await job(repeating, {execute: true});
 assert.equal(repeatHeld.status, 'HELD'); assert.equal(repeatHeld.reason, 'COUPON_FETCH_INCOMPLETE');
 assert.equal(repeatHeld.stop, 'REPEATED_PAGE'); assert.equal(repeatHeld.page, 2);
 assert.equal(repeatHeld.pages_fetched, 1); assert.equal(repeatHeld.unique_rows, 50); assert.equal(repeatHeld.provider_count, 1000);
 assert.ok(!JSON.stringify(repeatHeld).includes('secret-token-abc'));

 // A moving source overlaps page boundaries. page * 50 is not a count of ids.
 const overlap = async url => {
  const n = Number(new URL(url).searchParams.get('page'));
  return page(n === 1 ? rowsFrom(1) : n === 2 ? rowsFrom(50) : rowsFrom(100, 1), 100);
 };
 const overlapPages = await fetchPages(overlap);
 assert.equal(overlapPages.page, 3, 'must fetch past the positional provider count to recover the missing id');
 assert.equal(overlapPages.unique_rows, 100);
 const overlapJob = await job(overlap);
 assert.equal(overlapJob.status, 'DRY_RUN'); assert.equal(overlapJob.records, 100);
 assert.equal(overlapJob.duplicates, 1, 'merge by id before publishing');

 // Duplicate rows cannot mask a gap; the 2% boundary is inclusive.
 const incomplete = await job(async url => {
  const n = Number(new URL(url).searchParams.get('page'));
  return page(n === 1 ? rowsFrom(1) : n === 2 ? rowsFrom(50) : rowsFrom(1, 47), 102);
 }, {execute: true});
 assert.equal(incomplete.status, 'HELD', 'a short page with >2% missing unique ids must hold, despite >100 raw rows');
 assert.equal(incomplete.reason, 'COUPON_FETCH_INCOMPLETE');
 assert.equal(incomplete.stop, 'SHORT_PAGE'); assert.equal(incomplete.page, 3);
 assert.equal(incomplete.unique_rows, 99); assert.equal(incomplete.provider_count, 102);
 for (const unique of [97, 98, 100]) {
  const boundary = await job(async url => {
   const n = Number(new URL(url).searchParams.get('page'));
   return page(n === 1 ? rowsFrom(1) : rowsFrom(51, unique - 50), 100);
  });
  assert.equal(boundary.status, unique < 98 ? 'HELD' : 'DRY_RUN', 'exactly 2% missing may pass, more must hold');
  if (unique < 98) {
   assert.equal(boundary.reason, 'COUPON_FETCH_INCOMPLETE'); assert.equal(boundary.page, 2);
   assert.equal(boundary.stop, 'SHORT_PAGE'); assert.equal(boundary.unique_rows, unique);
  }
 }

 // A known count can prove sufficient coverage even after repeated pages;
 // a gap of at most 2% is acceptable, an unknown or larger gap is not.
 for (const unique of [97, 98]) {
  const repeatedEnd = await job(async url => {
   const n = Number(new URL(url).searchParams.get('page'));
   return page(n === 1 ? rowsFrom(1) : rowsFrom(unique - 49), 100);
  });
  assert.equal(repeatedEnd.status, unique < 98 ? 'HELD' : 'DRY_RUN');
  if (unique < 98) {
   assert.equal(repeatedEnd.stop, 'REPEATED_PAGE'); assert.equal(repeatedEnd.page, 3);
   assert.equal(repeatedEnd.pages_fetched, 2); assert.equal(repeatedEnd.unique_rows, unique);
  } else assert.equal(repeatedEnd.records, unique);
 }

 // Count changes must not conceal the earlier larger inventory.
 const changedCount = await job(async url => Number(new URL(url).searchParams.get('page')) === 1 ? page(rowsFrom(1), 100) : page(rowsFrom(51, 47), 97));
 assert.equal(changedCount.status, 'HELD'); assert.equal(changedCount.provider_count, 100);

 const cap = await job(async url => {
  const n = Number(new URL(url).searchParams.get('page'));
  return page(rowsFrom((n - 1) * 50 + 1), 8000);
 });
 assert.equal(cap.status, 'HELD'); assert.equal(cap.stop, 'MAX_PAGES_REACHED');
 assert.equal(cap.page, 140); assert.equal(cap.pages_fetched, 140); assert.equal(cap.unique_rows, 7000);

 const transportHeld = await job(async url => {
  if (new URL(url).searchParams.get('page') === '1') return page(rowsFrom(1), 100);
  throw Error('transport echoed secret-token-abc');
 });
 assert.equal(transportHeld.status, 'HELD'); assert.equal(transportHeld.reason, 'COUPON_JOB_FAILED');
 assert.equal(transportHeld.stop, 'FETCH_FAILED'); assert.equal(transportHeld.page, 2);
 assert.equal(transportHeld.pages_fetched, 1); assert.ok(!JSON.stringify(transportHeld).includes('secret-token-abc'));

 // --- runCouponJob end-to-end: dry-run, publish, held fuse, D1 round trip ---
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
 const sqlite = new DatabaseSync(':memory:'); sqlite.exec(schema);
 const credential = randomUUID();
 const transport = async (url, request) => {
  assert.equal(new URL(url).origin, 'https://api.cloudflare.com');
  assert.equal(request.headers.Authorization, 'Bearer ' + credential);
  const {sql, params} = JSON.parse(request.body);
  const statement = sqlite.prepare(sql);
  const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
  return {status: 200, async json() { return {success: true, result: [result]}; }};
 };
 const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: randomUUID(), CLOUDFLARE_API_TOKEN_V3: credential};
 const base = {publisherId: PUBLISHER_ID, pagesOverride: [{rows: [row({id: '1'}), row({id: '2', end_time: '2026/10/25 00:00'})], evidence: evidence()}], previousRows: 2, minFirstRun: 1};
 const count = table => sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;

 const dry = await runCouponJob(base, {now: () => now, env, fetchImpl: transport});
 assert.equal(dry.status, 'DRY_RUN'); assert.equal(count('coupon_feed_shopee'), 0, 'dry-run never writes D1');

 const published = await runCouponJob({...base, execute: true}, {now: () => now, env, fetchImpl: transport});
 assert.equal(published.status, 'PUBLISHED');
 assert.equal(count('coupon_feed_shopee'), 1);
 assert.equal(count('coupon_feed_runs'), 1);
 assert.equal(count('coupon_feed_stage'), 0, 'stage clears after the atomic publish');
 const stored = sqlite.prepare('SELECT * FROM coupon_feed_shopee WHERE id = ?').get('1');
 assert.equal(stored.code, 'SHOPEE50K'); assert.equal(stored.minimum_spend, 200000);
 assert.ok(!JSON.stringify(published).includes(credential));

 // A run with far fewer coupons than the stored baseline is held, not published.
 sqlite.prepare('UPDATE coupon_feed_runs SET total_rows = 100 WHERE run_id = (SELECT run_id FROM coupon_feed_runs ORDER BY rowid DESC LIMIT 1)').run();
 // An external database edit invalidates the matching local cache.
 await rm(cachePaths.get(transport), {recursive: true, force: true});
 const thin = await runCouponJob({...base, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: transport});
 assert.equal(thin.status, 'HELD'); assert.equal(thin.reason, 'COUPON_ROWS_BELOW_HALF');
 assert.equal(count('coupon_feed_shopee'), 1, 'held run never rotates out the previous current set');

 // Missing publisher id / no coupons at all both fail closed without touching D1.
 const noPublisher = await runCouponJob({...base, publisherId: undefined}, {now: () => now, env, fetchImpl: transport});
 assert.equal(noPublisher.status, 'HELD'); assert.equal(noPublisher.reason, 'PUBLISHER_ID_REQUIRED');

 // --- argumentsFor ---
 assert.equal(argumentsFor(['--publisher-id', PUBLISHER_ID]).execute, undefined);
 assert.equal(argumentsFor(['--publisher-id', PUBLISHER_ID, '--execute']).execute, true);
 assert.equal(argumentsFor(['--publisher-id', PUBLISHER_ID, '--dry-run']).execute, false);
 for (const args of [[], ['--execute'], ['--publisher-id', PUBLISHER_ID, '--execute', '--dry-run'], ['--publisher-id', PUBLISHER_ID, '--previous-rows', '0'], ['--publisher-id', PUBLISHER_ID, '--unknown']]) {
  assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 }

 // --- Regression: clock order (Cố vấn's lượt trước, 8f1a3a2). get() stamps
 // observed_at AFTER the response is read, while requested_at is stamped at job
 // start: with a real advancing clock, observed_at lands strictly after
 // requested_at. On 8f1a3a2 the CHECK required observed_at <= requested_at and
 // every --execute run with a real clock died as D1_REQUEST_FAILED (confirmed
 // FAILING there by running this exact scenario against that commit in a
 // worktree before this fix). schema.sql now requires requested_at/observed_at
 // <= received_at instead.
 {
  const clockSqlite = new DatabaseSync(':memory:'); clockSqlite.exec(schema);
  const clockTransport = async (url, request) => {
   const {sql, params} = JSON.parse(request.body);
   const statement = clockSqlite.prepare(sql);
   const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
   return {status: 200, async json() { return {success: true, result: [result]}; }};
  };
  let tick = now;
  const advancing = () => (tick += 1000); // every now() call moves the clock forward, like a real one
  const tokenDir = await mkdtemp(new URL('../.tmp-coupon-feed-clock-', import.meta.url));
  const envFile = tokenDir + '/env.collector';
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=secret\n');
  const onePage = {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: [row({id: '1'})], count: 1}}); }};
  // One fetchImpl serves both the AccessTrade GET (via accesstrade.js get()) and the D1 POST (via d1Client): route by host.
  const clockFetch = async (url, request) => new URL(url).hostname === 'api.accesstrade.vn' ? onePage : clockTransport(url, request);
  const r = await runCouponJob({publisherId: PUBLISHER_ID, envFile, execute: true, previousRows: 1, minFirstRun: 1}, {now: advancing, env, fetchImpl: clockFetch});
  assert.equal(r.status, 'PUBLISHED', 'a real advancing clock must not die on the observed_at/requested_at ordering: ' + JSON.stringify(r));
  assert.equal(clockSqlite.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 1);
  clockSqlite.close();
  await rm(tokenDir, {recursive: true, force: true});
 }

 // --- Regression: selected_rows fuse (8f1a3a2 had none). A run that keeps the
 // same raw row count but loses almost every coupon to a parsing fault must be
 // held, not silently shrink the published set. On 8f1a3a2 this second run
 // PUBLISHED with 1 record and wiped the 10 good ones down to 1 (confirmed
 // FAILING there the same way, in the worktree).
 {
  const selSqlite = new DatabaseSync(':memory:'); selSqlite.exec(schema);
  const selTransport = async (url, request) => {
   const {sql, params} = JSON.parse(request.body);
   const statement = selSqlite.prepare(sql);
   const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
   return {status: 200, async json() { return {success: true, result: [result]}; }};
  };
  const goodPages = [{rows: Array.from({length: 10}, (_, i) => row({id: 'g' + i})), evidence: evidence()}];
  const setup = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: goodPages, execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: selTransport});
  assert.equal(setup.status, 'PUBLISHED'); assert.equal(selSqlite.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 10);
  const brokenPages = [{rows: [row({id: 'g0'}), ...Array.from({length: 9}, (_, i) => row({id: 'b' + i, coupons: []}))], evidence: evidence()}];
  const broken = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: brokenPages, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: selTransport});
  assert.equal(broken.status, 'HELD'); assert.equal(broken.reason, 'COUPON_SELECTED_ROWS_BELOW_HALF');
  assert.equal(selSqlite.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 10, 'the good 10 must survive a held run');
  selSqlite.close();
 }

 // --- Regression: incomplete pagination (8f1a3a2 ignored the stop reason).
 // Without a provider count, REPEATED_PAGE/MAX_PAGES_REACHED still have an
 // unknown remainder and must hold rather than publish an incomplete set.
 {
  const stopSqlite = new DatabaseSync(':memory:'); stopSqlite.exec(schema);
  const stopTransport = async (url, request) => {
   const {sql, params} = JSON.parse(request.body);
   const statement = stopSqlite.prepare(sql);
   const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
   return {status: 200, async json() { return {success: true, result: [result]}; }};
  };
  for (const stop of ['REPEATED_PAGE', 'MAX_PAGES_REACHED']) {
   const held = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: {pages: [{rows: [row({id: '1'})], evidence: evidence()}], stop}, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: stopTransport});
   assert.equal(held.status, 'HELD', stop + ' must never publish'); assert.equal(held.reason, 'COUPON_FETCH_INCOMPLETE');
    assert.equal(held.stop, stop); assert.equal(held.page, 1); assert.equal(held.pages_fetched, 1);
  }
  assert.equal(stopSqlite.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 0);
  for (const stop of ['SHORT_PAGE', 'PROVIDER_COUNT_REACHED']) {
   const ok = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: {pages: [{rows: [row({id: stop})], evidence: evidence()}], stop}, execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: stopTransport});
   assert.equal(ok.status, 'PUBLISHED', stop + ' is a genuine finish and may publish');
  }
  stopSqlite.close();
 }

 // --- Argon P1-3: MAX of the last 7 runs, not just the last one; first-run floor ---
 {
  const maxSqlite = new DatabaseSync(':memory:'); maxSqlite.exec(schema);
  const maxTransport = async (url, request) => {
   const {sql, params} = JSON.parse(request.body);
   const statement = maxSqlite.prepare(sql);
   const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
   return {status: 200, async json() { return {success: true, result: [result]}; }};
  };
  const pagesOf = n => [{rows: Array.from({length: n}, (_, i) => row({id: 'm' + n + '-' + i})), evidence: evidence()}];
  const r1 = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: pagesOf(100), execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: maxTransport});
  assert.equal(r1.status, 'PUBLISHED');
  const r2 = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: pagesOf(51), execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: maxTransport});
  assert.equal(r2.status, 'PUBLISHED', 'just over half of the last run (100->51) is allowed on its own');
  // 26 is just over half of 51 (the immediately prior run) but far under half
  // of 100 (the max of the last 7): comparing only to the last run would miss this.
  const r3 = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: pagesOf(26), execute: true, previousRows: 1, minFirstRun: 1}, {now: () => now, env, fetchImpl: maxTransport});
  assert.equal(r3.status, 'HELD'); assert.match(r3.reason, /^COUPON_(ROWS_BELOW_HALF|SELECTED_ROWS_BELOW_HALF)$/, 'a creeping decline across runs must trip against the historical max (100), not just the last run (51)');
  maxSqlite.close();
 }
 {
  const firstSqlite = new DatabaseSync(':memory:'); firstSqlite.exec(schema);
  const firstTransport = async (url, request) => {
   const {sql, params} = JSON.parse(request.body);
   const statement = firstSqlite.prepare(sql);
   const result = statement.columns().length ? {success: true, results: statement.all(...params)} : {success: true, results: [], meta: statement.run(...params)};
   return {status: 200, async json() { return {success: true, result: [result]}; }};
  };
  const small = [{rows: [row({id: 'f1'})], evidence: evidence()}];
  const tooSmall = await runCouponJob({publisherId: PUBLISHER_ID, pagesOverride: small, execute: true, previousRows: 1}, {now: () => now, env, fetchImpl: firstTransport});
  assert.equal(tooSmall.status, 'HELD'); assert.equal(tooSmall.reason, 'COUPON_FIRST_RUN_TOO_SMALL', 'a run with nothing to compare against still needs a minimum absolute size');
  assert.equal(firstSqlite.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 0);
  firstSqlite.close();
 }

 sqlite.close();
 await rm(dir, {recursive: true, force: true});
 console.log('PASS: Shopee coupon job — normal/expired/missing-code/duplicate rows, pagination stop conditions, fuse, atomic publish/rollback, token file never printed, no real network.');
}
