import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 ALL_AT_DEEP_PLATFORMS,
 AT_DEEP_LIVE_SCHEMA,
 AT_SCAN_FILE_SCHEMA,
 normalizeAtDeepLiveRecords,
 prioritizeLivePlatformEntries
} from '../lib/at-scan-live-pool.mjs';
import {
 PUBLISHER_ID,
 LIVE_DEALS_PER_PLATFORM,
 LIVE_DEALS_CAP_LAZADA,
 cspSafeRemoteImage,
 exportStudioBundle,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';
import {toD1Rows} from '../scripts/publish-live-deals-multi.mjs';
import {extractLiveDealsRoutes, fillD1FromBundle, validSnapshotRoute} from '../lib/d1-fill-from-bundle.mjs';

const NOW = Date.parse('2026-12-08T06:00:00.000Z');
const OBS = '2026-12-08T04:00:00.000Z';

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
 const destByPlat = {
  shopee: `https://shopee.vn/product/199282415/${4000000 + index}`,
  lazada: `https://www.lazada.vn/products/san-pham-gia-dung-${index}-i${1000000 + index}-s${2000000 + index}.html`,
  tiki: `https://tiki.vn/san-pham-gia-dung-${index}-p${5000000 + index}.html?spid=${6000000 + index}`,
  cellphones: `https://cellphones.com.vn/phu-kien-chinh-hang-${index}.html`,
  tiktokshop: `https://shop.tiktok.com/view/product/${3000000 + index}`
 };
 const imgByPlat = {
  shopee: `https://cf.shopee.vn/file/vn-11134207-sh_${index}`,
  lazada: index % 5 === 0
   ? `https://vn-test-11.slatic.net/p/lazada_item_${index}.jpg`
   : `https://vn-live.slatic.net/p/lazada_item_${index}.jpg`,
  tiki: `https://salt.tikicdn.com/ts/product/tk_item_${index}.jpg`,
  cellphones: `https://cdn2.cellphones.com.vn/insecure/rs:fill:1028:1028/enlarge:1/q:100/plain/https://cellphones.com.vn/media/catalog/product/cps_${index}.png`,
  tiktokshop: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/tt_item_${index}.jpeg`
 };
 const domainByPlat = {
  shopee: 'shopee.vn',
  lazada: 'lazada.vn',
  tiki: 'tiki.vn',
  cellphones: 'cellphones.com.vn',
  tiktokshop: 'tiktok.com'
 };
 const dest = url ?? destByPlat[platform];
 const orig = Math.round(priceVnd / (1 - pct / 100));
 return {
  id: `${platform}:at_${index}`,
  product_id: `at_${index}`,
  platform,
  merchant: platform,
  domain: domainByPlat[platform],
  title: `Phụ kiện gia dụng ${platform} mẫu ${index}`,
  category: 'home_living',
  price_vnd: priceVnd,
  price_original: orig,
  sale_pct_declared: pct,
  image: image ?? imgByPlat[platform],
  url: dest,
  aff_link: affLink ?? makeAff(dest),
  observed_at: observedAt,
  source_updated_at: observedAt
 };
}

test('dương: normalizeAtDeepLiveRecords nạp đủ 5 sàn (Shopee, Lazada, Tiki, CellphoneS, TikTok) với ảnh CDN thật và pct 30..90', () => {
 const records = [];
 for (const plat of ALL_AT_DEEP_PLATFORMS) {
  for (let i = 1; i <= 10; i++) {
   records.push(makeAtDeepRecord(plat, i, {pct: i <= 5 ? 35 + i : 65 + i, priceVnd: 89000 + i * 1000}));
  }
 }
 const out = normalizeAtDeepLiveRecords({schema: AT_DEEP_LIVE_SCHEMA, status: 'OK', observed_at: OBS, records}, {now: NOW});
 assert.equal(out.records.length, 50);
 for (const plat of ALL_AT_DEEP_PLATFORMS) {
  const mine = out.records.filter(r => r.platform === plat);
  assert.equal(mine.length, 10);
  assert.equal(mine.every(r => r.sale_pct_declared >= 30 && r.sale_pct_declared <= 90), true);
  assert.equal(mine.every(r => Boolean(cspSafeRemoteImage(r.image))), true);
 }
});

test('âm & biên: lọc pct < 30 / > 90, giá < 10.000đ, ảnh ngoài CDN sàn, aff lạ, cũ > 72h, trùng ID và HELD/fixtureOnly', () => {
 const records = [
  makeAtDeepRecord('shopee', 1, {pct: 30, priceVnd: 10000}), // biên đạt dưới
  makeAtDeepRecord('shopee', 2, {pct: 90, priceVnd: 100000}), // biên đạt trên
  makeAtDeepRecord('shopee', 3, {pct: 29, priceVnd: 100000}), // biên loại dưới
  makeAtDeepRecord('shopee', 4, {pct: 91, priceVnd: 100000}), // biên loại trên
  makeAtDeepRecord('tiki', 5, {pct: 40, priceVnd: 9999}), // biên giá loại
  makeAtDeepRecord('cellphones', 6, {pct: 45, image: 'https://evil.example.com/a.jpg'}),
  makeAtDeepRecord('lazada', 7, {pct: 45, affLink: 'https://evil.example.com/click'}),
  makeAtDeepRecord('shopee', 8, {pct: 45, observedAt: '2026-12-01T00:00:00.000Z'}),
  makeAtDeepRecord('shopee', 1, {pct: 50}) // trùng ID
 ];
 const out = normalizeAtDeepLiveRecords({schema: AT_DEEP_LIVE_SCHEMA, status: 'PARTIAL', observed_at: OBS, records}, {now: NOW});
 assert.deepEqual(out.records.map(r => r.id), ['shopee:at_1', 'shopee:at_2']);
 assert.equal(out.dropped.PCT_OUT_OF_RANGE, 2);
 assert.equal(out.dropped.PRICE_OUT_OF_RANGE, 1);
 assert.equal(out.dropped.IMAGE_HOST_INVALID, 1);
 assert.equal(out.dropped.AFF_LINK_INVALID, 1);
 assert.equal(out.dropped.STALE, 1);
 assert.equal(out.dropped.DUPLICATE, 1);

 const held = normalizeAtDeepLiveRecords({schema: AT_DEEP_LIVE_SCHEMA, status: 'HELD', observed_at: OBS, records}, {now: NOW});
 assert.equal(held.records.length, 0);
 const fixture = normalizeAtDeepLiveRecords({schema: AT_DEEP_LIVE_SCHEMA, fixtureOnly: true, observed_at: OBS, records}, {now: NOW});
 assert.equal(fixture.records.length, 0);
});

test('normalizeAtDeepLiveRecords: đọc trực tiếp jayt-at-scan-v1 và TikTok 0 dòng AT không bịa', () => {
 const scanDoc = {
  schema: AT_SCAN_FILE_SCHEMA,
  at: OBS,
  domain: 'shopee.vn',
  items: [
   {
    domain: 'shopee.vn',
    product_id: '322_9999',
    name: 'Sạc nhanh USB-C 30W mẫu 1',
    price_original: 300000,
    price_vnd: 165000,
    pct: 45,
    image: 'https://cf.shopee.vn/file/vn-11134207-sample1',
    url: 'https://shopee.vn/product/199282415/9999',
    aff_link: makeAff('https://shopee.vn/product/199282415/9999')
   }
  ]
 };
 const sh = normalizeAtDeepLiveRecords(scanDoc, {platforms: ['shopee'], now: NOW});
 assert.equal(sh.records.length, 1);
 assert.equal(sh.records[0].sale_pct_declared, 45);

 const zeroTt = normalizeAtDeepLiveRecords(scanDoc, {platforms: ['tiktokshop'], now: NOW});
 assert.equal(zeroTt.records.length, 0);
});

test('prioritizeLivePlatformEntries & cspSafeRemoteImage: ưu tiên >= 30% (30..59% trước >= 60%), ánh xạ ảnh Lazada trong CSP', () => {
 const entries = [
  {rec: {id: 'shopee:low', price_vnd: 100000, listing_price_vnd: 120000, sale_pct_declared: 17}},
  {rec: {id: 'shopee:high80', price_vnd: 100000, listing_price_vnd: 500000, sale_pct_declared: 80}},
  {rec: {id: 'shopee:deep45', price_vnd: 150000, listing_price_vnd: 273000, sale_pct_declared: 45}},
  {rec: {id: 'shopee:deep35', price_vnd: 120000, listing_price_vnd: 185000, sale_pct_declared: 35}}
 ];
 assert.deepEqual(prioritizeLivePlatformEntries(entries).map(e => e.rec.id), ['shopee:deep45', 'shopee:deep35', 'shopee:high80', 'shopee:low']);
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

test('tích hợp 5 sàn: exportStudioBundle + toD1Rows + fillD1FromBundle đẩy Shopee/Lazada/Tiki/CellphoneS lên 150 deal >= 30%/sàn, TikTok giữ trung thực, D1 < 8,5 MB', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-at-scan-5plat-'));
 const outDir = join(root, 'out');
 try {
  await mkdir(join(root, 'src'), {recursive: true});
  await mkdir(join(root, 'state', 'out'), {recursive: true});
  await mkdir(join(root, 'state', 'inbox', 'lazada-affiliate'), {recursive: true});
  await mkdir(join(root, 'state', 'cloud', 'results'), {recursive: true});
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
     ? `https://tiki.vn/base-item-${i}-p${1000 + i}.html`
     : plat === 'cellphones'
      ? `https://cellphones.com.vn/base-thiet-bi-${i}.html`
      : `https://shopee.vn/product/123456/${5000 + i}`;
    const route = makeRoute(plat, dest);
    baseRoutes.push(route);
    baseDeals.push({
     id: `${plat}:${plat}:${i}`,
     rank: i,
     title: `Thiết bị ${plat} mẫu cơ bản ${i}`,
     platform: plat,
     image: `${imgBase}${plat}_base_${i}.jpg`,
     source: {label: domain, checkedAt: OBS, goPath: route.goPath},
     expiresAt: '2026-12-10T06:00:00.000Z',
     refresh_by: '2026-12-10T06:00:00.000Z',
     reason: 'Giảm 15% so với giá niêm yết',
     status: 'AVAILABLE',
     goPath: route.goPath,
     priceVnd: 200000 + i * 5000,
     price_original: 235000 + i * 5000,
     saving_vnd: 35000,
     deal_tier: plat === 'shopee' ? 'B' : 'A',
     sale_pct_declared: 15,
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

  // Gate files Tiki & CellphoneS (50 món >= 30% mỗi sàn)
  const tikiGates = [];
  const cpsGates = [];
  for (let i = 1; i <= 50; i++) {
   const tkDest = `https://tiki.vn/gate-item-${i}-p${700000 + i}.html?spid=${800000 + i}`;
   tikiGates.push({
    id: `tiki:tiki.vn:gate_${i}`,
    product_id: `gate_${i}`,
    platform: 'tiki',
    name: `Gia dụng Tiki gate mẫu ${i}`,
    price_vnd: 120000 + i * 1000,
    listing_price_vnd: 210000 + i * 1000,
    image: `https://salt.tikicdn.com/ts/product/gate_tk_${i}.jpg`,
    product_url: tkDest,
    aff_link: makeAff(tkDest),
    observed_at: OBS
   });
   const cpsDest = `https://cellphones.com.vn/gate-phu-kien-${i}.html`;
   cpsGates.push({
    id: `cellphones:cellphones.com.vn:gate_${i}`,
    product_id: `gate_${i}`,
    platform: 'cellphones',
    name: `Phụ kiện CellphoneS gate mẫu ${i}`,
    price_vnd: 150000 + i * 1000,
    listing_price_vnd: 260000 + i * 1000,
    image: `https://cdn2.cellphones.com.vn/media/catalog/product/gate_cps_${i}.png`,
    product_url: cpsDest,
    aff_link: makeAff(cpsDest),
    observed_at: OBS
   });
  }
  await writeFile(join(root, 'state', 'cloud', 'results', 'deal-tiki-gates.json'), JSON.stringify({acceptedRecords: tikiGates}));
  await writeFile(join(root, 'state', 'cloud', 'results', 'deal-cellphones-gates.json'), JSON.stringify({acceptedRecords: cpsGates}));

  // at-deep-deals.json: Shopee 160, Lazada 160, Tiki 120, CellphoneS 120 (>= 30%), TikTok 0 (trung thực)
  const atDeepRecords = [];
  for (let i = 1; i <= 210; i++) {
   atDeepRecords.push(makeAtDeepRecord('shopee', i, {pct: i <= 100 ? 32 + (i % 20) : 62 + (i % 20), priceVnd: 79000 + i * 500}));
   atDeepRecords.push(makeAtDeepRecord('lazada', i, {pct: i <= 100 ? 32 + (i % 20) : 62 + (i % 20), priceVnd: 89000 + i * 500}));
  }
  for (let i = 1; i <= 170; i++) {
   atDeepRecords.push(makeAtDeepRecord('tiki', i, {pct: 35 + (i % 20), priceVnd: 99000 + i * 500}));
   atDeepRecords.push(makeAtDeepRecord('cellphones', i, {pct: 35 + (i % 20), priceVnd: 119000 + i * 500}));
  }
  await writeFile(
   join(root, 'state', 'out', 'at-deep-deals.json'),
   JSON.stringify({schema: AT_DEEP_LIVE_SCHEMA, status: 'PARTIAL', observed_at: OBS, records: atDeepRecords})
  );

  // TikTok watch: 5 dòng giá niêm yết bậc C (0% giảm)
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

  await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl, concurrency: 24});
  const bundle = JSON.parse(await readFile(join(outDir, 'data', 'site-snapshot-bundle.json'), 'utf8'));
  const bundleErrors = validateExportedBundle(bundle, {now: NOW});
  assert.deepEqual(bundleErrors, [], `expected clean bundle, got: ${bundleErrors.join(', ')}`);

  for (const titlePlat of ['Shopee', 'Lazada', 'Tiki', 'CellphoneS']) {
   const rows = bundle.liveDealsMulti.filter(d => d.platform === titlePlat);
   // 10/12 M1: Lazada có trần riêng LIVE_DEALS_CAP_LAZADA (400): đạt ít nhất trần chung, không quá trần riêng.
   if (titlePlat === 'Lazada') assert.ok(rows.length >= LIVE_DEALS_PER_PLATFORM && rows.length <= LIVE_DEALS_CAP_LAZADA, `Lazada phải đạt ${LIVE_DEALS_PER_PLATFORM}..${LIVE_DEALS_CAP_LAZADA} deal, có ${rows.length}`);
   else assert.equal(rows.length, LIVE_DEALS_PER_PLATFORM, `${titlePlat} phải đạt ${LIVE_DEALS_PER_PLATFORM} deal`);
   assert.equal(rows.filter(d => d.discountRate >= 30).length, rows.length, `${titlePlat} phải đạt 100% >= 30%`);
  }
  // TikTok giữ trung thực 5 dòng bậc C (không bịa giảm giá khi AT có 0 dòng)
  const liveTiktok = bundle.liveDealsMulti.filter(d => d.platform === 'TikTok');
  assert.equal(liveTiktok.length, 5);
  assert.equal(liveTiktok.every(d => d.listing_tier === 'C' && (d.discountRate === null || d.discountRate === 0)), true);

  // Kiểm tra publish-live-deals-multi (toD1Rows): 100% có imageRemote hợp lệ
  const d1Rows = toD1Rows(bundle, NOW);
  for (const titlePlat of ['Shopee', 'Lazada', 'Tiki', 'CellphoneS']) {
   assert.equal(d1Rows.filter(r => r.platform === titlePlat).length, bundle.liveDealsMulti.filter(d => d.platform === titlePlat).length);
  }
  assert.equal(d1Rows.filter(r => r.platform === 'TikTok').length, 5);
  // 08/12: moi dong mang link mua cua chinh no (Worker tra /go/snapshot-* trong live_deals_multi khi snapshot D1 cham tran)
  for (const r of d1Rows) {
   const p = JSON.parse(r.payload);
   assert.ok(p.route, `thieu route cho ${p.goPath}`);
   assert.equal(validSnapshotRoute({...p.route, goPath: p.goPath, status: 'verified', fixtureOnly: false}), true);
  }

  // Kiểm tra route gọn dưới trần 800 & D1 payload < 8,5 MB, không cắt deal
  const liveRoutes = extractLiveDealsRoutes(bundle, {maxRoutes: 1200});
  assert.equal(liveRoutes.length, bundle.liveDealsMulti.length); // 10/12 M1: Lazada trần riêng nên không còn 4 x trần chung + 5
  assert.equal(liveRoutes.every(validSnapshotRoute), true);

  const d1Payload = {snapshot: structuredClone(baseSnapshot), routes: [...baseRoutes]};
  const filled = fillD1FromBundle(d1Payload, bundle, {now: NOW});
  const payloadBytes = Buffer.byteLength(JSON.stringify(d1Payload), 'utf8');
  assert.equal(filled.held, 0);
  assert.ok(payloadBytes < 8.5 * 1024 * 1024, `D1 payload ${payloadBytes} bytes must stay under 8.5 MB`);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
