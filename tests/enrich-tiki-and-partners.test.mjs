import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fixtureHttp, readFixtureJson} from '../lib/fixture-http.mjs';
import {enrichTikiPdp, importTikiCsv} from '../scripts/enrich-tiki-pdp.mjs';
import {runPartnerOffersJob, PARTNER_OFFERS_ENDPOINT} from '../scripts/partner-offers-job.mjs';
import {campaignWitness} from '../fixtures/coffee-cross-sell.sample.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const json = async file => JSON.parse((await readFile(new URL('../' + file, import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
const tiki = await json('fixtures/tiki-pdp-api.sample.json'), partners = await json('fixtures/partner-offers.sample.json');
const baseline = await json('docs-argon/mau-Tiki.json');
const csv = await readFile(new URL('../fixtures/tiki.vn.sample.csv', import.meta.url), 'utf8');
const now = Date.parse(tiki.now), bookApi = 'https://tiki.vn/api/v2/products/397096?spid=98741';
const options = input => ({...input, now, http: fixtureHttp(input.responses)});
const bookInput = () => ({...tiki, items: [structuredClone(baseline)], now, http: fixtureHttp(tiki.responses)});
const partnerInput = () => options(structuredClone(partners));
const changeOffer = (input, mutate) => {
 const responses = structuredClone(partners.responses);
 mutate(responses[PARTNER_OFFERS_ENDPOINT].body.data[0]);
 return {...input, http: fixtureHttp(responses)};
};

test('sample Tiki book gains literal metadata without changing historical price or baseline', async () => {
 const before = structuredClone(baseline), result = await enrichTikiPdp(bookInput());
 assert.equal(result.records.length, 1); assert.deepEqual(result.held, []);
 const row = result.records[0];
 assert.deepEqual(row.pdp.book, {author: 'Tác giả mẫu kiểm thử', publisher: 'NXB mẫu kiểm thử', publicationYear: '2025', pageCount: 120, coverType: 'Bìa mềm'});
 assert.equal(row.pdp.sellerName, 'Nhà bán mẫu kiểm thử'); assert.equal(row.images.length, 2);
 assert.equal(row.pdp.source.observed_at, '2026-11-07T02:00:00.000Z');
 assert.equal(row.pdp.source.source_url, bookApi); assert.equal(row.pdp.status, 'AVAILABLE');
 assert.equal(row.observedPrice, baseline.observedPrice); assert.equal(row.observedAt, baseline.observedAt);
 assert.equal(row.historical, true); assert.equal(row.goPath, baseline.goPath);
 assert.equal(row.sourceUrl, row.aff_link); assert.equal(row.marketplaceEvidence.sourceUrl, row.aff_link);
 assert.equal(row.discountEvidence.sourceUrl, row.aff_link);
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.writes, 0);
 assert.equal(result.affiliateVerification, 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED');
 assert.deepEqual(baseline, before); assert.equal(row.rating, undefined);
});

test('electronics and tiki.vn.csv use the same bounded enrichment; RFC 4180 stays intact', async () => {
 const result = await enrichTikiPdp({...options(tiki), csv});
 assert.equal(result.records.length, 2); assert.equal(result.requests, 2);
 const device = result.records[0];
 assert.equal(device.pdp.book, null); assert.equal(device.specs[0].value, '30 W');
 assert.equal(device.pdp.shortDescription, 'Thiết bị chỉ dùng kiểm thử.');
 assert.equal(device.images.length, 2); assert.ok(!JSON.stringify(device).includes('<script>'));
 const imported = importTikiCsv('\uFEFF' + csv.replaceAll('\n', '\r\n'));
 assert.equal(imported[0].name, 'Sách mẫu, chỉ kiểm thử');
 assert.equal(importTikiCsv('url,aff_link,name\nhttps://tiki.vn/x,a,"a\n""b"""')[0].name, 'a\n"b"');
 for (const bad of ['url,url,aff_link\nx,y,z', 'name,url\nx,y', 'url,aff_link\n"unclosed,a']) assert.throws(() => importTikiCsv(bad));
 assert.deepEqual(importTikiCsv('url,aff_link\nx'), [{invalidCsvRow: true}]);
});

test('Tiki failures cannot produce mismatched, stale or unaffiliated detail records', async () => {
 for (const [mutate, reason] of [
  [p => { p.id = 9; }, 'PRODUCT_ID_MISMATCH'],
  [p => { p.current_seller.product_id = 9; }, 'SELLER_MISMATCH']
 ]) {
  const responses = structuredClone(tiki.responses); mutate(responses[bookApi].body);
  const result = await enrichTikiPdp({...bookInput(), http: fixtureHttp(responses)});
  assert.equal(result.records.length, 0); assert.equal(result.held[0].reason, reason);
 }
 for (const aff_link of [baseline.sourceUrl, tiki.goRoutes[baseline.goPath].replace('7056405346456083290', '123'),
  tiki.goRoutes[baseline.goPath].replace('4348614231480407268', '123'),
  tiki.goRoutes[baseline.goPath].replace('98741', '99999')]) {
  const result = await enrichTikiPdp({...bookInput(), items: [{...baseline, aff_link}]});
  assert.equal(result.requests, 0); assert.equal(result.held[0].reason, 'AFFILIATE_INVALID');
 }
 const result = await enrichTikiPdp({...bookInput(), goRoutes: {}});
 assert.equal(result.held[0].reason, 'AFFILIATE_INVALID');
 const partial = structuredClone(tiki.responses); partial[bookApi].body.specifications[0].attributes = [];
 const missing = await enrichTikiPdp({...bookInput(), http: fixtureHttp(partial)});
 assert.equal(missing.records[0].pdp.book.publisher, null); assert.ok(missing.records[0].pdp.missing.includes('book.pageCount'));
});

test('existing valid secondary actions survive; a book without metadata stays partial', async () => {
 const aff_link = tiki.goRoutes[baseline.goPath];
 const input = {...bookInput(), items: [{...baseline, publicLinks: {buy: aff_link, conditions: baseline.sourceUrl}}]};
 const result = await enrichTikiPdp(input);
 assert.deepEqual(result.records[0].publicLinks, {buy: aff_link, conditions: aff_link, source: aff_link});
 const invalid = await enrichTikiPdp({...input, items: [{...baseline, publicLinks: {buy: 'https://example.invalid/unaffiliated'}}]});
 assert.equal(invalid.requests, 0); assert.equal(invalid.held[0].reason, 'AFFILIATE_INVALID');
 const responses = structuredClone(tiki.responses);
 responses[bookApi].body.authors = []; responses[bookApi].body.specifications = [];
 const missing = await enrichTikiPdp({...bookInput(), http: fixtureHttp(responses)});
 assert.equal(missing.records[0].pdp.status, 'PARTIAL'); assert.equal(missing.records[0].pdp.book.author, null);
 assert.equal(missing.records[0].goPath, baseline.goPath);
});

test('at most 50 HTTP requests per cycle, including failures; duplicates do not consume calls', async () => {
 let calls = 0;
 const http = {fixtureOnly: true, async get() { calls++; throw Error('intentional failure'); }};
 const items = Array.from({length: 70}, (_, i) => {
  const sourceUrl = `https://tiki.vn/test-p${1000 + i}.html?spid=${2000 + i}`;
  return {sourceUrl, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent(sourceUrl)};
 });
 const result = await enrichTikiPdp({items, http, now});
 assert.equal(calls, 50); assert.equal(result.requests, 50);
 assert.equal(result.held.filter(r => r.reason === 'CYCLE_LIMIT').length, 20);
 const duplicate = await enrichTikiPdp({...bookInput(), items: [baseline, baseline]});
 assert.equal(duplicate.requests, 1); assert.equal(duplicate.held[0].reason, 'DUPLICATE_PRODUCT');
 for (const limit of [0, 51, NaN, 1.5]) await assert.rejects(enrichTikiPdp({...bookInput(), limit}), /TIKI_ARGUMENT_INVALID/);
});

test('offline interface rejects missing transport, redirects, invalid bodies and source clocks', async () => {
 await assert.rejects(enrichTikiPdp({items: [baseline]}), /MOCK_HTTP_REQUIRED/);
 await assert.rejects(runPartnerOffersJob(), /MOCK_HTTP_REQUIRED/);
 for (const [patch, reason] of [
  [{status: 302}, 'SOURCE_HTTP_INVALID'], [{status: 403}, 'SOURCE_HTTP_INVALID'],
  [{headers: {'content-type': 'text/html'}}, 'SOURCE_CONTENT_TYPE_INVALID'],
  [{observed_at: '2026-10-01T00:00:00Z'}, 'SOURCE_TIME_INVALID'],
  [{observed_at: '2026-11-08T00:00:00Z'}, 'SOURCE_TIME_INVALID'],
  [{observed_at: '2026-11-07T02:00:00'}, 'SOURCE_TIME_INVALID'],
  [{body: 'x'.repeat(4 * 1024 * 1024 + 1)}, 'SOURCE_BODY_INVALID']
 ]) {
  const response = {...tiki.responses[bookApi], ...patch};
  await assert.rejects(readFixtureJson(fixtureHttp({[bookApi]: response}), bookApi, now), new RegExp(reason));
 }
 const malformed = structuredClone(tiki.responses); malformed[bookApi].body = '{bad json';
 const result = await enrichTikiPdp({...bookInput(), http: fixtureHttp(malformed)});
 assert.equal(result.held[0].reason, 'TIKI_ENRICH_FAILED');
});

test('Highlands, TCH and Kim Dong preserve exact terms, hours, source times and affiliate actions', async () => {
 const input = partnerInput(), before = structuredClone(input.campaigns);
 const result = await runPartnerOffersJob(input);
 assert.deepEqual(result.held, []); assert.equal(result.records.length, 3); assert.equal(result.complete, true);
 const [highlands, tch, books] = result.records;
 assert.equal(highlands.category, 'Quán/Địa điểm'); assert.equal(books.category, 'Sách');
 assert.equal(highlands.applicability.hours, '09:00-11:00'); assert.equal(tch.applicability.hours, '14:00-16:00');
 assert.match(highlands.applicability.locations, /Đà Nẵng/); assert.match(highlands.terms, /không cộng ưu đãi khác/);
 assert.equal(highlands.conservative_time_window.provider_timezone, 'EXPLICIT_SOURCE_OFFSET');
 assert.equal(tch.conservative_time_window.not_for_countdown, true);
 for (const row of result.records) {
  assert.equal(row.publicLinks.source, row.aff_link); assert.equal(row.sourceUrl, row.aff_link);
  assert.equal(new URL(row.aff_link).searchParams.get('url'), row.provenance.source_url);
  assert.equal(row.observed_at, '2026-11-07T02:00:00.000Z');
  for (const field of ['rating', 'sold', 'stock', 'countdown', 'observedPrice']) assert.equal(row[field], undefined);
 }
 assert.equal(result.writes, 0); assert.equal(result.publication, 'HELD_FIXTURE');
 assert.deepEqual(input.campaigns, before);
 assert.equal(result.availability.find(r => r.partner === 'samsungstudent').status, 'MISSING');
 assert.equal(result.availability.find(r => r.partner === 'vexere').reason, 'NO_VERIFIED_OFFER_IN_FIXTURE');
});

test('missing conditions, hours, approval, expiry or correct affiliate hold only the affected offer', async () => {
 for (const [mutate, reason] of [
  [r => { r.status = 0; }, 'OFFER_INACTIVE'], [r => { r.content = ''; }, 'OFFER_TERMS_MISSING'],
  [r => { r.content = 'Áp dụng tại Đà Nẵng, thiếu giờ.'; }, 'CAFE_HOURS_OR_LOCATIONS_MISSING'],
  [r => { r.content = 'Chỉ dùng 09:00-11:00.'; }, 'CAFE_HOURS_OR_LOCATIONS_MISSING'],
  [r => { r.end_date = '2026-11-01T00:00:00+07:00'; }, 'OFFER_WINDOW_INVALID_OR_EXPIRED'],
  [r => { delete r.end_date; }, 'OFFER_WINDOW_INVALID_OR_EXPIRED'],
  [r => { r.aff_link = r.link; }, 'AFFILIATE_INVALID'],
  [r => { r.aff_link = r.aff_link.replace('7056405346456083290', '123'); }, 'AFFILIATE_INVALID'],
  [r => { r.aff_link = r.aff_link.replace('6709203674879803188', '123'); }, 'AFFILIATE_INVALID'],
  [r => { r.aff_link = r.aff_link.replace('test-only', 'wrong-target'); }, 'AFFILIATE_INVALID'],
  [r => { r.campaign_id = '123'; }, 'APPROVED_PARTNER_CAMPAIGN_MISSING']
 ]) {
  const result = await runPartnerOffersJob(changeOffer(partnerInput(), mutate));
  assert.equal(result.records.length, 2, reason); assert.equal(result.held[0].reason, reason);
 }
 for (const campaigns of [undefined, {...partners.campaigns, observed_at: '2026-10-01T00:00:00Z'},
  {...partners.campaigns, data: partners.campaigns.data.map(c => ({...c, approval: 'pending'}))}]) {
  const result = await runPartnerOffersJob({...partnerInput(), campaigns});
  assert.equal(result.records.length, 0); assert.equal(result.status, 'HELD');
 }
});

test('Samsung Student and Vexere work only with supplied approval/link witnesses; duplicates stay held', async () => {
 const input = structuredClone(partners), feed = input.responses[PARTNER_OFFERS_ENDPOINT].body;
 for (const [merchant, name, domain, id] of [
  ['test_student', 'Samsung Student (kiểm thử)', 'samsung.com', '9000000000000000002'],
  ['test_travel', 'Vexere (kiểm thử)', 'vexere.com', '9000000000000000003']
 ]) {
  input.campaigns.data.push({id, merchant, name, status: 1, approval: 'successful'});
  const link = 'https://' + domain + '/test-only';
  feed.data.push({...feed.data[2], id: 'TEST-' + merchant, merchant, campaign_id: id, domain, link,
   aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/' + id + '?url=' + encodeURIComponent(link)});
  input.campaignStatus.campaigns.push(campaignWitness(input.campaigns.data.at(-1), link, feed.data.at(-1).aff_link));
 }
 feed.count = feed.data.length;
 const result = await runPartnerOffersJob(options(input));
 assert.equal(result.records.length, 5); assert.deepEqual(result.held, []);
 assert.equal(result.records[3].category, 'Điện tử'); assert.equal(result.records[4].category, 'Đi lại');
 feed.data.push(feed.data[0]); feed.count++;
 assert.equal((await runPartnerOffersJob(options(input))).held[0].reason, 'DUPLICATE_OFFER');
});

test('CLI replays local fixtures and rejects live/execute arguments', () => {
 for (const [script, fixture] of [['enrich-tiki-pdp', 'tiki-pdp-api'], ['partner-offers-job', 'partner-offers']]) {
  const command = new URL('../scripts/' + script + '.mjs', import.meta.url);
  const result = spawnSync(process.execPath, [command.pathname.replace(/^\/([A-Za-z]:)/, '$1'), '--fixture',
   new URL('../fixtures/' + fixture + '.sample.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).publication, 'HELD_FIXTURE');
  const rejected = spawnSync(process.execPath, [command.pathname.replace(/^\/([A-Za-z]:)/, '$1'), '--execute'], {encoding: 'utf8'});
  assert.equal(rejected.status, 1); assert.match(rejected.stderr, /OFFLINE_FIXTURE_JOB_FAILED/);
 }
});
