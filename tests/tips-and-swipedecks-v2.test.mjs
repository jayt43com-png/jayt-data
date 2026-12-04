import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 assignEvidencedSwipeGroups,
 buildActionableTips,
 inferSwipeGroup,
 mergeActionableTips,
 PDP_STATE_COPY
} from '../lib/tip-generator-v2.mjs';
import {
 copyDeadline,
 copyGate,
 honestyGate,
 lengthGate,
 toneGate,
 validateCopy,
 viGate
} from '../lib/copy-gate.mjs';
import {packageSwipeDecks, swipeDeckErrors} from '../lib/swipe-deck-packager.mjs';
import {
 PUBLISHER_ID,
 exportStudioBundle,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-11-26T04:00:00.000Z');
const HOUR = 3600000;
const DAY = 24 * HOUR;
// Cập nhật W4: bổ sung khóa biên tập bắt buộc (cat, badge, headline, steps) và khóa xem trước nguồn (image, title_short, priceVnd, platform).
const ENTRY_KEYS = new Set(['id', 'template', 'variant', 'values', 'text', 'cat', 'badge', 'headline', 'steps', 'sources', 'checkedAt', 'expiresAt']);
const SOURCE_KEYS = new Set(['shelfId', 'itemId', 'label', 'checkedAt', 'goPath', 'image', 'title_short', 'priceVnd', 'platform', 'event', 'startsAt', 'expiresAt']);

const CAMPAIGNS = Object.freeze({
 shopee: '4751584435713464237',
 tiktokshop: '6648523843406889655',
 lazada: '5087153089503673507',
 tiki: '4348614231480407268',
 cellphones: '6259155740535091857'
});

const DOMAINS = Object.freeze({
 shopee: 'shopee.vn',
 tiktokshop: 'tiktok.com',
 lazada: 'lazada.vn',
 tiki: 'tiki.vn',
 cellphones: 'cellphones.com.vn'
});

function makePngBytes(size = 1400) {
 const buf = Buffer.alloc(size, 0x33);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0);
 return buf;
}

function makeAffLink(platform, destUrl) {
 return `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${CAMPAIGNS[platform]}?url=${encodeURIComponent(destUrl)}`;
}

function makeVerifiedLink(platform, destUrl, checkedMs = NOW - HOUR) {
 const affLink = makeAffLink(platform, destUrl);
 const hash = createHash('sha256').update(affLink).digest('hex').slice(0, 24);
 const goPath = `/go/snapshot-${hash}`;
 const checkedAt = new Date(checkedMs).toISOString();

 if (platform === 'tiktokshop') {
  const hop2 = `https://go.isclix.com/deep_link/v2/99901/${PUBLISHER_ID}?url=${encodeURIComponent(destUrl)}`;
  const clickUrl = 'https://click.accesstrade.vn/adv.php?rk=testtrack01';
  const refreshDest = `${destUrl}${destUrl.includes('?') ? '&' : '?'}utm_source=accesstrade&aff_sid=ABCDEFGHIJKLMNOPQRST123456`;
  return {
   goPath,
   status: 'verified',
   fixtureOnly: false,
   aff_link: affLink,
   destination_url: destUrl,
   platform,
   redirect_report: {
    schema: 'jayt-redirect-evidence-v1',
    mode: 'HOST',
    fixtureOnly: false,
    channel: platform,
    checked_at: checkedAt,
    results: [{
     source_url: destUrl,
     start_url: affLink,
     final_url: clickUrl,
     destination_url: refreshDest,
     status: 'PASS',
     http_status: 200,
     page_check: 'URL_REACHED',
     steps: [
      {url: affLink, status: 302, location: hop2},
      {url: hop2, status: 302, location: clickUrl},
      {url: clickUrl, status: 200, location: null}
     ]
    }]
   }
  };
 }

 const finalUrl = `${destUrl}${destUrl.includes('?') ? '&' : '?'}af_siteid=${PUBLISHER_ID}`;
 return {
  goPath,
  status: 'verified',
  fixtureOnly: false,
  aff_link: affLink,
  destination_url: destUrl,
  platform,
  redirect_report: {
   schema: 'jayt-redirect-evidence-v1',
   mode: 'HOST',
   fixtureOnly: false,
   channel: platform,
   checked_at: checkedAt,
   results: [{
    source_url: destUrl,
    start_url: affLink,
    final_url: finalUrl,
    status: 'PASS',
    http_status: 200,
    steps: [
     {url: affLink, status: 302, location: finalUrl},
     {url: finalUrl, status: 200, location: null}
    ]
   }]
  }
 };
}

function makeProductUrl(platform, idx) {
 if (platform === 'tiki') return `https://tiki.vn/san-pham-mau-${idx}-p${100000 + idx}.html?spid=${200000 + idx}`;
 if (platform === 'cellphones') return `https://cellphones.com.vn/thiet-bi-mau-${idx}.html`;
 if (platform === 'lazada') return `https://www.lazada.vn/products/san-pham-i${700000 + idx}-s${1000 + idx}.html`;
 if (platform === 'tiktokshop') return `https://shop.tiktok.com/view/product/${1737592430146389500n + BigInt(idx)}`;
 return `https://shopee.vn/product/199282415/${900000 + idx}`;
}

function makeRichSnapshotAndLinks(now = NOW) {
 const generatedAt = new Date(now).toISOString();
 const checkedAt = new Date(now - HOUR).toISOString();
 const expiresAt = new Date(now + 48 * HOUR).toISOString();
 const links = [];
 const reg = (platform, destUrl) => {
  const link = makeVerifiedLink(platform, destUrl, now - HOUR);
  links.push(link);
  return link;
 };

 const dealSpecs = [
  {id: 'tiki:tiki:1', platform: 'tiki', title: 'Tai nghe Bluetooth EarFun Air Pro 4 pin lâu', priceVnd: 199000, price_original: 349000, rating: 4.9, sold: 840},
  {id: 'shopee:shopee:1', platform: 'shopee', title: 'Tai nghe không dây Baseus Bowie WM02 gọn nhẹ', priceVnd: 205000, price_original: 320000, rating: 4.8, sold: 1420},
  {id: 'lazada:lazada:1', platform: 'lazada', title: 'Tai nghe chụp tai Havit I62 gấp gọn', priceVnd: 215000, price_original: 310000, rating: 4.7, sold: 360},
  {id: 'cellphones:cellphones:1', platform: 'cellphones', title: 'Cáp sạc nhanh Anker PowerLine USB-C 60W dài 1m', priceVnd: 120000, price_original: 210000, rating: 4.9, sold: 520},
  {id: 'tiktokshop:tiktokshop:1', platform: 'tiktokshop', title: 'Cáp sạc Type-C Baseus bọc dù dài 1m', priceVnd: 115000, price_original: 190000, rating: 4.8, sold: 930},
  {id: 'shopee:shopee:2', platform: 'shopee', title: 'Bình giữ nhiệt Lock&Lock 500ml thép không gỉ', priceVnd: 260000, price_original: 420000, rating: 4.9, sold: 610},
  {id: 'tiki:tiki:2', platform: 'tiki', title: 'Bình giữ nhiệt Elmich 500ml nắp kín chống tràn', priceVnd: 275000, price_original: 430000, rating: 4.8, sold: 290},
  {id: 'lazada:lazada:2', platform: 'lazada', title: 'Sạc dự phòng UGREEN 10000mAh sạc nhanh 20W', priceVnd: 289000, price_original: 450000, rating: 4.8, sold: 410},
  {id: 'cellphones:cellphones:2', platform: 'cellphones', title: 'Sạc dự phòng Xiaomi 10000mAh hai cổng tiện lợi', priceVnd: 295000, price_original: 440000, rating: 4.7, sold: 510},
  {id: 'tiktokshop:tiktokshop:2', platform: 'tiktokshop', title: 'Bình giữ nhiệt inox 304 dung tích 500ml', priceVnd: 255000, price_original: 390000, rating: 4.8, sold: 740}
 ];

 const dealItems = dealSpecs.map((spec, idx) => {
  const dest = makeProductUrl(spec.platform, idx + 1);
  const link = reg(spec.platform, dest);
  return {
   id: spec.id,
   rank: idx + 1,
   title: spec.title,
   platform: spec.platform,
   image: `/assets/deals/${spec.platform}-item${idx + 1}.png`,
   source: {label: DOMAINS[spec.platform], checkedAt, goPath: link.goPath},
   expiresAt,
   reason: 'Mức giá đã đối chiếu nguồn sàn.',
   status: 'AVAILABLE',
   statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: link.goPath,
   priceVnd: spec.priceVnd,
   price_original: spec.price_original,
   saving_vnd: spec.price_original - spec.priceVnd,
   terms: null,
   code: null,
   rating_avg: spec.rating,
   rating: spec.rating,
   review_count: Math.max(20, Math.floor(spec.sold / 4)),
   rating_count: Math.max(20, Math.floor(spec.sold / 4)),
   sold: spec.sold,
   meta_fetched_at: checkedAt,
   marketplaceEvidence: {
    productId: spec.id,
    sourceUrl: dest,
    observedAt: checkedAt,
    rating: {value: spec.rating, max: 5, count: Math.max(20, Math.floor(spec.sold / 4))},
    sold: spec.sold
   }
  };
 });

 // Attach a genuine cross-platform comparison on deal 0 (tiki 199k vs shopee 229k).
 dealItems[0].canonical_group_key = 'earfun-air-pro-4';
 dealItems[0].price_by_platform = [
  {platform: 'tiki', price_vnd: 199000, canonical_group_key: 'earfun-air-pro-4', source: dealItems[0].source},
  {platform: 'shopee', price_vnd: 229000, canonical_group_key: 'earfun-air-pro-4', source: dealItems[1].source}
 ];

 const bookDest = makeProductUrl('tiki', 501);
 const bookLink = reg('tiki', bookDest);
 const bookItems = [{
  id: 'tiki:book-501',
  rank: 1,
  title: 'Sách Đắc Nhân Tâm kỹ năng giao tiếp hằng ngày',
  platform: 'tiki',
  image: '/assets/deals/tiki-book501.png',
  source: {label: 'tiki.vn', checkedAt, goPath: bookLink.goPath},
  expiresAt,
  reason: 'Sách kỹ năng đọc mỗi ngày.',
  status: 'AVAILABLE',
  statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
  goPath: bookLink.goPath,
  priceVnd: 86000,
  price_original: 120000,
  saving_vnd: 34000,
  terms: null,
  code: null,
  marketplaceEvidence: {
   productId: 'tiki:book-501',
   sourceUrl: bookDest,
   observedAt: checkedAt,
   rating: {value: 4.9, max: 5, count: 650},
   sold: 3200
  }
 }];

 const spV1 = reg('shopee', 'https://shopee.vn/search?promotionId=3001&voucherCode=SP30K');
 const spV2 = reg('shopee', 'https://shopee.vn/search?promotionId=3002&voucherCode=SP55K');
 const spV3 = reg('shopee', 'https://shopee.vn/search?promotionId=3003&voucherCode=FSV-25000');
 const tkV1 = reg('tiki', 'https://tiki.vn/cua-hang/tiki-trading?voucher=TK25K');

 const shopeeVouchers = [
  {
   id: 'shopee:sp-3001', rank: 1, title: '[Baseus Official]-Giảm 30.000đ cho đơn tối thiểu 200.000đ',
   platform: 'shopee', image: null, source: {label: 'shopee.vn', checkedAt, goPath: spV1.goPath},
   expiresAt, reason: 'Giảm 30.000đ đơn từ 200.000đ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: spV1.goPath, priceVnd: null, terms: 'Chỉ áp cho shop này. Đơn từ 200.000đ.',
   code: 'SP30K', scope: 'shop', shop_id: 'baseus-vn', freeshipHighlight: false
  },
  {
   id: 'shopee:sp-3002', rank: 2, title: '[UGREEN Store]-Giảm 55.000đ cho đơn tối thiểu 350.000đ',
   platform: 'shopee', image: null, source: {label: 'shopee.vn', checkedAt, goPath: spV2.goPath},
   expiresAt, reason: 'Giảm 55.000đ đơn từ 350.000đ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: spV2.goPath, priceVnd: null, terms: 'Chỉ áp cho shop này. Đơn từ 350.000đ.',
   code: 'SP55K', scope: 'shop', shop_id: 'ugreen-vn', freeshipHighlight: false
  },
  {
   id: 'shopee:sp-3003', rank: 3, title: 'Mã freeship tối đa 25.000đ cho đơn từ 99.000đ',
   platform: 'shopee', image: null, source: {label: 'shopee.vn', checkedAt, goPath: spV3.goPath},
   expiresAt, reason: 'Hỗ trợ phí vận chuyển tối đa 25.000đ đơn từ 99.000đ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: spV3.goPath, priceVnd: null, terms: 'Áp dụng đơn từ 99.000đ.',
   code: 'FSV-25000', scope: 'platform_wide', freeshipHighlight: true
  }
 ];

 const tikiVouchers = [
  {
   id: 'tiki:tk-101', rank: 1, title: '[Tiki Trading]-Giảm 25.000đ cho đơn hàng từ 100.000đ',
   platform: 'tiki', image: null, source: {label: 'tiki.vn', checkedAt, goPath: tkV1.goPath},
   expiresAt, reason: 'Giảm 25.000đ cho đơn từ 100.000đ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
   goPath: tkV1.goPath, priceVnd: null, terms: 'Chỉ áp cho shop Tiki Trading. Đơn từ 100.000đ.',
   code: 'TK25K', scope: 'shop', shop_id: 'tiki-trading', freeshipHighlight: false
  }
 ];

 const snapshot = {
  schema: 'site-snapshot-v1',
  generatedAt,
  fixtureOnly: false,
  voucherHub: {
   vouchers: [
    {voucher_id: 'sp-3001', code: 'SP30K', platform: 'shopee', scope: 'shop', shop_id: 'baseus-vn', shop_name: 'Baseus Official', min_spend: 200000, min_known: true, kind: 'AMOUNT', discount_type: 'amount', discount_value: 30000, value: 30000, savingVnd: 30000, goPath: spV1.goPath, expires_at: expiresAt},
    {voucher_id: 'sp-3002', code: 'SP55K', platform: 'shopee', scope: 'shop', shop_id: 'ugreen-vn', shop_name: 'UGREEN Store', min_spend: 350000, min_known: true, kind: 'AMOUNT', discount_type: 'amount', discount_value: 55000, value: 55000, savingVnd: 55000, goPath: spV2.goPath, expires_at: expiresAt},
    {voucher_id: 'sp-3003', code: 'FSV-25000', platform: 'shopee', scope: 'platform_wide', min_spend: 99000, min_known: true, kind: 'FREESHIP', max_discount: 25000, value: 25000, goPath: spV3.goPath, expires_at: expiresAt, freeshipHighlight: true},
    {voucher_id: 'tk-101', code: 'TK25K', platform: 'tiki', scope: 'shop', shop_id: 'tiki-trading', shop_name: 'Tiki Trading', min_spend: 100000, min_known: true, kind: 'AMOUNT', discount_type: 'amount', discount_value: 25000, value: 25000, savingVnd: 25000, goPath: tkV1.goPath, expires_at: expiresAt}
   ]
  },
  bestCouponByBasket: {
   '100000': {
    shopee: {couponId: null, discount_vnd: 0},
    tiki: {couponId: 'tiki:tk-101', code: 'TK25K', discount_vnd: 25000}
   },
   '300000': {
    shopee: {couponId: 'shopee:sp-3001', code: 'SP30K', discount_vnd: 30000},
    tiki: {couponId: 'tiki:tk-101', code: 'TK25K', discount_vnd: 25000}
   },
   '500000': {
    shopee: {couponId: 'shopee:sp-3002', code: 'SP55K', discount_vnd: 55000},
    tiki: {couponId: 'tiki:tk-101', code: 'TK25K', discount_vnd: 25000}
   }
  },
  copy: {
   generatedAt,
   tips: [],
   blockLeads: {},
   hero: 'Mỗi ngày chọn đáng tiền.',
   leads: {deals: 'Chọn Deal đáng tiền.'},
   cards: {},
   states: {pdp: {...PDP_STATE_COPY}},
   buttons: {open: 'Mở sàn', save: 'Lưu món', copy: 'Chép mã', retry: 'Thử lại', conditions: 'Xem điều kiện'},
   tones: {neutral: {common: true}, warm: {common: true}, concise: {common: true}}
  },
  shelves: [
   {id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items: dealItems},
   {id: 'books', title: 'Sách', status: 'READY', emptyReason: null, items: bookItems},
   {id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'READY', emptyReason: null, items: shopeeVouchers},
   {id: 'vouchers-tiki', title: 'Voucher Tiki', status: 'READY', emptyReason: null, items: tikiVouchers},
   {id: 'vouchers-lazada', title: 'Voucher Lazada', status: 'EMPTY', emptyReason: 'Đang trống', items: []},
   {id: 'vouchers-tiktokshop', title: 'Voucher TikTok Shop', status: 'EMPTY', emptyReason: 'Đang trống', items: []},
   {id: 'vouchers-cellphones', title: 'Voucher CellphoneS', status: 'EMPTY', emptyReason: 'Đang trống', items: []}
  ]
 };

 return {snapshot, links};
}

// 1. DƯƠNG: tạo >= 6 mẹo đa dạng (>= 5 loại template) từ dữ liệu đa sàn + mã + sách và 100% qua honestyGate + validateCopy.
test('tip-generator-v2 dương: dữ liệu đa sàn + mã + sách -> sinh >= 6 mẹo khác loại template và 100% qua honestyGate + validateCopy', () => {
 const {snapshot, links} = makeRichSnapshotAndLinks(NOW);
 const tips = buildActionableTips(snapshot, {links, now: NOW});

 assert.ok(tips.length >= 6 && tips.length <= 10, `Cần 6-10 mẹo, nhận ${tips.length}`);
 const templates = new Set(tips.map(t => t.template));
 assert.ok(templates.size >= 5, `Cần >= 5 loại template khác nhau, nhận ${templates.size}: ${[...templates].join(', ')}`);
 for (const required of ['tip-v2:platformCoupons', 'tip-v2:tip-01', 'tip-v2:tip-02', 'tip-v2:tip-19', 'tip-v2:tip-21', 'deal']) {
  assert.ok(templates.has(required), `Thiếu template trọng tâm ${required}; hiện có: ${[...templates].join(', ')}`);
 }

 const ids = new Set();
 const texts = new Set();
 for (const tip of tips) {
  assert.deepEqual(Object.keys(tip).sort(), [...ENTRY_KEYS].sort(), `Tip ${tip.id} phải có đúng 8 khóa hợp lệ`);
  assert.equal(ids.has(tip.id), false, `Trùng tip.id: ${tip.id}`);
  assert.equal(texts.has(tip.text), false, `Trùng tip.text: ${tip.text}`);
  ids.add(tip.id);
  texts.add(tip.text);
  assert.ok(Array.isArray(tip.sources) && tip.sources.length >= 1);
  for (const src of tip.sources) {
   for (const key of Object.keys(src)) assert.ok(SOURCE_KEYS.has(key), `Khóa source lạ: ${key}`);
  }
  assert.equal(honestyGate(tip, {snapshot, links, now: NOW}), true, `Tip không qua honestyGate: ${tip.id} -> ${tip.text}`);
  assert.equal(copyGate(tip.text), true, `copyGate fail: ${tip.text}`);
  assert.equal(viGate(tip.text), true, `viGate fail: ${tip.text}`);
  assert.equal(toneGate(tip.text), true, `toneGate fail: ${tip.text}`);
  assert.equal(lengthGate(tip.text, 'tip'), true, `lengthGate fail (>22 từ): ${tip.text}`);
  assert.ok(Date.parse(tip.expiresAt) > NOW);
  assert.ok(Date.parse(tip.expiresAt) <= copyDeadline(tip.template, Date.parse(snapshot.generatedAt)));
 }

 // Kiểm tra validateCopy trên toàn bộ snapshot.copy và PDP_STATE_COPY ấm áp.
 snapshot.copy.tips = tips;
 assert.equal(validateCopy(snapshot.copy, {snapshot, links, now: NOW}), true);
 assert.equal(copyGate(PDP_STATE_COPY.empty), true);
 assert.equal(copyGate(PDP_STATE_COPY.error), true);
 assert.equal(viGate(PDP_STATE_COPY.empty), true);
 assert.equal(viGate(PDP_STATE_COPY.error), true);
 assert.equal(toneGate(PDP_STATE_COPY.empty), true);
 assert.equal(toneGate(PDP_STATE_COPY.error), true);
 assert.equal(lengthGate(PDP_STATE_COPY.empty, 'state'), true);
 assert.equal(lengthGate(PDP_STATE_COPY.error, 'state'), true);
 assert.doesNotMatch(PDP_STATE_COPY.empty + ' ' + PDP_STATE_COPY.error, /cập nhật/i);
});

// 2. BIÊN DỮ LIỆU: checkedAt / expiresAt ranh giới, tiêu đề dài > 22 từ bị rút gọn an toàn, ranh giới gap 25%.
test('tip-generator-v2 biên: checkedAt/expiresAt ranh giới, câu dài > 22 từ được cắt gọn đạt <= 22 từ và quá hạn ranh giới bị loại', () => {
 const {snapshot, links} = makeRichSnapshotAndLinks(NOW);

 // Tiêu đề cực dài (> 30 từ) trên deal có saving lớn nhất -> vẫn cắt gọn <= 22 từ & qua honestyGate.
 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 deals[0].title = 'Tai nghe không dây EarFun Air Pro bản mới chống ồn chủ động nghe nhạc học bài làm việc văn phòng pin bền bỉ suốt nhiều ngày liền bảo hành chính hãng dài hạn';
 deals[0].price_original = 900000;
 deals[0].priceVnd = 200000;
 deals[0].saving_vnd = 700000;
 deals[0].source.checkedAt = snapshot.generatedAt; // biên đúng bằng generatedAt -> hợp lệ
 deals[0].expiresAt = new Date(NOW + 1000).toISOString(); // biên còn đúng 1 giây -> hợp lệ

 // Item có checkedAt vượt sau generatedAt 1ms -> phải bị loại.
 deals[1].source.checkedAt = new Date(NOW + 1).toISOString();

 // Item hết hạn đúng ranh giới expiresAt === now -> phải bị loại.
 deals[2].expiresAt = new Date(NOW).toISOString();

 const tips = buildActionableTips(snapshot, {links, now: NOW});
 assert.ok(tips.length >= 1);
 for (const tip of tips) {
  assert.equal(honestyGate(tip, {snapshot, links, now: NOW}), true);
  assert.equal(lengthGate(tip.text, 'tip'), true, `Mẹo vượt 22 từ: ${tip.text}`);
  assert.equal(tip.sources.some(s => s.itemId === deals[1].id || s.itemId === deals[2].id), false);
 }
 const longTip = tips.find(t => t.sources.some(s => s.itemId === deals[0].id));
 assert.ok(longTip, 'Item tiêu đề dài hợp lệ phải được cắt gọn để sinh mẹo an toàn');
 assert.equal(longTip.expiresAt, deals[0].expiresAt, 'expiresAt phải bị chặn bởi item.expiresAt');

 // generatedAt ở tương lai hoặc snapshot rỗng -> trả về mảng rỗng, không ném lỗi.
 assert.deepEqual(buildActionableTips({...snapshot, generatedAt: new Date(NOW + 1).toISOString()}, {links, now: NOW}), []);
 assert.deepEqual(buildActionableTips(null, {links, now: NOW}), []);
});

// 3. ÂM: item thiếu goPath / EXPIRED / chứa "hoa hồng" hoặc từ cấm bị loại 100%, và test mutation bắt được lỗi.
test('tip-generator-v2 âm: thiếu goPath, EXPIRED, chứa hoa hồng hoặc từ cấm bị loại 100% và mutation bị chặn', () => {
 const {snapshot, links} = makeRichSnapshotAndLinks(NOW);

 // Đầu độc toàn bộ deal và book bằng các lỗi cấm khác nhau.
 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 deals[0].goPath = null;
 deals[0].source.goPath = null;
 deals[1].status = 'EXPIRED';
 deals[2].expiresAt = new Date(NOW - 1000).toISOString();
 deals[3].title = 'Cáp sạc tặng hoa hồng cao cho cộng tác viên';
 deals[4].title = 'Cáp sạc giá gốc giảm sốc rẻ nhất thị trường';
 deals[5].title = 'Bình giữ nhiệt đảm bảo 100% dùng thích nhé';
 deals[6].title = 'Bình giữ nhiệt affiliate commission cực khủng';
 deals[7].goPath = '/go/snapshot-000000000000000000000000'; // không nằm trong links
 deals[7].source.goPath = deals[7].goPath;
 deals[8].status = 'NEEDS_AFFILIATE';
 deals[9].title = 'Bình giữ nhiệt cập nhật dữ liệu hệ thống';

 const books = snapshot.shelves.find(s => s.id === 'books').items;
 books[0].title = 'Sách dạy nhận hoa hồng siêu tốc';

 // Đầu độc toàn bộ voucher.
 for (const shelfId of ['vouchers-shopee', 'vouchers-tiki']) {
  for (const v of snapshot.shelves.find(s => s.id === shelfId).items) {
   v.title = 'Mã ưu đãi chia hoa hồng hấp dẫn';
  }
 }

 const poisonedTips = buildActionableTips(snapshot, {links, now: NOW});
 assert.deepEqual(poisonedTips, [], 'Toàn bộ item lỗi/từ cấm phải bị loại 100%');

 // Truyền links rỗng -> không có item nào có goPath hợp lệ trong links -> trả [].
 const clean = makeRichSnapshotAndLinks(NOW);
 assert.deepEqual(buildActionableTips(clean.snapshot, {links: [], now: NOW}), []);

 // Mutation: làm hỏng điều kiện honestyGate -> cổng bắt được lỗi.
 const validTips = buildActionableTips(clean.snapshot, {links: clean.links, now: NOW});
 assert.ok(validTips.length >= 6);
 const mutatedExtraKey = {...validTips[0], extraField: 'forbidden'};
 assert.equal(honestyGate(mutatedExtraKey, {snapshot: clean.snapshot, links: clean.links, now: NOW}), false);
 const mutatedClock = {...validTips[0], checkedAt: new Date(Date.parse(validTips[0].checkedAt) + 1000).toISOString()};
 assert.equal(honestyGate(mutatedClock, {snapshot: clean.snapshot, links: clean.links, now: NOW}), false);
 const merged = mergeActionableTips([mutatedExtraKey, mutatedClock], validTips.slice(0, 2), {snapshot: clean.snapshot, links: clean.links, now: NOW, maxTips: 10});
 assert.equal(merged.length, 2);
 assert.ok(merged.every(t => honestyGate(t, {snapshot: clean.snapshot, links: clean.links, now: NOW})));
});

// 4. SWIPE DECKS + TẢI: gắn swipeGroup có căn cứ cho 5 sàn -> dailyQuickSwipe >= 6 (đủ 10 thẻ khi đủ cặp), swipeDeckErrors = [] và chịu tải 50 bản ghi lỗi.
test('swipeDecks + tải: gán swipeGroup có căn cứ đa sàn -> dailyQuickSwipe > 0, swipeDeckErrors rỗng và chịu 50 bản ghi đầu độc', () => {
 const {snapshot, links} = makeRichSnapshotAndLinks(NOW);
 // Thêm 50 bản ghi đầu độc/thiếu tiêu đề khớp để kiểm biên tải.
 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 for (let i = 0; i < 50; i++) {
  deals.push({
   id: `shopee:bad-${i}`,
   rank: deals.length + 1,
   title: i % 2 === 0 ? `Món lỗi hoa hồng ${i}` : `Món hết hạn không link ${i}`,
   platform: 'shopee',
   image: '/assets/deals/shopee-bad.png',
   source: {label: 'shopee.vn', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: null},
   expiresAt: new Date(NOW - 1000).toISOString(),
   reason: 'Món lỗi',
   status: i % 2 === 0 ? 'AVAILABLE' : 'EXPIRED',
   statusReason: 'HELD',
   goPath: null,
   priceVnd: 100000,
   terms: null,
   code: null
  });
 }

 const assigned = assignEvidencedSwipeGroups(snapshot);
 assert.ok(assigned >= 10, `Cần gán swipeGroup cho >= 10 món hợp lệ, thực tế ${assigned}`);
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Sản phẩm chung chung mẫu 1'}, 'deals'), null, 'Không tự bịa swipeGroup cho tiêu đề không rõ nhóm');
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Tai nghe tặng hoa hồng'}, 'deals'), null, 'Không gán swipeGroup cho tiêu đề chứa từ cấm');
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Ốp lưng iPhone 15 trong suốt'}, 'deals'), 'subtype:["phụ kiện","ốp kính"]');
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Ấm đun nước Xiaomi 1.5L inox'}, 'deals'), 'subtype:["gia dụng","ấm đun"]');
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Đế tản nhiệt laptop nhôm gấp gọn'}, 'deals'), 'subtype:["phụ kiện","giá đỡ"]');
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Đồng hồ thông minh Xiaomi Band 9'}, 'deals'), 'subtype:["phụ kiện","đồng hồ"]');
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Bẫy chuột thông minh tự động'}, 'deals'), null);
 assert.equal(inferSwipeGroup({status: 'AVAILABLE', title: 'Máy lọc không khí Xiaomi Smart Air'}, 'deals'), null);

 snapshot.swipeDecks = packageSwipeDecks(snapshot, {links, now: NOW});
 assert.ok(snapshot.swipeDecks.dailyQuickSwipe.length >= 6, `dailyQuickSwipe cần >= 6, nhận ${snapshot.swipeDecks.dailyQuickSwipe.length}`);
 assert.equal(snapshot.swipeDecks.dailyQuickSwipe.length, 10, 'Đủ 5 sàn x 2 cặp gần giá phải sinh 10 thẻ dailyQuickSwipe');
 assert.ok(snapshot.swipeDecks.headToHeadPairs.length >= 2);
 assert.deepEqual(swipeDeckErrors(snapshot, {links, now: NOW}), []);

 // Mutation: sửa 1 phần tử swipeDecks -> swipeDeckErrors bắt được ngay.
 const tampered = structuredClone(snapshot);
 tampered.swipeDecks.dailyQuickSwipe.pop();
 assert.deepEqual(swipeDeckErrors(tampered, {links, now: NOW}), ['SWIPE_DECK_OR_HONESTY_INVALID']);

 // Kiểm tra tips vẫn giữ nguyên chất lượng dù có 50 item lỗi trên kệ.
 const tipsUnderLoad = buildActionableTips(snapshot, {links, now: NOW});
 assert.ok(tipsUnderLoad.length >= 6 && tipsUnderLoad.length <= 10);
 assert.ok(tipsUnderLoad.every(t => honestyGate(t, {snapshot, links, now: NOW})));
});

// 5. NỐI DÂY THẬT: exportStudioBundle đóng gói đồng thời snapshot.swipeDecks không rỗng, snapshot.copy.tips đa dạng và states.pdp ấm áp.
test('exportStudioBundle tích hợp: đóng gói swipeDecks không rỗng, copy.tips đa dạng qua honestyGate và states.pdp không khô khan', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-w3-tips-swipe-'));
 const outDir = join(root, 'stage');
 try {
  await mkdir(join(root, 'src'), {recursive: true});
  await mkdir(join(root, 'state/inbox/lazada-affiliate'), {recursive: true});
  await mkdir(join(root, 'state/out'), {recursive: true});
  await mkdir(join(root, 'state/cloud/results'), {recursive: true});
  await mkdir(join(root, 'state/raw-feed-samples'), {recursive: true});

  const {snapshot, links} = makeRichSnapshotAndLinks(NOW);
  // Chuyển ảnh mẫu về CDN chính thức để exportStudioBundle tải và lưu cục bộ /assets/deals/.
  const cdnByPlat = {
   tiki: i => `https://salt.tikicdn.com/ts/product/w3_${i}.png`,
   cellphones: i => `https://cdn2.cellphones.com.vn/media/w3_${i}.png`,
   shopee: i => `https://down-vn.img.susercontent.com/file/w3_${i}.png`,
   lazada: i => `https://filebroker-cdn.lazada.vn/kf/Sw3_${i}.png`,
   tiktokshop: i => `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/w3_${i}.png`
  };
  const deals = snapshot.shelves.find(s => s.id === 'deals').items;
  deals.forEach((it, i) => {
   it.image = cdnByPlat[it.platform](i + 1);
   delete it.swipeGroup;
  });
  snapshot.shelves.find(s => s.id === 'books').items[0].image = cdnByPlat.tiki(901);
  // Đặt states.pdp kiểu cũ để xác nhận exportStudioBundle thay bằng câu ấm áp.
  snapshot.copy.states.pdp = {empty: 'JayT đang cập nhật thông tin món này.', error: 'JayT đang cập nhật dữ liệu.'};

  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(snapshot));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify(links));
  await writeFile(join(root, 'state/out/shopee-history-candidates.json'), JSON.stringify({records: []}));
  await writeFile(join(root, 'state/out/tiktok-watch.json'), JSON.stringify({records: []}));

  const png = makePngBytes(1500);
  const fetchImpl = async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}});
  const summary = await exportStudioBundle({sourceRoot: root, outDir, now: NOW, fetchImpl});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));

  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
  assert.ok(bundle.snapshot.swipeDecks.dailyQuickSwipe.length >= 6, `dailyQuickSwipe cần >= 6, nhận ${bundle.snapshot.swipeDecks.dailyQuickSwipe.length}`);
  assert.deepEqual(swipeDeckErrors(bundle.snapshot, {links: bundle.routes, now: NOW}), []);
  assert.ok(bundle.snapshot.copy.tips.length >= 6 && bundle.snapshot.copy.tips.length <= 10);
  assert.ok(new Set(bundle.snapshot.copy.tips.map(t => t.template)).size >= 5);
  assert.equal(validateCopy(bundle.snapshot.copy, {snapshot: bundle.snapshot, links: bundle.routes, now: NOW}), true);
  assert.deepEqual(bundle.snapshot.copy.states.pdp, PDP_STATE_COPY);
  assert.doesNotMatch(JSON.stringify(bundle.snapshot.copy.states.pdp), /JayT đang cập nhật/i);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

for (const mode of ['dương', 'âm thiếu goPath', 'biên hết hạn đúng giờ', 'tải 50 món lỗi']) {
 test(`swipe source.url: ${mode} -> giữ hợp đồng nguồn tóm tắt`, () => {
  const {snapshot, links} = makeRichSnapshotAndLinks(NOW);
  assignEvidencedSwipeGroups(snapshot);
  const expected = packageSwipeDecks(snapshot, {links, now: NOW});
  assert.ok(expected.dailyQuickSwipe.length > 0);
  const products = snapshot.shelves.filter(s => ['deals', 'books'].includes(s.id)).flatMap(s => s.items);
  for (const item of products) {
   item.source.url = links.find(link => link.goPath === item.goPath).destination_url;
   if (mode === 'âm thiếu goPath') delete item.source.goPath;
   if (mode === 'biên hết hạn đúng giờ') item.expiresAt = new Date(NOW).toISOString();
  }
  if (mode === 'tải 50 món lỗi') {
   const deals = snapshot.shelves.find(s => s.id === 'deals').items;
   for (let i = 0; i < 50; i++) deals.unshift({...structuredClone(products[0]), id: `shopee:invalid-${i}`, goPath: null});
  }
  const actual = packageSwipeDecks(snapshot, {links, now: NOW});
  if (mode === 'âm thiếu goPath' || mode === 'biên hết hạn đúng giờ') {
   assert.deepEqual(actual.dailyQuickSwipe, []);
  } else {
   assert.deepEqual(actual.dailyQuickSwipe.map(card => card.id), expected.dailyQuickSwipe.map(card => card.id));
   for (const card of actual.dailyQuickSwipe) {
    assert.ok(card.source.url, 'Giữ URL gốc trong metadata của món');
    for (const entry of card.threeSecondSummary) {
     assert.deepEqual(Object.keys(entry.sources[0]).sort(), ['checkedAt', 'goPath', 'itemId', 'label', 'shelfId']);
     assert.equal(honestyGate(entry, {snapshot, links, now: NOW}), true);
    }
   }
  }
 });
}
