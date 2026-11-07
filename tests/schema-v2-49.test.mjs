import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

// No provider requests or real D1 binding; fixtures retain their original clocks.
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const schema = read('schema.sql');
const migration = read('migrations/v2-49-pdp-and-indexes.sql');
const marker = '-- V2-49: additive PDP catalog';
assert.equal(schema.slice(schema.indexOf(marker)), migration, 'schema and standalone migration must match');
const sample = JSON.parse(read('test/fixtures/commerce-sample.json'));
const coupon = JSON.parse(read('test/fixtures/expected-record.json'));
const sqlite = () => {
 const db = new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys = ON');
 return db;
};
const db = sqlite();
const fresh = sqlite();
try {
 // Exercise an upgrade with existing, source-derived legacy rows, not just an
 // empty database. Every old table/index/view/trigger must keep its definition.
 db.exec(schema.slice(0, schema.indexOf(marker)));
 db.prepare('INSERT INTO coupon_snapshots (created_at, status, records, payload) VALUES (?, ?, ?, ?)')
  .run(coupon.observed_at, 'PUBLISHED', 1, JSON.stringify([coupon]));
 const deal = sample.liveDeals[0];
 db.prepare(`INSERT INTO deal_feed (domain, product_id, merchant, name, category, price_vnd,
  listing_price_vnd, discount_rate, image, affiliate_url, source_updated_at, observed_at, run_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(deal.domain, deal.id, deal.merchant,
  deal.name, deal.category, deal.priceVnd, deal.listingPriceVnd, deal.discountRate, deal.image,
  deal.affiliateUrl, deal.sourceUpdatedAt, deal.observedAt, 'offline-schema-test');
 const objects = database => database.prepare(`SELECT type, name, sql FROM sqlite_master
  WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all();
 const legacyObjects = objects(db);
 const legacyRows = legacyObjects.filter(o => o.type === 'table')
  .map(o => [o.name, db.prepare('SELECT * FROM ' + o.name).all()]);
 db.exec(migration);
 db.exec(migration);
 for (const object of legacyObjects) {
  assert.deepEqual(objects(db).find(o => o.name === object.name), object);
 }
 for (const [name, rows] of legacyRows) assert.deepEqual(db.prepare('SELECT * FROM ' + name).all(), rows);
 fresh.exec(schema);
 fresh.exec(schema);
 fresh.exec(migration);
 assert.deepEqual(objects(fresh), objects(db), 'fresh install and legacy upgrade must converge');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM catalog_items').get().n, 0, 'migration must not seed offers');

 // Missing-feed coverage is structural only: all five platforms accept HELD
 // rows with NULL price/PDP, rather than manufacturing ratings or offers.
 db.exec(read('tests/fixtures/schema-v2-49.sql'));
 const held = db.prepare("SELECT * FROM catalog_items WHERE id LIKE 'schema-only:%'").all();
 assert.equal(held.length, 5);
 assert.deepEqual(new Set(held.map(r => r.platform)), new Set(['Shopee', 'TikTok Shop', 'Lazada', 'Tiki', 'CellphoneS']));
 for (const row of held) {
  assert.equal(row.status, 'HELD');
  for (const column of ['price_vnd', 'listing_price_vnd', 'affiliate_url', 'pdp_payload_json', 'specs_json', 'seller_json']) {
   assert.equal(row[column], null);
  }
 }
 assert.throws(() => db.prepare("UPDATE catalog_items SET status = 'PUBLISHED' WHERE id = ?")
  .run(held[0].id), /CHECK constraint failed/);

 // Existing commerce snapshot: genuine observed values, no guessed specs,
 // seller flags, expiry, ratings, stock, groups, or cross-platform matches.
 const insertItem = db.prepare(`INSERT INTO catalog_items (id, platform, category, name, status,
  price_vnd, listing_price_vnd, image, affiliate_url, observed_at, updated_at, pdp_payload_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
 const insertHistory = db.prepare(`INSERT INTO price_observations
  (item_id, price_vnd, listing_price_vnd, observed_at, source_kind, source_url) VALUES (?, ?, ?, ?, ?, ?)`);
 for (const item of sample.liveDeals) {
  // Link fields embedded in the public payload use the supplied JayT wrapper,
  // including the source action. No redirect-chain validation is claimed here.
  const history = {priceVnd: item.priceVnd, listingPriceVnd: item.listingPriceVnd,
   observedAt: item.observedAt, sourceKind: 'ACCESSTRADE_DATAFEED', sourceUrl: item.affiliateUrl};
  const payload = {id: item.id, name: item.name, affiliateUrl: item.affiliateUrl,
   sourceUrl: item.affiliateUrl, priceSourceHistory: [history], matchingOffers: [], coupons: []};
  insertItem.run(item.id, item.domain, item.category, item.name, 'PUBLISHED', item.priceVnd,
   item.listingPriceVnd, item.image, item.affiliateUrl, item.observedAt, item.observedAt, JSON.stringify(payload));
  insertHistory.run(item.id, item.priceVnd, item.listingPriceVnd, item.observedAt, history.sourceKind, item.affiliateUrl);
 }
 for (const item of sample.catalog.items) {
  insertItem.run(item.id, item.platform, item.category, item.name, 'HISTORICAL_REFERENCE', item.observedPrice,
   null, item.image, item.goPath, item.observedAt, item.observedAt, JSON.stringify({id: item.id, historical: true}));
 }
 db.prepare(`INSERT INTO coupons (id, platform, status, code, title, affiliate_url, observed_at, end_at, payload_json)
  VALUES (?, ?, 'PUBLISHED', ?, ?, ?, ?, ?, ?)`).run(coupon.id, coupon.platform, coupon.code, coupon.title,
  coupon.affiliate_url, coupon.observed_at, coupon.conservative_time_window.stop_display_at,
  JSON.stringify({code: coupon.code, title: coupon.title, sourceUrl: coupon.affiliate_url}));

 const card = 'id, platform, category, name, price_vnd, listing_price_vnd, image, affiliate_url, observed_at, expires_at';
 const queries = {
  pdp: ['SELECT pdp_payload_json FROM catalog_items WHERE id = ?', [deal.id]],
  deals: [`SELECT ${card} FROM catalog_items WHERE status = ? AND platform = ? ORDER BY updated_at DESC LIMIT 24`,
   ['PUBLISHED', deal.domain]],
  category: [`SELECT ${card} FROM catalog_items WHERE status = ? AND platform = ? AND category IS ?
   ORDER BY updated_at DESC LIMIT 24`, ['PUBLISHED', deal.domain, deal.category]],
  coupons: [`SELECT id, code, title, affiliate_url, observed_at, end_at, priority_score FROM coupons
   WHERE status = ? AND platform = ? AND end_at > ? ORDER BY end_at, priority_score DESC LIMIT 50`,
   ['PUBLISHED', coupon.platform, coupon.observed_at]],
  history: [`SELECT price_vnd, listing_price_vnd, observed_at, source_kind, source_url FROM price_observations
   WHERE item_id = ? AND variant_key = ? ORDER BY observed_at DESC LIMIT 10`, [deal.id, '']]
 };
 function checkPlan([sql, params], covering = true) {
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params).map(r => r.detail).join('\n');
  assert.match(plan, /SEARCH .*USING (?:COVERING INDEX|INDEX|PRIMARY KEY)/);
  assert.doesNotMatch(plan, /\bSCAN\b|USE TEMP B-TREE/);
  if (covering) assert.match(plan, /USING COVERING INDEX/);
  return plan;
 }
 for (const [name, query] of Object.entries(queries)) {
  const plan = checkPlan(query, name !== 'pdp');
  const rows = db.prepare(query[0]).all(...query[1]);
  assert.ok(rows.length > 0, name + ' must return fixture data');
  console.log(name + ': ' + plan);
 }
 const payload = JSON.parse(db.prepare(queries.pdp[0]).get(deal.id).pdp_payload_json);
 assert.equal(payload.priceSourceHistory[0].priceVnd, deal.priceVnd);
 assert.equal(db.prepare(queries.pdp[0]).all(deal.id).length, 1);
 assert.equal(db.prepare(queries.pdp[0]).all('missing-id').length, 0);
 assert.equal(db.prepare(queries.deals[0]).all(...queries.deals[1]).length, sample.liveDeals.length);
 assert.equal(db.prepare(queries.coupons[0]).all('PUBLISHED', coupon.platform,
  coupon.conservative_time_window.stop_display_at).length, 0, 'cutoff is exclusive');

 // Prove the plan test catches a broken index, then restore the migration.
 db.exec('DROP INDEX idx_deals_feed');
 assert.throws(() => checkPlan(queries.deals), /SEARCH|COVERING|SCAN|TEMP B-TREE/);
 db.exec(migration);
 checkPlan(queries.deals);
 for (const [column, invalid] of [['pdp_payload_json', 'bad-json'], ['pdp_payload_json', '[]'],
  ['specs_json', '{}'], ['seller_json', '[]'], ['price_vnd', 0], ['listing_price_vnd', deal.priceVnd - 1]]) {
  assert.throws(() => db.prepare(`UPDATE catalog_items SET ${column} = ? WHERE id = ?`).run(invalid, deal.id));
 }
 assert.throws(() => insertHistory.run(deal.id, deal.priceVnd, deal.listingPriceVnd,
  deal.observedAt, 'ACCESSTRADE_DATAFEED', deal.affiliateUrl), /UNIQUE constraint failed/);
 assert.throws(() => insertHistory.run('missing-id', deal.priceVnd, null,
  deal.observedAt, 'ACCESSTRADE_DATAFEED', deal.affiliateUrl), /FOREIGN KEY constraint failed/);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
 console.log('V2-49 OK: repeatable migration, legacy compatibility, covering plans; expected PDP rows_read=1 (not measured on D1).');
} finally {
 db.close();
 fresh.close();
}
