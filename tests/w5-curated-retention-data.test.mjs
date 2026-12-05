import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 PUBLISHER_ID,
 balanceDealsShelf,
 buildBasketFillerAndStackAdvisor,
 buildCuratedAssistantCombos,
 buildHeroDeck,
 exportStudioBundle,
 inferDanangDistrict,
 isExcludedJunkSku,
 makeVerifiedRoute,
 sortVoucherHubVouchers,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';
import {
 isBulkyAppliance,
 isHeroBook,
 isMassAppealItem,
 isNicheAccessory,
 pickHeroIndex,
 promoteHero
} from '../lib/hero-pick.mjs';
import {buildActionableTips, inferSwipeGroup, mergeActionableTips} from '../lib/tip-generator-v2.mjs';

const NOW = Date.parse('2026-11-26T10:00:00.000Z');
const HOUR_MS = 3600000;
const VALID_DISTRICTS = new Set(['Hải Châu', 'Sơn Trà', 'Thanh Khê', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ']);

const CAMPAIGNS = Object.freeze({
 tiki: '4348614231480407268',
 cellphones: '6259155740535091857',
 shopee: '4751584435713464237',
 lazada: '5087153089503673507',
 tiktokshop: '6648523843406889655'
});

function makePngBytes(size = 1450) {
 const buf = Buffer.alloc(size, 0x4D);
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
  platform
 };
}

function makeDeal({
 id,
 title,
 platform,
 priceVnd,
 priceOriginal = Math.round(priceVnd * 1.4),
 category = null,
 shopId = null,
 dealTier = 'A',
 salePctDeclared = null,
 checkedAt = new Date(NOW - 2 * HOUR_MS).toISOString(),
 expiresAt = new Date(NOW + 48 * HOUR_MS).toISOString()
}) {
 const domain = {
  shopee: 'shopee.vn',
  lazada: 'lazada.vn',
  tiki: 'tiki.vn',
  cellphones: 'cellphones.com.vn',
  tiktokshop: 'tiktok.com'
 }[platform];
 const destUrl = platform === 'shopee'
  ? `https://shopee.vn/product/${shopId || '199282415'}/${Math.abs(priceVnd) + id.length}`
  : platform === 'tiki'
   ? `https://tiki.vn/sp-${id.replace(/[^a-z0-9]/gi, '')}-p${Math.abs(priceVnd)}.html?spid=101`
   : platform === 'cellphones'
    ? `https://cellphones.com.vn/sp-${id.replace(/[^a-z0-9]/gi, '')}.html`
    : platform === 'tiktokshop'
     ? `https://shop.tiktok.com/view/product/${1737592430146389500n + BigInt(id.length)}`
     : `https://www.lazada.vn/products/sp-${id.replace(/[^a-z0-9]/gi, '')}-i${Math.abs(priceVnd)}-s1.html`;
 const route = makeRoute(platform, destUrl);
 const localImg = `/assets/deals/${id.replace(/[^a-z0-9]/gi, '_')}.png`;
 return {
  route,
  destUrl,
  item: {
   id,
   rank: 1,
   title,
   platform,
   ...(category ? {category} : {}),
   ...(shopId ? {shop_id: String(shopId)} : {}),
   image: localImg,
   media: {
    ratio: '1:1', width: 480, height: 480, fit: 'contain', padding: 0.08,
    background: '#FFFFFF', src: localImg, srcset: '',
    sizes: '240px', placeholderColor: '#FFFFFF', focal: {x: 0.5, y: 0.5},
    fallback: {type: 'initial', text: 'D', background: '#F5F5F7', color: '#1D1D1F', platform, excludeFromImageRow: false, active: false}
   },
   source: {label: domain, checkedAt, goPath: route.goPath},
   expiresAt,
   refresh_by: expiresAt,
   reason: dealTier === 'B' ? `Giảm ${salePctDeclared || 30}% theo sàn` : 'Giá giảm trực tiếp tại sàn',
   status: 'AVAILABLE',
   statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: route.goPath,
   priceVnd,
   ...(dealTier === 'B'
    ? {deal_tier: 'B', sale_pct_declared: salePctDeclared || 30, sale_source: platform === 'lazada' ? 'Lazada' : 'Shopee', evidence_level: 'none', evidence_label: `Giảm ${salePctDeclared || 30}% theo sàn`}
    : {price_original: priceOriginal, saving_vnd: priceOriginal - priceVnd, deal_tier: 'A', evidence_level: 'original', evidence_label: 'Giảm so với mức niêm yết'}),
   terms: null,
   code: null
  }
 };
}

test('W5-1 [Dương + Âm + Biên]: isExcludedJunkSku chặn sạch SKU rác, Hero đại chúng thắng phụ kiện ngách PGYTECH/Apexel/Remote, buildHeroDeck đủ 4 gu không trùng', () => {
 const junkTitles = [
  'Đai phối tinh heo - Dụng cụ hỗ trợ thụ tinh lợn loại 1',
  'Kim tiêm thú y gia súc tự động',
  'Dây buộc cành - Phụ kiện Dùng Cho Kìm Buộc Cành tự động',
  'Thuốc trừ sâu sinh học vườn cây',
  'Thẻ cảm ơn quý khách',
  'Link thanh toán đơn live tối nay',
  'BẢN VẼ VƯƠNG MIỆN MISS UNIVERSE 2024 (3 BẢN)',
  'BẢN VẼ VƯƠNG MIỆN MISS COSMO VIETNAM (3 BẢN)',
  'BẢN VẼ VƯƠNG MIỆN MGI ALL STARS 1ST (3 BẢN)',
  'Phụ Gia Súc Béc Dầu - Senfineco Jetcleaner Diesel Engine 9985',
  '[Hot] Bộ Ốc WAVE ALPHA CỰC ĐẸP FULL 98% Xi Mạ Nhật Bản',
  'Khuôn silicon Hoa sen cạn bông 9cm làm hoa đậu bánh trung thu',
  'Hộp 4 bánh trung thu thập cẩm'
 ];
 for (const junk of junkTitles) {
  assert.equal(isExcludedJunkSku(junk), true, `Phải chặn SKU rác: ${junk}`);
  assert.equal(isExcludedJunkSku(junk.normalize('NFD')), true, `Phải chặn cả dạng NFD: ${junk}`);
  assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: junk}, 'deals'), null);
 }

 const cleanTitles = [
  'Đèn bàn học LED chống cận Rạng Đông cảm ứng',
  'Bình giữ nhiệt Lock&Lock Name Tumbler 500ml inox 304',
  'COMBO 1 Bigsize Nước tẩy trang Sen 500ml + Nước tẩy trang bí đao Cocoon 500ml',
  'Lăn khử mùi X-Men For Boss Intense 70ml',
  'Bộ cây lau nhà tự vắt Lock&Lock ETM471',
  'Chuột không dây Logitech M331 giảm ồn văn phòng'
 ];
 for (const clean of cleanTitles) {
  assert.equal(isExcludedJunkSku(clean), false, `Không được chặn nhầm món đại chúng: ${clean}`);
  assert.equal(isMassAppealItem(clean), true, `Phải nhận diện món đại chúng: ${clean}`);
 }

 // Hạ bậc phụ kiện ngách máy ảnh / ống kính / đèn trợ sáng quay chụp từ tính / remote thay thế dưới món đại chúng bậc A và bậc B (Wave 8)
 const pgytech = makeDeal({id: 'cellphones:pgy', title: 'Dây đeo cổ tay máy ảnh PGYTECH Slim-Xanh Olive', platform: 'cellphones', priceVnd: 495000, priceOriginal: 680000, category: 'Phụ kiện'}).item;
 const apexel = makeDeal({id: 'cellphones:apexel', title: 'Ống kính camera điện thoại di động Apexel MS002BK', platform: 'cellphones', priceVnd: 590000, priceOriginal: 750000, category: 'Phụ kiện'}).item;
 const remote = makeDeal({id: 'shopee:remote', title: 'Remote Điều khiển thay thế tương thích cho tivi Toshiba CT-95024', platform: 'shopee', priceVnd: 500000, dealTier: 'B', salePctDeclared: 50, category: 'Phụ kiện'}).item;
 const ulanzi = makeDeal({id: 'cellphones:ulanzi-m10', title: 'Đèn LED trợ sáng từ tính uốn dẻo Ulanzi M10', platform: 'cellphones', priceVnd: 260000, priceOriginal: 350000, category: 'Phụ kiện'}).item;
 const deskLamp = makeDeal({id: 'cellphones:desk-led', title: 'Đèn bàn học LED chống cận Rạng Đông cảm ứng', platform: 'cellphones', priceVnd: 260000, priceOriginal: 350000, category: 'Phụ kiện'}).item;
 const cocoonTierB = makeDeal({id: 'lazada:cocoon', title: 'COMBO Nước tẩy trang bí đao Cocoon 500ml', platform: 'lazada', priceVnd: 343000, dealTier: 'B', salePctDeclared: 44, category: 'Làm đẹp'}).item;
 const xmenStudent = makeDeal({id: 'lazada:xmen', title: 'Lăn khử mùi X-Men For Boss 70ml', platform: 'lazada', priceVnd: 79000, dealTier: 'B', salePctDeclared: 38, category: 'Làm đẹp'}).item;
 const tumbler = makeDeal({id: 'tiki:tumbler', title: 'Bình giữ nhiệt Lock&Lock 500ml inox 304', platform: 'tiki', priceVnd: 371780, priceOriginal: 641000, category: 'Gia dụng'}).item;
 const book = makeDeal({id: 'tiki:book-toeic', title: 'Sách Hacker TOEIC Start Reading', platform: 'tiki', priceVnd: 122000, priceOriginal: 220000, category: 'Sách'}).item;
 const fridge = makeDeal({id: 'cellphones:fridge', title: 'Tủ lạnh LG Side By Side 519 lít', platform: 'cellphones', priceVnd: 12190000, priceOriginal: 20590000, category: 'Gia dụng'}).item;
 const junkDeal = makeDeal({id: 'tiktokshop:junk-pig', title: 'Đai phối tinh heo - thụ tinh lợn', platform: 'tiktokshop', priceVnd: 94000, priceOriginal: 180000}).item;

 assert.equal(isNicheAccessory(pgytech), true);
 assert.equal(isNicheAccessory(apexel), true);
 assert.equal(isNicheAccessory(remote), true);
 assert.equal(isNicheAccessory(ulanzi), true);
 assert.equal(isMassAppealItem(ulanzi), false);
 assert.equal(isNicheAccessory(deskLamp), false);
 assert.equal(isMassAppealItem(deskLamp), true);

 // Đèn bàn học LED chống cận (bậc A, bớt 90K) phải thắng PGYTECH (bớt 185K) và phụ kiện quay chụp Ulanzi M10
 assert.equal(promoteHero([junkDeal, pgytech, apexel, remote, ulanzi, deskLamp]).items[0].id, 'cellphones:desk-led');
 // Món đại chúng bậc B (Cocoon) cũng phải thắng PGYTECH
 assert.equal(pickHeroIndex([pgytech, remote, cocoonTierB]), 2);

 const balanced = balanceDealsShelf([junkDeal, pgytech, apexel, remote, ulanzi, deskLamp, cocoonTierB, xmenStudent, tumbler, book, fridge]);
 assert.equal(balanced.some(d => d.id === 'tiktokshop:junk-pig'), false, 'balanceDealsShelf phải loại sạch SKU rác');
 assert.notEqual(balanced[0].id, 'cellphones:pgy', 'Hero #1 không được chọn dây đeo máy ảnh PGYTECH');

 const deck = buildHeroDeck(balanced, [junkDeal]);
 assert.equal(deck.length, 4);
 assert.deepEqual(deck.map(c => [c.key, c.label]), [
  ['top', 'Đáng chốt nhất'],
  ['tech', 'Bàn làm việc & Tech'],
  ['care', 'Nhà cửa & Cá nhân'],
  ['student', 'Dưới 100K']
 ]);
 const deckIds = new Set(deck.map(c => c.itemId));
 assert.equal(deckIds.size, 4, '4 gu trong heroDeck không được trùng itemId');
 for (const card of deck) {
  assert.ok(card.image.startsWith('/assets/deals/'));
  assert.match(card.goPath, /^\/go\/snapshot-[0-9a-f]{24}$/);
  assert.equal(isHeroBook(card), false);
  assert.equal(isBulkyAppliance(card), false);
  assert.equal(isExcludedJunkSku(card), false);
 }
 assert.equal(deck.find(c => c.key === 'tech').itemId, 'cellphones:desk-led');
 assert.ok(deck.find(c => c.key === 'student').priceVnd <= 100000);
});

test('W5-2 [Dương + Âm + Biên]: basketFiller & stackAdvisor hồi sinh từ deal thật + mã thật cùng sàn, kiểm chặt biên 30K..490K & gap 5K..150K', () => {
 const spBase1 = makeDeal({id: 'shopee:d-85k', title: 'Sổ tay bìa cứng kẻ ngang A5', platform: 'shopee', priceVnd: 85000, shopId: '199282415'});
 const spBase2 = makeDeal({id: 'shopee:d-220k', title: 'Đèn bàn học LED chống cận', platform: 'shopee', priceVnd: 220000, shopId: '199282415'});
 const spBoundLow = makeDeal({id: 'shopee:d-29999', title: 'Bút bi nước dưới biên 30K', platform: 'shopee', priceVnd: 29999, shopId: '199282415'});
 const spBoundExact30 = makeDeal({id: 'shopee:d-30000', title: 'Hộp bút vải đúng biên 30K', platform: 'shopee', priceVnd: 30000, shopId: '199282415'});
 const spBoundExact490 = makeDeal({id: 'shopee:d-490000', title: 'Bàn phím không dây đúng biên 490K', platform: 'shopee', priceVnd: 490000, shopId: '199282415'});
 const spBoundHigh = makeDeal({id: 'shopee:d-490001', title: 'Tai nghe vượt biên 490K', platform: 'shopee', priceVnd: 490001, shopId: '199282415'});
 const spFiller20 = makeDeal({id: 'shopee:f-20k', title: 'Cáp sạc ngắn 20K', platform: 'shopee', priceVnd: 20000, shopId: '199282415'});
 const spFiller75 = makeDeal({id: 'shopee:f-75k', title: 'Túi chống sốc 75K', platform: 'shopee', priceVnd: 75000, shopId: '199282415'});
 const spJunkFiller = makeDeal({id: 'shopee:f-junk', title: 'Thẻ cảm ơn quý khách', platform: 'shopee', priceVnd: 16000, shopId: '199282415'});

 const vRoute = makeRoute('shopee', 'https://shopee.vn/search?promotionId=701');
 const ckIso = new Date(NOW - HOUR_MS).toISOString();
 const expIso = new Date(NOW + 36 * HOUR_MS).toISOString();
 const pastIso = new Date(NOW - 60000).toISOString();

 const allDeals = [spBase1, spBase2, spBoundLow, spBoundExact30, spBoundExact490, spBoundHigh, spFiller20, spFiller75, spJunkFiller];
 const routeSet = new Set([...allDeals.map(x => x.route.goPath), vRoute.goPath]);

 const snapshot = {
  schema: 'site-snapshot-v1',
  generatedAt: new Date(NOW).toISOString(),
  fixtureOnly: false,
  voucherHub: {
   vouchers: [
    {voucher_id: 'shopee:v100', code: 'SP100K15', platform: 'shopee', scope: 'platform_wide', min_spend: 100000, new_user_only: false, kind: 'AMOUNT', value: 15000, savingVnd: 15000, checked_at: ckIso, expires_at: expIso, goPath: vRoute.goPath, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vRoute.goPath}},
    {voucher_id: 'shopee:v300', code: 'SP300K45', platform: 'shopee', scope: 'shop', shop_id: '199282415', min_spend: 290000, new_user_only: false, kind: 'AMOUNT', value: 45000, savingVnd: 45000, checked_at: ckIso, expires_at: expIso, goPath: vRoute.goPath, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vRoute.goPath}},
    {voucher_id: 'shopee:v500', code: 'SP500K80', platform: 'shopee', scope: 'platform_wide', min_spend: 500000, new_user_only: false, kind: 'AMOUNT', value: 80000, savingVnd: 80000, checked_at: ckIso, expires_at: expIso, goPath: vRoute.goPath, source: {label: 'shopee.vn', checkedAt: ckIso, goPath: vRoute.goPath}},
    // Âm: mã khách mới & mã hết hạn không được lọt vào basketFiller hay stackAdvisor
    {voucher_id: 'shopee:v-new', code: 'NEW99K', platform: 'shopee', scope: 'platform_wide', min_spend: 100000, new_user_only: true, kind: 'AMOUNT', value: 90000, savingVnd: 90000, checked_at: ckIso, expires_at: expIso, goPath: vRoute.goPath},
    {voucher_id: 'shopee:v-exp', code: 'EXP99K', platform: 'shopee', scope: 'platform_wide', min_spend: 100000, new_user_only: false, kind: 'AMOUNT', value: 95000, savingVnd: 95000, checked_at: ckIso, expires_at: pastIso, goPath: vRoute.goPath}
   ]
  },
  shelves: [
   {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: allDeals.map(x => x.item)}
  ]
 };

 const {basketFiller, stackAdvisor} = buildBasketFillerAndStackAdvisor(snapshot, {routeSet, now: NOW});

 // Kiểm tra biên giá 30.000đ .. 490.000đ
 assert.equal(basketFiller['shopee:d-29999'], undefined, 'Món 29.999đ dưới biên 30K không sinh basketFiller');
 assert.equal(basketFiller['shopee:d-490001'], undefined, 'Món 490.001đ vượt biên 490K không sinh basketFiller');
 assert.ok(basketFiller['shopee:d-30000'], 'Món đúng biên 30.000đ phải ghép được đệm giỏ');
 assert.ok(basketFiller['shopee:d-490000'], 'Món đúng biên 490.000đ (gap 10K tới 500K) phải ghép được đệm giỏ');

 // Kiểm tra cấu trúc chuẩn basketFiller & không lọt SKU rác làm filler
 const bf85 = basketFiller['shopee:d-85k'];
 assert.equal(bf85.targetMinSpend, 100000);
 assert.equal(bf85.gapVnd, 15000);
 assert.equal(bf85.couponCode, 'SP100K15');
 assert.equal(bf85.couponOffVnd, 15000);
 assert.equal(bf85.fillers[0].id, 'shopee:f-20k', 'Phải chọn filler sạch 20K thay vì Thẻ cảm ơn rác 16K');

 for (const entry of Object.values(basketFiller)) {
  assert.ok(entry && typeof entry === 'object');
  assert.ok(entry.gapVnd >= 5000 && entry.gapVnd <= 150000);
  assert.ok(entry.couponOffVnd > 0);
  assert.notEqual(entry.couponCode, 'NEW99K');
  assert.notEqual(entry.couponCode, 'EXP99K');
  const sumFillers = entry.fillers.reduce((s, f) => s + f.priceVnd, 0);
  assert.ok(sumFillers >= entry.gapVnd);
  for (const f of entry.fillers) {
   assert.equal(isExcludedJunkSku(f), false);
   assert.ok(f.priceVnd >= 15000 && f.priceVnd <= 120000);
   assert.ok(f.image.startsWith('/assets/deals/'));
   assert.ok(routeSet.has(f.goPath));
  }
 }

 // Kiểm tra stackAdvisor đủ 3 mức giỏ [100000, 300000, 500000] với found: true
 assert.deepEqual(stackAdvisor.map(s => s.basket), [100000, 300000, 500000]);
 assert.deepEqual(stackAdvisor.map(s => [s.found, s.couponCode, s.discountVnd, s.payableVnd]), [
  [true, 'SP100K15', 15000, 85000],
  [true, 'SP300K45', 45000, 255000],
  [true, 'SP500K80', 80000, 420000]
 ]);
 for (const row of stackAdvisor) {
  assert.ok(row.sampleItems.length >= 1 && row.sampleItems.length <= 3);
  for (const si of row.sampleItems) {
   assert.ok(si.priceVnd <= row.basket);
   assert.equal(isExcludedJunkSku(si), false);
   assert.ok(si.image.startsWith('/assets/deals/'));
   assert.ok(routeSet.has(si.goPath));
  }
 }
});

test('W5-3 [Dương + Biên]: Suy luận 6 quận Đà Nẵng chuẩn, danangLiveContext & assistantCombos TTL 48h đủ 5 bữa + 3 mức ngân sách, sắp xếp voucherHub ưu tiên', async () => {
 const streetCases = [
  [{name: 'Mì Quảng Đậm Vị', address: '45 Hải Phòng, Đà Nẵng'}, 'Hải Châu'],
  [{name: 'Wonderlust', address: '96 Trần Phú, Đà Nẵng'}, 'Hải Châu'],
  [{name: 'Cộng Cà Phê', address: '98 Bạch Đằng, Đà Nẵng'}, 'Hải Châu'],
  [{name: 'Phê La', address: '35 Nguyễn Văn Linh, Đà Nẵng'}, 'Hải Châu'],
  [{name: 'Mì Quảng Cô Sáu', address: '397 Trần Hưng Đạo, Đà Nẵng'}, 'Sơn Trà'],
  [{name: 'Hải sản Biển', address: '120 Võ Nguyên Giáp, Đà Nẵng'}, 'Sơn Trà'],
  [{name: 'Cơm gà Tài Ký', address: '478A2 Điện Biên Phủ, Đà Nẵng'}, 'Thanh Khê'],
  [{name: 'Cơm hến Pasteur', address: '93 Lê Độ, Đà Nẵng'}, 'Thanh Khê'],
  [{name: 'Bánh xèo Cô Mười', address: '23 Châu Thị Vĩnh Tế, Đà Nẵng'}, 'Ngũ Hành Sơn'],
  [{name: 'Lẩu Ly Wind', address: '49 Phan Tứ, Đà Nẵng'}, 'Ngũ Hành Sơn'],
  [{name: 'Highlands Coffee', address: '486 Tôn Đức Thắng, Đà Nẵng'}, 'Liên Chiểu'],
  [{name: 'Quán Sinh Viên', address: '54 Nguyễn Lương Bằng, Đà Nẵng'}, 'Liên Chiểu'],
  [{name: 'The Coffee House', address: '01 Cách Mạng Tháng Tám, Đà Nẵng'}, 'Cẩm Lệ'],
  [{name: 'Mì Quảng Cẩm Lệ', address: '88 Ông Ích Đường, Đà Nẵng'}, 'Cẩm Lệ']
 ];
 for (const [entry, expected] of streetCases) {
  assert.equal(inferDanangDistrict(entry), expected, `Địa chỉ "${entry.address}" phải suy ra quận ${expected}`);
 }

 // Kiểm tra sắp xếp voucherHub.vouchers: platform_wide -> freeship -> shop có hàng trong kho -> shop chính hãng -> shop thời trang lạ
 const unsortedVouchers = [
  {code: 'FASHION1', scope: 'shop', shop_id: '9991', shop_name: 'Đầm Váy Thời Trang Lạ', min_spend: 100000, savingVnd: 50000},
  {code: 'AUTOCARE1', scope: 'shop', shop_id: '9992', shop_name: 'SGCB Autocare', min_spend: 0, savingVnd: 10000},
  {code: 'OFFICIAL1', scope: 'shop', shop_id: '8881', shop_name: 'Baseus Official Store', min_spend: 150000, savingVnd: 25000},
  {code: 'INVENTORY1', scope: 'shop', shop_id: '199282415', shop_name: 'Lá Tre Shop', min_spend: 120000, savingVnd: 5000},
  {code: 'FSHIP99', scope: 'shop', shop_id: '7771', freeshipHighlight: true, kind: 'FREESHIP', min_spend: 99000, savingVnd: 25000},
  {code: 'PLAT30K', scope: 'platform_wide', min_spend: 199000, savingVnd: 30000}
 ];
 const sorted = sortVoucherHubVouchers(unsortedVouchers, new Set(['199282415']));
 assert.deepEqual(sorted.map(v => v.code), ['PLAT30K', 'FSHIP99', 'INVENTORY1', 'OFFICIAL1', 'FASHION1', 'AUTOCARE1']);

 // Kiểm tra buildCuratedAssistantCombos: TTL 48h + đủ 5 bữa (sang, trua, chieu, toi, khuya) + 3 ngân sách (100K, 300K, 500K)
 const d1 = makeDeal({id: 'shopee:item-79k', title: 'Lăn khử mùi 70ml', platform: 'shopee', priceVnd: 79000, shopId: '199282415'});
 const d2 = makeDeal({id: 'tiki:item-260k', title: 'Đèn bàn LED học bài', platform: 'tiki', priceVnd: 260000, shopId: 'tiki-trading'});
 d1.item.best_coupon = {voucher_id: 'shopee:v1', code: 'SP10K', discount_vnd: 10000, source: {goPath: d1.route.goPath}};
 d1.item.price_after_coupon = 69000;
 d2.item.best_coupon = {voucher_id: 'tiki:v2', code: 'TK30K', discount_vnd: 30000, source: {goPath: d2.route.goPath}};
 d2.item.price_after_coupon = 230000;

 const genIso = new Date(NOW).toISOString();
 const snap = {
  generatedAt: genIso,
  danangMenu: [
   {id: 'menu:mq-1', source_url: 'https://example.vn/mq-1', name: 'Mì Quảng Bà Mua', address: '19 Trần Bình Trọng, Đà Nẵng', district: 'Hải Châu', place_type: 'Quán ăn', shelf: 'danang-places', tags: ['bua_sang', 'bua_trua', 'bua_toi'], open_label: '06:30 - 21:30', price_range: {min_vnd: 25000, max_vnd: 45000}},
   {id: 'menu:bcc-2', source_url: 'https://example.vn/bcc-2', name: 'Bún chả cá Bà Lữ', address: '319 Hùng Vương, Đà Nẵng', district: 'Thanh Khê', place_type: 'Quán ăn', shelf: 'danang-places', tags: ['bua_sang', 'bua_trua', 'bua_toi', 'an_khuya'], open_label: '07:00 - 23:00', price_range: {min_vnd: 20000, max_vnd: 35000}},
   {id: 'menu:cf-1', source_url: 'https://example.vn/cf-1', name: 'Cộng Cà Phê Bạch Đằng', address: '98 Bạch Đằng, Đà Nẵng', district: 'Hải Châu', place_type: 'Quán cà phê', shelf: 'danang-coffee', tags: [], open_label: '07:00 - 23:30', price_range: {min_vnd: 35000, max_vnd: 65000}}
  ],
  shelves: [
   {id: 'deals', status: 'READY', emptyReason: null, items: [d1.item, d2.item]}
  ]
 };
 const combos = buildCuratedAssistantCombos(snap, {
  routeSet: new Set([d1.route.goPath, d2.route.goPath]),
  now: NOW,
  generatedAt: genIso
 });
 assert.equal(Date.parse(combos.expiresAt) - Date.parse(genIso), 48 * HOUR_MS);
 for (const slot of ['sang', 'trua', 'chieu', 'toi', 'khuya']) {
  assert.equal(combos.meals[slot]?.status, 'READY', `Meals.${slot} phải READY`);
  assert.ok(combos.meals[slot].answer?.primary?.name);
  assert.ok(VALID_DISTRICTS.has(combos.meals[slot].answer.primary.district));
 }
 assert.equal(combos.meals.sang.answer.primary.place_type, 'Quán ăn');
 assert.equal(combos.meals.chieu.answer.primary.place_type, 'Quán cà phê');
 for (const bKey of ['100000', '300000', '500000']) {
  assert.equal(combos.budgets[bKey]?.status, 'READY', `Budgets[${bKey}] phải READY`);
  assert.ok(combos.budgets[bKey].answer.finalPriceVnd <= Number(bKey));
 }
});

test('W5-4 [E2E Tích hợp + Đột biến]: exportStudioBundle lọc sạch 0 SKU rác, đủ 5 sàn vượt ngưỡng M1/M2, gắn quận Đà Nẵng >=90%, TTL 48h & chặn đột biến', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-w5-e2e-'));
 const outDir = join(root, 'stage');
 try {
  await mkdir(join(root, 'src'), {recursive: true});
  await mkdir(join(root, 'state/inbox/lazada-affiliate'), {recursive: true});
  await mkdir(join(root, 'state/out'), {recursive: true});
  await mkdir(join(root, 'state/cloud/results'), {recursive: true});
  await mkdir(join(root, 'state/raw-feed-samples'), {recursive: true});

  const ckIso = new Date(NOW - 2 * HOUR_MS).toISOString();
  const expIso = new Date(NOW + 48 * HOUR_MS).toISOString();

  // Tạo đủ 5 sàn vượt ngưỡng (Shopee >= 12, TikTok >= 12, Lazada >= 8, Tiki >= 8, CellphoneS >= 10) với các SKU đại chúng tách biệt để không bị gộp biến thể cùng shop (Wave 7) + cố tình tiêm SKU rác vào mọi nguồn!
  const shopeeTitles = [
   'Bình giữ nhiệt inox 500ml tiện mang đi học',
   'Sổ tay bìa cứng kẻ ngang A5 dày 200 trang',
   'Hộp bút vải canvas hai ngăn gọn nhẹ',
   'Bút gel mực đen ngòi 0.5mm viết êm',
   'Tập giấy ghi chú màu pastel dính chắc',
   'Kẹp tài liệu văn phòng thép không gỉ',
   'Túi đựng thẻ sinh viên dây đeo mềm',
   'Khăn mặt sợi tre thấm hút nhanh 30x50cm',
   'Cọ vệ sinh bàn phím tai nghe đa năng',
   'Chuột không dây Logitech giảm ồn văn phòng',
   'Giá đỡ laptop nhôm gấp gọn tản nhiệt',
   'Túi chống sốc laptop 14 inch chống thấm',
   'Bàn phím không dây nhỏ gọn kết nối bluetooth',
   'Đế tản nhiệt laptop hai quạt êm ái'
  ];
  const shopeeItems = shopeeTitles.map((title, i) => makeDeal({
   id: `shopee:sp:${i + 1}`,
   title,
   platform: 'shopee',
   priceVnd: i < 9 ? 25000 + i * 2500 : 120000 + i * 15000,
   dealTier: 'B',
   salePctDeclared: 35,
   category: i < 9 ? 'Văn phòng phẩm' : 'Phụ kiện',
   shopId: '199282415'
  }));
  shopeeItems[0].item.image = 'https://cf.shopee.vn/file/sp_clean_0';
  for (let i = 1; i < shopeeItems.length; i++) shopeeItems[i].item.image = `https://cf.shopee.vn/file/sp_clean_${i}`;

  const shopeeJunk = makeDeal({
   id: 'shopee:sp:junk-mooncake',
   title: 'Khuôn silicon Hoa sen làm bánh trung thu',
   platform: 'shopee',
   priceVnd: 75000,
   dealTier: 'B',
   salePctDeclared: 45
  });
  shopeeJunk.item.image = 'https://cf.shopee.vn/file/sp_junk';

  const tikiTitles = [
   'Bình giữ nhiệt Lock&ampLock Name Tumbler 500ml',
   'Bộ cây lau nhà tự vắt gọn nhẹ ETM471',
   'Ly giữ nhiệt inox 304 có nắp chống tràn',
   'Ấm đun nước siêu tốc thủy tinh 1.8L',
   'Hộp cơm giữ nhiệt văn phòng ba ngăn inox',
   'Gối ngủ công thái học cao su non thoáng khí',
   'Thảm lau chân thấm hút nhanh phòng tắm',
   'Kệ để bàn học bằng gỗ lắp ghép gọn gàng',
   'Bàn ủi hơi nước cầm tay gấp gọn du lịch',
   'Nồi điện mini đa năng nấu mì sinh viên'
  ];
  const tikiItems = tikiTitles.map((title, i) => makeDeal({
   id: `tiki:tiki.vn:${i + 1}`,
   title,
   platform: 'tiki',
   priceVnd: i < 3 ? 39000 + i * 10000 : 180000 + i * 35000,
   priceOriginal: i < 3 ? 69000 + i * 15000 : 310000 + i * 50000,
   category: 'Gia dụng',
   shopId: 'tiki-trading'
  }));
  for (let i = 0; i < tikiItems.length; i++) tikiItems[i].item.image = `https://salt.tikicdn.com/ts/product/tk_${i + 1}.jpg`;

  const cpsTitles = [
   'Dây đeo cổ tay máy ảnh PGYTECH Slim-Xanh Olive',
   'Đèn bàn học LED chống cận Rạng Đông cảm ứng',
   'Cáp sạc nhanh Type-C Anker PowerLine 60W',
   'Củ sạc nhanh GaN Ugreen 30W hai cổng',
   'Pin dự phòng Baseus 10000mAh sạc nhanh 20W',
   'Tai nghe bluetooth chụp tai Sony chống ồn',
   'Loa bluetooth mini JBL chống nước IP67',
   'Hub chuyển đổi USB-C 6 trong 1 vỏ nhôm',
   'Ổ cắm điện đa năng Xiaomi ba cổng USB',
   'Bàn chải điện sóng âm Xiaomi làm sạch răng',
   'Máy sấy tóc ion âm Panasonic hai chiều gió',
   'Giá đỡ điện thoại để bàn xoay 360 độ hợp kim'
  ];
  const cpsItems = cpsTitles.map((title, i) => makeDeal({
   id: `cellphones:cellphones.com.vn:${i + 1}`,
   title,
   platform: 'cellphones',
   priceVnd: i === 0 ? 495000 : (i === 1 ? 260000 : 95000 + i * 25000),
   priceOriginal: i === 0 ? 680000 : (i === 1 ? 350000 : 160000 + i * 35000),
   category: 'Phụ kiện'
  }));
  for (let i = 0; i < cpsItems.length; i++) cpsItems[i].item.image = `https://cdn2.cellphones.com.vn/media/cps_${i + 1}.png`;

  const lazadaTitles = [
   'COMBO Nước tẩy trang bí đao Cocoon 500ml',
   'Lăn khử mùi X-Men For Boss hương thanh lịch 70ml',
   'Sữa rửa mặt dịu nhẹ Cetaphil cho da nhạy cảm',
   'Kem chống nắng Anessa nâng tông kiềm dầu',
   'Dầu gội thảo dược Nguyên Xuân dưỡng tóc mềm mượt',
   'Sữa tắm dưỡng ẩm Lifebuoy chai lớn 800g',
   'Nước giặt xả Comfort hương nắng mai túi 3.2kg',
   'Serum dưỡng sáng da Garnier Vitamin C 30ml',
   'Gương trang điểm để bàn có đèn LED cảm ứng'
  ];
  const lazadaOffers = [
   ...lazadaTitles.map((nameVi, i) => ({
    product_id: String(800001 + i),
    name_vi: nameVi,
    price_vnd: i === 0 ? 333000 : 69000 + i * 8000,
    sale_pct_declared: 35,
    product_url: `https://www.lazada.vn/products/lz-clean-i${800001 + i}-s1.html`,
    image: `https://filebroker-cdn.lazada.vn/kf/Slz_${i + 1}.jpg`,
    verified_at: ckIso
   })),
   {
    product_id: '899999',
    name_vi: 'Phụ gia súc béc dầu Diesel Engine',
    price_vnd: 190000,
    sale_pct_declared: 30,
    product_url: 'https://www.lazada.vn/products/lz-junk-i899999-s1.html',
    image: 'https://filebroker-cdn.lazada.vn/kf/Slz_junk.jpg',
    verified_at: ckIso
   }
  ];

  const tiktokTitles = [
   'Sữa rửa mặt dịu nhẹ sạch sâu Senka 120g',
   'Cây lau nhà phun sương gọn nhẹ xoay 360 độ',
   'Khăn tắm sợi cotton thấm hút tốt 70x140cm',
   'Hộp đựng thực phẩm tủ lạnh có nắp kín khí',
   'Nước súc miệng bạc hà thơm mát chai 500ml',
   'Bông tẩy trang 3 lớp mịn màng túi 222 miếng',
   'Móc treo quần áo inox chống trượt bộ 10 chiếc',
   'Giấy ướt không mùi dịu nhẹ gói 100 tờ',
   'Đèn ngủ cảm biến ánh sáng tiết kiệm điện',
   'Bình nước thể thao nhựa tritan dung tích 1L',
   'Quạt mini cầm tay tích điện 3 cấp độ gió',
   'Giá treo đồ nhà tắm dán tường chịu lực tốt',
   'Túi vải canvas đeo vai đi học đi làm',
   'Miếng dán giữ nhiệt mùa lạnh gói 10 miếng'
  ];
  const tiktokRecords = [
   ...tiktokTitles.map((name, i) => {
    const pid = String(1737592430146390000n + BigInt(i));
    const url = `https://shop.tiktok.com/view/product/${pid}`;
    return {
     id: `tiktokshop:${pid}`,
     platform: 'tiktokshop',
     priceKind: 'LISTING',
     dealEligible: false,
     listing_tier: 'C',
     name,
     listingPrice: 28000 + i * 9000,
     units_sold: 160 + i * 25,
     product_url: url,
     aff_link: makeAffLink('tiktokshop', url),
     image: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/tt_${i + 1}.webp`,
     checked_at: ckIso
    };
   }),
   // Tiêm 4 SKU rác điển hình trên TikTok
   ...['Đai phối tinh heo - thụ tinh lợn', 'Thẻ cảm ơn quý khách', 'BẢN VẼ VƯƠNG MIỆN MISS COSMO', 'Bộ ốc Wave Alpha xi mạ'].map((badName, idx) => {
    const pid = String(1737592430146399000n + BigInt(idx));
    const url = `https://shop.tiktok.com/view/product/${pid}`;
    return {
     id: `tiktokshop:${pid}`,
     platform: 'tiktokshop',
     priceKind: 'LISTING',
     dealEligible: false,
     listing_tier: 'C',
     name: badName,
     listingPrice: 80000,
     units_sold: 150,
     product_url: url,
     aff_link: makeAffLink('tiktokshop', url),
     image: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/tt_junk_${idx}.webp`,
     checked_at: ckIso
    };
   })
  ];

  const shopeeCoupons = [
   {id: 'sp-c1', code: 'LATR15K', title: '[Lá Tre Shop]-Giảm 15,000 VNĐ cho đơn tối thiểu 100,000 VNĐ', description: 'Giảm 15,000 VNĐ cho đơn tối thiểu 100,000 VNĐ', minimum_spend: 100000, discount_value: 15000, affiliate_url: makeAffLink('shopee', 'https://shopee.vn/search?promotionId=11'), source_url: 'https://shopee.vn/search?promotionId=11', scope: 'shop', shop_id: '199282415', observed_at: ckIso, expires_at: expIso},
   {id: 'sp-c2', code: 'PLAT40K', title: 'Mã toàn sàn giảm 40,000 VNĐ cho đơn tối thiểu 250,000 VNĐ', description: 'Giảm 40,000 VNĐ cho đơn tối thiểu 250,000 VNĐ', minimum_spend: 250000, discount_value: 40000, affiliate_url: makeAffLink('shopee', 'https://shopee.vn/search?promotionId=12'), source_url: 'https://shopee.vn/search?promotionId=12', scope: 'platform_wide', shop_id: null, observed_at: ckIso, expires_at: expIso},
   {id: 'sp-c2b', code: 'PLAT55K', title: 'Mã toàn sàn giảm 55,000 VNĐ cho đơn tối thiểu 340,000 VNĐ', description: 'Giảm 55,000 VNĐ cho đơn tối thiểu 340,000 VNĐ', minimum_spend: 340000, discount_value: 55000, affiliate_url: makeAffLink('shopee', 'https://shopee.vn/search?promotionId=125'), source_url: 'https://shopee.vn/search?promotionId=125', scope: 'platform_wide', shop_id: null, observed_at: ckIso, expires_at: expIso},
   {id: 'sp-c3', code: 'PLAT80K', title: 'Mã toàn sàn giảm 80,000 VNĐ cho đơn tối thiểu 450,000 VNĐ', description: 'Giảm 80,000 VNĐ cho đơn tối thiểu 450,000 VNĐ', minimum_spend: 450000, discount_value: 80000, affiliate_url: makeAffLink('shopee', 'https://shopee.vn/search?promotionId=13'), source_url: 'https://shopee.vn/search?promotionId=13', scope: 'platform_wide', shop_id: null, observed_at: ckIso, expires_at: expIso},
   // Mã chứa tên rác -> phải bị loại
   {id: 'sp-junk', code: 'JUNK99', title: '[Shop Phối Tinh Heo]-Giảm 50,000 VNĐ cho đơn tối thiểu 100,000 VNĐ', description: 'Phối tinh heo', minimum_spend: 100000, discount_value: 50000, affiliate_url: makeAffLink('shopee', 'https://shopee.vn/search?promotionId=99'), source_url: 'https://shopee.vn/search?promotionId=99', scope: 'shop', shop_id: '99999', observed_at: ckIso, expires_at: expIso}
  ];
  const tikiCouponRoute = makeVerifiedRoute(makeAffLink('tiki', 'https://tiki.vn/khuyen-mai/ma-giam-gia'), 'https://tiki.vn/khuyen-mai/ma-giam-gia', 'tiki');

  const danangMenu = [
   {id: 'menu:mi-quang-ba-mua', name: 'Mì Quảng Bà Mua (Trần Bình Trọng)', address: '19-21 Trần Bình Trọng, Đà Nẵng', place_type: 'Quán ăn', shelf: 'danang-places', source_url: 'https://danangfantasticity.com/', verified: true, tags: ['bua_sang', 'bua_trua', 'bua_toi'], open_label: '06:30 - 21:30', observed_at: ckIso, expires_at: expIso},
   {id: 'menu:mi-quang-co-sau', name: 'Mì Quảng Cô Sáu', address: '397 Trần Hưng Đạo, Đà Nẵng', place_type: 'Quán ăn', shelf: 'danang-places', source_url: 'https://danangfantasticity.com/', verified: true, tags: ['bua_sang', 'bua_trua', 'bua_toi'], open_label: '06:00 - 22:00', observed_at: ckIso, expires_at: expIso},
   {id: 'menu:com-ga-tai-ky', name: 'Cơm gà Tài Ký', address: '478A2 Điện Biên Phủ, Đà Nẵng', place_type: 'Quán ăn', shelf: 'danang-places', source_url: 'https://danangfantasticity.com/', verified: true, tags: ['bua_trua', 'bua_toi'], open_label: '08:00 - 22:00', observed_at: ckIso, expires_at: expIso},
   {id: 'menu:banh-xeo-co-muoi', name: 'Bánh xèo Cô Mười', address: '23 Châu Thị Vĩnh Tế, Đà Nẵng', place_type: 'Quán ăn', shelf: 'danang-places', source_url: 'https://danangfantasticity.com/', verified: true, tags: ['bua_toi'], open_label: '15:00 - 19:30', observed_at: ckIso, expires_at: expIso},
   {id: 'menu:bun-bo-dem', name: 'Bún bò đêm Triệu Nữ Vương', address: '181 Triệu Nữ Vương, Đà Nẵng', place_type: 'Quán ăn', shelf: 'danang-places', source_url: 'https://danangfantasticity.com/', verified: true, tags: ['an_khuya'], open_label: '20:30 - 04:00', observed_at: ckIso, expires_at: expIso},
   {id: 'menu:highlands-tdt', name: 'Highlands Coffee - Tôn Đức Thắng', address: '486 Tôn Đức Thắng, Đà Nẵng', place_type: 'Quán cà phê', shelf: 'danang-coffee', source_url: 'https://www.highlandscoffee.com.vn/', verified: true, open_label: '07:00 - 23:00', observed_at: ckIso, expires_at: expIso},
   {id: 'menu:tch-cmt8', name: 'The Coffee House - Cách Mạng Tháng 8', address: '01 Cách Mạng Tháng 8, Đà Nẵng', place_type: 'Quán cà phê', shelf: 'danang-coffee', source_url: 'https://thecoffeehouse.com/', verified: true, open_label: '07:00 - 22:30', observed_at: ckIso, expires_at: expIso}
  ];

  const baseDeals = [...shopeeItems, shopeeJunk, ...tikiItems, ...cpsItems];
  const snapshot = {
   schema: 'site-snapshot-v1',
   generatedAt: ckIso,
   fixtureOnly: false,
   danangMenu,
   copy: {
    generatedAt: ckIso,
    tips: [],
    blockLeads: {},
    hero: 'Chọn đáng tiền mỗi ngày.',
    leads: {},
    cards: {},
    states: {},
    buttons: {open: 'Mở', save: 'Lưu', copy: 'Chép', retry: 'Thử lại', conditions: 'Điều kiện'},
    tones: {neutral: {common: true}, warm: {common: true}, concise: {common: true}}
   },
   shelves: [
    {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: baseDeals.map(x => x.item)},
    {id: 'vouchers-tiki', title: 'Voucher Tiki', status: 'READY', emptyReason: null, items: [
     {id: 'tiki:tk-c1', rank: 1, title: '[Tiki Trading] Giảm 20K cho đơn từ 100K', platform: 'tiki', image: null, source: {label: 'tiki.vn', checkedAt: ckIso, goPath: tikiCouponRoute.goPath}, expiresAt: expIso, status: 'AVAILABLE', goPath: tikiCouponRoute.goPath, code: 'TIKI20K', scope: 'shop', shop_id: 'tiki-trading', min_spend: 100000, discount_type: 'amount', discount_value: 20000, terms: 'Đơn từ 100K'},
     {id: 'tiki:tk-c2', rank: 2, title: '[Tiki Trading] Giảm 45K cho đơn từ 340K', platform: 'tiki', image: null, source: {label: 'tiki.vn', checkedAt: ckIso, goPath: tikiCouponRoute.goPath}, expiresAt: expIso, status: 'AVAILABLE', goPath: tikiCouponRoute.goPath, code: 'TIKI45K', scope: 'shop', shop_id: 'tiki-trading', min_spend: 340000, discount_type: 'amount', discount_value: 45000, terms: 'Đơn từ 340K'}
    ]},
    {id: 'books', title: 'Sách', status: 'EMPTY', emptyReason: 'NO_ITEMS', items: []},
    {id: 'danang-places', title: 'Địa điểm Đà Nẵng', status: 'READY', emptyReason: null, items: [
     {id: 'dn-pl:1', rank: 1, title: 'Mì Quảng Bà Mua (Trần Bình Trọng)', address: '19-21 Trần Bình Trọng, Đà Nẵng', platform: 'local', image: null, source: {label: 'danangfantasticity.com', checkedAt: ckIso, goPath: null}, expiresAt: expIso, status: 'NEEDS_AFFILIATE', statusReason: 'LOCAL_VENUE', goPath: null, priceVnd: null, terms: null, code: null}
    ]},
    {id: 'danang-coffee', title: 'Cà phê Đà Nẵng', status: 'READY', emptyReason: null, items: [
     {id: 'dn-cf:1', rank: 1, title: 'Highlands Coffee - Tôn Đức Thắng', address: '486 Tôn Đức Thắng, Đà Nẵng', platform: 'local', image: null, source: {label: 'highlandscoffee.com.vn', checkedAt: ckIso, goPath: null}, expiresAt: expIso, status: 'NEEDS_AFFILIATE', statusReason: 'LOCAL_VENUE', goPath: null, priceVnd: null, terms: null, code: null}
    ]}
   ]
  };

  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(snapshot));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([...baseDeals.map(x => x.route), tikiCouponRoute]));
  await writeFile(join(root, 'state/inbox/lazada-affiliate/lazada-portal-offers-2026-11-26.json'), JSON.stringify({offers: lazadaOffers}));
  await writeFile(join(root, 'state/out/tiktok-watch.json'), JSON.stringify({records: tiktokRecords}));
  await writeFile(join(root, 'state/out/coupons-optimized.json'), JSON.stringify({coupons: shopeeCoupons}));
  await writeFile(join(root, 'state/out/shopee-history-candidates.json'), JSON.stringify({records: []}));
  await writeFile(join(root, 'state/cloud/results/deal-tiki-gates.json'), JSON.stringify({
   acceptedRecords: tikiItems.map((t, i) => ({
    domain: 'tiki.vn', product_id: String(i + 1), name: t.item.title, price_vnd: t.item.priceVnd, listing_price_vnd: t.item.price_original,
    image: t.item.image, affiliate_url: t.route.aff_link, observed_at: ckIso
   })),
   snapshotLinks: []
  }));
  await writeFile(join(root, 'state/cloud/results/deal-cellphones-gates.json'), JSON.stringify({
   acceptedRecords: cpsItems.map((c, i) => ({
    domain: 'cellphones.com.vn', product_id: String(i + 1), name: c.item.title, price_vnd: c.item.priceVnd, listing_price_vnd: c.item.price_original,
    image: c.item.image, affiliate_url: c.route.aff_link, observed_at: ckIso
   })),
   snapshotLinks: []
  }));

  const png = makePngBytes();
  const mockFetch = async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}});
  const summary = await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl: mockFetch});
  const rawBundleText = await readFile(summary.bundlePath, 'utf8');
  const bundle = JSON.parse(rawBundleText);
  const snap = bundle.snapshot;

  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);

  // 1. 0 SKU rác và 0 từ cấm trong toàn bộ JSON xuất ra
  assert.doesNotMatch(rawBundleText, /phối tinh heo|thụ tinh lợn|vương miện|miss cosmo|thẻ cảm ơn|ốc wave|súc béc|trung thu/iu);
  assert.doesNotMatch(rawBundleText, /hoa hồng|commission|đang cập nhật|chưa tra được/iu);

  // 2. Hero mặc định là món đại chúng <= 700K (không phải dây máy ảnh PGYTECH) & heroDeck đủ 4 gu
  const exportedDeals = snap.shelves.find(s => s.id === 'deals').items;
  assert.doesNotMatch(exportedDeals[0].title, /PGYTECH/i);
  assert.ok(exportedDeals[0].priceVnd <= 700000);
  assert.equal(exportedDeals.some(d => d.title.includes('Lock&ampLock')), false, 'Phải làm sạch thực thể &amp trong tiêu đề');
  assert.equal(snap.heroDeck.length, 4);

  // 3. Đủ 5 sàn vượt ngưỡng (Shopee >= 12, TikTok >= 12, Lazada >= 8, Tiki >= 8, CellphoneS >= 10)
  const countsByPlat = {};
  for (const item of [...exportedDeals, ...(snap.listingOffers ?? [])]) {
   countsByPlat[item.platform] = (countsByPlat[item.platform] ?? 0) + 1;
  }
  assert.ok(countsByPlat.shopee >= 12, `Shopee=${countsByPlat.shopee}`);
  assert.ok(countsByPlat.tiktokshop >= 12, `TikTok=${countsByPlat.tiktokshop}`);
  assert.ok(countsByPlat.lazada >= 8, `Lazada=${countsByPlat.lazada}`);
  assert.ok(countsByPlat.tiki >= 8, `Tiki=${countsByPlat.tiki}`);
  assert.ok(countsByPlat.cellphones >= 10, `CellphoneS=${countsByPlat.cellphones}`);

  // 4. basketFiller >= 15 món thật & stackAdvisor đủ 3 giỏ found: true
  const bfKeys = Object.keys(snap.basketFiller ?? {});
  assert.ok(bfKeys.length >= 15, `basketFiller cần >= 15, nhận ${bfKeys.length}`);
  assert.ok(snap.stackAdvisor.every(r => r.found === true && r.payableVnd === r.basket - r.discountVnd && r.sampleItems.length >= 1));

  // 5. danangMenu 100% có district chuẩn + kệ Đà Nẵng có district + TTL 48h
  assert.equal(snap.danangMenu.every(m => VALID_DISTRICTS.has(m.district)), true);
  assert.equal(snap.shelves.find(s => s.id === 'danang-places').items[0].district, 'Hải Châu');
  assert.equal(snap.shelves.find(s => s.id === 'danang-coffee').items[0].district, 'Liên Chiểu');
  assert.equal(Date.parse(snap.danangLiveContext.expiresAt) - NOW, 48 * HOUR_MS);
  assert.equal(Date.parse(snap.assistantCombos.expiresAt) - NOW, 48 * HOUR_MS);

  // 6. Mutation check: nếu tiêm ngược SKU rác vào bundle sau xuất -> validateExportedBundle bắt lỗi ngay!
  const mutated = structuredClone(bundle);
  mutated.snapshot.listingOffers[0].title = 'Đai phối tinh heo loại 1';
  assert.ok(validateExportedBundle(mutated, {now: NOW}).some(e => e.startsWith('JUNK_SKU_IN_LISTING:')));
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
