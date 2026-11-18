import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {collectCoupons, runCouponJob} from '../scripts/coupon-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse('2026-11-07T10:00:00Z');
const observed_at = new Date(now).toISOString();
const endpoint = 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false';
const campaign = permissions.channels.shopee.campaignId;
const source = 'https://shopee.vn/fixture';
const affiliate = 'https://go.isclix.com/deep_link/' + permissions.publisherId + '/' + campaign + '?url=' + encodeURIComponent(source);
// Synthetic coupons only. Civil format and the captured placeholder come from
// test/coupon-feed.mjs (real feed structure documented there on 31/10).
const row = (id, end_time = '2038/01/18 00:00') => ({id: String(id), merchant: 'shopee', status: 1,
 campaign_id: campaign, link: source, aff_link: affiliate, name: 'Offline fixture', content: 'Offline fixture',
 coupons: [{coupon_code: 'FIXTURE'}], start_time: '2026/11/06 00:00', end_time});
const unknown = {merchant: 'shopee', affiliate_url: affiliate, source_url: source, observed_at,
 source_endpoint: endpoint, current_feed: true, is_next_day_coupon: false, provider_status: 1,
 expiry_known: false, expires_at: null, end_time: '2038/01/18 00:00'};
const check = patch => guardRecord({...unknown, ...patch}, {now});
const noNetwork = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const job = rows => ({publisherId: permissions.publisherId, previousRows: rows.length,
 pagesOverride: [{rows, evidence: {endpoint, observed_at}}]});

test('expiry parser validates civil and offset dates without relying on host timezone', () => {
 for (const end_time of ['2026/11/10 00:00', '2026/11/10', '2026-11-10T00:00:00Z', '2026-11-10T07:00:00+07:00']) {
  assert.equal(check({end_time}).status, 'AVAILABLE', end_time);
 }
 for (const end_time of ['2042/03/31 00:00', '2031/01/01 00:00', 'not-a-date', '', 1794268800,
  '2026/11/31 00:00', '2027-02-29T00:00:00Z', '2026/11/10 24:00', '2026-11-10T00:00:00']) {
  assert.deepEqual(check({end_time}).reasons, ['SUSPICIOUS_EXPIRY'], String(end_time));
 }
 for (const end_time of ['2026/11/06 00:00', '2026-11-07T10:00:00Z', '2026/11/08 00:00']) {
  assert.deepEqual(check({end_time}).reasons, ['EXPIRED'], end_time);
 }
});

test('only a fresh current-feed Shopee placeholder may stay unknown, never become a claimed expiry', () => {
 assert.equal(check({}).status, 'AVAILABLE');
 assert.equal(check({end_time: undefined, provider_end_time: unknown.end_time}).status, 'AVAILABLE');
 for (const patch of [{expiry_known: true}, {expiry_known: undefined}, {expires_at: '2038-01-18T00:00:00Z'},
  {expiresAt: '2038-01-18T00:00:00Z'}, {source_endpoint: undefined}, {source_endpoint: endpoint.replace('false', 'true')},
  {source_endpoint: endpoint.replace('/coupon?', '/other?')}, {current_feed: false}, {provider_status: 0},
  {is_next_day_coupon: true}, {observed_at: '2026-11-05T10:00:00Z'}, {observed_at: '2026-11-07T10:00:01Z'},
  {end_time: '2038/01/19 00:00'}]) {
  assert.ok(check(patch).reasons.includes('SUSPICIOUS_EXPIRY'), JSON.stringify(patch));
 }
 for (const [patch, reason] of [[{affiliate_url: source}, 'UNWRAPPED_AFF_LINK'],
  [{rating: 4.9}, 'UNSOURCED_RATING'], [{countdownSeconds: 60}, 'UNSOURCED_COUNTDOWN'],
  [{listingPrice: 100, salePrice: 100, discountRate: 20}, 'FAKE_DISCOUNT_STRIPPED']]) {
  assert.deepEqual(check(patch).reasons, [reason]);
 }
});

async function publish(rows, inspect) {
 const stateDir = await mkdtemp(new URL('../.tmp-coupon-expiry-', import.meta.url));
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
  const query = async (sql, params = []) => {
   const statement = db.prepare(sql);
   return statement.columns().length ? {results: statement.all(...params)} : {results: [], meta: statement.run(...params)};
  };
  const result = await runCouponJob({...job(rows), execute: true}, {now: () => now, env: {}, query, stateDir, fetchImpl: noNetwork});
  await inspect(result, db, {now: () => now, env: {}, query, stateDir, fetchImpl: noNetwork});
 } finally { db.close(); await rm(stateDir, {recursive: true, force: true}); }
}

test('5000 captured-shape placeholder coupons publish in local SQLite with unknown expiry intact', async () => {
 await publish(Array.from({length: 5000}, (_, index) => row(index)), (result, db) => {
  assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, 5000); assert.equal(result.held, 0);
  assert.equal(result.guard.checked, 5000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee WHERE expiry_known = 0 AND expires_at IS NULL').get().n, 5000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee WHERE affiliate_url != ?').get(affiliate).n, 0);
 });
});

test('mixed 5000-row feed publishes all 4900 valid coupons and excludes 100 invalid rows', async () => {
 const rows = Array.from({length: 4900}, (_, index) => row(index, index < 4700 ? unknown.end_time : '2026/11/10 00:00'));
 for (let index = 0; index < 50; index++) rows.push(row('far-' + index, '2042/03/31 00:00'));
 for (let index = 0; index < 25; index++) rows.push(row('past-' + index, '2026/11/07 00:00'));
 for (let index = 0; index < 25; index++) rows.push(row('bad-' + index, 'not-a-date'));
 const parsed = collectCoupons(job(rows).pagesOverride, {publisherId: permissions.publisherId, previousRows: 5000, now});
 assert.equal(parsed.held.filter(item => item.reason === 'EXPIRED').length, 25);
 assert.equal(parsed.held.filter(item => item.reason === 'TIME_WINDOW_UNRESOLVED').length, 25);
 await publish(rows, (result, db) => {
  assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, 4900); assert.equal(result.held, 100);
  assert.equal(result.guard.removed, 50);
  assert.equal(result.guard.status, 'AVAILABLE');
  // The publication guard is rechecked after filtering; rejected-row diagnostics stay available.
  assert.deepEqual(result.guard.held.map(({id, status, reasons, details}) => ({id, status, reasons, details})),
   rows.filter(item => item.end_time === '2042/03/31 00:00').map(({id}) => ({id, status: 'HELD',
    reasons: ['SUSPICIOUS_EXPIRY'], details: [{code: 'SUSPICIOUS_EXPIRY', field: 'end_time'}]})));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 4900);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM coupon_feed_shopee WHERE id GLOB 'far-*' OR id GLOB 'past-*' OR id GLOB 'bad-*'").get().n, 0);
 });
});

test('a rejected row is removed on the next publication; an all-held run preserves the snapshot', async () => {
 const rows = Array.from({length: 1000}, (_, index) => row(index));
 await publish(rows, async (first, db, deps) => {
  assert.equal(first.status, 'PUBLISHED');
  rows[0].end_time = '2042/03/31 00:00';
  const next = await runCouponJob({...job(rows), execute: true}, deps);
  assert.equal(next.status, 'PUBLISHED'); assert.equal(next.records, 999); assert.equal(next.held, 1);
  assert.equal(next.removed_records, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee WHERE id = ?').get('0').n, 0);
  const held = await runCouponJob({...job([rows[0]]), execute: true}, deps);
  assert.equal(held.status, 'HELD'); assert.equal(held.writes, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 999);
 });
});

test('mixed coupon feed still filters affiliate campaign mismatch per record and exposes the reason', async () => {
 const bad = {...row('bad'), campaign_id: '123', aff_link: affiliate.replace('/' + campaign + '?', '/123?')};
 const options = job([row('good'), bad]);
 const deps = {now: () => now, env: {}, fetchImpl: noNetwork, query: noNetwork};
 const result = await runCouponJob(options, deps);
 assert.equal(result.status, 'DRY_RUN'); assert.equal(result.records, 1); assert.equal(result.held, 1);
 assert.equal(result.guard.removed, 1);
 assert.equal(result.guard.status, 'AVAILABLE');
 const allBad = await runCouponJob(job([bad]), deps);
 assert.equal(allBad.status, 'HELD'); assert.equal(allBad.reason, 'AFFILIATE_AND_TRUTH_GUARD'); assert.equal(allBad.writes, 0);
});

// 17/11 Argon SAFE-WITH-CHANGES: date-only 2038 placeholder is accepted ONLY for platform-wide Shopee freeship codes (FSV-<digits>, prior_type 1, shop 0, scope toan_san).
const fsv = {end_time: '2038/01/18', code: 'FSV-395349433270272', prior_type: 1, raw_shop_id: 0, scope: 'toan_san'};
test('FSV date-only 2038 placeholder with every platform-wide condition -> AVAILABLE', () => assert.equal(check(fsv).status, 'AVAILABLE'));
test('FSV date-only placeholder but expiry_known true -> HELD SUSPICIOUS_EXPIRY', () => {
 const r = check({...fsv, expiry_known: true}); assert.equal(r.status, 'HELD'); assert.ok(r.reasons.includes('SUSPICIOUS_EXPIRY'));
});
test('FSV date-only placeholder on another domain -> HELD', () => {
 const r = check({...fsv, merchant: 'lazada'}); assert.equal(r.status, 'HELD');
});
test('FSV date-only placeholder observed more than 48h ago -> HELD SUSPICIOUS_EXPIRY', () => {
 const r = check({...fsv, observed_at: new Date(now - 49 * 3600000).toISOString()}); assert.equal(r.status, 'HELD'); assert.ok(r.reasons.includes('SUSPICIOUS_EXPIRY'));
});
test('shop code with the date-only placeholder -> HELD SUSPICIOUS_EXPIRY', () => {
 for (const change of [{code: 'SHOPCODE1'}, {raw_shop_id: 12345, scope: 'shop'}, {raw_shop_id: undefined}]) {
  const r = check({...fsv, ...change}); assert.equal(r.status, 'HELD'); assert.ok(r.reasons.includes('SUSPICIOUS_EXPIRY'));
 }
});
test('club code MKBMEXMUMCLUB (prior_type 2) with the date-only placeholder -> HELD SUSPICIOUS_EXPIRY', () => {
 const r = check({...fsv, code: 'MKBMEXMUMCLUB', prior_type: 2}); assert.equal(r.status, 'HELD'); assert.ok(r.reasons.includes('SUSPICIOUS_EXPIRY'));
});
test('a real far-future date (2040/01/01) or an explicit expires_at -> still HELD', () => {
 assert.equal(check({...fsv, end_time: '2040/01/01'}).status, 'HELD');
 assert.equal(check({...fsv, expires_at: '2038-01-18T00:00:00Z'}).status, 'HELD');
});