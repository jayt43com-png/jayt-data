import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {canonicalGroupKey, canonicalIdentity, matchCanonicalProducts} from '../lib/canonical-matcher.mjs';
import {fairPlatformInterleave, prepareOffer, PLATFORM_TARGETS} from '../lib/fair-ranking.mjs';
import {packageCatalog, packagePdp, variantKey} from '../lib/pdp-packager.mjs';
import {multiplatform105, overlapping105, now, counts} from './fixtures/multiplatform-105.mjs';
import {runPartnerOffersJob} from '../scripts/partner-offers-job.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const read = async file => JSON.parse((await readFile(new URL('../' + file, import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
const records = await multiplatform105();
const base = records.find(row => row.platform === 'shopee');
const tally = rows => Object.fromEntries([...new Set(rows.map(row => row.platform))].map(key => [key, rows.filter(row => row.platform === key).length]));

test('105 offline candidates give 6/4/4/3/3 places, independent of input order and commission', () => {
 assert.equal(records.length, 105); assert.deepEqual(tally(records), counts);
 const before = structuredClone(records), ranked = fairPlatformInterleave(records, {now}), first = ranked.slice(0, 20);
 assert.equal(ranked.length, 105);
 assert.deepEqual(tally(first), {shopee: 6, tiktokshop: 4, lazada: 4, tiki: 3, cellphones: 3});
 assert.ok(new Set(first.map(row => row.platform)).size >= 4); assert.ok(first.filter(row => row.platform === 'tiki').length <= 5);
 assert.deepEqual(records, before);
 assert.deepEqual(fairPlatformInterleave([...records].reverse().map(row => ({...row, commission: Infinity})), {now}).map(row => row.id), ranked.map(row => row.id));
 assert.equal(Object.values(PLATFORM_TARGETS).reduce((a, b) => a + b), 1);
 // This oracle rejects the Tiki-first ordering that caused the original skew.
 assert.throws(() => assert.ok(records.slice(0, 20).filter(row => row.platform === 'tiki').length <= 5), assert.AssertionError);
});

test('quota shortages never invent platforms or discard valid offers', () => {
 for (const excluded of ['shopee', 'lazada', 'tiktokshop', 'cellphones']) {
  const subset = records.filter(row => row.platform !== excluded), result = fairPlatformInterleave(subset, {now});
  assert.equal(result.length, subset.length);
  assert.ok(!result.some(row => row.platform === excluded));
  assert.ok(result.slice(0, 20).filter(row => row.platform === 'tiki').length <= 5);
 }
 const tiki = records.filter(row => row.platform === 'tiki');
 assert.equal(fairPlatformInterleave(tiki, {now}).length, 44);
 assert.deepEqual(fairPlatformInterleave([], {now}), []);
});

test('105 overlapping offers choose quota-aware representatives and keep all price comparisons', async () => {
 const offers = await overlapping105(), before = structuredClone(offers);
 const result = packageCatalog(offers, {now}), first = result.ranked.slice(0, 20);
 assert.equal(offers.length, 105); assert.equal(result.records.length, 105); assert.deepEqual(result.held, []);
 assert.equal(result.ranked.length, 21); assert.equal(new Set(result.ranked.map(row => row.canonical_group_key)).size, 21);
 assert.deepEqual(tally(first), {shopee: 6, tiktokshop: 4, lazada: 4, tiki: 3, cellphones: 3});
 for (const row of [...result.records, ...result.ranked]) {
  const payload = JSON.parse(row.pdp_payload_json);
  assert.equal(payload.comparison.length, 5);
  assert.equal(payload.comparison[0].platform, 'tiki');
  assert.equal(payload.offer.platform, row.platform); assert.equal(payload.offer.id, row.id);
  assert.equal(payload.offer.aff_link, row.aff_link);
  assert.equal(payload.alternatives.length, 3);
 }
 assert.deepEqual(offers, before);
 assert.deepEqual(packageCatalog([...offers].reverse().map(row => ({...row, commission: Infinity})), {now}).ranked
  .map(row => [row.platform, row.id]), result.ranked.map(row => [row.platform, row.id]));
 const noShopee = packageCatalog(offers.filter(row => row.platform !== 'shopee'), {now});
 assert.equal(noShopee.ranked.length, 21);
 assert.equal(new Set(noShopee.ranked.slice(0, 20).map(row => row.platform)).size, 4);
 assert.ok(noShopee.ranked.slice(0, 20).filter(row => row.platform === 'tiki').length <= 5);
});

test('same marketplace id across platforms retains both places and the current offer', () => {
 const one = {...base, id: '123', name: 'Anker A2147', brand: 'Anker', model: 'A2147'};
 const two = {...records.find(row => row.platform === 'lazada'), id: '123', name: one.name, brand: one.brand, model: one.model};
 for (const item of [one, two]) {
  const payload = JSON.parse(packagePdp(item, {now, records: [one, two, {...item}]}).pdp_payload_json);
  assert.equal(payload.comparison.length, 2);
  assert.deepEqual(new Set(payload.comparison.map(row => row.platform)), new Set(['shopee', 'lazada']));
  assert.equal(payload.offer.platform, item.platform); assert.equal(payload.offer.aff_link, item.aff_link);
 }
});

test('complete multiword editions remain distinct even with an identical ISBN', () => {
 const book = {id: 'book', isbn: '9780306406157', name: 'Book edition second revised'};
 for (const name of ['Book edition second illustrated', 'Book edition second revised 2024',
  'Book edition second revised, illustrated', 'Book edition second revised\nillustrated']) {
  assert.notEqual(canonicalGroupKey(book), canonicalGroupKey({...book, id: 'other', name}));
 }
 assert.equal(matchCanonicalProducts([book, {...book, id: 'same'}, {...book, name: 'Book edition second illustrated'}]).length, 2);
 const vietnamese = {...book, name: 'Sách ấn bản lần hai có sửa đổi'};
 assert.notEqual(canonicalGroupKey(vietnamese), canonicalGroupKey({...vietnamese, name: 'Sách ấn bản lần hai có minh họa'}));
});

test('ISBN checksum and brand plus model match; capacity, plugs and editions never share a group', () => {
 const book = {id: 'book', isbn: '978-0-306-40615-7'};
 assert.equal(canonicalGroupKey(book), canonicalGroupKey({...book, id: 'other', isbn: '0-306-40615-2'}));
 assert.equal(canonicalIdentity({...book, isbn: '9780306406158'}).base, null);
 const device = {id: 'd', name: 'Anker A2147 30W', capacity: '256GB', plug: 'EU'};
 assert.equal(canonicalGroupKey(device), canonicalGroupKey({...device, id: 'other', platform: 'lazada'}));
 for (const change of [{capacity: '512GB'}, {plug: 'US'}, {model: 'A2148'}, {capacity: undefined}]) {
  assert.notEqual(canonicalGroupKey(device), canonicalGroupKey({...device, ...change}));
 }
 for (const change of [{edition: '2024'}, {book: {coverType: 'Bìa cứng'}}, {name: 'Sách ấn bản 2024'}]) {
  assert.notEqual(canonicalGroupKey(book), canonicalGroupKey({...book, ...change}));
 }
 assert.notEqual(canonicalGroupKey({id: 'a', name: 'Ugreen 20W'}), canonicalGroupKey({id: 'b', name: 'Ugreen 20W'}));
 assert.equal(matchCanonicalProducts([device, {...device, id: 'b'}, {...device, plug: 'US'}]).length, 2);
});

test('unsafe, future, historical, expired and unpriced rows cannot fill quotas', async () => {
 for (const patch of [{aff_link: base.product_url}, {observedAt: '2026-10-01T00:00:00Z', observed_at: null},
  {observedAt: '2026-11-08T00:00:00Z', observed_at: null}, {historical: true}, {status: 'HELD'},
  {expires_at: '2026-11-07T03:00:00Z'}, {observedPrice: null, salePrice: null}, {rating: 5}, {stock: 0},
  {merchant: 'shopee-direct'}, {merchant: 'unknown-channel'}, {merchant: 'lazada'}]) {
  assert.equal(fairPlatformInterleave([{...base, ...patch}], {now}).length, 0, JSON.stringify(patch));
 }
 const historical = await read('docs-argon/mau-Tiki.json');
 assert.equal(prepareOffer(historical, {now}).record, undefined);
 const cell = (await read('test/fixtures/commerce-sample.json')).liveDeals[0];
 assert.ok(prepareOffer(cell, {now: Date.parse(cell.observedAt)}).record, 'actual captured CellphoneS field layout');
 const ranged = {...base, observedPrice: null, salePrice: null, priceKind: 'VARIANT_RANGE', priceMin: 99000, priceMax: 120000};
 assert.equal(JSON.parse(packagePdp(ranged, {now}).pdp_payload_json).offer.price, null);
});

test('comparison joins only exact products, orders by customer price and keeps affiliate sources', () => {
 const one = {...base, brand: 'Anker', model: 'A2147', plug: 'EU'};
 const two = {...records.find(row => row.platform === 'lazada'), brand: 'Anker', model: 'A2147', plug: 'EU', name: base.name};
 const other = {...two, id: 'other-plug', plug: 'US'};
 const payload = JSON.parse(packagePdp(one, {now, records: [one, two, other]}).pdp_payload_json);
 assert.equal(payload.comparison.length, 2); assert.equal(payload.comparison[0].id, one.id);
 assert.equal(payload.offer.publicLinks.source, one.aff_link);
 assert.ok(!JSON.stringify(payload).includes(one.product_url));
 const result = packageCatalog([one, two, other, {...one, id: 'brand-only', aff_link: null}], {now});
 assert.equal(result.records.length, 3); assert.equal(result.ranked.length, 2); assert.equal(result.held.length, 1);
 assert.equal(result.writes, 0);
 const grouped = [{...two, canonical_group_key: 'same'}, {...one, canonical_group_key: 'same'}];
 assert.equal(fairPlatformInterleave(grouped, {now})[0].id, one.id);
});

test('PDP keeps source details/actions, ten same-variant observations and five eligible coupons', () => {
 const item = {...base, specs: [{label: 'Công suất', value: '30W', source: 'name'}],
  pdp: {book: {author: 'Tác giả mẫu kiểm thử', coverType: 'Bìa mềm'}, shortDescription: 'Mô tả mẫu'},
  editorialGuide: {checks: ['Kiểm tra phân loại']}, publicLinks: {conditions: base.aff_link}};
 const priceObservations = Array.from({length: 12}, (_, i) => ({item_id: item.id, variant_key: variantKey(item),
  price_vnd: item.observedPrice, observed_at: `2026-11-06T${String(i).padStart(2, '0')}:00:00Z`, source_kind: 'CAPTURE', source_url: item.product_url}));
 priceObservations.push({...priceObservations[0], item_id: 'different-seller'}, {...priceObservations[0], variant_key: 'US'});
 const coupon = {item_id: item.id, platform: 'shopee', code: 'TEST', terms: 'Mã mẫu chỉ kiểm thử',
  aff_link: item.aff_link, product_url: item.product_url, observed_at: item.observedAt, expires_at: '2026-11-08T03:00:00Z'};
 const coupons = Array.from({length: 8}, (_, i) => ({...coupon, code: 'TEST' + i}));
 coupons.unshift({...coupon, code: 'EXPIRED', expires_at: '2026-11-01T00:00:00Z'}, {...coupon, code: 'WRONG', item_id: 'other'},
  {...coupon, code: 'BARE', aff_link: item.product_url}, {...coupon, code: 'FUTURE', starts_at: '2026-11-08T00:00:00Z'});
 const payload = JSON.parse(packagePdp(item, {now, priceObservations, coupons}).pdp_payload_json);
 assert.equal(payload.priceHistory.length, 10); assert.equal(payload.canDrawPriceHistory, true);
 assert.equal(payload.coupons.length, 5); assert.ok(payload.coupons.every(c => /^TEST/.test(c.code)));
 assert.deepEqual(payload.specs, item.specs); assert.equal(payload.book.author, item.pdp.book.author);
 assert.equal(payload.offer.publicLinks.conditions, item.aff_link);
 assert.deepEqual(payload.editorialGuide, item.editorialGuide);
 assert.equal(JSON.parse(packagePdp(item, {now, priceObservations: [priceObservations[0]]}).pdp_payload_json).canDrawPriceHistory, false);
});

test('source-backed partner terms survive without inventing a product price', async () => {
 const fixture = await read('fixtures/partner-offers.sample.json');
 const partners = await runPartnerOffersJob({...fixture, now, http: fixtureHttp(fixture.responses)});
 const item = partners.records[0], campaign = fixture.campaigns.data.find(c => c.id === item.provenance.campaign_id);
 const config = await read('config/campaign-permissions.json');
 config.channels[item.partner] = {domain: new URL(item.provenance.source_url).hostname, campaignId: campaign.id,
  campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'};
 const payload = JSON.parse(packagePdp(item, {now, config}).pdp_payload_json);
 assert.equal(payload.terms, item.terms); assert.deepEqual(payload.codes, item.codes);
 assert.deepEqual(payload.applicability, item.applicability); assert.equal(payload.offer.price, null);
 assert.equal(payload.offer.aff_link, item.aff_link);
 assert.throws(() => packagePdp(item, {now: Date.parse(item.conservative_time_window.stop_display_at), config}));
});

test('every payload is self contained after one SQLite row read, with missing fields explicit', async () => {
 const result = packageCatalog(records, {now});
 assert.equal(result.records.length, 105); assert.equal(result.held.length, 0);
 assert.equal(result.publication, 'HELD_FIXTURE');
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(await readFile(new URL('../migrations/v2-49-pdp-and-indexes.sql', import.meta.url), 'utf8'));
  const insert = db.prepare('INSERT INTO catalog_items (id,platform,status,pdp_payload_json,updated_at) VALUES (?,?,?,?,?)');
  for (const row of result.records) insert.run(row.id, row.platform, 'HELD', row.pdp_payload_json, row.observed_at);
  for (const row of result.records) {
   const payload = JSON.parse(db.prepare('SELECT pdp_payload_json FROM catalog_items WHERE id = ?').get(row.id).pdp_payload_json);
   for (const key of ['images', 'specs', 'book', 'editorialGuide', 'comparison', 'priceHistory', 'coupons', 'walletOffers', 'alternatives', 'missing']) assert.ok(key in payload);
   assert.ok(payload.offer.aff_link); assert.equal(payload.id, row.id);
   assert.ok(payload.alternatives.length <= 3);
   assert.equal(payload.affiliateVerification, 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED');
  }
 } finally { db.close(); }
});
