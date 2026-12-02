import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {
 PLATFORM_COUPONS_SCHEMA,
 collectPlatformCouponsFromRows,
 isSelectiveProgramVoucher,
 isShopScopedPortalVoucher,
 parseIpriceTikiFreeshipHtml,
 runPlatformCouponsJob
} from '../scripts/platform-coupons-job.mjs';
import {matchItemCoupons} from '../lib/item-coupon-matcher.mjs';
import {exportStudioBundle, validateExportedBundle} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-12-02T17:10:00.000Z');
const FUTURE_END = '2026-12-31T16:59:00.000Z';
const FUTURE_MID = '2026-12-15T16:59:00.000Z';

const SAMPLE_PORTAL_ROWS = [
 // 1-4: Real Shopee selective-program vouchers -> MUST be scope: 'chuong_trinh', NEVER 'platform_wide'!
 {
  id: 61056, status: 'publish', isVoucherShop: false, isSelectiveVoucher: false,
  voucherCode: 'DEC26ID16', voucherType: 'percent', voucherAmount: 35, maxDiscount: 25000, minSpend: '20000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_END,
  title: 'Giảm 35% Đơn Tối Thiểu ₫20K Giảm tối đa ₫25K',
  longDescription: 'Chỉ áp dụng cho một số sản phẩm nhất định. Mã DEC26ID16 giảm 35% tối đa 25K cho đơn từ 20K khi mua sản phẩm có nhãn Shopee Xử Lý. HSD: 31-12-2026 23:59.',
  detailLink: 'https://shopee.vn/voucher/details?evcode=REVDMjZJRDE2&promotionId=1562752898207744',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 290, title: 'Xử Lý Bởi Shopee', slug: 'xu-ly-boi-shopee'}
 },
 {
  id: 61057, status: 'publish', isVoucherShop: false, isSelectiveVoucher: false,
  voucherCode: 'NSFDECP150', voucherType: 'percent', voucherAmount: 30, maxDiscount: 50000, minSpend: '80000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_MID,
  title: 'Giảm 30% Đơn Tối Thiểu ₫80K Giảm tối đa ₫50K',
  longDescription: 'Áp dụng cho các sản phẩm tham gia chương trình. Mã NSFDECP150 giảm 30% tối đa 50,000 VND cho đơn từ 80,000 VND. HSD: 23:59 15/12/2026',
  detailLink: 'https://shopee.vn/voucher/details?evcode=TlNGREVDUDE1MA%3D%3D&promotionId=1565265252618240',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 289, title: 'Shop triển vọng', slug: 'shop-trien-vong'}
 },
 {
  id: 61058, status: 'publish', isVoucherShop: false, isSelectiveVoucher: false,
  voucherCode: 'NSFDECP180', voucherType: 'percent', voucherAmount: 30, maxDiscount: 80000, minSpend: '120000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_MID,
  title: 'Giảm 30% Đơn Tối Thiểu ₫120K Giảm tối đa ₫80K',
  longDescription: 'Áp dụng cho các sản phẩm tham gia chương trình. Mã NSFDECP180 giảm 30% tối đa 80,000 VND cho đơn từ 120,000 VND. HSD: 23:59 15/12/2026',
  detailLink: 'https://shopee.vn/voucher/details?evcode=TlNGREVDUDE4MA%3D%3D&promotionId=1565265251176448',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 289, title: 'Shop triển vọng', slug: 'shop-trien-vong'}
 },
 {
  id: 61052, status: 'publish', isVoucherShop: false, isSelectiveVoucher: false,
  voucherCode: 'AFFDSHOPEE', voucherType: 'value', voucherAmount: 40000, maxDiscount: 40000, minSpend: '200000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_END,
  title: 'Giảm ₫40K Đơn Tối Thiểu ₫200K',
  longDescription: 'Mã AFFDSHOPEE giảm 40000đ cho đơn từ 200000đ. Áp dụng trên app cho một số sản phẩm tham gia chương trình. HSD: 23h59 ngày 31-12-2026.',
  detailLink: 'https://shopee.vn/voucher/details?evcode=QUZGRFNIT1BFRQ%3D%3D&promotionId=1562889655717888',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 242, title: 'Shop nổi bật', slug: 'shop-noi-bat'}
 },
 // 5: Truly whole-platform Tiki code (no selective/shop/club restriction) -> MUST be scope: 'platform_wide'!
 {
  id: 70001, status: 'publish', isVoucherShop: false, isSelectiveVoucher: false,
  voucherCode: 'TIKITOANSAN25', voucherType: 'value', voucherAmount: 25000, maxDiscount: null, minSpend: '250000',
  startAt: '2026-12-01T00:00:00.000Z', expiredAt: FUTURE_END,
  title: 'Giảm 25K đơn từ 250K toàn sàn Tiki',
  note: 'Áp toàn sàn Tiki cho mọi đơn hàng từ 250.000đ.',
  detailLink: 'https://tiki.vn/khuyen-mai/ma-giam-gia',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'},
  voucherCategory: {id: 213, title: 'Toàn Sàn', slug: 'toan-san'}
 },
 // --- MUST BE REJECTED ---
 {
  id: 51788, status: 'publish', isVoucherShop: false,
  voucherCode: 'NSLD2', voucherType: 'percent', voucherAmount: 10, maxDiscount: 35000, minSpend: '0',
  expiredAt: FUTURE_END, title: 'Giảm 10% tối đa 35K',
  note: 'Áp dụng cho sản phẩm của Nhà Sách Lao Động.',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'},
  voucherCategory: {id: 255, title: 'Nhà Sách Online', slug: 'nha-sach-online1'}
 },
 {
  id: 28225, status: 'publish', isVoucherShop: false,
  voucherCode: 'HKIM10', voucherType: 'value', voucherAmount: 10000, minSpend: '200000',
  expiredAt: FUTURE_END, title: 'Giảm 10K Cho đơn hàng từ 200K',
  note: 'Áp cho shop Tin Học Hoàng Kim',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'},
  voucherCategory: {id: 220, title: 'Điện Tử', slug: 'dien-tu'}
 },
 {
  id: 90001, status: 'publish', isVoucherShop: true,
  voucherCode: 'PTYHGT', voucherType: 'value', voucherAmount: 30000, minSpend: '200000',
  expiredAt: FUTURE_END, title: 'Giảm 30K đơn 200K',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 {
  id: 90002, status: 'publish', isVoucherShop: false,
  voucherCode: 'SPEGIFTS120LD2PYXXX', voucherType: 'value', voucherAmount: 50000, minSpend: '100000',
  expiredAt: FUTURE_END, title: 'Giảm 50K đơn 100K',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 {
  id: 90003, status: 'publish', isVoucherShop: false,
  voucherCode: 'NEWUSER50', voucherType: 'value', voucherAmount: 50000, minSpend: '100000',
  expiredAt: FUTURE_END, title: '[Khách hàng mới] Giảm 50K đơn đầu tiên',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 {
  id: 90004, status: 'publish', isVoucherShop: false,
  voucherCode: 'FSV12345', voucherType: 'value', voucherAmount: 15000, minSpend: '45000',
  expiredAt: FUTURE_END, title: 'Freeship 15K đơn 45K',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 274, title: 'Freeship', slug: 'freeship'}
 },
 {
  id: 90005, status: 'publish', isVoucherShop: false,
  voucherCode: 'UPTO12M', voucherType: 'value', voucherAmount: 12000000, minSpend: '0',
  expiredAt: FUTURE_END, title: 'Voucher Shopee giảm đến 12 triệu',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 {
  id: 57033, status: 'publish', isVoucherShop: false,
  voucherCode: 'APPDEAL', voucherType: 'percent', voucherAmount: 8, maxDiscount: 100000, minSpend: '0',
  expiredAt: FUTURE_END, title: 'Mã 8%',
  supplier: {id: 47, name: 'VietnamAirline', slug: 'vietnamairline'}
 }
];

test('selective-program vouchers (mot so san pham / tham gia chuong trinh / co nhan / Shopee Xu Ly) MUST get scope=chuong_trinh, NEVER platform_wide', () => {
 const res = collectPlatformCouponsFromRows(SAMPLE_PORTAL_ROWS, {now: NOW});
 assert.equal(res.offers.length, 5);
 // True platform_wide count: Shopee=0 (all 4 are chuong_trinh!), Tiki=1 (TIKITOANSAN25).
 assert.deepEqual(res.counts_by_platform, {shopee: 0, tiki: 1, lazada: 0, tiktokshop: 0});
 assert.deepEqual(res.program_counts_by_platform, {shopee: 4, tiki: 0, lazada: 0, tiktokshop: 0});
 assert.deepEqual(res.counts_by_scope, {platform_wide: 1, chuong_trinh: 4});

 for (const code of ['DEC26ID16', 'NSFDECP150', 'NSFDECP180', 'AFFDSHOPEE']) {
  const o = res.offers.find(x => x.code === code);
  assert.ok(o, `expected ${code}`);
  assert.equal(o.scope, 'chuong_trinh', `${code} MUST be chuong_trinh`);
  assert.match(o.id, /^shopee:program-/);
  assert.equal(o.source_tier, 'aggregator');
  assert.match(o.source, /tổng hợp/);
 }
 const tikiPlat = res.offers.find(x => x.code === 'TIKITOANSAN25');
 assert.equal(tikiPlat.scope, 'platform_wide');
 assert.equal(tikiPlat.id, 'tiki:platform-tikitoansan25');

 // Strict drop reasons
 assert.equal(res.dropped.SHOP_VOUCHER, 3);
 assert.equal(res.dropped.INVALID_OR_MASKED_CODE, 1);
 assert.equal(res.dropped.NEW_USER_ONLY, 1);
 assert.equal(res.dropped.FREESHIP_ONLY, 1);
 assert.equal(res.dropped.UPTO_ONLY, 1);
 assert.equal(res.dropped.UNSUPPORTED_PLATFORM, 1);
});

test('official source beats aggregator on duplicate code and shop/selective detectors behave accurately', () => {
 assert.equal(isShopScopedPortalVoucher({isVoucherShop: true, title: 'Giảm 20K'}), true);
 assert.equal(isShopScopedPortalVoucher({shopId: 1234, title: 'Giảm 20K'}), true);
 assert.equal(isShopScopedPortalVoucher({title: '[Tiki Trading]-Giảm 45K'}), true);
 assert.equal(isShopScopedPortalVoucher({title: 'Giảm 10%', note: 'Áp dụng cho sản phẩm của Nhà Sách Lao Động.'}), true);
 assert.equal(isShopScopedPortalVoucher({title: 'Giảm 10K', note: 'Áp cho shop Tin Học Hoàng Kim'}), true);
 assert.equal(isShopScopedPortalVoucher({title: 'Voucher Shopee giảm 30K đơn từ 150K'}), false);

 assert.equal(isSelectiveProgramVoucher(SAMPLE_PORTAL_ROWS[0]), true); // Shopee Xử Lý / có nhãn
 assert.equal(isSelectiveProgramVoucher(SAMPLE_PORTAL_ROWS[1]), true); // tham gia chương trình
 assert.equal(isSelectiveProgramVoucher(SAMPLE_PORTAL_ROWS[3]), true); // một số sản phẩm
 assert.equal(isSelectiveProgramVoucher(SAMPLE_PORTAL_ROWS[4]), false); // true toàn sàn

 const officialRow = {
  id: 'at-999', merchant: 'shopee', code: 'SHTOANSAN30', scope: 'toan_san', shop_id: null,
  title: 'Mã Shopee giảm 30K toàn sàn cho mọi đơn từ 150K', description: 'Áp toàn sàn Shopee cho mọi đơn từ 150.000đ.',
  discount_value: 30000, minimum_spend: 150000, expires_at: FUTURE_END, source_url: 'https://shopee.vn/m/ma-giam-gia',
  __sourceLabel: 'accesstrade.vn (chính thức)', __sourceTier: 'official'
 };
 const aggDup = {
  id: 888, status: 'publish', isVoucherShop: false, isSelectiveVoucher: false,
  voucherCode: 'SHTOANSAN30', voucherType: 'value', voucherAmount: 30000, minSpend: '150000',
  expiredAt: FUTURE_END, title: 'Mã Shopee giảm 30K toàn sàn', note: 'Áp toàn sàn Shopee.',
  supplier: {slug: 'shopee', name: 'Shopee'}, voucherCategory: {slug: 'toan-san', title: 'Toàn Sàn'},
  __sourceLabel: 'bloggiamgia.vn (tổng hợp)', __sourceTier: 'aggregator'
 };
 const merged = collectPlatformCouponsFromRows([aggDup, officialRow], {now: NOW});
 assert.equal(merged.offers.length, 1);
 assert.equal(merged.offers[0].scope, 'platform_wide');
 assert.equal(merged.offers[0].source_tier, 'official');
 assert.equal(merged.offers[0].source, 'accesstrade.vn (chính thức)');
});

test('parseIpriceTikiFreeshipHtml parses real Tiki platform Freeship offers and rejects new-user/missing-expiry', () => {
 const ok = parseIpriceTikiFreeshipHtml(
  '<div data-day="31" data-month="12" data-year="2026"></div>',
  {id: 243, title: 'Voucher freeship Tiki giảm 25K đơn từ 100K mỗi ngày', link: 'https://iprice.vn/tiki-fs-25k'},
  {now: NOW}
 );
 assert.ok(ok.offer);
 assert.equal(ok.offer.platform, 'tiki');
 assert.equal(ok.offer.code, null);
 assert.equal(ok.offer.is_freeship, true);
 assert.equal(ok.offer.scope, 'platform_wide');
 assert.equal(ok.offer.discount_vnd, 25000);
 assert.equal(ok.offer.min_spend_vnd, 100000);
 assert.equal(ok.offer.source, 'iprice.vn (tổng hợp)');

 const newUser = parseIpriceTikiFreeshipHtml(
  '<div data-day="31" data-month="12" data-year="2026"></div>',
  {id: 28463, title: '[Khách mới] Voucher Tiki freeship giảm 50K đơn hàng từ 0Đ', link: 'https://iprice.vn/tiki-new'},
  {now: NOW}
 );
 assert.equal(newUser.dropped, 'NEW_USER_OR_FORBIDDEN');
});

test('CT-03 honest item matching: Lazada 49K mouse and Tiki 126K mirror get platform Freeship (shipping_only), selective chuong_trinh NEVER attaches to arbitrary items', () => {
 const ck = new Date(NOW - 30 * 60000).toISOString();
 const GO = '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa';

 const lazadaFs = {
  id: 'lazada:campaign-iprice-freeship-20k', platform: 'lazada', code: null, scope: 'platform_wide',
  kind: 'FREESHIP', freeshipHighlight: true, discount_vnd: 20000, min_spend: 45000, min_known: true,
  title: 'Voucher freeship Lazada giảm 20K cho đơn hàng từ 45K',
  status: 'AVAILABLE', expiresAt: FUTURE_END, goPath: GO, source: {label: 'iprice.vn', checkedAt: ck, goPath: GO}
 };
 const lazadaMouse49k = {id: 'lazada:lazada:279050540', platform: 'lazada', priceVnd: 49000, status: 'AVAILABLE', title: '[HCM]Chuột không dây FORTER V181'};
 const mLz = matchItemCoupons(lazadaMouse49k, [lazadaFs], {now: NOW, includeAutoApply: true, includeFreeship: true});
 assert.equal(mLz.best_coupon, null);
 assert.equal(mLz.price_after_coupon, null);
 assert.equal(mLz.coupons_applicable.length, 1);
 assert.equal(mLz.coupons_applicable[0].shipping_only, true);
 assert.equal(mLz.coupons_applicable[0].save_vnd, 20000);

 const tikiFs = {
  id: 'tiki:iprice-tiki-freeship-25000-100000', platform: 'tiki', code: null, scope: 'platform_wide',
  kind: 'FREESHIP', freeshipHighlight: true, discount_vnd: 25000, min_spend: 100000, min_known: true,
  title: 'Freeship Tiki giảm 25.000đ đơn từ 100.000đ',
  status: 'AVAILABLE', expiresAt: FUTURE_END, goPath: GO, source: {label: 'iprice.vn (tổng hợp)', checkedAt: ck, goPath: GO}
 };
 const tikiMirror126k = {id: 'tiki:tiki.vn:62_7541713', platform: 'tiki', priceVnd: 126000, status: 'AVAILABLE', title: 'Gương Trang Điểm Gấp Gọn Kai'};
 const mTk = matchItemCoupons(tikiMirror126k, [tikiFs], {now: NOW, includeAutoApply: true, includeFreeship: true});
 assert.equal(mTk.best_coupon, null);
 assert.equal(mTk.price_after_coupon, null);
 assert.equal(mTk.coupons_applicable.length, 1);
 assert.equal(mTk.coupons_applicable[0].shipping_only, true);
 assert.equal(mTk.coupons_applicable[0].save_vnd, 25000);

 // Selective program Shopee code MUST NOT attach to arbitrary Shopee item!
 const selectiveShopee = {
  id: 'shopee:program-nsfdecp150', platform: 'shopee', code: 'NSFDECP150', scope: 'chuong_trinh',
  kind: 'PERCENT', value: 30, max_discount: 50000, min_spend: 80000, min_known: true,
  title: 'Mã Shopee NSFDECP150 (Shop triển vọng) · Giảm 30% tối đa 50.000đ đơn từ 80.000đ',
  terms: 'Áp dụng cho các sản phẩm tham gia chương trình.',
  status: 'AVAILABLE', expiresAt: FUTURE_MID, goPath: GO, source: {label: 'bloggiamgia.vn (tổng hợp)', checkedAt: ck, goPath: GO}
 };
 const shopeeItem = {id: 'shopee:shopee:999', platform: 'shopee', priceVnd: 150000, status: 'AVAILABLE', title: 'Bình giữ nhiệt'};
 const mSh = matchItemCoupons(shopeeItem, [selectiveShopee], {now: NOW, includeAutoApply: true, includeFreeship: true});
 assert.equal(mSh.best_coupon, null);
 assert.deepEqual(mSh.coupons_applicable, []);
});

test('exportStudioBundle: chuong_trinh stays on shelf/liveCouponsMulti with exact terms and NEVER enters bestCouponByBasket; true platform_wide DOES enter; Tiki Freeship attaches to mirror 126K', async () => {
 const tmp = await mkdtemp(join(tmpdir(), 'platform-coupons-bundle-'));
 const outDir = join(tmp, 'out');
 const ck = new Date(NOW - 30 * 60000).toISOString();
 const png = Buffer.alloc(1500, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
 const baseAff = `https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=${encodeURIComponent('https://tiki.vn/guong-p7541713.html')}`;
 const baseRoute = {
  goPath: `/go/snapshot-${createHash('sha256').update(baseAff).digest('hex').slice(0, 24)}`,
  status: 'verified', fixtureOnly: false, aff_link: baseAff, destination_url: 'https://tiki.vn/guong-p7541713.html', platform: 'tiki'
 };
 try {
  await mkdir(join(tmp, 'src'), {recursive: true});
  await writeFile(join(tmp, 'src/site-snapshot.json'), JSON.stringify({
   schema: 'site-snapshot-v1', generatedAt: ck, fixtureOnly: false,
   shelves: [{
    id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null,
    items: [{
     id: 'tiki:tiki.vn:62_7541713', rank: 1, title: 'Gương Trang Điểm Gấp Gọn Kai', platform: 'tiki',
     image: 'https://salt.tikicdn.com/ts/product/1.jpg',
     source: {label: 'tiki.vn', checkedAt: ck, goPath: baseRoute.goPath},
     expiresAt: FUTURE_END, refresh_by: FUTURE_END, reason: 'Giảm 20%', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: baseRoute.goPath, priceVnd: 126000, terms: null, code: null
    }]
   }]
  }));
  await writeFile(join(tmp, 'src/snapshot-routes.json'), JSON.stringify([baseRoute]));

  const pcDir = join(tmp, 'state/inbox/platform-coupons');
  await mkdir(pcDir, {recursive: true});
  const collected = collectPlatformCouponsFromRows(SAMPLE_PORTAL_ROWS, {now: NOW});
  // Even if inbox falsely claims scope: 'platform_wide' on a selective-program voucher, exportStudioBundle MUST downgrade it to 'chuong_trinh'!
  const spoofedSelective = {
   ...collected.offers.find(o => o.code === 'NSFDECP150'),
   scope: 'platform_wide'
  };
  const tikiFs25 = parseIpriceTikiFreeshipHtml(
   '<div data-day="31" data-month="12" data-year="2026"></div>',
   {id: 243, title: 'Voucher freeship Tiki giảm 25K đơn từ 100K mỗi ngày', link: 'https://iprice.vn/tiki-fs-25k'},
   {now: NOW}
  ).offer;

  await writeFile(join(pcDir, 'coupons-2026-12-02.json'), JSON.stringify({
   schema: PLATFORM_COUPONS_SCHEMA,
   observed_at: new Date(NOW).toISOString(),
   fixtureOnly: false,
   status: 'OK',
   offers: [spoofedSelective, ...collected.offers.filter(o => o.code !== 'NSFDECP150')],
   platform_freeship_offers: [tikiFs25]
  }));

  const summary = await exportStudioBundle({
   sourceRoot: tmp,
   outDir,
   now: NOW,
   fetchImpl: async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}})
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  const bcb = bundle.snapshot?.bestCouponByBasket ?? {};

  // ALL 4 Shopee selective-program codes MUST NOT enter bestCouponByBasket (Shopee = null on all 3 baskets!).
  assert.equal(bcb['100000']?.shopee?.couponId, null);
  assert.equal(bcb['300000']?.shopee?.couponId, null);
  assert.equal(bcb['500000']?.shopee?.couponId, null);

  // They MUST still appear on vouchers-shopee and liveCouponsMulti with scope='chuong_trinh' & exact terms!
  const shShelf = bundle.snapshot.shelves.find(s => s.id === 'vouchers-shopee');
  const nsfShelf = shShelf.items.find(it => it.code === 'NSFDECP150');
  assert.ok(nsfShelf);
  assert.equal(nsfShelf.scope, 'chuong_trinh');
  assert.match(nsfShelf.terms, /tham gia chương trình/i);

  const nsfLive = bundle.liveCouponsMulti.find(c => c.code === 'NSFDECP150');
  assert.ok(nsfLive);
  assert.equal(nsfLive.scope, 'chuong_trinh');
  assert.equal(nsfLive.scope_label, 'Theo chương trình');

  // Truly whole-platform Tiki code (TIKITOANSAN25, min 250K) DOES enter 300K and 500K baskets (not 100K).
  assert.equal(bcb['100000']?.tiki?.couponId, null);
  assert.equal(bcb['300000']?.tiki?.code, 'TIKITOANSAN25');
  assert.equal(bcb['500000']?.tiki?.code, 'TIKITOANSAN25');

  // CT-03: Tiki mirror 126K gets Tiki platform Freeship 25K (shipping_only) on deals shelf AND productDetails!
  const mirror = bundle.snapshot.shelves.find(s => s.id === 'deals').items.find(d => d.id === 'tiki:tiki.vn:62_7541713');
  assert.equal(mirror.best_coupon, undefined);
  assert.equal(mirror.price_after_coupon, undefined);
  assert.ok(Array.isArray(mirror.coupons_applicable) && mirror.coupons_applicable.length >= 1);
  assert.equal(mirror.coupons_applicable[0].shipping_only, true);
  assert.equal(mirror.coupons_applicable[0].save_vnd, 25000);

  // Bundle passes validation with 0 errors.
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);

  // Red-gate check: if someone tampers scope to toan_san on a selective coupon, validateExportedBundle MUST fail!
  const tampered = structuredClone(bundle);
  tampered.liveCouponsMulti.find(c => c.code === 'NSFDECP150').scope = 'toan_san';
  const tamErrs = validateExportedBundle(tampered, {now: NOW});
  assert.ok(tamErrs.some(e => e.startsWith('LIVE_COUPON_SELECTIVE_AS_TOAN_SAN:')));
 } finally {
  await rm(tmp, {recursive: true, force: true});
 }
});

test('runPlatformCouponsJob falls back to mirror when primary fails and fails loudly on 0 offers', async () => {
 const tmp = await mkdtemp(join(tmpdir(), 'platform-coupons-job-'));
 try {
  const okRes = await runPlatformCouponsJob({
   outDir: tmp,
   sourceRoot: tmp,
   includeTikiFreeship: false,
   now: NOW,
   retries: 0,
   fetchImpl: async url => {
    if (url.includes('bloggiamgia')) return {ok: false, status: 500, json: async () => ({})};
    return {ok: true, status: 200, json: async () => ({data: {data: SAMPLE_PORTAL_ROWS}})};
   }
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.count, 5);
  assert.equal(okRes.platform_wide_count, 1);
  assert.equal(okRes.program_count, 4);

  const zeroRes = await runPlatformCouponsJob({
   outDir: tmp,
   sourceRoot: tmp,
   includeTikiFreeship: false,
   now: NOW,
   retries: 0,
   fetchImpl: async () => ({ok: true, status: 200, json: async () => ({data: {data: []}})})
  });
  assert.equal(zeroRes.ok, false);
  assert.equal(zeroRes.status, 'BELOW_MIN_OFFERS');
  assert.equal(zeroRes.code, 'ZERO_OFFERS');
 } finally {
  await rm(tmp, {recursive: true, force: true});
 }
});
