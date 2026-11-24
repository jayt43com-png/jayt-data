import test from 'node:test';
import assert from 'node:assert/strict';
import {tiktokWatchRecords, TIKTOK_ACCOUNT, TIKTOK_CAMPAIGN} from '../lib/tiktok-watch.mjs';
import {buildListingOffers, listingOfferErrors, LISTING_LABEL} from '../lib/listing-offers.mjs';

const NOW = Date.parse('2026-11-24T05:00:00.000Z');
const NOW_ISO = '2026-11-24T05:00:00.000Z';
const FORBIDDEN_DEAL_KEYS = ['discount', 'price_original', 'saving_vnd', 'sale_pct_declared', 'evidence_level', 'sparkline'];
const EXPECTED_RECORD_KEYS = ['aff_link', 'checked_at', 'dealEligible', 'id', 'image', 'listingPrice', 'listing_tier', 'name', 'platform', 'priceKind', 'product_url', 'shop_name', 'units_sold'];

// Sample rows from AccessTrade /v1/tiktokshop_product_feeds (tt-sample.json).
const SAMPLE_FEED = [
 {
  id: '1735314245388371705',
  title: 'KHỚP NỐI NHANH inox đầu cái ren 14',
  units_sold: 21,
  original_price: {currency: 'VND', maximum_amount: '60000', minimum_amount: '60000'},
  detail_link: 'https://shop.tiktok.com/view/product/1735314245388371705?region=VN&local=en',
  main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/ac03e7d7287e4a5f962a067029335555~tplv-aphluv4xwc-origin-webp.webp?dr=15572&from=3377431861&idc=my3&ps=933b5bde&shcp=3c3d9ffb&shp=c94f8535&t=555f072d',
  shop: {name: 'Thủy lực phong nhã'},
  has_inventory: true,
  sales_price: {currency: '', maximum_amount: '', minimum_amount: ''}
 },
 {
  id: '1731990080196347519',
  title: 'BẢN VẼ VƯƠNG MIỆN MISS UNIVERSE 2002-2007, 2018-2018 (3 BẢN).',
  units_sold: 79,
  original_price: {currency: 'VND', maximum_amount: '11500', minimum_amount: '11500'},
  detail_link: 'https://shop.tiktok.com/view/product/1731990080196347519?region=VN&local=en',
  main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/b5a8e38c04e245aeafd33e6cf80bf3f1~tplv-aphluv4xwc-origin-webp.webp?dr=15572&from=3377431861&idc=my3&ps=933b5bde&shcp=3c3d9ffb&shp=c94f8535&t=555f072d',
  shop: {name: 'Chkhang'},
  has_inventory: true,
  sales_price: {currency: '', maximum_amount: '', minimum_amount: ''}
 },
 {
  id: '1732942138870433407',
  title: 'BẢN VẼ VƯƠNG MIỆN MISS GRAND INTERNATIONAL 2019-2021 (3 BẢN).',
  units_sold: 221,
  original_price: {currency: 'VND', maximum_amount: '15000', minimum_amount: '15000'},
  detail_link: 'https://shop.tiktok.com/view/product/1732942138870433407?region=VN&local=en',
  main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/8c4a85ae54a24da1a126dca462afb65f~tplv-aphluv4xwc-origin-webp.webp?dr=15572&from=3377431861&idc=my3&ps=933b5bde&shcp=3c3d9ffb&shp=c94f8535&t=555f072d',
  shop: {name: 'Chkhang'},
  has_inventory: true,
  sales_price: {currency: '', maximum_amount: '', minimum_amount: ''}
 },
 {
  id: '1737238340792518339',
  title: 'Sữa Tắm Hương Hoa H\u1ed3ng 225g Dầu Bơ Shea Dưỡng Ẩm Mềm Mịn Da Lưu Hương Thơm Cả Ngày, Rose-scented body wash',
  units_sold: 120,
  original_price: {currency: 'VND', maximum_amount: '38147', minimum_amount: '38147'},
  detail_link: 'https://shop.tiktok.com/view/product/1737238340792518339?region=VN&local=en',
  main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/49d619a13628427f9b95a1ce659b0d5e~tplv-aphluv4xwc-origin-webp.webp?dr=15572&from=3377431861&idc=my3&ps=933b5bde&shcp=3c3d9ffb&shp=c94f8535&t=555f072d',
  shop: {name: 'Beautrend Lab'},
  has_inventory: true,
  sales_price: {currency: '', maximum_amount: '', minimum_amount: ''}
 }
];

const makeProduct = (overrides = {}) => ({
 id: '1735314245388371705',
 title: 'Khớp nối nhanh inox đầu cái ren 14',
 units_sold: 25,
 original_price: {currency: 'VND', minimum_amount: '60000', maximum_amount: '60000'},
 detail_link: 'https://shop.tiktok.com/view/product/1735314245388371705?region=VN&local=en',
 main_image_url: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/img.webp',
 shop: {name: 'Shop Chuan'},
 has_inventory: true,
 sales_price: {currency: '', minimum_amount: '', maximum_amount: ''},
 ...overrides
});

test('sample feed rows emit full Tier C records, sorted by units_sold desc, with valid aff_link and no deal fields', () => {
 const {records, held} = tiktokWatchRecords(SAMPLE_FEED, {now: NOW});
 assert.equal(records.length, 4);
 assert.deepEqual(held, {});
 assert.deepEqual(records.map(r => r.id), [
  'tiktokshop:1732942138870433407',
  'tiktokshop:1737238340792518339',
  'tiktokshop:1731990080196347519',
  'tiktokshop:1735314245388371705'
 ]);
 assert.deepEqual(records.map(r => r.units_sold), [221, 120, 79, 21]);
 assert.deepEqual(records.map(r => r.listingPrice), [15000, 38147, 11500, 60000]);

 for (const r of records) {
  assert.deepEqual(Object.keys(r).sort(), EXPECTED_RECORD_KEYS);
  assert.equal(r.platform, 'tiktokshop');
  assert.equal(r.priceKind, 'LISTING');
  assert.equal(r.dealEligible, false);
  assert.equal(r.listing_tier, 'C');
  assert.equal(r.checked_at, NOW_ISO);
  assert.equal(new URL(r.product_url).hostname, 'shop.tiktok.com');
  assert.equal(r.aff_link, `https://go.isclix.com/deep_link/${TIKTOK_ACCOUNT}/${TIKTOK_CAMPAIGN}?url=${encodeURIComponent(r.product_url)}`);
  const aff = new URL(r.aff_link);
  assert.deepEqual([...aff.searchParams.keys()], ['url']);
  assert.equal(aff.searchParams.get('url'), r.product_url);
  for (const key of FORBIDDEN_DEAL_KEYS) assert.equal(key in r, false);
 }
});

test('rejects invalid row structures, short or non-digit IDs, and malformed prices as ROW_INVALID', () => {
 const {records, held} = tiktokWatchRecords([
  null,
  'bad',
  makeProduct({id: '12345'}),
  makeProduct({id: 'abc123456'}),
  makeProduct({id: 1735314245}),
  makeProduct({original_price: null}),
  makeProduct({original_price: {currency: 'VND', minimum_amount: '5000.5', maximum_amount: '5000.5'}}),
  makeProduct({original_price: {currency: 'USD', minimum_amount: '50000', maximum_amount: '50000'}})
 ], {now: NOW});
 assert.equal(records.length, 0);
 assert.equal(held.ROW_INVALID, 8);
});

test('rejects non-https and non-tiktok detail_link as BAD_LINK while allowing *.tiktok.com', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '100001', detail_link: 'http://shop.tiktok.com/view/product/100001?region=VN'}),
  makeProduct({id: '100002', detail_link: 'https://evil.com/view/product/100002'}),
  makeProduct({id: '100003', detail_link: 'https://eviltiktok.com/view/product/100003'}),
  makeProduct({id: '100004', detail_link: 'https://shop.tiktok.com.evil.com/view/product/100004'}),
  makeProduct({id: '100005', detail_link: 'not-a-url'}),
  makeProduct({id: '100006', detail_link: 'https://m.tiktok.com/view/product/100006?region=VN'})
 ], {now: NOW});
 assert.equal(records.length, 1);
 assert.equal(records[0].id, 'tiktokshop:100006');
 assert.equal(held.BAD_LINK, 5);
});

test('rejects out-of-stock rows as NO_STOCK', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '100011', has_inventory: false}),
  makeProduct({id: '100012', has_inventory: undefined}),
  makeProduct({id: '100013', has_inventory: 'true'})
 ], {now: NOW});
 assert.equal(records.length, 0);
 assert.equal(held.NO_STOCK, 3);
});

test('rejects empty or symbol-only titles as JUNK_NAME', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '100021', title: ''}),
  makeProduct({id: '100022', title: '   '}),
  makeProduct({id: '100023', title: '--- 123 ---'}),
  makeProduct({id: '100024', title: null})
 ], {now: NOW});
 assert.equal(records.length, 0);
 assert.equal(held.JUNK_NAME, 4);
});

test('rejects data-factory and test SKU titles as TEST_SKU before LOW_SALES', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '100031', title: 'Sản phẩm nhà máy dữ liệu sao chép', original_price: {currency: 'VND', minimum_amount: '10000', maximum_amount: '10000'}, units_sold: 0}),
  makeProduct({id: '100032', title: 'San pham nha may du lieu sao...', original_price: {currency: 'VND', minimum_amount: '10000', maximum_amount: '10000'}, units_sold: 0}),
  makeProduct({id: '100033', title: 'Data Factory widget'}),
  makeProduct({id: '100034', title: 'Test SKU 01'}),
  makeProduct({id: '100035', title: 'SKU test 02'}),
  makeProduct({id: '100036', title: 'Áo thun test mẫu'}),
  makeProduct({id: '100037', title: 'Hàng demo mới'}),
  makeProduct({id: '100038', title: 'Áo khoác latest 2026'})
 ], {now: NOW});
 assert.equal(records.length, 1);
 assert.equal(records[0].id, 'tiktokshop:100038');
 assert.equal(held.TEST_SKU, 7);
 assert.equal(held.LOW_SALES, undefined);
});

test('enforces units_sold >= 20 integer boundary (19 rejected, 20 kept)', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '200001', units_sold: 19}),
  makeProduct({id: '200002', units_sold: 0}),
  makeProduct({id: '200003', units_sold: 20.5}),
  makeProduct({id: '200004', units_sold: '25'}),
  makeProduct({id: '200020', units_sold: 20})
 ], {now: NOW});
 assert.equal(records.length, 1);
 assert.equal(records[0].id, 'tiktokshop:200020');
 assert.equal(records[0].units_sold, 20);
 assert.equal(held.LOW_SALES, 4);
});

test('rejects price ranges (min !== max) as PRICE_RANGE and ignores sales_price', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '200031', original_price: {currency: 'VND', minimum_amount: '50000', maximum_amount: '60000'}}),
  makeProduct({
   id: '200032',
   original_price: {currency: 'VND', minimum_amount: '50000', maximum_amount: '50000'},
   sales_price: {currency: 'VND', minimum_amount: '25000', maximum_amount: '25000'}
  })
 ], {now: NOW});
 assert.equal(records.length, 1);
 assert.equal(records[0].listingPrice, 50000);
 assert.equal(held.PRICE_RANGE, 1);
 for (const key of FORBIDDEN_DEAL_KEYS) assert.equal(key in records[0], false);
});

test('enforces price bounds 5,000..1,000,000 VND (4,999 and 1,000,001 rejected)', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '300001', shop: {name: 'S1'}, original_price: {currency: 'VND', minimum_amount: '4999', maximum_amount: '4999'}}),
  makeProduct({id: '300002', shop: {name: 'S2'}, original_price: {currency: 'VND', minimum_amount: '5000', maximum_amount: '5000'}}),
  makeProduct({id: '300003', shop: {name: 'S3'}, original_price: {currency: 'VND', minimum_amount: '1000000', maximum_amount: '1000000'}}),
  makeProduct({id: '300004', shop: {name: 'S4'}, original_price: {currency: 'VND', minimum_amount: '1000001', maximum_amount: '1000001'}})
 ], {now: NOW});
 assert.deepEqual(records.map(r => r.listingPrice), [5000, 1000000]);
 assert.equal(held.PRICE_OUT_OF_BOUNDS, 2);
});

test('filters excluded whole words (thuoc, ..cu.., etc.) without false positives on cuc, vay, thuoc ke, dung cu', () => {
 const excludedTitles = [
  'thuoc nho mat',
  'Thuốc ho thảo dược',
  'Hàng ..cu.. giá rẻ',
  'Điện thoại cũ 99%',
  'Thực phẩm chức năng bổ gan',
  'Rượu vang nhập khẩu',
  'Đồ chơi 18+ cặp đôi',
  'Hỗ trợ vay tiêu dùng',
  'Bảo hiểm xe máy',
  'Viên uống sáng da',
  'Bao cao su siêu mỏng',
  'Máy like new 98%',
  'Hàng trưng bày cửa hàng',
  'Collagen uống đẹp da',
  'Thực phẩm bổ sung năng lượng'
 ];
 const allowedTitles = [
  'Hoa cúc sấy khô',
  'cuc ao go tu nhien',
  'Váy midi nữ mùa hè',
  'Thước kẻ học sinh 20cm',
  'Dụng cụ nhà bếp inox',
  'Củ sạc nhanh 20W',
  'Dùng được cho mọi loại bếp'
 ];
 const rows = [
  ...excludedTitles.map((title, i) => makeProduct({id: String(400000 + i), shop: {name: 'Ex' + i}, title})),
  ...allowedTitles.map((title, i) => makeProduct({id: String(410000 + i), shop: {name: 'Ok' + i}, title}))
 ];
 const {records, held} = tiktokWatchRecords(rows, {now: NOW});
 assert.equal(records.length, allowedTitles.length);
 assert.equal(held.EXCLUDED_TERM, excludedTitles.length);
});

test('requires https *.ibyteimg.com main_image_url or holds NO_IMAGE', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '420001', main_image_url: 'https://cdn.evil.com/a.webp'}),
  makeProduct({id: '420002', main_image_url: 'http://p16-oec-sg.ibyteimg.com/a.webp'}),
  makeProduct({id: '420003', main_image_url: 'https://fakeibyteimg.com/a.webp'}),
  makeProduct({id: '420004', main_image_url: 'https://ibyteimg.com/a.webp'}),
  makeProduct({id: '420005', main_image_url: ''}),
  makeProduct({id: '420006', main_image_url: 'https://p19-oec-va.ibyteimg.com/pic.webp'})
 ], {now: NOW});
 assert.equal(records.length, 1);
 assert.equal(records[0].id, 'tiktokshop:420006');
 assert.equal(held.NO_IMAGE, 5);
});

test('enforces perShop cap keeping highest units_sold items per shop', () => {
 const {records, held} = tiktokWatchRecords([
  makeProduct({id: '500001', shop: {name: 'Shop Mot'}, units_sold: 30}),
  makeProduct({id: '500002', shop: {name: 'Shop Mot'}, units_sold: 90}),
  makeProduct({id: '500003', shop: {name: 'Shop Mot'}, units_sold: 60})
 ], {now: NOW, perShop: 2});
 assert.deepEqual(records.map(r => r.id), ['tiktokshop:500002', 'tiktokshop:500003']);
 assert.equal(held.PER_SHOP_CAP, 1);
});

test('sorts stably by units_sold desc then id asc on ties', () => {
 const {records} = tiktokWatchRecords([
  makeProduct({id: '600003', shop: {name: 'S3'}, units_sold: 50}),
  makeProduct({id: '600001', shop: {name: 'S1'}, units_sold: 50}),
  makeProduct({id: '600004', shop: {name: 'S4'}, units_sold: 100}),
  makeProduct({id: '600002', shop: {name: 'S2'}, units_sold: 50})
 ], {now: NOW});
 assert.deepEqual(records.map(r => r.id), [
  'tiktokshop:600004',
  'tiktokshop:600001',
  'tiktokshop:600002',
  'tiktokshop:600003'
 ]);
});

test('caps output length at limit after sorting', () => {
 const rows = [20, 40, 60, 80, 100].map((units_sold, i) =>
  makeProduct({id: String(700000 + i), shop: {name: 'Shop ' + i}, units_sold})
 );
 const {records} = tiktokWatchRecords(rows, {now: NOW, limit: 3});
 assert.equal(records.length, 3);
 assert.deepEqual(records.map(r => r.units_sold), [100, 80, 60]);
});

test('buildListingOffers converts TikTok Tier C records with listing_tier, units_sold, image, and tiktok.com source', () => {
 const {records} = tiktokWatchRecords(SAMPLE_FEED, {now: NOW});
 const action = url => '/go/tt-' + new URL(url).pathname.split('/').pop();
 const {offers, dropped} = buildListingOffers(records, {action, now: NOW});
 assert.equal(offers.length, 4);
 assert.deepEqual(dropped, {});
 assert.deepEqual(listingOfferErrors(offers), []);

 const top = offers[0];
 assert.equal(top.id, 'tiktokshop:1732942138870433407');
 assert.equal(top.platform, 'tiktokshop');
 assert.equal(top.listing_tier, 'C');
 assert.equal(top.units_sold, 221);
 assert.equal(top.price_kind, 'LISTING');
 assert.equal(top.price_label, LISTING_LABEL);
 assert.equal(top.goPath, '/go/tt-1732942138870433407');
 assert.deepEqual(top.source, {label: 'tiktok.com', checkedAt: NOW_ISO, goPath: '/go/tt-1732942138870433407'});
 assert.deepEqual(top.image, {src: records[0].image, source: 'tiktokshop-feed'});

 const noImgRow = {...records[0], image: null};
 const noImgOut = buildListingOffers([noImgRow], {action, now: NOW});
 assert.equal('image' in noImgOut.offers[0], false);
 assert.deepEqual(listingOfferErrors(noImgOut.offers), []);

 const blocked = buildListingOffers(records, {action: () => null, now: NOW});
 assert.equal(blocked.offers.length, 0);
 assert.equal(blocked.dropped.NO_VERIFIED_LINK, 4);
});

test('buildListingOffers stays backward-compatible for Shopee rows (no image, listing_tier, or units_sold added)', () => {
 const shopeeRows = [
  {
   id: 'shopee:111222',
   platform: 'shopee',
   priceKind: 'LISTING',
   dealEligible: false,
   name: 'Binh giu nhiet 500ml',
   listingPrice: 149000,
   product_url: 'https://shopee.vn/product/1/111222',
   checked_at: NOW_ISO,
   image: 'https://cf.shopee.vn/file/abc',
   discount: 0
  },
  {
   id: 'shopee:111333',
   priceKind: 'LISTING',
   dealEligible: false,
   name: 'Binh giu nhiet 750ml',
   listingPrice: 189000,
   product_url: 'https://shopee.vn/product/1/111333',
   checked_at: NOW_ISO
  }
 ];
 const {offers, dropped} = buildListingOffers(shopeeRows, {action: () => '/go/sp', now: NOW});
 assert.deepEqual(dropped, {});
 assert.equal(offers.length, 2);
 assert.deepEqual(offers[0], {
  id: 'shopee:111222',
  title: 'Binh giu nhiet 500ml',
  platform: 'shopee',
  priceVnd: 149000,
  price_kind: 'LISTING',
  price_label: LISTING_LABEL,
  checked_at: NOW_ISO,
  goPath: '/go/sp',
  source: {label: 'shopee.vn', checkedAt: NOW_ISO, goPath: '/go/sp'}
 });
 assert.equal(offers[1].platform, 'shopee');
 assert.equal(offers[1].source.label, 'shopee.vn');
 assert.deepEqual(listingOfferErrors(offers), []);
});

test('listingOfferErrors rejects wrong listing_tier, wrong platform, units_sold < 20, bad image, and deal fields', () => {
 const baseTiktok = {
  id: 'tiktokshop:1735314245388371705',
  title: 'Khop noi nhanh inox',
  platform: 'tiktokshop',
  priceVnd: 60000,
  price_kind: 'LISTING',
  price_label: LISTING_LABEL,
  checked_at: NOW_ISO,
  goPath: '/go/tt-1',
  source: {label: 'tiktok.com', checkedAt: NOW_ISO, goPath: '/go/tt-1'},
  listing_tier: 'C',
  units_sold: 21,
  image: {src: 'https://p16-oec-sg.ibyteimg.com/a.webp', source: 'tiktokshop-feed'}
 };
 const baseShopee = {
  id: 'shopee:111222',
  title: 'Binh giu nhiet 500ml',
  platform: 'shopee',
  priceVnd: 149000,
  price_kind: 'LISTING',
  price_label: LISTING_LABEL,
  checked_at: NOW_ISO,
  goPath: '/go/sp-1',
  source: {label: 'shopee.vn', checkedAt: NOW_ISO, goPath: '/go/sp-1'}
 };
 const {units_sold: _dropUnits, ...tierCWithoutUnits} = baseTiktok;

 assert.deepEqual(listingOfferErrors([baseTiktok, baseShopee]), []);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, listing_tier: 'B'}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, platform: 'shopee'}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, platform: 'lazada'}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseShopee, platform: 'lazada'}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, units_sold: 19}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, units_sold: 20.5}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([tierCWithoutUnits]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, saving_vnd: 5000}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, discount: 10}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, price_original: 90000}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, sale_pct_declared: 15}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, evidence_level: 'B'}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, sparkline: [60000]}]), ['LISTING_OFFER_INVALID']);
 assert.deepEqual(listingOfferErrors([{...baseTiktok, image: {src: 'http://p16-oec-sg.ibyteimg.com/a.webp', source: 'tiktokshop-feed'}}]), ['LISTING_OFFER_INVALID']);
});

test('buildListingOffers handles mixed Shopee + TikTok rows and drops invalid platform or low-sales Tier C rows', () => {
 const {records} = tiktokWatchRecords([SAMPLE_FEED[0]], {now: NOW});
 const mixed = [
  {
   id: 'shopee:999001',
   platform: 'shopee',
   priceKind: 'LISTING',
   dealEligible: false,
   name: 'Coc su trang',
   listingPrice: 45000,
   product_url: 'https://shopee.vn/product/1/999001',
   checked_at: NOW_ISO
  },
  records[0],
  {...records[0], id: 'tiktokshop:999002', units_sold: 10},
  {...records[0], id: 'lazada:999003', platform: 'lazada'}
 ];
 const {offers, dropped} = buildListingOffers(mixed, {action: () => '/go/x', now: NOW});
 assert.equal(offers.length, 2);
 assert.equal(offers[0].source.label, 'shopee.vn');
 assert.equal(offers[1].source.label, 'tiktok.com');
 assert.equal(dropped.NOT_A_LISTING, 1);
 assert.equal(dropped.UNSUPPORTED_PLATFORM, 1);
 assert.deepEqual(listingOfferErrors(offers), []);
});
