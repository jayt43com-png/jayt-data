import test from 'node:test';
import assert from 'node:assert/strict';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const {eligibleDailyOffers, buildDailyPicks, plainText, dailyOfferList} = await import(process.env.DAILY_PICKS_MODULE || '../lib/daily-picks.mjs');
const now = Date.parse('2026-11-08T01:00:00Z');
const hour = 3600000;
const iso = value => new Date(value).toISOString();
function coupon(patch = {}) {
 const channel = permissions.channels.shopee;
 const source = `https://${channel.domain}/fixture-only`;
 const affiliate = `https://go.isclix.com/deep_link/${permissions.publisherId}/${channel.campaignId}?url=${encodeURIComponent(source)}`;
 return {id: 'fixture', platform: 'shopee', name: 'Mẫu kiểm thử', source_url: source, affiliate_url: affiliate,
  source: 'fixture', observed_at: iso(now - hour), expires_at: iso(now + hour),
  redirectEvidence: {affiliate_url: affiliate, final_url: `${source}?tracking=fixture`, observed_at: iso(now - hour),
   publisher_id: permissions.publisherId, tracking: {parameter: 'tracking', value: 'fixture'}},
  code: 'FIXTURE', description: 'Điều kiện mẫu', minimum_spend: 100000, discount_value: 20000, ...patch};
}
const select = rows => eligibleDailyOffers({coupons: rows}, {now});

test('voucher: đủ điều kiện -> giữ giá trị và link affiliate', () => {
 const result = select([coupon()]);
 assert.equal(result.coupons[0].savingVnd, 20000);
 assert.equal(result.coupons[0].minimumSpendVnd, 100000);
 assert.equal(result.coupons[0].sourceUrl, coupon().affiliate_url);
 assert.deepEqual(result.rejected, []);
});
test('voucher: thiếu điều kiện hoặc lợi ích sai -> loại', () => {
 for (const patch of [{code: ''}, {description: ''}, {minimum_spend: null}, {discount_value: 0}, {discount_value: 100001}, {discount_percentage: 101}]) {
  const result = select([coupon(patch)]);
  assert.equal(result.coupons.length, 0, JSON.stringify(patch));
  assert.equal(result.rejected.length, 1);
 }
});
test('voucher: ngưỡng giỏ và phần trăm ở biên -> tính đúng', () => {
 assert.equal(select([coupon({minimum_spend: 0, discount_percentage: 100, discount_value: undefined})]).coupons[0].savingVnd, 100000);
 assert.equal(select([coupon({minimum_spend: 100001})]).rejected[0].reason, 'COUPON_CONDITIONS_REQUIRED');
 assert.equal(select([coupon({discount_percentage: 10, discount_value: undefined, max_value: 5000})]).coupons[0].savingVnd, 5000);
});
test('thời gian: sát hạn hợp lệ, đúng hạn hoặc quá 48 giờ -> loại', () => {
 assert.equal(select([coupon({expires_at: iso(now + 1)})]).coupons[0].validUntil, iso(now + 1));
 assert.equal(select([coupon({expires_at: iso(now)})]).rejected[0].reason, 'EXPIRED_OR_INVALID_WINDOW');
 assert.equal(select([coupon({observed_at: iso(now - 48 * hour)})]).rejected[0].reason, 'STALE_OR_FUTURE');
 assert.equal(select([coupon({observed_at: iso(now - 48 * hour + 1)})]).coupons.length, 1);
});
test('dữ liệu hỏng: đầu vào và giỏ không hợp lệ -> báo lỗi rõ', () => {
 for (const value of [null, [], 'bad']) assert.throws(() => eligibleDailyOffers(value, {now}), /DAILY_INPUT_INVALID/);
 for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => eligibleDailyOffers({couponBasketVnd: value}, {now}), /COUPON_BASKET_INVALID/);
 assert.throws(() => eligibleDailyOffers({}, {now: NaN}), /DAILY_INPUT_INVALID/);
 assert.deepEqual(dailyOfferList({items: 'bad'}), []);
});
test('tải lớn: phần tử lỗi không che voucher hợp lệ và trùng mã chỉ giữ một', () => {
 const rows = Array.from({length: 2000}, () => null).concat([coupon(), coupon({id: 'another'})]);
 const result = select(rows);
 assert.equal(result.rejected.length, rows.length - 2);
 assert.deepEqual(result.coupons.map(item => item.id), ['fixture']);
 assert.equal(buildDailyPicks({coupons: rows}, {now}).page.coupons[0].savingVnd, 20000);
});
test('văn bản: chuẩn hóa dấu và từ chối liên kết hoặc thẻ', () => {
 assert.equal(plainText('  Giá\n tốt  '), 'Giá tốt');
 assert.equal(plainText('https://example.test'), '');
 assert.equal(plainText('<b>Giá</b>'), '');
 assert.equal(plainText('đẹp', 2), 'đẹ');
 assert.equal(plainText(null), '');
});
test('chứng cứ chuyển hướng: thiếu mã theo dõi hoặc sai link -> loại', () => {
 const row = coupon();
 for (const proof of [
  {...row.redirectEvidence, final_url: row.source_url},
  {...row.redirectEvidence, affiliate_url: 'https://example.test/'},
  {...row.redirectEvidence, observed_at: iso(now - 48 * hour)}
 ]) {
  const result = select([{...row, redirectEvidence: proof}]);
  assert.deepEqual(result.coupons, []);
  assert.equal(result.rejected[0].reason, 'REDIRECT_RECEIPT_REQUIRED');
 }
 assert.equal(select([row]).coupons[0].href, row.affiliate_url);
});
test('trang rỗng: không có ưu đãi -> công bố trạng thái thiếu chính xác', () => {
 const {page, diagnostics} = buildDailyPicks({}, {now});
 assert.equal(page.deal, null);
 assert.deepEqual(page.coupons, []);
 assert.deepEqual(diagnostics.missing, {deal: true, coupons: 2, danang: true});
 assert.equal(page.validUntil, '2026-11-08T17:00:00.000Z');
});

test('deal: giá hợp lệ và đủ bằng chứng -> chọn đúng mức tiết kiệm', () => {
 const row = {...coupon(), price_vnd: 60000, price_min_30d: 100000, evidence_label: 'Giá đáy đã kiểm'};
 const {page} = buildDailyPicks({deals: [row]}, {now});
 assert.equal(page.deal.priceVnd, 60000);
 assert.equal(page.deal.savingVnd, 40000);
 assert.equal(page.deal.href, row.affiliate_url);
});
test('deal: thiếu bằng chứng hoặc giá không giảm -> không chọn', () => {
 const row = {...coupon(), price_vnd: 60000, price_min_30d: 100000, evidence_label: 'Giá đáy đã kiểm'};
 for (const patch of [{price_min_30d: undefined}, {evidence_label: ''}, {price_min_30d: 60000}, {expires_at: null}]) {
  assert.equal(buildDailyPicks({deals: [{...row, ...patch}]}, {now}).page.deal, null);
 }
});
test('voucher: số tiền sát giỏ được nhận, vượt giỏ bị loại', () => {
 assert.equal(select([coupon({discount_value: 100000})]).coupons[0].savingVnd, 100000);
 assert.equal(select([coupon({discount_value: 100001})]).rejected[0].reason, 'COUPON_BENEFIT_INVALID');
});
test('voucher: tất cả phần tử hỏng -> không phát ưu đãi', () => {
 const rows = Array.from({length: 2000}, () => coupon({code: ''}));
 const result = select(rows);
 assert.deepEqual(result.coupons, []);
 assert.equal(result.rejected.length, rows.length);
});

test('nguồn: thời điểm cập nhật hợp lệ và sai thứ tự -> giữ hoặc loại', () => {
 const row = coupon();
 assert.equal(select([{...row, source_updated_at: row.observed_at}]).coupons[0].savingVnd, 20000);
 for (const source_updated_at of [iso(now), iso(now - 48 * hour), 'invalid']) {
  assert.equal(select([{...row, source_updated_at}]).rejected[0].reason, 'STALE_OR_FUTURE');
 }
});

test('deal: giá và tồn kho ở biên -> chỉ giữ món mua được', () => {
 const row = {...coupon(), price_vnd: 60000, price_min_30d: 100000, evidence_label: 'Giá đáy đã kiểm'};
 assert.equal(buildDailyPicks({deals: [row]}, {now}).page.deal.savingVnd, 40000);
 for (const patch of [{price_vnd: 0}, {stock: 0}, {has_inventory: false}]) {
  const result = eligibleDailyOffers({deals: [{...row, ...patch}]}, {now});
  assert.deepEqual(result.deals, []);
  assert.ok(result.rejected[0].reason);
 }
});

test('voucher: mã trùng và khác mã -> giữ đúng danh tính theo sàn', () => {
 const rows = [coupon(), coupon({id: 'second'}), coupon({id: 'third', code: 'OTHER'})];
 const result = select(rows);
 assert.deepEqual(result.coupons.map(item => item.id), ['fixture', 'third']);
 assert.deepEqual(result.rejected, []);
 assert.equal(buildDailyPicks({coupons: rows}, {now}).page.coupons.length, 2);
});
