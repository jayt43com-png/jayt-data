import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 AT_DEEP_LIVE_SCHEMA,
 AT_SCAN_FILE_SCHEMA,
 normalizeAtDeepLiveRecords,
 prioritizeLivePlatformEntries
} from '../lib/at-scan-live-pool.mjs';
import {
 PUBLISHER_ID,
 LIVE_DEALS_PER_PLATFORM,
 cspSafeRemoteImage,
 exportStudioBundle,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';
import {toD1Rows} from '../scripts/publish-live-deals-multi.mjs';
import {extractLiveDealsRoutes, fillD1FromBundle, validSnapshotRoute} from '../lib/d1-fill-from-bundle.mjs';

const NOW = Date.parse('2026-12-08T05:30:00.000Z');
const OBS = '2026-12-08T03:00:00.000Z';

function makePngBytes(size = 1280) {
 const buf = Buffer.alloc(size, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0);
 return buf;
}

function makeAff(destUrl) {
 return `https://go.isclix.com/deep_link/${PUBLISHER_ID}?url=${encodeURIComponent(destUrl)}`;
}

function makeRoute(platform, destUrl, affLink = makeAff(destUrl)) {
 const hash = createHash('sha256').update(affLink).digest('hex').slice(0, 24);
 return {
  goPath: `/go/snapshot-${hash}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link: affLink,
  destination_url: destUrl,
  platform
 };
}

function makeAtDeepRecord(platform, index, {pct = 42, priceVnd = 129000, observedAt = OBS, image, affLink, url} = {}) {
 const isLazada = platform === 'lazada';
 const dest = url ?? (isLazada
  ? `https://www.lazada.vn/products/san-pham-gia-dung-${index}-i${1000000 + index}-s${2000000 + index}.html`
  : `https://shop.tiktok.com/view/product/${3000000 + index}`);
 const orig = Math.round(priceVnd / (1 - pct / 100));
 const defaultImg = isLazada
  ? (index % 5 === 0
   ? `https://vn-test-11.slatic.net/p/lazada_item_${index}.jpg`
   : `https://vn-live.slatic.net/p/lazada_item_${index}.jpg`)
  : `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/tt_item_${index}.jpeg`;
 return {
  id: `${platform}:at_${index}`,
  product_id: `at_${index}`,
  platform,
  merchant: platform,
  domain: isLazada ? 'lazada.vn' : 'tiktok.com',
  title: isLazada
   ? `Bình giữ nhiệt inox cao cấp Lazada mẫu ${index}`
   : `Bàn phím cơ gọn nhẹ TikTok Shop mẫu ${index}`,
  category: 'home_living',
  price_vnd: priceVnd,
  price_original: orig,
  sale_pct_declared: pct,
  image: image ?? defaultImg,
  url: dest,
  aff_link: affLink ?? makeAff(dest),
  observed_at: observedAt,
  source_updated_at: observedAt
 };
}

test('normalizeAtDeepLiveRecords: nạp >= 150 deal Lazada >= 30% (gồm cả 30..50% và 51..90%) và lọc sạch dòng lỗi', () => {
 const records = [];
 for (let i = 1; i <= 120; i++) {
  records.push(makeAtDeepRecord('lazada', i, {pct: 32 + (i % 18), priceVnd: 89000 + i * 1000}));
 }
 for (let i = 121; i <= 170; i++) {
  records.push(makeAtDeepRecord('lazada', i, {pct: 55 + (i % 30), priceVnd: 59000 + i * 500}));
 }
 // Các ca âm phải bị loại
 records.push(
  makeAtDeepRecord('lazada', 901, {pct: 20}), // < 30%
  makeAtDeepRecord('lazada', 902, {pct: 95}), // > 90%
  makeAtDeepRecord('lazada', 903, {pct: 40, image: 'https://evil.example.com/a.jpg'}), // ảnh ngoài CDN sàn
  makeAtDeepRecord('lazada', 904, {pct: 40, affLink: 'https://evil.example.com/click'}), // aff lạ
  makeAtDeepRecord('lazada', 905, {pct: 40, observedAt: '2026-12-01T00:00:00.000Z'}), // cũ > 72h
  makeAtDeepRecord('lazada', 1, {pct: 45}) // trùng product_id
 );
 const doc = {schema: AT_DEEP_LIVE_SCHEMA, status: 'PARTIAL', observed_at: OBS, records};
 const out = normalizeAtDeepLiveRecords(doc, {platforms: ['lazada', 'tiktokshop'], now: NOW});
 assert.equal(out.records.length, 170);
 assert.equal(out.records.filter(r => r.sale_pct_declared >= 30).length, 170);
 assert.equal(out.records.filter(r => r.sale_pct_declared > 50).length, 50);
 assert.ok(out.dropped.PCT_OUT_OF_RANGE >= 2);
 assert.equal(out.dropped.IMAGE_HOST_INVALID, 1);
 assert.equal(out.dropped.AFF_LINK_INVALID, 1);
 assert.equal(out.dropped.STALE, 1);
 assert.equal(out.dropped.DUPLICATE, 1);
});

test('normalizeAtDeepLiveRecords: đọc trực tiếp định dạng jayt-at-scan-v1 và chặn tài liệu HELD/fixtureOnly', () => {
 const scanDoc = {
  schema: AT_SCAN_FILE_SCHEMA,
  at: OBS,
  domain: 'lazada.vn',
  items: [
   {
    domain: 'lazada.vn',
    product_id: '476_1001',
    name: 'Tai nghe chụp tai không dây mẫu 1',
    price_original: 400000,
    price_vnd: 220000,
    pct: 45,
    image: 'https://vn-live.slatic.net/p/test1.jpg',
    url: 'https://www.lazada.vn/products/tai-nghe-i1-s1.html',
    aff_link: makeAff('https://www.lazada.vn/products/tai-nghe-i1-s1.html')
   }
  ]
 };
 const ok = normalizeAtDeepLiveRecords(scanDoc, {platforms: ['lazada'], now: NOW});
 assert.equal(ok.records.length, 1);
 assert.equal(ok.records[0].sale_pct_declared, 45);
 assert.equal(ok.records[0].listing_price_vnd, 400000);

 const held = normalizeAtDeepLiveRecords({...scanDoc, status: 'HELD'}, {platforms: ['lazada'], now: NOW});
 assert.equal(held.records.length, 0);
 const fixture = normalizeAtDeepLiveRecords({...scanDoc, fixtureOnly: true}, {platforms: ['lazada'], now: NOW});
 assert.equal(fixture.records.length, 0);
});

test('normalizeAtDeepLiveRecords: TikTok 0 dòng AT không bịa; khi có nguồn TikTok thật thì nạp chuẩn', () => {
 const zeroTt = normalizeAtDeepLiveRecords({schema: AT_DEEP_LIVE_SCHEMA, status: 'PARTIAL', observed_at: OBS, records: [makeAtDeepRecord('lazada', 1)]}, {platforms: ['tiktokshop'], now: NOW});
 assert.equal(zeroTt.records.length, 0);

 const withTt = normalizeAtDeepLiveRecords({schema: AT_DEEP_LIVE_SCHEMA, status: 'OK', observed_at: OBS, records: [makeAtDeepRecord('tiktokshop', 1, {pct: 38})]}, {platforms: ['tiktokshop'], now: NOW});
 assert.equal(withTt.records.length, 1);
 assert.equal(withTt.records[0].platform, 'tiktokshop');
 assert.equal(withTt.records[0].sale_pct_declared, 38);
});

test('prioritizeLivePlatformEntries: ưu tiên >= 30% trước < 30%, vùng 30..59% trước >= 60%', () => {
 const entries = [
  {rec: {id: 'lazada:low', price_vnd: 100000, listing_price_vnd: 120000, sale_pct_declared: 17}},
  {rec: {id: 'lazada:high80', price_vnd: 100000, listing_price_vnd: 500000, sale_pct_declared: 80}},
  {rec: {id: 'lazada:deep45', price_vnd: 150000, listing_price_vnd: 273000, sale_pct_declared: 45}},
  {rec: {id: 'lazada:deep35', price_vnd: 120000, listing_price_vnd: 185000, sale_pct_declared: 35}}
 ];
 const ordered = prioritizeLivePlatformEntries(entries).map(e => e.rec.id);
 assert.deepEqual(ordered, ['lazada:deep45', 'lazada:deep35', 'lazada:high80', 'lazada:low']);
});

test('cspSafeRemoteImage: ánh xạ vn-live.slatic.net và vn-test-11.slatic.net sang lzd-img-global.slatic.net trong CSP', () => {
 assert.equal(
  cspSafeRemoteImage('https://vn-live.slatic.net/p/a72f217633f86573ae4b47f7bade4ea2.jpg'),
  'https://lzd-img-global.slatic.net/g/p/a72f217633f86573ae4b47f7bade4ea2.jpg'
 );
 assert.equal(
  cspSafeRemoteImage('https://vn-test-11.slatic.net/p/7ae7c3b9ef94fad2706f4ed3e1360232.jpg'),
  'https://lzd-img-global.slatic.net/g/p/7ae7c3b9ef94fad2706f4ed3e1360232.jpg'
 );
 assert.equal(cspSafeRemoteImage('https://evil.example.com/p/a.jpg'), null);
});

test('tích hợp exportStudioBundle + toD1Rows + fillD1FromBundle: mở rộng Lazada lên 150 deal >= 30% từ at-deep-deals.json, route chuẩn và D1 < 8,5 MB', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-at-scan-pool-'));
 const outDir = join(root, 'out');
 try {
  await mkdir(join(root, 'src'), {recursive: true});
  await mkdir(join(root, 'state', 'out'), {recursive: true});
  await mkdir(join(root, 'state', 'inbox', 'lazada-affiliate'), {recursive: true});
  await mkdir(join(root, 'state', 'cloud', 'images'), {recursive: true});

  const baseDeals = [];
  const baseRoutes = [];
  for (const [plat, domain, imgBase] of [
   ['tiki', 'tiki.vn', 'https://salt.tikicdn.com/ts/product/'],
   ['cellphones', 'cellphones.com.vn', 'https://cdn2.cellphones.com.vn/media/'],
   ['shopee', 'shopee.vn', 'https://down-vn.img.susercontent.com/file/']
  ]) {
   for (let i = 1; i <= 6; i++) {
    const dest = plat === 'tiki'
     ? `https://tiki.vn/san-pham-${i}-p${1000 + i}.html`
     : plat === 'cellphones'
      ? `https://cellphones.com.vn/thiet-bi-${i}.html`
      : `https://shopee.vn/product/123456/${5000 + i}`;
    const route = makeRoute(plat, dest);
    baseRoutes.push(route);
    baseDeals.push({
     id: `${plat}:${plat}:${i}`,
     rank: i,
     title: `Thiết bị ${plat} chính hãng mẫu ${i}`,
     platform: plat,
     image: `${imgBase}${plat}_${i}.jpg`,
     source: {label: domain, checkedAt: OBS, goPath: route.goPath},
     expiresAt: '2026-12-10T05:30:00.000Z',
     refresh_by: '2026-12-10T05:30:00.000Z',
     reason: 'Giảm 35% so với giá niêm yết',
     status: 'AVAILABLE',
     goPath: route.goPath,
     priceVnd: 200000 + i * 5000,
     price_original: 320000 + i * 5000,
     saving_vnd: 120000,
     deal_tier: plat === 'shopee' ? 'B' : 'A',
     sale_pct_declared: 37,
     evidence_level: plat === 'shopee' ? 'none' : 'original'
    });
   }
  }

  const baseSnapshot = {
   schema: 'site-snapshot-v1',
   generatedAt: OBS,
   fixtureOnly: false,
   shelves: [
    {id: 'deals', title: 'Deal', status: 'READY', emptyReason: null, items: baseDeals},
    {id: 'vouchers-shopee', title: 'Mã Shopee', status: 'EMPTY', emptyReason: 'NO_DATA', items: []},
    {id: 'vouchers-lazada', title: 'Mã Lazada', status: 'EMPTY', emptyReason: 'NO_DATA', items: []},
    {id: 'vouchers-tiktokshop', title: 'Mã TikTok', status: 'EMPTY', emptyReason: 'NO_DATA', items: []},
    {id: 'vouchers-tiki', title: 'Mã Tiki', status: 'EMPTY', emptyReason: 'NO_DATA', items: []},
    {id: 'vouchers-cellphones', title: 'Mã CellphoneS', status: 'EMPTY', emptyReason: 'NO_DATA', items: []}
   ]
  };
  await writeFile(join(root, 'src', 'site-snapshot.json'), JSON.stringify(baseSnapshot));
  await writeFile(join(root, 'src', 'snapshot-routes.json'), JSON.stringify(baseRoutes));

  // 160 deal Lazada >= 30% trong at-deep-deals.json (0 dòng TikTok AT -> giữ trung thực)
  const atDeepRecords = [];
  for (let i = 1; i <= 110; i++) {
   atDeepRecords.push(makeAtDeepRecord('lazada', i, {pct: 32 + (i % 18), priceVnd: 99000 + i * 1000}));
  }
  for (let i = 111; i <= 160; i++) {
   atDeepRecords.push(makeAtDeepRecord('lazada', i, {pct: 62 + (i % 20), priceVnd: 79000 + i * 1000}));
  }
  await writeFile(
   join(root, 'state', 'out', 'at-deep-deals.json'),
   JSON.stringify({schema: AT_DEEP_LIVE_SCHEMA, status: 'PARTIAL', observed_at: OBS, records: atDeepRecords})
  );

  // TikTok watch: 5 dòng giá niêm yết Tier C (0% giảm)
  const ttWatch = [];
  for (let i = 1; i <= 5; i++) {
   const dest = `https://shop.tiktok.com/view/product/${99000 + i}`;
   ttWatch.push({
    id: `tiktokshop:${99000 + i}`,
    platform: 'tiktokshop',
    name: `Phụ kiện bàn học mẫu ${i}`,
    priceKind: 'LISTING',
    dealEligible: false,
    listing_tier: 'C',
    listingPrice: 149000 + i * 1000,
    units_sold: 200 + i,
    image: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/watch_${i}.jpeg`,
    url: dest,
    aff_link: makeAff(dest),
    checked_at: OBS,
    observed_at: OBS,
    fixtureOnly: false
   });
  }
  await writeFile(join(root, 'state', 'out', 'tiktok-watch.json'), JSON.stringify({records: ttWatch}));

  const png = makePngBytes();
  const fetchImpl = async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}});

  await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl, concurrency: 16});
  const bundle = JSON.parse(await readFile(join(outDir, 'data', 'site-snapshot-bundle.json'), 'utf8'));
  const bundleErrors = validateExportedBundle(bundle, {now: NOW});
  assert.deepEqual(bundleErrors, [], `expected clean bundle, got: ${bundleErrors.join(', ')}`);

  const liveLazada = bundle.liveDealsMulti.filter(d => d.platform === 'Lazada');
  const liveTiktok = bundle.liveDealsMulti.filter(d => d.platform === 'TikTok');
  assert.equal(liveLazada.length, LIVE_DEALS_PER_PLATFORM, `expected ${LIVE_DEALS_PER_PLATFORM} Lazada live deals`);
  assert.ok(liveLazada.length >= 100);
  assert.equal(liveLazada.filter(d => d.discountRate >= 30).length, LIVE_DEALS_PER_PLATFORM);
  // 110 món vùng 30..50% (không gắn unverifiedDiscount) phải đứng đầu
  assert.equal(liveLazada.slice(0, 110).every(d => d.unverifiedDiscount === false && d.discountRate >= 30 && d.discountRate < 60), true);
  // TikTok trung thực 0 dòng AT: chỉ giữ 5 dòng Tier C (không bịa giảm giá)
  assert.equal(liveTiktok.length, 5);
  assert.equal(liveTiktok.every(d => d.listing_tier === 'C' && (d.discountRate === null || d.discountRate === 0)), true);

  // Kiểm tra publish-live-deals-multi (toD1Rows) & route D1
  const d1Rows = toD1Rows(bundle, NOW);
  assert.equal(d1Rows.filter(r => r.platform === 'Lazada').length, LIVE_DEALS_PER_PLATFORM);

  const liveRoutes = extractLiveDealsRoutes(bundle, {maxRoutes: 800});
  const routeSet = new Set(liveRoutes.map(r => r.goPath));
  assert.equal(liveLazada.every(d => routeSet.has(d.goPath)), true);
  assert.equal(liveRoutes.every(validSnapshotRoute), true);

  // Kiểm tra dung lượng D1 payload sau khi fillD1FromBundle (< 8,5 MB, không cắt deal)
  const d1Payload = {snapshot: structuredClone(baseSnapshot), routes: [...baseRoutes]};
  const filled = fillD1FromBundle(d1Payload, bundle, {now: NOW});
  const payloadBytes = Buffer.byteLength(JSON.stringify(d1Payload), 'utf8');
  assert.ok(filled.routes >= LIVE_DEALS_PER_PLATFORM);
  assert.equal(filled.held, 0);
  assert.ok(payloadBytes < 8.5 * 1024 * 1024, `D1 payload ${payloadBytes} bytes must stay under 8.5 MB`);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
