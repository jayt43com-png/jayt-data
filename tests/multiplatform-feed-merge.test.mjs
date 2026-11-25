import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 appendHistoryCandidates,
 candidateLinkRecords,
 mergeSnapshotFeeds,
 publicationGate,
 verifyCandidateLinks
} from '../scripts/cloud-feed-jobs.mjs';
import {guardRecord, guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {tiktokWatchRecords, TIKTOK_ACCOUNT, TIKTOK_CAMPAIGN} from '../lib/tiktok-watch.mjs';

const PUBLISHER_ID = '7056405346456083290';
const LAZADA_CAMPAIGN = '5087153089503673507';
const NOW = Date.parse('2026-11-25T06:00:00.000Z');
const OBSERVED_ISO = new Date(NOW - 2 * 3600000).toISOString();

function lazadaOffer(index, overrides = {}) {
 const id = String(2600000000 + index);
 return {
  product_id: id,
  sku_id: String(13000000000 + index),
  name: `Sản phẩm Lazada hạng B số ${index}`,
  name_vi: `Sản phẩm Lazada hạng B chính hãng số ${index}`,
  price_vnd: 80000 + index * 10000,
  listing_price_vnd: 150000 + index * 10000,
  sale_pct_declared: 15 + (index % 5) * 5,
  seller: `Shop Lazada ${index}`,
  image: `https://filebroker-cdn.lazada.vn/kf/Sdemo${index}.jpg`,
  product_url: `https://www.lazada.vn/products/pdp-i${id}-s1300${index}.html`,
  aff_link: `https://s.lazada.vn/s.demo${index}`,
  verified_at: OBSERVED_ISO,
  ...overrides
 };
}

function tiktokFeedRow(index, overrides = {}) {
 const id = String(1735314245388370000n + BigInt(index));
 return {
  id,
  title: `Sản phẩm TikTok bậc C chính hãng ${index}`,
  units_sold: 30 + index * 10,
  original_price: {currency: 'VND', minimum_amount: String(45000 + index * 5000), maximum_amount: String(45000 + index * 5000)},
  detail_link: `https://shop.tiktok.com/view/product/${id}?region=VN&local=en`,
  main_image_url: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/demo${index}.webp`,
  shop: {name: `Shop TikTok ${index}`},
  has_inventory: true,
  sales_price: {currency: '', minimum_amount: '', maximum_amount: ''},
  ...overrides
 };
}

function makeVerifiedLink(record) {
 const platform = record.platform;
 const destination_url = record.product_url;
 const aff_link = record.affiliate_url ?? record.aff_link;
 const final_url = platform === 'tiktokshop'
  ? `https://click.accesstrade.vn/adv.php?rk=demo${record.id}`
  : `${destination_url}?af_siteid=${PUBLISHER_ID}`;
 return {
  platform,
  destination_url,
  aff_link,
  status: 'verified',
  fixtureOnly: false,
  goPath: '/go/snapshot-' + createHash('sha256').update(String(aff_link)).digest('hex').slice(0, 24),
  redirect_report: {
   schema: 'jayt-redirect-evidence-v1',
   mode: 'HOST',
   fixtureOnly: false,
   channel: platform,
   checked_at: OBSERVED_ISO,
   results: [{
    source_url: destination_url,
    start_url: aff_link,
    final_url,
    ...(platform === 'tiktokshop' ? {destination_url: `${destination_url}&utm_source=accesstrade&aff_sid=AbCdEfGhIjKlMnOpQrSt12345`} : {}),
    status: 'PASS',
    http_status: 200,
    page_check: 'URL_REACHED',
    steps: platform === 'tiktokshop'
     ? [
       {url: aff_link, status: 302, location: 'https://go.isclix.com/deep_link/v2/1/' + PUBLISHER_ID + '?url=' + encodeURIComponent(destination_url)},
       {url: 'https://go.isclix.com/deep_link/v2/1/' + PUBLISHER_ID + '?url=' + encodeURIComponent(destination_url), status: 302, location: final_url},
       {url: final_url, status: 200, location: null}
      ]
     : [
       {url: aff_link, status: 302, location: final_url},
       {url: final_url, status: 200, location: null}
      ]
   }]
  }
 };
}

async function withTempDir(fn) {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-multiplatform-merge-'));
 try { await fn(dir); } finally { await rm(dir, {recursive: true, force: true}); }
}

test('dương: nạp >=5 Lazada hạng B + giữ >=8 TikTok bậc C qua mergeSnapshotFeeds và đủ link trong links', async () => withTempDir(async root => {
 const outDir = join(root, 'state', 'out');
 const lazadaDir = join(root, 'state', 'inbox', 'lazada-affiliate');
 await mkdir(outDir, {recursive: true});
 await mkdir(lazadaDir, {recursive: true});

 const lazadaOffers = Array.from({length: 6}, (_, i) => lazadaOffer(i + 1));
 await writeFile(join(lazadaDir, 'lazada-portal-offers-2026-11-25.json'), JSON.stringify({
  schema: 'lazada-portal-offers-v1',
  platform: 'lazada',
  observed_at: OBSERVED_ISO,
  offers: lazadaOffers
 }));

 const catalog = {records: []};
 await appendHistoryCandidates(catalog, {now: NOW, directory: outDir});
 const lazadaRecords = catalog.records.filter(r => r.platform === 'lazada');
 assert.ok(lazadaRecords.length >= 5, `cần >=5 món Lazada hạng B, thực tế ${lazadaRecords.length}`);
 for (const row of lazadaRecords) {
  assert.equal(row.domain, 'lazada.vn');
  assert.equal(row.platform, 'lazada');
  assert.equal(row.listing_price_vnd, null);
  assert.ok(row.sale_pct_declared >= 10 && row.sale_pct_declared <= 50);
  assert.ok(row.affiliate_url.startsWith(`https://go.isclix.com/deep_link/${PUBLISHER_ID}/${LAZADA_CAMPAIGN}?url=`));
  assert.equal(new URL(row.affiliate_url).searchParams.get('url'), row.product_url);
  assert.equal(guardRecord(row, {now: NOW}).status, 'AVAILABLE');
 }

 const watch = tiktokWatchRecords(Array.from({length: 10}, (_, i) => tiktokFeedRow(i + 1)), {now: NOW});
 assert.ok(watch.records.length >= 8, `cần >=8 món TikTok bậc C, thực tế ${watch.records.length}`);

 const pending = candidateLinkRecords(catalog.records, {records: watch.records}, new Set());
 assert.equal(pending.length, lazadaRecords.length + watch.records.length);
 const http = {
  async get(url) {
   const parsed = new URL(url);
   if (parsed.hostname === 'go.isclix.com') {
    const dest = parsed.searchParams.get('url');
    if (parsed.pathname.includes('/' + TIKTOK_CAMPAIGN)) {
     return {status: 302, headers: {location: `https://click.accesstrade.vn/adv.php?rk=demo`}};
    }
    return {status: 302, headers: {location: `${dest}?af_siteid=${PUBLISHER_ID}`}};
   }
   if (parsed.hostname === 'click.accesstrade.vn') {
    const tik = watch.records[0];
    const match = pending.find(r => parsed.searchParams.get('rk') === 'demo') ?? tik;
    return {status: 200, page_check: 'URL_REACHED', destination_url: `${match.product_url}&utm_source=accesstrade&aff_sid=AbCdEfGhIjKlMnOpQrSt12345`};
   }
   return {status: 200, page_check: 'URL_REACHED'};
  }
 };
 // Verify Lazada links via publicationGate and verify candidateLinkRecords covers both platforms.
 const lazadaGate = await publicationGate({
  records: pending.filter(r => r.platform === 'lazada'),
  guard: guardFeed(pending.filter(r => r.platform === 'lazada'), {now: NOW}),
  total_rows: lazadaRecords.length
 }, {now: NOW, minimumRecords: 5, http});
 assert.equal(lazadaGate.snapshotLinks.length, lazadaRecords.length);

 const tiktokLinks = watch.records.map(r => makeVerifiedLink(r));
 const allLinks = [...lazadaGate.snapshotLinks, ...tiktokLinks];

 const merged = mergeSnapshotFeeds(
  {
   catalog,
   tiktokWatch: {schema: 'tiktok-watch-v1', observed_at: OBSERVED_ISO, records: watch.records},
   listings: {schema: 'shopee-listings-v1', listings: []},
   links: allLinks
  },
  null,
  {},
  {},
  {now: NOW}
 );

 assert.ok((merged.tiktokWatch?.records?.length ?? 0) >= 8, 'mergeSnapshotFeeds phải giữ tiktokWatch >=8 món');
 assert.ok(Array.isArray(merged.listings?.listings), 'mergeSnapshotFeeds phải giữ listings');
 const mergedDestinations = new Set((merged.links ?? []).map(l => l.destination_url));
 for (const row of lazadaRecords) assert.ok(mergedDestinations.has(row.product_url), `thiếu link Lazada ${row.product_url}`);
 for (const row of watch.records) {
  assert.equal(row.aff_link, `https://go.isclix.com/deep_link/${TIKTOK_ACCOUNT}/${TIKTOK_CAMPAIGN}?url=${encodeURIComponent(row.product_url)}`);
  assert.ok(mergedDestinations.has(row.product_url), `thiếu link TikTok ${row.product_url}`);
 }
}));

test('âm: Lazada thiếu product_url, sai sale_pct_declared, quá 72h hoặc fixture bị loại; tiktokWatch lỗi giữ bản cũ', async () => withTempDir(async root => {
 const outDir = join(root, 'state', 'out');
 const lazadaDir = join(root, 'state', 'inbox', 'lazada-affiliate');
 await mkdir(outDir, {recursive: true});
 await mkdir(lazadaDir, {recursive: true});

 await writeFile(join(lazadaDir, 'lazada-portal-offers-bad.json'), JSON.stringify({
  observed_at: OBSERVED_ISO,
  // no-source-ok: fixture test Lazada portal offers for negative validation
  offers: [
   lazadaOffer(1, {product_url: ''}),
   lazadaOffer(2, {product_url: 'https://evil.example/products/pdp-i2.html'}),
   lazadaOffer(3, {sale_pct_declared: 9}),
   lazadaOffer(4, {sale_pct_declared: 51}),
   lazadaOffer(5, {verified_at: new Date(NOW - 73 * 3600000).toISOString()}),
   lazadaOffer(6, {verified_at: new Date(NOW + 3600000).toISOString()}),
   lazadaOffer(7, {price_vnd: 0}),
   lazadaOffer(8, {product_url: 'https://www.lazada.vn/'}),
   lazadaOffer(10, {fixtureOnly: true}),
   lazadaOffer(11) // 1 bản hợp lệ duy nhất
  ]
 }));
 await writeFile(join(lazadaDir, 'lazada-portal-offers-fixture.json'), JSON.stringify({
  fixtureOnly: true,
  observed_at: OBSERVED_ISO,
  offers: [lazadaOffer(9)]
 }));

 const catalog = {records: []};
 await appendHistoryCandidates(catalog, {now: NOW, directory: outDir});
 assert.deepEqual(catalog.records.map(r => r.id), ['lazada:2600000011']);
 assert.ok(catalog.records[0].source.endsWith('lazada-portal-offers-bad.json#product_id:2600000011'));

 const prevWatch = {records: tiktokWatchRecords(Array.from({length: 8}, (_, i) => tiktokFeedRow(i + 1)), {now: NOW}).records};
 const retained = mergeSnapshotFeeds(
  {tiktokWatch: {status: 'HELD', records: []}},
  {tiktokWatch: prevWatch},
  {},
  {},
  {now: NOW}
 );
 assert.equal(retained.tiktokWatch.records.length, 8);
}));

test('biên: gộp nhiều tệp lazada-portal-offers lấy bản mới nhất theo product_id và xóa tiktokWatch khi mảng rỗng hợp lệ', async () => withTempDir(async root => {
 const outDir = join(root, 'state', 'out');
 const lazadaDir = join(root, 'state', 'inbox', 'lazada-affiliate');
 await mkdir(outDir, {recursive: true});
 await mkdir(lazadaDir, {recursive: true});

 const olderIso = new Date(NOW - 10 * 3600000).toISOString();
 const newerIso = new Date(NOW - 1 * 3600000).toISOString();
 await writeFile(join(lazadaDir, 'lazada-portal-offers-a.json'), JSON.stringify({
  observed_at: olderIso,
  offers: [lazadaOffer(1, {price_vnd: 99000, verified_at: olderIso})]
 }));
 await writeFile(join(lazadaDir, 'lazada-portal-offers-b.json'), JSON.stringify({
  observed_at: newerIso,
  offers: [lazadaOffer(1, {price_vnd: 89000, verified_at: newerIso})]
 }));

 const catalog = {records: []};
 await appendHistoryCandidates(catalog, {now: NOW, directory: outDir});
 assert.equal(catalog.records.length, 1);
 assert.equal(catalog.records[0].price_vnd, 89000);
 assert.equal(catalog.records[0].observed_at, newerIso);

 const prevWatch = {records: [tiktokFeedRow(1)].map((_, i) => tiktokWatchRecords([tiktokFeedRow(i + 1)], {now: NOW}).records[0])};
 const cleared = mergeSnapshotFeeds({tiktokWatch: {records: []}}, {tiktokWatch: prevWatch}, {}, {}, {now: NOW});
 assert.deepEqual(cleared.tiktokWatch.records, []);
}));

test('dương + cách ly: tiktokWatch có units_sold=628 + lazada hạng B qua guardFeed + publicationGate không bị UNSOURCED_SALES và lỗi 1 dòng TikTok không xóa Lazada', async () => withTempDir(async root => {
 const outDir = join(root, 'state', 'out');
 const lazadaDir = join(root, 'state', 'inbox', 'lazada-affiliate');
 await mkdir(outDir, {recursive: true});
 await mkdir(lazadaDir, {recursive: true});

 await writeFile(join(lazadaDir, 'lazada-portal-offers-2026-11-25.json'), JSON.stringify({
  observed_at: OBSERVED_ISO,
  offers: Array.from({length: 5}, (_, i) => lazadaOffer(i + 1))
 }));
 const catalog = {records: []};
 await appendHistoryCandidates(catalog, {now: NOW, directory: outDir});
 assert.equal(catalog.records.length, 5);

 const watchGood = tiktokWatchRecords([tiktokFeedRow(1, {units_sold: 628})], {now: NOW}).records;
 const watchBad = {
  id: 'tiktokshop:bad-missing-aff',
  platform: 'tiktokshop',
  priceKind: 'LISTING',
  dealEligible: false,
  listing_tier: 'C',
  name: 'Sản phẩm TikTok lỗi thiếu link',
  listingPrice: 99000,
  units_sold: 628,
  product_url: 'https://shop.tiktok.com/view/product/9999999999999999999?region=VN&local=en',
  aff_link: 'https://evil.example/unwrapped',
  image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/bad.webp',
  checked_at: OBSERVED_ISO
 };

 // Kiểm tra trực tiếp candidateLinkRecords không mang units_sold vào guardFeed/publicationGate
 const pendingClean = candidateLinkRecords(catalog.records, {records: watchGood}, new Set());
 const guard = guardFeed(pendingClean, {now: NOW});
 assert.equal(guard.status, 'AVAILABLE');
 assert.equal(guard.held.length, 0);

 const http = {
  async get(url) {
   const parsed = new URL(url);
   if (parsed.hostname === 'go.isclix.com') {
    const dest = parsed.searchParams.get('url');
    if (parsed.pathname.includes('/' + TIKTOK_CAMPAIGN)) {
     return {status: 302, headers: {location: `https://go.isclix.com/deep_link/v2/1/${PUBLISHER_ID}?url=${encodeURIComponent(dest)}`}};
    }
    if (parsed.pathname.startsWith('/deep_link/v2/')) {
     return {status: 302, headers: {location: 'https://click.accesstrade.vn/adv.php?rk=demo'}};
    }
    return {status: 302, headers: {location: `${dest}?af_siteid=${PUBLISHER_ID}`}};
   }
   if (parsed.hostname === 'click.accesstrade.vn') {
    return {status: 200, page_check: 'URL_REACHED', destination_url: `${watchGood[0].product_url}&utm_source=accesstrade&aff_sid=AbCdEfGhIjKlMnOpQrSt12345`};
   }
   return {status: 200, page_check: 'URL_REACHED'};
  }
 };

 const gateAll = await publicationGate({records: pendingClean, guard, total_rows: pendingClean.length}, {now: NOW, minimumRecords: 1, http});
 assert.equal(gateAll.acceptedRecords.length, 6);

 // Khi có thêm 1 dòng TikTok lỗi trong tiktokWatch, verifyCandidateLinks chỉ loại dòng TikTok lỗi, giữ nguyên 5 Lazada + 1 TikTok hợp lệ
 const isolated = await verifyCandidateLinks(catalog.records, {records: [...watchGood, watchBad]}, [], {now: NOW, http});
 assert.equal(isolated.catalogRecords.length, 5);
 assert.deepEqual(isolated.tiktokWatchRecords.map(r => r.id), watchGood.map(r => r.id));
 assert.equal(isolated.snapshotLinks.length, 6);
}));
