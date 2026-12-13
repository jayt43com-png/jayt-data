import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 BUNDLE_SCHEMA,
 PUBLISHER_ID,
 balanceDealsShelf,
 classifyDealBucket,
 exportStudioBundle,
 isValidRouteEntry,
 isValidSnapshotAffLink,
 isValidSnapshotDestUrl,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';
import {copyGate, toneGate} from '../lib/copy-gate.mjs';

const NOW = Date.parse('2026-11-25T06:00:00.000Z');
const CAMPAIGNS = {
 tiki: '4348614231480407268',
 cellphones: '6259155740535091857',
 shopee: '4751584435713464237',
 lazada: '5087153089503673507',
 tiktokshop: '6648523843406889655'
};

// Minimal valid 1024+ byte PNG binary header + padding for mock CDN downloads.
function makePngBytes(size = 1280) {
 const buf = Buffer.alloc(size, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0);
 return buf;
}

function makeAffLink(platform, destUrl) {
 return `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${CAMPAIGNS[platform]}?url=${encodeURIComponent(destUrl)}`;
}

function makeRoute(platform, destUrl, affLink = makeAffLink(platform, destUrl)) {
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

function makeDealItem(platform, index, {ageMs = 2 * 3600000, expMs = 48 * 3600000, imageUrl, affLink} = {}) {
 const domain = platform === 'tiki' ? 'tiki.vn' : platform === 'cellphones' ? 'cellphones.com.vn' : 'shopee.vn';
 const defaultDest = platform === 'tiki'
  ? `https://tiki.vn/san-pham-${index}-p${100000 + index}.html?spid=${200000 + index}`
  : platform === 'cellphones'
   ? `https://cellphones.com.vn/thiet-bi-${index}.html`
   : `https://shopee.vn/product/199282415/${900000 + index}`;
 let dest = defaultDest;
 if (affLink) {
  try { dest = new URL(affLink).searchParams.get('url') || defaultDest; } catch { dest = defaultDest; }
 }
 const aff = affLink ?? makeAffLink(platform, dest);
 const route = makeRoute(platform, dest, aff);
 const checkedAt = new Date(NOW - ageMs).toISOString();
 const expiresAt = new Date(NOW + expMs).toISOString();
 const img = imageUrl ?? (
  platform === 'tiki' ? `https://salt.tikicdn.com/ts/product/p${index}.jpg`
   : platform === 'cellphones' ? `https://cdn2.cellphones.com.vn/media/p${index}.png`
    : `https://cf.shopee.vn/file/hash${index}`
 );
 const isTierB = platform === 'shopee';
 return {
  route,
  item: {
   id: `${platform}:${platform}:${index}`,
   rank: index,
   title: `Sản phẩm ${platform} chính hãng mẫu ${index}, bảo hành 12 tháng`,
   platform,
   image: img,
   media: {
    ratio: '1:1', width: 480, height: 480, fit: 'contain', padding: 0.08,
    background: '#FFFFFF', src: img, srcset: '',
    sizes: '(max-width: 639px) calc((100vw - 48px) / 2), 240px',
    placeholderColor: '#FFFFFF', focal: {x: 0.5, y: 0.5},
    fallback: {type: 'initial', text: 'S', background: '#F5F5F7', color: '#1D1D1F', platform, excludeFromImageRow: false, active: false}
   },
   source: {label: domain, checkedAt, goPath: route.goPath},
   expiresAt,
   refresh_by: expiresAt,
   reason: isTierB ? 'Giảm 30% · kiểm gần đây' : 'Giá thấp nhất đã ghi nhận trong 30 ngày: 199.000đ.',
   status: 'AVAILABLE',
   statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: route.goPath,
   priceVnd: 150000 + index * 1000,
   terms: null,
   code: null,
   evidence_level: isTierB ? 'none' : 'min30',
   ...(isTierB ? {deal_tier: 'B', sale_pct_declared: 30, sale_source: 'Shopee'} : {
    evidence_label: 'Giá thấp nhất đã ghi nhận trong 30 ngày: 150.000đ.',
    price_original: 300000,
    saving_vnd: 150000 - index * 1000,
    sold: 120
   })
  }
 };
}

async function setupSourceFixture(dir, {
 tikiCount = 12,
 cpsCount = 12,
 shopeeCount = 12,
 lazadaCount = 9,
 tiktokCount = 10,
 extraDeals = [],
 extraLazada = [],
 extraTiktok = [],
 extraRoutes = []
} = {}) {
 await mkdir(join(dir, 'src'), {recursive: true});
 await mkdir(join(dir, 'state/inbox/lazada-affiliate'), {recursive: true});
 await mkdir(join(dir, 'state/out'), {recursive: true});
 await mkdir(join(dir, 'state/cloud/results'), {recursive: true});

 const builtDeals = [
  ...Array.from({length: tikiCount}, (_, i) => makeDealItem('tiki', i + 1)),
  ...Array.from({length: cpsCount}, (_, i) => makeDealItem('cellphones', i + 1)),
  ...Array.from({length: shopeeCount}, (_, i) => makeDealItem('shopee', i + 1)),
  ...extraDeals
 ];

 const bookUrl = 'https://tiki.vn/sach-hay-p101.html?spid=101';
 const bookRoute = makeRoute('tiki', bookUrl);
 const voucherUrl = 'https://shopee.vn/product/111/222';
 const voucherRoute = makeRoute('shopee', voucherUrl);
 const checkedAt = new Date(NOW - 3600000).toISOString();
 const expiresAt = new Date(NOW + 48 * 3600000).toISOString();

 const snapshot = {
  schema: 'site-snapshot-v1',
  generatedAt: new Date(NOW - 3600000).toISOString(),
  fixtureOnly: false,
  danangLandmarks: [{id: 'cau-rong', name: 'Cầu Rồng'}],
  danangMenu: [{id: 'menu:quan-1', name: 'Mì Quảng'}],
  copy: {generatedAt: new Date(NOW - 3600000).toISOString(), tips: [], blockLeads: {}, hero: 'Chọn đáng tiền', leads: {}, cards: {}, states: {}, buttons: {open: 'Mở', save: 'Lưu', copy: 'Chép', retry: 'Thử lại', conditions: 'Điều kiện'}, tones: {neutral: {common: true}, warm: {common: true}, concise: {common: true}}},
  // no-source-ok: fixture test snapshot shelves intentionally omit normalized source arrays
  shelves: [
   {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: builtDeals.map(x => x.item)},
   {id: 'books', title: 'Sách', status: 'READY', emptyReason: null, items: [
    {id: 'tiki:book-1', rank: 1, title: 'Sách mẫu', platform: 'tiki', image: 'https://salt.tikicdn.com/ts/product/book1.jpg', source: {label: 'tiki.vn', checkedAt, goPath: bookRoute.goPath}, expiresAt, reason: 'Sách hay', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: bookRoute.goPath, priceVnd: 99000, terms: null, code: null}
   ]},
   {id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'READY', emptyReason: null, items: [
    {id: 'shopee:v1', rank: 1, title: 'Mã giảm 20k', platform: 'shopee', image: null, source: {label: 'shopee.vn', checkedAt, goPath: voucherRoute.goPath}, expiresAt, reason: 'Mã toàn sàn', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: voucherRoute.goPath, priceVnd: null, terms: 'Đơn từ 100k', code: 'GIAM20K'}
   ]},
   {id: 'danang-places', title: 'Địa điểm Đà Nẵng', status: 'READY', emptyReason: null, items: [
    {id: 'dn:1', rank: 1, title: 'Quán Đà Nẵng', platform: 'local', image: null, source: {label: 'openstreetmap.org', checkedAt, goPath: null}, expiresAt, reason: 'Mở cửa', status: 'AVAILABLE', statusReason: 'SOURCE', goPath: null, priceVnd: null, terms: null, code: null}
   ]}
  ]
 };

 const lazadaOffers = [
  ...Array.from({length: lazadaCount}, (_, i) => ({
   product_id: String(700000 + i),
   name_vi: `Sản phẩm Lazada mẫu ${i + 1}`,
   price_vnd: 89000 + i * 5000,
   sale_pct_declared: 20 + (i % 4) * 5,
   product_url: `https://www.lazada.vn/products/pdp-i${700000 + i}-s100${i}.html`,
   image: `https://filebroker-cdn.lazada.vn/kf/Slaz${i + 1}.jpg`,
   verified_at: new Date(NOW - 2 * 3600000).toISOString()
  })),
  ...extraLazada
 ];

 const tiktokRecords = [
  ...Array.from({length: tiktokCount}, (_, i) => {
   const pid = String(1737592430146389500n + BigInt(i));
   const url = `https://shop.tiktok.com/view/product/${pid}?region=VN&local=en`;
   return {
    id: `tiktokshop:${pid}`,
    platform: 'tiktokshop',
    priceKind: 'LISTING',
    dealEligible: false,
    listing_tier: 'C',
    name: `Sản phẩm TikTok bậc C mẫu ${i + 1}`,
    listingPrice: 110000 + i * 3000,
    units_sold: 50 + i * 10,
    product_url: url,
    aff_link: makeAffLink('tiktokshop', url),
    image: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/tt${i + 1}.webp`,
    checked_at: new Date(NOW - 2 * 3600000).toISOString()
   };
  }),
  ...extraTiktok
 ];

 const tikiGateRecords = Array.from({length: tikiCount}, (_, i) => {
  const dest = `https://tiki.vn/san-pham-${i + 1}-p${100001 + i}.html?spid=${200001 + i}`;
  return {
   domain: 'tiki.vn',
   product_id: String(i + 1),
   name: `Sản phẩm tiki chính hãng mẫu ${i + 1}`,
   price_vnd: 150000 + (i + 1) * 1000,
   listing_price_vnd: 300000,
   discount_rate: Math.floor((300000 - (150000 + (i + 1) * 1000)) * 100 / 300000),
   image: `https://salt.tikicdn.com/ts/product/p${i + 1}.jpg`,
   affiliate_url: makeAffLink('tiki', dest),
   observed_at: new Date(NOW - 2 * 3600000).toISOString()
  };
 });

 const cpsGateRecords = Array.from({length: cpsCount}, (_, i) => {
  const dest = `https://cellphones.com.vn/thiet-bi-${i + 1}.html`;
  return {
   domain: 'cellphones.com.vn',
   product_id: String(i + 1),
   name: `Sản phẩm cellphones chính hãng mẫu ${i + 1}`,
   price_vnd: 150000 + (i + 1) * 1000,
   listing_price_vnd: 300000,
   discount_rate: Math.floor((300000 - (150000 + (i + 1) * 1000)) * 100 / 300000),
   image: `https://cdn2.cellphones.com.vn/media/p${i + 1}.png`,
   affiliate_url: makeAffLink('cellphones', dest),
   observed_at: new Date(NOW - 2 * 3600000).toISOString()
  };
 });

 const routes = [
  ...builtDeals.map(x => x.route),
  bookRoute,
  voucherRoute,
  ...extraRoutes
 ];

 await writeFile(join(dir, 'src/site-snapshot.json'), JSON.stringify(snapshot));
 await writeFile(join(dir, 'src/snapshot-routes.json'), JSON.stringify(routes));
 await writeFile(join(dir, 'state/inbox/lazada-affiliate/lazada-portal-offers-2026-11-23.json'), JSON.stringify({offers: lazadaOffers}));
 await writeFile(join(dir, 'state/out/tiktok-watch.json'), JSON.stringify({schema: 'jayt-tiktok-watch-v1', records: tiktokRecords}));
 await writeFile(join(dir, 'state/cloud/results/deal-tiki-gates.json'), JSON.stringify({acceptedRecords: tikiGateRecords, snapshotLinks: []}));
 await writeFile(join(dir, 'state/cloud/results/deal-cellphones-gates.json'), JSON.stringify({acceptedRecords: cpsGateRecords, snapshotLinks: []}));
 await writeFile(join(dir, 'state/out/shopee-history-candidates.json'), JSON.stringify({records: []}));
}

function makeMockFetch(overrides = {}) {
 const png = makePngBytes(1500);
 return async url => {
  if (overrides[url]) return overrides[url](url);
  return new Response(png, {status: 200, headers: {'content-type': 'image/png'}});
 };
}

test('V2-11689: xuất bản compact có price_series -> gate không tái tạo saving giá treo, giữ toàn bộ món ngoài nhóm', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-history-saving-'));
 try {
  await setupSourceFixture(root);
  const file = join(root, 'src/site-snapshot.json'), snapshot = JSON.parse(await readFile(file, 'utf8'));
  const deals = snapshot.shelves.find(s => s.id === 'deals').items;
  const target = deals.find(it => it.platform === 'tiki');
  const control = deals.find(it => it.platform === 'cellphones');
  const price_series = Array.from({length: 25}, (_, i) => ({price_vnd: target.priceVnd, source: 'fixture',
   observed_at: new Date(NOW - (i + 1) * 86400000).toISOString(), goPath: target.goPath}));
  snapshot.productDetails = [{itemId: target.id, price_series}];
  await writeFile(file, JSON.stringify(snapshot));
  const summary = await exportStudioBundle({sourceRoot: root, outDir: join(root, 'stage'), now: NOW, fetchImpl: makeMockFetch()});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  const published = bundle.snapshot.shelves.find(s => s.id === 'deals').items;
  const item = published.find(it => it.id === target.id);
  assert.ok(item, 'giữ món cùng hành động mua');
  assert.equal(item.saving_vnd, null);
  assert.equal(item.list_over_history, true);
  assert.equal(item.history_peak_vnd, target.priceVnd);
  assert.equal(item.history_drop_vnd, null);
  assert.equal(published.find(it => it.id === control.id).saving_vnd, control.saving_vnd);
  assert.ok(bundle.snapshot.heroDeck.every(it => it?.itemId !== target.id));
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('dương: xuất bundle 5 sàn -> routes/generatedAt khớp _worker.js, ảnh /assets/deals/ thật, Top 8 đa sàn & giữ nguyên Đà Nẵng đủ nguồn/Sách/Mã', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-pos-'));
 const outDir = join(root, 'stage');
 try {
  await setupSourceFixture(root);
  const summary = await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl: makeMockFetch()});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));

  assert.equal(bundle.schema, BUNDLE_SCHEMA);
  assert.equal(bundle.generatedAt, bundle.snapshot.generatedAt);
  assert.equal(bundle.snapshot.fixtureOnly, false);
  assert.equal(validateExportedBundle(bundle, {now: NOW}).length, 0);

  // Kiểm tra routes hợp lệ & không trùng hash
  const hashes = new Set();
  for (const r of bundle.routes) {
   assert.equal(isValidRouteEntry(r), true);
   const h = r.goPath.slice('/go/snapshot-'.length);
   assert.equal(hashes.has(h), false);
   hashes.add(h);
  }

  // Kiểm tra kệ deals: Top 8 >=3 sàn, <=3/sàn, <=2 liên tiếp, toàn kệ <=60%, Tier B có nhãn Giảm X% theo sàn
  const deals = bundle.snapshot.shelves.find(s => s.id === 'deals').items;
  const top8 = deals.slice(0, 8);
  const topCounts = new Map();
  for (let i = 0; i < top8.length; i++) {
   topCounts.set(top8[i].platform, (topCounts.get(top8[i].platform) ?? 0) + 1);
   if (i >= 2) assert.notEqual(top8[i].platform === top8[i - 1].platform && top8[i].platform === top8[i - 2].platform, true);
  }
  assert.ok(topCounts.size >= 3, `Top 8 cần >=3 sàn, có ${topCounts.size}`);
  for (const count of topCounts.values()) assert.ok(count <= 3);

  const wholeCounts = new Map();
  for (const item of deals) {
   wholeCounts.set(item.platform, (wholeCounts.get(item.platform) ?? 0) + 1);
   assert.ok(item.image.startsWith('/assets/deals/'));
   assert.ok(item.media.src.startsWith('/assets/deals/'));
   if (item.deal_tier === 'B') {
    assert.equal(item.evidence_label, `Giảm ${item.sale_pct_declared}% theo sàn`);
   }
  }
  for (const count of wholeCounts.values()) assert.ok(count / deals.length <= 0.6);

  // Kiểm tra listingOffers TikTok bậc C
  assert.ok(bundle.snapshot.listingOffers.length >= 10);
  for (const offer of bundle.snapshot.listingOffers) {
   assert.equal(offer.platform, 'tiktokshop');
   assert.equal(offer.listing_tier, 'C');
   assert.equal(offer.priceKind, 'LISTING');
   assert.ok(offer.listingPrice > 0 && offer.units_sold > 0);
   assert.ok(offer.image.startsWith('/assets/deals/') && offer.media.src.startsWith('/assets/deals/'));
  }

  // Kiểm tra liveDealsMulti 5 sàn TitleCase, observedAt <=1h vs generatedAt, ảnh tồn tại trên đĩa >=1024B
  const byPlat = {};
  for (const d of bundle.liveDealsMulti) {
   assert.equal(d.platform, d.merchant);
   byPlat[d.platform] = (byPlat[d.platform] ?? 0) + 1;
   assert.ok(Date.parse(bundle.generatedAt) - Date.parse(d.observedAt) <= 3600000);
   const imgDisk = join(outDir, d.image.replace(/^\//, ''));
   const st = await stat(imgDisk);
   assert.ok(st.size >= 1024);
  }
  assert.ok(byPlat.Shopee >= 12);
  assert.equal(byPlat.Lazada, 9);
  assert.ok(byPlat.TikTok >= 10);
  assert.ok(byPlat.Tiki >= 12 && byPlat.Tiki <= 60); // 29/11: cap raised 12 -> LIVE_DEALS_PER_PLATFORM (60)
  assert.ok(byPlat.CellphoneS >= 12 && byPlat.CellphoneS <= 60);

  // Venue fixture chỉ có tên, không có ảnh/giá/giờ có nguồn nên quality gate phải loại.
  assert.equal(bundle.snapshot.shelves.find(s => s.id === 'books').items.length, 1);
  assert.equal(bundle.snapshot.shelves.find(s => s.id === 'vouchers-shopee').items.length, 1);
  assert.equal(bundle.snapshot.shelves.find(s => s.id === 'danang-places').items.length, 0);
  assert.equal(bundle.snapshot.danangLandmarks.length, 1);
  assert.equal(bundle.snapshot.danangMenu.length, 0);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('âm: loại ảnh hỏng/SVG/AI/URL ngoài/tuổi > 6h/sai prefix AccessTrade và chặn từ cấm', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-neg-'));
 const outDir = join(root, 'stage');
 try {
  const brokenUrl = 'https://salt.tikicdn.com/ts/product/broken404.jpg';
  const htmlUrl = 'https://salt.tikicdn.com/ts/product/htmlpage.jpg';
  const svgUrl = 'https://cdn2.cellphones.com.vn/media/fake-icon.png';
  const tinyUrl = 'https://cdn2.cellphones.com.vn/media/tiny.png';
  const aiUrl = 'https://salt.tikicdn.com/ts/product/ai_generated_sample.jpg';
  const externalImgUrl = 'https://evil-cdn.example.com/pic.jpg';
  const externalDestUrl = 'https://evil.example.com/phish';
  const badAffUrl = `https://go.isclix.com/deep_link/9999999999999999999/4348614231480407268?url=${encodeURIComponent('https://tiki.vn/sp-p999.html')}`;

  const extraDeals = [
   makeDealItem('tiki', 901, {imageUrl: brokenUrl}),
   makeDealItem('tiki', 902, {imageUrl: htmlUrl}),
   makeDealItem('cellphones', 903, {imageUrl: svgUrl}),
   makeDealItem('cellphones', 904, {imageUrl: tinyUrl}),
   makeDealItem('tiki', 905, {imageUrl: aiUrl}),
   makeDealItem('tiki', 906, {imageUrl: externalImgUrl}),
   makeDealItem('tiki', 907, {ageMs: 7 * 3600000}), // > 6h
   makeDealItem('tiki', 908, {affLink: badAffUrl})
  ];
  // Force bad destination route check
  assert.equal(isValidSnapshotDestUrl(externalDestUrl), false);
  assert.equal(isValidSnapshotAffLink(badAffUrl), false);
  assert.equal(isValidSnapshotAffLink(makeAffLink('tiki', 'https://tiki.vn/p1.html') + '&utm_source=extra'), false);

  await setupSourceFixture(root, {tikiCount: 2, cpsCount: 2, shopeeCount: 2, lazadaCount: 1, tiktokCount: 1, extraDeals});
  const mockFetch = makeMockFetch({
   [brokenUrl]: () => new Response('Not found', {status: 404}),
   [htmlUrl]: () => new Response('<!doctype html><html></html>', {status: 200, headers: {'content-type': 'text/html'}}),
   [svgUrl]: () => new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.repeat(40), {status: 200, headers: {'content-type': 'image/png'}}),
   [tinyUrl]: () => new Response(makePngBytes(512), {status: 200, headers: {'content-type': 'image/png'}})
  });

  const summary = await exportStudioBundle({
   sourceRoot: root,
   outDir,
   now: NOW,
   maxSourceAgeMs: 6 * 3600000,
   fetchImpl: mockFetch
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  const dealIds = new Set(bundle.snapshot.shelves.find(s => s.id === 'deals').items.map(i => i.id));

  for (const badId of [901, 902, 903, 904, 905, 906, 907, 908]) {
   const fullId = [903, 904].includes(badId) ? `cellphones:cellphones:${badId}` : `tiki:tiki:${badId}`;
   assert.equal(dealIds.has(fullId), false, `Bản ghi lỗi ${fullId} đáng lẽ phải bị loại`);
  }

  // validateExportedBundle bắt tuổi > 24h (DEFAULT_LIVE_MAX_AGE_MS nâng lên 24h ở W4) trên liveDealsMulti và từ cấm "hoa hồng"
  const staleBundle = structuredClone(bundle);
  staleBundle.liveDealsMulti[0].observedAt = new Date(NOW - (24 * 3600000 + 60000)).toISOString();
  assert.ok(validateExportedBundle(staleBundle, {now: NOW}).some(e => e.startsWith('LIVE_DEAL_STALE_OR_FUTURE:')));

  const badWordBundle = structuredClone(bundle);
  badWordBundle.liveDealsMulti[0].name = 'Sản phẩm tặng hoa hồng cao';
  assert.ok(validateExportedBundle(badWordBundle, {now: NOW}).includes('FORBIDDEN_COMMISSION_WORD'));
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('biên: fallback cf.shopee.vn -> down-vn.img.susercontent.com, ranh giới 1024B/6h/24h, khử trùng route hash và chịu 20 lỗi 503', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-edge-'));
 const outDir = join(root, 'stage');
 try {
  const shopeeCf = 'https://cf.shopee.vn/file/vn-11134207-fallback123';
  const shopeeSub = 'https://down-vn.img.susercontent.com/file/vn-11134207-fallback123';
  const exact1024Url = 'https://salt.tikicdn.com/ts/product/exact1024.png';
  const edge1023Url = 'https://salt.tikicdn.com/ts/product/edge1023.png';

  const failing503 = Array.from({length: 20}, (_, i) => makeDealItem('tiki', 500 + i, {
   imageUrl: `https://salt.tikicdn.com/ts/product/fail503_${i}.png`
  }));
  const sharedUrl = 'https://tiki.vn/shared-item-p777.html?spid=777';
  const sharedAff = makeAffLink('tiki', sharedUrl);

  const extraDeals = [
   makeDealItem('shopee', 801, {imageUrl: shopeeCf, ageMs: 6 * 3600000 - 60000}), // 5h59m <= 6h
   makeDealItem('tiki', 802, {imageUrl: exact1024Url, expMs: 24 * 3600000 + 1000}), // > 24h
   makeDealItem('tiki', 803, {imageUrl: edge1023Url}), // 1023B bị loại
   makeDealItem('tiki', 804, {expMs: 24 * 3600000}), // đúng 24h -> không > 24h -> bị loại
   makeDealItem('tiki', 805, {affLink: sharedAff}),
   makeDealItem('tiki', 806, {affLink: sharedAff}),
   ...failing503
  ];

  await setupSourceFixture(root, {tikiCount: 2, cpsCount: 2, shopeeCount: 2, lazadaCount: 1, tiktokCount: 1, extraDeals});
  const mockFetch = makeMockFetch({
   [shopeeCf]: () => new Response('Forbidden', {status: 403}),
   [shopeeSub]: () => new Response(makePngBytes(2048), {status: 200, headers: {'content-type': 'image/png'}}),
   [exact1024Url]: () => new Response(makePngBytes(1024), {status: 200, headers: {'content-type': 'image/png'}}),
   [edge1023Url]: () => new Response(makePngBytes(1023), {status: 200, headers: {'content-type': 'image/png'}}),
   ...Object.fromEntries(failing503.map((_, i) => [
    `https://salt.tikicdn.com/ts/product/fail503_${i}.png`,
    () => new Response('Service Unavailable', {status: 503})
   ]))
  });

  const summary = await exportStudioBundle({
   sourceRoot: root,
   outDir,
   now: NOW,
   maxSourceAgeMs: 6 * 3600000,
   fetchImpl: mockFetch
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  const dealIds = new Set(bundle.snapshot.shelves.find(s => s.id === 'deals').items.map(i => i.id));

  assert.equal(dealIds.has('shopee:shopee:801'), true, 'cf.shopee.vn phải fallback sang down-vn.img.susercontent.com');
  assert.equal(dealIds.has('tiki:tiki:802'), true, '1024 bytes và >24h phải được giữ');
  assert.equal(dealIds.has('tiki:tiki:803'), false, '1023 bytes phải bị loại');
  assert.equal(dealIds.has('tiki:tiki:804'), false, 'expiresAt đúng 24h phải bị loại');

  // Kiểm tra khử trùng route hash dù 2 item dùng chung aff_link
  const sharedHash = createHash('sha256').update(sharedAff).digest('hex').slice(0, 24);
  const matchingRoutes = bundle.routes.filter(r => r.goPath === `/go/snapshot-${sharedHash}`);
  assert.equal(matchingRoutes.length, 1);
  assert.equal((await readdir(join(outDir, 'assets/deals'))).length > 0, true);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('V2-11455: xuat du 5 ke vouchers-*, bestCouponByBasket 3 moc, loai tieu de co do, sao chep anh Da Nang .webp va sinh copy.tips qua honestyGate', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-v2-11455-'));
 const outDir = join(root, 'stage');
 try {
  const redDeal = makeDealItem('tiki', 777);
  redDeal.item.title = 'Decal dán tường thước đo hươu cao cổ';
  await setupSourceFixture(root, {extraDeals: [redDeal]});
  await mkdir(join(root, 'state/raw-feed-samples'), {recursive: true});
  await mkdir(join(root, 'state/cloud/images/danang'), {recursive: true});

  const shopeeCoupons = Array.from({length: 12}, (_, i) => {
   const dest = `https://shopee.vn/search?promotionId=${1500 + i}&voucherCode=SPCODE${i}`;
   return {
    id: `shopee-${1500 + i}`,
    code: `SPCODE${i}`,
    title: `[Shop Mẫu ${i + 1}]-Giảm 15,000 VNĐ cho đơn tối thiểu ${(i % 3 + 1) * 100000} VNĐ`,
    description: `Giảm 15,000 VNĐ cho đơn tối thiểu ${(i % 3 + 1) * 100000} VNĐ`,
    minimum_spend: (i % 3 + 1) * 100000,
    discount_value: 15000 + i * 1000,
    affiliate_url: makeAffLink('shopee', dest),
    source_url: dest,
    scope: 'shop',
    shop_id: String(1000 + i),
    observed_at: new Date(NOW - 3600000).toISOString(),
    expires_at: new Date(NOW + 48 * 3600000).toISOString(),
    freeshipHighlight: false
   };
  });
  await writeFile(join(root, 'state/out/coupons-optimized.json'), JSON.stringify({coupons: shopeeCoupons}));

  const tikiDest = 'https://tiki.vn/cua-hang/tiki-trading?ref=sansandeals';
  await writeFile(join(root, 'state/raw-feed-samples/vouchers-tikivn.json'), JSON.stringify({
   rows: Array.from({length: 8}, (_, i) => ({
    id: `tiki-v-${i + 1}`,
    name: `[Tiki Trading]-Giảm 20K cho đơn hàng từ 150K`,
    aff_link: makeAffLink('tiki', tikiDest),
    link: tikiDest,
    discount_value: 20000,
    min_spend: 150000,
    end_time: '2026/11/30',
    coupons: [{coupon_code: `TKCODE${i + 1}`, coupon_desc: 'Giảm 20K cho đơn hàng từ 150K'}]
   }))
  }));

  // Valid minimal RIFF/WEBP >= 1024B
  const webpBuf = Buffer.alloc(1200, 0x11);
  Buffer.from('RIFF', 'ascii').copy(webpBuf, 0);
  Buffer.from('WEBP', 'ascii').copy(webpBuf, 8);
  await writeFile(join(root, 'state/cloud/images/danang/1d4e23ae9a.webp'), webpBuf);
  await writeFile(join(root, 'state/cloud/images/danang-landmark-ledger.json'), JSON.stringify({
   brands: [{slug: 'quan', name: 'Quán Đà Nẵng', match: ['quán đà nẵng'], file: 'state/cloud/images/danang/1d4e23ae9a.webp', width: 480, height: 320, credit: 'Test Author', source_url: 'https://commons.wikimedia.org/wiki/File:Test.jpg'}]
  }));

  const summary = await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl: makeMockFetch()});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  assert.equal(validateExportedBundle(bundle, {now: NOW}).length, 0);

  const sh = id => bundle.snapshot.shelves.find(s => s.id === id)?.items || [];
  assert.equal(sh('deals').some(d => /hươu cao cổ/i.test(d.title)), false);
  assert.ok(sh('vouchers-shopee').length >= 12);
  assert.ok(sh('vouchers-tiki').length >= 6);
  assert.ok(sh('vouchers-lazada').length >= 6);
  assert.ok(sh('vouchers-tiktokshop').length >= 6);
  assert.ok(sh('vouchers-cellphones').length >= 6);
  assert.ok(['100000', '300000', '500000'].every(b => bundle.snapshot.bestCouponByBasket?.[b]?.shopee?.couponId));
  assert.ok(bundle.snapshot.copy.tips.length >= 1);
  assert.ok((await stat(join(outDir, 'img/1d4e23ae9a.webp'))).size >= 1024);
  // Ảnh có nguồn nhưng thiếu giá/giờ/lý do ghé; không còn được xuất thành quán.
  assert.equal(sh('danang-places').length, 0);
  assert.equal(bundle.snapshot.danangMenu.length, 0);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

async function exportBackupFixture(t, rows, tikiRows = []) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-yn06-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 await setupSourceFixture(root);
 const snapshotPath = join(root, 'src/site-snapshot.json');
 const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
 snapshot.shelves.find(s => s.id === 'vouchers-shopee').items = [];
 snapshot.voucherHub = {vouchers: []};
 await writeFile(snapshotPath, JSON.stringify(snapshot));
 const coupons = rows.map((row, i) => {
  const dest = `https://shopee.vn/search?promotionId=${5000 + i}`;
  return {id: `yn06-${i}`, code: `YN06-${i}`, title: 'Mã giảm toàn sàn',
   description: 'Mã giảm toàn sàn, xem điều kiện tại sàn.', scope: 'platform_wide',
   minimum_spend: 100000, discount_value: 10000, source: 'fixture',
   source_url: dest, affiliate_url: makeAffLink('shopee', dest),
   observed_at: new Date(NOW - 3600000).toISOString(),
   expires_at: new Date(NOW + 48 * 3600000).toISOString(), ...row};
 });
 await writeFile(join(root, 'state/out/coupons-optimized.json'), JSON.stringify({coupons}));
 if (tikiRows.length) {
  await mkdir(join(root, 'state/raw-feed-samples'), {recursive: true});
  const rows = tikiRows.map((row, i) => {
   const dest = `https://tiki.vn/khuyen-mai?promotionId=${5000 + i}`;
   return {id: `yn06-tiki-${i}`, name: 'Mã giảm toàn sàn Tiki',
    source: 'fixture', observed_at: new Date(NOW - 3600000).toISOString(),
    link: dest, aff_link: makeAffLink('tiki', dest), min_spend: 100000,
    discount_value: 10000, end_time: new Date(NOW + 48 * 3600000).toISOString(),
    coupons: [{coupon_code: `YN06-TIKI-${i}`, coupon_desc: 'Mã giảm toàn sàn, xem điều kiện tại sàn.'}], ...row};
  });
  await writeFile(join(root, 'state/raw-feed-samples/vouchers-tikivn.json'), JSON.stringify({rows}));
 }
 const summary = await exportStudioBundle({sourceRoot: root, outDir: join(root, 'stage'), now: NOW, fetchImpl: makeMockFetch()});
 return JSON.parse(await readFile(summary.bundlePath, 'utf8'));
}

test('13/12 M2 (luật 22): kệ mã Tiki không bị cắt ở 20, đủ mọi mã còn hạn có đường mua', async t => {
 const bundle = await exportBackupFixture(t, [{}], Array.from({length: 45}, () => ({})));
 const ma = bundle.snapshot.shelves.find(s => s.id === 'vouchers-tiki').items.filter(x => /^YN06-TIKI-/.test(x.code || ''));
 assert.equal(ma.length, 45);
 assert.equal(new Set(ma.map(x => x.code)).size, 45);
 for (const x of ma) assert.ok(bundle.routes.some(r => r.goPath === x.goPath));
});

test('YN-06: đủ mã có đường affiliate -> xuất dự phòng theo mức giảm và đúng kệ', async t => {
 const bundle = await exportBackupFixture(t, [{discount_value: 20000}, {discount_value: 40000}, {discount_value: 30000}]);
 const cell = bundle.snapshot.bestCouponByBasket['100000'].shopee;
 assert.equal(cell.couponId, 'shopee:yn06-1');
 assert.equal(cell.discount_vnd, 40000);
 assert.deepEqual(cell.backupCoupons, [
  {couponId: 'shopee:yn06-2', discount_vnd: 30000}, {couponId: 'shopee:yn06-0', discount_vnd: 20000}
 ]);
 const shelf = bundle.snapshot.shelves.find(s => s.id === 'vouchers-shopee');
 assert.deepEqual(cell.backupCoupons.map(entry => shelf.items.find(v => v.id === entry.couponId)?.code),
  ['YN06-2', 'YN06-0']);
 for (const entry of cell.backupCoupons) {
  const item = shelf.items.find(v => v.id === entry.couponId);
  assert.equal(item.status, 'AVAILABLE');
  assert.equal(item.source.goPath, item.goPath);
  assert.ok(bundle.routes.some(r => r.goPath === item.goPath && isValidRouteEntry(r)));
 }
});

test('YN-06: thiếu mã hoặc link, sai phạm vi, hết hạn -> không xuất dự phòng giả', async t => {
 const bundle = await exportBackupFixture(t, [{code: null}, {affiliate_url: null},
  {scope: 'shop', shop_id: '123'}, {expires_at: new Date(NOW).toISOString()}, {freeshipHighlight: true}]);
 const cell = bundle.snapshot.bestCouponByBasket['100000'].shopee;
 assert.equal(cell.couponId, null);
 assert.equal(cell.discount_vnd, 0);
 assert.deepEqual(cell.backupCoupons, []);
});

test('YN-06: trùng code khác id và giỏ đúng ngưỡng -> không lặp mã, giữ điều kiện giỏ', async t => {
 const bundle = await exportBackupFixture(t, [
  {code: 'CHINH', discount_value: 40000}, {code: 'chinh', discount_value: 40000},
  {code: 'DUPHONG', discount_value: 30000, minimum_spend: 100000},
  {code: 'GIOCAO', discount_value: 35000, minimum_spend: 100001}
 ]);
 const table = bundle.snapshot.bestCouponByBasket;
 assert.equal(table['100000'].shopee.code, 'CHINH');
 assert.deepEqual(table['100000'].shopee.backupCoupons, [{couponId: 'shopee:yn06-2', discount_vnd: 30000}]);
 assert.deepEqual(table['300000'].shopee.backupCoupons, [
  {couponId: 'shopee:yn06-3', discount_vnd: 35000}, {couponId: 'shopee:yn06-2', discount_vnd: 30000}
 ]);
});

test('YN-06: nhiều mã hoặc chỉ một mã -> tối đa ba dự phòng hoặc mảng rỗng', async t => {
 const bundle = await exportBackupFixture(t, Array.from({length: 20}, (_, i) => ({discount_value: 10000 + i * 1000})));
 assert.deepEqual(bundle.snapshot.bestCouponByBasket['100000'].shopee.backupCoupons, [
  {couponId: 'shopee:yn06-18', discount_vnd: 28000},
  {couponId: 'shopee:yn06-17', discount_vnd: 27000},
  {couponId: 'shopee:yn06-16', discount_vnd: 26000}
 ]);
 const single = await exportBackupFixture(t, [{}]);
 assert.equal(single.snapshot.bestCouponByBasket['100000'].shopee.couponId, 'shopee:yn06-0');
 assert.deepEqual(single.snapshot.bestCouponByBasket['100000'].shopee.backupCoupons, []);
});

function assertBackupCouponLinks(bundle) {
 for (const byPlatform of Object.values(bundle.snapshot.bestCouponByBasket)) {
  for (const platform of ['shopee', 'tiki']) {
   const shelf = bundle.snapshot.shelves.find(s => s.id === `vouchers-${platform}`);
   for (const entry of byPlatform[platform].backupCoupons) {
    const item = shelf?.items.find(v => v.id === entry.couponId);
    assert.ok(item?.code, `Không tìm thấy mã dự phòng trên kệ ${platform}: ${entry.couponId}`);
    assert.equal(item.status, 'AVAILABLE');
    assert.equal(item.source.goPath, item.goPath);
    const route = bundle.routes.find(r => r.goPath === item.goPath);
    assert.equal(new URL(route.destination_url).hostname, platform === 'tiki' ? 'tiki.vn' : 'shopee.vn');
    assert.equal(new URL(route.aff_link).pathname, `/deep_link/${PUBLISHER_ID}/${CAMPAIGNS[platform]}`);
    assert.equal(isValidRouteEntry(route), true);
   }
  }
 }
}

test('V2-11535: hai sàn có dự phòng -> couponId tra đúng mã và đường affiliate trên kệ cùng sàn', async t => {
 const rows = [{discount_value: 20000}, {discount_value: 40000}, {discount_value: 30000}];
 const bundle = await exportBackupFixture(t, rows, rows);
 assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
 assertBackupCouponLinks(bundle);
 for (const basket of ['100000', '300000', '500000']) {
  for (const platform of ['shopee', 'tiki']) {
   const prefix = platform === 'tiki' ? 'yn06-tiki-' : 'yn06-';
   const cell = bundle.snapshot.bestCouponByBasket[basket][platform];
   assert.equal(cell.couponId, `${platform}:${prefix}1`);
   assert.equal(cell.discount_vnd, 40000);
   assert.deepEqual(cell.backupCoupons, [
    {couponId: `${platform}:${prefix}2`, discount_vnd: 30000},
    {couponId: `${platform}:${prefix}0`, discount_vnd: 20000}
   ]);
   const shelf = bundle.snapshot.shelves.find(s => s.id === `vouchers-${platform}`);
   for (const entry of cell.backupCoupons) {
    const item = shelf.items.find(v => v.id === entry.couponId);
    assert.equal(item.code, `${platform === 'tiki' ? 'YN06-TIKI-' : 'YN06-'}${entry.couponId.at(-1)}`);
   }
  }
 }
});

test('V2-11535: đổi couponId thành code hoặc id khác sàn -> kiểm tra liên kết dự phòng bắt lỗi', async t => {
 const rows = [{discount_value: 20000}, {discount_value: 30000}];
 const bundle = await exportBackupFixture(t, rows, rows);
 assertBackupCouponLinks(bundle);
 for (const couponId of ['YN06-0', 'tiki:yn06-tiki-0']) {
  const broken = structuredClone(bundle);
  broken.snapshot.bestCouponByBasket['100000'].shopee.backupCoupons[0].couponId = couponId;
  assert.throws(() => assertBackupCouponLinks(broken), /Không tìm thấy mã dự phòng trên kệ shopee/);
 }
});

test('V2-11535: mã Tiki thiếu code, affiliate, sai phạm vi hoặc hết hạn -> giữ mã Shopee và bỏ dự phòng Tiki', async t => {
 const bundle = await exportBackupFixture(t, [{discount_value: 20000}], [
  {coupons: []}, {aff_link: null}, {name: '[Tiki Trading] Mã giảm tại shop'},
  {end_time: new Date(NOW).toISOString()}
 ]);
 for (const basket of ['100000', '300000', '500000']) {
  const cell = bundle.snapshot.bestCouponByBasket[basket].tiki;
  assert.equal(cell.couponId, null);
  assert.equal(cell.discount_vnd, 0);
  assert.deepEqual(cell.backupCoupons, []);
  assert.equal(bundle.snapshot.bestCouponByBasket[basket].shopee.couponId, 'shopee:yn06-0');
  assert.equal(bundle.snapshot.bestCouponByBasket[basket].shopee.discount_vnd, 20000);
 }
});

test('V2-11535: giỏ Tiki đúng ngưỡng và hạn đúng ranh giới -> chỉ lấy dự phòng còn đủ điều kiện', async t => {
 const bundle = await exportBackupFixture(t, [], [
  {discount_value: 40000}, {discount_value: 30000, min_spend: 100000},
  {discount_value: 35000, min_spend: 100001},
  {discount_value: 39000, end_time: new Date(NOW + 24 * 3600000).toISOString()}
 ]);
 const table = bundle.snapshot.bestCouponByBasket;
 assert.deepEqual(table['100000'].tiki.backupCoupons, [{couponId: 'tiki:yn06-tiki-1', discount_vnd: 30000}]);
 for (const basket of ['300000', '500000']) {
  assert.deepEqual(table[basket].tiki.backupCoupons, [
   {couponId: 'tiki:yn06-tiki-2', discount_vnd: 35000},
   {couponId: 'tiki:yn06-tiki-1', discount_vnd: 30000}
  ]);
 }
});

test('V2-11535: hai mươi link Tiki lỗi đứng trước mã tốt -> vẫn xuất tối đa ba dự phòng đúng thứ tự', async t => {
 const rejected = Array.from({length: 20}, () => ({min_spend: 90000, aff_link: null}));
 const accepted = Array.from({length: 8}, (_, i) => ({discount_value: 10000 + i * 1000}));
 const bundle = await exportBackupFixture(t, [], [...rejected, ...accepted]);
 for (const basket of ['100000', '300000', '500000']) {
  const cell = bundle.snapshot.bestCouponByBasket[basket].tiki;
  assert.equal(cell.couponId, 'tiki:yn06-tiki-27');
  assert.equal(cell.discount_vnd, 17000);
  assert.deepEqual(cell.backupCoupons, [
   {couponId: 'tiki:yn06-tiki-26', discount_vnd: 16000},
   {couponId: 'tiki:yn06-tiki-25', discount_vnd: 15000},
   {couponId: 'tiki:yn06-tiki-24', discount_vnd: 14000}
  ]);
 }
});

test('V2-11547: dự phòng đúng kệ và affiliate -> cổng xuất chấp nhận cả ba mã', async t => {
 const rows = Array.from({length: 4}, (_, i) => ({discount_value: 10000 + i * 1000}));
 const bundle = await exportBackupFixture(t, rows, rows);
 assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
 assert.deepEqual(bundle.snapshot.bestCouponByBasket['100000'].shopee.backupCoupons, [
  {couponId: 'shopee:yn06-2', discount_vnd: 12000},
  {couponId: 'shopee:yn06-1', discount_vnd: 11000},
  {couponId: 'shopee:yn06-0', discount_vnd: 10000}
 ]);
});

test('V2-11547: thiếu code hoặc đường affiliate của dự phòng -> cổng xuất từ chối', async t => {
 const bundle = await exportBackupFixture(t, [{discount_value: 20000}, {discount_value: 30000}]);
 const id = bundle.snapshot.bestCouponByBasket['100000'].shopee.backupCoupons[0].couponId;
 for (const patch of [{code: undefined}, {code: null}, {code: ''}, {code: ' '}, {status: 'NEEDS_AFFILIATE'},
  {goPath: null}, {source: {}}, {goPath: 'https://shopee.vn/khuyen-mai'}]) {
  const broken = structuredClone(bundle);
  Object.assign(broken.snapshot.shelves.find(s => s.id === 'vouchers-shopee').items.find(v => v.id === id), patch);
  assert.ok(validateExportedBundle(broken, {now: NOW}).includes(`BACKUP_COUPON_UNAVAILABLE:100000:shopee:${id}`));
 }
 const broken = structuredClone(bundle);
 const item = broken.snapshot.shelves.find(s => s.id === 'vouchers-shopee').items.find(v => v.id === id);
 broken.routes = broken.routes.filter(route => route.goPath !== item.goPath);
 assert.ok(validateExportedBundle(broken, {now: NOW}).includes(`BACKUP_COUPON_UNAVAILABLE:100000:shopee:${id}`));
});

test('V2-11547: trùng code khác id hoặc id khác sàn -> không tra thay mã dự phòng', async t => {
 const rows = [{discount_value: 20000}, {discount_value: 30000}];
 const bundle = await exportBackupFixture(t, rows, rows);
 for (const couponId of ['YN06-0', 'tiki:yn06-tiki-0', undefined]) {
  const broken = structuredClone(bundle);
  broken.snapshot.bestCouponByBasket['100000'].shopee.backupCoupons[0].couponId = couponId;
  assert.ok(validateExportedBundle(broken, {now: NOW}).includes(`BACKUP_COUPON_UNAVAILABLE:100000:shopee:${couponId}`));
 }
 const broken = structuredClone(bundle);
 const shelf = broken.snapshot.shelves.find(s => s.id === 'vouchers-shopee');
 shelf.items.find(v => v.id === 'shopee:yn06-0').id = 'shopee:khac-id';
 assert.ok(validateExportedBundle(broken, {now: NOW}).includes('BACKUP_COUPON_UNAVAILABLE:100000:shopee:shopee:yn06-0'));
 const wrongRoute = structuredClone(bundle);
 const shopeeItem = wrongRoute.snapshot.shelves.find(s => s.id === 'vouchers-shopee').items.find(v => v.id === 'shopee:yn06-0');
 const tikiItem = wrongRoute.snapshot.shelves.find(s => s.id === 'vouchers-tiki').items.find(v => v.id === 'tiki:yn06-tiki-0');
 shopeeItem.goPath = shopeeItem.source.goPath = tikiItem.goPath;
 assert.ok(validateExportedBundle(wrongRoute, {now: NOW}).includes('BACKUP_COUPON_UNAVAILABLE:100000:shopee:shopee:yn06-0'));
 for (const byPlatform of Object.values(bundle.snapshot.bestCouponByBasket)) byPlatform.shopee.backupCoupons = [];
 assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
});

test('V2-11547: nhiều dự phòng lỗi trước mã tốt -> cổng kiểm hết và vẫn phát hiện lỗi cuối', async t => {
 const bundle = await exportBackupFixture(t, [{discount_value: 20000}, {discount_value: 30000}]);
 const cell = bundle.snapshot.bestCouponByBasket['100000'].shopee;
 const invalid = Array.from({length: 20}, (_, i) => ({couponId: `shopee:missing-${i}`, discount_vnd: 10000}));
 cell.backupCoupons = [...invalid, ...cell.backupCoupons, {couponId: 'shopee:missing-last', discount_vnd: 10000}];
 const errors = validateExportedBundle(bundle, {now: NOW}).filter(e => e.startsWith('BACKUP_COUPON_UNAVAILABLE:'));
 assert.equal(errors.length, invalid.length + 1);
 assert.ok(errors.includes('BACKUP_COUPON_UNAVAILABLE:100000:shopee:shopee:missing-last'));
});

test('V2-11548: bundle cũ thiếu bảng hoặc danh sách dự phòng -> cổng xuất vẫn chấp nhận', async t => {
 const bundle = await exportBackupFixture(t, [{discount_value: 20000}, {discount_value: 30000}]);
 for (const mode of ['no-table', 'no-backups', 'empty-backups']) {
  const legacy = structuredClone(bundle);
  if (mode === 'no-table') delete legacy.snapshot.bestCouponByBasket;
  else for (const byPlatform of Object.values(legacy.snapshot.bestCouponByBasket)) {
   for (const cell of Object.values(byPlatform)) {
    if (mode === 'no-backups') delete cell.backupCoupons;
    else cell.backupCoupons = [];
   }
  }
  assert.deepEqual(validateExportedBundle(legacy, {now: NOW}), [], mode);
 }
});

test('V2-11548: thiếu kệ hoặc đúng item dự phòng -> báo từng giỏ, giữ sàn còn lại hợp lệ', async t => {
 const rows = [{discount_value: 20000}, {discount_value: 30000}];
 const bundle = await exportBackupFixture(t, rows, rows);
 for (const platform of ['shopee', 'tiki']) for (const mode of ['no-shelf', 'no-item']) {
  const broken = structuredClone(bundle);
  const id = broken.snapshot.bestCouponByBasket['100000'][platform].backupCoupons[0].couponId;
  if (mode === 'no-shelf') broken.snapshot.shelves = broken.snapshot.shelves.filter(s => s.id !== `vouchers-${platform}`);
  else {
   const shelf = broken.snapshot.shelves.find(s => s.id === `vouchers-${platform}`);
   shelf.items = shelf.items.filter(item => item.id !== id);
  }
  const errors = validateExportedBundle(broken, {now: NOW}).filter(e => e.startsWith('BACKUP_COUPON_UNAVAILABLE:'));
  assert.deepEqual(errors, Object.keys(bundle.snapshot.bestCouponByBasket)
   .map(basket => `BACKUP_COUPON_UNAVAILABLE:${basket}:${platform}:${id}`));
 }
});

test('V2-11548: route dự phòng mất tracking, chưa xác minh hoặc lệch đích -> cổng xuất từ chối', async t => {
 const rows = [{discount_value: 20000}, {discount_value: 30000}];
 const bundle = await exportBackupFixture(t, rows, rows);
 for (const platform of ['shopee', 'tiki']) {
  const id = bundle.snapshot.bestCouponByBasket['100000'][platform].backupCoupons[0].couponId;
  const item = bundle.snapshot.shelves.find(s => s.id === `vouchers-${platform}`).items.find(v => v.id === id);
  const route = bundle.routes.find(r => r.goPath === item.goPath);
  for (const patch of [{aff_link: route.destination_url}, {status: 'pending'}, {fixtureOnly: true},
   {aff_link: route.aff_link.replace(PUBLISHER_ID, '0000000000000000000')},
   {destination_url: route.destination_url + '&khac=1'}]) {
   const broken = structuredClone(bundle);
   Object.assign(broken.routes.find(r => r.goPath === item.goPath), patch);
   const errors = validateExportedBundle(broken, {now: NOW});
   assert.ok(errors.includes(`ROUTE_ENTRY_INVALID:${item.goPath}`));
   for (const basket of Object.keys(bundle.snapshot.bestCouponByBasket)) {
    assert.ok(errors.includes(`BACKUP_COUPON_UNAVAILABLE:${basket}:${platform}:${id}`));
   }
  }
 }
});

test('V2-11548: hai mươi tham chiếu route lỗi trước route tốt -> cổng kiểm đủ, không báo nhầm mã tốt', async t => {
 const rows = Array.from({length: 23}, (_, i) => ({discount_value: 10000 + i * 1000}));
 const bundle = await exportBackupFixture(t, rows, rows);
 assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
 for (const platform of ['shopee', 'tiki']) {
  const shelf = bundle.snapshot.shelves.find(s => s.id === `vouchers-${platform}`);
  const invalid = Array.from({length: 20}, (_, i) => ({couponId: shelf.items[i % (shelf.items.length - 1)].id, discount_vnd: 10000}));
  const valid = {couponId: shelf.items.at(-1).id, discount_vnd: 10000};
  for (const entry of invalid) {
   const item = shelf.items.find(v => v.id === entry.couponId);
   bundle.routes.find(r => r.goPath === item.goPath).status = 'pending';
  }
  bundle.snapshot.bestCouponByBasket['100000'][platform].backupCoupons = [...invalid, valid];
  const errors = validateExportedBundle(bundle, {now: NOW})
   .filter(e => e.startsWith(`BACKUP_COUPON_UNAVAILABLE:100000:${platform}:`));
  assert.deepEqual(errors, invalid.map(entry => `BACKUP_COUPON_UNAVAILABLE:100000:${platform}:${entry.couponId}`));
 }
});

test('Wave 7: khử trùng Royal Towel, ưu tiên 65K-650K đầu kệ, đẩy <65K xuống nửa dưới, gắn deal_bucket và xuất evoucherDeals43 sạch', async () => {
 const mkShelfItem = (id, platform, title, priceVnd, extra = {}) => ({
  id,
  title,
  platform,
  priceVnd,
  image: '/assets/deals/sample.png',
  media: {src: '/assets/deals/sample.png', fallback: {active: false}},
  source: {label: `${platform}.vn`, checkedAt: new Date(NOW - 3600000).toISOString(), goPath: `/go/snapshot-${String(id).replace(/[^a-z0-9]/gi, '').padEnd(24, '0').slice(0, 24)}`},
  expiresAt: new Date(NOW + 48 * 3600000).toISOString(),
  status: 'AVAILABLE',
  goPath: `/go/snapshot-${String(id).replace(/[^a-z0-9]/gi, '').padEnd(24, '0').slice(0, 24)}`,
  deal_tier: 'B',
  sale_pct_declared: 25,
  sale_source: 'Shopee',
  evidence_level: 'none',
  ...extra
 });

 const mixedInput = [
  mkShelfItem('sp-mold', 'shopee', 'Khuôn silicon khuôn con gấu Bracele bear khuôn rau câu', 125000),
  mkShelfItem('sp-gift', 'shopee', 'Túi quà tặng mẹ tặng cô giáo 20.11', 150000),
  mkShelfItem('sp-silver', 'shopee', 'Lắc chân nữ bạc ta kiểu nơ nhẹ nhàng', 485000),
  mkShelfItem('sp-clover', 'shopee', 'Mặt cỏ 4 lá bạc ta đủ màu', 265000),
  mkShelfItem('sp-29k', 'shopee', '[ XẢ HÀNG ] Túi xách nữ Túi đeo chéo nữ 29k', 55000),
  mkShelfItem('sp-spice', 'shopee', 'Gói 150gr Gia vị Lẩu cay Tứ Xuyên SANWU', 45000),
  mkShelfItem('sp-rt-1', 'shopee', 'Bộ 3 Khăn Gội Royal Towel 35x80cm Sợi Cotton Mềm Mịn', 195000),
  mkShelfItem('sp-rt-2', 'shopee', 'Khăn Tắm Khách Sạn Royal Towel 60x120cm Sợi Cotton Mềm Mịn', 159000),
  mkShelfItem('sp-rt-3', 'shopee', 'Khăn Tắm Royal Towel 50x100cm Sợi Tre Bamboo', 139000),
  mkShelfItem('sp-rt-4', 'shopee', 'Khăn Mặt Royal Towel 30x50cm Sợi Cotton', 35000),
  mkShelfItem('sp-rt-5', 'shopee', 'Khăn Mặt Khách Sạn Royal Towel 30x50cm Sợi Tre', 35000),
  mkShelfItem('sp-u1', 'shopee', 'Trà Gừng Đường Nâu Thảo Mộc', 35000),
  mkShelfItem('sp-u2', 'shopee', 'Kính Mát Chống Ánh Sáng Xanh G012', 38000),
  mkShelfItem('sp-g1', 'shopee', 'Bình giữ nhiệt Lock&Lock 500ml inox 304', 249000),
  mkShelfItem('sp-g2', 'shopee', 'Balo laptop chống sốc 15.6 inch vải trượt nước', 289000),
  mkShelfItem('sp-g3', 'shopee', 'Đèn bàn học LED chống cận 3 chế độ sáng', 179000),
  mkShelfItem('lz-g1', 'lazada', 'Nước tẩy trang Garnier 400ml dịu nhẹ', 159000),
  mkShelfItem('lz-g2', 'lazada', 'Sữa rửa mặt CeraVe sạch sâu 236ml', 265000),
  mkShelfItem('lz-g3', 'lazada', 'Kem chống nắng Anessa kiềm dầu 60ml', 345000),
  mkShelfItem('tk-g1', 'tiki', 'Chuột không dây Logitech M331 Silent', 279000, {deal_tier: 'A', price_original: 399000, saving_vnd: 120000, evidence_level: 'original'}),
  mkShelfItem('tk-g2', 'tiki', 'Ấm đun siêu tốc Sunhouse 1.8L inox', 189000, {deal_tier: 'A', price_original: 290000, saving_vnd: 101000, evidence_level: 'original'}),
  mkShelfItem('cps-g1', 'cellphones', 'Củ sạc nhanh Anker 20W USB-C chính hãng', 190000, {deal_tier: 'A', price_original: 290000, saving_vnd: 100000, evidence_level: 'original'}),
  mkShelfItem('cps-g2', 'cellphones', 'Pin sạc dự phòng Xiaomi 10000mAh 22.5W', 320000, {deal_tier: 'A', price_original: 490000, saving_vnd: 170000, evidence_level: 'original'})
 ];

 const balanced = balanceDealsShelf(mixedInput);
 assert.equal(balanced.some(x => x.id === 'sp-mold' || x.id === 'sp-gift'), false, 'Khuôn silicon & quà tặng cô giáo phải bị chặn');

 const royalKept = balanced.filter(x => /royal towel/i.test(x.title));
 assert.ok(royalKept.filter(x => x.priceVnd >= 65000).length <= 1, 'Royal Towel >=65K chỉ giữ tối đa 1 món');
 assert.ok(royalKept.filter(x => x.priceVnd < 50000).length <= 1, 'Royal Towel <50K chỉ giữ tối đa 1 món');
 assert.ok(royalKept.length <= 2);

 // Top half prioritizes 65K-650K essential_80_350 & tech_150_600; <65K pushed to lower half
 const halfIdx = Math.floor(balanced.length / 2);
 for (const topItem of balanced.slice(0, halfIdx)) {
  assert.ok(topItem.priceVnd >= 65000 && topItem.priceVnd <= 650000, `Nửa đầu kệ phải thuộc vùng vàng 65K-650K, gặp ${topItem.id}: ${topItem.priceVnd}`);
  assert.ok(['essential_80_350', 'tech_150_600'].includes(topItem.deal_bucket));
 }
 for (const it of balanced) {
  assert.equal(it.deal_bucket, classifyDealBucket(it));
 }

 // CB-01 & I3 invariants
 const allPlats = new Set(balanced.map(x => x.platform));
 assert.ok(allPlats.size >= 3);
 for (const p of allPlats) {
  const cnt = balanced.filter(x => x.platform === p).length;
  assert.ok(cnt / balanced.length <= 0.6);
 }
 const top8 = balanced.slice(0, 8);
 const top8Plats = new Map();
 for (const it of top8) top8Plats.set(it.platform, (top8Plats.get(it.platform) ?? 0) + 1);
 assert.ok(top8Plats.size >= 3);
 for (const cnt of top8Plats.values()) assert.ok(cnt <= 3);

 // Export bundle integration check for deal_bucket & evoucherDeals43
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-w7-'));
 const outDir = join(root, 'stage');
 try {
  await setupSourceFixture(root);
  const summary = await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl: makeMockFetch()});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);

  for (const d of bundle.snapshot.shelves.find(s => s.id === 'deals').items) {
   assert.equal(typeof d.deal_bucket, 'string');
   assert.equal(d.deal_bucket, classifyDealBucket(d));
  }
  for (const lo of bundle.snapshot.listingOffers) {
   assert.equal(typeof lo.deal_bucket, 'string');
   assert.equal(lo.deal_bucket, classifyDealBucket(lo));
  }

  const ev43 = bundle.snapshot.evoucherDeals43;
  // 04/12 Chủ tịch: "e-voucher" chỉ là trang tìm kiếm trên sàn thì vô nghĩa -> bước xuất bỏ hết; chỉ giữ thẻ có đích thật (≤ 8)
  assert.ok(Array.isArray(ev43) && ev43.length <= 8, `evoucherDeals43 tối đa 8 thẻ, có ${ev43?.length}`);
  const routeGoSet = new Set(bundle.routes.map(r => r.goPath));
  const BANNED_W7_RE = /hoa\s*hồng|affiliate|chiết\s*khấu|\bhot\b|sốc|siêu|khủng|cực|đỉnh|thần\s*thánh|đang\s*cập\s*nhật|thiếu\s*dữ\s*liệu|\p{Extended_Pictographic}/iu;
  for (const card of ev43) {
   assert.match(card.goPath, /^\/go\/snapshot-[A-Za-z0-9_-]+$/);
   assert.equal(routeGoSet.has(card.goPath), true, `goPath ${card.goPath} phải nằm trong bundle.routes`);
   assert.equal(card.category, 'E-voucher Ăn chơi 43');
   for (const field of [card.title, card.subtitle, card.priceLabel, card.badge, card.category]) {
    assert.equal(copyGate(field), true, `copyGate fail trên "${field}"`);
    assert.equal(toneGate(field), true, `toneGate fail trên "${field}"`);
    assert.doesNotMatch(field, BANNED_W7_RE);
   }
  }
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
