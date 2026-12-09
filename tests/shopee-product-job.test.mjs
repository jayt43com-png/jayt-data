import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {collectShopeeProducts, runShopeeProductJob, argumentsFor} from '../scripts/shopee-product-job.mjs';
import {importShopeeCsv, shopeeIdentity} from '../lib/importers/shopee-csv-importer.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';

// Structural fixtures only: no actual Shopee export/capture is present in this repo.
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const feedFile = new URL('../fixtures/at-datafeed-shopee.sample.json', import.meta.url);
const csvFile = new URL('../fixtures/shopee-affiliate-export.sample.csv', import.meta.url);
const feed = JSON.parse(await readFile(feedFile, 'utf8')), csvText = await readFile(csvFile, 'utf8');
const now = Date.parse('2026-11-07T04:00:00Z');
const run = (patch = {}, options = {}) => collectShopeeProducts({...feed, ...patch}, {now, ...options});
const one = (patch = {}) => ({data: [{...feed.data[0], ...patch}]});

test('fills the Shopee price/image/link projection without inventing marketplace metrics', () => {
 const before = JSON.stringify(feed), result = run(), record = result.records[0];
 assert.equal(result.status, 'READY_OFFLINE');
 assert.equal(result.records.length, 2);
 assert.equal(record.observedPrice, 120000);
 assert.equal(record.listingPrice, 150000);
 assert.equal(record.priceSource.provider, 'ACCESSTRADE_DATAFEED');
 assert.equal(record.priceScope, 'PARTNER_FEED_SALE_PRICE');
 assert.equal(new URL(record.image).protocol, 'https:');
 assert.equal(new URL(record.aff_link).pathname, '/deep_link/7056405346456083290/4751584435713464237');
 assert.equal(record.publicLinks.source, record.aff_link);
 assert.equal(record.marketplaceEvidence, null);
 assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
 assert.equal(JSON.stringify(feed), before);
 // Mutation check: a broken action and fabricated stars must fail the shared gate.
 assert.equal(guardRecord({...record, aff_link: record.product_url}, {now}).status, 'HELD');
 assert.equal(guardRecord({...record, marketplaceEvidence: {rating: 5}}, {now}).status, 'HELD');
});

test('only matched CSV supplies stars/sales; unverified Xtra cannot replace JayT affiliate', () => {
 const result = run({}, {csv: [{text: csvText, source: 'fixture.csv'}]});
 const [matched, unmatched] = result.records;
 assert.equal(matched.marketplaceEvidence.rating, 4.8);
 assert.equal(matched.marketplaceEvidence.productSold, 125);
 assert.equal(matched.marketplaceEvidence.reviewCount, 42);
 assert.equal(matched.fieldEvidence['marketplaceEvidence.rating'].file, 'fixture.csv');
 assert.equal(matched.csvAffiliateStatus, 'HELD_OWNERSHIP_UNVERIFIED');
 assert.equal(new URL(matched.aff_link).hostname, 'go.isclix.com');
 assert.equal(unmatched.marketplaceEvidence, null);
 assert.equal(guardRecord(matched, {now}).status, 'AVAILABLE');
 for (const text of [csvText.replace('900001,800001,', '900001,800999,'), csvText.replaceAll('2026-11-07T02:30:00Z', '2026-10-01T02:30:00Z')]) {
  assert.equal(run({}, {csv: [{text}]}).records[0].marketplaceEvidence, null);
 }
 const fakeAT = run(one({rating: 5, sold_count: 1000})).records[0];
  assert.equal(fakeAT.marketplaceEvidence.sold, 1000);
});

test('CSV parser handles export quoting and rejects malformed data without rounding sales', () => {
 const text = '\uFEFFItem ID,Shop ID,Rating,Sold,Exported At,Name\r\n900001,800001,4.5,0,2026-11-07T02:00:00Z,"Tên, có ""dấu""\nngắt dòng"\r\n';
 const parsed = importShopeeCsv(text, {now});
 assert.equal(parsed.records[0].productSold, 0);
 assert.equal(parsed.records[0].rating, 4.5);
 for (const value of ['1k', '1.5', '-1', '9007199254740992']) assert.equal(importShopeeCsv(text.replace('4.5,0,', '4.5,' + value + ','), {now}).held[0].reason, 'SHOPEE_CSV_METRIC_INVALID');
 assert.equal(importShopeeCsv(text.replace('4.5,0,', '6,0,'), {now}).records.length, 0);
 assert.equal(importShopeeCsv('item_id,rating\n900001,4.8', {now}).held[0].reason, 'SHOPEE_CSV_TIME_INVALID');
 assert.equal(importShopeeCsv('item_id,rating\n900001,4.8', {now, observedAt: feed.observed_at}).records.length, 1);
 assert.throws(() => importShopeeCsv('item_id,name\n900001,"open', {now}), /CSV_INVALID/);
 assert.throws(() => importShopeeCsv('name,rating\nMẫu,5', {now}), /HEADER_INVALID/);
 assert.throws(() => importShopeeCsv('item_id,Item ID\n1,1', {now}), /HEADER_INVALID/);
 const blank = importShopeeCsv('item_id,rating,sold_count\n900001,,', {now, observedAt: feed.observed_at});
 assert.equal(blank.records[0].rating, null);
 assert.equal(blank.records[0].productSold, null);
});

test('conflicting CSV snapshots never cross products or manufacture metrics', () => {
 const csv = text => [{text}];
 assert.equal(run({}, {csv: csv(csvText + csvText.split('\n')[1].replace(',4.8,', ',4.9,') + '\n')}).records[0].marketplaceEvidence, null);
 const onlySold = 'item_id,shop_id,sold_count,observed_at\n900001,800001,0,2026-11-07T02:00:00Z\n';
 const result = run({}, {csv: csv(onlySold)}).records[0];
 assert.equal(result.marketplaceEvidence.rating, null);
 assert.equal(result.marketplaceEvidence.productSold, 0);
 assert.equal(guardRecord(result, {now}).status, 'AVAILABLE');
});

test('no invented discount; incomplete, stale and unsafe feed rows have explicit reasons', () => {
 const equal = run().records[1];
 assert.equal(equal.observedPrice, 80000);
 assert.equal(equal.priceScope, 'OBSERVED_NO_DISCOUNT');
 assert.equal(equal.listingPrice, null);
 assert.equal(equal.discountEvidence, null);
  assert.equal(run(one({price: 100000, sale_price: 120000, price_original: 100000})).records[0].discountEvidence, null);
 for (const [patch, reason] of [
  [{discount: 0, sale_price: null}, 'NO_SALE_PRICE'], [{discount: -1, sale_price: null}, 'NO_SALE_PRICE'], [{image: 'http://cf.shopee.vn/a'}, 'IMAGE_REQUIRED'],
  [{cate: ''}, 'NOT_A_JAYT_VERTICAL'], [{cate: 'Không rõ'}, 'NOT_A_JAYT_VERTICAL'],
  [{url: 'https://shopee.vn/product/800001/999', item_id: '900001'}, 'PRODUCT_IDENTITY_INVALID'],
  [{update_time: '01-10-2026'}, 'SOURCE_TIME_INVALID'], [{update_time: '08-11-2026'}, 'SOURCE_TIME_INVALID'],
  [{aff_link: 'https://shopee.vn/product/800001/900001'}, 'AFFILIATE_LINK_INVALID'],
  [{aff_link: feed.data[0].aff_link.replace('900001', '900099')}, 'AFFILIATE_LINK_INVALID'],
  [{aff_link: feed.data[0].aff_link.replace('/7056405346456083290?', '/7056405346456083290/123?')}, 'AFFILIATE_LINK_INVALID']
 ]) assert.equal(run(one(patch)).held[0].reason, reason);
 assert.throws(() => run({observed_at: '2026-10-01T00:00:00Z'}), /FEED_TIME_INVALID/);
 assert.throws(() => run({success: false}), /FEED_INVALID/);
 assert.equal(run({data: [feed.data[0], feed.data[0]]}).records.length, 1);
 assert.equal(shopeeIdentity('https://shopee.vn/other'), null);
});

test('AccessTrade percent-only row is a listing candidate, never a discounted product', () => {
 const result = run(one({sale_price: null, price_original: null, discount: 65}));
 assert.equal(result.records.length, 0);
 assert.equal(result.listings.length, 1);
 assert.equal(result.listings[0].listingPrice, 150000);
 assert.equal(result.listings[0].dealEligible, false);
 assert.equal(result.heldCounts.NO_SALE_PRICE, 1);
});

test('optional coupon captures match the exact item, expire and keep affiliate actions', () => {
 const coupon = {product_url: feed.data[0].url, aff_link: run().records[0].aff_link, code: 'SAMPLE', terms: 'Mã mẫu, chỉ dùng trong test', observed_at: feed.observed_at, expires_at: '2026-11-08T00:00:00Z'};
 assert.equal(run({}, {urlCoupons: [coupon]}).records[0].suggestedCoupons.length, 1);
 for (const patch of [{expires_at: '2026-11-06T00:00:00Z'}, {product_url: feed.data[1].url}, {aff_link: coupon.product_url}]) assert.equal(run({}, {urlCoupons: [{...coupon, ...patch}]}).records[0].suggestedCoupons.length, 0);
 assert.equal(run({}, {urlCoupons: [coupon], couponLimit: 0}).records[0].suggestedCoupons.length, 0);
});

test('reads local feed + optional CSV inbox only, with no writes or network', async () => {
 const dir = await mkdtemp(new URL('../.tmp-shopee-product-', import.meta.url));
 try {
  await writeFile(join(dir, 'export.csv'), csvText);
  const result = await runShopeeProductJob({feedFile, inbox: dir, now});
  assert.equal(result.records[0].marketplaceEvidence.rating, 4.8);
  assert.equal((await runShopeeProductJob({feedFile, inbox: join(dir, 'absent'), now})).records[0].marketplaceEvidence, null);
  assert.deepEqual(argumentsFor(['--feed', 'feed.json', '--csv', 'a.csv', '--csv', 'b.csv', '--domain', 'shopee.vn']), {feedFile: 'feed.json', csvFiles: ['a.csv', 'b.csv']});
  assert.throws(() => argumentsFor(['--execute', 'true']), /ARGUMENT_INVALID/);
  assert.throws(() => argumentsFor(['--domain', 'lazada.vn']), /ARGUMENT_INVALID/);
  const child = spawnSync(process.execPath, ['scripts/shopee-product-job.mjs', '--feed', 'missing-private-file.json'], {encoding: 'utf8'});
  assert.equal(child.status, 1);
  assert.equal(child.stderr, 'SHOPEE_PRODUCT_JOB_FAILED\n');
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('V2-731 listing-only rows (discount=0): LISTING records apart from deals, junk prices held with reasons, never a deal', () => {
  const base = feed.data[0], withUrl = (row, url) => ({...row, url, aff_link: row.aff_link.replace(encodeURIComponent(row.url), encodeURIComponent(url)).replace(row.url, url), item_id: undefined, shop_id: undefined});
  const mk = (over, i) => withUrl({...base, sale_price: null, price_original: null, ...over}, base.url.replace(/(\d+)(?=\D*$)/, m => String(Number(m) + i + 1000)));
  const rows = [mk({discount: '0', price: '250000'}, 1), mk({discount: '0', price: '1'}, 2), mk({discount: '0', price: '999999999'}, 3), mk({discount: '0', price: '0'}, 4), mk({discount: '0', price: '250000', image: 'javascript:1'}, 5)];
  const out = collectShopeeProducts({...feed, data: [...feed.data, ...rows]}, {now: Date.parse(feed.observed_at) + 60000});
  assert.ok(out.listings.filter(l => l.listingPrice === 250000).length >= 1, 'valid listing kept: ' + JSON.stringify(out.listingsReport));
  for (const l of out.listings) { assert.equal(l.priceKind, 'LISTING'); assert.equal(l.dealEligible, false); assert.equal(l.salePrice, null); assert.equal(l.saving_vnd, null); assert.equal(l.price_original, null); assert.ok(l.checked_at); assert.ok(!out.records.some(r => r.id === l.id), 'a listing is never also a deal record'); }
  assert.ok(out.listingsReport.heldCounts.LISTING_PRICE_IMPLAUSIBLE >= 2, JSON.stringify(out.listingsReport));
  assert.equal(out.listingsReport.kept, out.listings.length);
  assert.ok(out.records.every(r => r.priceKind === undefined), 'deal records unchanged');
});

test('V2-731 mutation: listing rows never change deal records; they still count as NO_SALE_PRICE for the deal path', () => {
  const now = Date.parse(feed.observed_at) + 60000, before = collectShopeeProducts(feed, {now});
  const b0 = feed.data[0], nu = b0.url.replace(/(\d+)(?=\D*$)/, m => String(Number(m) + 7777)), extra = {...b0, url: nu, aff_link: b0.aff_link.replace(encodeURIComponent(b0.url), encodeURIComponent(nu)).replace(b0.url, nu), discount: '0', price: '300000', sale_price: null, price_original: null, item_id: undefined, shop_id: undefined};
  const after = collectShopeeProducts({...feed, data: [...feed.data, extra]}, {now});
  assert.equal(after.records.length, before.records.length);
  assert.equal(after.listings.length, before.listings.length + 1);
  assert.equal(after.heldCounts.NO_SALE_PRICE, (before.heldCounts.NO_SALE_PRICE || 0) + 1);
});

test('V2-731 listings file: written atomically only with --listings-out, schema + report, no deal field, nothing written otherwise', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lst-')), out = join(dir, 'state', 'shopee-listings.json');
  try {
    const b0 = feed.data[0], nu = b0.url.replace(/(\d+)(?=\D*$)/, m => String(Number(m) + 4242));
    const f2 = {...feed, data: [...feed.data, {...b0, url: nu, aff_link: b0.aff_link.replace(encodeURIComponent(b0.url), encodeURIComponent(nu)).replace(b0.url, nu), discount: '0', price: '420000', sale_price: null, price_original: null, item_id: undefined, shop_id: undefined}]};
    const feedPath = join(dir, 'feed.json'); await writeFile(feedPath, JSON.stringify(f2)); await writeFile(join(dir, 'none.json'), JSON.stringify({schema: 'jayt-inbox-v1', records: [], processed: {}, latestExports: {}, outbox: []}));
    const now = Date.parse(f2.observed_at) + 60000;
    await runShopeeProductJob({feedFile: feedPath, csvFiles: [], inboxState: join(dir, 'none.json'), inbox: join(dir, 'x'), historyDir: join(dir, 'h'), now});
    await assert.rejects(readFile(out), /ENOENT/, 'not written unless asked');
    const r = await runShopeeProductJob({feedFile: feedPath, csvFiles: [], inboxState: join(dir, 'none.json'), inbox: join(dir, 'x'), historyDir: join(dir, 'h'), listingsOut: out, now});
    const j = JSON.parse(await readFile(out, 'utf8'));
    assert.equal(j.schema, 'shopee-listings-v1'); assert.ok(j.listings.some(l => l.listingPrice === 420000)); assert.ok(j.listings.every(l => l.priceKind === 'LISTING' && l.salePrice === null));
    assert.equal(r.listingsReport.kept, j.listings.length);
    assert.deepEqual(argumentsFor(['--feed', 'a.json', '--listings-out', 'l.json']), {feedFile: 'a.json', listingsOut: 'l.json'});
  } finally { await rm(dir, {recursive: true, force: true}); }
});
