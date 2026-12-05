import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classifyItemCategory, sanitizeCategoryLabel, typeKeyOf} from '../lib/item-category.mjs';
import {normalizeExistingDealItem} from '../scripts/export-studio-bundle.mjs';

test('V2-11723 [Dương]: gán đúng category và type_key cho 12 nhóm sản phẩm phổ biến gồm cả chữ Việt có dấu đầu từ', () => {
 const cases = [
  ['Trà Gừng Đường Nâu Thảo Mộc Nguyệt An Trà', null, 'Thực phẩm & đồ uống', 'tra'],
  ['[ƯU ĐÃI THÁNG 12] Combo 2 Bịch Cà phê Hòa tan NESCAFÉ CAFE SỮA ĐÁ 25 gói', null, 'Thực phẩm & đồ uống', 'ca-phe'],
  ['[VOUCHER 20%] Thùng 30 Gói/ Set 5 Gói Bún Riêu Cua VIFON 80g', null, 'Thực phẩm & đồ uống', 'mi'],
  ['Thùng 24 hộp 180ml Sữa 9 loại hạt Không Đường Vinamilk', null, 'Thực phẩm & đồ uống', 'sua-hat'],
  ['500Gram Hạt mix sấy nguyên vị gồm Macca, Hạnh nhân', null, 'Thực phẩm & đồ uống', 'hat-kho'],
  ['Socola Đen Đắng Nguyên Chất Không Đường Hộp 120g', null, 'Thực phẩm & đồ uống', 'banh-keo'],
  ['Sốt Đậu Tứ Xuyên Mapo Haidilao Cay Vừa', null, 'Thực phẩm & đồ uống', 'gia-vi'],
  ['Dép nam nữ quai ngang slipper Pathon đế PU', null, 'Giày dép', 'dep'],
  ['Giày nam EVA! Dép nữ! Giày mùa hè!', null, 'Giày dép', 'giay'],
  ['Áo hoodie nỉ nam nữ form rộng mùa đông unisex', null, 'Thời trang', 'ao'],
  ['Set Bộ Ngủ Nữ, Set Bộ Pijama Đũi Vân Mây', null, 'Thời trang', 'do-bo'],
  ['Quần lót mặc trong váy big size 3XL chất cotton', null, 'Thời trang', 'do-lot'],
  ['Nothing Phone 2A Plus 5G 12GB 256GB', null, 'Điện tử', 'dien-thoai'],
  ['Camera IP ngoài trời 4MP TP-Link Tapo C320WS 2K', null, 'Điện tử', 'camera'],
  ['Đèn bàn học HY2266 Bóng LED Chống Cận Bảo Vệ Mắt', null, 'Gia dụng', 'den'],
  ['Khăn giấy rút TopGia thùng 30 gói giấy ăn gấu trúc', null, 'Gia dụng', 'giay-ve-sinh'],
  ['Nước rửa chén gốc thực vật Earth Choice 1L', null, 'Gia dụng', 'rua-chen'],
  ['Giấy dán kính - decal dán cửa kính khổ 60500 cm', null, 'Gia dụng', 'decal'],
  ['Xiaomi Air Fryer Essential 6L', null, 'Gia dụng', 'noi-chien'],
  ['Gel Rửa Mặt Cosrx Tràm Trà Low pH 150ml', null, 'Chăm sóc cá nhân', 'sua-rua-mat'],
  ['Sữa chống nắng nâng tông Skin Aqua SPF50+ 50g', null, 'Chăm sóc cá nhân', 'chong-nang'],
  ['Hộp 2 Kem Đánh Răng CREST Nhập Khẩu Mỹ', null, 'Chăm sóc cá nhân', 'kem-danh-rang'],
  ['Combo 5 Giấy Thấm Dầu Mayan Than Hoạt Tính 100 Tờ', null, 'Chăm sóc cá nhân', 'giay-tham-dau'],
  ['Balo laptop chống nước 15.6 inch sinh viên', null, 'Văn phòng phẩm', 'balo'],
  ['Conan - truyện tranh phiên bản tiếng anh', null, 'Sách', 'sach'],
  ['Tâm lý học tội phạm Tập 2 - 1980 Books', null, 'Sách', 'sach'],
  ['Tã quần trẻ em mềm thoáng khí bịch đại', null, 'Mẹ & bé', 'me-be'],
  ['Mô hình tượng nhân vật Zoro G5 haki 10cm One Piece', null, 'Đồ chơi', 'mo-hinh']
 ];
 for (const [title, rawCat, expectedCat, expectedType] of cases) {
  const res = classifyItemCategory(title, rawCat);
  assert.equal(res.category, expectedCat, `Sai category cho: ${title}`);
  assert.equal(res.typeKey, expectedType, `Sai typeKey cho: ${title}`);
 }
});

test('V2-11723 [Sửa nhãn cũ bị gán sai]: cà phê, mì ly, sữa tắm thú cưng, light novel, bàn chải điện, dầu dưỡng da', () => {
 assert.deepEqual(
  classifyItemCategory('[ƯU ĐÃI THÁNG 12] Combo 2 Cà phê hòa tan NESCAFÉ RED CUP Tinh chất từ cà phê nguyên chất Hũ 200g', 'Chăm sóc cá nhân'),
  {category: 'Thực phẩm & đồ uống', typeKey: 'ca-phe'}
 );
 assert.deepEqual(
  classifyItemCategory('Mì Omachi lẩu cầm tay hương vị lẩu tomyum hải sản ly x 71gr', 'Gia dụng'),
  {category: 'Thực phẩm & đồ uống', typeKey: 'mi'}
 );
 assert.deepEqual(
  classifyItemCategory('Sữa Tắm Cho Chó Mèo Olive Essence Chiết Xuất Từ Nguyên Liệu Thiên Nhiên Chai 450ml', 'Chăm sóc cá nhân'),
  {category: 'Thú cưng', typeKey: 'thu-cung'}
 );
 assert.deepEqual(
  classifyItemCategory('Tôi Yêu Nữ Phản Diện - Tập 2 - Light Novel - Amak Books - Tặng kèm Bookmark, Postcard kèm theo trong sách', 'Văn phòng phẩm'),
  {category: 'Sách', typeKey: 'sach'}
 );
 assert.deepEqual(
  classifyItemCategory('Bàn Chải Điện Mifan Sonic X7 - Pin sạc USB chống nước IPX7', 'Phụ kiện'),
  {category: 'Chăm sóc cá nhân', typeKey: 'ban-chai'}
 );
 assert.deepEqual(
  classifyItemCategory('Dầu làm sáng da toàn thân 80ml - Làm sáng các đường nét trên khuôn mặt, cơ thể', 'Gia dụng'),
  {category: 'Chăm sóc cá nhân', typeKey: 'duong-da'}
 );
});

test('V2-11723 [Âm]: tên mơ hồ hoặc nhãn chung chung trả về null, không đoán bừa', () => {
 const ambiguous = [
  'Tư Tưởng Việt Nam',
  'Phạm Duy Và Tôi',
  'Người Mẹ',
  'Một Năm Ở Thiên Đường',
  'Hương Ước Cổ Làng Xã Đồng Bằng Bắc Bộ',
  'Những Điều Cần Biết Về Lũ Quét',
  'Nghệ Thuật Quản Lý Con Người',
  ''
 ];
 for (const title of ambiguous) {
  assert.deepEqual(classifyItemCategory(title, null), {category: null, typeKey: null}, `Không được đoán cho: ${title}`);
  assert.deepEqual(classifyItemCategory(title, 'Khác'), {category: null, typeKey: null});
  assert.deepEqual(classifyItemCategory(title, 'Tiêu dùng'), {category: null, typeKey: null});
  assert.deepEqual(classifyItemCategory(title, '999999'), {category: null, typeKey: null});
 }
 assert.equal(sanitizeCategoryLabel('4405'), 'Chăm sóc cá nhân');
 assert.equal(sanitizeCategoryLabel('camera'), 'Điện tử');
 assert.equal(sanitizeCategoryLabel('Tổng hợp'), null);
});

test('V2-11723 [Biên chống nhầm từ]: đọc sách, sách bò, bùn trà xanh, dép bánh mì, mic cài áo, xịt khử mùi hương nước hoa', () => {
 assert.deepEqual(classifyItemCategory('Đèn học kẹp bàn đọc sách, làm việc PIXAR Bóng LED chống cận', null), {category: 'Gia dụng', typeKey: 'den'});
 assert.deepEqual(classifyItemCategory('COMBO 5 GÓI SÁCH BÒ XÀO CAY GIÒN 18gr', null), {category: 'Thực phẩm & đồ uống', typeKey: 'an-vat'});
 assert.deepEqual(classifyItemCategory('[#Séfralls] Kem mặt nạ dạng thỏi từ bùn trà xanh 40g', null), {category: 'Chăm sóc cá nhân', typeKey: 'duong-da'});
 assert.deepEqual(classifyItemCategory('Dép bánh mì full size nam nữ đi êm chân', null), {category: 'Giày dép', typeKey: 'dep'});
 assert.deepEqual(classifyItemCategory('Xịt Khử Mùi Dưỡng Trắng Hương Nước Hoa Refre 30ml', null), {category: 'Chăm sóc cá nhân', typeKey: 'khu-mui'});
 assert.deepEqual(classifyItemCategory('Microphone thu âm cài áo không dây cho điện thoại', null), {category: 'Phụ kiện', typeKey: 'micro'});
 assert.equal(typeKeyOf('Phụ tùng thay thế tương thích cho điện thoại'), null);
 assert.equal(typeKeyOf('Miếng dán bảo vệ dùng cho laptop'), null);
 assert.notEqual(typeKeyOf('Balo chống nước đi học'), typeKeyOf('Kem chống nắng nâng tông'));
 assert.notEqual(typeKeyOf('Bình giữ nhiệt Lock&Lock 500ml'), typeKeyOf('Gối ngủ Lock&Lock cao su non'));
});

test('V2-11723 [Tích hợp]: normalizeExistingDealItem gắn category + type_key và xóa category rỗng nếu tên mơ hồ', () => {
 const route = {
  goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa',
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F1%2F2',
  destination_url: 'https://shopee.vn/product/1/2'
 };
 const tea = normalizeExistingDealItem({
  id: 'shopee:1',
  title: 'Trà Gừng Đường Nâu Thảo Mộc Nguyệt An Trà',
  platform: 'shopee',
  priceVnd: 89000,
  deal_tier: 'B',
  sale_pct_declared: 30,
  source: {label: 'shopee.vn', checkedAt: '2026-12-05T20:00:00.000Z'}
 }, '/assets/deals/tea.webp', route);
 assert.equal(tea.category, 'Thực phẩm & đồ uống');
 assert.equal(tea.type_key, 'tra');

 const vague = normalizeExistingDealItem({
  id: 'tiki:1',
  title: 'Người Mẹ',
  category: 'Tiêu dùng',
  platform: 'tiki',
  priceVnd: 119000,
  price_original: 170000,
  saving_vnd: 51000,
  source: {label: 'tiki.vn', checkedAt: '2026-12-05T20:00:00.000Z'}
 }, '/assets/deals/book.webp', route);
 assert.equal(vague.category, undefined);
 assert.equal(vague.type_key, undefined);
});
