import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pickVisual} from '../lib/card-variant.mjs';

const now = Date.parse('2026-11-11T05:00:00Z');
const source = {label: 'fixture', checkedAt: new Date(now).toISOString()};
const base = {source, observed_at: source.checkedAt, priceVnd: 100000, evidence_level: 'min30', price_min_30d: 100000};
const media = {src: '/fixture.webp', width: 960, height: 960, ratio: '1:1', fallback: {active: false}};
const price_by_platform = ['shopee', 'lazada'].map(platform => ({platform, price_vnd: 100000, source}));
const best_coupon = {voucher_id: 'fixture-coupon', discount_vnd: 10000};
const options = {now, dailyMaxSavingsVnd: 50000};
const pick = item => pickVisual(item, options);
const cases = [
 ['hero', {...base, price_original: 150000, media}, 'media', 'card-saving'],
 ['card-proof', {...base, price_by_platform, best_coupon}, 'price_by_platform', 'card-coupon'],
 ['card-coupon', {...base, best_coupon, price_original: 150000}, 'best_coupon', 'card-saving'],
 ['card-saving', {...base, price_original: 150000, expires_at: new Date(now + 1).toISOString()}, 'price_original', 'card-expiring'],
 ['card-expiring', {...base, expires_at: new Date(now + 1).toISOString()}, 'expires_at', 'card-plain'],
 ['card-plain', base, 'price_min_30d', null],
 ['venue-open', {source, isOpenNow: true, media: {...media, ratio: '3:2'}}, 'media', null],
 ['poster', {source, next_showtime: new Date(now).toISOString(), media: {...media, ratio: '2:3'}}, 'media', null]
];

for (const [variant, row, required, fallback] of cases) {
 test(`${variant}: đủ dữ liệu -> ${variant}`, () => assert.equal(pick(row), variant));
 test(`${variant}: thiếu ${required} -> nhánh dưới`, () => {
  const input = structuredClone(row); delete input[required];
  assert.equal(pick(input), fallback);
 });
 test(`${variant}: thiếu nguồn -> không tự nhận bằng chứng`, () => assert.equal(pick({...row, source: null}), null));
 test(`${variant}: tải nhiều bản ghi lỗi -> không ảnh hưởng bản ghi đủ`, () => {
  const rows = [...Array.from({length: 1000}, () => ({})), row];
  assert.deepEqual(rows.map(pick).filter(value => value !== null), [variant]);
 });
}

test('ưu tiên: đủ tất cả nhánh -> hero rồi proof rồi coupon rồi saving', () => {
 const row = {...base, media, price_original: 150000, price_by_platform, best_coupon};
 assert.equal(pick(row), 'hero');
 assert.equal(pick({...row, media: null}), 'card-proof');
 assert.equal(pick({...row, media: null, price_by_platform: []}), 'card-coupon');
 assert.equal(pick({...row, media: null, price_by_platform: [], best_coupon: null}), 'card-saving');
});
test('hero: 959px, không biết cực đại ngày, không bằng cực đại -> saving', () => {
 const row = {...base, media, price_original: 150000};
 assert.equal(pick({...row, media: {...media, height: 959}}), 'card-saving');
 assert.equal(pickVisual(row, {now}), 'card-saving');
 assert.equal(pickVisual(row, {now, dailyMaxSavingsVnd: 50001}), 'card-saving');
 assert.equal(pickVisual(row, {now, dailyMaxSavingsVnd: 49999}), 'card-saving');
});
test('proof: trùng sàn, giá sai hoặc thiếu nguồn -> plain', () => {
 for (const row of [{...price_by_platform[0]}, {...price_by_platform[1], price_vnd: 0}, {...price_by_platform[1], source: null}]) {
  assert.equal(pick({...base, price_by_platform: [price_by_platform[0], row]}), 'card-plain');
 }
});
test('coupon: rỗng, thiếu danh tính, giảm 0, toàn giá hoặc chuỗi -> plain', () => {
 for (const coupon of [{}, {discount_vnd: 10000}, ...[0, -1, 100000, '10000', NaN].map(discount_vnd => ({...best_coupon, discount_vnd}))]) {
  assert.equal(pick({...base, best_coupon: coupon}), 'card-plain');
 }
});
test('saving: giá gốc không cao hơn, 0, chuỗi -> plain', () => {
 for (const price_original of [0, -1, 100000, 99999, '150000', Infinity]) assert.equal(pick({...base, price_original}), 'card-plain');
});
test('expiring: đúng 24 giờ -> expiring; hơn 1ms -> plain; hết hạn -> null', () => {
 for (const [delta, expected] of [[86400000, 'card-expiring'], [86400001, 'card-plain'], [0, null], [-1, null]]) {
  assert.equal(pick({...base, expires_at: new Date(now + delta).toISOString()}), expected);
 }
 assert.equal(pick({...base, expiresAt: new Date(now + 1).toISOString()}), 'card-plain');
 assert.equal(pick({...base, refresh_by: new Date(now + 1).toISOString()}), 'card-plain');
 assert.equal(pick({...base, expires_at: 'invalid'}), null);
});
test('plain: drop_week cần nhãn chứng cứ; none và huy hiệu tự phong -> null', () => {
 assert.equal(pick({...base, evidence_level: 'drop_week', evidence_label: 'Giảm so với tuần trước.'}), 'card-plain');
 for (const evidence_level of ['drop_week', 'none', 'hot', undefined]) assert.equal(pick({...base, evidence_level}), null);
});
test('venue và poster: trạng thái, ảnh và tỉ lệ phải đúng; suất đúng now còn hợp lệ', () => {
 const venue = cases[6][1], poster = cases[7][1];
 assert.equal(pick({...venue, isOpenNow: 'true'}), null);
 assert.equal(pick({...venue, isOpenNow: false}), null);
 assert.equal(pick({...poster, next_showtime: new Date(now - 1).toISOString()}), null);
 for (const row of [venue, poster]) {
  assert.equal(pick({...row, media: {...row.media, ratio: '1:1'}}), null);
  assert.equal(pick({...row, media: {...row.media, fallback: {active: true}}}), null);
  assert.equal(pick({...row, media: {...row.media, src: ''}}), null);
 }
});
test('đầu vào lỗi và tương lai -> null; không thay đổi đầu vào', () => {
 for (const row of [undefined, null, [], {}, {...base, priceVnd: 0}, {...base, source: {...source, checkedAt: new Date(now + 1).toISOString()}}]) assert.equal(pick(row), null);
 assert.equal(pickVisual(base, {now: NaN}), null);
 const row = structuredClone(cases[0][1]), before = structuredClone(row);
 pick(row); assert.deepEqual(row, before);
});
test('test bắt đột biến: bỏ ngưỡng ảnh hero -> ca ảnh 959px thất bại', async () => {
 const original = await readFile(new URL('../lib/card-variant.mjs', import.meta.url), 'utf8');
 const broken = original.replace('>= 960', '>= 959');
 assert.notEqual(broken, original);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 const row = {...base, price_original: 150000, media: {...media, height: 959}};
 assert.equal(pick(row), 'card-saving');
 assert.throws(() => assert.equal(mutant.pickVisual(row, options), 'card-saving'), assert.AssertionError);
});
