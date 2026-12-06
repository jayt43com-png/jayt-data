import test from 'node:test';
import assert from 'node:assert/strict';
import {
 classifyExpiry,
 DEFAULT_MIN_TIKTOK_OFFERS,
 describeOfferExpiry,
 evaluateFreshnessContract,
 isValidFutureExpiry,
 MIN_REMAINING_MS,
 parseDealNgonTikTokHtml,
 parseIpriceTikTokDetailHtml,
 TIKTOK_OFFER_SOURCES,
 vnEndOfDayIso
} from '../scripts/tiktok-offers-job.mjs';
import {validateExportedBundle} from '../scripts/export-studio-bundle.mjs';

function extractValidationErrors(result) {
 if (Array.isArray(result)) return result;
 if (Array.isArray(result?.errors)) return result.errors;
 return null;
}

test('classifyExpiry and isValidFutureExpiry enforce 6h minimum floor and split EXPIRES_WITHIN_24H from EXPIRED_OR_INVALID_DATE', () => {
 assert.equal(DEFAULT_MIN_TIKTOK_OFFERS, 10);
 assert.equal(MIN_REMAINING_MS, 6 * 3600000);

 const expTonight = vnEndOfDayIso(6, 12, 2026); // 2026-12-06 23:59:59 +07:00
 const at1610 = Date.parse('2026-12-06T16:10:00+07:00');
 const at175958 = Date.parse('2026-12-06T17:59:58+07:00'); // 6h00m01s remaining
 const at175959 = Date.parse('2026-12-06T17:59:59+07:00'); // exact 6h boundary
 const at1830 = Date.parse('2026-12-06T18:30:00+07:00'); // 5h29m59s remaining
 const at0005Next = Date.parse('2026-12-07T00:05:00+07:00');

 assert.equal(classifyExpiry(expTonight, at1610), 'VALID');
 assert.equal(isValidFutureExpiry(expTonight, at1610), true);

 assert.equal(classifyExpiry(expTonight, at175958), 'VALID');
 assert.equal(isValidFutureExpiry(expTonight, at175958), true);

 assert.equal(classifyExpiry(expTonight, at175959), 'EXPIRES_WITHIN_24H');
 assert.equal(isValidFutureExpiry(expTonight, at175959), false);

 assert.equal(classifyExpiry(expTonight, at1830), 'EXPIRES_WITHIN_24H');
 assert.equal(isValidFutureExpiry(expTonight, at1830), false);

 assert.equal(classifyExpiry(expTonight, at0005Next), 'EXPIRED_OR_INVALID_DATE');
 assert.equal(classifyExpiry(null, at1610), 'EXPIRED_OR_INVALID_DATE');
 assert.equal(classifyExpiry(undefined, at1610), 'EXPIRED_OR_INVALID_DATE');
 assert.equal(classifyExpiry('not-a-date', at1610), 'EXPIRED_OR_INVALID_DATE');
 assert.equal(classifyExpiry('2029-12-31T16:59:59.000Z', at1610), 'EXPIRED_OR_INVALID_DATE');
});

test('describeOfferExpiry reports real +07:00 time for tonight, midnight, tomorrow, long-horizon, and null inputs', () => {
 const at1610 = Date.parse('2026-12-06T16:10:00+07:00');

 const tonight2359 = describeOfferExpiry('2026-12-06T16:59:59.000Z', at1610);
 assert.equal(tonight2359.expires_at_vn, '23:59 06/12/2026');
 assert.equal(tonight2359.expires_within_24h, true);
 assert.equal(tonight2359.expires_tonight, true);
 assert.equal(tonight2359.expiry_badge, 'Hết hạn tối nay lúc 23:59');

 const tonightMidnight = describeOfferExpiry('2026-12-06T17:00:00.000Z', at1610);
 assert.equal(tonightMidnight.expires_at_vn, '00:00 07/12/2026');
 assert.equal(tonightMidnight.expires_within_24h, true);
 assert.equal(tonightMidnight.expires_tonight, true);
 assert.equal(tonightMidnight.expiry_badge, 'Hết hạn tối nay lúc 00:00 07/12');

 const tomorrowMorning = describeOfferExpiry('2026-12-07T03:00:00.000Z', at1610);
 assert.equal(tomorrowMorning.expires_within_24h, true);
 assert.equal(tomorrowMorning.expires_tonight, false);
 assert.equal(tomorrowMorning.expiry_badge, 'Hết hạn lúc 10:00 07/12');

 const longHorizon = describeOfferExpiry('2026-12-31T05:00:00.000Z', at1610);
 assert.equal(longHorizon.expires_within_24h, false);
 assert.equal(longHorizon.expires_tonight, false);
 assert.equal(longHorizon.expiry_badge, null);

 const missing = describeOfferExpiry(null, at1610);
 assert.deepEqual(missing, {expires_at_vn: null, expires_within_24h: false, expires_tonight: false, expiry_badge: null});
});

test('parsers and evaluateFreshnessContract honor 6h window without network calls', () => {
 const at1610 = Date.parse('2026-12-06T16:10:00+07:00');
 const at1830 = Date.parse('2026-12-06T18:30:00+07:00');
 const afterExpiry = Date.parse('2026-12-07T00:05:00+07:00');
 const card = {pageUrl: 'https://iprice.vn/o-nha-mua-sam/tonight-test/', title: '', dest: 'https://shop.tiktok.com/view/product/1730094801306683696/?region=VN'};
 const ipHtml = '<h1>[JCB] Voucher TikTok Shop giảm giá 50K đơn hàng từ 500K</h1><div data-day="06" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>';

 const res1610 = parseIpriceTikTokDetailHtml(ipHtml, card, {now: at1610});
 assert.ok(res1610.offer);
 assert.equal(res1610.offer.expires_tonight, true);
 assert.equal(res1610.offer.expiry_badge, 'Hết hạn tối nay lúc 23:59');

 assert.equal(parseIpriceTikTokDetailHtml(ipHtml, card, {now: at1830}).drop, 'EXPIRES_WITHIN_24H');
 assert.equal(parseIpriceTikTokDetailHtml(ipHtml, card, {now: afterExpiry}).drop, 'EXPIRED_OR_INVALID_DATE');

 const dgHtml = '<div><h3>Giảm 50K đơn TikTok Shop từ 500K khi thanh toán thẻ JCB</h3><p>Hạn sử dụng: 06/12/2026</p><p>Áp dụng trên TikTok Shop.</p></div>';
 assert.equal(parseDealNgonTikTokHtml(dgHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: at1610}).offers.length, 1);
 assert.equal(parseDealNgonTikTokHtml(dgHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: at1830}).dropped[0].drop, 'EXPIRES_WITHIN_24H');
 assert.equal(parseDealNgonTikTokHtml(dgHtml, TIKTOK_OFFER_SOURCES.dealngonPage, {now: afterExpiry}).dropped[0].drop, 'EXPIRED_OR_INVALID_DATE');

 const offers = Array.from({length: 10}, (_, i) => ({
  id: `tiktokshop:offer-tonight-${i}`,
  title: `Ưu đãi TikTok Shop ${i}`,
  expires_at: i === 0 ? '2026-12-06T16:59:59.000Z' : '2026-12-31T05:00:00.000Z'
 }));
 const sourceStats = {vpbank_official: {status: 200}, iprice_tiktok: {status: 200, via: 'WP_REST'}};

 const fresh1610 = evaluateFreshnessContract({now: at1610, offers, sourceStats});
 assert.equal(fresh1610.contract_violation, false);
 assert.equal(fresh1610.status, 'OK_CHANGED');

 const fresh1830 = evaluateFreshnessContract({now: at1830, offers, sourceStats});
 assert.equal(fresh1830.contract_violation, true);
 assert.equal(fresh1830.reason, 'EXPIRED_OFFER_IN_OUTPUT');
});

test('validateExportedBundle allows >6h only for vouchers-tiktokshop and keeps 24h gate for deals, books, and other voucher shelves', () => {
 const expTonightIso = vnEndOfDayIso(6, 12, 2026); // 2026-12-06 23:59:59 +07:00
 const at1610Ms = Date.parse('2026-12-06T16:10:00+07:00');
 const at1610Iso = new Date(at1610Ms).toISOString();
 const at175959Ms = Date.parse('2026-12-06T17:59:59+07:00');
 const at175959Iso = new Date(at175959Ms).toISOString();
 const at1830Ms = Date.parse('2026-12-06T18:30:00+07:00');
 const at1830Iso = new Date(at1830Ms).toISOString();

 const makeBundle = (genIso, shelves) => ({
  generatedAt: genIso,
  routes: [],
  snapshot: {
   schema: 'site-snapshot-v1',
   fixtureOnly: false,
   generatedAt: genIso,
   shelves,
   bestCouponByBasket: {}
  }
 });

 const res1610 = validateExportedBundle(makeBundle(at1610Iso, [
  {
   id: 'vouchers-tiktokshop',
   items: [{id: 'tk-tonight', goPath: '/go/snapshot-tk1', source: {checkedAt: at1610Iso}, expiresAt: expTonightIso}]
  },
  {
   id: 'deals',
   items: [
    {id: 'deal-under-24h', goPath: '/go/snapshot-d1', image: '/assets/deals/d1.jpg', media: {src: '/assets/deals/d1.jpg'}, source: {checkedAt: at1610Iso}, expiresAt: '2026-12-07T08:00:00.000Z'},
    {id: 'deal-over-24h', goPath: '/go/snapshot-d2', image: '/assets/deals/d2.jpg', media: {src: '/assets/deals/d2.jpg'}, source: {checkedAt: at1610Iso}, expiresAt: '2026-12-08T09:10:00.000Z'}
   ]
  },
  {
   id: 'books',
   items: [{id: 'book-under-24h', goPath: '/go/snapshot-b1', source: {checkedAt: at1610Iso}, expiresAt: expTonightIso}]
  },
  {
   id: 'vouchers-shopee',
   items: [{id: 'shopee-under-24h', goPath: '/go/snapshot-s1', source: {checkedAt: at1610Iso}, expiresAt: expTonightIso}]
  }
 ]), {now: at1610Ms});
 const err1610 = extractValidationErrors(res1610);
 assert.ok(err1610, 'validateExportedBundle should return errors list');
 assert.equal(err1610.includes('SHELF_EXPIRES_TOO_SOON:tk-tonight'), false);
 assert.equal(err1610.includes('SHELF_EXPIRES_TOO_SOON:deal-over-24h'), false);
 assert.equal(err1610.includes('SHELF_EXPIRES_TOO_SOON:deal-under-24h'), true);
 assert.equal(err1610.includes('SHELF_EXPIRES_TOO_SOON:book-under-24h'), true);
 assert.equal(err1610.includes('SHELF_EXPIRES_TOO_SOON:shopee-under-24h'), true);

 const resExact6h = validateExportedBundle(makeBundle(at175959Iso, [
  {
   id: 'vouchers-tiktokshop',
   items: [{id: 'tk-exact-6h', goPath: '/go/snapshot-tk2', source: {checkedAt: at175959Iso}, expiresAt: expTonightIso}]
  }
 ]), {now: at175959Ms});
 const errExact6h = extractValidationErrors(resExact6h);
 assert.ok(errExact6h);
 assert.equal(errExact6h.includes('SHELF_EXPIRES_TOO_SOON:tk-exact-6h'), true);

 const res1830 = validateExportedBundle(makeBundle(at1830Iso, [
  {
   id: 'vouchers-tiktokshop',
   items: [{id: 'tk-under-6h', goPath: '/go/snapshot-tk3', source: {checkedAt: at1830Iso}, expiresAt: expTonightIso}]
  }
 ]), {now: at1830Ms});
 const err1830 = extractValidationErrors(res1830);
 assert.ok(err1830);
 assert.equal(err1830.includes('SHELF_EXPIRES_TOO_SOON:tk-under-6h'), true);
});
