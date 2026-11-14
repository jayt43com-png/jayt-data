import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {argumentsFor, collectLazadaProducts, expireWalletOffers, parseLazAffiliateCsv, runLazadaFeedJob} from '../scripts/lazada-feed-job.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse('2026-11-07T04:00:00Z');
const csvFile = new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url);
const feedFile = new URL('../fixtures/at-datafeed-lazada.sample.json', import.meta.url);
const snapshotFile = new URL('../docs-argon/mau-Lazada.json', import.meta.url);
const csv = await readFile(csvFile, 'utf8');
const feed = JSON.parse(await readFile(feedFile, 'utf8'));
const sample = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
const direct = parseLazAffiliateCsv(csv)[0];
const run = (inputs = {accessTrade: feed}, flag = false) => collectLazadaProducts(inputs, {now, config: {...permissions, lazada_at_approved: flag}});
const at = patch => ({...feed, data: [{...feed.data[0], ...patch}]});
const directFeed = patch => ({fixtureOnly: true, data: [{...direct, ...patch}]});

test('mau-Lazada at 2026-11-07: all stale wallet offers are removed without mutating price, actions or source', () => {
 const before = JSON.stringify(sample);
 const result = run({snapshots: [sample]});
 const historical = result.historical[0];
 assert.equal(historical.sourceWalletOffers, null);
 assert.deepEqual(historical.walletOffersState, {status: 'EXPIRED', reason: 'WALLET_REVIEW_EXPIRED'});
 for (const field of ['id', 'observedPrice', 'observedAt', 'goPath', 'priceScope']) assert.equal(historical[field], sample[field]);
 assert.deepEqual(historical.editorialGuide, sample.editorialGuide);
 assert.equal(result.records.length, 0); // Never relabel an October observation as current.
 assert.equal(result.writes, 0);
 assert.equal(JSON.stringify(sample), before);
});

test('review cutoff is exact, valid wallet remains until cutoff', () => {
 const cutoff = Date.parse(sample.sourceWalletOffers.reviewUntil);
 assert.equal(expireWalletOffers(sample, {now: cutoff - 1}).sourceWalletOffers.offers.length, 3);
 assert.equal(expireWalletOffers(sample, {now: cutoff}).sourceWalletOffers, null);
});

test('31/10 offer windows expire independently of a later review date, in Vietnam time', () => {
 const record = structuredClone(sample);
 record.sourceWalletOffers.reviewUntil = '2026-11-08T00:00:00Z';
 const cutoff = Date.parse('2026-11-01T00:00:00+07:00');
 assert.equal(expireWalletOffers(record, {now: cutoff - 1}).sourceWalletOffers.offers.length, 3);
 assert.equal(expireWalletOffers(record, {now: cutoff}).sourceWalletOffers, null);
 assert.equal(expireWalletOffers(record, {now}).sourceWalletOffers, null);
});

test('mixed wallet keeps unexpired offers and hides expired or undated offers', () => {
 const record = structuredClone(sample);
 record.sourceWalletOffers.reviewUntil = '2026-11-08T00:00:00Z';
 record.sourceWalletOffers.offers.push({label: 'Structural boundary case', expires_at: '2026-11-07T05:00:00Z'}, {label: 'No expiry'});
 const result = expireWalletOffers(record, {now});
 assert.equal(result.sourceWalletOffers.offers.length, 1);
 assert.deepEqual(result.walletOffersState, {status: 'AVAILABLE', hidden: 4});
 assert.equal(result.sourceWalletOffers.offers[0].expires_at, '2026-11-07T05:00:00Z');
 assert.equal(expireWalletOffers(record, {now: Date.parse('2026-11-07T05:00:00Z')}).sourceWalletOffers, null);
});

test('missing, malformed, future or inverted review times fail closed; no-wallet records keep actions', () => {
 for (const patch of [{reviewUntil: null}, {reviewUntil: 'bad'}, {reviewUntil: '2026-11-08'},
  {observedAt: '2026-11-08T00:00:00Z'}, {reviewUntil: sample.observedAt}]) {
  assert.equal(expireWalletOffers({...sample, sourceWalletOffers: {...sample.sourceWalletOffers, ...patch}}, {now}).sourceWalletOffers, null);
 }
 assert.deepEqual(expireWalletOffers({id: 'plain', goPath: '/go/existing'}, {now}), {id: 'plain', goPath: '/go/existing'});
 assert.throws(() => expireWalletOffers(sample, {now: NaN}), /CLOCK_INVALID/);
});

test('AccessTrade 143 is HELD by default; only boolean true unlocks the job-local guard', () => {
 assert.equal(permissions.lazada_at_approved, false);
 const original = JSON.stringify(permissions);
 for (const flag of [undefined, false, null, 'true', 1]) {
  const result = run(undefined, flag);
  assert.equal(result.status, 'HELD');
  assert.equal(result.records.length, 0);
  assert.equal(result.held[0].reason, 'AT_CAMPAIGN_143_PENDING');
 }
 assert.equal(run(undefined, true).records.length, 1);
 assert.equal(run().held[0].reason, 'AT_CAMPAIGN_143_PENDING');
 assert.equal(JSON.stringify(permissions), original);
 // 14/11 policy: AccessTrade approved campaign 143 (lazada_kol); the job-local flag above still defaults to HELD and only boolean true unlocks it.
 assert.equal(permissions.channels.lazada.campaign, 'APPROVED');
 assert.equal(permissions.channels.lazada.publication, 'ALLOWED_WITH_GUARD');
});

test('direct LazAffiliate CSV works while AccessTrade stays held and duplicate fallback preserves direct action', () => {
 for (const flag of [false, true]) {
  const result = run({csv, accessTrade: feed}, flag);
  assert.equal(result.records.length, 1);
  const record = result.records[0];
  assert.equal(record.aff_link, direct.aff_link);
  assert.equal(record.publicLinks.source, record.aff_link);
  assert.equal(record.observedPrice, sample.observedPrice);
  assert.equal(record.marketplaceEvidence, null);
  assert.equal(record.affiliateEvidence.memberId, '262501305');
  assert.equal(result.publication, 'HELD_FIXTURE');
  assert.equal(result.held[0].reason, flag ? 'DUPLICATE_PRODUCT' : 'AT_CAMPAIGN_143_PENDING');
 }
});

test('direct JSON feed requires issued link and correct member; cannot use AT to bypass approval', () => {
 assert.equal(run({lazaffiliate: directFeed({})}).records.length, 1);
 for (const patch of [{member_id: '123'}, {aff_link: undefined}, {aff_link: direct.product_url},
  {aff_link: 'https://s.lazada.vn/s.TESTONLY?bad=1'}, {aff_link: feed.data[0].aff_link}]) {
  assert.equal(run({lazaffiliate: directFeed(patch)}).records.length, 0);
 }
});

test('approval does not bypass publisher, campaign or exact destination checks', () => {
 const issued = feed.data[0].aff_link;
 for (const aff_link of [undefined, feed.data[0].url, issued.replace('7056405346456083290', '123'),
  issued.replace('5087153089503673507', '143'), issued.replace('s14772687954.html', 's999.html'),
  issued + '&url=https%3A%2F%2Fexample.com', issued + '&extra=1']) {
  const result = run({accessTrade: at({aff_link})}, true);
  assert.equal(result.records.length, 0, String(aff_link));
  assert.ok(result.held.length);
 }
 assert.equal(run(undefined, true).records[0].publicLinks.source, issued);
});

test('source identity, currency, price and actual capture time are required', () => {
 for (const patch of [{domain: 'shopee.vn'}, {product_id: '999'}, {currency: 'USD'},
  {discount: 0}, {discount: -1}, {image: null}, {name: '<script>'},
  {name: 'Thực phẩm chức năng'}, {observed_at: sample.observedAt},
  {observed_at: '2026-11-07T05:00:00Z'}, {update_time: '07-11-2026T10:30:00'},
  {update_time: '21-10-2026T09:48:26'}, {update_time: 'invalid'}]) {
  assert.equal(run({accessTrade: at(patch)}, true).records.length, 0, JSON.stringify(patch));
 }
 const record = run(undefined, true).records[0];
 assert.equal(record.observedAt, '2026-11-07T03:00:00.000Z');
 assert.equal(record.source_updated_at, '2026-11-07T02:00:00.000Z');
 assert.equal(record.priceScope, 'PARTNER_FEED_NOT_WALLET_PRICE');
 assert.equal(record.listingPrice, feed.data[0].price);
 assert.equal(record.discountEvidence.salePrice, feed.data[0].discount);
 for (const key of ['rating', 'stock', 'productSold', 'countdown', 'discountRate']) assert.equal(key in record, false);
});

test('current feed strips old wallet block without rejecting the valid product', () => {
 const row = {sourceWalletOffers: {...sample.sourceWalletOffers, sourceUrl: feed.data[0].url}};
 const record = run({accessTrade: at(row)}, true).records[0];
 assert.equal(record.sourceWalletOffers, null);
 assert.equal(record.observedPrice, 187000);
 assert.equal(record.walletOffersState.status, 'EXPIRED');
 const wallet = {...sample.sourceWalletOffers, reviewUntil: '2026-11-08T00:00:00Z',
  offers: [{label: 'Structural case', expires_at: '2026-11-08T00:00:00Z'}]};
 const mismatch = run({accessTrade: at({sourceWalletOffers: wallet})}, true).records[0];
 assert.equal(mismatch.sourceWalletOffers, null);
 assert.equal(mismatch.walletOffersState.reason, 'WALLET_PRODUCT_MISMATCH');
 wallet.sourceUrl = feed.data[0].url;
 const active = run({accessTrade: at({sourceWalletOffers: wallet})}, true).records[0];
 assert.equal(active.sourceWalletOffers.offers.length, 1);
 assert.equal(active.sourceWalletOffers.sourceUrl, active.aff_link);
});

test('CSV handles BOM, CRLF, quoted commas/newlines/quotes; rejects ambiguous layouts and malformed rows', () => {
 assert.equal(parseLazAffiliateCsv('\uFEFF' + csv.replace(/\n/g, '\r\n'))[0].name, direct.name);
 const multiline = csv.replace('"UGREEN Củ sạc nhanh 20W, GaN 1C1A"', '"UGREEN, ""20W""\nGaN"');
 assert.equal(parseLazAffiliateCsv(multiline)[0].name, 'UGREEN, "20W"\nGaN');
 for (const invalid of ['', 'price,price\n1,2', csv + '"unterminated', csv.replace('187000', '"187000"oops')]) {
  assert.throws(() => parseLazAffiliateCsv(invalid), /CSV_/);
 }
 assert.equal(run({csv: csv + 'bad,row\n'}).held.at(-1).reason, 'ROW_INVALID');
});

test('invalid envelopes fail closed and input objects are never mutated', () => {
 for (const accessTrade of [{success: false, data: []}, {data: {}}, null]) assert.throws(() => run({accessTrade}), /FEED_INVALID/);
 const before = JSON.stringify(feed);
 run(undefined, true);
 assert.equal(JSON.stringify(feed), before);
 assert.throws(() => collectLazadaProducts({}, {now: NaN}), /CLOCK_INVALID/);
});

test('file runner and CLI stay offline, never write, and clean historical wallet offers', async () => {
 const result = await runLazadaFeedJob({csvFile, feedFile, snapshotFile, now});
 assert.equal(result.records.length, 1);
 assert.equal(result.held[0].reason, 'AT_CAMPAIGN_143_PENDING');
 assert.equal(result.historical[0].sourceWalletOffers, null);
 assert.equal(result.writes, 0);
 const cli = spawnSync(process.execPath, ['scripts/lazada-feed-job.mjs', '--csv', 'fixtures/lazaffiliate-export.sample.csv',
  '--snapshot', 'docs-argon/mau-Lazada.json', '--now', '2026-11-07T04:00:00Z', '--dry-run'], {encoding: 'utf8'});
 assert.equal(cli.status, 0, cli.stderr);
 const output = JSON.parse(cli.stdout);
 assert.equal(output.publication, 'HELD_FIXTURE');
 assert.equal(output.historical[0].sourceWalletOffers, null);
 assert.equal(output.writes, 0);
 await assert.rejects(runLazadaFeedJob(), /INPUT_REQUIRED/);
});

test('CLI rejects execution, approval overrides, duplicate and invalid clock arguments', () => {
 for (const args of [['--execute'], ['--lazada-at-approved', 'true'], ['--now', '2026-11-07'],
  ['--now', 'invalid'], ['--csv'], ['--feed', 'a', '--feed', 'b'], ['--dry-run', '--dry-run']]) {
  assert.throws(() => argumentsFor(args), /ARGUMENT_INVALID|CLOCK_INVALID/);
 }
 assert.equal(argumentsFor(['--config', 'local-permissions.json']).configFile, 'local-permissions.json');
});
