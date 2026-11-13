import test from 'node:test';
import assert from 'node:assert/strict';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {eligibleDailyOffers, buildDailyPicks, dailyOfferList, plainText} from '../lib/daily-picks.mjs';

const now = Date.parse('2026-11-08T01:00:00Z'), hour = 3600000;
const iso = value => new Date(value).toISOString();
function coupon() {
 const channel = permissions.channels.shopee;
 const source = `https://${channel.domain}/fixture-only`;
 const affiliate = `https://go.isclix.com/deep_link/${permissions.publisherId}/${channel.campaignId}?url=${encodeURIComponent(source)}`;
 return {id: 'fixture', platform: 'shopee', name: 'Mẫu kiểm thử', source_url: source, affiliate_url: affiliate,
  source: 'fixture', observed_at: iso(now - hour), expires_at: iso(now + hour), code: 'TEST_ONLY',
  description: 'Điều kiện mẫu', minimum_spend: 100000, discount_value: 20000,
  redirectEvidence: {affiliate_url: affiliate, final_url: source + '?tracking=fixture', observed_at: iso(now - hour),
   publisher_id: permissions.publisherId, tracking: {parameter: 'tracking', value: 'fixture'}}};
}
const select = row => eligibleDailyOffers({coupons: [row]}, {now});

test('đầu vào: hỏng, rỗng và giỏ ở biên -> lỗi hoặc kết quả rỗng', () => {
 for (const snapshot of [null, [], 'bad', 7]) assert.throws(() => eligibleDailyOffers(snapshot, {now}), /DAILY_INPUT_INVALID/);
 for (const time of [NaN, Infinity, -Infinity, '1']) assert.throws(() => eligibleDailyOffers({}, {now: time}), /DAILY_INPUT_INVALID/);
 for (const basket of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '100000'])
  assert.throws(() => eligibleDailyOffers({couponBasketVnd: basket}, {now}), /COUPON_BASKET_INVALID/);
 assert.equal(eligibleDailyOffers({couponBasketVnd: Number.MAX_SAFE_INTEGER}, {now}).basketVnd, Number.MAX_SAFE_INTEGER);
 assert.deepEqual(eligibleDailyOffers({}, {now}).coupons, []);
 assert.deepEqual(dailyOfferList({items: []}), []);
 assert.deepEqual(dailyOfferList({items: 'bad'}), []);
 assert.equal(buildDailyPicks({}, {now}).page.deal, null);
});

test('mã: đủ điều kiện và biên giỏ -> số tiền đúng; thiếu điều kiện -> loại', () => {
 const row = coupon();
 assert.equal(select(row).coupons[0].savingVnd, 20000);
 assert.equal(select({...row, minimum_spend: 100001}).rejected[0].reason, 'COUPON_CONDITIONS_REQUIRED');
 assert.equal(select({...row, description: ''}).rejected[0].reason, 'COUPON_CONDITIONS_REQUIRED');
 assert.equal(select({...row, discount_value: 100001}).rejected[0].reason, 'COUPON_BENEFIT_INVALID');
 assert.equal(select({...row, discount_value: 100000}).coupons[0].savingVnd, 100000);
});

test('hạn nguồn: còn một mili giây -> nhận; đúng 48 giờ hoặc tương lai -> loại', () => {
 const row = coupon();
 assert.equal(select({...row, observed_at: iso(now - 48 * hour + 1)}).coupons[0].id, row.id);
 for (const observed_at of [iso(now - 48 * hour), iso(now + 1)])
  assert.equal(select({...row, observed_at}).rejected[0].reason, 'STALE_OR_FUTURE');
 assert.equal(select({...row, expires_at: iso(now)}).rejected[0].reason, 'EXPIRED_OR_INVALID_WINDOW');
 assert.equal(select({...row, expires_at: iso(now + 1)}).coupons[0].id, row.id);
});

test('chuyển hướng: đủ bằng chứng -> nhận; sai đường hoặc theo dõi -> loại', () => {
 const row = coupon(), proof = row.redirectEvidence;
 assert.equal(select(row).coupons[0].href, row.affiliate_url);
 for (const patch of [{final_url: 'https://shopee.vn/other?tracking=fixture'},
  {tracking: {parameter: 'tracking', value: 'wrong'}}, {publisher_id: 'wrong'},
  {observed_at: iso(now - 48 * hour)}])
  assert.equal(select({...row, redirectEvidence: {...proof, ...patch}}).rejected[0].reason, 'REDIRECT_RECEIPT_REQUIRED');
});

test('tải: nhiều dòng lỗi và trùng mã -> tiếp tục chọn đúng một mã', () => {
 const row = coupon(), bad = Array.from({length: 2000}, () => null);
 const result = eligibleDailyOffers({coupons: [...bad, row, {...row, id: 'other'}]}, {now});
 assert.equal(result.rejected.filter(item => item.reason === 'INVALID_ROW').length, bad.length);
 assert.deepEqual(result.coupons.map(item => item.id), [row.id]);
 assert.deepEqual(eligibleDailyOffers({coupons: bad}, {now}).coupons, []);
 assert.equal(plainText('  Cà\nphê  ', 6), 'Cà phê');
 assert.equal(plainText('https://example.org'), '');
});

test('giảm theo phần trăm: đủ điều kiện và chạm trần -> tính đúng; sai giới hạn -> loại', () => {
 const row = {...coupon(), discount_percentage: 25, max_value: 12000};
 assert.equal(select(row).coupons[0].savingVnd, 12000);
 assert.equal(select({...row, max_value: 25000}).coupons[0].savingVnd, 25000);
 assert.equal(select({...row, discount_percentage: 100, max_value: 100000}).coupons[0].savingVnd, 100000);
 for (const percent of [-1, 100.01, '25'])
  assert.equal(select({...row, discount_percentage: percent}).rejected[0].reason, 'COUPON_BENEFIT_INVALID');
 assert.equal(select({...row, max_value: 0}).rejected[0].reason, 'COUPON_CONDITIONS_REQUIRED');
});

test('chuyển hướng: giữ mọi tham số nguồn -> nhận; thiếu hoặc sai tham số -> loại', () => {
 const row = coupon(), source = row.source_url + '?variant=1&variant=2';
 const affiliate = row.affiliate_url.replace(encodeURIComponent(row.source_url), encodeURIComponent(source));
 const valid = {...row, source_url: source, affiliate_url: affiliate,
  redirectEvidence: {...row.redirectEvidence, affiliate_url: affiliate, final_url: source + '&tracking=fixture'}};
 assert.equal(select(valid).coupons[0].sourceUrl, affiliate);
 for (const final_url of [row.source_url + '?variant=1&tracking=fixture',
  row.source_url + '?variant=1&variant=3&tracking=fixture'])
  assert.equal(select({...valid, redirectEvidence: {...valid.redirectEvidence, final_url}}).rejected[0].reason, 'REDIRECT_RECEIPT_REQUIRED');
});

test('bản chọn: mã hợp lệ và dữ liệu mẫu -> xuất liên kết bọc, giữ hạn và chặn xuất thật', () => {
 const row = coupon();
 const result = buildDailyPicks({fixtureOnly: true, coupons: [row]}, {now});
 assert.equal(result.page.publication, 'HELD_FIXTURE');
 assert.equal(result.page.coupons[0].savingVnd, 20000);
 assert.equal(result.page.coupons[0].href, row.affiliate_url);
 assert.equal(result.page.coupons[0].sourceUrl, row.affiliate_url);
 assert.equal(result.page.validUntil, iso(now + hour));
 assert.equal(result.diagnostics.missing.coupons, 1);
 assert.equal(buildDailyPicks({coupons: [{...row, expires_at: iso(now)}]}, {now}).page.coupons.length, 0);
});

test('mã: tối thiểu bằng giỏ được nhận, vượt một đồng hoặc thiếu nguồn bị loại', () => {
 const row = coupon();
 assert.equal(select(row).coupons[0].minimumSpendVnd, 100000);
 assert.equal(select({...row, minimum_spend: 99999}).coupons[0].savingVnd, 20000);
 assert.equal(select({...row, minimum_spend: 100001}).rejected[0].reason, 'COUPON_CONDITIONS_REQUIRED');
 assert.equal(select({...row, source_url: null}).coupons.length, 0);
});

test('thời điểm bắt đầu: đến mốc được nhận, trước mốc hoặc sai định dạng bị loại', () => {
 const row = coupon();
 assert.equal(select({...row, starts_at: iso(now)}).coupons[0].id, row.id);
 assert.equal(select({...row, starts_at: iso(now - 1)}).coupons[0].savingVnd, 20000);
 for (const starts_at of [iso(now + 1), 'invalid'])
  assert.equal(select({...row, starts_at}).rejected[0].reason, 'NOT_STARTED');
 assert.equal(select({...row, starts_at: iso(now - 1), not_before: iso(now + 1)}).rejected[0].reason, 'NOT_STARTED');
});

test('danh tính mã: cùng mã trùng sàn được gộp, mã khác vẫn được chọn sau nhiều dòng lỗi', () => {
 const row = coupon();
 const invalid = Array.from({length: 1000}, () => null);
 const other = {...row, id: 'other', code: 'OTHER_ONLY'};
 const result = eligibleDailyOffers({coupons: [...invalid, row, {...row, id: 'duplicate'}, other]}, {now});
 assert.deepEqual(result.coupons.map(item => [item.id, item.code]), [[row.id, row.code], [other.id, other.code]]);
 assert.equal(result.rejected.filter(item => item.reason === 'INVALID_ROW').length, invalid.length);
 assert.deepEqual(eligibleDailyOffers({coupons: []}, {now}).coupons, []);
});

test('giờ cập nhật nguồn: hợp lệ và đúng giờ quan sát -> nhận; mới hơn hoặc hết hạn -> loại', () => {
 const row = coupon();
 assert.equal(select({...row, source_updated_at: row.observed_at}).coupons[0].savingVnd, 20000);
 assert.equal(select({...row, source_updated_at: iso(now - 48 * hour + 1)}).coupons[0].id, row.id);
 for (const source_updated_at of [iso(now - 48 * hour), iso(now - hour + 1), 'invalid'])
  assert.equal(select({...row, source_updated_at}).rejected[0].reason, 'STALE_OR_FUTURE');
 const invalid = Array.from({length: 200}, () => ({...row, source_updated_at: iso(now + 1)}));
 const result = eligibleDailyOffers({coupons: [...invalid, row]}, {now});
 assert.equal(result.rejected.length, invalid.length);
 assert.equal(result.coupons[0].id, row.id);
});

test('tồn kho và giá món: giá dương còn hàng -> nhận; hết hàng hoặc giá không hợp lệ -> loại', () => {
 const row = {...coupon(), price_vnd: 60000};
 const deal = input => eligibleDailyOffers({deals: [input]}, {now});
 assert.equal(deal(row).deals[0].priceVnd, 60000);
 assert.equal(deal({...row, stock: 0}).deals.length, 0);
 for (const patch of [{has_inventory: false}, {price_vnd: 0}, {price_vnd: -1}])
  assert.equal(deal({...row, ...patch}).deals.length, 0);
 const bad = Array.from({length: 200}, (_, id) => ({...row, id: String(id), has_inventory: false}));
 const result = eligibleDailyOffers({deals: [...bad, row]}, {now});
 assert.equal(result.rejected.length, bad.length);
 assert.equal(result.deals[0].priceVnd, 60000);
});
