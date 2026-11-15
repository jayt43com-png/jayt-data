import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateCategoryPriceBands, attachCategoryPriceBands, recordCategoryId} from '../lib/category-price-band.mjs';

const now = Date.parse('2026-11-14T00:00:00Z');
const at = ms => new Date(ms).toISOString();
const row = (id, price, extra = {}) => ({
 id: String(id), platform: 'shopee', name: `Sản phẩm ${id}`,
 category_id: 'cáp sạc', observedPrice: price, source: 'fixture',
 observed_at: at(now), fixtureOnly: true, ...extra
});
const rows = () => Array.from({length: 8}, (_, i) => row(i, (i + 1) * 10000));
const band = input => calculateCategoryPriceBands(input, {now, allowFixtures: true}).get('cáp sạc');

test('dải giá: tám giá hợp lệ -> tứ phân vị chính xác', () => {
 assert.deepEqual(band(rows()), {min: 25000, max: 65000, n: 8, as_of: at(now)});
});

test('dải giá: thiếu giá hoặc mã món -> không đủ tám món', () => {
 for (const invalid of [{observedPrice: undefined}, {id: ''}, {observedPrice: 0}]) {
  const input = rows();
  Object.assign(input[0], invalid);
  assert.equal(band(input), undefined);
 }
});

test('dải giá: quan sát đúng 72 giờ và hạn đúng hiện tại -> chỉ hạn còn hiệu lực được nhận', () => {
 const input = rows();
 input[0].observed_at = at(now - 72 * 3600000);
 input[0].expires_at = at(now + 1);
 assert.equal(band(input).n, 8);
 input[0].observed_at = at(now - 72 * 3600000 - 1);
 assert.equal(band(input), undefined);
 input[0].observed_at = at(now);
 input[0].expires_at = at(now);
 assert.equal(band(input), undefined);
 input[0].expires_at = at(now + 1);
 input[0].observed_at = at(now + 1);
 assert.equal(band(input), undefined);
});

test('dải giá: trùng món cùng sàn -> chọn quan sát mới nhất, khác sàn vẫn riêng', () => {
 const input = rows();
 input[0].observed_at = at(now - 1000);
 input.push(row(0, 100000));
 assert.deepEqual(band(input), {min: 35000, max: 75000, n: 8, as_of: at(now)});
 input.push(row(0, 10000, {platform: 'lazada'}));
 assert.deepEqual(band(input), {min: 30000, max: 70000, n: 9, as_of: at(now)});
});

test('dải giá: nhiều bản ghi lỗi -> vẫn xử lý nhóm hợp lệ', () => {
 const invalid = Array.from({length: 200}, (_, i) => row(`bad-${i}`, 0));
 assert.deepEqual(band([...invalid, ...rows()]), {min: 25000, max: 65000, n: 8, as_of: at(now)});
 assert.equal(band(invalid), undefined);
});

test('danh mục dự phòng: mã rỗng -> dùng danh mục, mã số không -> giữ mã số', () => {
 assert.equal(recordCategoryId({category_id: '', category: 'Đồ gia dụng'}), 'Đồ gia dụng');
 assert.equal(recordCategoryId({category_id: 0}), '0');
 assert.equal(recordCategoryId({}), null);
});

test('gắn dải giá: nguồn thiếu danh mục -> dùng danh mục món, giá sai xóa kết quả cũ', () => {
 const expected = {min: 25000, max: 65000, n: 8, as_of: at(now)};
 const items = [
  {id: 'good', category_id: 'cáp sạc', priceVnd: 25000},
  {id: 'bad', category_id: 'cáp sạc', priceVnd: 0, category_price_band: expected, price_position: 'vừa'}
 ];
 const result = attachCategoryPriceBands([{items}], new Map([['cáp sạc', expected]]), {productSources: new Map([['good', {}]])});
 assert.deepEqual(result[0].items[0].category_price_band, expected);
 assert.equal(result[0].items[0].price_position, 'vừa');
 assert.equal(Object.hasOwn(result[0].items[1], 'category_price_band'), false);
 assert.equal(Object.hasOwn(result[0].items[1], 'price_position'), false);
});
