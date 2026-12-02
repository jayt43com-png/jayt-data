import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CROSS_COMPARE_MAX_PRICE_RATIO,
  CROSS_COMPARE_MAX_ROWS,
  CROSS_COMPARE_MIN_PRICE_RATIO,
  SNAPSHOT_GO_PATH_RE,
  buildCrossCompareForItem,
  inferCrossCategory,
  normalizeComparePlatform,
  prepareCrossCatalogPool,
  tokenizeCrossTitle,
} from '../lib/cross-compare.mjs';
import {
  AFF_PREFIX,
  isValidRouteEntry,
  makeVerifiedRoute,
  wrapCrossMarketAffiliateUrl,
} from '../scripts/export-studio-bundle.mjs';

function makeRouteMapEntry(routeMap, destUrl, platform) {
  const wrapped = wrapCrossMarketAffiliateUrl(destUrl, platform);
  assert.ok(wrapped, `Expected wrapCrossMarketAffiliateUrl to succeed for ${platform} ${destUrl}`);
  const route = makeVerifiedRoute(wrapped.affLink, wrapped.destUrl, platform);
  assert.ok(route, `Expected makeVerifiedRoute to succeed for ${platform}`);
  const hash = route.goPath.slice('/go/snapshot-'.length);
  routeMap.set(hash, route);
  return route;
}

test('inferCrossCategory respects NFC Vietnamese diacritics and accessory vs phone priority', () => {
  assert.equal(inferCrossCategory({ title: 'Dầu gội sạch gàu Clear 650g' }), 'Chăm sóc cá nhân');
  assert.equal(inferCrossCategory({ title: 'Nước giặt sạch sâu OMO Matic 3.6kg' }), 'Gia dụng & Tiêu dùng');
  assert.equal(inferCrossCategory({ title: 'Sách Đắc Nhân Tâm NXB Tổng Hợp' }), 'Sách & Văn phòng phẩm');
  assert.equal(inferCrossCategory({ title: 'Cáp sạc nhanh Type-C cho iPhone 15 Pro Max' }), 'Công nghệ & Phụ kiện');
  assert.equal(inferCrossCategory({ title: 'Máy lạnh Inverter 1HP Daikin chính hãng' }), 'Điện máy & Thiết bị gia đình');
  assert.equal(inferCrossCategory({ title: 'Set Bộ Ngủ Pijama Lụa Mặc Nhà Nữ' }), 'Thời trang');
  assert.equal(inferCrossCategory({ title: 'Cà phê hòa tan Nescafé 3in1 hộp 20 gói' }), 'Thực phẩm');
  assert.equal(inferCrossCategory({ title: 'COMBO 5 GÓI SÁCH BÒ XÀO CAY GIÒN 18gr' }), 'Thực phẩm');
  assert.equal(inferCrossCategory({ title: 'Văn Học Cổ Điển Tóm Lược - Bá Tước Môngtơ Crixtô' }), 'Sách & Văn phòng phẩm');
  assert.equal(inferCrossCategory({ title: 'Bộ sưu tập 4 kem đánh răng Colgate Maxfresh 225g' }), 'Chăm sóc cá nhân');
  assert.equal(inferCrossCategory({ title: 'Bút cảm ứng Baseus Smooth Writing cho iPad' }), 'Công nghệ & Phụ kiện');
  assert.equal(inferCrossCategory({ title: 'Gel Chống Nắng Kiểm Soát Nhờn Eucerin SPF50+ 50ml' }), 'Chăm sóc cá nhân');
});

test('normalizeComparePlatform maps all supported Vietnamese platforms consistently', () => {
  assert.equal(normalizeComparePlatform('Shopee'), 'shopee');
  assert.equal(normalizeComparePlatform('Lazada'), 'lazada');
  assert.equal(normalizeComparePlatform('TikTok Shop'), 'tiktokshop');
  assert.equal(normalizeComparePlatform('Tiki'), 'tiki');
  assert.equal(normalizeComparePlatform('CellphoneS'), 'cellphones');
  assert.equal(normalizeComparePlatform('Hoàng Hà Mobile'), 'hoanghamobile');
  assert.equal(normalizeComparePlatform('UnknownStore'), null);
});

test('POSITIVE: Priority 1 returns kind="cung-mon" from verified price_by_platform on OTHER platforms', () => {
  const routeMap = new Map();
  const cpsRoute = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/may-giat-samsung-ww90.html', 'cellphones');
  const hhRoute = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/dien-may/may-giat-samsung-ww90', 'hoanghamobile');
  const tikiRoute = makeRouteMapEntry(routeMap, 'https://tiki.vn/may-giat-samsung-ww90-p12345.html', 'tiki');

  const item = {
    id: 'cellphones:ww90',
    platform: 'cellphones',
    title: 'Máy giặt Samsung Inverter 9kg WW90TP44DSB',
    priceVnd: 8990000,
    goPath: cpsRoute.goPath,
    price_by_platform: [
      { platform: 'cellphones', title: 'Máy giặt Samsung WW90', price_vnd: 8990000, go_path: cpsRoute.goPath, observed_at: '2026-12-02T10:00:00Z' },
      { platform: 'hoanghamobile', title: 'Máy giặt Samsung WW90 chính hãng', price_vnd: 8690000, go_path: hhRoute.goPath, observed_at: '2026-12-02T10:05:00Z' },
      { platform: 'tiki', title: 'Máy giặt Samsung 9kg WW90', price_vnd: 9150000, go_path: tikiRoute.goPath, observed_at: '2026-12-02T10:10:00Z' },
    ],
  };

  const cc = buildCrossCompareForItem(item, [], routeMap, { isValidRouteEntry });
  assert.ok(cc, 'Expected cross_compare to be built');
  assert.equal(cc.kind, 'cung-mon');
  assert.equal(cc.rows.length, 2);
  assert.deepEqual(
    cc.rows.map((r) => r.platform),
    ['hoanghamobile', 'tiki']
  );
  assert.equal(cc.rows[0].price_vnd, 8690000);
  assert.equal(cc.rows[1].price_vnd, 9150000);
  for (const row of cc.rows) {
    assert.match(row.go_path, SNAPSHOT_GO_PATH_RE);
  }
});

test('POSITIVE: Priority 2 returns kind="cung-loai" with 1-3 distinct other platforms, same category, shared token, +/-40% price', () => {
  const routeMap = new Map();
  const lzdRoute = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/tai-nghe-bluetooth-baseus-i101.html', 'lazada');
  const tikiRoute = makeRouteMapEntry(routeMap, 'https://tiki.vn/tai-nghe-bluetooth-anker-p202.html', 'tiki');
  const hhRoute = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/tai-nghe/tai-nghe-bluetooth-xiaomi', 'hoanghamobile');
  const cpsRoute = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/tai-nghe-khong-day-soundpeats.html', 'cellphones');

  const pool = prepareCrossCatalogPool([
    { id: 'lzd:1', platform: 'lazada', title: 'Tai nghe bluetooth Baseus Bowie WM02', price_vnd: 310000, go_path: lzdRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
    { id: 'tiki:1', platform: 'tiki', title: 'Tai nghe không dây Anker R50i', price_vnd: 350000, go_path: tikiRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
    { id: 'hh:1', platform: 'hoanghamobile', title: 'Tai nghe bluetooth Redmi Buds 6 Play', price_vnd: 290000, go_path: hhRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
    { id: 'cps:1', platform: 'cellphones', title: 'Tai nghe bluetooth SoundPEATS Clear', price_vnd: 400000, go_path: cpsRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
  ]);

  const item = {
    id: 'shopee:1',
    platform: 'Shopee',
    name: 'Tai nghe bluetooth chống ồn ANC',
    priceVnd: 300000,
  };

  const cc = buildCrossCompareForItem(item, pool, routeMap, { isValidRouteEntry });
  assert.ok(cc);
  assert.equal(cc.kind, 'cung-loai');
  assert.equal(cc.rows.length, CROSS_COMPARE_MAX_ROWS);
  const plats = new Set(cc.rows.map((r) => r.platform));
  assert.equal(plats.size, CROSS_COMPARE_MAX_ROWS);
  assert.ok(!plats.has('shopee'));
  for (const row of cc.rows) {
    assert.match(row.go_path, SNAPSHOT_GO_PATH_RE);
    assert.ok(row.price_vnd >= 300000 * CROSS_COMPARE_MIN_PRICE_RATIO && row.price_vnd <= 300000 * CROSS_COMPARE_MAX_PRICE_RATIO);
  }
});

test('NEGATIVE: rejects bare external URLs, unregistered /go/ routes, same platform, different category, zero token overlap, and expired items', () => {
  const routeMap = new Map();
  const tikiBook = makeRouteMapEntry(routeMap, 'https://tiki.vn/sach-ky-nang-p1.html', 'tiki');
  const tikiTech = makeRouteMapEntry(routeMap, 'https://tiki.vn/chuot-gaming-p2.html', 'tiki');
  const shopeeSame = makeRouteMapEntry(routeMap, 'https://shopee.vn/tai-nghe-i.1.2', 'shopee');
  const lzdExpired = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/tai-nghe-expired-i9.html', 'lazada');

  const pool = prepareCrossCatalogPool([
    // Bare external URL (no /go/snapshot- route)
    { id: 'hh:bare', platform: 'hoanghamobile', title: 'Tai nghe bluetooth chính hãng', price_vnd: 300000, go_path: 'https://hoanghamobile.com/tai-nghe' },
    // Unregistered /go/snapshot- hash
    { id: 'lzd:unreg', platform: 'lazada', title: 'Tai nghe bluetooth chưa đăng ký route', price_vnd: 300000, go_path: '/go/snapshot-0123456789abcdef01234567' },
    // Same platform as target ('shopee')
    { id: 'sh:same', platform: 'shopee', title: 'Tai nghe bluetooth Shopee', price_vnd: 300000, go_path: shopeeSame.goPath },
    // Different category ('Sách & Văn phòng phẩm')
    { id: 'tk:book', platform: 'tiki', title: 'Sách hướng dẫn chọn tai nghe hay', price_vnd: 300000, go_path: tikiBook.goPath },
    // Same category ('Công nghệ & Phụ kiện') but ZERO token overlap
    { id: 'tk:zero', platform: 'tiki', title: 'Chuột gaming Logitech G102', price_vnd: 300000, go_path: tikiTech.goPath },
    // Expired candidate
    { id: 'lzd:exp', platform: 'lazada', title: 'Tai nghe bluetooth hết hạn', price_vnd: 300000, go_path: lzdExpired.goPath, expiresAt: '2026-12-01T00:00:00Z' },
  ]);

  const item = {
    id: 'shopee:target',
    platform: 'shopee',
    title: 'Tai nghe bluetooth mini',
    priceVnd: 300000,
  };

  const cc = buildCrossCompareForItem(item, pool, routeMap, {
    now: Date.parse('2026-12-02T12:00:00Z'),
    isValidRouteEntry,
    allowCategoryFallback: false,
  });
  assert.equal(cc, null, 'Expected null when no verified candidate passes all strict token gates (never fabricate)');

  // Even with allowCategoryFallback: true, different category / bare URL / expired / same-platform must STILL be rejected
  const poolNoSameCat = prepareCrossCatalogPool([
    { id: 'hh:bare', platform: 'hoanghamobile', title: 'Tai nghe bluetooth chính hãng', price_vnd: 300000, go_path: 'https://hoanghamobile.com/tai-nghe' },
    { id: 'lzd:unreg', platform: 'lazada', title: 'Tai nghe bluetooth chưa đăng ký route', price_vnd: 300000, go_path: '/go/snapshot-0123456789abcdef01234567' },
    { id: 'sh:same', platform: 'shopee', title: 'Tai nghe bluetooth Shopee', price_vnd: 300000, go_path: shopeeSame.goPath },
    { id: 'tk:book', platform: 'tiki', title: 'Sách hướng dẫn chọn tai nghe hay', price_vnd: 300000, go_path: tikiBook.goPath },
    { id: 'lzd:exp', platform: 'lazada', title: 'Tai nghe bluetooth hết hạn', price_vnd: 300000, go_path: lzdExpired.goPath, expiresAt: '2026-12-01T00:00:00Z' },
  ]);
  assert.equal(
    buildCrossCompareForItem(item, poolNoSameCat, routeMap, {
      now: Date.parse('2026-12-02T12:00:00Z'),
      isValidRouteEntry,
      allowCategoryFallback: true,
    }),
    null,
    'Category fallback must NEVER cross categories or accept bare/expired/same-platform items'
  );
});

test('NEGATIVE: Priority 1 refuses bare URLs inside price_by_platform and falls back cleanly or returns null', () => {
  const routeMap = new Map();
  const item = {
    id: 'cellphones:bare-only',
    platform: 'cellphones',
    title: 'Điện thoại iPhone 16 Pro 256GB',
    priceVnd: 28000000,
    price_by_platform: [
      { platform: 'cellphones', title: 'iPhone 16 Pro 256GB', price_vnd: 28000000, go_path: 'https://cellphones.com.vn/iphone-16-pro.html' },
      { platform: 'hoanghamobile', title: 'iPhone 16 Pro 256GB', price_vnd: 27990000, go_path: 'https://hoanghamobile.com/iphone-16-pro' },
    ],
  };

  const cc = buildCrossCompareForItem(item, [], routeMap, { isValidRouteEntry });
  assert.equal(cc, null, 'Must never emit bare URL even if present in price_by_platform');
});

test('BOUNDARY: +/-40% price ratio accepts exact 0.60x and 1.40x, rejects 0.59x and 1.41x', () => {
  const routeMap = new Map();
  const rLowIn = makeRouteMapEntry(routeMap, 'https://tiki.vn/binh-giu-nhiet-60-p1.html', 'tiki');
  const rHighIn = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/binh-giu-nhiet-140-i2.html', 'lazada');
  const rLowOut = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/binh-giu-nhiet-59.html', 'cellphones');
  const rHighOut = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/gia-dung/binh-giu-nhiet-141', 'hoanghamobile');

  const pool = prepareCrossCatalogPool([
    { id: 't1', platform: 'tiki', title: 'Bình giữ nhiệt LocknLock 500ml', price_vnd: 60000, go_path: rLowIn.goPath },
    { id: 'l1', platform: 'lazada', title: 'Bình giữ nhiệt Elmich 500ml', price_vnd: 140000, go_path: rHighIn.goPath },
    { id: 'c1', platform: 'cellphones', title: 'Bình giữ nhiệt Xiaomi 500ml', price_vnd: 59000, go_path: rLowOut.goPath },
    { id: 'h1', platform: 'hoanghamobile', title: 'Bình giữ nhiệt Inox 500ml', price_vnd: 141000, go_path: rHighOut.goPath },
  ]);

  const item = {
    id: 'shopee:bottle',
    platform: 'shopee',
    title: 'Bình giữ nhiệt inox 500ml',
    priceVnd: 100000,
  };

  const cc = buildCrossCompareForItem(item, pool, routeMap, { isValidRouteEntry });
  assert.ok(cc);
  assert.equal(cc.kind, 'cung-loai');
  assert.deepEqual(
    cc.rows.map((r) => [r.platform, r.price_vnd]).sort((a, b) => a[1] - b[1]),
    [
      ['tiki', 60000],
      ['lazada', 140000],
    ]
  );
});

test('BOUNDARY: Vietnamese synonym tokens match honestly (ba lô <-> balo, máy lạnh <-> điều hòa, bộ ngủ <-> pijama)', () => {
  assert.ok(tokenizeCrossTitle('Ba lô laptop chống sốc 15.6 inch').has('balo'));
  assert.ok(tokenizeCrossTitle('Balo du lịch thời trang').has('balo'));
  assert.ok(tokenizeCrossTitle('Máy lạnh Inverter 1HP').has('dieu_hoa'));
  assert.ok(tokenizeCrossTitle('Điều hòa 1 chiều 9000BTU').has('may_lanh'));
  assert.ok(tokenizeCrossTitle('Set bộ ngủ lụa nữ').has('bo_ngu'));
  assert.ok(tokenizeCrossTitle('Bộ pijama mặc nhà cotton').has('bo_ngu'));
});

test('BOUNDARY: registerCandidateRoute lazily wraps approved URL into verified /go/snapshot- route', () => {
  const routeMap = new Map();
  const pool = prepareCrossCatalogPool([
    {
      id: 'hh:lazy',
      platform: 'hoanghamobile',
      title: 'Củ sạc nhanh Anker 20W Type-C',
      price_vnd: 250000,
      source_url: 'https://hoanghamobile.com/sac-cap/cu-sac-nhanh-anker-20w',
    },
  ]);

  const registerCandidateRoute = (cand) => {
    const wrapped = wrapCrossMarketAffiliateUrl(cand.source_url, cand._plat);
    if (!wrapped) return null;
    const r = makeVerifiedRoute(wrapped.affLink, wrapped.destUrl, cand._plat);
    if (!r) return null;
    routeMap.set(r.goPath.slice('/go/snapshot-'.length), r);
    return r.goPath;
  };

  const item = {
    id: 'shopee:charger',
    platform: 'shopee',
    title: 'Củ sạc nhanh Baseus 20W',
    priceVnd: 220000,
  };

  const cc = buildCrossCompareForItem(item, pool, routeMap, {
    isValidRouteEntry,
    registerCandidateRoute,
  });
  assert.ok(cc);
  assert.equal(cc.kind, 'cung-loai');
  assert.equal(cc.rows.length, 1);
  assert.equal(cc.rows[0].platform, 'hoanghamobile');
  assert.match(cc.rows[0].go_path, SNAPSHOT_GO_PATH_RE);
  const hash = cc.rows[0].go_path.slice('/go/snapshot-'.length);
  const stored = routeMap.get(hash);
  assert.ok(stored && stored.aff_link.startsWith(`${AFF_PREFIX}/5229340396064683522?url=`));
});

test('CT-03 / QD-04: Core-5 marketplace platforms are never starved out by auxiliary hoanghamobile token match', () => {
  const routeMap = new Map();
  const hhRoute = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/phu-kien/balo-laptop-15-6', 'hoanghamobile');
  const cpsRoute = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/day-deo-may-anh-pgytech.html', 'cellphones');
  const spRoute = makeRouteMapEntry(routeMap, 'https://shopee.vn/product/12345/99999', 'shopee');

  const pool = prepareCrossCatalogPool([
    // Auxiliary peer matches token "balo" exactly
    { id: 'hh:balo', platform: 'hoanghamobile', title: 'Balo laptop chống sốc 15.6 inch', price_vnd: 500000, go_path: hhRoute.goPath },
    // Real Core-5 tech accessories in same category & +/-40% price band
    { id: 'cps:strap', platform: 'cellphones', title: 'Dây đeo cổ tay máy ảnh PGYTECH', price_vnd: 495000, go_path: cpsRoute.goPath },
    { id: 'sp:hub', platform: 'shopee', title: 'Hub USB Type-C chuyển đổi đa năng', price_vnd: 450000, go_path: spRoute.goPath },
  ]);

  const lazadaBackpack = {
    id: 'lazada:2085255263',
    platform: 'lazada',
    title: 'MARK RYDEN Balo Học Sinh Chống Nước 15.6 inch',
    priceVnd: 518420,
  };

  const cc = buildCrossCompareForItem(lazadaBackpack, pool, routeMap, { isValidRouteEntry, allowCategoryFallback: true });
  assert.ok(cc);
  assert.equal(cc.kind, 'cung-loai');
  const plats = cc.rows.map((r) => r.platform);
  assert.ok(plats.includes('cellphones'), 'Expected Core-5 cellphones row not starved out by hoanghamobile');
  assert.ok(plats.includes('shopee'), 'Expected Core-5 shopee row not starved out by hoanghamobile');
  assert.equal(plats[0], 'cellphones', 'Core-5 platforms must rank ahead of auxiliary hoanghamobile');
});
