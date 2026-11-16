import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {evidenceFor} from '../lib/evidence-engine.mjs';

const DAY = 86400000;
const now = Date.parse('2026-11-17T05:00:00Z');
const iso = offset => new Date(now - offset * DAY).toISOString();
// Offline observations only: no feed, price history file or snapshot is read.
const item = (price = 100000, change = {}) => ({item_id: 'fixture-item', platform: 'shopee',
 variant_key: 'fixture-variant', seller_key: 'fixture-seller', source: 'fixture',
 price_vnd: price, observed_at: iso(0), ...change});
const history = prices => prices.map((price, index) => item(price, {observed_at: iso(prices.length - index)}));
const run = (current, points = [], options = {now}) => evidenceFor(current, points, options);
const expect = (current, points, tier, days, saving) => assert.deepEqual(run(current, points), {
 tier, label_key: tier ? `evidence_${tier.toLowerCase()}` : null, price_history_days: days, saving_vnd: saving});
// E7 needs same-source paired prices proven by discountEvidence (a listing derived from history or a voucher is not E7).
const e7 = (price = 90000, orig = 100000, change = {}) => { const c = item(price, {price_original: orig, source_url: 'https://example.test/fixture', ...change});
 return {...c, discountEvidence: {basis: 'SAME_LISTING_SAME_OBSERVATION', listingPrice: orig, salePrice: price, source_url: c.source_url, observedAt: c.observed_at}}; };
const couponItem = (change = {}) => item(100000, {price_after_coupon: 90000, best_coupon: {
 voucher_id: 'fixture-voucher', code: 'FIXTURE', discount_vnd: 10000, expires_at: iso(-1),
 source: {label: 'fixture', checkedAt: iso(0), goPath: '/go/snapshot-fixture'}, ...change}});

test('E1: bảy ngày và trung vị giảm đủ -> tiết kiệm đúng', () => {
 expect(item(90000), history([100000, 100000, 100000, 100000, 100000, 100000, 100000]), 'E1', 7, 10000);
});
test('E1: giá trị ngoại lai -> dùng trung vị thay trung bình', () => {
 expect(item(96000), history([90000, 100000, 100000, 100000, 100000, 100000, 900000]), null, 7, null);
});
test('E1: số ngày chẵn -> lấy trung bình hai giá giữa', () => {
 expect(item(100000), history([90000, 90000, 100000, 110000, 130000, 150000, 160000, 170000]), 'E1', 8, 20000);
});
test('E1: đúng ngưỡng 5 phần trăm trên trung vị lớn -> E1', () => {
 expect(item(380000), history([300000, 400000, 400000, 400000, 400000, 400000, 400000]), 'E1', 7, 20000);
});
test('E1: dưới ngưỡng 5 phần trăm một đồng -> không E1', () => {
 expect(item(380001), history([300000, 400000, 400000, 400000, 400000, 400000, 400000]), null, 7, null);
});
test('E1: dưới sàn 10000 một đồng -> chỉ E2 nếu là giá thấp nhất', () => {
 expect(item(90001), history(Array(7).fill(100000)), 'E2', 7, 9999);
});
test('E1: trung vị nửa đồng -> so ngưỡng chính xác', () => {
 expect(item(190000), history([180000, 180000, 200000, 200000, 200001, 210000, 210000, 210000]), 'E1', 8, 10000);
});
test('E1: chỉ sáu ngày -> không nâng lên E1 hoặc E2', () => {
 expect(item(90000), history(Array(6).fill(100000)), 'E3', 6, 10000);
});

test('E2: bảy ngày và giá thấp nhất -> E2 với chênh lệch đúng', () => {
 expect(item(99000), history(Array(7).fill(100000)), 'E2', 7, 1000);
});
test('E2: bằng đáy cũ -> E2 và không bịa tiền tiết kiệm', () => {
 expect(item(100000), history(Array(7).fill(100000)), 'E2', 7, 0);
});
test('E2: cao hơn đáy một đồng và không giảm 5 phần trăm -> không có bậc', () => {
 expect(item(100001), history(Array(7).fill(100000)), null, 7, null);
});
test('E2: sáu ngày bằng giá -> không có bậc', () => {
 expect(item(100000), history(Array(6).fill(100000)), null, 6, null);
});
test('lịch sử: nhiều lần một ngày -> không đủ bảy ngày', () => {
 const points = Array.from({length: 40}, (_, i) => item(100000, {observed_at: iso(1 + i / 1000)}));
 expect(item(90000), points, null, 1, null);
});
test('lịch sử: chỉ lần cuối mỗi ngày -> không để tần suất làm lệch trung vị', () => {
 const points = history(Array(7).fill(100000));
 for (let i = 0; i < 100; i++) points.push(item(900000, {observed_at: iso(1.01 + i / 10000)}));
 expect(item(95000), points, 'E2', 7, 5000);
});
test('lịch sử: giờ trước nửa đêm UTC cùng ngày Việt Nam -> chỉ một ngày', () => {
 expect(item(90000), ['2026-11-15T18:00:00Z', '2026-11-16T04:00:00Z'].map(observed_at =>
  item(100000, {observed_at})), null, 1, null);
});
test('lịch sử: ngày cách quãng -> chỉ đếm ngày quan sát thật', () => {
 expect(item(), [1, 5, 10, 15, 20, 25, 29].map(day => item(100000, {observed_at: iso(day)})), 'E2', 7, 0);
});
test('lịch sử: đúng 30 ngày, tương lai và cùng giờ hiện tại -> loại', () => {
 expect(item(90000), [30, 31, -1, 0].map(day => item(100000, {observed_at: iso(day)})), null, 0, null);
});
test('lịch sử: sát trong cửa sổ 30 ngày -> giữ', () => {
 expect(item(), [1, 2, 3, 4, 5, 6, 30 - 1 / DAY].map(day => item(100000, {observed_at: iso(day)})), 'E2', 7, 0);
});
test('lịch sử: phát lại cùng điểm -> không tăng ngày', () => {
 const points = history([100000, 100000, 100000]);
 expect(item(95000), [...points, ...points], 'E3', 3, 5000);
});
test('lịch sử: cùng giờ khác giá -> loại cả điểm mâu thuẫn', () => {
 const points = history([100000, 100000, 100000]);
 expect(item(95000), [...points, {...points[0], price_vnd: 110000}, points[0]], null, 2, null);
});
for (const [field, value] of Object.entries({item_id: 'other', platform: 'tiki', variant_key: 'other',
 seller_key: 'other', source: 'other', source_url: 'https://example.test/other', source_kind: 'other'})) {
 test(`lịch sử: khác ${field} -> không trộn bằng chứng`, () => {
  expect(item(90000), history(Array(7).fill(100000)).map(point => ({...point, [field]: value})), null, 0, null);
 });
}
test('lịch sử: thiếu nguồn hoặc giờ -> loại', () => {
 const points = history(Array(7).fill(100000));
 expect(item(90000), points.map(point => ({...point, source: undefined})), null, 0, null);
 expect(item(90000), points.map(point => ({...point, observed_at: undefined})), null, 0, null);
});
test('lịch sử: điểm đã đánh dấu lỗi hoặc fixture sang món thật -> loại', () => {
 for (const change of [{conflicted: true}, {fixtureOnly: true}])
  expect(item(90000), history(Array(7).fill(100000)).map(point => ({...point, ...change})), null, 0, null);
});

test('E3: ba ngày, đúng 24 giờ và giảm đúng 5 phần trăm -> E3', () => {
 expect(item(95000), history([100000, 100000, 100000]), 'E3', 3, 5000);
});
test('E3: chỉ hai ngày dù giảm sâu -> không có bậc', () => {
 expect(item(50000), history([100000, 100000]), null, 2, null);
});
test('E3: giảm thiếu một đồng so ngưỡng 5 phần trăm -> loại', () => {
 expect(item(95001), history([100000, 100000, 100000]), null, 3, null);
});
test('E3: điểm cao chưa đủ 24 giờ -> không dùng làm tham chiếu', () => {
 const points = [3, 2].map(day => item(90000, {observed_at: iso(day)}));
 points.push(item(100000, {observed_at: iso(1 - 1 / DAY)}));
 expect(item(95000), points, null, 3, null);
});
test('E3: giá tăng hoặc không đổi -> không có bậc', () => {
 for (const price of [100000, 100001]) expect(item(price), history([100000, 100000, 100000]), null, 3, null);
});
test('E3: đỉnh cao hơn trung vị trên 25 phần trăm -> loại giảm ảo', () => {
 expect(item(110000), history([100000, 100000, 130000]), null, 3, null);
});
test('E3: giảm khỏi đỉnh nhưng vẫn trên trung vị -> không phải giảm thật', () => {
 expect(item(118750), history([100000, 100000, 125000]), null, 3, null);
});
test('E3: giá chỉ về mức thường sau cú tăng (bằng trung vị) -> không E3', () => {
 expect(item(100000), history([100000, 100000, 100000, 108000, 108000]), null, 5, null);
});
test('E3: đúng 25 phần trăm trên trung vị, giá thấp hơn trung vị -> vẫn được dùng', () => {
 expect(item(89000), history([100000, 100000, 125000]), 'E3', 3, 36000);
});
test('E3: hơn 25 phần trăm một đồng -> loại', () => {
 expect(item(118750), history([100000, 100000, 125001]), null, 3, null);
});
test('E3: có đỉnh ảo nhưng còn tham chiếu thật -> dùng tham chiếu thật gần nhất', () => {
 expect(item(95000), history([100000, 100000, 130000]), 'E3', 3, 5000);
});

test('E4: kết quả ghép mã thật đủ nguồn và điều kiện -> đúng mức giảm', () => {
 expect(couponItem(), [], 'E4', 0, 10000);
});
for (const [field, value] of Object.entries({voucher_id: undefined, code: ' ', discount_vnd: 0,
 expires_at: iso(0), source: undefined})) {
 test(`E4: ${field} thiếu hoặc sai -> không nhận mã`, () => expect(couponItem({[field]: value}), [], null, 0, null));
}
test('E4: thiếu giá sau mã hoặc không khớp mức giảm -> không nhận', () => {
 for (const price_after_coupon of [undefined, null, 90001])
  expect({...couponItem(), price_after_coupon}, [], null, 0, null);
});
test('E4: nguồn mã thiếu nhãn, giờ hoặc link affiliate -> không nhận', () => {
 const base = couponItem();
 for (const change of [{label: ''}, {checkedAt: undefined}, {checkedAt: iso(-1)},
  {checkedAt: iso(1 + 1 / DAY)}, {goPath: 'https://example.test/raw'}])
  expect({...base, best_coupon: {...base.best_coupon, source: {...base.best_coupon.source, ...change}}}, [], null, 0, null);
});
test('E4: đúng 24 giờ kiểm mã và mức giảm sát giá -> được nhận', () => {
 const current = couponItem({discount_vnd: 99999});
 current.price_after_coupon = 1;
 current.best_coupon.source.checkedAt = iso(1);
 expect(current, [], 'E4', 0, 99999);
});
test('E4: mức giảm bằng hoặc lớn hơn giá -> loại', () => {
 for (const discount_vnd of [100000, 100001]) expect(couponItem({discount_vnd}), [], null, 0, null);
});
test('E4: chỉ có chuỗi code -> không tự xác nhận mã thật', () => {
 expect(item(100000, {coupon_code: 'FIXTURE', best_coupon: {code: 'FIXTURE'}}), [], null, 0, null);
});

test('E7: nguồn có hai giá cùng bản ghi -> trả chênh lệch nguồn', () => {
 expect(e7(), [], 'E7', 0, 10000);
});
test('E7: giá gốc không có bằng chứng hai giá cùng nguồn -> không có bậc', () => {
 expect(item(90000, {price_original: 100000}), [], null, 0, null);
});
test('E7: thiếu, bằng hoặc thấp hơn giá hiện tại -> không có bậc', () => {
 for (const price_original of [undefined, null, 0, 90000, 89999, '100000'])
  expect(item(90000, {price_original}), [], null, 0, null);
});
test('E7: hai giá nhưng nguồn hoặc giờ thiếu -> không có bậc', () => {
 for (const change of [{source: undefined}, {observed_at: undefined}])
  expect(item(90000, {price_original: 100000, ...change}), [], null, 0, null);
});
test('E7: bằng chứng feed ghép đúng hai giá cùng nguồn cùng giờ -> E7', () => {
 const current = item(90000, {listingPrice: 100000, source_url: 'https://example.test/fixture'});
 const proof = {basis: 'SAME_LISTING_SAME_OBSERVATION', listingPrice: 100000, salePrice: 90000,
  source_url: current.source_url, observedAt: current.observed_at};
 expect({...current, discountEvidence: proof}, [], 'E7', 0, 10000);
 for (const change of [{basis: 'HISTORICAL_SELF_OBSERVED'}, {basis: 'VOUCHER_VERIFIED'},
  {salePrice: 80000}, {listingPrice: 110000}, {observedAt: iso(1)}, {source_url: 'https://example.test/other'}])
  expect({...current, discountEvidence: {...proof, ...change}}, [], null, 0, null);
});
test('ưu tiên: E1 trước E4 và E7; E4 trước E7 -> đúng bậc mạnh hơn', () => {
 const current = {...couponItem(), price_original: 150000};
 expect(current, history(Array(7).fill(120000)), 'E1', 7, 20000);
 expect(current, [], 'E4', 0, 10000);
});
test('E5/E6: khai báo bậc sẵn hoặc số đánh giá -> không tự cấp bằng chứng', () => {
 for (const tier of ['E5', 'E6']) expect(item(100000, {tier, rating: 5, sold: 1000}), [], null, 0, null);
});

for (const [tier, current, points] of [
 ['E1', item(), history(Array(7).fill(120000))],
 ['E2', item(), history(Array(7).fill(101000))],
 ['E3', item(), history(Array(3).fill(110000))],
 ['E4', couponItem(), []],
 ['E7', e7(), []]
]) {
 test(`giá hiện tại: cờ mâu thuẫn với đủ dữ liệu ${tier} -> không cấp bằng chứng`, () => {
  assert.equal(run(current, points).tier, tier);
  expect({...current, conflicted: true}, points, null, 0, null);
  assert.deepEqual(run({...current, conflicted: false}, points), run(current, points));
 });
}

test('giá hiện tại: mọi bản ghi mâu thuẫn -> không rò bậc yếu hơn', () => {
 for (const current of Array.from({length: 1000}, () => ({...couponItem(),
  price_original: 150000, conflicted: true}))) expect(current, [], null, 0, null);
});

test('đầu vào: thiếu trường bắt buộc -> kết quả rỗng an toàn', () => {
 for (const field of ['item_id', 'platform', 'source', 'price_vnd', 'observed_at'])
  expect(item(100000, {[field]: undefined}), [], null, 0, null);
 for (const current of [undefined, null, {}, [], 'fixture']) expect(current, [], null, 0, null);
});
test('đầu vào: giá không hợp lệ -> không ép kiểu hay bịa giá', () => {
 for (const price of [0, -1, 1.5, '100000', '100,000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
  expect(item(price), history(Array(7).fill(100000)), null, 0, null);
});
test('đầu vào: thời gian sai, tương lai hoặc hết hạn -> không có bậc', () => {
 for (const change of [{observed_at: iso(-1)}, {observed_at: '2026-02-30T05:00:00Z'},
  {observed_at: '2026-11-17'}, {observed_at: iso(3 + 1 / DAY)}, {expires_at: iso(0)},
  {expires_at: 'invalid'}, {historical: true}, {priceKind: 'VARIANT_RANGE'}])
  expect(item(90000, {price_original: 100000, ...change}), [], null, 0, null);
});
test('đầu vào: giờ kiểm đúng 72 giờ -> còn được dùng', () => {
 expect(e7(90000, 100000, {observed_at: iso(3)}), [], 'E7', 0, 10000);
});
test('đầu vào: now dạng chuỗi hoặc Date -> kết quả giống timestamp', () => {
 const current = e7();
 for (const value of [iso(0), new Date(now)]) assert.deepEqual(run(current, [], {now: value}), run(current));
 for (const value of [NaN, Infinity, 'invalid', null]) assert.equal(run(current, [], {now: value}).tier, null);
});
test('đầu vào: tên trường giá/id của feed và snapshot -> cùng hợp đồng', () => {
 const current = {...e7(), id: 'fixture-item', item_id: undefined, price_vnd: undefined, priceVnd: 90000, original_price: 100000};
 expect(current, [], 'E7', 0, 10000);
});
test('biên số: giá lớn nhất an toàn -> không tràn khi so phần trăm', () => {
 const reference = Number.MAX_SAFE_INTEGER;
 const price = Number(BigInt(reference) * 95n / 100n);
 expect(item(price), history(Array(7).fill(reference)), 'E1', 7, reference - price);
});
test('biên tải: mọi điểm sai và lịch sử không phải mảng -> không có bằng chứng', () => {
 for (const points of [undefined, null, {}, 'fixture', Array(20000).fill(null),
  Array.from({length: 20000}, () => item(0, {observed_at: iso(1)}))])
  expect(item(90000), points, null, 0, null);
});
test('đầu ra: chỉ khóa máy, không chữ khách và không đổi đầu vào', () => {
 const current = couponItem(), points = history([100000, 100000, 100000]);
 const before = JSON.stringify([current, points]);
 assert.match(run(current, points).label_key, /^evidence_e[1-7]$/);
 assert.deepEqual(Object.keys(run(current, points)), ['tier', 'label_key', 'price_history_days', 'saving_vnd']);
 assert.equal(JSON.stringify([current, points]), before);
});
test('đột biến: hạ ba ngày E3 xuống hai -> hợp đồng bắt được lỗi', async () => {
 const url = new URL('../lib/evidence-engine.mjs', import.meta.url);
 const source = (await readFile(url, 'utf8')).replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 assert.ok(source.includes('if (days >= 3 &&'));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace('if (days >= 3 &&', 'if (days >= 2 &&')).toString('base64'));
 const contract = fn => assert.equal(fn(item(90000), history([100000, 100000]), {now}).tier, null);
 contract(evidenceFor);
 assert.throws(() => contract(mutant.evidenceFor), {code: 'ERR_ASSERTION'});
});

test('đột biến: bỏ cổng giá hiện tại mâu thuẫn -> hợp đồng bắt được lỗi', async () => {
 const url = new URL('../lib/evidence-engine.mjs', import.meta.url);
 const source = (await readFile(url, 'utf8')).replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 assert.ok(source.includes('item.conflicted ||'));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace('item.conflicted ||', '')).toString('base64'));
 const contract = fn => assert.deepEqual(fn({...couponItem(), conflicted: true}, [], {now}), {
  tier: null, label_key: null, price_history_days: 0, saving_vnd: null});
 contract(evidenceFor);
 assert.throws(() => contract(mutant.evidenceFor), {code: 'ERR_ASSERTION'});
});
