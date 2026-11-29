import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {filterPartnerOffers, partnerOfferIdentity} from '../lib/partner-offer-filter.mjs';
import {semanticDuplicate} from '../lib/catalog-hygiene-and-diversity.mjs';
import {brandLogoManifest, BRANDS_24} from '../scripts/brand-logos-24.mjs';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {partnerMarketplaceSample, now} from '../fixtures/partner-marketplace.sample.mjs';
import {runPartnerOffersJob} from '../scripts/partner-offers-job.mjs';
import {runPartnerSync} from '../scripts/partner-sync-job.mjs';
import {join} from 'node:path';
import {lintWorkflow} from '../scripts/lint-workflows.mjs';
import {collectShopeeProducts} from '../scripts/shopee-product-job.mjs';
import {collectTikTokShopProducts} from '../scripts/tiktokshop-feed-job.mjs';
import {collectLazadaProducts} from '../scripts/lazada-feed-job.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const fixture = await partnerMarketplaceSample();
const run = (records = fixture.records, links = fixture.links) => filterPartnerOffers(records, {links, now, fixtureOnly: true});

// V2-11519: complete YN-01/YN-02 contracts through the existing scheduled test.
// These adapter fixtures prove offline behavior only, never live availability.
const offerSnapshot = (records, links = fixture.links) => buildSnapshot(
 {fixtureOnly: true, feeds: {records}, links}, {now, allowFixtures: true});
const offerItems = (records, shelf, links) => offerSnapshot(records, links).shelves.find(row => row.id === shelf).items;
const offerKey = row => `${row.platform}:${row.id}`;
const offerTime = offset => new Date(now + offset).toISOString();

function assertMissingOfferTerms(filter, records) {
 const result = filter(records.map(row => ({...row, terms: '', description: undefined})),
  {links: fixture.links, now, fixtureOnly: true});
 assert.deepEqual(result.records, []);
 assert.deepEqual(result.held.map(row => row.reason), records.map(() => 'OFFER_TERMS_MISSING'));
}

for (const [partner, shelf] of [['agoda', 'quick-picks'], ['vexere', 'quick-picks'],
 ['gogi', 'danang-places'], ['goldengate', 'danang-places']]) {
 const records = fixture.records.filter(row => partnerOfferIdentity(row)?.partner === partner)
  .map(row => ({...row, source: 'fixture', observed_at: row.observed_at ?? row.observedAt}));

 test(`${partner}: nguồn đủ qua job và snapshot -> giữ giá, điều kiện và affiliate từng sàn`, async () => {
  const job = await runPartnerOffersJob({records, links: fixture.links, now, fixtureOnly: true});
  assert.equal(job.status, 'READY');
  assert.equal(job.writes, 0);
  assert.deepEqual(job.held, []);
  const snapshot = offerSnapshot(job.records);
  assert.deepEqual(validateSnapshot(snapshot, schema, {now, links: fixture.links, allowFixtures: true}),
   {status: 'PASS', errors: []});
  const items = snapshot.shelves.find(row => row.id === shelf).items;
  assert.deepEqual(new Set(items.map(row => row.id)), new Set(records.map(offerKey)));
  for (const item of items) {
   const source = records.find(row => offerKey(row) === item.id);
   const link = fixture.links.find(row => row.destination_url === source.product_url);
   assert.equal(item.priceVnd, source.salePrice);
   assert.equal(item.terms, source.terms);
   assert.equal(item.expiresAt, source.expires_at);
   assert.equal(item.source.checkedAt, source.observed_at);
   assert.equal(item.goPath, link.goPath);
   assert.equal(item.source.goPath, link.goPath);
  }
  assert.doesNotMatch(JSON.stringify(items), /https?:\/\//);
 });

 test(`${partner}: thiếu điều kiện, giờ nguồn hoặc tracking cuối -> không xuất hành động`, () => {
  assertMissingOfferTerms(filterPartnerOffers, records);
  for (const patch of [{terms: '', description: undefined},
   {observed_at: undefined, observedAt: undefined}, {expires_at: undefined},
   {terms: 'Toàn quốc; không áp dụng tại Đà Nẵng'}]) {
   assert.deepEqual(offerItems(records.map(row => ({...row, ...patch})), shelf), [], JSON.stringify(patch));
  }
  assert.deepEqual(offerItems(records, shelf, []), []);
  const links = structuredClone(fixture.links);
  for (const row of records) {
   const link = links.find(entry => entry.destination_url === row.product_url);
   link.redirect_report.results[0].final_url = row.product_url;
  }
  assert.deepEqual(offerItems(records, shelf, links), []);
 });

 test(`${partner}: hết hạn đúng biên, mã trùng khác id và rỗng -> đúng hợp đồng`, () => {
  assert.deepEqual(offerItems(records.map(row => ({...row, expires_at: offerTime(0)})), shelf), []);
  const valid = offerItems(records.map(row => ({...row, expires_at: offerTime(1)})), shelf);
  assert.deepEqual(new Set(valid.map(row => row.id)), new Set(records.map(offerKey)));
  assert.ok(valid.every(row => row.expiresAt === offerTime(1)));
  const first = {...records[0], code: 'TESTONLY', terms: 'Mẫu kiểm thử: áp dụng tại Đà Nẵng, Huế.'};
  const second = {...first, id: first.id + '-other', terms: first.terms + ' Chỉ áp dụng thứ hai.'};
  assert.deepEqual(new Set(offerItems([first, first, second], shelf).map(row => row.id)),
   new Set([offerKey(first), offerKey(second)]));
  const empty = offerSnapshot([]).shelves.find(row => row.id === shelf);
  assert.equal(empty.status, 'EMPTY');
  assert.ok(empty.emptyReason);
  assert.deepEqual(empty.items, []);
 });

 test(`${partner}: nhiều bản ghi hỏng trước bản đúng -> job giữ lý do và snapshot giữ bản đúng`, async () => {
  const invalid = Array.from({length: 200}, (_, i) => ({...records[0], id: `invalid-${i}`, stock: 0}));
  const held = await runPartnerOffersJob({records: invalid, links: fixture.links, now, fixtureOnly: true});
  assert.equal(held.status, 'HELD');
  assert.equal(held.held.length, invalid.length);
  assert.ok(held.held.every(row => row.reason === 'OFFER_WINDOW_OR_STATUS_INVALID'));
  assert.deepEqual(held.records, []);
  assert.deepEqual(held.availability.find(row => row.partner === partner),
   {partner, status: 'MISSING', reason: 'NO_VERIFIED_OFFER_IN_FEED'});
  assert.deepEqual(new Set(offerItems([...invalid, ...records], shelf).map(row => row.id)),
   new Set(records.map(offerKey)));
 });
}

test('đột biến: bỏ cổng điều kiện ưu đãi -> hợp đồng bốn thương hiệu bắt được lỗi', async () => {
 const records = fixture.records.filter(row => ['agoda', 'vexere', 'gogi', 'goldengate']
  .includes(partnerOfferIdentity(row)?.partner));
 assertMissingOfferTerms(filterPartnerOffers, records);
 const url = new URL('../lib/partner-offer-filter.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 const condition = "typeof terms !== 'string' || !terms.trim()";
 assert.ok(source.includes(condition));
 const changed = source.replace(condition, 'false').replaceAll(/from '(\.\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 assert.throws(() => assertMissingOfferTerms(mutant.filterPartnerOffers, records), {code: 'ERR_ASSERTION'});
});

test('five normalized feeds extract all eleven F&B chains, Golden Gate, books and travel with verified /go links', () => {
 const result = run();
 assert.deepEqual(result.held, []);
 assert.equal(result.records.length, 75);
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  assert.equal(result.records.filter(row => row.platform === platform).length, 15);
 }
 for (const row of result.records) {
  assert.match(row.affiliateUrl, /^\/go\/snapshot-/);
  assert.equal(row.sourceUrl, row.affiliateUrl);
  assert.ok(Object.values(row.publicLinks).every(link => link === row.affiliateUrl));
  assert.equal(row.terms, fixture.records.find(source => source.id === row.id).terms);
 }
 assert.ok(result.availability.every(row => row.status === 'AVAILABLE'));
 assert.equal(filterPartnerOffers(fixture.records, {links: fixture.links, now}).records.length, 0);
});

test('unrelated products and brand names in terms do not masquerade as vouchers or book combos', () => {
 for (const title of ['Ly giữ nhiệt Highlands', 'Cà phê Phê La đóng gói', 'Áo Starbucks', 'Sách Kim Đồng lẻ', 'Combo đồ chơi Kim Đồng', 'Xe đồ chơi Vexere', 'Thẻ Agoda']) {
  assert.equal(partnerOfferIdentity({title}), null, title);
 }
 assert.equal(partnerOfferIdentity({title: 'E-voucher ăn uống', terms: 'GoGi Đà Nẵng'}), null);
 assert.equal(partnerOfferIdentity({title: 'E-voucher PHE LA'}).partner, 'phela');
 assert.equal(partnerOfferIdentity({title: 'Combo thiếu nhi', publisher: 'NXB Kim Đồng', category: 'Sách'}).partner, 'kimdong');
 assert.deepEqual(partnerOfferIdentity({title: 'Combo bộ sách thiếu nhi', brand: 'Nhà sách', publisher: 'NXB Kim Đồng'}),
  {partner: 'kimdong', shelf: 'books'});
});

test('expired, future, missing locality, no tracking, wrong publisher and ambiguous routes are held', () => {
 const original = fixture.records[0];
 for (const patch of [
  {expires_at: new Date(now).toISOString()}, {observed_at: new Date(now + 1).toISOString()},
  {not_before: new Date(now + 1).toISOString()}, {stock: 0}, {status: 'EXPIRED'},
  {terms: ''}, {terms: 'Chỉ dùng tại Hà Nội'}, {terms: 'Toàn quốc, trừ Đà Nẵng'},
  {aff_link: original.source_url}, {aff_link: original.aff_link.replace('7056405346456083290', '123')}
 ]) assert.equal(run([{...original, ...patch}]).records.length, 0, JSON.stringify(patch));
 assert.equal(run([original], []).records.length, 0);
 const links = structuredClone(fixture.links);
 links.forEach(link => {link.redirect_report.results[0].final_url = link.destination_url;});
 assert.equal(run([original], links).records.length, 0);
 assert.equal(run([original], [...fixture.links, fixture.links[0]]).records.length, 0);
 assert.equal(run([original, original]).records.length, 1);
 assert.ok(run([]).availability.every(row => row.reason === 'NO_VERIFIED_OFFER_IN_FEED'));
});

test('all source validity windows apply and the snapshot retains the earliest cutoff', () => {
 const original = fixture.records[0];
 const expired = new Date(now).toISOString(), future = new Date(now + 1).toISOString();
 for (const field of ['expiresAt', 'provider_expires_at', 'provider_end_time', 'end_at', 'ends_at']) {
  for (const value of [expired, 'invalid-date']) {
   assert.equal(run([{...original, [field]: value}]).records.length, 0, field + ':' + value);
  }
 }
 assert.equal(run([{...original, conservative_time_window: {stop_display_at: expired}}]).records.length, 0);
 for (const patch of [
  {not_before: future}, {provider_start_time: future},
  {conservative_time_window: {not_before: future}},
  {not_before: new Date(now - 1000).toISOString(), provider_start_time: future}
 ]) assert.equal(run([{...original, ...patch}]).records.length, 0);
 const cutoff = new Date(now + 60000).toISOString();
 const records = [{...original, provider_end_time: cutoff}];
 assert.equal(run(records).records[0].expires_at, cutoff);
 const snapshot = buildSnapshot({fixtureOnly: true, feeds: {records}, links: fixture.links}, {now, allowFixtures: true});
 const items = snapshot.shelves.find(shelf => shelf.id === 'danang-places').items;
 assert.equal(items.length, 1);
 assert.equal(items[0].expiresAt, cutoff);
 assert.equal(buildSnapshot({fixtureOnly: true, feeds: {records}, links: fixture.links},
  {now: Date.parse(cutoff), allowFixtures: true}).shelves.find(shelf => shelf.id === 'danang-places').items.length, 0);
});

const normalize = raw => {
  const feed = {fixtureOnly: true, observed_at: raw.observed_at, data: [raw]};
  if (raw.platform === 'shopee') return collectShopeeProducts(feed, {now}).records;
  if (raw.platform === 'tiktokshop') return collectTikTokShopProducts(feed, {now}).records;
  if (raw.platform === 'lazada') return collectLazadaProducts({lazaffiliate: feed}, {now}).records;
  const {record} = parseDealRow(raw, raw.domain, [], now);
  return record ? [{...record, id: raw.platform + '-' + raw.product_id, platform: raw.platform,
   product_url: raw.product_url, aff_link: record.affiliate_url, fixtureOnly: true}] : [];
};

test('all five adapters retain source brand and publisher for generic voucher and book titles', () => {
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  const raw = fixture.raw.find(row => row.platform === platform);
  for (const patch of [
   {name: 'E-voucher ăn uống', title: 'E-voucher ăn uống', brand: 'GoGi', expected: 'gogi'},
   {name: 'Combo bộ sách thiếu nhi', title: 'Combo bộ sách thiếu nhi', brand: 'Nhà sách', publisher: 'NXB Kim Đồng', expected: 'kimdong'}
  ]) {
   const {expected, ...identity} = patch;
   const result = run(normalize({...raw, ...identity}));
   assert.equal(result.records.length, 1, platform + ':' + expected);
   assert.equal(result.records[0].partner, expected);
   assert.match(result.records[0].affiliateUrl, /^\/go\/snapshot-/);
  }
 }
});

test('all five adapters retain provider cutoffs and starts before the offer publication gate', () => {
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  const raw = fixture.raw.find(row => row.platform === platform);
  assert.equal(run(normalize(raw)).records.length, 1, platform);
  for (const field of ['expires_at', 'expiresAt', 'provider_expires_at', 'provider_end_time', 'end_at', 'ends_at']) {
   for (const value of [new Date(now).toISOString(), 'invalid-date', '']) {
    assert.equal(run(normalize({...raw, [field]: value})).records.length, 0, platform + ':' + field + ':' + value);
   }
   const cutoff = new Date(now + 60000).toISOString();
   assert.equal(run(normalize({...raw, [field]: cutoff})).records[0].expires_at, cutoff, platform + ':' + field);
  }
  for (const patch of [
   {provider_start_time: new Date(now + 1).toISOString()},
   {conservative_time_window: {not_before: new Date(now + 1).toISOString()}},
   {conservative_time_window: {stop_display_at: new Date(now).toISOString()}}
  ]) assert.equal(run(normalize({...raw, ...patch})).records.length, 0, platform + ':' + JSON.stringify(patch));
 }
});

test('source exclusions and unconfirmed Da Nang applicability override city or nationwide mentions', () => {
 const original = fixture.records[0];
 for (const terms of [
  'Toàn quốc, không áp dụng ở Đà Nẵng', 'Toàn quốc, ngoại trừ thành phố Đà Nẵng',
  'Toàn quốc, loại trừ khu vực Đà Nẵng', 'Toàn quốc, trừ TP. Đà Nẵng',
  'Chưa xác nhận áp dụng tại Đà Nẵng', 'Chưa hỗ trợ tại Đà Nẵng',
  'Toàn quốc; Đà Nẵng: không áp dụng'
 ]) {
  const result = run([{...original, terms}]);
  assert.equal(result.records.length, 0, terms);
  assert.equal(result.held[0].reason, 'DANANG_APPLICABILITY_MISSING', terms);
 }
 for (const terms of ['Áp dụng tại Đà Nẵng', 'Áp dụng toàn quốc', 'Áp dụng tại thành phố Đà Nẵng']) {
  assert.equal(run([{...original, terms}]).records.length, 1, terms);
 }
});

test('snapshot projects approved offers into existing shelves; source and buy paths never expose external links', () => {
 const snapshot = buildSnapshot({fixtureOnly: true, feeds: {records: fixture.records}, links: fixture.links}, {now, allowFixtures: true});
 const items = snapshot.shelves.flatMap(shelf => shelf.items);
 for (const shelf of ['danang-places', 'danang-coffee', 'books', 'quick-picks']) {
  assert.ok(snapshot.shelves.find(row => row.id === shelf).items.length, shelf);
 }
 // Keep all 75 offers: each platform has its own buying action and tracking link.
 // Travel offers also need source identity and conditions before merging.
 const offerIds = new Set(items.filter(item => item.goPath).map(item => item.id));
 assert.equal(offerIds.size, 75);
 for (const [id, count] of [['danang-places', 35], ['danang-coffee', 25], ['books', 5], ['quick-picks', 10]]) {
  assert.equal(snapshot.shelves.find(shelf => shelf.id === id).items.length, count, id);
 }
 const expected = fixture.records;
 assert.deepEqual(offerIds, new Set(expected.map(row => row.platform + ':' + row.id)));
 assert.ok(items.every(item => !item.goPath || item.source.goPath === item.goPath && /^\/go\/snapshot-/.test(item.goPath)));
 assert.ok(!JSON.stringify(snapshot).includes('go.isclix.com'));
 assert.ok(items.every(item => !JSON.stringify(item.source).includes('https://')));
 const noLinks = buildSnapshot({fixtureOnly: true, feeds: {records: fixture.records}}, {now, allowFixtures: true});
 assert.ok(noLinks.shelves.every(shelf => !shelf.items.length));
});

test('snapshot preserves Vexere tickets with equal titles/prices but distinct routes or conditions', () => {
 const tickets = fixture.records.filter(row => /Vexere/.test(row.name));
 const first = {...tickets[0], route: 'Đà Nẵng → Huế', terms: 'Điều kiện giả lập: thứ hai.'};
 const records = [first,
  {...tickets[1], route: 'Đà Nẵng → Hội An', terms: first.terms},
  {...tickets[2], route: first.route, terms: 'Điều kiện giả lập: thứ ba.'},
  {...tickets[3], route: first.route, terms: first.terms},
  {...first, id: first.id + '-duplicate'}];
 const snapshot = buildSnapshot({fixtureOnly: true, feeds: {records}, links: fixture.links}, {now, allowFixtures: true});
 const items = snapshot.shelves.find(shelf => shelf.id === 'quick-picks').items;
 assert.deepEqual(new Set(items.map(item => item.id)), new Set(records.slice(0, 4).map(row => row.platform + ':' + row.id)));
 assert.ok(items.every(item => /^\/go\/snapshot-/.test(item.goPath) && item.source.goPath === item.goPath));
 assert.equal(items.filter(item => item.terms === first.terms).length, 3);
});

test('snapshot keeps both tickets when only descriptions distinguish their routes or conditions', () => {
 const source = fixture.records.find(row => /Vexere/.test(row.name));
 const first = {...source, description: 'Tuyến giả lập: Đà Nẵng → Huế.'};
 for (const description of ['Tuyến giả lập: Đà Nẵng → Hội An.', 'Điều kiện giả lập: chỉ đi thứ ba.']) {
  const second = {...first, id: first.id + '-description', description};
  const snapshot = buildSnapshot({fixtureOnly: true, feeds: {records: [first, second,
   {...first, id: first.id + '-duplicate'}]}, links: fixture.links}, {now, allowFixtures: true});
  const items = snapshot.shelves.find(shelf => shelf.id === 'quick-picks').items;
  assert.deepEqual(items.map(item => item.id).sort(), [first, second].map(row => row.platform + ':' + row.id).sort());
  assert.ok(items.every(item => /^\/go\/snapshot-/.test(item.goPath) && item.source.goPath === item.goPath));
 }
});

test('BS-04 inventory contains exactly the 24 named brands and honest missing source/license fields', async () => {
 const manifest = brandLogoManifest();
 assert.equal(manifest.total, 24); assert.equal(manifest.brands.length, 24);
 assert.equal(new Set(manifest.brands.map(row => row.id)).size, 24);
 assert.ok(!BRANDS_24.some(([id]) => ['agoda', 'thecoffeehouse'].includes(id)));
 assert.equal(manifest.display.preserveAspectRatio, 'xMidYMid meet');
 for (const row of manifest.brands) {
  assert.equal(row.status, 'CHUA_CO');
  for (const field of ['svgPath', 'sourceUrl', 'license', 'licenseSourceUrl', 'viewBox', 'aspectRatio']) assert.equal(row[field], null);
 }
 assert.deepEqual(JSON.parse(await readFile(new URL('../state/out/brand-logos-24.json', import.meta.url), 'utf8')), manifest);
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.deepEqual(lintWorkflow('feed-jobs.yml', workflow), []);
 assert.match(workflow, /node scripts\/brand-logos-24.mjs/);
});

test('adapter fixtures bind source identity, conditions and final tracking to each individual offer', async () => {
 assert.equal(new Set(fixture.links.map(row => row.destination_url)).size, 75);
 assert.equal(new Set(fixture.links.map(row => row.aff_link)).size, 75);
 for (const row of fixture.records) {
  const raw = fixture.raw.find(source => source.platform === row.platform && source.product_url === row.source_url);
  assert.ok(raw, row.id);
  assert.equal(row.name, raw.name);
  assert.equal(row.terms, raw.terms);
  assert.equal(row.expires_at, raw.expires_at);
  assert.equal(fixture.links.find(link => link.destination_url === row.source_url).aff_link, row.aff_link);
 }
 const result = await runPartnerOffersJob({...fixture, now});
 assert.equal(result.records.length, 75); assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(run(result.records).records.length, 75, 'validated /go actions survive a second gate');
 const [row] = fixture.records;
 const other = fixture.links[1];
 assert.equal(run([{...row, aff_link: other.aff_link, publicLinks: {source: other.aff_link}}]).records.length, 0);
 const links = structuredClone(fixture.links);
 links[0].redirect_report.results[0].final_url = links[1].redirect_report.results[0].final_url;
 assert.equal(run([row], links).records.length, 0);
});

test('scheduled permitted-source sync feeds the offer job and snapshot, retaining rollback and original expiry', async () => {
 const root = await mkdtemp(new URL('../.tmp-partner-offers-', import.meta.url));
 const source = JSON.parse(await readFile(new URL('../fixtures/partner-sync.sample.json', import.meta.url), 'utf8'));
 const shopee = fixture.raw.find(row => row.platform === 'shopee' && /Highlands/.test(row.name));
 const tiktok = fixture.raw.find(row => row.platform === 'tiktokshop' && /Vexere/.test(row.name));
 let broken = false;
 const fetchImpl = async value => {
  const url = new URL(value);
  if (url.hostname === 'api.accesstrade.vn') {
   if (broken && url.pathname !== '/v1/campaigns') return new Response('', {status: 403});
   const data = url.pathname === '/v1/campaigns' ? source.campaigns : url.pathname === '/v1/datafeeds' ? [shopee] : [tiktok];
   return Response.json({data});
  }
  if (url.hostname === 'go.isclix.com') {
   const final = new URL(url.searchParams.get('url')); final.searchParams.set('af_siteid', '7056405346456083290');
   return new Response(null, {status: 302, headers: {location: final.href}});
  }
  return new Response('<title>TESTONLY offer</title>', {headers: {'content-type': 'text/html'}});
 };
 try {
  const options = {root, env: {ACCESSTRADE_API_TOKEN: 'test-only'}, now, fetchImpl};
  const report = await runPartnerSync(options);
  assert.equal(report.sources['at-shopee'].status, 'READY');
  const input = await snapshotInputs({root, now});
  assert.equal(input.feeds.partnerRecords.length, 2);
  assert.ok(input.feeds.partnerRecords.every(row => row.affiliateUrl.startsWith('/go/snapshot-')));
  const snapshot = buildSnapshot(input, {now});
  assert.equal(snapshot.shelves.find(shelf => shelf.id === 'danang-coffee').items.length, 1);
  // 13/11: one item lives on one shelf; quick-picks no longer copies the deals shelf.
  assert.equal(snapshot.shelves.find(shelf => shelf.id === 'quick-picks').items.length, 0);
  assert.equal(snapshot.shelves.find(shelf => shelf.id === 'danang-coffee').items[0].expiresAt, shopee.expires_at);
  const file = join(root, 'state/cloud/partners/accepted.json'), before = await readFile(file, 'utf8');
  broken = true;
  await runPartnerSync({...options, now: now + 60000});
  assert.equal(await readFile(file, 'utf8'), before);
  assert.equal((await snapshotInputs({root, now: now + 60000})).feeds.partnerRecords.length, 2);
  const expired = buildSnapshot(input, {now: Date.parse(shopee.expires_at)});
  assert.equal(expired.shelves.find(shelf => shelf.id === 'danang-coffee').items.length, 0);
  broken = false; delete shopee.expires_at;
  await runPartnerSync(options);
  const noExpiry = await snapshotInputs({root, now});
  assert.ok(!noExpiry.feeds.partnerRecords.some(row => row.platform === 'shopee'));
 } finally { await rm(root, {recursive: true, force: true}); }
});
