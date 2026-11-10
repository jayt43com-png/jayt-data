import {snapshotSample, now} from '../../../fixtures/site-snapshot.sample.mjs';
export {now};
export async function under50Sample() {
 const input = await snapshotSample();
 const names = ['Bút mực xanh', 'Sổ ghi chép', 'Kẹp giấy màu', 'Thước nhựa dẻo', 'Tẩy chì trắng', 'Nhãn vở đẹp',
  'Bánh gạo rong biển', 'Hạt điều rang', 'Kẹo trái cây', 'Truyện tranh thiếu nhi', 'Tiểu thuyết mùa hè', 'Tập thơ quê hương',
  'Cáp USB ngắn', 'Ốp lưng trong suốt', 'Dây đeo cổ tay', 'Túi đựng bút'];
 input.catalog.records = input.catalog.records.slice(0, names.length).map((row, index) => {
  const salePrice = 10000 + index * 1000, listingPrice = 60000 + index % 3 * 2000;
  return {...row, name: names[index], category: ['Văn phòng phẩm', 'Sách', 'Đồ ăn vặt', 'Phụ kiện'][index % 4],
   source: 'fixture', observedPrice: salePrice, salePrice, listingPrice,
   discountEvidence: {...row.discountEvidence, observedPrice: salePrice, salePrice, listingPrice}};
 });
 return input;
}
