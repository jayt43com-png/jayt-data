import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 DEFAULT_LIVE_MAX_AGE_MS,
 PUBLISHER_ID,
 balanceDealsShelf,
 enrichProductDetails,
 exportStudioBundle,
 isHeavyOrOver2M,
 pairBestCouponsOnShelves,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';
import {isBulkyAppliance, isHeroBook, pickHeroIndex, promoteHero} from '../lib/hero-pick.mjs';
import {buildActionableTips, mergeActionableTips} from '../lib/tip-generator-v2.mjs';
import {copyGate, honestyGate, toneGate, viGate} from '../lib/copy-gate.mjs';
import {productDetailErrors} from '../lib/product-details.mjs';

const NOW = Date.parse('2026-11-26T16:30:00.000Z'); // 23:30 giờ Việt Nam (test bền vững cả tối muộn)
const CAMPAIGNS = {
 tiki: '4348614231480407268',
 cellphones: '6259155740535091857',
 shopee: '4751584435713464237',
 lazada: '5087153089503673507',
 tiktokshop: '6648523843406889655'
};

function makePngBytes(size = 1400) {
 const buf = Buffer.alloc(size, 0x5A);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0);
 return buf;
}

function makeAffLink(platform, destUrl) {
 return `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${CAMPAIGNS[platform]}?url=${encodeURIComponent(destUrl)}`;
}

function makeRoute(platform, destUrl) {
 const aff_link = makeAffLink(platform, destUrl);
 const hash = createHash('sha256').update(aff_link).digest('hex').slice(0, 24);
 return {
  goPath: `/go/snapshot-${hash}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link,
  destination_url: destUrl,
  platform,
  affiliateEvidence: {
   observed_at: new Date(NOW - 3600000).toISOString(),
   final_url: destUrl,
   final_host: new URL(destUrl).hostname.replace(/^www\./, ''),
   status: 200
  }
 };
}

function makeShelfDeal({
 id,
 title,
 platform,
 priceVnd,
 priceOriginal = Math.round(priceVnd * 1.35),
 category,
 shopId = null,
 checkedAt = new Date(NOW - 4 * 3600000).toISOString(),
 expiresAt = new Date(NOW + 48 * 3600000).toISOString(),
 destUrl
}) {
 const domain = {
  shopee: 'shopee.vn',
  lazada: 'lazada.vn',
  tiki: 'tiki.vn',
  cellphones: 'cellphones.com.vn',
  tiktokshop: 'tiktok.com'
 }[platform];
 const url = destUrl ?? (
  platform === 'shopee' ? `https://shopee.vn/product/${shopId || '199282415'}/${Math.abs(priceVnd)}`
   : platform === 'tiki' ? `https://tiki.vn/sp-p${Math.abs(priceVnd)}.html?spid=101`
    : platform === 'cellphones' ? `https://cellphones.com.vn/sp-${Math.abs(priceVnd)}.html`
     : `https://www.lazada.vn/products/sp-i${Math.abs(priceVnd)}-s1.html`
 );
 const route = makeRoute(platform, url);
 return {
  route,
  item: {
   id,
   rank: 1,
   title,
   platform,
   ...(category ? {category} : {}),
   ...(shopId ? {shop_id: shopId} : {}),
   image: `/assets/deals/${id.replace(/[^a-z0-9]/gi, '_')}.png`,
   media: {
    ratio: '1:1', width: 480, height: 480, fit: 'contain', padding: 0.08,
    background: '#FFFFFF', src: `/assets/deals/${id.replace(/[^a-z0-9]/gi, '_')}.png`, srcset: '',
    sizes: '240px', placeholderColor: '#FFFFFF', focal: {x: 0.5, y: 0.5},
    fallback: {type: 'initial', text: 'D', background: '#F5F5F7', color: '#1D1D1F', platform, excludeFromImageRow: false, active: false}
   },
   source: {label: domain, checkedAt, goPath: route.goPath},
   expiresAt,
   refresh_by: expiresAt,
   reason: 'Giá giảm trực tiếp tại sàn',
   status: 'AVAILABLE',
   statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: route.goPath,
   priceVnd,
   price_original: priceOriginal,
   saving_vnd: priceOriginal - priceVnd,
   deal_tier: 'A',
   evidence_level: 'original',
   evidence_label: 'Giảm so với mức niêm yết',
   terms: null,
   code: null,
   rating_avg: 4.8,
   review_count: 145
  }
 };
}

test('W4-1 [Dương + Âm + Biên]: Cửa sổ sống 24h trung thực checkedAt, Hero không chọn Sách/>700K/Tủ lạnh, Top 12 <=1 sách & 0 điện máy >2M, Top 8 >=3 sàn', () => {
 assert.equal(DEFAULT_LIVE_MAX_AGE_MS, 24 * 3600000);

 const rawPool = [
  makeShelfDeal({id: 'cellphones:fridge-1', title: 'Tủ lạnh LG Inverter 519 lít Side By Side', platform: 'cellphones', priceVnd: 10990000, priceOriginal: 15990000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'tiki:book-toeic', title: 'Sách Hackers TOEIC Start Reading Luyện Thi', platform: 'tiki', priceVnd: 168000, priceOriginal: 240000, category: 'Sách'}).item,
  makeShelfDeal({id: 'tiki:book-2', title: 'Sách Tâm Lý Học Về Tiền Morgan Housel', platform: 'tiki', priceVnd: 129000, priceOriginal: 189000, category: 'Sách'}).item,
  makeShelfDeal({id: 'tiki:book-3', title: 'Giáo trình IELTS Writing Task 2', platform: 'tiki', priceVnd: 145000, priceOriginal: 210000}).item,
  makeShelfDeal({id: 'cellphones:washer-1', title: 'Máy giặt cửa trước Samsung AI 10kg', platform: 'cellphones', priceVnd: 6990000, priceOriginal: 9990000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'cellphones:expensive-acc', title: 'Tai nghe chống ồn cao cấp bản quốc tế', platform: 'cellphones', priceVnd: 700001, priceOriginal: 1100000, category: 'Phụ kiện'}).item,
  // Biên đúng 25.000đ và đúng 700.000đ + nhóm hàng sinh viên & dân văn phòng 4 sàn
  makeShelfDeal({id: 'shopee:cable-25k', title: 'Cáp sạc nhanh Type-C bọc dù 1m tiện mang đi học', platform: 'shopee', priceVnd: 25000, priceOriginal: 45000, category: 'Phụ kiện'}).item,
  makeShelfDeal({id: 'cellphones:hub-700k', title: 'Hub chuyển đổi USB-C đa năng cho laptop văn phòng', platform: 'cellphones', priceVnd: 700000, priceOriginal: 990000, category: 'Phụ kiện'}).item,
  makeShelfDeal({id: 'tiki:tumbler-1', title: 'Bình giữ nhiệt Lock&Lock 500ml inox 304', platform: 'tiki', priceVnd: 338000, priceOriginal: 550000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'lazada:lamp-1', title: 'Đèn bàn học LED chống cận 3 chế độ sáng', platform: 'lazada', priceVnd: 159000, priceOriginal: 259000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'shopee:mouse-1', title: 'Chuột không dây Logitech M331 giảm ồn văn phòng', platform: 'shopee', priceVnd: 299000, priceOriginal: 429000, category: 'Phụ kiện'}).item,
  makeShelfDeal({id: 'cellphones:led-1', title: 'Đèn LED trợ sáng Ulanzi VL49 RGB', platform: 'cellphones', priceVnd: 260000, priceOriginal: 360000, category: 'Phụ kiện'}).item,
  makeShelfDeal({id: 'lazada:sunscreen-1', title: 'Kem chống nắng dịu nhẹ 50ml dùng hằng ngày', platform: 'lazada', priceVnd: 185000, priceOriginal: 280000, category: 'Làm đẹp'}).item,
  makeShelfDeal({id: 'tiki:mop-1', title: 'Bộ cây lau nhà tự vắt gọn nhẹ cho phòng trọ', platform: 'tiki', priceVnd: 389000, priceOriginal: 590000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'shopee:penbox-1', title: 'Hộp bút vải canvas nhiều ngăn cho sinh viên', platform: 'shopee', priceVnd: 39000, priceOriginal: 65000, category: 'Văn phòng phẩm'}).item,
  makeShelfDeal({id: 'lazada:stand-1', title: 'Giá đỡ laptop nhôm gấp gọn tản nhiệt', platform: 'lazada', priceVnd: 119000, priceOriginal: 199000, category: 'Phụ kiện'}).item,
  makeShelfDeal({id: 'cellphones:strap-1', title: 'Dây đeo cổ tay máy ảnh PGYTECH chính hãng', platform: 'cellphones', priceVnd: 495000, priceOriginal: 650000, category: 'Phụ kiện'}).item,
  makeShelfDeal({id: 'tiki:pillow-1', title: 'Gối nằm bông gòn êm ái kích thước 45x65cm', platform: 'tiki', priceVnd: 199000, priceOriginal: 320000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'shopee:cleanser-1', title: 'Nước tẩy trang dịu nhẹ 400ml cho da dầu mụn', platform: 'shopee', priceVnd: 149000, priceOriginal: 229000, category: 'Làm đẹp'}).item,
  makeShelfDeal({id: 'lazada:kettle-1', title: 'Ấm đun siêu tốc inox 1.8 lít tự ngắt điện', platform: 'lazada', priceVnd: 219000, priceOriginal: 350000, category: 'Gia dụng'}).item,
  makeShelfDeal({id: 'tiki:notebook-1', title: 'Sổ tay bìa cứng kẻ ngang 200 trang A5', platform: 'tiki', priceVnd: 42000, priceOriginal: 68000, category: 'Văn phòng phẩm'}).item,
  makeShelfDeal({id: 'shopee:bag-1', title: 'Túi chống sốc laptop 14 inch lót nhung dày', platform: 'shopee', priceVnd: 79000, priceOriginal: 129000, category: 'Văn phòng phẩm'}).item
 ];

 // Kiểm tra trực tiếp promoteHero với danh sách lẫn Sách TOEIC + Tủ lạnh 10,99tr + món > 700K
 const heroPromoted = promoteHero(rawPool);
 const hero = heroPromoted.items[0];
 assert.equal(isHeroBook(hero), false, 'Hero không bao giờ được là Sách/TOEIC');
 assert.equal(isBulkyAppliance(hero), false, 'Hero không bao giờ được là Tủ lạnh/Máy giặt');
 assert.ok(hero.priceVnd >= 25000 && hero.priceVnd <= 700000, `Hero phải nằm trong 25K..700K, nhận ${hero.priceVnd}`);

 // Kiểm tra biên: 24.999đ không lọt Tier A khi có 25.000đ; 700.001đ không lọt Tier A khi có 700.000đ
 const boundaryIdx = pickHeroIndex([
  {...rawPool[6], id: 'below-25k', priceVnd: 24999},
  {...rawPool[5], id: 'above-700k', priceVnd: 700001},
  {...rawPool[7], id: 'exact-700k', priceVnd: 700000}
 ]);
 assert.equal(boundaryIdx, 2, 'Biên đúng 700.000đ phải thắng 24.999đ và 700.001đ');

 // Kiểm tra balanceDealsShelf toàn diện
 const balanced = balanceDealsShelf(rawPool);
 assert.equal(isHeroBook(balanced[0]), false);
 assert.ok(balanced[0].priceVnd >= 25000 && balanced[0].priceVnd <= 700000);

 const top8 = balanced.slice(0, 8);
 const top8Plats = new Map();
 for (const it of top8) top8Plats.set(it.platform, (top8Plats.get(it.platform) ?? 0) + 1);
 assert.ok(top8Plats.size >= 3, `Top 8 cần >= 3 sàn, có ${top8Plats.size}`);
 for (const cnt of top8Plats.values()) assert.ok(cnt <= 3, `Mỗi sàn trong Top 8 <= 3 món, có ${cnt}`);

 const top12 = balanced.slice(0, 12);
 const booksInTop12 = top12.filter(it => isHeroBook(it));
 assert.ok(booksInTop12.length <= 1, `Top 12 tối đa 1 cuốn sách, nhận ${booksInTop12.length}`);
 const heavyInTop12 = top12.filter(it => isHeavyOrOver2M(it));
 assert.equal(heavyInTop12.length, 0, 'Top 12 phải có 0 tủ lạnh/máy giặt hoặc món > 2.000.000đ');

 const top16 = balanced.slice(0, 16);
 assert.equal(top16.filter(it => isHeavyOrOver2M(it)).length, 0, '16 vị trí đầu không được chứa điện máy cồng kềnh > 2M');
 assert.ok(balanced.slice(16).some(it => it.id === 'cellphones:fridge-1'), 'Tủ lạnh vẫn giữ sau vị trí 16 để khách lọc ở /mua');
});

test('W4-2 [Dương + Âm + Biên]: Tự động ghép best_coupon + price_after_coupon cho deals & books và sinh productDetails.highlights trung thực qua cổng', () => {
 const dShopee = makeShelfDeal({id: 'shopee:lamp-1', title: 'Đèn bàn học LED chống cận 3 mức sáng', platform: 'shopee', priceVnd: 220000, priceOriginal: 320000, category: 'Gia dụng', shopId: '888999'});
 const dTiki = makeShelfDeal({id: 'tiki:tumbler-2', title: 'Bình giữ nhiệt Lock&Lock 500ml inox 304', platform: 'tiki', priceVnd: 320000, priceOriginal: 490000, category: 'Gia dụng', shopId: 'tiki-trading'});
 const bookItem = makeShelfDeal({id: 'tiki:book-clean', title: 'Sách Tài Chính Cá Nhân Cho Người Việt Trẻ', platform: 'tiki', priceVnd: 150000, priceOriginal: 200000, category: 'Sách'});
 bookItem.item.author = 'Nguyễn Minh';
 bookItem.item.need = 'Tài chính cá nhân';

 const vShopeeRoute = makeRoute('shopee', 'https://shopee.vn/search?promotionId=101');
 const vTikiRoute = makeRoute('tiki', 'https://tiki.vn/cua-hang/tiki-trading');
 const checkedIso = new Date(NOW - 1800000).toISOString();
 const expValidIso = new Date(NOW + 36 * 3600000).toISOString();
 const expPastIso = new Date(NOW - 60000).toISOString();

 const snapshot = {
  schema: 'site-snapshot-v1',
  generatedAt: new Date(NOW).toISOString(),
  fixtureOnly: false,
  voucherHub: {
   vouchers: [
    // Hợp lệ shop khớp shop_id 888999: giảm 30K
    {voucher_id: 'shopee:v-good-30k', code: 'SHOP30K', platform: 'shopee', scope: 'shop', shop_id: '888999', min_spend: 200000, new_user_only: false, kind: 'AMOUNT', value: 30000, checked_at: checkedIso, expires_at: expValidIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}},
    // Toàn sàn cùng sàn nhưng giảm ít hơn (15K) -> mã 30K phải thắng
    {voucher_id: 'shopee:v-plat-15k', code: 'SAN15K', platform: 'shopee', scope: 'platform_wide', min_spend: 150000, new_user_only: false, kind: 'AMOUNT', value: 15000, checked_at: checkedIso, expires_at: expValidIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}},
    // Âm 1: Mã khách mới giảm 80K -> PHẢI BỊ LOẠI
    {voucher_id: 'shopee:v-newuser', code: 'NEW80K', platform: 'shopee', scope: 'platform_wide', min_spend: 100000, new_user_only: true, kind: 'AMOUNT', value: 80000, checked_at: checkedIso, expires_at: expValidIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}},
    // Âm 2: Mã hết hạn giảm 90K -> PHẢI BỊ LOẠI
    {voucher_id: 'shopee:v-expired', code: 'EXP90K', platform: 'shopee', scope: 'platform_wide', min_spend: 100000, new_user_only: false, kind: 'AMOUNT', value: 90000, checked_at: checkedIso, expires_at: expPastIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}},
    // Âm 3: Mã sai shop_id -> PHẢI BỊ LOẠI
    {voucher_id: 'shopee:v-other-shop', code: 'OTHER70K', platform: 'shopee', scope: 'shop', shop_id: '111222', min_spend: 100000, new_user_only: false, kind: 'AMOUNT', value: 70000, checked_at: checkedIso, expires_at: expValidIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}},
    // Âm 4: Mã Freeship -> KHÔNG ĐƯỢC TRỪ VÀO GIÁ MÓN
    {voucher_id: 'shopee:v-freeship', code: 'FSHIP50K', platform: 'shopee', scope: 'platform_wide', min_spend: 0, new_user_only: false, kind: 'AMOUNT', value: 50000, freeshipHighlight: true, title: 'Mã Freeship giảm 50K', checked_at: checkedIso, expires_at: expValidIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}},
    // Âm 5: Mã vượt min_spend (đơn từ 250K > giá 220K) -> PHẢI BỊ LOẠI
    {voucher_id: 'shopee:v-minhigh', code: 'HIGH60K', platform: 'shopee', scope: 'platform_wide', min_spend: 250000, new_user_only: false, kind: 'AMOUNT', value: 60000, checked_at: checkedIso, expires_at: expValidIso, source: {label: 'shopee.vn', checkedAt: checkedIso, goPath: vShopeeRoute.goPath}}
   ]
  },
  shelves: [
   {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: [dShopee.item, dTiki.item]},
   {id: 'books', title: 'Sách', status: 'READY', emptyReason: null, items: [bookItem.item]},
   {id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'READY', emptyReason: null, items: []},
   {id: 'vouchers-tiki', title: 'Voucher Tiki', status: 'READY', emptyReason: null, items: [
    // Biên: min_spend === priceVnd (150.000đ) và mã % ngành Sách
    {id: 'tiki:v-book-pct', rank: 1, title: '[Tiki]-Giảm 10% tối đa 35K cho đơn hàng Sách Tiki từ 150K', platform: 'tiki', image: null, source: {label: 'tiki.vn', checkedAt: checkedIso, goPath: vTikiRoute.goPath}, expiresAt: expValidIso, reason: 'Giảm 10% tối đa 35K cho đơn từ 150K', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: vTikiRoute.goPath, priceVnd: null, terms: 'Áp cho ngành Sách', code: 'SACH10P', scope: 'category', category_ids: ['Sách'], kind: 'PERCENT', value: 10, max_discount: 35000, min_spend: 150000},
    {id: 'tiki:v-plat-40k', rank: 2, title: '[Tiki]-Giảm 40K cho đơn hàng từ 300K', platform: 'tiki', image: null, source: {label: 'tiki.vn', checkedAt: checkedIso, goPath: vTikiRoute.goPath}, expiresAt: expValidIso, reason: 'Giảm 40K cho đơn hàng từ 300K', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: vTikiRoute.goPath, priceVnd: null, terms: 'Áp toàn sàn Tiki', code: 'TIKI40K', scope: 'platform_wide', kind: 'AMOUNT', value: 40000, min_spend: 300000}
   ]}
  ]
 };

 const links = [dShopee.route, dTiki.route, bookItem.route, vShopeeRoute, vTikiRoute];
 const paired = pairBestCouponsOnShelves(snapshot, {now: NOW});
 assert.equal(paired, 3);

 assert.equal(dShopee.item.best_coupon.code, 'SHOP30K');
 assert.equal(dShopee.item.best_coupon.discount_vnd, 30000);
 assert.equal(dShopee.item.price_after_coupon, 190000);
 assert.equal(dShopee.item.coupon_scope, 'một shop');

 assert.equal(dTiki.item.best_coupon.code, 'TIKI40K');
 assert.equal(dTiki.item.price_after_coupon, 280000);
 assert.equal(dTiki.item.coupon_scope, 'toàn sàn');

 assert.equal(bookItem.item.best_coupon.code, 'SACH10P');
 assert.equal(bookItem.item.best_coupon.discount_vnd, 15000);
 assert.equal(bookItem.item.price_after_coupon, 135000);
 assert.equal(bookItem.item.coupon_scope, 'ngành');

 const details = enrichProductDetails(snapshot, {links, now: NOW});
 assert.equal(details.length, 3);
 assert.deepEqual(productDetailErrors(snapshot, {links, now: NOW}), []);

 // Mutation check: nếu sửa highlight chứa từ cấm ("giá gốc" / "hoa hồng") -> productDetailErrors bắt ngay
 const mutatedSnap = structuredClone(snapshot);
 mutatedSnap.productDetails[0].highlights[0] = 'Cam kết 100% giá gốc rẻ nhất tặng hoa hồng cao!';
 assert.ok(productDetailErrors(mutatedSnap, {links, now: NOW}).includes('PRODUCT_DETAIL_HIGHLIGHTS'));

 for (const d of details) {
  assert.ok(Array.isArray(d.highlights) && d.highlights.length >= 2 && d.highlights.length <= 4);
  for (const h of d.highlights) {
   assert.equal(copyGate(h), true, `Highlight vi phạm copyGate: ${h}`);
   assert.equal(honestyGate(h), true, `Highlight vi phạm honestyGate: ${h}`);
   assert.equal(toneGate(h), true, `Highlight vi phạm toneGate: ${h}`);
  }
  assert.ok(d.highlights.some(h => h.includes('Áp thêm mã')), `Highlight của ${d.itemId} phải phản ánh mã giảm giá thật`);
 }
});

test('W4-3 [Dương + Âm + Biên]: copy.tips sinh >=8..10 mẹo cuốn hút, chặn đơn >500K & món >1M/Tủ lạnh, không lặp "Cách áp mã", 3 bước riêng qua cổng & kèm ảnh thật', () => {
 const deals = [];
 const routes = [];
 const titles = [
  ['Bình giữ nhiệt Lock&Lock 500ml inox 304', 'tiki', 320000, 520000, 'Gia dụng'],
  ['Chuột không dây Logitech M331 giảm ồn', 'shopee', 289000, 420000, 'Phụ kiện'],
  ['Đèn bàn học LED chống cận 3 chế độ', 'lazada', 159000, 260000, 'Gia dụng'],
  ['Tai nghe chụp tai Bluetooth học online', 'cellphones', 450000, 690000, 'Phụ kiện'],
  ['Kem chống nắng dưỡng ẩm 50ml hằng ngày', 'shopee', 175000, 265000, 'Làm đẹp'],
  ['Giá đỡ laptop nhôm gấp gọn văn phòng', 'lazada', 125000, 210000, 'Phụ kiện'],
  // Biên đúng 1.000.000đ hợp lệ vs 1.000.001đ bị loại vs Tủ lạnh 27,6tr bị loại
  ['Bàn phím cơ không dây nhỏ gọn góc làm việc', 'cellphones', 1000000, 1490000, 'Phụ kiện'],
  ['Màn hình rời văn phòng vượt ngưỡng', 'cellphones', 1000001, 1590000, 'Phụ kiện'],
  ['Tủ lạnh Inverter 635 lít Side By Side', 'cellphones', 27600000, 34900000, 'Gia dụng']
 ];
 for (let i = 0; i < titles.length; i++) {
  const [title, platform, priceVnd, priceOriginal, category] = titles[i];
  const built = makeShelfDeal({id: `${platform}:tip-item-${i + 1}`, title, platform, priceVnd, priceOriginal, category, shopId: platform === 'shopee' ? '555666' : 'tiki-trading'});
  if (i === 0) {
   built.item.evidence_level = 'min30';
   built.item.decision_label = 'Giá tốt';
   built.item.decision = {label: 'Giá tốt'};
   built.item.priceIntegrityBadge = 'Đúng giá đáy 30 ngày';
  }
  deals.push(built.item);
  routes.push(built.route);
 }

 const vShRoute = makeRoute('shopee', 'https://shopee.vn/search?promotionId=901');
 const vTkRoute = makeRoute('tiki', 'https://tiki.vn/cua-hang/tiki-trading?ref=tip');
 const vLzRoute = makeRoute('lazada', 'https://www.lazada.vn/products/voucher-i1-s1.html');
 routes.push(vShRoute, vTkRoute, vLzRoute);
 const ckIso = new Date(NOW - 1800000).toISOString();
 const expIso = new Date(NOW + 36 * 3600000).toISOString();

 const snapshot = {
  schema: 'site-snapshot-v1',
  generatedAt: new Date(NOW).toISOString(),
  fixtureOnly: false,
  voucherHub: {
   vouchers: [
    // Âm: Mã đơn tiền triệu 1.800.000đ bớt 1.101.000đ -> TUYỆT ĐỐI KHÔNG ĐƯỢC LỌT VÀO TIPS
    {voucher_id: 'shopee:v-million', code: 'MILLION1M8', platform: 'shopee', scope: 'shop', shop_id: '999', min_spend: 1800000, new_user_only: false, kind: 'AMOUNT', value: 1101000, checked_at: ckIso, expires_at: expIso, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vShRoute.goPath}},
    // Âm biên: min_spend = 500.001đ -> PHẢI BỊ LOẠI
    {voucher_id: 'shopee:v-500001', code: 'OVER500K', platform: 'shopee', scope: 'platform_wide', min_spend: 500001, new_user_only: false, kind: 'AMOUNT', value: 120000, checked_at: ckIso, expires_at: expIso, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vShRoute.goPath}},
    // Dương + Biên đúng 500.000đ
    {voucher_id: 'shopee:v-150k', code: 'SP30K', platform: 'shopee', scope: 'shop', shop_id: '555666', min_spend: 150000, new_user_only: false, kind: 'AMOUNT', value: 30000, checked_at: ckIso, expires_at: expIso, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vShRoute.goPath}},
    {voucher_id: 'shopee:v-300k', code: 'SP60K', platform: 'shopee', scope: 'platform_wide', min_spend: 300000, new_user_only: false, kind: 'AMOUNT', value: 60000, checked_at: ckIso, expires_at: expIso, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vShRoute.goPath}},
    {voucher_id: 'tiki:v-500k', code: 'TK500BOUND', platform: 'tiki', scope: 'platform_wide', min_spend: 500000, new_user_only: false, kind: 'AMOUNT', value: 75000, checked_at: ckIso, expires_at: expIso, source: {label: 'tiki.vn', checkedAt: ckIso, goPath: vTkRoute.goPath}}
   ]
  },
  shelves: [
   {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: deals},
   {id: 'books', title: 'Sách', status: 'EMPTY', emptyReason: 'NO_ITEMS', items: []},
   {id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'READY', emptyReason: null, items: [
    {id: 'shopee:v-fship', rank: 1, title: 'Mã Freeship đơn từ 99.000đ', platform: 'shopee', image: null, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vShRoute.goPath}, expiresAt: expIso, reason: 'Miễn phí vận chuyển cho đơn từ 99.000đ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: vShRoute.goPath, priceVnd: null, terms: 'Đơn tối thiểu 99.000đ', code: 'FREESHIP99', scope: 'platform_wide', freeshipHighlight: true}
   ]},
   {id: 'vouchers-tiki', title: 'Voucher Tiki', status: 'READY', emptyReason: null, items: []},
   {id: 'vouchers-lazada', title: 'Voucher Lazada', status: 'READY', emptyReason: null, items: [
    {id: 'lazada:v-lz25', rank: 1, title: 'Mã giảm 25.000đ cho đơn từ 199.000đ', platform: 'lazada', image: null, source: {label: 'lazada.vn', checkedAt: ckIso, goPath: vLzRoute.goPath}, expiresAt: expIso, reason: 'Giảm 25.000đ cho đơn từ 199.000đ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: vLzRoute.goPath, priceVnd: null, terms: 'Áp toàn sàn Lazada, đơn tối thiểu 199.000đ', code: 'LAZ25K', scope: 'platform_wide', kind: 'AMOUNT', value: 25000, min_spend: 199000}
   ]}
  ]
 };

 pairBestCouponsOnShelves(snapshot, {now: NOW});

 // Thử chèn 1 existing tip cũ vi phạm đơn 1,8 triệu để chắc chắn mergeActionableTips cũng lọc sạch!
 const toxicExistingTip = {
  id: 'tip:old:million',
  template: 'tip:voucher',
  variant: 0,
  values: {code: 'MILLION1M8', min: '1.800.000đ', discount: '1.101.000đ', platform: 'Shopee'},
  text: 'Đơn từ 1.800.000đ trên Shopee áp mã MILLION1M8 giảm 1.101.000đ.',
  sources: [{shelfId: 'vouchers-shopee', itemId: 'shopee:v-fship', label: 'shopee.vn', checkedAt: ckIso, goPath: vShRoute.goPath}],
  checkedAt: ckIso,
  expiresAt: expIso
 };

 const generated = buildActionableTips(snapshot, {links: routes, now: NOW, maxTips: 10});
 const tips = mergeActionableTips(generated, [toxicExistingTip], {snapshot, links: routes, now: NOW, maxTips: 10});

 assert.equal(tips.length, 10, `Phải sinh đủ 10 mẹo đa dạng, nhận ${tips.length}`);
 const headlines = new Set();
 let cachApMaCount = 0;

 for (const tip of tips) {
  assert.equal(honestyGate(tip, {snapshot, links: routes, now: NOW}), true, `Tip phải qua honestyGate: ${tip.id}`);
  assert.equal(['voucher', 'mon', 'combo'].includes(tip.cat), true);
  assert.equal(['Mẹo áp mã', 'Mẹo freeship', 'Mẹo chọn món', 'So giá thông minh', 'Combo vừa túi'].includes(tip.badge), true);

  // Không bao giờ chứa mã > 500K hay món > 1M hay Tủ lạnh
  const fullDump = JSON.stringify(tip);
  assert.equal(fullDump.includes('MILLION1M8'), false, 'Cấm mã đơn tiền triệu trong tips');
  assert.equal(fullDump.includes('OVER500K'), false, 'Cấm mã min_spend > 500.000đ trong tips');
  assert.equal(fullDump.includes('Tủ lạnh'), false, 'Cấm Tủ lạnh chục triệu trong tips');
  assert.equal(fullDump.includes('tip-item-8'), false, 'Cấm món 1.000.001đ trong tips');

  // Headline tự nhiên, <= 10 từ, không trùng nhau, không lặp "Cách áp mã"
  assert.equal(typeof tip.headline, 'string');
  const words = tip.headline.trim().split(/\s+/);
  assert.ok(words.length >= 3 && words.length <= 10, `Headline <= 10 từ: "${tip.headline}" (${words.length} từ)`);
  assert.equal(headlines.has(tip.headline.toLowerCase()), false, `Headline phải khác nhau: "${tip.headline}"`);
  headlines.add(tip.headline.toLowerCase());
  if (/^cách áp mã\b/iu.test(tip.headline)) cachApMaCount++;

  // 3 bước thực chiến riêng, từng bước qua copyGate + honestyGate + toneGate + viGate
  assert.ok(Array.isArray(tip.steps) && tip.steps.length === 3);
  for (const st of tip.steps) {
   assert.equal(copyGate(st), true, `Step vi phạm copyGate: ${st}`);
   assert.equal(honestyGate(st), true, `Step vi phạm honestyGate: ${st}`);
   assert.equal(toneGate(st), true, `Step vi phạm toneGate: ${st}`);
   assert.equal(viGate(st), true, `Step vi phạm viGate: ${st}`);
  }

  // Sources được làm giàu ảnh thật /assets/deals/...
  assert.ok(tip.sources.some(s => typeof s.image === 'string' && s.image.startsWith('/assets/deals/')), `Tip ${tip.id} cần có ảnh sản phẩm thật trong sources`);
 }
 assert.ok(cachApMaCount <= 1, `Không lặp kiểu "Cách áp mã...", đếm = ${cachApMaCount}`);
 assert.equal(new Set(tips.map(t => t.steps.join(' || '))).size, tips.length, 'Mỗi mẹo phải có 3 bước riêng biệt theo con số thật, không rập khuôn');
});

test('W4-4 [Dương + Âm + Biên]: Nối chéo ảnh thật Đà Nẵng (chặn AI/SVG), lịch chiếu rạp 23:30 tối muộn vẫn giữ suất 24h có nhãn ngày & giữ nguyên checkedAt gốc', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-w4-e2e-'));
 const outDir = join(root, 'stage');
 try {
  await mkdir(join(root, 'src'), {recursive: true});
  await mkdir(join(root, 'state/inbox/lazada-affiliate'), {recursive: true});
  await mkdir(join(root, 'state/out'), {recursive: true});
  await mkdir(join(root, 'state/cloud/results'), {recursive: true});
  await mkdir(join(root, 'state/cloud/images/danang'), {recursive: true});

  const honestDealCheckedAt = new Date(NOW - 5 * 3600000).toISOString();
  const honestBookCheckedAt = new Date(NOW - 7 * 3600000).toISOString();
  const expIso = new Date(NOW + 48 * 3600000).toISOString();

  const d1 = makeShelfDeal({id: 'tiki:tiki:1', title: 'Bình giữ nhiệt Lock&Lock 500ml', platform: 'tiki', priceVnd: 299000, checkedAt: honestDealCheckedAt, destUrl: 'https://tiki.vn/binh-p101.html?spid=101'});
  d1.item.image = 'https://salt.tikicdn.com/ts/product/binh1.jpg';
  const d2 = makeShelfDeal({id: 'cellphones:cps:1', title: 'Đèn LED Ulanzi VL49 RGB', platform: 'cellphones', priceVnd: 260000, checkedAt: honestDealCheckedAt, destUrl: 'https://cellphones.com.vn/den-ulanzi.html'});
  d2.item.image = 'https://cdn2.cellphones.com.vn/media/ulanzi1.png';
  const d3 = makeShelfDeal({id: 'shopee:sp:1', title: 'Chuột không dây Logitech M331', platform: 'shopee', priceVnd: 289000, checkedAt: honestDealCheckedAt, destUrl: 'https://shopee.vn/product/199282415/8881'});
  d3.item.image = 'https://cf.shopee.vn/file/mouse8881';
  d3.item.deal_tier = 'B';
  d3.item.sale_pct_declared = 25;
  d3.item.sale_source = 'Shopee';

  const bookRoute = makeRoute('tiki', 'https://tiki.vn/sach-ky-nang-p202.html?spid=202');

  // Tạo ảnh .webp thật >= 1024B cho quán cà phê Đà Nẵng và poster phim
  const webpBuf = Buffer.alloc(1350, 0x22);
  Buffer.from('RIFF', 'ascii').copy(webpBuf, 0);
  Buffer.from('WEBP', 'ascii').copy(webpBuf, 8);
  await writeFile(join(root, 'state/cloud/images/danang/a1b2c3d4e5.webp'), webpBuf);
  await writeFile(join(root, 'state/cloud/images/danang/f6e5d4c3b2.webp'), webpBuf);

  await writeFile(join(root, 'state/cloud/images/IMAGE_REGISTRY.json'), JSON.stringify({
   items: [
    {menu_id: 'menu:cong-caphe-bach-dang', file: 'state/cloud/images/danang/a1b2c3d4e5.webp', credit: 'Wikimedia Field', license: 'CC BY-SA 4.0', source_url: 'https://commons.wikimedia.org/wiki/File:CongCaphe.jpg'},
    // Âm: ảnh AI & ảnh SVG giả -> PHẢI BỊ CHẶN
    {menu_id: 'menu:quan-ai-gia', src: '/img/ai_generated_cafe.webp', credit: 'Bot', source_url: 'https://commons.wikimedia.org/'},
    {menu_id: 'menu:quan-svg-gia', src: '/img/fake-vector.svg', credit: 'Bot', source_url: 'https://commons.wikimedia.org/'}
   ]
  }));

  await writeFile(join(root, 'state/cloud/images/movie-poster-ledger.json'), JSON.stringify({
   records: [
    {source_image: 'https://metiz.vn/media/posters/moana2.jpg', file: 'state/cloud/images/danang/f6e5d4c3b2.webp', width: 320, height: 480, credit: 'Metiz Poster', source_url: 'https://metiz.vn/film/moana-2'}
   ]
  }));

  // Lịch chiếu lúc 23:30 tối ngày 2026-11-26 (giờ VN): hôm nay 2026-11-26 rỗng/đã qua, ngày mai 2026-11-27 có suất 10:30 và 19:15 (nằm trong 24h!)
  await writeFile(join(root, 'state/out/movie-showtimes.json'), JSON.stringify({
   cinemas: [
    {
     cinema_id: 'metiz-helio',
     name: 'Metiz Cinema Đà Nẵng',
     source_url: 'https://metiz.vn/lich-chieu',
     booking_url: 'https://metiz.vn/dat-ve',
     days: [
      {date: '2026-11-26', movies: []},
      {date: '2026-11-27', movies: [
       {title: 'Hành Trình Moana 2', rating: 'P', poster_url: 'https://metiz.vn/media/posters/moana2.jpg', slots: [
        {time: '10:30', room: 'Rạp 2', format: '2D Phụ đề'},
        {time: '19:15', room: 'Rạp 1', format: '2D Lồng tiếng'}
       ]}
      ]}
     ]
    }
   ]
  }));

  const snapshot = {
   schema: 'site-snapshot-v1',
   generatedAt: honestDealCheckedAt,
   fixtureOnly: false,
   danangMenu: [
    {
     id: 'menu:cong-caphe-bach-dang',
     name: 'Cộng Cà Phê Bạch Đằng',
     address: '96-98 Bạch Đằng, Hải Châu, Đà Nẵng',
     place_type: 'Quán cà phê',
     shelf: 'danang-coffee',
     source_url: 'https://congcaphe.com/',
     verified: true,
     observed_at: honestDealCheckedAt,
     expires_at: expIso,
     open_label: '07:00 - 23:30',
     price_range: {min_vnd: 35000, max_vnd: 65000, unit: 'cup', source_url: 'https://congcaphe.com/', observedAt: honestDealCheckedAt},
     attributes: [{key: 'wifi', label: 'Wi-Fi ổn định', source_url: 'https://congcaphe.com/', observedAt: honestDealCheckedAt}]
    },
    {
     id: 'menu:quan-ai-gia',
     name: 'Quán Thử Chặn Ảnh AI',
     address: '12 Trần Phú, Đà Nẵng',
     place_type: 'Quán ăn',
     shelf: 'danang-places',
     source_url: 'https://www.openstreetmap.org/',
     verified: true,
     image: {src: '/img/midjourney_fake.webp', width: 480, height: 320, credit: 'AI', license: 'CC', source_url: 'https://www.openstreetmap.org/'},
     observed_at: honestDealCheckedAt,
     expires_at: expIso
    }
   ],
   copy: {generatedAt: honestDealCheckedAt, tips: [], blockLeads: {}, hero: 'Chọn đáng tiền', leads: {}, cards: {}, states: {}, buttons: {open: 'Mở', save: 'Lưu', copy: 'Chép', retry: 'Thử lại', conditions: 'Điều kiện'}, tones: {neutral: {common: true}, warm: {common: true}, concise: {common: true}}},
   shelves: [
    {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: [d1.item, d2.item, d3.item]},
    {id: 'books', title: 'Sách', status: 'READY', emptyReason: null, items: [
     {id: 'tiki:book-202', rank: 1, title: 'Sách Kỹ Năng Quản Lý Thời Gian', platform: 'tiki', image: 'https://salt.tikicdn.com/ts/product/book202.jpg', source: {label: 'tiki.vn', checkedAt: honestBookCheckedAt, goPath: bookRoute.goPath}, expiresAt: expIso, reason: 'Sách hữu ích', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: bookRoute.goPath, priceVnd: 115000, terms: null, code: null}
    ]},
    {id: 'danang-coffee', title: 'Cà phê Đà Nẵng', status: 'READY', emptyReason: null, items: [
     {id: 'dn-cf:1', rank: 1, title: 'Cộng Cà Phê Bạch Đằng', platform: 'local', image: null, source: {label: 'congcaphe.com', checkedAt: honestDealCheckedAt, goPath: null}, expiresAt: expIso, status: 'NEEDS_AFFILIATE', statusReason: 'LOCAL_VENUE', goPath: null, priceVnd: null, terms: null, code: null}
    ]},
    {id: 'danang-places', title: 'Địa điểm Đà Nẵng', status: 'READY', emptyReason: null, items: [
     {id: 'dn-pl:1', rank: 1, title: 'Quán Thử Chặn Ảnh AI', platform: 'local', image: '/img/fake-icon.svg', source: {label: 'openstreetmap.org', checkedAt: honestDealCheckedAt, goPath: null}, expiresAt: expIso, status: 'NEEDS_AFFILIATE', statusReason: 'LOCAL_VENUE', goPath: null, priceVnd: null, terms: null, code: null}
    ]},
    {id: 'danang-cinemas', title: 'Phim và rạp', status: 'READY', emptyReason: null, items: [
     {id: 'dn-cin:metiz', rank: 1, title: 'Metiz Cinema Đà Nẵng', platform: 'local', booking_url: 'https://metiz.vn/dat-ve', image: null, source: {label: 'metiz.vn', checkedAt: honestDealCheckedAt, goPath: null}, expiresAt: expIso, status: 'NEEDS_AFFILIATE', statusReason: 'CINEMA_SCHEDULE', goPath: null, priceVnd: null, terms: null, code: null}
    ]}
   ]
  };

  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(snapshot));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([d1.route, d2.route, d3.route, bookRoute]));
  await writeFile(join(root, 'state/inbox/lazada-affiliate/lazada-portal-offers-2026-11-26.json'), JSON.stringify({offers: []}));
  await writeFile(join(root, 'state/out/tiktok-watch.json'), JSON.stringify({records: []}));
  await writeFile(join(root, 'state/cloud/results/deal-tiki-gates.json'), JSON.stringify({acceptedRecords: [], snapshotLinks: []}));
  await writeFile(join(root, 'state/cloud/results/deal-cellphones-gates.json'), JSON.stringify({acceptedRecords: [], snapshotLinks: []}));
  await writeFile(join(root, 'state/out/shopee-history-candidates.json'), JSON.stringify({records: []}));

  const png = makePngBytes();
  const mockFetch = async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}});
  const summary = await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl: mockFetch});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);

  // 1. Giữ nguyên checkedAt trung thực từ nguồn trên deals & books (không giả giờ kiểm thành generatedAt!)
  for (const deal of bundle.snapshot.shelves.find(s => s.id === 'deals').items) {
   assert.equal(deal.source.checkedAt, honestDealCheckedAt, 'checkedAt trên kệ deals phải giữ nguyên giờ kiểm thật của nguồn');
  }
  const exportedBook = bundle.snapshot.shelves.find(s => s.id === 'books').items[0];
  assert.equal(exportedBook.source.checkedAt, honestBookCheckedAt, 'checkedAt trên kệ books phải giữ nguyên giờ kiểm thật của nguồn');

  // 2. Nối chéo ảnh thật sang danangMenu & danang-coffee + chặn sạch ảnh AI/SVG giả
  const congMenu = bundle.snapshot.danangMenu.find(m => m.id === 'menu:cong-caphe-bach-dang');
  assert.equal(congMenu.image?.src, '/img/a1b2c3d4e5.webp');
  const congShelf = bundle.snapshot.shelves.find(s => s.id === 'danang-coffee').items[0];
  assert.equal(congShelf.image, '/img/a1b2c3d4e5.webp');
  assert.equal(congShelf.attributes?.[0]?.key, 'wifi');

  const fakeMenu = bundle.snapshot.danangMenu.find(m => m.id === 'menu:quan-ai-gia');
  assert.equal(fakeMenu.image, undefined, 'Ảnh AI trong danangMenu phải bị gỡ sạch');
  const fakePlace = bundle.snapshot.shelves.find(s => s.id === 'danang-places').items[0];
  assert.equal(fakePlace.image, null, 'Ảnh SVG giả trên kệ Đà Nẵng phải bị gỡ sạch');

  // 3. Lịch chiếu rạp lúc 23:30 tối muộn vẫn có suất chiếu 24h tới kèm nhãn ngày rõ ràng (không rỗng 0 suất)
  const metizShowtimes = bundle.snapshot.movieShowtimes[0];
  assert.ok(metizShowtimes.days.length >= 1, 'Không được giữ ngày rỗng movies:[] ở đầu');
  assert.equal(metizShowtimes.days[0].date, '2026-11-27');
  assert.match(metizShowtimes.days[0].date_label, /Ngày mai \(27\/11\)/);

  const cinemaItems = bundle.snapshot.shelves.find(s => s.id === 'danang-cinemas').items;
  assert.ok(cinemaItems.length >= 2, 'Phải có cả rạp và thẻ phim đang chiếu');
  assert.ok(cinemaItems[0].showtimes.length >= 2, 'Lúc 23:30 tối khách mở rạp vẫn phải thấy các suất 24h tới, không bị 0 suất');
  assert.match(cinemaItems[0].showtimes[0].dateLabel, /Ngày mai \(27\/11\)/);
  assert.ok(cinemaItems[0].nextShowtimes.length >= 2);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
