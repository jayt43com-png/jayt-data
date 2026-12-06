import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import {
 sanitizeProductTitle,
 detectUsedCondition,
 applyUsedConditionHygiene,
 stripUnknownZeroMinSpendText
} from '../lib/deal-title-hygiene.mjs';
import {selectWalletPromos, inferWalletPromoKind} from '../lib/wallet-promos-bundle.mjs';
import {attachMeoTheoLoai} from '../lib/meo-san-ma.mjs';
import {parseDealNgonLazadaHtml} from '../scripts/lazada-offers-job.mjs';

test('05/12 03:20 sanitizeProductTitle: đổi cụm cấm nghĩa bông hoa sang từ đồng nghĩa trước khi publish', () => {
 const bannedRose = 'hoa ' + 'hồng';
 const bannedWater = 'Nước ' + bannedRose;
 const shopeeTitle = `Khuôn silicon ${bannedRose} nhung đại 11.5cm khuôn ${bannedRose}`;
 const cleanShopee = sanitizeProductTitle(shopeeTitle);
 assert.equal(cleanShopee, 'Khuôn silicon bông hồng nhung đại 11.5cm khuôn bông hồng');
 assert.equal(new RegExp(bannedRose, 'iu').test(cleanShopee), false);

 assert.equal(sanitizeProductTitle(`${bannedWater} dịu nhẹ Simple 200ml`), 'Toner dịu nhẹ Simple 200ml');
 assert.equal(sanitizeProductTitle(`Bộ dưỡng da và nước ${bannedRose} cấp ẩm`), 'Bộ dưỡng da và toner cấp ẩm');
 assert.equal(sanitizeProductTitle('Tai nghe JBL Wave Flex 2 chính hãng'), 'Tai nghe JBL Wave Flex 2 chính hãng');
});

test('05/12 03:05 CellphoneS hàng cũ: gắn condition, đưa nhãn lên đầu tên và xóa so giá máy mới', () => {
 const watch = {
  id: 'cellphones:cellphones.com.vn:3049_103185',
  platform: 'CellphoneS',
  title: 'Apple Watch Ultra 2 2024 49mm 4G Viền Titan',
  name: 'Apple Watch Ultra 2 2024 49mm 4G Viền Titan',
  title_short: 'Apple Watch Ultra 2 2024 49mm',
  sourceUrl: 'https://cellphones.com.vn/apple-watch-ultra-2-2024-49mm-4g-ch-cu-dkh.html',
  priceVnd: 14090000,
  listingPriceVnd: 25990000,
  price_original: 25990000,
  saving_vnd: 11900000,
  discountRate: 46,
  sale_pct_declared: 46,
  deal_tier: 'B',
  reason: 'Giảm 46% · tiết kiệm 11.900.000đ',
  discountEvidence: {listingPrice: 25990000, salePrice: 14090000}
 };
 assert.equal(applyUsedConditionHygiene(watch), true);
 assert.equal(watch.condition, 'used_activated');
 assert.equal(watch.condition_label, 'Hàng cũ đã kích hoạt');
 assert.equal(watch.title, 'Hàng cũ đã kích hoạt · Apple Watch Ultra 2 2024 49mm 4G Viền Titan');
 assert.equal(watch.name, 'Hàng cũ đã kích hoạt · Apple Watch Ultra 2 2024 49mm 4G Viền Titan');
 assert.equal(watch.title_short, 'Hàng cũ đã kích hoạt · Apple Watch Ultra 2 2024 49mm');
 assert.equal(watch.listingPriceVnd, undefined);
 assert.equal(watch.price_original, undefined);
 assert.equal(watch.saving_vnd, undefined);
 assert.equal(watch.discountRate, undefined);
 assert.equal(watch.discountEvidence, undefined);
 assert.equal(watch.reason, 'Hàng cũ đã kích hoạt');

 const sony = {
  title: 'Sony Xperia 10 VII 8GB 128GB - Đã Kích Hoạt',
  sourceUrl: 'https://cellphones.com.vn/dien-thoai-sony-xperia-10-vii-8gb-128gb-cu-da-kich-hoat.html'
 };
 assert.equal(applyUsedConditionHygiene(sony), true);
 assert.equal(sony.title, 'Hàng cũ đã kích hoạt · Sony Xperia 10 VII 8GB 128GB');

 const usedGeneral = {
  title: 'iPhone 15 128GB',
  sourceUrl: 'https://cellphones.com.vn/iphone-15-128gb-cu.html'
 };
 assert.equal(applyUsedConditionHygiene(usedGeneral), true);
 assert.equal(usedGeneral.condition, 'used');
 assert.equal(usedGeneral.title, 'Hàng cũ · iPhone 15 128GB');

 // Biên âm: củ sạc KHÔNG bị nhận nhầm là hàng cũ
 const charger = {
  title: 'Củ sạc nhanh Anker 20W',
  sourceUrl: 'https://cellphones.com.vn/cu-sac-nhanh-anker-20w.html',
  priceVnd: 250000,
  listingPriceVnd: 350000
 };
 assert.equal(detectUsedCondition(charger.sourceUrl, charger.title), null);
 assert.equal(applyUsedConditionHygiene(charger), false);
 assert.equal(charger.listingPriceVnd, 350000);
});

test('05/12 01:40 #2 stripUnknownZeroMinSpendText: loại cụm giữ chỗ đơn tối thiểu 0 VNĐ khi min_known=false', () => {
 assert.equal(
  stripUnknownZeroMinSpendText('[SKY_TOOLS VIỆT NAM]-Giảm 300,000 VNĐ cho đơn tối thiểu 0 VNĐ'),
  '[SKY_TOOLS VIỆT NAM]-Giảm 300,000 VNĐ'
 );
 assert.equal(
  stripUnknownZeroMinSpendText('Giảm 30,000 VNĐ cho đơn tối thiểu 0đ'),
  'Giảm 30,000 VNĐ'
 );
 assert.equal(
  stripUnknownZeroMinSpendText('Giảm 50.000đ cho đơn từ 200.000đ'),
  'Giảm 50.000đ cho đơn từ 200.000đ'
 );
});

test('05/12 01:40 #5 walletPromos: MoMo hoàn tiền có kind=hoan, ưu đãi giảm trực tiếp có kind=giam', () => {
 const now = Date.parse('2026-12-06T00:00:00Z');
 const picked = selectWalletPromos([{
  items: [
   {
    vi: 'momo',
    san: 'Shopee',
    giam_vnd: 15000,
    han: '2026-12-11',
    url_nguon: 'https://www.momo.vn/tin-tuc/khuyen-mai/hoan-tien-mua-sam',
    ten: 'Điểm danh chờ ngày sale, nhận thưởng đến 25.000đ khi dán link Hoàn Tiền Mua Sắm'
   },
   {
    vi: 'vnpay_qr',
    san: 'Tiki',
    giam_vnd: 50000,
    han: '2026-12-31',
    url_nguon: 'https://vnpay.vn/khuyen-mai/giam-50k',
    ten: 'Nhập mã VNPAY50 giảm ngay 50.000đ'
   }
  ]
 }], {now});
 assert.equal(picked.length, 2);
 const momo = picked.find(x => x.wallet === 'MoMo');
 const vnpay = picked.find(x => x.wallet === 'VNPAY-QR');
 assert.equal(momo.kind, 'hoan');
 assert.equal(vnpay.kind, 'giam');
 assert.equal(inferWalletPromoKind({ten: 'Hoàn xu 20K'}), 'hoan');
 assert.equal(inferWalletPromoKind({ten: 'Giảm 30K hóa đơn'}), 'giam');
});

test('05/12 01:40 #3 lib/meo-san-ma.mjs: không còn câu hỏng "mở kiểm điều kiện giỏ"', () => {
 const now = Date.parse('2026-12-06T00:00:00Z');
 const exp = '2026-12-20T16:59:59.000Z';
 const go = '/go/snapshot-aabbccddeeff001122334455';
 const snapshot = {
  shelves: [{
   id: 'vouchers-shopee',
   items: [{
    id: 'shopee:hocmai-1',
    title: '[HOCMAI]-Giảm 50,000 VNĐ',
    code: 'HOCMAI50',
    scope: 'shop',
    shop_name: 'HOCMAI',
    discount_vnd: 50000,
    min_spend: null,
    min_known: false,
    expiresAt: exp,
    goPath: go,
    status: 'AVAILABLE'
   }]
  }]
 };
 const res = attachMeoTheoLoai(snapshot, {
  venuePromos: [],
  walletPromos: [{
   wallet: 'VNPAY-QR',
   san: 'CellphoneS',
   giam_vnd: 100000,
   han: '2026-12-31',
   ten: 'Trả CellphoneS qua VNPAY-QR giảm đến 100.000đ',
   go_path: go
  }],
  walletSources: [],
  allowedSnapshotRoutes: new Set([go]),
  now
 });
 const allTexts = Object.values(res.meo_theo_loai).flat().map(m => m.text);
 for (const txt of allTexts) {
  assert.equal(/mở kiểm/iu.test(txt), false, `Không được chứa câu hỏng "mở kiểm": ${txt}`);
 }
});

test('05/12 01:40 #1 lazada-offers-job: vé Lazada 20% tối đa 260K có discount_type=percent', () => {
 const now = Date.parse('2026-12-06T00:00:00Z');
 const html = `
  <div class="coupon-box">
   <h3>Lazada 12.12 tặng voucher LazMall chính hãng giảm 20% tối đa 260K</h3>
   <p>Hạn sử dụng: 14/12/2026. Áp dụng trên Lazada 12.12.</p>
  </div>
 `;
 const {offers} = parseDealNgonLazadaHtml(html, 'https://dealngon.vn/ma-giam-gia-lazada/', {now});
 assert.equal(offers.length, 1);
 assert.equal(offers[0].discount_type, 'percent');
 assert.equal(offers[0].discount_pct, 20);
 assert.equal(offers[0].max_discount_vnd, 260000);
});

test('06/12 hotfix schema: site-snapshot-v1.schema.json chấp nhận condition/condition_label hợp lệ và chặn giá trị lạ', () => {
 const schema = JSON.parse(readFileSync(new URL('../config/site-snapshot-v1.schema.json', import.meta.url), 'utf8'));
 const item = {
  id: 'cellphones:cellphones.com.vn:3049_103185',
  rank: 1,
  title: 'Apple Watch Ultra 2 2024 49mm 4G Viền Titan',
  platform: 'cellphones',
  image: 'https://cdn2.cellphones.com.vn/media/watch.png',
  source: {label: 'cellphones.com.vn', checkedAt: '2026-12-06T00:00:00.000Z', goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa'},
  expiresAt: '2026-12-07T00:00:00.000Z',
  reason: 'Giảm 46%',
  status: 'AVAILABLE',
  statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
  goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa',
  priceVnd: 14090000,
  terms: null,
  code: null
 };
 assert.equal(applyUsedConditionHygiene({...item, sourceUrl: 'https://cellphones.com.vn/apple-watch-ultra-2-ch-cu-dkh.html'}), true);
 item.condition = 'used_activated';
 item.condition_label = 'Hàng cũ đã kích hoạt';
 const errsOk = schemaErrors(item, schema.$defs.item, schema);
 assert.deepEqual(errsOk, []);

 const bad = {...item, condition: 'refurbished'};
 const errsBad = schemaErrors(bad, schema.$defs.item, schema);
 assert.ok(errsBad.some(e => e.includes('condition')), `Phải chặn condition lạ: ${errsBad}`);
});
