import test from 'node:test';
import assert from 'node:assert/strict';
import {
 DEFAULT_CLEAN_MIN_TIKTOK_OFFERS,
 DEFAULT_MIN_TIKTOK_OFFERS,
 TIKTOK_OFFER_SOURCES,
 evaluateFreshnessContract,
 parseDealNgonTikTokHtml,
 runTikTokOffersJob
} from '../scripts/tiktok-offers-job.mjs';

const NOW_0612 = Date.parse('2026-12-06T13:35:00+07:00');

const REAL_DEALNGON_HTML = `
<div class="coupon-card" data-expire-date="2026-12-30">
  <span>222K</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Giảm đến 222K và freeship mọi đơn TikTok Shop mỗi Thứ 2</h3>
  <p>🕒 Hạn sử dụng: 30/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Lưu ưu đãi trực tiếp trên ứng dụng TikTok Shop vào Thứ 2 hàng tuần để nhận voucher giảm đến 222K cùng ưu đãi miễn phí vận chuyển cho đơn hàng mua sắm.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-30">
  <span>50K</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Giảm 50K đơn TikTok Shop từ 500K khi thanh toán thẻ JCB</h3>
  <p>🕒 Hạn sử dụng: 30/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Lưu voucher trực tiếp trên ứng dụng TikTok Shop và thanh toán bằng thẻ quốc tế JCB để được giảm trực tiếp 50K cho đơn hàng từ 500K.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-30">
  <span>50%</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Giảm đến 50% hàng chính hãng TikTok Shop Mall mỗi Thứ 7</h3>
  <p>🕒 Hạn sử dụng: 30/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Lưu và áp dụng ưu đãi trực tiếp trên ứng dụng TikTok Shop vào Thứ 7 hàng tuần cho các sản phẩm chính hãng thuộc TikTok Shop Mall với mức giảm đến 50%.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-30">
  <span>50%</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Giảm đến 50% sale nửa giá loạt deal hời TikTok Shop mỗi Thứ 6</h3>
  <p>🕒 Hạn sử dụng: 30/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Lưu và săn ưu đãi trực tiếp trên ứng dụng TikTok Shop vào Thứ 6 hàng tuần với loạt deal giảm đến 50% nhiều ngành hàng.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-30">
  <span>1K</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Săn loạt deal Flash Sale chỉ từ 1K mỗi ngày trên TikTok Shop</h3>
  <p>🕒 Hạn sử dụng: 30/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Nhận ưu đãi trực tiếp trên ứng dụng TikTok Shop đến 30/12/2026 để săn loạt deal Flash Sale giá chỉ từ 1K mỗi ngày trên nhiều ngành hàng.</p>
</div>
<div class="coupon-card" data-expire-date="2027-01-01">
  <span>500K</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Giảm 500K đơn từ 2TR ngày đôi 12/12 và 01/01 thẻ tín dụng VPBank Mastercard</h3>
  <p>🕒 Hạn sử dụng: 01/01/2027</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Áp dụng trên ứng dụng TikTok Shop vào các ngày đôi 12/12/2026 và 01/01/2027 khi thanh toán bằng thẻ tín dụng VPBank Mastercard cho đơn từ 2TR.</p>
</div>
<div class="coupon-card" data-expire-date="2027-01-31">
  <span>80K</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Giảm 80K mỗi ngày đơn từ 400K thẻ tín dụng VPBank Mastercard tại TikTok Shop</h3>
  <p>🕒 Hạn sử dụng: 31/01/2027</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Áp dụng từ 15/11/2026 đến 31/01/2027 trên ứng dụng TikTok Shop cho chủ thẻ tín dụng VPBank Mastercard thanh toán đơn từ 400K.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-31">
  <span>0%</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Trả góp 0% lãi suất đơn từ 3TR trên TikTok Shop bằng thẻ tín dụng VPBank</h3>
  <p>🕒 Hạn sử dụng: 31/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Áp dụng đến 31/12/2026 cho chủ thẻ tín dụng VPBank khi mua sắm đơn hàng từ 3TR trở lên trên TikTok Shop với kỳ hạn trả góp 0% linh hoạt từ 3 đến 12 tháng.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-15">
  <span>12TR</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>TikTok Shop 12.12 Sale To Chốt Năm tung Siêu Voucher 12TR và Flash Sale 90%</h3>
  <p>🕒 Hạn sử dụng: 15/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Lưu ưu đãi tại Trung tâm Voucher trên ứng dụng TikTok Shop từ 03/12 đến 15/12/2026 để săn Siêu Voucher toàn sàn đến 12TR, Freeship Extra đơn từ 0Đ và Flash Sale đến 90%.</p>
</div>
<div class="coupon-card" data-expire-date="2026-12-25">
  <span>1.11TR</span><span>Khuyến mãi</span><span class="hidden-expired">Đã hết hạn</span>
  <h3>Hoàn tiền ngẫu nhiên đến 1,11TR cho bạn mới chốt đơn TikTok Shop qua MoMo</h3>
  <p>🕒 Hạn sử dụng: 25/12/2026</p>
  <span class="hidden-expired">Đã hết hạn</span>
  <a>👉 Xem Ngay</a>
  <div>Điều kiện áp dụng</div>
  <p>Áp dụng từ 15/11 đến 25/12/2026 cho người dùng lần đầu phát sinh đơn hàng qua tính năng Hoàn Tiền Mua Sắm trên MoMo liên kết TikTok Shop.</p>
</div>
`;

// 07/12 TĐH: thẻ thứ 7 cũ là bài tổng hợp '12.12 ... Siêu Voucher 12TR và Flash Sale 90%' (không phải mã) -> nay bỏ với CAMPAIGN_ROUNDUP_NOT_VOUCHER.
test('parseDealNgonTikTokHtml extracts 6 active cards without hidden expired badge and avoids spurious terms match', () => {
 assert.deepEqual(parseDealNgonTikTokHtml(null, undefined, {now: NOW_0612}), {offers: [], dropped: []});
 const {offers, dropped} = parseDealNgonTikTokHtml(REAL_DEALNGON_HTML, TIKTOK_OFFER_SOURCES.dealngonPage, {now: NOW_0612});
 assert.equal(offers.length, 6);
 assert.ok(offers.every(o => !/12\.12|flash\s*sale\s*90%/iu.test(o.title)));
 for (const o of offers) {
  assert.doesNotMatch(o.terms, /đã\s*hết\s*hạn/iu);
 }
 const dropCounts = dropped.reduce((acc, d) => { acc[d.drop] = (acc[d.drop] || 0) + 1; return acc; }, {});
 assert.equal(dropCounts.EXPIRED_OR_INVALID_DATE || 0, 0);
 assert.equal(dropCounts.NEW_USER_ONLY, 1);
 assert.equal(dropCounts.BENEFIT_MISSING_OR_TOO_SMALL, 2);
 assert.equal(dropCounts.CAMPAIGN_ROUNDUP_NOT_VOUCHER, 1);
});

test('parseDealNgonTikTokHtml still rejects expired dates and plain cards marked expired', () => {
 const expiredHtml = `
  <div><h3>Giảm 50K đơn từ 500K hết hạn ngày cũ</h3><p>🕒 Hạn sử dụng: 05/12/2026</p><div>Điều kiện áp dụng</div><p>Áp dụng toàn sàn.</p></div>
  <div><h3>Giảm 50K đơn từ 500K đã hết lượt</h3><p>Hạn sử dụng: 30/12/2026</p><p>Đã hết hạn</p></div>
  <div class="coupon-card"><span class="hidden-expired">Đã hết hạn</span><h3>Giảm 50K đơn từ 500K toàn sàn</h3><p>🕒 Hạn sử dụng: 30/12/2026</p><span class="hidden-expired">Đã hết hạn</span><a>👉 Xem Ngay</a><div>Điều kiện áp dụng</div><p>Ưu đãi đã hết lượt sử dụng trong ngày.</p></div>
 `;
 const {offers, dropped} = parseDealNgonTikTokHtml(expiredHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: NOW_0612});
 assert.equal(offers.length, 0);
 assert.equal(dropped.length, 3);
 assert.ok(dropped.every(d => d.drop === 'EXPIRED_OR_INVALID_DATE'));
});

test('evaluateFreshnessContract allows OK_DEGRADED for 8-9 clean live-verified offers and rejects unsafe cases', () => {
 assert.equal(DEFAULT_MIN_TIKTOK_OFFERS, 10);
 assert.equal(DEFAULT_CLEAN_MIN_TIKTOK_OFFERS, 8);
 const mkOffers = n => Array.from({length: n}, (_, i) => ({
  id: `tiktokshop:offer-x-${i}`,
  title: `Ưu đãi TikTok Shop ${i}`,
  expires_at: '2026-12-30T16:59:59.000Z'
 }));
 const liveStats = {
  vpbank_official: {status: 200},
  iprice_tiktok: {status: 200, via: 'HTML_LIST'},
  riokupon_tiktok: {status: 200}
 };
 const f9 = evaluateFreshnessContract({now: NOW_0612, offers: mkOffers(9), sourceStats: liveStats});
 assert.equal(f9.status, 'OK_DEGRADED');
 assert.equal(f9.contract_violation, false);
 assert.equal(f9.reason, 'BELOW_TARGET_MIN_OFFERS_CLEAN');

 const f7 = evaluateFreshnessContract({now: NOW_0612, offers: mkOffers(7), sourceStats: liveStats});
 assert.equal(f7.status, 'JOB_BROKEN');
 assert.equal(f7.contract_violation, true);
 assert.equal(f7.reason, 'BELOW_MIN_OFFERS');

 const f1Live = evaluateFreshnessContract({now: NOW_0612, offers: mkOffers(9), sourceStats: {vpbank_official: {status: 200}}});
 assert.equal(f1Live.status, 'JOB_BROKEN');
 assert.equal(f1Live.reason, 'BELOW_MIN_OFFERS');

 const fCache = evaluateFreshnessContract({
  now: NOW_0612,
  offers: mkOffers(9),
  sourceStats: {...liveStats, iprice_tiktok: {status: 200, via: 'PREVIOUS_URLS'}}
 });
 assert.equal(fCache.status, 'JOB_BROKEN');
 assert.equal(fCache.reason, 'BELOW_MIN_OFFERS');

 const withExpired = [...mkOffers(8), {id: 'tiktokshop:offer-old', title: 'Cũ', expires_at: '2026-12-05T16:59:59.000Z'}];
 const fExp = evaluateFreshnessContract({now: NOW_0612, offers: withExpired, sourceStats: liveStats});
 assert.equal(fExp.status, 'JOB_BROKEN');
 assert.equal(fExp.reason, 'EXPIRED_OFFER_IN_OUTPUT');
});

test('runTikTokOffersJob reproduces 06/12/2026 9 clean offers and publishes OK_DEGRADED with warning', async () => {
 const vpHtml = `<div>Ưu đãi TikTok Shop: Ưu đãi mỗi ngày: Giảm 80.000VNĐ cho hóa đơn từ 400.000VNĐ - Áp dụng từ ngày 15/11/2026 - 31/01/2027. Ưu đãi ngày đôi: Giảm 500.000VNĐ cho hóa đơn từ 2.000.000VNĐ – Áp dụng các ngày 11/11/2026, 12/12/2026, 01/01/2027.</div>`;
 const ipDetails = {
  'https://iprice.vn/coupons/1212-90/': '<h1>[12.12 Sale] Khuyến mãi TikTok Shop giảm đến 90% flash sale to chốt năm</h1><span data-day="15" data-month="12" data-year="2026"></span>',
  'https://iprice.vn/coupons/1212-12tr/': '<h1>[12.12 Sale] Siêu voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm</h1><span data-day="15" data-month="12" data-year="2026"></span>',
  'https://iprice.vn/coupons/anessa/': '<h1>Khuyến mãi TikTok Shop giảm đến 35% kem chống nẵng Anessa mùa lễ hội</h1><span data-day="04" data-month="12" data-year="2026"></span>',
  'https://iprice.vn/coupons/jcb/': '<h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1><span data-day="30" data-month="12" data-year="2026"></span>',
  'https://iprice.vn/coupons/t6/': '<h1>[Thứ 6] Khuyến mãi TikTok Shop giảm đến 50% sale nửa giá loạt deal hời</h1><span data-day="30" data-month="12" data-year="2026"></span>',
  'https://iprice.vn/coupons/t7/': '<h1>[Thứ 7] Ưu đãi TikTok Shop giảm đến 50% hàng chính hãng Mall</h1><span data-day="30" data-month="12" data-year="2026"></span>',
  'https://iprice.vn/coupons/t2/': '<h1>[Thứ 2] Voucher TikTok Shop giảm đến 222K &amp; freeship mọi đơn hàng</h1><span data-day="30" data-month="12" data-year="2026"></span>'
 };
 const ipWp = Object.keys(ipDetails).map((link, idx) => ({id: idx + 1, link, title: {rendered: ''}, offerexpiration: []}));
 const rioHtml = `<div>Mã độc quyền · 3/12 – 15/12 Gõ riokupon trên TikTok – nhận mã giảm 30% Giảm 30% cho đơn từ 100K, tối đa 120K</div>`;
 const doraHtml = `
  <div>MoMo Hoàn Tiền Mua Sắm: bạn mới hoàn ngẫu nhiên đến 1.111.111đ đơn đầu</div><div>Đến 25/12/2026</div>
  <div>VPBank: trả góp 0% lãi suất trên TikTok Shop</div><div>Đến 31/12/2026</div>
  <div>VPBank Mastercard: giảm 500.000đ đơn từ 2.000.000đ ngày đôi</div><div>Đến 01/01/2027</div>
  <div>VPBank Mastercard: giảm 80.000đ đơn từ 400.000đ mỗi ngày</div><div>Đến 31/01/2027</div>
 `;
 const fetchImpl = async url => {
  if (url === TIKTOK_OFFER_SOURCES.vpbankPromo) return {status: 200, text: async () => vpHtml};
  if (url === TIKTOK_OFFER_SOURCES.ipriceWpApi) return {status: 200, text: async () => JSON.stringify(ipWp)};
  if (url === TIKTOK_OFFER_SOURCES.ipriceList) return {status: 200, text: async () => '<html></html>'};
  if (ipDetails[url]) return {status: 200, text: async () => ipDetails[url]};
  if (url === TIKTOK_OFFER_SOURCES.riokuponPage) return {status: 200, text: async () => rioHtml};
  if (url === TIKTOK_OFFER_SOURCES.dealngonPage) return {status: 200, text: async () => REAL_DEALNGON_HTML};
  if (url === TIKTOK_OFFER_SOURCES.dorabotPage) return {status: 200, text: async () => doraHtml};
  return {status: 404, text: async () => ''};
 };

 const res = await runTikTokOffersJob({
  outDir: 'state/inbox/tiktokshop/__test-isolated-0612__',
  now: NOW_0612,
  fetchImpl,
  write: false,
  accessTradeToken: ''
 });
 assert.equal(res.ok, true);
 assert.equal(res.code, 'OK_DEGRADED');
 assert.equal(res.count, 9);
 assert.equal(res.freshness.status, 'OK_DEGRADED');
 const floorWarn = res.warnings.find(w => w.reason === 'BELOW_TARGET_MIN_OFFERS');
 assert.ok(floorWarn);
 assert.doesNotMatch(floorWarn.notice, /!|hoa\s*h[oồ]ng/iu);
 const expiredDrops = res.dropped.filter(d => d.drop === 'EXPIRED_OR_INVALID_DATE');
 assert.equal(expiredDrops.length, 1);
});
