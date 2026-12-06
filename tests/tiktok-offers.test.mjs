import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {
 parseDealNgonTikTokHtml,
 parseDorabotTikTokHtml,
 parseIpriceTikTokDetailHtml,
 parseIpriceTikTokListHtml,
 parseIpriceTikTokWpJson,
 parseRiokuponTikTokHtml,
 parseVpbankTikTokOffersHtml,
 runTikTokOffersJob,
 TIKTOK_OFFER_SOURCES,
 TIKTOK_OFFERS_SCHEMA,
 wrapTikTokAffiliateUrl
} from '../scripts/tiktok-offers-job.mjs';

const NOW = Date.parse('2026-12-02T12:00:00.000Z'); // 19:00 UTC+7

test('parseIpriceTikTokListHtml and DetailHtml extract real countdown expiry, shop.tiktok.com URL, and reject expired or <=6h offers', () => {
 const listHtml = `
  <div class="rh_offer_list defdealtype">
   <h2><a href="https://iprice.vn/o-nha-mua-sam/jcb-50k/">[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</a></h2>
   <a href="https://grogu.cmv.one/x?url=https%3A%2F%2Fshop.tiktok.com%2Fview%2Fproduct%2F1730094801306683696%2F%3Fregion%3DVN">Go</a>
  </div>
  <div class="rh_offer_list defdealtype">
   <h2><a href="https://iprice.vn/o-nha-mua-sam/deal-1k/">Khuyến mãi TikTok Shop chỉ từ 1K loạt deal flash sale</a></h2>
  </div>`;
 const cards = parseIpriceTikTokListHtml(listHtml);
 assert.equal(cards.length, 2);
 assert.equal(cards[0].dest, 'https://shop.tiktok.com/view/product/1730094801306683696/?region=VN');

 const validDetail = `
  <h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1>
  <div class="countdown_dashboard" data-day="31" data-month="12" data-year="2026" data-hour="12" data-min="00"></div>`;
 const ok = parseIpriceTikTokDetailHtml(validDetail, cards[0], {now: NOW});
 assert.ok(ok.offer);
 assert.equal(ok.offer.discount_vnd, 50000);
 assert.equal(ok.offer.min_spend_vnd, 500000);
 assert.equal(ok.offer.partner, 'JCB');
 assert.equal(ok.offer.code, null);
 assert.equal(ok.offer.source, 'iprice.vn');
 assert.equal(ok.offer.expires_at, '2026-12-31T05:00:00.000Z');
 assert.match(ok.offer.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/6648523843406889655\?url=/);
 assert.equal(guardRecord({platform: 'tiktokshop', product_url: ok.offer.destination_url, aff_link: ok.offer.affiliate_url, observed_at: ok.offer.observed_at, expires_at: ok.offer.expires_at}, {now: NOW}).status, 'AVAILABLE');

 // Policy: expired drops EXPIRED_OR_INVALID_DATE; <=6h drops EXPIRES_WITHIN_24H; >6h (even <24h) is kept
 const expiredDetail = `<h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1><div data-day="01" data-month="12" data-year="2026" data-hour="12" data-min="00"></div>`;
 assert.equal(parseIpriceTikTokDetailHtml(expiredDetail, cards[0], {now: NOW}).drop, 'EXPIRED_OR_INVALID_DATE');
 const soonDetail = `<h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1><div data-day="03" data-month="12" data-year="2026" data-hour="10" data-min="00"></div>`;
 const soonKept = parseIpriceTikTokDetailHtml(soonDetail, cards[0], {now: NOW});
 assert.ok(soonKept.offer);
 assert.equal(soonKept.offer.expires_within_24h, true);
 assert.equal(soonKept.offer.expires_tonight, false);
 const under6hDetail = `<h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1><div data-day="03" data-month="12" data-year="2026" data-hour="00" data-min="30"></div>`;
 assert.equal(parseIpriceTikTokDetailHtml(under6hDetail, cards[0], {now: NOW}).drop, 'EXPIRES_WITHIN_24H');
 const noDiscDetail = `<h1>Khuyến mãi TikTok Shop chỉ từ 1K loạt deal flash sale</h1><div data-day="31" data-month="12" data-year="2026" data-hour="12" data-min="00"></div>`;
 assert.equal(parseIpriceTikTokDetailHtml(noDiscDetail, cards[1], {now: NOW}).drop, 'BENEFIT_MISSING_OR_TOO_SMALL');
});

test('expiry window keeps offers expiring 23:59 tonight at 16:10, drops at 18:30 as EXPIRES_WITHIN_24H, and drops expired as EXPIRED_OR_INVALID_DATE', () => {
 const at1610 = Date.parse('2026-12-06T16:10:00+07:00');
 const at1830 = Date.parse('2026-12-06T18:30:00+07:00');
 const afterExpiry = Date.parse('2026-12-07T00:05:00+07:00');
 const card = {pageUrl: 'https://iprice.vn/o-nha-mua-sam/tonight-offer/', title: '', dest: 'https://shop.tiktok.com/view/product/1730094801306683696/?region=VN'};
 const tonightDetail = `<h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1><div data-day="06" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>`;

 const kept1610 = parseIpriceTikTokDetailHtml(tonightDetail, card, {now: at1610});
 assert.ok(kept1610.offer);
 assert.equal(kept1610.offer.expires_at, '2026-12-06T16:59:00.000Z');
 assert.equal(kept1610.offer.expires_at_vn, '23:59 06/12/2026');
 assert.equal(kept1610.offer.expires_within_24h, true);
 assert.equal(kept1610.offer.expires_tonight, true);
 assert.equal(kept1610.offer.expiry_badge, 'Hết hạn tối nay lúc 23:59');

 const dropped1830 = parseIpriceTikTokDetailHtml(tonightDetail, card, {now: at1830});
 assert.equal(dropped1830.drop, 'EXPIRES_WITHIN_24H');
 assert.equal(dropped1830.expires_at, '2026-12-06T16:59:00.000Z');

 const droppedExpired = parseIpriceTikTokDetailHtml(tonightDetail, card, {now: afterExpiry});
 assert.equal(droppedExpired.drop, 'EXPIRED_OR_INVALID_DATE');

 const dgTonightHtml = `<div><h3>Giảm 50K đơn TikTok Shop từ 500K khi thanh toán thẻ JCB</h3><p>Hạn sử dụng: 06/12/2026</p><p>Áp dụng toàn sàn.</p></div>`;
 const dg1610 = parseDealNgonTikTokHtml(dgTonightHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: at1610});
 assert.equal(dg1610.offers.length, 1);
 assert.equal(dg1610.offers[0].expires_tonight, true);
 assert.equal(dg1610.offers[0].expires_at_vn, '23:59 06/12/2026');
 assert.equal(dg1610.offers[0].expiry_badge, 'Hết hạn tối nay lúc 23:59');

 const dg1830 = parseDealNgonTikTokHtml(dgTonightHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: at1830});
 assert.equal(dg1830.offers.length, 0);
 assert.equal(dg1830.dropped[0].drop, 'EXPIRES_WITHIN_24H');

 const dgExpired = parseDealNgonTikTokHtml(dgTonightHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: afterExpiry});
 assert.equal(dgExpired.offers.length, 0);
 assert.equal(dgExpired.dropped[0].drop, 'EXPIRED_OR_INVALID_DATE');
});

test('parseVpbankTikTokOffersHtml decodes Vietnamese HTML entities and extracts official daily + double-day offers', () => {
 const vpHtml = `
  <div>6. Ưu đ&atilde;i TikTok Shop</div>
  <p>- Ưu đ&atilde;i mỗi ng&agrave;y: Giảm 80.000VNĐ cho h&oacute;a đơn từ 400.000VNĐ - &Aacute;p dụng từ ng&agrave;y 15/11/2026 - 31/01/2027</p>
  <p>- Ưu đ&atilde;i ng&agrave;y đ&ocirc;i: Giảm 500.000VNĐ cho h&oacute;a đơn từ 2.000.000VNĐ &ndash; &Aacute;p dụng c&aacute;c ng&agrave;y 11/11/2026, 12/12/2026, 01/01/2027</p>
  <div>7. Ưu đ&atilde;i Tap&amp;Pay tại CellphoneS</div>`;
 const res = parseVpbankTikTokOffersHtml(vpHtml, TIKTOK_OFFER_SOURCES.vpbankPromo, {now: NOW});
 assert.equal(res.offers.length, 2);
 assert.equal(res.offers[0].source, 'vpbank.com.vn');
 assert.equal(res.offers[0].discount_vnd, 80000);
 assert.equal(res.offers[0].min_spend_vnd, 400000);
 assert.equal(res.offers[0].expires_at, '2027-01-31T16:59:59.000Z');
 assert.equal(res.offers[1].discount_vnd, 500000);
 assert.equal(res.offers[1].min_spend_vnd, 2000000);
 assert.equal(res.offers[1].expires_at, '2027-01-01T16:59:59.000Z');
});

test('parseDealNgonTikTokHtml and parseRiokuponTikTokHtml enforce expiry, reject new-user-only offers, and wrap approved AT links', () => {
 const dgHtml = `
  <div><h3>Giảm 50K đơn TikTok Shop từ 500K khi thanh toán thẻ JCB</h3><p>🕒 Hạn sử dụng: 30/12/2026</p><p>Áp dụng khi thanh toán thẻ JCB.</p></div>
  <div><h3>Hoàn tiền đến 1,11TR cho bạn mới chốt đơn TikTok Shop qua MoMo</h3><p>🕒 Hạn sử dụng: 31/12/2026</p><p>Chỉ dành cho bạn mới.</p></div>
  <div><h3>Giảm 100K đơn TikTok Shop cũ</h3><p>🕒 Hạn sử dụng: 01/12/2026</p><p>Đã hết hạn.</p></div>`;
 const dg = parseDealNgonTikTokHtml(dgHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: NOW});
 assert.equal(dg.offers.length, 1);
 assert.equal(dg.offers[0].discount_vnd, 50000);
 assert.equal(dg.dropped.some(d => d.drop === 'NEW_USER_ONLY'), true);
 assert.equal(dg.dropped.some(d => d.drop === 'EXPIRED_OR_INVALID_DATE'), true);

 const rioHtml = `<div>3/12 – 15/12 Gõ riokupon trên TikTok – Giảm 30% cho đơn từ 100K, tối đa 120K</div>`;
 const rio = parseRiokuponTikTokHtml(rioHtml, TIKTOK_OFFER_SOURCES.riokuponPage, {now: NOW});
 assert.equal(rio.offers.length, 1);
 assert.equal(rio.offers[0].discount_pct, 30);
 assert.equal(rio.offers[0].max_discount_vnd, 120000);
 assert.equal(rio.offers[0].min_spend_vnd, 100000);
 assert.equal(rio.offers[0].expires_at, '2026-12-15T16:59:59.000Z');

 const wrapped = wrapTikTokAffiliateUrl('https://shop.tiktok.com/view/product/1730094801306683696/?region=VN');
 assert.ok(wrapped);
 assert.match(wrapped.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/6648523843406889655\?url=/);
});

test('runTikTokOffersJob deduplicates official VPBank over DealNgon, isolates AT 403/0-rows, writes >=10 offers, and holds <10', async () => {
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-tiktok-offers-'));
 try {
  const ipCards = Array.from({length: 8}, (_, i) => `
   <div class="rh_offer_list defdealtype">
    <h2><a href="https://iprice.vn/o-nha-mua-sam/offer-${i + 1}/">Voucher TikTok Shop giảm ${15 + i * 5}% ngành hàng ${i + 1}</a></h2>
    <a href="https://grogu.cmv.one/x?url=https%3A%2F%2Fshop.tiktok.com%2Fview%2Fproduct%2F17300948013066836${10 + i}%2F%3Fregion%3DVN">Go</a>
   </div>`).join('');
  const vpHtml = `
   <div>6. Ưu đ&atilde;i TikTok Shop</div>
   <p>- Ưu đ&atilde;i mỗi ng&agrave;y: Giảm 80.000VNĐ cho h&oacute;a đơn từ 400.000VNĐ - &Aacute;p dụng từ ng&agrave;y 15/11/2026 - 31/01/2027</p>
   <p>- Ưu đ&atilde;i ng&agrave;y đ&ocirc;i: Giảm 500.000VNĐ cho h&oacute;a đơn từ 2.000.000VNĐ &ndash; &Aacute;p dụng c&aacute;c ng&agrave;y 12/12/2026, 01/01/2027</p>`;
  const dgHtml = `
   <div><h3>Giảm 80K mỗi ngày đơn từ 400K thẻ tín dụng VPBank Mastercard tại TikTok Shop</h3><p>🕒 Hạn sử dụng: 31/01/2027</p><p>Trùng VPBank.</p></div>`;
  const rioHtml = `<div>3/12 – 15/12 Giảm 30% cho đơn từ 100K, tối đa 120K</div>`;

  const okRes = await runTikTokOffersJob({
   outDir: tmpDir,
   now: NOW,
   accessTradeToken: 'bad-token',
   sleepImpl: async () => {},
   fetchImpl: async url => {
    if (url.includes('api.accesstrade.vn')) return {status: 403, text: async () => ''};
    if (url === TIKTOK_OFFER_SOURCES.vpbankPromo) return {status: 200, text: async () => vpHtml};
    if (url === TIKTOK_OFFER_SOURCES.ipriceList) return {status: 200, text: async () => ipCards};
    if (url.startsWith('https://iprice.vn/o-nha-mua-sam/offer-')) {
     const idx = url.match(/offer-(\d+)/)[1];
     return {status: 200, text: async () => `<h1>Voucher TikTok Shop giảm ${10 + Number(idx) * 5}% ngành hàng ${idx}</h1><div data-day="20" data-month="12" data-year="2026" data-hour="12" data-min="00"></div>`};
    }
    if (url === TIKTOK_OFFER_SOURCES.riokuponPage) return {status: 200, text: async () => rioHtml};
    if (url === TIKTOK_OFFER_SOURCES.dealngonPage) return {status: 200, text: async () => dgHtml};
    return {status: 404, text: async () => ''};
   }
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.code, 'OK');
  assert.equal(okRes.count, 11);
  assert.equal(okRes.offers.filter(o => o.discount_vnd === 80000).length, 1);
  assert.equal(okRes.offers.find(o => o.discount_vnd === 80000).source, 'vpbank.com.vn');
  assert.equal(fs.existsSync(okRes.file), true);
  const disk = JSON.parse(fs.readFileSync(okRes.file, 'utf8'));
  assert.equal(disk.schema, TIKTOK_OFFERS_SCHEMA);
  assert.equal(disk.offers.length, 11);

  // Circuit breaker: < 10 offers MUST return ok=false and NOT overwrite existing file
  const failRes = await runTikTokOffersJob({
   outDir: tmpDir,
   now: NOW,
   accessTradeToken: '',
   sleepImpl: async () => {},
   fetchImpl: async () => ({status: 200, text: async () => '<html>empty</html>'})
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.code, 'ZERO_OFFERS');
  assert.equal(JSON.parse(fs.readFileSync(okRes.file, 'utf8')).offers.length, 11);
 } finally {
  fs.rmSync(tmpDir, {recursive: true, force: true});
 }
});

test('v2 hardening: WP REST discovery skips expired taxonomy, retries transient timeouts, falls back to previous URLs, and parses Dorabot backup', async () => {
 // 1. parseIpriceTikTokWpJson skips offerexpiration != []
 const wpCards = parseIpriceTikTokWpJson([
  {link: 'https://iprice.vn/o-nha-mua-sam/active-1/', title: {rendered: '[12.12 Sale] Khuyến mãi TikTok Shop giảm đến 90%'}, offerexpiration: []},
  {link: 'https://iprice.vn/o-nha-mua-sam/expired-1/', title: {rendered: 'Voucher cũ đã hết hạn giảm 50%'}, offerexpiration: [133]}
 ]);
 assert.equal(wpCards.length, 1);
 assert.equal(wpCards[0].pageUrl, 'https://iprice.vn/o-nha-mua-sam/active-1/');

 // 2. parseDorabotTikTokHtml parses VPBank offers and rejects new-user MoMo
 const dbHtml = `
  <div>MoMo Hoàn Tiền Mua Sắm: bạn mới hoàn ngẫu nhiên đến 1.111.111đ đơn đầu</div><div>Đến 25/12/2026</div>
  <div>VPBank Mastercard: giảm 80.000đ đơn từ 400.000đ mỗi ngày</div><div>Đơn từ 400k</div><div>Đến 31/01/2027</div>
  <div>VPBank Mastercard: giảm 500.000đ đơn từ 2.000.000đ ngày đôi</div><div>Đơn từ 2 triệu</div><div>Đến 01/01/2027</div>`;
 const dbParsed = parseDorabotTikTokHtml(dbHtml, TIKTOK_OFFER_SOURCES.dorabotPage, {now: NOW});
 assert.equal(dbParsed.offers.length, 2);
 assert.equal(dbParsed.dropped.some(d => d.drop === 'NEW_USER_ONLY'), true);

 // 3. Retry succeeds after transient abort on WP REST & detail pages without losing offers
 const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-tiktok-v2-'));
 try {
  const attempts = new Map();
  const wpJson = JSON.stringify(Array.from({length: 10}, (_, i) => ({
   link: `https://iprice.vn/o-nha-mua-sam/retry-${i + 1}/`,
   title: {rendered: `Voucher TikTok Shop giảm ${15 + i * 5}% nhóm ${i + 1}`},
   offerexpiration: []
  })));
  const res = await runTikTokOffersJob({
   outDir: tmpDir,
   now: NOW,
   accessTradeToken: '',
   sleepImpl: async () => {},
   retries: 2,
   detailConcurrency: 3,
   fetchImpl: async url => {
    const n = (attempts.get(url) || 0) + 1;
    attempts.set(url, n);
    if (url === TIKTOK_OFFER_SOURCES.ipriceWpApi && n === 1) throw new Error('This operation was aborted');
    if (url === TIKTOK_OFFER_SOURCES.ipriceWpApi) return {status: 200, text: async () => wpJson};
    if (url.startsWith('https://iprice.vn/o-nha-mua-sam/retry-')) {
     if (n === 1) throw new Error('This operation was aborted');
     const idx = url.match(/retry-(\d+)/)[1];
     return {status: 200, text: async () => `<h1>Voucher TikTok Shop giảm ${10 + Number(idx) * 5}% nhóm ${idx}</h1><div data-day="28" data-month="12" data-year="2026" data-hour="12" data-min="00"></div>`};
    }
    return {status: 404, text: async () => ''};
   }
  });
  assert.equal(res.ok, true);
  assert.equal(res.count, 10);
  assert.equal(res.sourceStats.iprice_tiktok.via, 'WP_REST');
 } finally {
  fs.rmSync(tmpDir, {recursive: true, force: true});
 }
});
