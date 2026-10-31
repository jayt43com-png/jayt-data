import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {argumentsFor, collectShopItems, parseShopItem, runShopItemsJob} from '../scripts/shopee-shop-items-job.mjs';

const NOW = Date.parse('2026-11-01T03:00:00Z'), observed = new Date(NOW).toISOString();
const shops = new Set(['778899']);
// Synthetic fixtures use the real Shopee field semantics from the brief.
function row(id = '1', overrides = {}) {
 const url = 'https://shopee.vn/mon-mau-' + id;
 return {domain: 'shopee.vn', product_id: id, shop_id: 778899, shop_name: 'Shop mẫu',
  name: 'Sạc dự phòng mẫu', price: 150000, discount: 0, discount_rate: 1, cate: '',
  image: 'https://cf.shopee.vn/mau-' + id + '.jpg', url,
  aff_link: 'https://go.isclix.com/deep_link/123abc?url=' + encodeURIComponent(url),
  update_time: '01-11-2026T09:00:00', ...overrides};
}
function page(rows, n = 1, time = observed) {
 return {page: n, rows, evidence: {endpoint: 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=' + n, observed_at: time}};
}
const feed = (rows, n = 1, stop = 'SHORT_PAGE') => ({pages: [page(rows, n)], stop});
const response = (rows, count) => ({status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return JSON.stringify({success: true, data: {data: rows, count}}); }});

export async function testShopeeShopItems() {
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
 const databases = [];
 function setup() {
  const db = new DatabaseSync(':memory:'); db.exec(schema); databases.push(db);
  const coupon = (id, shop, extra = {}) => {
   const c = {id, shop, merchant: 'shopee', scope: 'shop', code: 'MA-MAU', observed,
    expires: '2026-11-02T03:00:00.000Z', known: 1, ...extra};
   db.prepare(`INSERT INTO coupon_feed_shopee (id, code, merchant, title, scope, shop_id, observed_at, expires_at, expiry_known, run_id)
    VALUES (?, ?, ?, 'Mã mẫu', ?, ?, ?, ?, ?, 'fixture')`).run(c.id, c.code, c.merchant, c.scope, c.shop, c.observed, c.expires, c.known);
  };
  coupon('valid', '778899'); coupon('duplicate-shop', '778899');
  coupon('expired', '111', {expires: '2026-10-31T00:00:00.000Z'});
  coupon('platform', '222', {scope: 'toan_san'});
  coupon('no-code', '333', {code: ' '});
  coupon('stale', '444', {observed: '2026-10-20T00:00:00.000Z'});
  coupon('other', '555', {merchant: 'tikivn'});
  const queries = [];
  const query = async (sql, params = []) => {
   queries.push(sql);
   const s = db.prepare(sql);
   return s.columns().length ? {results: s.all(...params)} : {results: [], meta: s.run(...params)};
  };
  return {db, query, queries, coupon};
 }
 const count = (db, table) => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
 const run = (s, options = {}, deps = {}) => runShopItemsJob(options, {query: s.query, now: () => NOW, ...deps});
 let dir;
 try {
  const parsed = parseShopItem(row(), shops, observed, NOW).record;
  assert.equal(parsed.price_vnd, 150000, 'price is the selling price even with discount=0/rate=1');
  assert.equal(parsed.shop_id, '778899'); assert.equal(parsed.affiliate_url, row().aff_link);
  assert.equal(parsed.source_updated_at, '2026-11-01T02:00:00.000Z');
  assert.ok(!('listing_price_vnd' in parsed) && !('discount_rate' in parsed), 'no invented saving');
  for (const [patch, reason] of [
   [{shop_id: 999}, 'SHOP_NOT_TARGETED'], [{shop_id: Number.MAX_SAFE_INTEGER + 1}, 'SHOP_NOT_TARGETED'],
   [{domain: 'lazada.vn'}, 'DOMAIN_MISMATCH'], [{product_id: ''}, 'PRODUCT_ID_INVALID'],
   [{price: 0}, 'PRICE_INVALID'], [{price: true}, 'PRICE_INVALID'], [{price: '1e5'}, 'PRICE_INVALID'],
   [{name: '<b></b>'}, 'NAME_REQUIRED'], [{shop_name: ''}, 'NAME_REQUIRED'],
   [{image: 'http://cf.shopee.vn/x'}, 'IMAGE_INVALID'], [{url: 'https://lazada.vn/x'}, 'SOURCE_URL_INVALID'],
   [{aff_link: row().aff_link.replace('/123abc?', '/123abc/456?')}, 'AFFILIATE_LINK_INVALID'],
   [{aff_link: row().aff_link + '&url=https://shopee.vn/x'}, 'AFFILIATE_LINK_INVALID'],
   [{aff_link: row().aff_link + '&token=x'}, 'AFFILIATE_LINK_INVALID'],
   [{aff_link: row().aff_link.replace('go.isclix.com', 'go.isclix.com.evil.test')}, 'AFFILIATE_LINK_INVALID'],
   [{aff_link: 'https://go.isclix.com/deep_link/123abc?url=' + encodeURIComponent('https://shopee.vn/another')}, 'AFFILIATE_DESTINATION_MISMATCH'],
   [{update_time: '28-10-2026T09:59:59'}, 'SOURCE_STALE'],
   [{update_time: '01-11-2026T11:00:00'}, 'SOURCE_UPDATED_AT_FUTURE'],
   [{update_time: '31-02-2026'}, 'SOURCE_UPDATED_AT_INVALID'],
   [{update_time: '31-10-2026T24:00:00'}, 'SOURCE_UPDATED_AT_INVALID']
  ]) assert.equal(parseShopItem(row('1', patch), shops, observed, NOW).held, reason);
  assert.ok(parseShopItem(row('1', {update_time: '29-10-2026T10:00:00'}), shops, observed, NOW).record, 'exactly 3 days is allowed');
  const collected = collectShopItems([page([row(), row(), row('other', {shop_id: 999}), row('bad', {price: -1})])], {shops, now: NOW});
  assert.equal(collected.records.length, 1); assert.equal(collected.duplicates, 1);
  assert.equal(collected.total_rows, 4); assert.equal(collected.matched_rows, 3); assert.equal(collected.held.length, 1);
  assert.throws(() => collectShopItems([page([row()], 1, '2030-01-01T00:00:00Z')], {shops, now: NOW}), /EVIDENCE_INVALID/);

  const s = setup();
  const options = {pagesOverride: feed([row(), ...['111', '222', '333', '444', '555'].map(id => row(id, {shop_id: id}))])};
  const dry = await run(s, options);
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.records, 1); assert.equal(dry.shops, 1); assert.equal(dry.writes, 0);
  assert.equal(count(s.db, 'shopee_shop_items'), 0); assert.ok(s.queries.every(sql => sql.startsWith('SELECT')));
  const published = await run(s, {...options, execute: true});
  assert.equal(published.status, 'PUBLISHED', JSON.stringify(published));
  const stored = s.db.prepare('SELECT * FROM shopee_shop_items').get();
  assert.equal(stored.price_vnd, 150000); assert.equal(stored.image, row().image);
  assert.equal(stored.affiliate_url, row().aff_link); assert.equal(stored.source_url, row().url);
  assert.equal(count(s.db, 'shopee_shop_items_stage'), 0);
  assert.equal((await run(s, {execute: true, pagesOverride: feed([row()], 1, 'REPEATED_PAGE')})).reason, 'SHOP_ITEMS_FETCH_INCOMPLETE');
  assert.equal((await run(s, {execute: true, pagesOverride: feed([row('bad', {update_time: '20-10-2026'})])})).reason, 'SHOP_ITEMS_NO_SELECTION');
  assert.equal(count(s.db, 'shopee_shop_items_runs'), 1, 'HELD preserves items and cursor');

  // Automatic rotation, sparse slices, and return to page 1 at provider end.
  const rotation = setup();
  const unrelated = Array.from({length: 50}, (_, i) => row('outside-' + i, {shop_id: 999}));
  const first = await run(rotation, {execute: true, maxPages: 1, pagesOverride: feed(unrelated, 1, 'PAGE_CAP_REACHED')});
  assert.equal(first.status, 'PUBLISHED'); assert.equal(first.records, 0); assert.equal(first.next_page, 2);
  const second = await run(rotation, {execute: true, maxPages: 1, pagesOverride: feed([row('second')], 2)});
  assert.equal(second.status, 'PUBLISHED'); assert.equal(second.start_page, 2); assert.equal(second.next_page, 1);
  const third = await run(rotation, {execute: true, maxPages: 1, pagesOverride: feed([row('third'), ...unrelated.slice(1)], 1, 'PAGE_CAP_REACHED')});
  assert.equal(third.status, 'PUBLISHED'); assert.equal(count(rotation.db, 'shopee_shop_items'), 2, 'unseen slice survives');

  // Same raw count, progressively fewer selected rows: MAX of last 7 wins.
  const fuse = setup();
  const selection = n => Array.from({length: 10}, (_, i) => row('f' + i, i < n ? {} : {price: 0}));
  for (const n of [10, 6]) assert.equal((await run(fuse, {execute: true, pagesOverride: feed(selection(n))})).status, 'PUBLISHED');
  const thin = await run(fuse, {execute: true, pagesOverride: feed(selection(3))});
  assert.equal(thin.status, 'HELD'); assert.equal(thin.reason, 'SHOP_ITEMS_SELECTED_ROWS_BELOW_HALF');
  assert.equal(count(fuse.db, 'shopee_shop_items'), 10);
  assert.equal(count(fuse.db, 'shopee_shop_items_runs'), 2);
  assert.equal((await run(fuse, {execute: true, pagesOverride: feed([row()])})).reason, 'SHOP_ITEMS_ROWS_BELOW_HALF');

  // Trigger rechecks the fuse even if the JS preflight is bypassed.
  const item = parseShopItem(row('trigger'), shops, observed, NOW).record;
  fuse.db.prepare('INSERT INTO shopee_shop_items_stage VALUES (?, 0, ?)').run('trigger-run', JSON.stringify([item]));
  const parent = fuse.db.prepare('SELECT run_id FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1').get().run_id;
  assert.throws(() => fuse.db.prepare(`INSERT INTO shopee_shop_items_runs VALUES (?, ?, ?, ?, ?, ?, 1, 20, 1, 10, 10, 1, 1)`)
   .run('trigger-run', parent, observed, observed, observed, observed), /SHOP_ITEMS_SELECTED_ROWS_BELOW_HALF/);
  assert.equal(count(fuse.db, 'shopee_shop_items'), 10);

  // A staging failure or failure during final publish never changes live rows.
  const failure = setup();
  assert.equal((await run(failure, {execute: true, pagesOverride: feed([row('old')])})).status, 'PUBLISHED');
  const failed = await run(failure, {execute: true, pagesOverride: feed([row('new')])}, {query: async (sql, params) => {
   if (sql.startsWith('INSERT INTO shopee_shop_items_stage')) throw Error('secret transport body');
   return failure.query(sql, params);
  }});
  assert.equal(failed.status, 'HELD'); assert.ok(!JSON.stringify(failed).includes('secret'));
  failure.db.exec("CREATE TRIGGER simulate_publish_failure BEFORE UPDATE ON shopee_shop_items BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
  assert.equal((await run(failure, {execute: true, pagesOverride: feed([row('new'), row('old', {price: 160000})])})).status, 'HELD');
  assert.equal(count(failure.db, 'shopee_shop_items'), 1, 'new row is rolled back too');
  assert.equal(failure.db.prepare('SELECT price_vnd FROM shopee_shop_items').get().price_vnd, 150000);
  assert.equal(count(failure.db, 'shopee_shop_items_runs'), 1);

  // A competing publication after preflight cannot reuse the old cursor.
  const concurrent = setup();
  const losing = await run(concurrent, {execute: true, pagesOverride: feed([row('loser')])}, {query: async (sql, params) => {
   if (sql.startsWith('INSERT INTO shopee_shop_items_runs')) {
    const winner = await run(concurrent, {execute: true, pagesOverride: feed([row('winner')])});
    assert.equal(winner.status, 'PUBLISHED');
   }
   return concurrent.query(sql, params);
  }});
  assert.equal(losing.status, 'HELD'); assert.equal(count(concurrent.db, 'shopee_shop_items_runs'), 1);
  assert.equal(concurrent.db.prepare('SELECT product_id FROM shopee_shop_items').get().product_id, 'winner');

  // No shop, no API request; expired/unknown expiry and current view use real time.
  const noShop = setup(); noShop.db.exec('DELETE FROM coupon_feed_shopee');
  assert.equal((await run(noShop, {}, {fetchImpl: () => { throw Error('MUST_NOT_FETCH'); }})).reason, 'SHOP_ITEMS_NO_SHOPS');
  const view = setup(), liveNow = new Date().toISOString();
  view.db.prepare('UPDATE coupon_feed_shopee SET observed_at = ?, expires_at = NULL, expiry_known = 0 WHERE id = ?').run(liveNow, 'valid');
  view.db.prepare(`INSERT INTO shopee_shop_items VALUES ('778899', 'live', 'Shop mẫu', 'Món mẫu', 123000, ?, ?, ?, ?, ?, 'fixture')`)
   .run(row().image, row().url, row().aff_link, liveNow, liveNow);
  assert.equal(count(view.db, 'current_shopee_shop_items'), 1);
  view.db.exec("UPDATE shopee_shop_items SET source_updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-4 days')");
  assert.equal(count(view.db, 'current_shopee_shop_items'), 0, 'stale items cannot be read even without a new job');
  view.db.prepare('UPDATE shopee_shop_items SET source_updated_at = ?').run(liveNow);
  view.db.exec("UPDATE coupon_feed_shopee SET expires_at = '2000-01-01T00:00:00.000Z', expiry_known = 1");
  assert.equal(count(view.db, 'current_shopee_shop_items'), 0, 'no active coupon means no eligible item');

  // Actual GET/D1 code paths with a moving clock; all transport is mocked.
  dir = await mkdtemp(new URL('../.tmp-shopee-shop-items-', import.meta.url));
  const credential = randomUUID(), envFile = dir + '/collector.env';
  await writeFile(envFile, ['ACCESSTRADE', 'API', 'TOKEN'].join('_') + '=' + credential + '\n');
  const clock = setup(); let tick = NOW, calls = 0;
  const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: randomUUID(), CLOUDFLARE_API_TOKEN_V3: credential};
  const transport = async (url, request) => {
   if (new URL(url).hostname === 'api.accesstrade.vn') {
    calls++; assert.equal(request.headers.Authorization, 'token ' + credential);
    assert.equal(request.redirect, 'manual'); return response([row('clock')], 1);
   }
   assert.equal(new URL(url).origin, 'https://api.cloudflare.com');
   assert.equal(request.headers.Authorization, 'Bearer ' + credential);
   const {sql, params} = JSON.parse(request.body);
   return {status: 200, async json() { return {success: true, result: [{success: true, ...await clock.query(sql, params)}]}; }};
  };
  const moving = await runShopItemsJob({execute: true, envFile}, {env, fetchImpl: transport, now: () => (tick += 1000)});
  assert.equal(moving.status, 'PUBLISHED', JSON.stringify(moving)); assert.equal(calls, 1);
  const times = clock.db.prepare('SELECT * FROM shopee_shop_items_runs').get();
  assert.ok(times.requested_at < times.observed_at && times.observed_at <= times.received_at && times.received_at < times.published_at);
  assert.ok(!JSON.stringify(moving).includes(credential));
  for (const status of [403, 500]) {
   const held = await run(clock, {execute: true, envFile}, {fetchImpl: async () => ({status})});
   assert.equal(held.status, 'HELD'); assert.equal(held.reason, status === 403 ? 'DEAL_SOURCE_FORBIDDEN_403' : 'DEAL_SOURCE_HTTP_FAILED');
  }
  const thrown = await run(clock, {envFile}, {fetchImpl: async () => { throw Error(credential); }});
  assert.equal(thrown.status, 'HELD'); assert.ok(!JSON.stringify(thrown).includes(credential));
  const repeated = await run(clock, {envFile, maxPages: 2}, {fetchImpl: async () => response(Array.from({length: 50}, (_, i) => row('repeat' + i)), 1000)});
  assert.equal(repeated.reason, 'SHOP_ITEMS_FETCH_INCOMPLETE');

  const lateError = setup(); let pageCalls = 0;
  const partial = await run(lateError, {execute: true, envFile, maxPages: 2}, {fetchImpl: async () => {
   if (++pageCalls === 2) throw Error(credential);
   return response(Array.from({length: 50}, (_, i) => row('partial-' + i)), 1000);
  }});
  assert.equal(partial.status, 'HELD'); assert.equal(pageCalls, 2);
  assert.equal(count(lateError.db, 'shopee_shop_items_runs'), 0);
  assert.equal(count(lateError.db, 'shopee_shop_items_stage'), 0, 'fetch all pages before staging');
  assert.equal(count(lateError.db, 'shopee_shop_items'), 0);

  const networkRotation = setup(), visited = [];
  const paginated = async url => {
   const n = Number(new URL(url).searchParams.get('page')); visited.push(n);
   return n === 1 ? response(Array.from({length: 50}, (_, i) => row('network-' + i)), 51) : response([row('network-last')], 51);
  };
  assert.equal((await run(networkRotation, {execute: true, envFile, maxPages: 1}, {fetchImpl: paginated})).next_page, 2);
  assert.equal((await run(networkRotation, {execute: true, envFile, maxPages: 1}, {fetchImpl: paginated})).next_page, 1);
  assert.deepEqual(visited, [1, 2]); assert.equal(count(networkRotation.db, 'shopee_shop_items'), 51);

  // A coupon can expire while batches are being written; final SQL rechecks.
  const expiresDuringWrite = setup();
  const expiredMidRun = await run(expiresDuringWrite, {execute: true, pagesOverride: feed([row()])}, {query: async (sql, params) => {
   if (sql.startsWith('INSERT INTO shopee_shop_items_runs')) expiresDuringWrite.db.exec("UPDATE coupon_feed_shopee SET expires_at = '2000-01-01T00:00:00.000Z'");
   return expiresDuringWrite.query(sql, params);
  }});
  assert.equal(expiredMidRun.status, 'HELD'); assert.equal(count(expiresDuringWrite.db, 'shopee_shop_items'), 0);
  assert.equal(count(expiresDuringWrite.db, 'shopee_shop_items_runs'), 0);

  // Offline CLI-equivalent mode needs neither credentials nor D1.
  const feedFile = dir + '/feed.json', shopsFile = dir + '/shops.json';
  await writeFile(feedFile, JSON.stringify(feed([row()]))); await writeFile(shopsFile, JSON.stringify(['778899']));
  assert.equal((await runShopItemsJob({feedFile, shopsFile}, {now: () => NOW, env: {}})).status, 'DRY_RUN');
  assert.equal((await runShopItemsJob({execute: true, feedFile, shopsFile}, {now: () => NOW})).reason, 'SHOP_ITEMS_OFFLINE_EXECUTE_FORBIDDEN');
  assert.equal(argumentsFor([]).execute, undefined); assert.equal(argumentsFor(['--dry-run']).execute, false);
  assert.equal(argumentsFor(['--execute']).execute, true);
  assert.equal(argumentsFor(['--start-page', '21', '--max-pages', '2']).startPage, 21);
  for (const args of [['--execute', '--dry-run'], ['--max-pages', '101'], ['--max-pages', '0'], ['--start-page', '-1'], ['--token', 'x'], ['--shops-file', 'x'], ['--execute', '--feed-file', 'x', '--shops-file', 'y']]) assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 } finally {
  for (const db of databases) db.close();
  if (dir) await rm(dir, {recursive: true, force: true});
 }
 console.log('PASS: Shopee shop items — shop matching, true price/deep link, freshness, rotation, selected-row fuse, atomic publish, moving clock, offline/no network.');
}
