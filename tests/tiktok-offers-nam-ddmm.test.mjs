// 07/12 (TĐH soát v2-va-ma-tiktok-p0-p1-r2 & r3): hạn ghi DD/MM không năm phải lấy đúng năm; số tiền không bắt nhầm từ mã như TT50K, 2026D; chặn thẻ % thiếu trần & giữ slug cũ Riokupon; chặn bài tổng hợp 12.12 & rò partner trên DealNgon.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDealNgonTikTokHtml, parseRiokuponTikTokHtml, parseVndAmount, TIKTOK_OFFER_SOURCES} from '../scripts/tiktok-offers-job.mjs';

const card = (han) => `<div><h3>Giảm 50K đơn TikTok Shop từ 500K khi thanh toán thẻ JCB</h3><p>Hạn sử dụng: ${han}</p><p>Áp dụng trên TikTok Shop.</p></div>`;
const DEC_07 = Date.parse('2026-12-07T05:00:00Z');
const MAR_10 = Date.parse('2026-03-10T05:00:00Z');

test('tháng 12 gặp hạn 05/01 (không năm) thì là 05/01 năm sau, món còn giữ', () => {
 const {offers} = parseDealNgonTikTokHtml(card('05/01'), TIKTOK_OFFER_SOURCES.dealngonPage, {now: DEC_07});
 assert.equal(offers.length, 1);
 assert.ok(String(offers[0].expires_at).startsWith('2027-01-05'), offers[0].expires_at);
});

test('tháng 12 gặp hạn 20/12 (không năm) thì là năm nay', () => {
 const {offers} = parseDealNgonTikTokHtml(card('20/12'), TIKTOK_OFFER_SOURCES.dealngonPage, {now: DEC_07});
 assert.equal(offers.length, 1);
 assert.ok(String(offers[0].expires_at).startsWith('2026-12-20'), offers[0].expires_at);
});

test('tháng 3 gặp hạn 05/01 (không năm) thì là đã qua, không đẩy sang năm sau', () => {
 const {offers, dropped} = parseDealNgonTikTokHtml(card('05/01'), TIKTOK_OFFER_SOURCES.dealngonPage, {now: MAR_10});
 assert.equal(offers.length, 0);
 assert.ok(dropped.length >= 1);
});

test('số tiền không bắt nhầm từ mã chữ số', () => {
 assert.equal(parseVndAmount('mã TT50K'), null);
 assert.equal(parseVndAmount('nhập 2026D'), null);
 assert.equal(parseVndAmount('Giảm 50K'), 50000);
 assert.equal(parseVndAmount('giảm 15.000d'), 15000);
 assert.equal(parseVndAmount('80.000VNĐ'), 80000);
});

test('riokupon: không sinh thẻ giảm 30% thiếu trần song song thẻ có trần và gộp mảnh thẻ inline', () => {
 const htmlTwoBlocks = `
  <div>
   <p>Từ 3/12 đến 15/12/2026: Voucher TikTok Shop giảm 30%.</p>
   <p>3/12 - 15/12/2026</p>
   <ul>
    <li>Giảm 30% tối đa 120.000đ cho đơn từ 100.000đ</li>
   </ul>
  </div>
 `;
 const r1 = parseRiokuponTikTokHtml(htmlTwoBlocks, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07});
 assert.equal(r1.offers.length, 1);
 assert.equal(r1.offers[0].discount_pct, 30);
 assert.equal(r1.offers[0].max_discount_vnd, 120000);
 assert.equal(r1.offers[0].min_spend_vnd, 100000);
 assert.equal(r1.offers[0].upto, true);
 assert.ok(r1.dropped.some(d => d.drop === 'UNCAPPED_PERCENT_OFFER'));

 const htmlInlineSplit = `
  <div>
   <p>3/12 - 15/12/2026: <strong>Voucher giảm 30%</strong> <span>tối đa 120K</span> <span>cho đơn từ 100K</span></p>
  </div>
 `;
 const r2 = parseRiokuponTikTokHtml(htmlInlineSplit, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07});
 assert.equal(r2.offers.length, 1);
 assert.equal(r2.offers[0].max_discount_vnd, 120000);
 assert.equal(r2.offers[0].min_spend_vnd, 100000);
 assert.equal(r2.offers[0].upto, true);

 const htmlUptoSummaryAndDetail = `
  <div>
   <p>Từ 3/12 đến 15/12/2026: Voucher TikTok Shop giảm đến 30%.</p>
   <p>3/12 - 15/12/2026: Giảm 30% tối đa 120K cho đơn từ 100K.</p>
  </div>
 `;
 const r3 = parseRiokuponTikTokHtml(htmlUptoSummaryAndDetail, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07});
 assert.equal(r3.offers.length, 1);
 assert.equal(r3.offers[0].max_discount_vnd, 120000);

 const htmlUncappedOnly = `<div><p>3/12 - 15/12/2026: Voucher TikTok Shop giảm 30%.</p></div>`;
 const r4 = parseRiokuponTikTokHtml(htmlUncappedOnly, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07});
 assert.equal(r4.offers.length, 0);
 assert.ok(r4.dropped.some(d => d.drop === 'UNCAPPED_PERCENT_OFFER'));
});

test('riokupon: giữ nguyên slug cũ riokupon-tiktok-30pct-120000 và chỉ nối mức đơn khi trùng slug khác điều kiện', () => {
 const htmlSingle = `<div><p>3/12 - 15/12/2026: Giảm 30% tối đa 120.000đ cho đơn từ 100.000đ.</p></div>`;
 const r1 = parseRiokuponTikTokHtml(htmlSingle, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07});
 assert.equal(r1.offers.length, 1);
 assert.equal(r1.offers[0].slug, 'riokupon-tiktok-30pct-120000');
 assert.equal(r1.offers[0].id, 'tiktokshop:offer-riokupon-tiktok-30pct-120000');

 const htmlTwoMins = `
  <div>
   <p>3/12 - 15/12/2026</p>
   <ul>
    <li>Giảm 30% tối đa 120K cho đơn từ 100K</li>
    <li>Giảm 30% tối đa 120K cho đơn từ 300K</li>
   </ul>
  </div>
 `;
 const r2 = parseRiokuponTikTokHtml(htmlTwoMins, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07});
 assert.equal(r2.offers.length, 2);
 assert.equal(r2.offers[0].slug, 'riokupon-tiktok-30pct-120000');
 assert.equal(r2.offers[1].slug, 'riokupon-tiktok-30pct-120000-300000');
});

test('dealngon: loại tiêu đề bài tổng hợp 12.12 Flash Sale 90% và không rò partner VPBank sang thẻ sau', () => {
 const html = `
  <div>
   <h3>Giảm 80K đơn TikTok Shop từ 400K khi thanh toán thẻ VPBank</h3>
   <p>Hạn sử dụng: 31/01/2027</p>
   <p>Điều kiện áp dụng</p>
   <p>Áp dụng cho chủ thẻ tín dụng VPBank Mastercard trên TikTok Shop.</p>
   <a>Xem ngay</a>
  </div>
  <div>
   <h3>TikTok Shop 12.12 Sale To Chốt Năm tung Voucher 12TR và Flash Sale 90%</h3>
   <p>Hạn sử dụng: 15/12/2026</p>
   <p>Điều kiện áp dụng</p>
   <p>Lưu ưu đãi tại Trung tâm Voucher trên ứng dụng TikTok Shop từ 03/12 đến 15/12/2026 (khung giờ vàng 0h–2h, 12h–14h, 20h–23h) để săn Voucher toàn sàn đến 12TR, Freeship Extra đơn từ 0Đ và Flash Sale đến 90%.</p>
   <a>Xem ngay</a>
  </div>
  <div>
   <h3>Giảm 500K đơn TikTok Shop từ 2TR thẻ VPBank</h3>
   <p>Hạn sử dụng: 31/01/2027</p>
   <p>Áp dụng cho chủ thẻ tín dụng VPBank Mastercard trên TikTok Shop.</p>
  </div>
  <div>
   <h3>Voucher TikTok Shop giảm 35K cho đơn từ 199K</h3>
   <p>Hạn sử dụng: 20/12/2026</p>
   <p>Điều kiện áp dụng</p>
   <p>Áp dụng cho đơn hàng trên ứng dụng TikTok Shop.</p>
  </div>
 `;
 const {offers, dropped} = parseDealNgonTikTokHtml(html, TIKTOK_OFFER_SOURCES.dealngonPage, {now: DEC_07});
 assert.ok(offers.every(o => !/12\.12|flash\s*sale\s*90%/iu.test(o.title)));
 assert.ok(offers.every(o => o.discount_pct !== 90));
 assert.ok(dropped.some(d => d.drop === 'CAMPAIGN_ROUNDUP_NOT_VOUCHER'));

 const vpb80 = offers.find(o => o.discount_vnd === 80000);
 assert.ok(vpb80);
 assert.equal(vpb80.partner, 'VPBank');

 const plain35 = offers.find(o => o.discount_vnd === 35000);
 assert.ok(plain35);
 assert.equal(plain35.partner ?? null, null);
 assert.equal(plain35.is_freeship, false);

 // An toàn với dữ liệu null/undefined/rỗng
 assert.deepEqual(parseDealNgonTikTokHtml(null, TIKTOK_OFFER_SOURCES.dealngonPage, {now: DEC_07}).offers, []);
 assert.deepEqual(parseRiokuponTikTokHtml(undefined, TIKTOK_OFFER_SOURCES.riokuponPage, {now: DEC_07}).offers, []);
});
