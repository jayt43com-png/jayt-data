import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 exportStudioBundle,
 liveCouponCompletenessTier,
 liveCouponHasBenefit,
 liveCouponHasExpiry,
 liveCouponHasMinSpend,
 liveCouponHasSource,
 resolveLiveCouponScope,
 sortLiveCouponsMulti,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-12-02T14:00:00.000Z');
const FUTURE = '2026-12-20T16:59:59.000Z';
const PAST = '2026-12-01T16:59:59.000Z';

const mkCoupon = (id, overrides = {}) => ({
 id,
 platform: 'Shopee',
 title: `Mã ${id}`,
 code: id.toUpperCase(),
 kind: 'COPY_CODE',
 isFreeship: false,
 scope: 'toan_san',
 benefit_vnd: 50000,
 pct: null,
 upto: null,
 min_spend_vnd: 200000,
 min_known: true,
 expires_at: FUTURE,
 expiresAt: FUTURE,
 observed_at: new Date(NOW).toISOString(),
 observedAt: new Date(NOW).toISOString(),
 source: {label: 'shopee.vn', url: 'https://shopee.vn', checkedAt: new Date(NOW).toISOString()},
 minimumSpendVnd: 200000,
 discountValueVnd: 50000,
 discountPercent: null,
 maxDiscountVnd: null,
 ...overrides
});

test('resolveLiveCouponScope phân biệt đúng sàn / shop / ngành (không để [Tên shop]- thành toàn sàn)', () => {
 assert.equal(resolveLiveCouponScope({scope: 'platform_wide', title: '[Dr. Focus Việt Nam]-Giảm 90,000 VNĐ', terms: 'Chỉ áp cho shop này.'}), 'shop');
 assert.equal(resolveLiveCouponScope({scope: 'toan_san', title: '[Shop A]-Giảm 20K', terms: 'Chỉ áp tại gian hàng Shop A.'}), 'shop');
 assert.equal(resolveLiveCouponScope({scope: 'category', category_ids: ['Sách'], title: 'Giảm 15K sách Tiki'}), 'category');
 assert.equal(resolveLiveCouponScope({scope: 'platform_wide', title: '[Shopee]-Mã toàn sàn 20K', terms: 'Áp toàn sàn Shopee.'}), 'toan_san');
 assert.equal(resolveLiveCouponScope({scope: 'platform_wide', title: 'Ưu đãi thanh toán VPBank', terms: 'Áp toàn sàn.'}), 'toan_san');
});

test('liveCouponCompletenessTier + sortLiveCouponsMulti: 10/10 thẻ đầu đủ số tiền + hạn + đơn tối thiểu; mã thiếu số tiền hoặc thiếu hạn xuống cuối', () => {
 const complete = [
  mkCoupon('sh-1', {platform: 'Shopee', scope: 'shop', shopId: 's1', shopName: 'Shop 1', benefit_vnd: 40000, min_spend_vnd: 199000}),
  mkCoupon('sh-2', {platform: 'Shopee', scope: 'shop', shopId: 's2', shopName: 'Shop 2', benefit_vnd: 30000, min_spend_vnd: 150000}),
  mkCoupon('sh-3', {platform: 'Shopee', scope: 'shop', shopId: 's3', shopName: 'Shop 3', benefit_vnd: 25000, min_spend_vnd: 120000}),
  mkCoupon('sh-4', {platform: 'Shopee', scope: 'shop', shopId: 's4', shopName: 'Shop 4', benefit_vnd: 20000, min_spend_vnd: 100000}),
  mkCoupon('tk-1', {platform: 'Tiki', scope: 'category', benefit_vnd: 35000, min_spend_vnd: 250000, source: {label: 'tiki.vn', url: 'https://tiki.vn', checkedAt: new Date(NOW).toISOString()}}),
  mkCoupon('tk-2', {platform: 'Tiki', scope: 'shop', shopId: 't1', shopName: 'Chính Thông', benefit_vnd: 30000, min_spend_vnd: 390000, source: {label: 'tiki.vn', url: 'https://tiki.vn', checkedAt: new Date(NOW).toISOString()}}),
  mkCoupon('tk-3', {platform: 'Tiki', scope: 'shop', shopId: 't2', shopName: 'Nhà Sách B', benefit_vnd: null, discountValueVnd: null, pct: 10, discountPercent: 10, upto: 50000, maxDiscountVnd: 50000, min_spend_vnd: 300000, source: {label: 'tiki.vn', url: 'https://tiki.vn', checkedAt: new Date(NOW).toISOString()}}),
  mkCoupon('tt-1', {platform: 'TikTok', code: null, kind: 'AUTO_APPLY', scope: 'toan_san', benefit_vnd: null, discountValueVnd: null, pct: 30, discountPercent: 30, upto: 120000, maxDiscountVnd: 120000, min_spend_vnd: 100000, source: {label: 'riokupon.com', url: 'https://riokupon.com', checkedAt: new Date(NOW).toISOString()}}),
  mkCoupon('tt-2', {platform: 'TikTok', code: null, kind: 'AUTO_APPLY', scope: 'toan_san', benefit_vnd: 80000, min_spend_vnd: 400000, source: {label: 'vpbank.com.vn', url: 'https://vpbank.com.vn', checkedAt: new Date(NOW).toISOString()}}),
  mkCoupon('cps-1', {platform: 'CellphoneS', code: null, kind: 'AUTO_APPLY', scope: 'toan_san', benefit_vnd: 500000, min_spend_vnd: 10000000, source: {label: 'cellphones.com.vn', url: 'https://cellphones.com.vn', checkedAt: new Date(NOW).toISOString()}})
 ];
 const incomplete = [
  mkCoupon('missing-benefit', {platform: 'Lazada', code: null, kind: 'AUTO_APPLY', benefit_vnd: null, discountValueVnd: null, min_spend_vnd: null, minimumSpendVnd: null, min_known: false}),
  mkCoupon('missing-expiry', {platform: 'Shopee', expires_at: null, expiresAt: null}),
  mkCoupon('expired', {platform: 'Shopee', expires_at: PAST, expiresAt: PAST}),
  mkCoupon('missing-min', {platform: 'CellphoneS', code: null, kind: 'AUTO_APPLY', benefit_vnd: 5000000, discountValueVnd: 5000000, min_spend_vnd: null, minimumSpendVnd: null, min_known: false}),
  mkCoupon('pct-no-upto', {platform: 'TikTok', code: null, kind: 'AUTO_APPLY', benefit_vnd: null, discountValueVnd: null, pct: 50, discountPercent: 50, upto: null, maxDiscountVnd: null, min_spend_vnd: null, minimumSpendVnd: null, min_known: false})
 ];

 // Put incomplete items FIRST to verify sorting pushes every single one below the top 10.
 const sorted = sortLiveCouponsMulti([...incomplete, ...complete], {now: NOW, topShelfSize: 10});
 const top10 = sorted.slice(0, 10);
 assert.equal(top10.length, 10);
 for (const c of top10) {
  assert.equal(liveCouponCompletenessTier(c, NOW), 0, `top10 card ${c.id} must be Tier 0`);
  assert.equal(liveCouponHasBenefit(c), true, `top10 card ${c.id} must have benefit_vnd or pct+upto`);
  assert.equal(liveCouponHasExpiry(c, NOW), true, `top10 card ${c.id} must have valid expires_at`);
  assert.equal(liveCouponHasMinSpend(c), true, `top10 card ${c.id} must have verified min_spend_vnd > 0`);
  assert.equal(liveCouponHasSource(c), true, `top10 card ${c.id} must have source`);
 }
 assert.ok(new Set(top10.map(c => c.platform)).size >= 4, 'top10 should span all 4 platforms that have complete coupons');

 // Missing benefit / missing expiry / expired MUST be at the very end (Tier 3).
 const tailIds = sorted.slice(10).map(c => c.id);
 assert.equal(tailIds[0], 'missing-min', 'Tier 1 (benefit+expiry, missing min) comes before Tier 2/3');
 assert.equal(tailIds[1], 'pct-no-upto', 'Tier 2 (pct without upto) comes before Tier 3');
 const tier3Ids = new Set(tailIds.slice(2));
 assert.deepEqual(tier3Ids, new Set(['missing-benefit', 'missing-expiry', 'expired']));
});

test('exportStudioBundle: liveCouponsMulti đầy đủ trường thật, không bịa min_spend, 10/10 kệ đầu đạt chuẩn và gate chặn xếp sai thứ tự', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-b1-ma-du-truong-'));
 const outDir = join(root, 'out');
 const ck = new Date(NOW - 30 * 60000).toISOString();
 const exp = FUTURE;
 const png = Buffer.alloc(1500, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
 const mkAff = (plat, dest) => {
  const camp = plat === 'tiki' ? '4348614231480407268'
   : plat === 'shopee' ? '4751584435713464237'
    : plat === 'lazada' ? '5087153089503673507'
     : plat === 'cellphones' ? '6259155740535091857'
      : '6648523843406889655';
  return `https://go.isclix.com/deep_link/7056405346456083290/${camp}?url=${encodeURIComponent(dest)}`;
 };
 const mkRoute = (plat, url) => {
  const aff = mkAff(plat, url);
  return {goPath: `/go/snapshot-${createHash('sha256').update(aff).digest('hex').slice(0, 24)}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: url, platform: plat};
 };
 try {
  for (const dir of [
   'src', 'state/cloud', 'state/out', 'state/raw-feed-samples',
   'state/inbox/cellphones', 'state/inbox/tiktokshop', 'state/inbox/lazada-affiliate'
  ]) {
   await mkdir(join(root, dir), {recursive: true});
  }
  const baseDealDest = 'https://tiki.vn/bo-dung-cu-hoc-tap-p123456.html';
  const baseRoute = mkRoute('tiki', baseDealDest);
  const baseSnap = {
   schema: 'site-snapshot-v1',
   generatedAt: ck,
   fixtureOnly: false,
   shelves: [{
    id: 'deals',
    title: 'Deal đáng tiền',
    status: 'READY',
    emptyReason: null,
    items: [{
     id: 'tiki:tiki.vn:123456',
     rank: 1,
     title: 'Bộ dụng cụ học tập học sinh',
     platform: 'tiki',
     image: 'https://salt.tikicdn.com/cache/w500/ts/product/aa/bb/test.jpg',
     source: {label: 'tiki.vn', checkedAt: ck, goPath: baseRoute.goPath},
     expiresAt: exp,
     refresh_by: exp,
     reason: 'Giảm 25%',
     status: 'AVAILABLE',
     statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: baseRoute.goPath,
     priceVnd: 120000,
     terms: null,
     code: null
    }]
   }]
  };
  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(baseSnap));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([baseRoute]));
  // Shopee: 6 complete (min > 0) + 2 AT sentinel min=0 (must become min_known=false, NOT top10!)
  const shCoupons = [
   {id: 'sh-zero-1', code: 'ZERO200K', scope: 'platform_wide', shop_id: null, title: '[Shop FakeZero]-Giảm 200,000 VNĐ cho đơn tối thiểu 0 VNĐ', description: 'Chỉ áp cho shop này. Giảm 200,000 VNĐ', minimum_spend: 0, discount_value: 200000, observed_at: ck, expires_at: exp, aff_link: mkAff('shopee', 'https://shopee.vn/shop1'), link: 'https://shopee.vn/shop1'},
   {id: 'sh-zero-2', code: 'ZERO90K', scope: 'shop', shop_id: '901', title: '[Shop Zero2]-Giảm 90,000 VNĐ cho đơn tối thiểu 0 VNĐ', description: 'Chỉ áp cho shop này. Giảm 90,000 VNĐ', minimum_spend: 0, discount_value: 90000, observed_at: ck, expires_at: exp, aff_link: mkAff('shopee', 'https://shopee.vn/shop2'), link: 'https://shopee.vn/shop2'},
   ...[1, 2, 3, 4, 5, 6].map(i => ({
    id: `sh-ok-${i}`,
    code: `SHOK${i}`,
    scope: 'shop',
    shop_id: String(1000 + i),
    title: `[Shop Uy Tín ${i}]-Giảm ${20 + i * 5},000 VNĐ cho đơn tối thiểu ${150 + i * 20},000 VNĐ`,
    description: `Chỉ áp cho shop này. Giảm ${20 + i * 5},000 VNĐ`,
    minimum_spend: (150 + i * 20) * 1000,
    discount_value: (20 + i * 5) * 1000,
    observed_at: ck,
    expires_at: exp,
    aff_link: mkAff('shopee', `https://shopee.vn/ok${i}`),
    link: `https://shopee.vn/ok${i}`
   }))
  ];
  await writeFile(join(root, 'state/out/coupons-optimized.json'), JSON.stringify({coupons: shCoupons}));
  // Tiki: 3 explicit min_spend + 1 unstated min_spend (must NOT fabricate 500000!)
  await writeFile(join(root, 'state/raw-feed-samples/vouchers-tikivn.json'), JSON.stringify({
   rows: [
    {id: 'tk-nomin', name: '[Nhà Sách A]-Giảm 10% tối đa 35K', min_spend: 0, discount_value: 10, end_time: '2026/12/25', link: 'https://tiki.vn/cua-hang/a', aff_link: mkAff('tiki', 'https://tiki.vn/cua-hang/a'), coupons: [{coupon_code: 'TKNOMIN', coupon_desc: 'Giảm 10% tối đa 35K'}]},
    {id: 'tk-cat', name: 'Đơn hàng sách Tiki giảm 20K cho đơn từ 150K', min_spend: 0, discount_value: 20000, end_time: '2026/12/25', link: 'https://tiki.vn/nha-sach-tiki', aff_link: mkAff('tiki', 'https://tiki.vn/nha-sach-tiki'), coupons: [{coupon_code: 'TKSACH20', coupon_desc: 'Giảm 20K cho đơn hàng từ 150K'}]},
    {id: 'tk-ok-1', name: '[Tiki Trading]-Giảm 40K cho đơn hàng từ 400K', min_spend: 0, discount_value: 40000, end_time: '2026/12/25', link: 'https://tiki.vn/cua-hang/tiki-trading', aff_link: mkAff('tiki', 'https://tiki.vn/cua-hang/tiki-trading'), coupons: [{coupon_code: 'TKOK40', coupon_desc: 'Giảm 40K cho đơn hàng từ 400K'}]},
    {id: 'tk-ok-2', name: '[Cửa hàng B]-Giảm 30K cho đơn hàng từ 300K', min_spend: 0, discount_value: 30000, end_time: '2026/12/25', link: 'https://tiki.vn/cua-hang/b', aff_link: mkAff('tiki', 'https://tiki.vn/cua-hang/b'), coupons: [{coupon_code: 'TKOK30', coupon_desc: 'Giảm 30K cho đơn hàng từ 300K'}]}
   ]
  }));
  // CellphoneS: 1 with min_spend_vnd + 1 without min_spend_vnd (huge 5M discount must NOT jump above complete top 10)
  await writeFile(join(root, 'state/inbox/cellphones/partner-offers-2026-12-02.json'), JSON.stringify({
   observed_at: ck,
   fixtureOnly: false,
   offers: [
    {slug: 'no-min-5m', title: 'Giảm 5 triệu thẻ ngân hàng A', partner: 'Bank A', how: 'thanh toán', discount_vnd: 5000000, min_spend_vnd: null, expires_at: exp},
    {slug: 'has-min-500k', title: 'Giảm 500K đơn từ 5 triệu thẻ ngân hàng B', partner: 'Bank B', how: 'thanh toán', discount_vnd: 500000, min_spend_vnd: 5000000, expires_at: exp}
   ]
  }));
  // TikTok: 2 complete + 1 missing min_spend
  await writeFile(join(root, 'state/inbox/tiktokshop/offers-2026-12-02.json'), JSON.stringify({
   observed_at: ck,
   fixtureOnly: false,
   offers: [
    {slug: 'tt-no-min', title: 'Giảm đến 50% sản phẩm tiêu dùng TikTok Shop', source: 'iprice.vn', source_url: 'https://iprice.vn/coupons/tiktok-shop/', destination_url: 'https://www.tiktok.com/shop/vn', affiliate_url: mkAff('tiktokshop', 'https://www.tiktok.com/shop/vn'), discount_pct: 50, expires_at: exp},
    {slug: 'tt-ok-pct', title: 'Voucher TikTok Shop giảm 30% tối đa 120K đơn từ 100K', source: 'riokupon.com', source_url: 'https://riokupon.com/tiktok', destination_url: 'https://www.tiktok.com/shop/vn', affiliate_url: mkAff('tiktokshop', 'https://www.tiktok.com/shop/vn'), discount_pct: 30, max_discount_vnd: 120000, min_spend_vnd: 100000, expires_at: exp},
    {slug: 'tt-ok-vnd', title: 'Ưu đãi thẻ VPBank TikTok Shop giảm 80K đơn từ 400K', source: 'vpbank.com.vn', source_url: 'https://www.vpbank.com.vn/uu-dai/tiktok', destination_url: 'https://www.tiktok.com/shop/vn', affiliate_url: mkAff('tiktokshop', 'https://www.tiktok.com/shop/vn'), discount_vnd: 80000, min_spend_vnd: 400000, expires_at: exp}
   ]
  }));
  // Lazada: campaign with no benefit & no min_spend -> must land at very end (Tier 3)
  await writeFile(join(root, 'state/inbox/lazada-affiliate/lazada-campaigns-2026-12-02.json'), JSON.stringify({
   schema: 'lazada-campaigns-v1',
   observed_at: ck,
   cards: [{
    offer_id: 'LZTEST1',
    title: 'Lazada Flash Deals',
    expires_at: exp,
    platform: 'lazada',
    kind: 'CAMPAIGN',
    browser_trace: {checked_at: ck, final_url: 'https://www.lazada.vn/'}
   }]
  }));

  const summary = await exportStudioBundle({
   sourceRoot: root,
   outDir,
   now: NOW,
   fetchImpl: async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}})
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);

  const lcm = bundle.liveCouponsMulti;
  assert.ok(lcm.length >= 15, `expected >= 15 coupons, got ${lcm.length}`);

  // 10/10 top shelf cards MUST have benefit (benefit_vnd or pct+upto) + expires_at + min_spend_vnd + scope + source
  const top10 = lcm.slice(0, 10);
  for (const c of top10) {
   assert.equal(liveCouponCompletenessTier(c, NOW), 0, `top10 ${c.id} must be Tier 0`);
   assert.ok(liveCouponHasBenefit(c), `top10 ${c.id} missing benefit`);
   assert.ok(liveCouponHasExpiry(c, NOW), `top10 ${c.id} missing expires_at`);
   assert.ok(liveCouponHasMinSpend(c), `top10 ${c.id} missing min_spend_vnd`);
   assert.ok(['toan_san', 'shop', 'category'].includes(c.scope), `top10 ${c.id} invalid scope ${c.scope}`);
   assert.ok(liveCouponHasSource(c), `top10 ${c.id} missing source`);
  }

  // Zero invented min_spend_vnd!
  const shZero = lcm.find(c => c.code === 'ZERO200K');
  assert.ok(shZero, 'ZERO200K retained in tail');
  assert.equal(shZero.scope, 'shop', '[Shop FakeZero]- must be classified as shop, never toan_san');
  assert.equal(shZero.min_spend_vnd, null, 'AT sentinel min=0 must become null (not 0)');
  assert.equal(shZero.min_known, false);
  assert.ok(lcm.indexOf(shZero) >= 10, 'ZERO200K must NOT appear in top 10');

  const tkNoMin = lcm.find(c => c.code === 'TKNOMIN');
  assert.ok(tkNoMin, 'TKNOMIN retained in tail');
  assert.equal(tkNoMin.min_spend_vnd, null, 'Tiki unstated min must be null (never fabricated 500000)');
  assert.equal(tkNoMin.min_known, false);
  assert.ok(lcm.indexOf(tkNoMin) >= 10, 'TKNOMIN must NOT appear in top 10');

  const tkCat = lcm.find(c => c.code === 'TKSACH20');
  assert.equal(tkCat?.scope, 'category', 'Tiki book coupon must carry scope=category');

  const lzCamp = lcm.find(c => c.platform === 'Lazada');
  assert.ok(lzCamp, 'Lazada campaign retained');
  assert.equal(lcm.indexOf(lzCamp), lcm.length - 1, 'Lazada missing-benefit campaign must be last (Tier 3)');

  // Gate catches ordering regression if incomplete coupon is moved to top shelf
  const tampered = structuredClone(bundle);
  tampered.liveCouponsMulti = [lzCamp, ...tampered.liveCouponsMulti.filter(c => c.id !== lzCamp.id)];
  const errs = validateExportedBundle(tampered, {now: NOW});
  assert.ok(errs.some(e => e.startsWith('LIVE_COUPON_ORDER_REGRESSION:')), `expected LIVE_COUPON_ORDER_REGRESSION, got ${errs}`);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
