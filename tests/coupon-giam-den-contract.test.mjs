import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 isUptoAmountOnlyHeadline,
 parsePctWithCap,
 parseUptoAmountVnd
} from '../lib/coupon-upto-classifier.mjs';
import {
 parseDiscountFields as parseTikTokDiscountFields,
 parseIpriceTikTokDetailHtml,
 parseRiokuponTikTokHtml
} from '../scripts/tiktok-offers-job.mjs';
import {parseOfferPage as parseCpsOfferPage} from '../scripts/cellphones-partner-offers-job.mjs';
import {
 parseDorabotLazadaHtml,
 parseIpriceLazadaDetailHtml
} from '../scripts/lazada-offers-job.mjs';
import {matchItemCoupons} from '../lib/item-coupon-matcher.mjs';
import {
 exportStudioBundle,
 liveCouponCompletenessTier,
 liveCouponHasBenefit,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-12-02T15:00:00.000Z');
const EXP = '2026-12-31T16:59:59.000Z';

test('coupon-upto-classifier: phan biet chinh xac 3 ca (den X / giam X / % toi da X) va khong bat nham ngay het han', () => {
 // Ca 1: giam den X / uu dai den X / len den X / toi da X (khong %)
 assert.equal(isUptoAmountOnlyHeadline('[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm'), true);
 assert.equal(parseUptoAmountVnd('[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm'), 12000000);
 assert.equal(isUptoAmountOnlyHeadline('[Thứ 2] Voucher TikTok Shop giảm đến 222K & freeship mọi đơn hàng', {isFreeship: true}), true);
 assert.equal(parseUptoAmountVnd('[Thứ 2] Voucher TikTok Shop giảm đến 222K & freeship mọi đơn hàng'), 222000);
 assert.equal(isUptoAmountOnlyHeadline('GIẢM ĐẾN 2.000.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI DIGITAL BANK'), true);
 assert.equal(isUptoAmountOnlyHeadline('ƯU ĐÃI ĐẾN 1.000.0000Đ CHO CHỦ THẺ JCB TẠI CELLPHONES'), true);
 assert.equal(parseUptoAmountVnd('ƯU ĐÃI ĐẾN 1.000.0000Đ CHO CHỦ THẺ JCB TẠI CELLPHONES'), 1000000);
 assert.equal(isUptoAmountOnlyHeadline('Ưu đãi mua sắm cuối năm ACB Visa giảm đến 700K tại CellphoneS'), true);

 // Ca 2: giam X co dinh (ke ca co "den 31/12/2026" la han su dung)
 assert.equal(isUptoAmountOnlyHeadline('Ưu đãi thẻ VPBank giảm 500.000đ đơn từ 2.000.000đ đến 31/12/2026'), false);
 assert.equal(isUptoAmountOnlyHeadline('GIẢM NGAY 600.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI'), false);
 assert.equal(isUptoAmountOnlyHeadline('GIẢM 3 TRIỆU KHI MUA IPHONE DUO THANH TOÁN BẰNG THẺ TECHCOMBANK'), false);

 // Ca 3: % toi da X
 assert.equal(isUptoAmountOnlyHeadline('Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ'), false);
 assert.deepEqual(parsePctWithCap('Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ'), {pct: 30, upto: 120000});
 assert.equal(isUptoAmountOnlyHeadline('[UGREEN Official Store]-Giảm 3%-tối đa 100,000 VNĐ cho đơn tối thiểu 150,000 VNĐ'), false);
 assert.deepEqual(parsePctWithCap('[UGREEN Official Store]-Giảm 3%-tối đa 100,000 VNĐ cho đơn tối thiểu 150,000 VNĐ'), {pct: 3, upto: 100000});

 // Freeship cap ("toi da 20K phi ship") is NOT flagged as deceptive campaign "giam den X"
 assert.equal(isUptoAmountOnlyHeadline('Mã Freeship Shopee đơn từ 45K (giảm tối đa 20K phí ship)', {isFreeship: true}), false);
});

test('bo phan tich 3 job (TikTok / CellphoneS / Lazada): giam den X khong ghi discount_vnd co dinh, bo uu dai CellphoneS da het suat', () => {
 // TikTok: 3 ca
 const ttUpto = parseTikTokDiscountFields('[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm');
 assert.equal(ttUpto.discount_vnd, null);
 assert.equal(ttUpto.max_discount_vnd, 12000000);
 assert.equal(ttUpto.upto, true);

 const ttDetailUpto = parseIpriceTikTokDetailHtml(
  '<h1>[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm</h1><div data-day="12" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>',
  {pageUrl: 'https://iprice.vn/o-nha-mua-sam/12-12-sale-voucher-tiktok-shop-giam-den-12-trieu/', title: '[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm'},
  {now: NOW}
 );
 assert.ok(ttDetailUpto.offer);
 assert.equal(ttDetailUpto.offer.discount_vnd, undefined);
 assert.equal(ttDetailUpto.offer.max_discount_vnd, 12000000);
 assert.equal(ttDetailUpto.offer.upto, true);
 assert.equal(ttDetailUpto.offer.kind, 'AUTO_APPLY');

 const ttFixed = parseTikTokDiscountFields('[JCB] Voucher TikTok Shop giảm 50K cho đơn hàng từ 500K');
 assert.equal(ttFixed.discount_vnd, 50000);
 assert.equal(ttFixed.upto, false);

 const ttPct = parseRiokuponTikTokHtml(
  '<div>3/12 – 15/12 Gõ riokupon trên TikTok – Giảm 30% cho đơn từ 100K, tối đa 120K</div>',
  'https://riokupon.com/vn/ma-giam-gia/tiktok/',
  {now: NOW}
 );
 assert.equal(ttPct.offers.length, 1);
 assert.equal(ttPct.offers[0].discount_vnd, undefined);
 assert.equal(ttPct.offers[0].discount_pct, 30);
 assert.equal(ttPct.offers[0].max_discount_vnd, 120000);

 // CellphoneS: giam den X vs giam ngay X vs het suat
 const cpsUpto = parseCpsOfferPage(
  'mastercard-vikki-digital-bank-iphone-18',
  '<title>GIẢM ĐẾN 2.000.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI</title><body><p>Thời gian chương trình: 18/09/2026 - 31/12/2026</p><p>Áp dụng cho đơn hàng từ 4.000.000 VNĐ</p></body>',
  {now: NOW}
 );
 assert.ok(cpsUpto.offer);
 assert.equal(cpsUpto.offer.discount_vnd, null);
 assert.equal(cpsUpto.offer.max_discount_vnd, 2000000);
 assert.equal(cpsUpto.offer.upto, true);

 const cpsFixed = parseCpsOfferPage(
  'vikki-payoo',
  '<title>GIẢM NGAY 600.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI</title><body><p>Thời gian chương trình: 18/09/2026 - 31/12/2026</p><p>Áp dụng cho đơn hàng từ 4.000.000 VNĐ</p></body>',
  {now: NOW}
 );
 assert.ok(cpsFixed.offer);
 assert.equal(cpsFixed.offer.discount_vnd, 600000);
 assert.equal(cpsFixed.offer.upto, false);

 const cpsExhausted = parseCpsOfferPage(
  'msb-visa-iphone-duo',
  '<title>GIẢM 5 TRIỆU KHI MUA IPHONE DUO THANH TOÁN BẰNG THẺ TÍN DỤNG MSB VISA</title><body><p>Thời gian khuyến mại: 23/10/2026 - 31/12/2026</p><p>Tổng số lượng ưu đãi:\n37 suất (Hết suất)</p></body>',
  {now: NOW}
 );
 assert.equal(cpsExhausted.drop, 'OUT_OF_QUOTA');
 assert.equal(cpsExhausted.offer, undefined);

 // Lazada: 3 ca
 const lzUpto = parseIpriceLazadaDetailHtml(
  '<h1>Voucher Lazada giảm đến 500K cho đơn thời trang</h1><div data-day="31" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>',
  {link: 'https://iprice.vn/o-nha-mua-sam/lz-den-500k/', title: 'Voucher Lazada giảm đến 500K cho đơn thời trang'},
  {now: NOW}
 );
 assert.ok(lzUpto.offer);
 assert.equal(lzUpto.offer.discount_vnd, undefined);
 assert.equal(lzUpto.offer.max_discount_vnd, 500000);
 assert.equal(lzUpto.offer.upto, true);
 assert.equal(lzUpto.offer.kind, 'AUTO_APPLY');

 const lzFixedAndPct = parseDorabotLazadaHtml(`
  <h2>Ưu đãi Lazada còn hạn (2)</h2>
  <div>Giảm 200k</div><div>VPBank Ngày đôi: giảm 200.000đ đơn từ 1.500.000đ</div><div>Đơn từ 1,5 triệu</div><div>Đến 28/02/2027</div><div>Nguồn: vpbank.com.vn</div><div>Không cần nhập mã</div>
  <div>Giảm 10% tối đa 500k</div><div>Techcombank thẻ ghi nợ: giảm 10% tối đa 500.000đ đơn từ 1.500.000đ</div><div>Đơn từ 1,5 triệu</div><div>Đến 31/01/2027</div><div>Nguồn: techcombank.com</div><div>Không cần nhập mã</div>`,
  undefined,
  {now: NOW}
 );
 assert.equal(lzFixedAndPct.offers[0].discount_vnd, 200000);
 assert.equal(lzFixedAndPct.offers[0].upto, false);
 assert.equal(lzFixedAndPct.offers[1].discount_vnd, undefined);
 assert.equal(lzFixedAndPct.offers[1].discount_pct, 10);
 assert.equal(lzFixedAndPct.offers[1].max_discount_vnd, 500000);
});

test('exportStudioBundle + validateExportedBundle: hop dong 3 ca (den X / giam X / % toi da X) va khong xep giam den X len best/top', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-giam-den-3ca-'));
 const outDir = join(root, 'out');
 const ck = new Date(NOW - 30 * 60000).toISOString();
 const png = Buffer.alloc(1500, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
 const mkAff = (plat, url) => {
  const camp = plat === 'tiki' ? '4348614231480407268'
   : plat === 'shopee' ? '4751584435713464237'
    : plat === 'lazada' ? '5087153089503673507'
     : plat === 'cellphones' ? '6259155740535091857'
      : '6648523843406889655';
  return `https://go.isclix.com/deep_link/7056405346456083290/${camp}?url=${encodeURIComponent(url)}`;
 };
 const mkRoute = (plat, url) => {
  const aff = mkAff(plat, url);
  return {goPath: `/go/snapshot-${createHash('sha256').update(aff).digest('hex').slice(0, 24)}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: url, platform: plat};
 };
 try {
  for (const d of ['src', 'state/out', 'state/inbox/tiktokshop', 'state/inbox/cellphones', 'state/inbox/lazada']) {
   await mkdir(join(root, d), {recursive: true});
  }
  const baseRoute = mkRoute('tiki', 'https://tiki.vn/sp-p1.html');
  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify({
   schema: 'site-snapshot-v1',
   generatedAt: ck,
   fixtureOnly: false,
   shelves: [{
    id: 'deals',
    title: 'Deal đáng tiền',
    status: 'READY',
    emptyReason: null,
    items: [{
     id: 'tiki:tiki.vn:1', rank: 1, title: 'Đèn bàn học LED chống cận', platform: 'tiki',
     image: 'https://salt.tikicdn.com/ts/product/1.jpg',
     source: {label: 'tiki.vn', checkedAt: ck, goPath: baseRoute.goPath},
     expiresAt: EXP, refresh_by: EXP, reason: 'Giảm 20%', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: baseRoute.goPath, priceVnd: 150000, terms: null, code: null
    }]
   }]
  }));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([baseRoute]));

  // Shopee: 1 fixed ("giam X") + 1 "% toi da X" where AT mislabeled discount_value=100000
  await writeFile(join(root, 'state/out/coupons-optimized.json'), JSON.stringify({
   coupons: [
    {id: 'sh-fixed', code: 'SHFIXED50', scope: 'shop', shop_id: '101', title: '[Deerma Official Store]-Giảm 50,000 VNĐ cho đơn tối thiểu 250,000 VNĐ', description: 'Chỉ áp cho shop này. Giảm 50,000 VNĐ', minimum_spend: 250000, discount_value: 50000, observed_at: ck, expires_at: EXP, aff_link: mkAff('shopee', 'https://shopee.vn/deerma'), link: 'https://shopee.vn/deerma'},
    {id: 'sh-pct-cap', code: 'UGREEN3', scope: 'shop', shop_id: '102', title: '[UGREEN Official Store]-Giảm 3%-tối đa 100,000 VNĐ cho đơn tối thiểu 150,000 VNĐ', description: 'Chỉ áp cho shop này. Giảm 3% tối đa 100,000 VNĐ', minimum_spend: 150000, discount_value: 100000, observed_at: ck, expires_at: EXP, aff_link: mkAff('shopee', 'https://shopee.vn/ugreen'), link: 'https://shopee.vn/ugreen'}
   ]
  }));

  // TikTok: Ca 1 (stale inbox carrying legacy discount_vnd=12000000!) + Ca 2 (fixed 500K) + Ca 3 (30% toi da 120K)
  await writeFile(join(root, 'state/inbox/tiktokshop/offers-2026-12-02.json'), JSON.stringify({
   observed_at: ck,
   fixtureOnly: false,
   offers: [
    {slug: 'iprice-12-12-sale-voucher-tiktok-shop-giam-den-12-trieu', title: '[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm', discount_vnd: 12000000, min_spend_vnd: null, upto: false, expires_at: EXP, source: 'iprice.vn', source_url: 'https://iprice.vn/tt-12tr/', destination_url: 'https://www.tiktok.com/shop/vn', affiliate_url: mkAff('tiktokshop', 'https://www.tiktok.com/shop/vn')},
    {slug: 'vpbank-500k', title: 'Ưu đãi thẻ VPBank Mastercard TikTok Shop giảm 500.000đ đơn từ 2.000.000đ', discount_vnd: 500000, min_spend_vnd: 2000000, upto: false, expires_at: EXP, source: 'vpbank.com.vn', source_url: 'https://www.vpbank.com.vn/uu-dai/tt', destination_url: 'https://www.tiktok.com/shop/vn', affiliate_url: mkAff('tiktokshop', 'https://www.tiktok.com/shop/vn')},
    {slug: 'riokupon-30pct', title: 'Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ', discount_pct: 30, max_discount_vnd: 120000, min_spend_vnd: 100000, upto: true, expires_at: EXP, source: 'riokupon.com', source_url: 'https://riokupon.com/tiktok', destination_url: 'https://www.tiktok.com/shop/vn', affiliate_url: mkAff('tiktokshop', 'https://www.tiktok.com/shop/vn')}
   ]
  }));

  // CellphoneS: Ca 1 ("GIẢM ĐẾN 2.000.000 VND" even WITH min_spend=4M!) + Ca 2 ("GIẢM NGAY 600.000 VND" fixed)
  await writeFile(join(root, 'state/inbox/cellphones/partner-offers-2026-12-02.json'), JSON.stringify({
   observed_at: ck,
   fixtureOnly: false,
   offers: [
    {slug: 'vikki-giam-den-2m', title: 'GIẢM ĐẾN 2.000.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI', partner: 'Vikki', how: 'thanh toán', discount_vnd: 2000000, min_spend_vnd: 4000000, expires_at: EXP},
    {slug: 'vikki-payoo-600k', title: 'GIẢM NGAY 600.000 VND KHI THANH TOÁN BẰNG THẺ MASTERCARD VIKKI', partner: 'Vikki', how: 'thanh toán', discount_vnd: 600000, min_spend_vnd: 4000000, expires_at: EXP}
   ]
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
  const tt12m = lcm.find(c => c.id.includes('giam-den-12-trieu'));
  const cps2m = lcm.find(c => c.id.includes('vikki-giam-den-2m'));
  const tt500k = lcm.find(c => c.id.includes('vpbank-500k'));
  const cps600k = lcm.find(c => c.id.includes('vikki-payoo-600k'));
  const tt30pct = lcm.find(c => c.id.includes('riokupon-30pct'));
  const ugreen3 = lcm.find(c => c.code === 'UGREEN3');

  // Ca 1 ("giam den X"): NO fixed benefit_vnd/discountValueVnd/maxDiscountVnd, upto=X, kind=AUTO_APPLY, Tier >= 2, behind all Tier 0 cards!
  for (const [card, expectedCap] of [[tt12m, 12000000], [cps2m, 2000000]]) {
   assert.ok(card, 'upto card retained in tail');
   assert.equal(card.benefit_vnd, null);
   assert.equal(card.discountValueVnd, null);
   assert.equal(card.pct, null);
   assert.equal(card.upto, expectedCap);
   assert.equal(card.maxDiscountVnd, null);
   assert.equal(card.kind, 'AUTO_APPLY');
   assert.equal(liveCouponHasBenefit(card), false);
   assert.ok(liveCouponCompletenessTier(card, NOW) >= 2);
   // Also check voucherHub entry has savingVnd=0, discount_value=0, and no max_discount so home-v3.js cannot render "-12.000.000đ"
   const hub = bundle.snapshot.voucherHub.vouchers.find(v => v.voucher_id === card.id);
   assert.ok(hub);
   assert.equal(hub.discount_value, 0);
   assert.equal(hub.savingVnd, 0);
   assert.equal(hub.max_discount, undefined);
   assert.equal(hub.upto, expectedCap);
   assert.equal(hub.kind, 'AUTO_APPLY');
  }

  // Ca 2 ("giam X"): fixed benefit_vnd=X, upto=null, Tier 0, ranked BEFORE Ca 1!
  assert.equal(tt500k.benefit_vnd, 500000);
  assert.equal(tt500k.upto, null);
  assert.equal(liveCouponCompletenessTier(tt500k, NOW), 0);
  assert.equal(cps600k.benefit_vnd, 600000);
  assert.equal(cps600k.upto, null);
  assert.equal(liveCouponCompletenessTier(cps600k, NOW), 0);

  // Ca 3 ("% toi da X"): benefit_vnd=null, pct=P, upto=X, maxDiscountVnd=X, Tier 0, ranked BEFORE Ca 1!
  assert.equal(tt30pct.benefit_vnd, null);
  assert.equal(tt30pct.pct, 30);
  assert.equal(tt30pct.upto, 120000);
  assert.equal(tt30pct.maxDiscountVnd, 120000);
  assert.equal(liveCouponCompletenessTier(tt30pct, NOW), 0);
  assert.equal(ugreen3.benefit_vnd, null);
  assert.equal(ugreen3.pct, 3);
  assert.equal(ugreen3.upto, 100000);
  assert.equal(liveCouponCompletenessTier(ugreen3, NOW), 0);

  // Ordering: ALL Tier 0 (Ca 2 & Ca 3) strictly precede ALL Ca 1 ("giam den X")!
  const firstUptoIdx = Math.min(lcm.indexOf(tt12m), lcm.indexOf(cps2m));
  for (const good of [tt500k, cps600k, tt30pct, ugreen3]) {
   assert.ok(lcm.indexOf(good) < firstUptoIdx, `${good.id} must rank ahead of giam-den offers`);
  }

  // Item matcher never pairs "giam den X" as best_coupon
  const ttShelfItems = bundle.snapshot.shelves.find(s => s.id === 'vouchers-tiktokshop')?.items ?? [];
  const ttItem = {id: 'tiktokshop:tiktok.com:9', title: 'Sữa rửa mặt Cerave', platform: 'tiktokshop', priceVnd: 250000, status: 'AVAILABLE'};
  const matched = matchItemCoupons(ttItem, ttShelfItems, {now: NOW, includeAutoApply: true});
  assert.notEqual(matched.best_coupon?.voucher_id, tt12m.id);

  // Gate rejects tampered bundle where "giam den 12 Trieu" claims fixed benefit_vnd=12000000
  const tampered = structuredClone(bundle);
  const bad = tampered.liveCouponsMulti.find(c => c.id === tt12m.id);
  bad.benefit_vnd = 12000000;
  bad.discountValueVnd = 12000000;
  const errs = validateExportedBundle(tampered, {now: NOW});
  assert.ok(errs.some(e => e.startsWith('LIVE_COUPON_UPTO_AS_FIXED:')), `expected LIVE_COUPON_UPTO_AS_FIXED, got ${errs}`);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
