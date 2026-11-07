import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {argumentsFor, collectShopItems, parseShopItem, runShopItemsJob, DEFAULT_MAX_PAGES, MAX_ITEMS_PER_SHOP, SCAN_POLICY} from '../scripts/shopee-shop-items-job.mjs';
import {d1Client} from '../scripts/price-feed-job.mjs';

const NOW = Date.parse('2026-11-01T03:00:00Z'), observed = new Date(NOW).toISOString();
const shops = new Set(['778899']);
// Synthetic fixtures use the real Shopee field semantics from the brief.
function row(id = '1', overrides = {}) {
 const url = 'https://shopee.vn/mon-mau-' + id;
 return {domain: 'shopee.vn', product_id: id, shop_id: 778899, shop_name: 'Shop mẫu',
  name: 'Sạc dự phòng mẫu', price: 150000, discount: 0, discount_rate: 1, cate: '',
  image: 'https://cf.shopee.vn/mau-' + id + '.jpg', url,
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(url),
  update_time: '01-11-2026T09:00:00', ...overrides};
}
// Real datafeed shape: empty shop_id, numeric product URL and source deep link.
// Values are synthetic; catalog placement depends on page, never call order.
function sourceRow(shop, item, overrides = {}) {
 const url = 'https://shopee.vn/product/' + shop + '/' + item;
 return row(String(item), {shop_id: '', url,
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(url), ...overrides});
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
   const c = {id, shop, merchant: 'shopee', title: 'Mã mẫu', scope: 'shop', code: 'MA-MAU', observed,
    expires: '2026-11-02T03:00:00.000Z', known: 1, ...extra};
   db.prepare(`INSERT INTO coupon_feed_shopee (id, code, merchant, title, scope, shop_id, observed_at, expires_at, expiry_known, run_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'fixture')`).run(c.id, c.code, c.merchant, c.title, c.scope, c.shop, c.observed, c.expires, c.known);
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
   for (const shop_id of [778899, '778899', ' 778899 ']) assert.equal(parseShopItem(row('typed', {shop_id}), shops, observed, NOW).record.shop_id, '778899', 'source number/string IDs match the normalized target');
   for (const shop_id of ['', null, undefined]) assert.equal(parseShopItem(sourceRow('778899', 123, {shop_id}), shops, observed, NOW).record.shop_id, '778899', 'missing source ID is recovered from its product URL');
   const sourceStats = collectShopItems([page([sourceRow('778899', 1), sourceRow('778899', 2),
    sourceRow('999', 3), row('missing', {shop_id: ''}), row('direct')])], {shops, now: NOW});
   assert.equal(sourceStats.source_distinct_shops, 2); assert.equal(sourceStats.source_missing_shop_id_rows, 4);
   assert.equal(sourceStats.source_unresolved_shop_id_rows, 1);
   assert.deepEqual(sourceStats.source_top_shops, [{shop_id: '778899', rows: 3}, {shop_id: '999', rows: 1}]);
   const numericTargets = setup();
   const typedTargetRun = await run(numericTargets, {execute: true, pagesOverride: feed([sourceRow('778899', 456)])}, {query: async (sql, params) => {
    const result = await numericTargets.query(sql, params);
    return sql.startsWith('SELECT shop_id,') ? {results: result.results.map(r => ({...r, shop_id: Number(r.shop_id)}))} : result;
   }});
   assert.equal(typedTargetRun.status, 'PUBLISHED'); assert.equal(typedTargetRun.selected_shops, 1, 'numeric target ID matches the string recovered from the source URL');
  assert.equal(parsed.source_updated_at, '2026-11-01T02:00:00.000Z');
  assert.ok(!('listing_price_vnd' in parsed) && !('discount_rate' in parsed), 'no invented saving');
  for (const [patch, reason] of [
   [{shop_id: 999}, 'SHOP_NOT_TARGETED'], [{shop_id: Number.MAX_SAFE_INTEGER + 1}, 'SHOP_NOT_TARGETED'],
   [{domain: 'lazada.vn'}, 'DOMAIN_MISMATCH'], [{product_id: ''}, 'PRODUCT_ID_INVALID'],
   [{price: 0}, 'PRICE_INVALID'], [{price: true}, 'PRICE_INVALID'], [{price: '1e5'}, 'PRICE_INVALID'],
   [{name: '<b></b>'}, 'NAME_REQUIRED'], [{shop_name: ''}, 'NAME_REQUIRED'],
   [{image: 'http://cf.shopee.vn/x'}, 'IMAGE_INVALID'], [{url: 'https://lazada.vn/x'}, 'SOURCE_URL_INVALID'],
   [{aff_link: row().aff_link.replace('/7056405346456083290?', '/7056405346456083290/456?')}, 'AFFILIATE_LINK_INVALID'],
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
  for (const price of [100000, '100000', 3000000, '3000000']) assert.ok(parseShopItem(row('price', {price}), shops, observed, NOW).record, 'inclusive price bounds');
  for (const price of [99999, 3000001]) assert.equal(parseShopItem(row('price', {price}), shops, observed, NOW).held, 'PRICE_OUT_OF_RANGE');
  for (const term of ['thanh lý', 'XẢ KHO', 'thay thế', 'tương thích', 'hàng loại', 'sticker', 'Hashtag', 'thanh-ly', 'xa kho', 'thanh <b>lý</b>', 'stickers', 'hashtag123', 'tương thích'.normalize('NFD'), 'MỸ PHẨM', 'my-pham', 'mỹ <b>phẩm</b>', 'thực phẩm chức năng', 'thuc pham chuc nang', 'thực phẩm chức năng'.normalize('NFD')]) {
   assert.equal(parseShopItem(row('name', {name: 'Món mẫu ' + term}), shops, observed, NOW).held, 'NAME_EXCLUDED', term);
  }
  assert.equal(parseShopItem(row('long-name', {name: 'Món '.repeat(300) + 'thanh lý'}), shops, observed, NOW).held, 'NAME_EXCLUDED', 'filter the full source name before truncation');
  for (const name of ['Son môi mẫu', 'Kem dưỡng mẫu', 'Kem chống nắng mẫu', 'Sữa rửa mặt mẫu', 'Tẩy trang mẫu',
   'Serum mẫu', 'Collagen mẫu', 'Skincare mẫu', 'Make-up mẫu', 'Cosmetics mẫu', 'TPCN mẫu', 'Viên uống mẫu',
   'Thực phẩm bảo vệ sức khỏe mẫu', 'Dietary supplement mẫu']) assert.equal(parseShopItem(row('excluded-category', {name}), shops, observed, NOW).held, 'NAME_EXCLUDED', name);
  assert.ok(parseShopItem(row('ordinary', {name: 'Bộ bàn phím và chuột mẫu'}), shops, observed, NOW).record);
  const collected = collectShopItems([page([row(), row(), row('other', {shop_id: 999}), row('bad', {price: -1})])], {shops, now: NOW});
  assert.equal(collected.records.length, 1); assert.equal(collected.duplicates, 1);
  assert.equal(collected.total_rows, 4); assert.equal(collected.matched_rows, 3); assert.equal(collected.held.length, 1);
  assert.throws(() => collectShopItems([page([row()], 1, '2030-01-01T00:00:00Z')], {shops, now: NOW}), /EVIDENCE_INVALID/);

  const capped = collectShopItems([page(Array.from({length: 50}, (_, i) => row('cap-' + i))), page([row('cap-last'), row('cap-0')], 2)], {shops, now: NOW});
  assert.equal(capped.records.length, MAX_ITEMS_PER_SHOP, 'cap applies across all pages, after validation and deduplication');
  assert.equal(capped.duplicates, 1); assert.equal(capped.held.filter(h => h.reason === 'SHOP_ITEM_CAP_REACHED').length, 51 - MAX_ITEMS_PER_SHOP);
  assert.equal(MAX_ITEMS_PER_SHOP, 8, 'first run takes at most eight items per shop');
  assert.equal(capped.after_name_rows, 52); assert.equal(capped.after_price_rows, 52);
  assert.equal(capped.valid_rows, 52); assert.equal(capped.after_dedup_rows, 51); assert.equal(capped.after_shop_cap_rows, 8);
  const multiShopRows = Array.from({length: 100}, (_, i) => row('diverse-' + i, {shop_id: String(900000 + Math.floor(i / 5))}));
  const multiShops = new Set(multiShopRows.map(r => r.shop_id)), preferredShops = new Set([...multiShops].slice(-8));
  const balanced = collectShopItems([page(multiShopRows.slice(0, 50)), page(multiShopRows.slice(50), 2)], {shops: multiShops, preferredShops, now: NOW});
  assert.equal(balanced.selected_shops, 20); assert.equal(balanced.preferred_items, 40); assert.equal(balanced.preferred_percent, 40); assert.equal(balanced.targets_met, true);
  assert.ok(balanced.records.slice(0, 8).every(r => preferredShops.has(r.shop_id)), 'preferred shops lead each round even when the source lists them last');
  for (let i = 0; i < 5; i++) assert.equal(new Set(balanced.records.slice(i * 20, (i + 1) * 20).map(r => r.shop_id)).size, 20, 'each shop gets one item before the next round');
  const sparseOfficial = collectShopItems([page(multiShopRows.filter((r, i) => !preferredShops.has(r.shop_id) || i === 99).slice(0, 50)), page(multiShopRows.filter((r, i) => !preferredShops.has(r.shop_id) || i === 99).slice(50), 2)], {shops: multiShops, preferredShops, now: NOW});
  assert.equal(sparseOfficial.preferred_items, 1); assert.equal(sparseOfficial.selected_shops, 13); assert.equal(sparseOfficial.targets_met, true);
  assert.equal(sparseOfficial.records.length, 61, 'scarce preferred supply must not discard ordinary coupon-shop items');

  const preference = setup();
  preference.coupon('official', '900001', {title: 'Mã Shop OfFiCiAl'});
  preference.coupon('mall', '900002', {title: 'Ưu đãi Shopee MALL'});
  preference.coupon('ordinary-duplicate', '900001');
  preference.coupon('expired-official', '778899', {title: 'Official', expires: '2026-10-31T00:00:00.000Z'});
  preference.coupon('expired-mall', '900003', {title: 'Mall', expires: '2026-10-31T00:00:00.000Z'});
  const preferenceResult = await run(preference, {execute: true, pagesOverride: feed([row(), row('mall', {shop_id: '900002'}), row('official', {shop_id: '900001'}), row('expired', {shop_id: '900003'})])});
  assert.equal(preferenceResult.status, 'PUBLISHED'); assert.equal(preferenceResult.preferred_shops, 2); assert.equal(preferenceResult.preferred_items, 2);
  assert.equal(preferenceResult.records, 3); assert.equal(preferenceResult.selected_shops, 3); assert.equal(preferenceResult.targets_met, false);
  assert.equal(preferenceResult.coverage_reason, 'FEWER_THAN_10_SHOPS');
  assert.equal(preference.db.prepare("SELECT COUNT(*) n FROM shopee_shop_items WHERE shop_id = '900003'").get().n, 0);

  const s = setup();
  const options = {pagesOverride: feed([row(), ...['111', '222', '333', '444', '555'].map(id => row(id, {shop_id: id}))])};
  const dry = await run(s, options);
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.records, 1); assert.equal(dry.shops, 1); assert.equal(dry.writes, 0);
  assert.equal(count(s.db, 'shopee_shop_items'), 0); assert.ok(s.queries.every(sql => sql.startsWith('SELECT')));
  // Counts are cumulative passes in parser order, before deduplication/cap.
  const stages = await run(setup(), {pagesOverride: feed([
   ...Array.from({length: 10}, (_, i) => row('stage-' + i)), row('stage-0'),
   row('outside', {shop_id: 999}), row('domain', {domain: 'lazada.vn'}), row('id', {product_id: ''}),
   row('empty', {name: ''}), row('excluded', {name: 'Mỹ phẩm mẫu', price: 1}),
   row('invalid-price', {price: 0}), row('cheap', {price: 99999}), row('expensive', {price: 3000001}),
   row('stale', {update_time: '20-10-2026'}), row('image', {image: ''})
  ])});
  assert.equal(stages.status, 'DRY_RUN');
  for (const [key, value] of Object.entries({total_rows: 21, matched_rows: 20, matched_shops: 1,
   after_name_rows: 16, after_name_shops: 1, after_price_rows: 13, after_price_shops: 1,
   valid_rows: 11, valid_shops: 1, after_dedup_rows: 10, after_shop_cap_rows: 8, selected_shops: 1, duplicates: 1})) assert.equal(stages[key], value, key);
  assert.deepEqual(stages.held_reasons, {DOMAIN_MISMATCH: 1, PRODUCT_ID_INVALID: 1, NAME_REQUIRED: 1, NAME_EXCLUDED: 1,
   PRICE_INVALID: 1, PRICE_OUT_OF_RANGE: 2, SOURCE_STALE: 1, IMAGE_INVALID: 1, SHOP_ITEM_CAP_REACHED: 2});
  const allFiltered = await run(setup(), {pagesOverride: feed([row('filtered', {name: 'Thực phẩm chức năng mẫu'})])});
  assert.equal(allFiltered.reason, 'SHOP_ITEMS_NO_SELECTION'); assert.equal(allFiltered.matched_rows, 1);
  assert.equal(allFiltered.after_name_rows, 0); assert.equal(allFiltered.after_price_rows, 0); assert.equal(allFiltered.after_shop_cap_rows, 0);
  assert.deepEqual(allFiltered.held_reasons, {NAME_EXCLUDED: 1});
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
  assert.equal(count(fuse.db, 'shopee_shop_items'), 8);
  assert.equal(count(fuse.db, 'shopee_shop_items_runs'), 2);
  assert.equal((await run(fuse, {execute: true, pagesOverride: feed([row()])})).reason, 'SHOP_ITEMS_ROWS_BELOW_HALF');

  // Legacy publication has no scan metadata and used a 30-item shop cap.
  function seedLegacy(s, id, rows, totalRows, maxPages) {
   const targetShops = new Set(rows.map(r => String(r.shop_id)));
   const records = rows.map(r => parseShopItem(r, targetShops, observed, NOW).record);
   assert.ok(records.every(Boolean));
   s.db.prepare('INSERT INTO shopee_shop_items_stage VALUES (?, 0, ?)').run(id, JSON.stringify(records));
   const parent = s.db.prepare('SELECT run_id FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1').get()?.run_id ?? null;
   s.db.prepare(`INSERT INTO shopee_shop_items_runs VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, ?, 1)`)
    .run(id, parent, observed, observed, observed, observed, maxPages, totalRows, rows.length, rows.length);
  }
  const legacyCap = setup(); legacyCap.coupon('legacy-second', '900000');
  seedLegacy(legacyCap, 'legacy-cap', Array.from({length: 60}, (_, i) => row('legacy-' + i, {shop_id: i < 30 ? '778899' : '900000'})), 100, 2);
  // Reapply the schema to an already populated database, without ALTER or reset.
  legacyCap.db.exec(schema);
  assert.equal(count(legacyCap.db, 'shopee_shop_items_runs'), 1);
  assert.equal(count(legacyCap.db, 'shopee_shop_items_scans'), 0);
  const capRows = Array.from({length: 100}, (_, i) => row('new-cap-' + i, {shop_id: i < 50 ? '778899' : '900000'}));
  const capTransition = await run(legacyCap, {execute: true, maxPages: 2, pagesOverride: {
   pages: [page(capRows.slice(0, 50)), page(capRows.slice(50), 2)], stop: 'PAGE_CAP_REACHED'
  }});
  assert.equal(capTransition.status, 'PUBLISHED', JSON.stringify(capTransition));
  assert.equal(capTransition.records, 16, '8/shop is below half the legacy 60, but is not a data loss');
  assert.equal(capTransition.total_rows, 100); assert.equal(capTransition.comparison_runs, 0);
  assert.equal(capTransition.next_page, 3);
  assert.equal(legacyCap.db.prepare('SELECT next_page FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1').get().next_page, 3);
  assert.equal(count(legacyCap.db, 'shopee_shop_items_scans'), 1);

  const legacyWindow = setup();
  for (let i = 0; i < 10; i++) legacyWindow.coupon('legacy-window-' + i, String(910000 + i));
  seedLegacy(legacyWindow, 'legacy-window', Array.from({length: 300}, (_, i) => row('legacy-window-' + i, {shop_id: String(910000 + Math.floor(i / 30))})), 5000, 100);
  const windowRows = Array.from({length: 100}, (_, i) => row('new-window-' + i, {shop_id: String(910000 + i % 10)}));
  const windowTransition = await run(legacyWindow, {execute: true, maxPages: 100, pagesOverride: {
   pages: [page(windowRows.slice(0, 50)), page(windowRows.slice(50), 21)], stop: 'COVERAGE_TARGET_REACHED'
  }});
  assert.equal(windowTransition.status, 'PUBLISHED', JSON.stringify(windowTransition));
  assert.equal(windowTransition.total_rows, 100); assert.equal(windowTransition.records, 80);
  assert.equal(windowTransition.selected_shops, 10); assert.equal(windowTransition.comparison_runs, 0);
  assert.equal(windowTransition.next_page, 2, 'legacy 5,000-row history must not freeze spread rotation');
  assert.equal(legacyWindow.db.prepare('SELECT pages FROM shopee_shop_items_scans').get().pages, '[1,21]');

  // Exact pages still matter within the new policy: a different spread stride
  // must not compare selected counts merely because the start/budget match.
  const strideChange = await run(legacyWindow, {execute: true, startPage: 1, maxPages: 100, pagesOverride: {
   pages: [page([row('stride-a', {shop_id: '910000'})]), page([row('stride-b', {shop_id: '910001'})], 22)], stop: 'SHORT_PAGE'
  }});
  assert.equal(strideChange.status, 'PUBLISHED', JSON.stringify(strideChange));
  assert.equal(strideChange.comparison_runs, 0); assert.equal(strideChange.records, 2);

  // Legacy writers retain their fuse when they have no scan metadata.
  assert.throws(() => seedLegacy(legacyCap, 'legacy-thin', [row('legacy-thin')], 1, 2), /SHOP_ITEMS_ROWS_BELOW_HALF/);

  // Trigger rechecks the fuse even if the JS preflight is bypassed.
  const item = parseShopItem(row('trigger'), shops, observed, NOW).record;
  fuse.db.prepare('INSERT INTO shopee_shop_items_stage VALUES (?, 0, ?)').run('trigger-run', JSON.stringify([item]));
  fuse.db.prepare('INSERT INTO shopee_shop_items_scans VALUES (?, ?, ?)').run('trigger-run', SCAN_POLICY, '[1]');
  const parent = fuse.db.prepare('SELECT run_id FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1').get().run_id;
  assert.throws(() => fuse.db.prepare(`INSERT INTO shopee_shop_items_runs VALUES (?, ?, ?, ?, ?, ?, 1, 20, 1, 10, 10, 1, 1)`)
   .run('trigger-run', parent, observed, observed, observed, observed), /SHOP_ITEMS_SELECTED_ROWS_BELOW_HALF/);
  assert.equal(count(fuse.db, 'shopee_shop_items'), 8);
  assert.throws(() => fuse.db.prepare(`INSERT INTO shopee_shop_items_runs VALUES (?, ?, ?, ?, ?, ?, 1, 20, 1, 1, 1, 1, 1)`)
   .run('trigger-run', parent, observed, observed, observed, observed), /SHOP_ITEMS_ROWS_BELOW_HALF/);
  assert.equal(count(fuse.db, 'shopee_shop_items_runs'), 2, 'SQL fuse rejection preserves the cursor and live items');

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
   const view = setup(), liveNow = view.db.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') time").get().time;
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
   // Lost replies after successful writes must not duplicate a stage or rerun
   // the publication trigger. Exercise the real REST client and real SQLite.
   const retried = setup(), lost = new Set(), delays = [];
   const retryQuery = d1Client(env, async (url, request) => {
    const {sql, params} = JSON.parse(request.body), result = await retried.query(sql, params);
    if (sql.startsWith('INSERT') && !lost.has(sql)) {
     lost.add(sql); throw Object.assign(Error(credential), {name: 'TimeoutError'});
    }
    return {status: 200, async json() { return {success: true, result: [{success: true, ...result}]}; }};
   }, {sleep: async ms => delays.push(ms)});
   const replayed = await run(retried, {execute: true, pagesOverride: feed([sourceRow('778899', 987)])}, {query: retryQuery});
   assert.equal(replayed.status, 'PUBLISHED', JSON.stringify(replayed)); assert.equal(lost.size, 3);
   assert.deepEqual(delays, [250, 250, 250]);
   assert.equal(count(retried.db, 'shopee_shop_items_runs'), 1); assert.equal(count(retried.db, 'shopee_shop_items'), 1);
   assert.equal(count(retried.db, 'shopee_shop_items_stage'), 0);
   // Publication probes use indexes rather than repeatedly scanning coupon
   // rows, the complete run history or every item's source timestamp.
   const plan = (sql, params = []) => retried.db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params).map(r => r.detail).join('\n');
   assert.match(plan("SELECT 1 FROM coupon_feed_shopee WHERE shop_id = ? AND merchant = 'shopee' AND scope = 'shop' LIMIT 1", ['778899']), /SEARCH .*shopee_items_coupon_shop/);
   assert.match(plan('SELECT total_rows FROM shopee_shop_items_runs WHERE start_page = ? AND max_pages = ? ORDER BY rowid DESC LIMIT 7', [1, 20]), /SEARCH .*shopee_items_runs_window/);
   assert.match(plan('DELETE FROM shopee_shop_items WHERE julianday(source_updated_at) < julianday(?) - 3', [observed]), /SEARCH .*shopee_items_source_age/);
   assert.match(plan('SELECT COUNT(*) FROM shopee_shop_items_candidates WHERE run_id = ?', ['fixture']), /SEARCH s USING INDEX/);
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
  assert.deepEqual(visited, [1, 2]); assert.equal(count(networkRotation.db, 'shopee_shop_items'), 9, 'eight per shop per run; unseen historical items survive');

  // Spread across a clustered catalog; ten shops suffice, without extra GETs.
  const spread = setup(), spreadPages = [];
  for (let i = 0; i < 20; i++) spread.coupon('spread-' + i, String(900000 + i), {title: i % 5 < 2 ? (i % 2 ? 'Shop Official' : 'Shopee Mall') : 'Mã shop mẫu'});
  const spreadTransport = async url => {
   const n = Number(new URL(url).searchParams.get('page')), i = Math.floor((n - 1) * 20 / 400);
   spreadPages.push(n);
   return response(Array.from({length: 50}, (_, j) => sourceRow(String(900000 + i), n * 50 + j)), 20000);
  };
  const spreadRun = await run(spread, {execute: true, envFile}, {fetchImpl: spreadTransport});
  assert.equal(spreadRun.status, 'PUBLISHED', JSON.stringify(spreadRun));
  assert.equal(spreadRun.selected_shops, 10); assert.equal(spreadRun.records, 80); assert.equal(spreadRun.preferred_percent, 40);
  assert.equal(spreadRun.targets_met, true); assert.equal(spreadRun.stop, 'COVERAGE_TARGET_REACHED');
  assert.equal(spreadRun.pages_fetched, 10); assert.equal(spreadRun.source_calls, 10); assert.equal(spreadRun.unique_rows, 500);
  assert.equal(spreadRun.provider_count, 20000); assert.equal(spreadRun.scan_stride, 21); assert.equal(spreadRun.next_page, 2);
  assert.deepEqual(spreadPages, Array.from({length: 10}, (_, i) => 1 + Math.floor(399 * i / 19)));
  assert.equal(spread.db.prepare('SELECT MAX(n) n FROM (SELECT COUNT(*) n FROM shopee_shop_items GROUP BY shop_id)').get().n, 8);
  const nextSpread = await run(spread, {envFile}, {fetchImpl: spreadTransport});
  assert.equal(nextSpread.start_page, 2); assert.equal(spreadPages[10], 2); assert.equal(spreadPages.length, 20, 'next run fills a different sampling window with the same budget');

  const early = setup();
  for (const id of multiShops) early.coupon('early-' + id, id, {title: preferredShops.has(id) ? 'Official' : 'Mã shop mẫu'});
  let earlyCalls = 0;
  const enough = await run(early, {envFile}, {fetchImpl: async () => response(multiShopRows.slice(earlyCalls++ * 50, earlyCalls * 50), 1000)});
  assert.equal(enough.stop, 'COVERAGE_TARGET_REACHED'); assert.equal(earlyCalls, 1); assert.equal(enough.next_page, 2);
  assert.equal(enough.selected_shops, 10); assert.equal(enough.preferred_percent, 0, 'ordinary shops suffice when no preferred item is in the scanned slice');
  const noPreferred = setup();
  for (const id of multiShops) noPreferred.coupon('plain-' + id, id);
  let plainCalls = 0;
  const endByCount = await run(noPreferred, {envFile}, {fetchImpl: async () => response(multiShopRows.slice(plainCalls++ * 50, plainCalls * 50), 100)});
  assert.equal(endByCount.stop, 'COVERAGE_TARGET_REACHED'); assert.equal(plainCalls, 1, 'stop when ordinary coupon shops meet coverage');
  assert.equal(endByCount.selected_shops, 10); assert.equal(endByCount.targets_met, true); assert.equal(endByCount.coverage_reason, 'TARGET_REACHED');
  // A shorter scan can also follow a long run of the current policy.
  // Exercise real fetch/early-stop and SQL publication, without real transport.
  const shorter = setup();
  for (let i = 0; i < 10; i++) shorter.coupon('shorter-' + i, String(920000 + i));
  const longPages = Array.from({length: 20}, (_, p) => page(Array.from({length: 50}, (_, i) => row('long-' + p + '-' + i,
   {shop_id: String(920000 + (p < 19 ? p % 2 : 2 + i % 8))})), 1 + p * 20));
  const longRun = await run(shorter, {execute: true, pagesOverride: {pages: longPages, stop: 'COVERAGE_TARGET_REACHED'}});
  assert.equal(longRun.status, 'PUBLISHED'); assert.equal(longRun.total_rows, 1000);
  const shortOptions = {execute: true, envFile, startPage: 1};
  let shorterCalls = 0;
  const shortTransport = async () => {
   shorterCalls++;
   return response(Array.from({length: 50}, (_, i) => row('short-' + i, {shop_id: String(920000 + i % 10)})), 20000);
  };
  const shortRun = await run(shorter, shortOptions, {fetchImpl: shortTransport});
  assert.equal(shortRun.status, 'PUBLISHED', JSON.stringify(shortRun));
  assert.equal(shortRun.stop, 'COVERAGE_TARGET_REACHED'); assert.equal(shortRun.total_rows, 50);
  assert.equal(shortRun.comparison_runs, 0); assert.equal(shortRun.next_page, 2);
  assert.equal(shorterCalls, 1, 'do not fetch extra pages to satisfy an incompatible historical total');
  assert.equal(shorter.db.prepare('SELECT next_page FROM shopee_shop_items_runs ORDER BY rowid DESC LIMIT 1').get().next_page, 2);
  const repeatShort = await run(shorter, shortOptions, {fetchImpl: shortTransport});
  assert.equal(repeatShort.status, 'PUBLISHED'); assert.equal(repeatShort.comparison_runs, 1, 'the early-stop window establishes its own baseline');
  const thinShort = await run(shorter, {execute: true, startPage: 1, pagesOverride: feed([row('short-thin', {shop_id: '920000'})])});
  assert.equal(thinShort.reason, 'SHOP_ITEMS_ROWS_BELOW_HALF', 'a real raw-row drop in the same one-page window remains HELD');
  assert.equal(count(shorter.db, 'shopee_shop_items_runs'), 3);
  const budget = setup(); let budgetCalls = 0;
  const cappedBudget = await run(budget, {envFile}, {fetchImpl: async () => {
   budgetCalls++;
   return response(Array.from({length: 50}, (_, i) => row('budget-' + budgetCalls + '-' + i, {shop_id: 999 + budgetCalls})), 20000);
  }});
  assert.equal(cappedBudget.stop, 'PROVIDER_COUNT_REACHED'); assert.equal(budgetCalls, 20); assert.equal(cappedBudget.records, 0);
  assert.equal(cappedBudget.targets_met, false); assert.equal(cappedBudget.coverage_reason, 'FEWER_THAN_10_SHOPS');
  // Brief-shaped synthetic fixture: 1,273 coupon shops, 231 preferred,
  // two dense ordinary shops first; preferred shops have no sampled items.
  const large = setup(); large.db.exec('DELETE FROM coupon_feed_shopee');
  for (let i = 0; i < 1273; i++) large.coupon('large-' + i, String(1000000 + i), {title: i >= 1042 ? 'Shop Official' : 'Mã shop mẫu'});
  let largeCalls = 0;
  const largeRun = await run(large, {execute: true, envFile}, {fetchImpl: async url => {
   const n = Number(new URL(url).searchParams.get('page')), i = Math.floor((n - 1) * 20 / 400); largeCalls++;
   const shop_id = String(1000000 + (i < 8 ? i % 2 : i - 6));
   return response(Array.from({length: 50}, (_, j) => sourceRow(shop_id, n * 50 + j)), 20000);
  }});
  assert.equal(largeRun.status, 'PUBLISHED', JSON.stringify(largeRun));
  assert.equal(largeRun.shops, 1273); assert.equal(largeRun.preferred_shops, 231); assert.equal(largeRun.preferred_items, 0);
  assert.equal(largeRun.selected_shops, 10); assert.equal(largeRun.records, 80); assert.ok(largeRun.records >= 6);
  assert.equal(largeRun.targets_met, true); assert.equal(largeRun.coverage_reason, 'TARGET_REACHED');
  assert.equal(largeCalls, 16); assert.equal(largeRun.source_calls, largeCalls); assert.ok(largeCalls <= DEFAULT_MAX_PAGES);
  assert.equal(largeRun.total_rows, 800); assert.equal(largeRun.matched_rows, 800); assert.equal(largeRun.matched_shops, 10);
  assert.equal(largeRun.after_name_rows, 800); assert.equal(largeRun.after_price_rows, 800);
  assert.equal(largeRun.after_shop_cap_rows, 80); assert.deepEqual(largeRun.held_reasons, {SHOP_ITEM_CAP_REACHED: 720});
  assert.equal(large.db.prepare('SELECT COUNT(DISTINCT shop_id) n FROM shopee_shop_items').get().n, 10);
  assert.equal(large.db.prepare('SELECT MAX(n) n FROM (SELECT COUNT(*) n FROM shopee_shop_items GROUP BY shop_id)').get().n, 8);
  // Regression for the supplied 12,664-row count / 100-call budget: the old
  // fixed stride stopped at 199 and never saw the eight shops on page 254.
  const tail = setup(), tailPages = [];
  for (let i = 0; i < 10; i++) tail.coupon('tail-' + i, String(930000 + i));
  const tailTransport = async url => {
   const n = Number(new URL(url).searchParams.get('page')); tailPages.push(n);
   return response(Array.from({length: n === 254 ? 14 : 50}, (_, j) => {
    const shop = 930000 + (n === 254 ? 2 + j % 8 : n < 127 ? 0 : 1);
    return sourceRow(shop, (n - 1) * 50 + j + 1, n === 254 ? {shop_id: j % 2 ? String(shop) : shop} : {});
   }), 12664);
  };
  const tailRun = await run(tail, {execute: true, envFile, maxPages: 100}, {fetchImpl: tailTransport});
  assert.equal(tailRun.status, 'PUBLISHED', JSON.stringify(tailRun));
  assert.equal(tailRun.selected_shops, 10); assert.ok(tailRun.records >= 6); assert.equal(tailRun.targets_met, true);
  assert.equal(tailRun.source_distinct_shops, 10); assert.equal(tailRun.source_unresolved_shop_id_rows, 0);
  assert.equal(tailRun.source_missing_shop_id_rows, 4950); assert.equal(tailRun.source_top_shops.length, 5);
  assert.equal(tailRun.source_top_shops[0].rows + tailRun.source_top_shops[1].rows, 4950);
  assert.equal(tailRun.total_rows, 4964); assert.equal(tailRun.source_calls, 100);
  assert.deepEqual(tailPages, Array.from({length: 100}, (_, i) => 1 + Math.floor(i * 253 / 99)));
  assert.equal(new Set(tailPages).size, 100); assert.equal(tailPages.at(-1), 254);
  assert.equal(tail.db.prepare('SELECT COUNT(DISTINCT shop_id) n FROM shopee_shop_items').get().n, 10);
  const scarcePages = [], scarce = await run(setup(), {envFile, maxPages: 100}, {fetchImpl: async url => {
   const n = Number(new URL(url).searchParams.get('page')); scarcePages.push(n);
   return response(Array.from({length: n === 254 ? 14 : 50}, (_, j) => sourceRow(n < 127 ? '778899' : '999', n * 50 + j)), 12664);
  }});
  assert.equal(scarce.source_distinct_shops, 2); assert.equal(scarce.matched_shops, 1); assert.equal(scarce.selected_shops, 1);
  assert.equal(scarce.targets_met, false); assert.equal(scarce.source_calls, 100); assert.equal(scarcePages.at(-1), 254);
  // Many matched shops can legitimately become two after required filters;
  // neither changing the cap nor reordering can recover excluded products.
  const attritionRows = [...multiShops].map((shop_id, i) => row('attrition-' + i,
   {shop_id, ...(i < 2 ? {} : i < 11 ? {name: 'Món thanh lý mẫu'} : {price: 99999})}));
  const attrition = collectShopItems([page(attritionRows)], {shops: multiShops, now: NOW});
  assert.equal(attrition.matched_shops, 20); assert.equal(attrition.after_name_shops, 11);
  assert.equal(attrition.after_price_shops, 2); assert.equal(attrition.selected_shops, 2);
  assert.equal(attrition.targets_met, false);
  const missingCount = setup(); let missingCountCalls = 0;
  const noCount = await run(missingCount, {envFile}, {fetchImpl: async url => {
   assert.equal(Number(new URL(url).searchParams.get('page')), ++missingCountCalls, 'without a count, keep sequential paging');
   return response(missingCountCalls === 1 ? Array.from({length: 50}, (_, i) => row('no-count-' + i)) : [row('no-count-last')]);
  }});
  assert.equal(noCount.stop, 'SHORT_PAGE'); assert.equal(noCount.provider_count, null); assert.equal(noCount.source_calls, 2);
  let badJsonCalls = 0;
  const badJson = await run(setup(), {execute: true, envFile}, {fetchImpl: async () => ++badJsonCalls === 1 ? response(Array.from({length: 50}, (_, i) => row('json-' + i)), 1000) : {status: 200, headers: new Headers({'content-type': 'application/json'}), async text() { return '{broken'; }}});
  assert.equal(badJson.reason, 'SHOP_ITEMS_SOURCE_JSON_INVALID'); assert.equal(badJson.stop, 'FETCH_FAILED');
  assert.equal(badJson.source_calls, 2); assert.equal(badJson.pages_fetched, 1); assert.equal(badJson.page, 2); assert.equal(badJson.unique_rows, 50);
  assert.equal(partial.stop, 'FETCH_FAILED'); assert.equal(partial.page, 20); assert.equal(partial.source_calls, 2); assert.equal(partial.pages_fetched, 1);
  assert.equal(partial.total_rows, 50); assert.equal(partial.after_shop_cap_rows, 8); assert.equal(partial.records, 0, 'HELD exposes examined rows without claiming publication');
  assert.equal(repeated.stop, 'REPEATED_PAGE'); assert.equal(repeated.pages_fetched, 2);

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
  await writeFile(shopsFile, JSON.stringify([{shop_id: '778899', title: 'Shop Official'}]));
  const offlinePreferred = await runShopItemsJob({feedFile, shopsFile}, {now: () => NOW, env: {}});
  assert.equal(offlinePreferred.preferred_items, 1); assert.equal(offlinePreferred.preferred_percent, 100); assert.equal(offlinePreferred.source_calls, 0);
  assert.equal((await runShopItemsJob({execute: true, feedFile, shopsFile}, {now: () => NOW})).reason, 'SHOP_ITEMS_OFFLINE_EXECUTE_FORBIDDEN');
  assert.equal(argumentsFor([]).execute, undefined); assert.equal(argumentsFor(['--dry-run']).execute, false);
  assert.equal(argumentsFor(['--execute']).execute, true);
  assert.equal(argumentsFor(['--start-page', '21', '--max-pages', '2']).startPage, 21);
  for (const args of [['--execute', '--dry-run'], ['--max-pages', '101'], ['--max-pages', '0'], ['--start-page', '-1'], ['--token', 'x'], ['--shops-file', 'x'], ['--execute', '--feed-file', 'x', '--shops-file', 'y']]) assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 } finally {
  for (const db of databases) db.close();
  if (dir) await rm(dir, {recursive: true, force: true});
 }
 console.log('PASS: Shopee shop items — Official/Mall round priority, 1,273-shop fixture, 10-shop coverage, 8/shop cap, filter counts, name/price filters, bounded spread/early stop, stop diagnostics, freshness, rotation, legacy/early-stop fuse baselines, SQL fuse, atomic publish, offline/no network.');
}
