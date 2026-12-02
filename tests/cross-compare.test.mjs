import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CORE_COMPARE_PLATFORMS,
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

test('normalizeComparePlatform accepts STRICTLY the 5 JayT platforms and rejects external retailers', () => {
  assert.equal(normalizeComparePlatform('Shopee'), 'shopee');
  assert.equal(normalizeComparePlatform('Lazada'), 'lazada');
  assert.equal(normalizeComparePlatform('TikTok Shop'), 'tiktokshop');
  assert.equal(normalizeComparePlatform('Tiki'), 'tiki');
  assert.equal(normalizeComparePlatform('CellphoneS'), 'cellphones');
  assert.equal(CORE_COMPARE_PLATFORMS.size, 5);
  assert.equal(normalizeComparePlatform('Hoàng Hà Mobile'), null);
  assert.equal(normalizeComparePlatform('hoanghamobile'), null);
  assert.equal(normalizeComparePlatform('FPT Shop'), null);
  assert.equal(normalizeComparePlatform('UnknownStore'), null);
});

test('POSITIVE: Priority 1 returns kind="cung-mon" from OTHER JayT platforms only (filters out hoanghamobile)', () => {
  const routeMap = new Map();
  const cpsRoute = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/may-giat-samsung-ww90.html', 'cellphones');
  const hhRoute = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/dien-may/may-giat-samsung-ww90', 'hoanghamobile');
  const tikiRoute = makeRouteMapEntry(routeMap, 'https://tiki.vn/may-giat-samsung-ww90-p12345.html', 'tiki');
  const lzdRoute = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/may-giat-samsung-ww90-i999.html', 'lazada');

  const item = {
    id: 'cellphones:ww90',
    platform: 'cellphones',
    title: 'Máy giặt Samsung Inverter 9kg WW90TP44DSB',
    priceVnd: 8990000,
    goPath: cpsRoute.goPath,
    price_by_platform: [
      { platform: 'cellphones', title: 'Máy giặt Samsung WW90', price_vnd: 8990000, go_path: cpsRoute.goPath, observed_at: '2026-12-02T10:00:00Z' },
      { platform: 'hoanghamobile', title: 'Máy giặt Samsung WW90 chính hãng', price_vnd: 8690000, go_path: hhRoute.goPath, observed_at: '2026-12-02T10:05:00Z' },
      { platform: 'lazada', title: 'Máy giặt Samsung 9kg WW90', price_vnd: 8850000, go_path: lzdRoute.goPath, observed_at: '2026-12-02T10:08:00Z' },
      { platform: 'tiki', title: 'Máy giặt Samsung 9kg WW90', price_vnd: 9150000, go_path: tikiRoute.goPath, observed_at: '2026-12-02T10:10:00Z' },
    ],
  };

  const cc = buildCrossCompareForItem(item, [], routeMap, { isValidRouteEntry });
  assert.ok(cc, 'Expected cross_compare to be built');
  assert.equal(cc.kind, 'cung-mon');
  assert.equal(cc.rows.length, 2);
  assert.deepEqual(
    cc.rows.map((r) => r.platform),
    ['lazada', 'tiki']
  );
  assert.equal(cc.rows[0].price_vnd, 8850000);
  assert.equal(cc.rows[1].price_vnd, 9150000);
  for (const row of cc.rows) {
    assert.ok(CORE_COMPARE_PLATFORMS.has(row.platform));
    assert.match(row.go_path, SNAPSHOT_GO_PATH_RE);
  }
});

test('POSITIVE: Priority 2 returns kind="cung-loai" with 1-3 distinct JayT platforms, same category, shared core keyword, +/-40% price, NEVER hoanghamobile', () => {
  const routeMap = new Map();
  const lzdRoute = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/tai-nghe-bluetooth-baseus-i101.html', 'lazada');
  const tikiRoute = makeRouteMapEntry(routeMap, 'https://tiki.vn/tai-nghe-bluetooth-anker-p202.html', 'tiki');
  const hhRoute = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/tai-nghe/tai-nghe-bluetooth-xiaomi', 'hoanghamobile');
  const cpsRoute = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/tai-nghe-khong-day-soundpeats.html', 'cellphones');

  const pool = prepareCrossCatalogPool([
    { id: 'lzd:1', platform: 'lazada', title: 'Tai nghe bluetooth Baseus Bowie WM02', price_vnd: 310000, go_path: lzdRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
    { id: 'tiki:1', platform: 'tiki', title: 'Tai nghe không dây Anker R50i', price_vnd: 350000, go_path: tikiRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
    { id: 'hh:1', platform: 'hoanghamobile', title: 'Tai nghe bluetooth Redmi Buds 6 Play', price_vnd: 299000, go_path: hhRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
    { id: 'cps:1', platform: 'cellphones', title: 'Tai nghe bluetooth SoundPEATS Clear', price_vnd: 400000, go_path: cpsRoute.goPath, observed_at: '2026-12-02T09:00:00Z' },
  ]);

  // prepareCrossCatalogPool itself must drop external non-JayT retailers
  assert.equal(pool.some((p) => p._plat === 'hoanghamobile'), false);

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
  assert.ok(!plats.has('hoanghamobile'));
  for (const row of cc.rows) {
    assert.ok(CORE_COMPARE_PLATFORMS.has(row.platform));
    assert.match(row.go_path, SNAPSHOT_GO_PATH_RE);
    assert.ok(row.price_vnd >= 300000 * CROSS_COMPARE_MIN_PRICE_RATIO && row.price_vnd <= 300000 * CROSS_COMPARE_MAX_PRICE_RATIO);
  }
});

test('NEGATIVE: rejects bare URLs, unregistered routes, same platform, different category, zero core-keyword overlap, external stores, and expired items', () => {
  const routeMap = new Map();
  const tikiBook = makeRouteMapEntry(routeMap, 'https://tiki.vn/sach-ky-nang-p1.html', 'tiki');
  const tikiTech = makeRouteMapEntry(routeMap, 'https://tiki.vn/chuot-gaming-p2.html', 'tiki');
  const shopeeSame = makeRouteMapEntry(routeMap, 'https://shopee.vn/tai-nghe-i.1.2', 'shopee');
  const lzdExpired = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/tai-nghe-expired-i9.html', 'lazada');
  const hhValid = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/tai-nghe/tai-nghe-bluetooth', 'hoanghamobile');

  const pool = prepareCrossCatalogPool([
    { id: 'hh:valid', platform: 'hoanghamobile', title: 'Tai nghe bluetooth chính hãng', price_vnd: 300000, go_path: hhValid.goPath },
    { id: 'lzd:unreg', platform: 'lazada', title: 'Tai nghe bluetooth chưa đăng ký route', price_vnd: 300000, go_path: '/go/snapshot-0123456789abcdef01234567' },
    { id: 'sh:same', platform: 'shopee', title: 'Tai nghe bluetooth Shopee', price_vnd: 300000, go_path: shopeeSame.goPath },
    { id: 'tk:book', platform: 'tiki', title: 'Sách hướng dẫn chọn tai nghe hay', price_vnd: 300000, go_path: tikiBook.goPath },
    { id: 'tk:zero', platform: 'tiki', title: 'Chuột gaming Logitech G102', price_vnd: 300000, go_path: tikiTech.goPath },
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
  });
  assert.equal(cc, null, 'Expected null when no verified JayT candidate passes all strict core-keyword gates');
});

test('NEGATIVE (TDH 03/12 preview 2ba16e76): never matches mismatched product types or external retailers', () => {
  const routeMap = new Map();
  const spWatchStrap = makeRouteMapEntry(routeMap, 'https://shopee.vn/day-deo-dong-ho-huawei-i.1.2', 'shopee');
  const hhWatchStrap = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/phu-kien/day-deo-dong-ho-huawei-easyfit-2', 'hoanghamobile');
  const lzdSunscreen = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/kem-chong-nang-skin-aqua-i10.html', 'lazada');
  const spEarphone = makeRouteMapEntry(routeMap, 'https://shopee.vn/tai-nghe-bluetooth-i.2.3', 'shopee');
  const cpsCamStrap = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/day-deo-may-anh-pgytech.html', 'cellphones');
  const spHub = makeRouteMapEntry(routeMap, 'https://shopee.vn/hub-usb-type-c-i.3.4', 'shopee');
  const spMousepad = makeRouteMapEntry(routeMap, 'https://shopee.vn/lot-chuot-gaming-i.4.5', 'shopee');
  const lzdCotton = makeRouteMapEntry(routeMap, 'https://www.lazada.vn/products/bong-tay-trang-222-mieng-i11.html', 'lazada');
  const spWallCharger = makeRouteMapEntry(routeMap, 'https://shopee.vn/cu-sac-nhanh-20w-i.5.6', 'shopee');
  const hhWatch = makeRouteMapEntry(routeMap, 'https://hoanghamobile.com/dong-ho/apple-watch-series-11', 'hoanghamobile');

  const pool = prepareCrossCatalogPool([
    { id: 'sp:strap', platform: 'shopee', title: 'Dây đeo đồng hồ Huawei EasyFit 2', price_vnd: 50000, go_path: spWatchStrap.goPath },
    { id: 'hh:strap', platform: 'hoanghamobile', title: 'Dây đeo đồng hồ Huawei EasyFit 2', price_vnd: 50000, go_path: hhWatchStrap.goPath },
    { id: 'sp:pad', platform: 'shopee', title: 'Lót chuột gaming chống trượt size lớn', price_vnd: 49000, go_path: spMousepad.goPath },
    { id: 'lzd:sun', platform: 'lazada', title: 'Kem chống nắng trang điểm Skin Aqua Tone Up', price_vnd: 125000, go_path: lzdSunscreen.goPath },
    { id: 'sp:ear', platform: 'shopee', title: 'Tai nghe bluetooth không dây mini', price_vnd: 50000, go_path: spEarphone.goPath },
    { id: 'cps:camstrap', platform: 'cellphones', title: 'Dây đeo cổ tay máy ảnh PGYTECH', price_vnd: 495000, go_path: cpsCamStrap.goPath },
    { id: 'sp:hub', platform: 'shopee', title: 'Hub USB Type-C chuyển đổi đa năng', price_vnd: 450000, go_path: spHub.goPath },
    { id: 'lzd:cotton', platform: 'lazada', title: 'Bông tẩy trang 222 miếng 3 lớp', price_vnd: 120000, go_path: lzdCotton.goPath },
    { id: 'sp:charger', platform: 'shopee', title: 'Củ sạc nhanh Baseus 20W', price_vnd: 250000, go_path: spWallCharger.goPath },
    { id: 'hh:aw', platform: 'hoanghamobile', title: 'Apple Watch Series 11 GPS 42mm', price_vnd: 9990000, go_path: hhWatch.goPath },
  ]);

  // 1. Mouse (49k, Lazada) must NEVER match Watch Strap (50k) or Mousepad (49k)
  assert.equal(
    buildCrossCompareForItem(
      { id: 'lazada:279050540', platform: 'lazada', title: 'Chuột không dây FORTER V181', priceVnd: 49000 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'Wireless mouse must never match watch strap or mousepad'
  );

  // 2. Makeup Mirror (126k, Tiki) must NEVER match Sunscreen (125k, Lazada)
  assert.equal(
    buildCrossCompareForItem(
      { id: 'tiki:mirror', platform: 'tiki', title: 'Gương Trang Điểm Gấp Gọn Kai', priceVnd: 126000 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'Makeup mirror must never match makeup sunscreen'
  );

  // 3. Earphone Cleaning Brush (50k, TikTok) must NEVER match Bluetooth Earphones (50k, Shopee)
  assert.equal(
    buildCrossCompareForItem(
      { id: 'tiktok:brush', platform: 'tiktokshop', title: 'Cọ vệ sinh tai nghe đa năng 3 trong 1', priceVnd: 50000 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'Earphone cleaning brush must never match earphones'
  );

  // 4. Backpack (518k, Lazada) must NEVER match Camera Strap (495k, CellphoneS) or USB Hub (450k, Shopee)
  assert.equal(
    buildCrossCompareForItem(
      { id: 'lazada:2085255263', platform: 'lazada', title: 'MARK RYDEN Balo Học Sinh Chống Nước 15.6 inch', priceVnd: 518420 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'Backpack must never match camera strap or USB hub via category-only fallback'
  );

  // 5. Micellar Water must NEVER match Cotton Pads ("bông tẩy trang")
  assert.equal(
    buildCrossCompareForItem(
      { id: 'shopee:micellar', platform: 'shopee', title: 'Nước tẩy trang L-Oreal Micellar Water 400ml', priceVnd: 130000 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'Micellar water must never match cotton pads'
  );

  // 6. Power Bank with "sạc nhanh" must NEVER match Wall Charger ("củ sạc nhanh")
  assert.equal(
    buildCrossCompareForItem(
      { id: 'tiki:powerbank', platform: 'tiki', title: 'Sạc dự phòng Baseus 10000mAh sạc nhanh 20W', priceVnd: 260000 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'Power bank must never match wall charger'
  );

  // 7. Apple Watch (CellphoneS) must NEVER match hoanghamobile Apple Watch
  assert.equal(
    buildCrossCompareForItem(
      { id: 'cellphones:3049_97179', platform: 'cellphones', title: 'Apple Watch Series 10 42mm GPS', priceVnd: 11390000 },
      pool,
      routeMap,
      { isValidRouteEntry }
    ),
    null,
    'External hoanghamobile retailer must never be matched for Apple Watch'
  );
});

test('NEGATIVE: Priority 1 refuses bare URLs inside price_by_platform and returns null', () => {
  const routeMap = new Map();
  const item = {
    id: 'cellphones:bare-only',
    platform: 'cellphones',
    title: 'Điện thoại iPhone 16 Pro 256GB',
    priceVnd: 28000000,
    price_by_platform: [
      { platform: 'cellphones', title: 'iPhone 16 Pro 256GB', price_vnd: 28000000, go_path: 'https://cellphones.com.vn/iphone-16-pro.html' },
      { platform: 'tiki', title: 'iPhone 16 Pro 256GB', price_vnd: 27990000, go_path: 'https://tiki.vn/iphone-16-pro-p1.html' },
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
  const rHighOut = makeRouteMapEntry(routeMap, 'https://cellphones.com.vn/binh-giu-nhiet-141.html', 'cellphones');

  const pool = prepareCrossCatalogPool([
    { id: 't1', platform: 'tiki', title: 'Bình giữ nhiệt LocknLock 500ml', price_vnd: 60000, go_path: rLowIn.goPath },
    { id: 'l1', platform: 'lazada', title: 'Bình giữ nhiệt Elmich 500ml', price_vnd: 140000, go_path: rHighIn.goPath },
    { id: 'c1', platform: 'cellphones', title: 'Bình giữ nhiệt Xiaomi 500ml', price_vnd: 59000, go_path: rLowOut.goPath },
    { id: 'c2', platform: 'cellphones', title: 'Bình giữ nhiệt Inox 500ml', price_vnd: 141000, go_path: rHighOut.goPath },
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

test('BOUNDARY: Vietnamese core-keyword tokens preserve NFC diacritics and enforce accessory guards', () => {
  assert.ok(tokenizeCrossTitle('Ba lô laptop chống sốc 15.6 inch').has('balo'));
  assert.ok(tokenizeCrossTitle('Balo du lịch thời trang').has('balo'));
  assert.ok(tokenizeCrossTitle('Máy lạnh Inverter 1HP').has('may_lanh'));
  assert.ok(tokenizeCrossTitle('Điều hòa 1 chiều 9000BTU').has('may_lanh'));
  assert.ok(tokenizeCrossTitle('Set bộ ngủ lụa nữ').has('bo_ngu'));
  assert.ok(tokenizeCrossTitle('Bộ pijama mặc nhà cotton').has('bo_ngu'));
  const brushTokens = tokenizeCrossTitle('Cọ vệ sinh tai nghe bluetooth');
  assert.ok(brushTokens.has('co_ve_sinh'));
  assert.equal(brushTokens.has('tai_nghe'), false);
  const strapTokens = tokenizeCrossTitle('Dây đeo đồng hồ Huawei EasyFit 2');
  assert.ok(strapTokens.has('day_deo_dong_ho'));
  assert.equal(strapTokens.has('dong_ho_thong_minh'), false);
  // NFC diacritic disambiguation (real feed regression checks)
  const mirrorTokens = tokenizeCrossTitle('Gương Trang Điểm Gấp Gọn Kai Chống Vỡ');
  assert.deepEqual([...mirrorTokens], ['guong']);
  const noodleTokens = tokenizeCrossTitle('Combo 10 Gói Mỳ Sợi To Ăn Liền');
  assert.deepEqual([...noodleTokens], ['mi_mien']);
  const moldTokens = tokenizeCrossTitle('Bộ cutter 4 khuôn nhựa cắt nhấn cookie');
  assert.deepEqual([...moldTokens], ['khuon_banh']);
  const bookTokens = tokenizeCrossTitle('Văn Học Cổ Điển Tóm Lược - Bá Tước');
  assert.deepEqual([...bookTokens], ['sach']);
  const decalTokens = tokenizeCrossTitle('Decal Đồ Ăn Vặt, Trà Sữa Trang Trí');
  assert.deepEqual([...decalTokens], ['decal']);
  assert.equal(tokenizeCrossTitle('Bộ trò chơi Ô ăn quan viên gỗ').size, 0);
  assert.deepEqual([...tokenizeCrossTitle('Sữa Tắm Cho Chó Mèo Olive Essence')], ['thu_cung']);
  assert.deepEqual([...tokenizeCrossTitle('Đèn ngủ để bàn trang trí phòng ngủ đọc sách')], ['den_ban']);
  assert.deepEqual([...tokenizeCrossTitle('Combo 2 Túi nước giặt Lix hương nước hoa')], ['nuoc_giat']);
  assert.deepEqual([...tokenizeCrossTitle('Cọ quét mặt nạ, cọ đắp nạ, mask siêu mềm')], ['co_trang_diem']);
  assert.deepEqual([...tokenizeCrossTitle('Thanh treo quần áo 5 chấu inox 304')], ['gia_treo']);
  assert.deepEqual([...tokenizeCrossTitle('Combo 5c Quần Lót Nữ Lụa Satin')], ['do_lot']);
  assert.deepEqual([...tokenizeCrossTitle('Combo 2 Thùng Sữa 9 loại hạt Vinamilk')], ['sua_uong']);
  assert.deepEqual([...tokenizeCrossTitle('500Gram Hạt mix sấy nguyên vị lợi sữa')], ['hat_ngu_coc']);
  assert.deepEqual([...tokenizeCrossTitle('[TẶNG nước hoa] Sữa tắm gội nam hương nước hoa')], ['sua_tam']);
  assert.deepEqual([...tokenizeCrossTitle('Que nhựa trộn và đắp mặt nạ, thìa nhựa trộn mask')], ['co_trang_diem']);
  assert.deepEqual([...tokenizeCrossTitle('Sữa rửa mặt dưỡng ẩm tối ưu Hada Labo')], ['sua_rua_mat']);
  assert.deepEqual([...tokenizeCrossTitle('MARK RYDEN Balo Cho Nam Phù Hợp Laptop 17 inch')], ['balo']);
  assert.equal(tokenizeCrossTitle('Người Mẹ').size, 0);
});

test('BOUNDARY: registerCandidateRoute lazily wraps approved JayT URL into verified /go/snapshot- route and ignores external stores', () => {
  const routeMap = new Map();
  const pool = prepareCrossCatalogPool([
    {
      id: 'hh:lazy',
      platform: 'hoanghamobile',
      title: 'Củ sạc nhanh Anker 20W Type-C',
      price_vnd: 230000,
      source_url: 'https://hoanghamobile.com/sac-cap/cu-sac-nhanh-anker-20w',
    },
    {
      id: 'tiki:lazy',
      platform: 'tiki',
      title: 'Củ sạc nhanh Anker 20W Type-C',
      price_vnd: 250000,
      source_url: 'https://tiki.vn/cu-sac-nhanh-anker-20w-p999.html',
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
  assert.equal(cc.rows[0].platform, 'tiki');
  assert.match(cc.rows[0].go_path, SNAPSHOT_GO_PATH_RE);
  const hash = cc.rows[0].go_path.slice('/go/snapshot-'.length);
  const stored = routeMap.get(hash);
  assert.ok(stored && stored.aff_link.startsWith(`${AFF_PREFIX}/`));
});
