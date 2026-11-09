// Synthetic acceptance fixture only. Reuses offline affiliate proofs, never live data.
import {snapshotSample, now} from './site-snapshot.sample.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
export {now};
export async function catalogHygieneSample() {
 const input = await snapshotSample(), seed = input.catalog.records[0];
 const make = (id, name, subType, patch = {}) => {
  const group = id.startsWith('cable') ? 0 : id.startsWith('pair') ? 1 : 2;
  const row = {...structuredClone(seed), id: `TESTONLY-hygiene-${group}-${id}`, name, subType, rating_avg: 4.8, ...patch};
  return {...row, ...ratingFields(row, row.platform, {sourceUrl: row.priceSource.source_url,
   productUrl: row.product_url, observedAt: row.observed_at, provider: 'TEST_API'})};
 };
 const records = Array.from({length: 8}, (_, i) => make(`cable-${i}`, `Cáp sạc USB ${['đỏ', 'đen', 'trắng', 'xanh', 'vàng', 'tím', 'hồng', 'cam'][i]}`, 'cáp sạc'));
 const products = [
  ['Tai nghe không dây âm thanh', 'tai nghe'], ['Củ sạc nhanh công suất cao', 'củ sạc'],
  ['Bình giữ nhiệt inox dung tích', 'bình giữ nhiệt'], ['Chuột không dây văn phòng', 'chuột'],
  ['Bàn phím cơ gõ êm', 'bàn phím'], ['Sách tư duy sáng tạo', 'sách'],
  ['Sạc dự phòng dung lượng lớn', 'sạc dự phòng'], ['Đèn bàn học ánh sáng', 'đèn bàn'],
  ['Quạt điện nhỏ để bàn', 'quạt'], ['Loa bluetooth chống nước di động', 'loa'],
  ['Balo đi học nhiều ngăn', 'balo'], ['Giá đỡ thiết bị gấp gọn', 'giá đỡ'],
  ['Hộp cơm thủy tinh chịu nhiệt', 'hộp cơm'], ['Kệ gỗ trang trí phòng khách', 'kệ gỗ'],
  ['Khăn tắm cotton mềm thấm hút', 'khăn tắm']
 ];
 for (let i = 0; i < products.length; i++) {
  const [name, type] = products[i];
  records.push(make(`pair-${i}-best`, name, type), make(`pair-${i}-copy`, name.split(' ').reverse().join(' '), type));
 }
 for (let i = 0; i < 5; i++) records.push(make(`out-${i}`, `Món hết hàng ${i}`, 'hết hàng', i % 2 ? {stock: 0} : {has_inventory: false}));
 for (let i = 0; i < 5; i++) records.push(make(`low-${i}`, `Món sao thấp ${i}`, 'sao thấp', {rating_avg: 3.8}));
 while (records.length < 100) {
  const i = records.length;
  records.push(make(`extra-${i}`, `Lựa chọn thêm mãhàng${i}`, `tiểu loại ${i}`));
 }
 input.catalog.records = records;
 input.catalog.coupons = [];
 return input;
}
