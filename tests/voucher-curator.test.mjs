import test from 'node:test';
import assert from 'node:assert/strict';
import {curateVouchers, VOUCHER_SEGMENTS} from '../lib/vouchers/voucher-curator.mjs';
import {couponMultiSample, sampleNow} from '../fixtures/coupon-multi.sample.mjs';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';

const now = Date.parse('2026-11-16T10:00:00Z');
const observed = '2026-11-16T09:00:00Z';
// Synthetic, offline records only. LIEN11111's 20K/30K example is from the brief;
// its dates and shop are test data, not a claim that the code is currently live.
const voucher = (id, fields = {}) => ({voucher_id: id, code: `TESTONLY_${id}`, platform: 'shopee',
  source: 'fixture', observed_at: observed, checked_at: observed, expires_at: '2026-11-20T00:00:00Z',
  scope: 'shop', shop_id: 'fixture-shop', kind: 'AMOUNT', min_spend_vnd: 100000, discount_vnd: 20000, ...fields});
const select = records => curateVouchers(records, {now});
const flatten = result => Object.values(result).flat();
const selected = records => flatten(select(records));
const ids = records => selected(records).map(row => row.voucher_id).sort();
const percent = (id, fields = {}) => voucher(id, {kind: 'PERCENT', discount_vnd: null,
  discount_percentage: 10, max_discount_vnd: 40000, ...fields});

function sample80() {
  const rows = Array.from({length: 74}, (_, i) => voucher(`sample-${i}`, {
    platform: i % 2 ? 'tikivn' : 'shopee', min_spend_vnd: [40000, 100000, 300000][i % 3],
    discount_vnd: [5000, 15000, 40000][i % 3]}));
  rows[0] = voucher('lien', {code: 'LIEN11111', min_spend_vnd: 30000, discount_vnd: 20000});
  rows[3].expires_at = '2026-11-15T00:00:00Z';
  rows[4] = {...rows[4], remain: 0, remain_true: true};
  rows[5].discount_vnd = 100;
  return [...rows, ...Array.from({length: 5}, (_, i) => voucher(`zombie-${i}`, {
    expires_at: i % 2 ? '2038/01/18 00:00' : '2038-01-19T03:14:07Z'})),
    voucher('juno-sofa', {min_spend_vnd: 15000000, discount_vnd: 1000000})];
}

test('80 mẫu: lọc zombie, hết hạn, hết lượt, dưới 3%, đơn sofa -> đủ ba phân khúc và LIEN11111 đầu', () => {
  const rows = sample80(), result = select(rows), kept = flatten(result);
  assert.equal(rows.length, 80);
  assert.deepEqual(Object.keys(result), [...VOUCHER_SEGMENTS]);
  assert.ok(Object.values(result).every(group => group.length > 0));
  assert.equal(result.UNDER_50K[0].code, 'LIEN11111');
  assert.equal(result.UNDER_50K[0].actual_discount_vnd, 20000);
  const rejected = new Set(['sample-3', 'sample-4', 'sample-5', 'juno-sofa', ...Array.from({length: 5}, (_, i) => `zombie-${i}`)]);
  assert.deepEqual(new Set(rows.filter(row => !kept.some(item => item.voucher_id === row.voucher_id)).map(row => row.voucher_id)), rejected);
  assert.ok(kept.every(row => row.min_spend_vnd <= 2000000 && row.saving_rate >= 0.03 && row.source === 'fixture'));
});

for (const key of ['source', 'observed_at', 'checked_at', 'expires_at', 'min_spend_vnd', 'discount_vnd', 'scope', 'shop_id', 'code', 'voucher_id']) {
  test(`dữ liệu bắt buộc: ${key} chưa biết -> loại`, () => {
    assert.deepEqual(selected([voucher('missing', {[key]: null})]), []);
  });
}

test('nguồn và giờ: đủ dữ liệu -> giữ nguyên nguồn, giờ và link đã có', () => {
  const row = voucher('valid', {aff_link: 'fixture-affiliate', goPath: '/go/snapshot-fixture'});
  const [result] = selected([row]);
  assert.equal(result.source, 'fixture');
  assert.equal(result.observed_at, observed);
  assert.equal(result.checked_at, observed);
  assert.equal(result.aff_link, row.aff_link);
  assert.equal(result.goPath, row.goPath);
});

test('giờ kiểm: chưa đủ 24 giờ, đúng 24 giờ, tương lai, sai lịch -> chỉ giữ mã còn mới', () => {
  const at = offset => new Date(now + offset).toISOString();
  assert.deepEqual(ids([
    voucher('just-fresh', {observed_at: at(-86400000 + 1), checked_at: at(-86400000 + 1)}),
    voucher('stale', {checked_at: at(-86400000)}), voucher('future', {observed_at: at(1)}),
    voucher('invalid', {expires_at: '2026-11-31T00:00:00Z'})]), ['just-fresh']);
});

test('hạn: đúng giờ hết hạn, chưa bắt đầu, 2038 và sau 2038 -> loại; còn 1 ms -> giữ', () => {
  assert.deepEqual(ids([
    voucher('edge', {expires_at: new Date(now + 1).toISOString()}),
    voucher('expired', {expires_at: new Date(now).toISOString()}),
    voucher('future', {start_time: new Date(now + 1).toISOString()}),
    voucher('zombie', {expires_at: '2038-01-01T00:00:00Z'}),
    voucher('zombie-later', {expires_at: '2040-01-01T00:00:00Z'})]), ['edge']);
});

test('lượt: nguồn xác nhận số dương -> giữ nhưng không xuất số lượt', () => {
  const [result] = selected([voucher('quota', {remain_true: true, remain: 1})]);
  assert.equal(result.voucher_id, 'quota');
  assert.equal(Object.hasOwn(result, 'remain'), false);
  assert.equal(Object.hasOwn(result, 'remain_true'), false);
});

test('lượt: số không, âm và chuỗi số không đã xác nhận -> loại', () => {
  assert.deepEqual(selected([0, -1, '0'].map((remain, i) => voucher(`quota-${i}`, {remain_true: true, remain}))), []);
});

test('lượt: số không chưa xác nhận hoặc cờ chuỗi -> giữ, không biến thành khan hiếm', () => {
  const result = selected([voucher('unknown', {remain: 0}), voucher('false', {remain: -1, remain_true: false}),
    voucher('string', {remain: 0, remain_true: 'true'})]);
  assert.deepEqual(result.map(row => row.voucher_id).sort(), ['false', 'string', 'unknown']);
  assert.ok(result.every(row => !Object.hasOwn(row, 'remain')));
});

test('ngưỡng: 49.999, 50.000, 200.000, 200.001 và 2 triệu -> đúng phân khúc; trên 2 triệu -> loại', () => {
  const result = select([49999, 50000, 200000, 200001, 2000000, 2000001].map(minimum =>
    voucher(String(minimum), {min_spend_vnd: minimum, discount_vnd: Math.floor(minimum / 10)})));
  assert.deepEqual(result.UNDER_50K.map(row => row.voucher_id), ['49999']);
  assert.deepEqual(result.FROM_50K_TO_200K.map(row => row.voucher_id), ['200000', '50000']);
  assert.deepEqual(result.OVER_200K.map(row => row.voucher_id), ['2000000', '200001']);
});

test('ngưỡng: bằng không, âm, chuỗi ghép, giá trị rỗng -> không đoán mức đơn', () => {
  assert.deepEqual(selected([0, -1, '50,000', '', null].map((minimum, i) => voucher(`bad-${i}`, {min_spend_vnd: minimum}))), []);
  assert.equal(selected([voucher('number-string', {min_spend_vnd: '100000'})])[0].min_spend_vnd, 100000);
});

test('tỷ lệ: 2,999%, 3%, hơn 3% -> chỉ loại dưới ngưỡng', () => {
  assert.deepEqual(ids([2999, 3000, 3001].map(discount => voucher(String(discount), {discount_vnd: discount}))), ['3000', '3001']);
  assert.equal(selected([voucher('edge', {discount_vnd: 3000})])[0].saving_rate, 0.03);
});

test('phần trăm: đơn 100K/300K/500K, có trần 40K -> giảm 10K/30K/40K thực tế', () => {
  for (const [minimum, expected] of [[100000, 10000], [300000, 30000], [500000, 40000]]) {
    const [row] = selected([percent('percent', {min_spend_vnd: minimum})]);
    assert.equal(row.actual_discount_vnd, expected);
    assert.equal(row.score, expected * expected / minimum);
  }
});

test('phần trăm: thiếu trần, trần không, trên 100%, hai loại giảm -> loại', () => {
  assert.deepEqual(selected([percent('no-cap', {max_discount_vnd: null}), percent('zero-cap', {max_discount_vnd: 0}),
    percent('invalid-rate', {discount_percentage: 101}), percent('ambiguous', {discount_vnd: 10000})]), []);
});

test('tiền giảm: không, âm, bằng hoặc vượt đơn -> loại, không hứa giá 0đ', () => {
  assert.deepEqual(selected([0, -1, 100000, 100001].map((discount, i) => voucher(`bad-${i}`, {discount_vnd: discount}))), []);
});

test('xếp hạng: trần lớn nhưng giảm thực ít -> đứng sau mã giảm thực nhiều', () => {
  const result = selected([percent('huge-cap', {max_discount_vnd: 1000000}),
    voucher('cash', {discount_vnd: 15000}), percent('low-cap', {discount_percentage: 80, max_discount_vnd: 3000})]);
  assert.deepEqual(result.map(row => row.voucher_id), ['cash', 'huge-cap', 'low-cap']);
  assert.deepEqual(result.map(row => row.actual_discount_vnd), [15000, 10000, 3000]);
});

test('xếp hạng: cả tiền giảm và tỷ lệ -> ưu tiên mức đơn dễ chốt khi tiền giảm bằng nhau', () => {
  const result = select([voucher('higher', {min_spend_vnd: 190000}), voucher('lower', {min_spend_vnd: 50000})]);
  assert.deepEqual(result.FROM_50K_TO_200K.map(row => row.voucher_id), ['lower', 'higher']);
  assert.equal(result.FROM_50K_TO_200K[0].score, 8000);
});

test('hòa điểm: hạn xa hơn rồi Shopee/TikTok/Lazada/Tiki và id -> thứ tự ổn định', () => {
  const rows = ['tiki', 'lazada', 'tiktokshop', 'shopee'].map(platform => voucher(platform, {platform}));
  rows.push(voucher('longer', {platform: 'tiki', expires_at: '2026-11-21T00:00:00Z'}));
  assert.deepEqual(selected(rows).map(row => row.voucher_id), ['longer', 'shopee', 'tiktokshop', 'lazada', 'tiki']);
  assert.deepEqual(select(rows), select([...rows].reverse()));
});

test('nhãn: shop, Tiki Trading, toàn sàn, freeship có bằng chứng -> nhãn đúng', () => {
  const rows = selected([voucher('shop'), voucher('trading', {platform: 'tikivn', shop_name: 'Tiki Trading'}),
    voucher('platform', {scope: 'platform_wide', shop_id: null}),
    voucher('ship', {kind: 'FREESHIP', shipping_fee_vnd: 25000, max_discount_vnd: 20000})]);
  const labels = Object.fromEntries(rows.map(row => [row.voucher_id, row.label]));
  assert.deepEqual(labels, {shop: 'Mã của Shop', trading: 'Mã Tiki Trading', platform: 'Mã Toàn Sàn', ship: 'Freeship'});
});

test('nhãn: Tiki thường, tên có chữ Trading nhưng khác shop, tên tiếng Việt -> không nhận nhầm Trading', () => {
  for (const shop_name of [null, 'Tiki Trading Outlet', 'Cửa hàng sách Đà Nẵng']) {
    assert.equal(selected([voucher('shop', {platform: 'tiki', shop_name})])[0].label, 'Mã của Shop');
  }
  assert.deepEqual(selected([voucher('unknown-scope', {scope: null}), voucher('category', {scope: 'category'}),
    voucher('shop-zero', {shop_id: 0})]), []);
});

test('freeship: biết phí thực tế -> chỉ giảm phí, không giảm giá món', () => {
  const [result] = selected([voucher('ship', {kind: 'FREESHIP', shipping_fee_vnd: 10000, max_discount_vnd: 20000})]);
  assert.equal(result.actual_discount_vnd, 10000);
  assert.equal(result.shipping_discount_vnd, 10000);
  assert.equal(result.product_discount_vnd, 0);
  assert.equal(result.saving_rate, 10000 / 110000);
  assert.equal(Object.hasOwn(result, 'price_after_coupon'), false);
});

test('freeship: chưa biết phí, phí không, trần không -> không đoán mức tiết kiệm', () => {
  assert.deepEqual(selected([voucher('unknown', {kind: 'FREESHIP'}),
    voucher('zero', {kind: 'FREESHIP', shipping_fee_vnd: 0}),
    voucher('cap-zero', {kind: 'FREESHIP', shipping_fee_vnd: 10000, max_discount_vnd: 0})]), []);
});

test('danh tính: trùng code khác voucher_id, trùng id khác sàn -> giữ từng voucher', () => {
  const rows = [voucher('a', {code: 'SAME'}), voucher('b', {code: 'SAME'}), voucher('a', {code: 'SAME', platform: 'tiki'})];
  assert.deepEqual(selected(rows).map(row => `${row.platform}:${row.voucher_id}`).sort(), ['shopee:a', 'shopee:b', 'tiki:a']);
});

test('danh tính: cùng voucher_id -> lấy quan sát mới, không hồi sinh bản cũ còn lượt', () => {
  const old = voucher('same'), newer = voucher('same', {observed_at: '2026-11-16T09:30:00Z', remain_true: true, remain: 0});
  assert.deepEqual(selected([old, newer]), []);
  assert.deepEqual(selected([newer, old]), []);
  assert.equal(selected([old, {...newer, remain: 1, discount_vnd: 30000}])[0].actual_discount_vnd, 30000);
});

test('danh tính: bản trùng thiếu giờ không che bản có giờ; cùng giờ khác id -> giữ đúng danh tính', () => {
  const invalid = voucher('same', {observed_at: null}), valid = voucher('same');
  assert.deepEqual(ids([invalid, valid]), ['same']);
  assert.deepEqual(ids([valid, invalid]), ['same']);
  assert.deepEqual(ids([voucher('b'), voucher('a')]), ['a', 'b']);
});

test('trường chưa biết: null không lấy giá trị dự phòng; code nối bằng dấu phẩy -> loại', () => {
  assert.deepEqual(selected([voucher('expiry', {expires_at: null, end_time: '2026-11-20T00:00:00Z'}),
    voucher('minimum', {min_spend_vnd: null, minimum_spend: 100000}),
    voucher('codes', {code: 'TESTONLY_A,TESTONLY_B'})]), []);
});

test('feed chuẩn hóa: classification, minimum_spend, scope toan_san và id -> nhận đúng', () => {
  const row = {id: 'normalized', code: 'TESTONLY_NORMALIZED', platform: 'shopee', source: 'fixture', observed_at: observed,
    expires_at: '2026-11-20T00:00:00Z', scope: 'toan_san', classification: {
      kind: 'PERCENT', minimum_spend: 100000, discount_percentage: 15, max_value: 40000}};
  const [result] = selected([row]);
  assert.equal(result.voucher_id, 'normalized');
  assert.equal(result.actual_discount_vnd, 15000);
  assert.equal(result.label, 'Mã Toàn Sàn');
  assert.equal(result.checked_at, observed);
});

test('feed chuẩn hóa hiện có: collectMultiCoupons -> nhận nguồn source_url và tính đúng tiền giảm', () => {
  const input = couponMultiSample();
  delete input.lazAffiliateCsv;
  const {records} = collectMultiCoupons(input, {now: sampleNow});
  const result = flatten(curateVouchers(records, {now: sampleNow}));
  assert.ok(result.length > 0);
  const amount = records.find(row => row.platform === 'shopee' && row.kind === 'AMOUNT');
  const curated = result.find(row => row.voucher_id === amount.id);
  assert.equal(curated.source, amount.source_url);
  assert.equal(curated.actual_discount_vnd, amount.discount_value);
  assert.equal(curated.min_spend_vnd, amount.minimum_spend);
  assert.equal(curated.affiliate_url, amount.affiliate_url);
  assert.deepEqual(selected([voucher('missing', {source: null, source_url: 'fixture-source'})]), []);
});

test('tải: mảng rỗng, toàn mã sai, đầu vào không phải mảng -> đủ ba phân khúc rỗng', () => {
  const empty = Object.fromEntries(VOUCHER_SEGMENTS.map(segment => [segment, []]));
  for (const rows of [[], null, {}, [null, false, {}, voucher('bad', {source: null})]]) assert.deepEqual(select(rows), empty);
  assert.throws(() => curateVouchers([], {now: NaN}), /VOUCHER_CLOCK_INVALID/);
});

test('tải: 5.000 bản ghi, không sửa đầu vào -> mọi mã hợp lệ được xếp một lần', () => {
  const rows = Array.from({length: 5000}, (_, i) => voucher(String(i), {min_spend_vnd: 100000, discount_vnd: i % 2 ? 10000 : 0}));
  const before = structuredClone(rows), result = selected(rows);
  assert.equal(result.length, rows.filter(row => row.discount_vnd > 0).length);
  assert.equal(new Set(result.map(row => row.voucher_id)).size, result.length);
  assert.deepEqual(rows, before);
});

test('scope order: platform-wide code leads even when a shop code gives much more, in all 3 segments', () => {
 const cases = [['UNDER_50K', 30000, 5000, 20000], ['FROM_50K_TO_200K', 100000, 10000, 40000], ['OVER_200K', 300000, 10000, 100000]];
 for (const [segment, minimum, smallWide, bigShop] of cases) {
  const wide = voucher('wide-' + segment, {scope: 'platform_wide', shop_id: 0, min_spend_vnd: minimum, discount_vnd: smallWide});
  const shop = voucher('shop-' + segment, {scope: 'shop', min_spend_vnd: minimum, discount_vnd: bigShop});
  const list = select([shop, wide])[segment];
  assert.deepEqual(list.map(row => row.voucher_id), ['wide-' + segment, 'shop-' + segment]);
  assert.ok(list[1].score > list[0].score, 'the shop code really scores higher, scope still decides');
 }
});
test('scope order: Tiki Trading code sits between platform-wide and shop codes; inside one scope the score decides', () => {
 const tiki = (id, fields) => voucher(id, {platform: 'tiki', ...fields});
 const list = select([voucher('shop-big', {discount_vnd: 45000, min_spend_vnd: 100000}), tiki('trading', {shop_name: 'Tiki Trading', discount_vnd: 10000, min_spend_vnd: 100000}),
  voucher('wide-small', {scope: 'platform_wide', shop_id: 0, discount_vnd: 10000, min_spend_vnd: 100000}), voucher('wide-big', {scope: 'platform_wide', shop_id: 0, discount_vnd: 30000, min_spend_vnd: 100000})]).FROM_50K_TO_200K;
 assert.deepEqual(list.map(row => row.voucher_id), ['wide-big', 'wide-small', 'trading', 'shop-big']);
});