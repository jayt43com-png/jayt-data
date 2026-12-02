import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {
 PLATFORM_COUPONS_SCHEMA,
 collectPlatformCouponsFromRows,
 isShopScopedPortalVoucher,
 parsePortalVoucherRow,
 runPlatformCouponsJob
} from '../scripts/platform-coupons-job.mjs';
import {exportStudioBundle, validateExportedBundle} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-12-02T16:45:00.000Z');
const FUTURE_END = '2026-12-31T16:59:00.000Z';
const FUTURE_MID = '2026-12-15T16:59:00.000Z';

const SAMPLE_PORTAL_ROWS = [
 // 1. Valid Shopee percent+cap platform voucher (Shopee Xử Lý)
 {
  id: 61056, status: 'publish', isVoucherShop: false,
  voucherCode: 'DEC26ID16', voucherType: 'percent', voucherAmount: 35, maxDiscount: 25000, minSpend: '20000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_END,
  title: 'Giảm 35% Đơn Tối Thiểu ₫20K Giảm tối đa ₫25K',
  longDescription: 'Mã DEC26ID16 giảm 35% tối đa 25K cho đơn từ 20K khi mua sản phẩm có nhãn Shopee Xử Lý. HSD: 31-12-2026 23:59.',
  detailLink: 'https://shopee.vn/voucher/details?evcode=REVDMjZJRDE2&promotionId=1562752898207744',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 290, title: 'Xử Lý Bởi Shopee', slug: 'xu-ly-boi-shopee'}
 },
 // 2. Valid Shopee percent+cap platform voucher (min 80K -> best for 100K basket)
 {
  id: 61057, status: 'publish', isVoucherShop: false,
  voucherCode: 'NSFDECP150', voucherType: 'percent', voucherAmount: 30, maxDiscount: 50000, minSpend: '80000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_MID,
  title: 'Giảm 30% Đơn Tối Thiểu ₫80K Giảm tối đa ₫50K',
  longDescription: 'Áp dụng cho các sản phẩm tham gia chương trình. Mã NSFDECP150 giảm 30% tối đa 50,000 VND cho đơn từ 80,000 VND. HSD: 23:59 15/12/2026',
  detailLink: 'https://shopee.vn/voucher/details?evcode=TlNGREVDUDE1MA%3D%3D&promotionId=1565265252618240',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 289, title: 'Shop triển vọng', slug: 'shop-trien-vong'}
 },
 // 3. Valid Shopee percent+cap platform voucher (min 120K -> best for 300K & 500K baskets)
 {
  id: 61058, status: 'publish', isVoucherShop: false,
  voucherCode: 'NSFDECP180', voucherType: 'percent', voucherAmount: 30, maxDiscount: 80000, minSpend: '120000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_MID,
  title: 'Giảm 30% Đơn Tối Thiểu ₫120K Giảm tối đa ₫80K',
  longDescription: 'Áp dụng cho các sản phẩm tham gia chương trình. Mã NSFDECP180 giảm 30% tối đa 80,000 VND cho đơn từ 120,000 VND. HSD: 23:59 15/12/2026',
  detailLink: 'https://shopee.vn/voucher/details?evcode=TlNGREVDUDE4MA%3D%3D&promotionId=1565265251176448',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 289, title: 'Shop triển vọng', slug: 'shop-trien-vong'}
 },
 // 4. Valid Shopee fixed-amount platform voucher (min 200K)
 {
  id: 61052, status: 'publish', isVoucherShop: false,
  voucherCode: 'AFFDSHOPEE', voucherType: 'value', voucherAmount: 40000, maxDiscount: 40000, minSpend: '200000',
  startAt: '2026-11-30T17:00:00.000Z', expiredAt: FUTURE_END,
  title: 'Giảm ₫40K Đơn Tối Thiểu ₫200K',
  longDescription: 'Mã AFFDSHOPEE giảm 40000đ cho đơn từ 200000đ. HSD: 23h59 ngày 31-12-2026.',
  detailLink: 'https://shopee.vn/voucher/details?evcode=QUZGRFNIT1BFRQ%3D%3D&promotionId=1562889655717888',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 242, title: 'Shop nổi bật', slug: 'shop-noi-bat'}
 },
 // 5. Valid Tiki platform-wide voucher (when non-shop)
 {
  id: 70001, status: 'publish', isVoucherShop: false,
  voucherCode: 'TIKITOANSAN25', voucherType: 'value', voucherAmount: 25000, maxDiscount: null, minSpend: '250000',
  startAt: '2026-12-01T00:00:00.000Z', expiredAt: FUTURE_END,
  title: 'Giảm 25K đơn từ 250K toàn sàn Tiki',
  note: 'Áp toàn sàn Tiki cho đơn từ 250.000đ.',
  detailLink: 'https://tiki.vn/khuyen-mai/ma-giam-gia',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'},
  voucherCategory: {id: 213, title: 'Toàn Sàn', slug: 'toan-san'}
 },
 // --- MUST BE REJECTED ---
 // 6. Tiki single-bookstore voucher (NSLD2)
 {
  id: 51788, status: 'publish', isVoucherShop: false,
  voucherCode: 'NSLD2', voucherType: 'percent', voucherAmount: 10, maxDiscount: 35000, minSpend: '0',
  expiredAt: FUTURE_END, title: 'Giảm 10% tối đa 35K',
  note: 'Áp dụng cho sản phẩm của Nhà Sách Lao Động.',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'},
  voucherCategory: {id: 255, title: 'Nhà Sách Online', slug: 'nha-sach-online1'}
 },
 // 7. Tiki single-shop voucher (HKIM10)
 {
  id: 28225, status: 'publish', isVoucherShop: false,
  voucherCode: 'HKIM10', voucherType: 'value', voucherAmount: 10000, minSpend: '200000',
  expiredAt: FUTURE_END, title: 'Giảm 10K Cho đơn hàng từ 200K',
  note: 'Áp cho shop Tin Học Hoàng Kim',
  supplier: {id: 33, name: 'Tiki', slug: 'tiki'},
  voucherCategory: {id: 220, title: 'Điện Tử', slug: 'dien-tu'}
 },
 // 8. Shopee isVoucherShop=true
 {
  id: 90001, status: 'publish', isVoucherShop: true,
  voucherCode: 'PTYHGT', voucherType: 'value', voucherAmount: 30000, minSpend: '200000',
  expiredAt: FUTURE_END, title: 'Giảm 30K đơn 200K',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 // 9. Shopee masked code
 {
  id: 90002, status: 'publish', isVoucherShop: false,
  voucherCode: 'SPEGIFTS120LD2PYXXX', voucherType: 'value', voucherAmount: 50000, minSpend: '100000',
  expiredAt: FUTURE_END, title: 'Giảm 50K đơn 100K',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 // 10. New user only
 {
  id: 90003, status: 'publish', isVoucherShop: false,
  voucherCode: 'NEWUSER50', voucherType: 'value', voucherAmount: 50000, minSpend: '100000',
  expiredAt: FUTURE_END, title: '[Khách hàng mới] Giảm 50K đơn đầu tiên',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 // 11. Freeship only
 {
  id: 90004, status: 'publish', isVoucherShop: false,
  voucherCode: 'FSV12345', voucherType: 'value', voucherAmount: 15000, minSpend: '45000',
  expiredAt: FUTURE_END, title: 'Freeship 15K đơn 45K',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'},
  voucherCategory: {id: 274, title: 'Freeship', slug: 'freeship'}
 },
 // 12. Ceiling-only "giảm đến X" without %
 {
  id: 90005, status: 'publish', isVoucherShop: false,
  voucherCode: 'UPTO12M', voucherType: 'value', voucherAmount: 12000000, minSpend: '0',
  expiredAt: FUTURE_END, title: 'Voucher Shopee giảm đến 12 triệu',
  supplier: {id: 30, name: 'Shopee', slug: 'shopee'}
 },
 // 13. Unsupported supplier (VietnamAirline)
 {
  id: 57033, status: 'publish', isVoucherShop: false,
  voucherCode: 'APPDEAL', voucherType: 'percent', voucherAmount: 8, maxDiscount: 100000, minSpend: '0',
  expiredAt: FUTURE_END, title: 'Mã 8%',
  supplier: {id: 47, name: 'VietnamAirline', slug: 'vietnamairline'}
 }
];

test('collectPlatformCouponsFromRows accepts only real non-shop platform copy-codes and rejects shop/masked/freeship/upto/new-user', () => {
 const res = collectPlatformCouponsFromRows(SAMPLE_PORTAL_ROWS, {now: NOW});
 assert.equal(res.offers.length, 5);
 assert.deepEqual(res.counts_by_platform, {shopee: 4, tiki: 1, lazada: 0, tiktokshop: 0});
 assert.deepEqual(res.offers.filter(o => o.platform === 'shopee').map(o => o.code).sort(), ['AFFDSHOPEE', 'DEC26ID16', 'NSFDECP150', 'NSFDECP180']);
 assert.deepEqual(res.offers.filter(o => o.platform === 'tiki').map(o => o.code), ['TIKITOANSAN25']);

 // Every accepted voucher has approved AT affiliate URL and platform_wide scope.
 for (const o of res.offers) {
  assert.equal(o.scope, 'platform_wide');
  assert.match(o.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\//);
  assert.equal(o.is_freeship, false);
  assert.equal(o.upto, false);
 }

 // Verify explicit drop reasons.
 assert.equal(res.dropped.SHOP_VOUCHER, 3);
 assert.equal(res.dropped.INVALID_OR_MASKED_CODE, 1);
 assert.equal(res.dropped.NEW_USER_ONLY, 1);
 assert.equal(res.dropped.FREESHIP_ONLY, 1);
 assert.equal(res.dropped.UPTO_ONLY, 1);
 assert.equal(res.dropped.UNSUPPORTED_PLATFORM, 1);
});

test('isShopScopedPortalVoucher detects all single-shop markers without false-positiving platform collections', () => {
 assert.equal(isShopScopedPortalVoucher({isVoucherShop: true, title: 'Giảm 20K'}), true);
 assert.equal(isShopScopedPortalVoucher({shopId: 1234, title: 'Giảm 20K'}), true);
 assert.equal(isShopScopedPortalVoucher({title: '[Tiki Trading]-Giảm 45K'}), true);
 assert.equal(isShopScopedPortalVoucher({title: 'Giảm 10%', note: 'Áp dụng cho sản phẩm của Nhà Sách Lao Động.'}), true);
 assert.equal(isShopScopedPortalVoucher({title: 'Giảm 10K', note: 'Áp cho shop Tin Học Hoàng Kim'}), true);
 assert.equal(isShopScopedPortalVoucher(SAMPLE_PORTAL_ROWS[0]), false);
 assert.equal(isShopScopedPortalVoucher(SAMPLE_PORTAL_ROWS[1]), false);
 assert.equal(isShopScopedPortalVoucher(SAMPLE_PORTAL_ROWS[3]), false);
});

test('runPlatformCouponsJob falls back to mirror when primary fails and fails loudly on 0 offers', async () => {
 const tmp = await mkdtemp(join(tmpdir(), 'platform-coupons-test-'));
 try {
  // Primary fails (500), mirror succeeds
  const okRes = await runPlatformCouponsJob({
   outDir: tmp,
   now: NOW,
   retries: 0,
   fetchImpl: async url => {
    if (url.includes('bloggiamgia')) return {ok: false, status: 500, json: async () => ({})};
    return {ok: true, status: 200, json: async () => ({data: {data: SAMPLE_PORTAL_ROWS}})};
   }
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, 'OK');
  assert.equal(okRes.count, 5);
  assert.equal(okRes.warnings.length, 1);
  const written = JSON.parse(await readFile(okRes.file, 'utf8'));
  assert.equal(written.schema, PLATFORM_COUPONS_SCHEMA);
  assert.equal(written.offers.length, 5);

  // Zero offers -> ok=false, status=BELOW_MIN_OFFERS, code=ZERO_OFFERS
  const zeroRes = await runPlatformCouponsJob({
   outDir: tmp,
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

test('exportStudioBundle populates bestCouponByBasket (100K/300K/500K) from platform-coupons inbox and blocks shop vouchers', async () => {
 const tmp = await mkdtemp(join(tmpdir(), 'platform-coupons-bundle-'));
 const outDir = join(tmp, 'out');
 const ck = new Date(NOW - 30 * 60000).toISOString();
 const png = Buffer.alloc(1500, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
 const baseAff = `https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=${encodeURIComponent('https://tiki.vn/sp-p1.html')}`;
 const baseRoute = {
  goPath: `/go/snapshot-${createHash('sha256').update(baseAff).digest('hex').slice(0, 24)}`,
  status: 'verified', fixtureOnly: false, aff_link: baseAff, destination_url: 'https://tiki.vn/sp-p1.html', platform: 'tiki'
 };
 try {
  await mkdir(join(tmp, 'src'), {recursive: true});
  await writeFile(join(tmp, 'src/site-snapshot.json'), JSON.stringify({
   schema: 'site-snapshot-v1', generatedAt: ck, fixtureOnly: false,
   shelves: [{
    id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null,
    items: [{
     id: 'tiki:tiki.vn:1', rank: 1, title: 'Đèn bàn học LED chống cận', platform: 'tiki',
     image: 'https://salt.tikicdn.com/ts/product/1.jpg',
     source: {label: 'tiki.vn', checkedAt: ck, goPath: baseRoute.goPath},
     expiresAt: FUTURE_END, refresh_by: FUTURE_END, reason: 'Giảm 20%', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: baseRoute.goPath, priceVnd: 150000, terms: null, code: null
    }]
   }]
  }));
  await writeFile(join(tmp, 'src/snapshot-routes.json'), JSON.stringify([baseRoute]));

  const pcDir = join(tmp, 'state/inbox/platform-coupons');
  await mkdir(pcDir, {recursive: true});
  const collected = collectPlatformCouponsFromRows(SAMPLE_PORTAL_ROWS, {now: NOW});
  // Inject a spoofed shop voucher claiming scope=platform_wide to verify exportStudioBundle double-guards it.
  const spoofedShop = {
   ...collected.offers[0],
   id: 'shopee:platform-spoofshop',
   code: 'SPOOFSHOP99',
   title: '[CoolShop]-Giảm 90K đơn 100K',
   terms: 'Áp cho shop CoolShop. Đơn từ 100.000đ.',
   kind: 'AMOUNT',
   discount_vnd: 90000,
   discount_pct: null,
   max_discount_vnd: null,
   min_spend_vnd: 100000
  };
  await writeFile(join(pcDir, 'coupons-2026-12-02.json'), JSON.stringify({
   schema: PLATFORM_COUPONS_SCHEMA,
   observed_at: new Date(NOW).toISOString(),
   fixtureOnly: false,
   status: 'OK',
   offers: [spoofedShop, ...collected.offers]
  }));

  const summary = await exportStudioBundle({
   sourceRoot: tmp,
   outDir,
   now: NOW,
   fetchImpl: async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}})
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  const bcb = bundle.snapshot?.bestCouponByBasket ?? {};

  // All 3 baskets 100K / 300K / 500K have real Shopee platform_wide copyable codes.
  assert.equal(bcb['100000']?.shopee?.code, 'NSFDECP150');
  assert.equal(bcb['100000']?.shopee?.discount_vnd, 30000);
  assert.equal(bcb['100000']?.shopee?.scope, 'platform_wide');
  assert.ok(bcb['100000']?.shopee?.backupCoupons?.some(x => x.couponId === 'shopee:platform-dec26id16'));

  assert.equal(bcb['300000']?.shopee?.code, 'NSFDECP180');
  assert.equal(bcb['300000']?.shopee?.discount_vnd, 80000);
  assert.equal(bcb['300000']?.shopee?.scope, 'platform_wide');

  assert.equal(bcb['500000']?.shopee?.code, 'NSFDECP180');
  assert.equal(bcb['500000']?.shopee?.discount_vnd, 80000);

  // Tiki real platform-wide code populates 300K and 500K (min 250K -> NOT 100K!).
  assert.equal(bcb['100000']?.tiki?.couponId, null);
  assert.equal(bcb['300000']?.tiki?.code, 'TIKITOANSAN25');
  assert.equal(bcb['300000']?.tiki?.discount_vnd, 25000);
  assert.equal(bcb['500000']?.tiki?.code, 'TIKITOANSAN25');

  // Spoofed shop voucher MUST NOT appear in vouchers-shopee or bestCouponByBasket.
  const shShelf = bundle.snapshot.shelves.find(s => s.id === 'vouchers-shopee');
  assert.ok(!shShelf.items.some(it => it.code === 'SPOOFSHOP99'));
  assert.notEqual(bcb['100000']?.shopee?.code, 'SPOOFSHOP99');

  // Bundle passes validation with 0 errors.
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
 } finally {
  await rm(tmp, {recursive: true, force: true});
 }
});
