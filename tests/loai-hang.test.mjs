// 12/12 M1 (TĐH D1): loại hàng thật + nhãn câu hỏi, so chữ có dấu, không đoán khi không chắc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {loaiHang, nhanHang, ganLoai, LOAI} from '../lib/loai-hang.mjs';

const la = (ten, cat, mong, san = '') => assert.equal(loaiHang(ten, cat, '', san), mong, ten);

test('kệ Gia dụng không còn lẫn áo, giày, cà phê, túi, kính râm, sách (HOC_TGDD mục 3)', () => {
 la('Áo thun CỔ TRÒN nam nữ kiểu trơn tay ngắn', 'Gia dụng', 'mac');
 la('Giày Thể Thao Wika Maru Màu Trắng Navy', null, 'mac');
 la('Kính râm đổi màu nam nữ Seisen Kr06', null, 'mac');
 la('Cà phê sữa hòa tan G7 3in1 hộp 18 gói', 'Gia dụng', 'an');
 la('Túi đeo chéo nam vải canvas chống nước', null, 'tui');
 la('Combo Giáo Trình AutoCAD Phần Cơ Bản', null, 'sach');
 la('Nồi chảo nhôm Lock&Lock chống dính', null, 'bep');
});

test('danh từ đứng trước thắng: ốp tai nghe là phụ kiện máy, cáp không phải cấp (luật 19c)', () => {
 la('Ốp lưng cho tai nghe AirPods Pro 2', null, 'may');
 la('Túi chống sốc đựng tai nghe', null, 'tui');
 la('Cáp sạc nhanh Type-C 1m', null, 'sac');
 la('Nước cấp ẩm cho da khô', 'Chăm sóc cá nhân', 'da');
 la('Ví da nam', null, 'tui');
 la('Gia vị lẩu Tứ Xuyên', null, 'an');
});

test('túi quà, túi giấy, massage, vitamin không vào nhóm sai', () => {
 la('Túi quà tặng ý nghĩa tặng Mẹ', null, 'khac');
 la('Combo 50 túi giấy Kraft Nhật', null, 'khac');
 la('Máy massage cổ Breo N5 mini', 'health_and_beauty', 'khac');
 la('Viên Nhai Bổ Sung Vitamin C', 'Thực phẩm & đồ uống', 'khac');
 la('Tăm nước cầm tay H2ofloss HF-2', null, 'da');
 la('SHEGLAM Bút Tạo Khối 2 in 1', null, 'da');
});

test('sách nhận từ danh mục, tên sách - tác giả, tái bản; đồ học tập riêng', () => {
 la('Đắc Nhân Tâm', 'book', 'sach');
 la('Chuyển hóa tâm thức - Satoru Utsumi', null, 'sach', 'Tiki');
 la('Sách Con Không Bao Giờ Đi Lạc Tái bản 2022', null, 'sach');
 la('Sổ tay ghi chép A5 lò xo', null, 'hoc');
 la('Bút gel mực đen 0.5mm hộp 12 cây', null, 'hoc');
 la('Mô hình robot biến đổi thành xe', null, 'khac');
});

test('nhãn chỉ khi tên ghi rõ', () => {
 assert.deepEqual(nhanHang('Pin sạc dự phòng Aukey 10000mAh PD 18W Type-C', 'sac'), ['10000mAh', 'pin-du-phong', 'typec']);
 assert.deepEqual(nhanHang('Pin dự phòng 20.000 mAh', 'sac'), ['20000mAh', 'pin-du-phong']);
 assert.deepEqual(nhanHang('Tai nghe Bluetooth có mic đàm thoại', 'tai'), ['tai-nghe', 'mic']);
 assert.deepEqual(nhanHang('Áo thun nam cổ tròn', 'mac'), ['nam']);
 assert.deepEqual(nhanHang('Áo thun cổ tròn nam nữ', 'mac'), ['unisex']);
 assert.deepEqual(nhanHang('Gạo ST25 Việt Nam', 'an'), []);
 assert.deepEqual(nhanHang('Áo dài truyền thống Việt Nam', 'mac'), []);
 assert.deepEqual(nhanHang('Bếp từ đơn Sunhouse', 'bep'), ['bep-tu']);
 assert.deepEqual(nhanHang('Sách luyện thi TOEIC 750', 'sach'), ['toeic']);
});

test('ganLoai: không ghi loai khac, không ghi nhan rỗng (M2, giữ cỡ gói); không đổi trường cũ', () => {
 const a = ganLoai({name: 'Mô hình robot', category: 'Gia dụng', priceVnd: 1});
 assert.equal('loai' in a, false); assert.equal('nhan' in a, false); assert.equal(a.category, 'Gia dụng');
 const b = ganLoai({title: 'Cáp sạc Type-C 1m', priceVnd: 1});
 assert.equal(b.loai, 'sac'); assert.deepEqual(b.nhan, ['cap', 'typec']);
 const c = ganLoai({title: 'Cốc giữ nhiệt'}); assert.equal(c.loai, 'bep'); assert.deepEqual(c.nhan, ['giu-nhiet']);
 for (const k of ['tai', 'sac', 'tui', 'mac', 'bep', 'an', 'da', 'sach', 'hoc', 'may', 'khac']) assert.ok(LOAI[k], k);
});

test('export-studio-bundle gắn loại cho liveDealsMulti và kệ deals', () => {
 const src = fs.readFileSync(new URL('../scripts/export-studio-bundle.mjs', import.meta.url), 'utf8');
 assert.match(src, /import \{ganLoai\} from '\.\.\/lib\/loai-hang\.mjs'/);
 assert.match(src, /for \(const row of liveDealsMulti\) ganLoai\(row\);/);
 assert.match(src, /for \(const it of shelfById\.values\(\)\) ganLoai\(it\);/);
});

test('15/12 (M4): đoán dáng tên sách chỉ cho Tiki hoặc nhóm sách của sàn; đuôi "- Hàng Chính Hãng" không phải tác giả', () => {
 la('Vỉ Nướng Điện Lock&Lock EJG222 - Hàng Chính Hãng', null, 'bep', 'Shopee');
 la('Vỉ nướng điện Lock&Lock EJG222BLK 1300W - Màu Đen', 'Nhà cửa', 'bep', 'Lazada');
 assert.notEqual(loaiHang('Máy Lọc Không Khí Mini Để Bàn - Hàng Chính Hãng', null, '', 'Shopee'), 'sach');
 la('Chuyển hóa tâm thức - Satoru Utsumi', null, 'khac', 'Shopee');
 la('Chuyển hóa tâm thức - Satoru Utsumi', 'Sách & Tạp chí', 'sach', 'Shopee');
 la('Chuyển hóa tâm thức - Satoru Utsumi', null, 'sach', 'tiki.vn');
 la('Sách Đắc Nhân Tâm', null, 'sach', 'Shopee');
 la('Truyện tranh Doraemon tập 1', null, 'sach', 'TikTok');
 assert.equal(ganLoai({platform: 'Shopee', name: 'Vỉ Nướng Điện Lock&Lock EJG222 - Hàng Chính Hãng'}).loai, 'bep');
 assert.equal(ganLoai({platform: 'Tiki', name: 'Nhà Giả Kim - Paulo Coelho'}).loai, 'sach');
 assert.equal(ganLoai({platform: 'Shopee', name: 'Nhà Giả Kim - Paulo Coelho'}).loai, undefined);
});

test('15/12 S60: máy tính, điện thoại, điện máy, hộp nhựa, tinh dầu, đồ ăn vào đúng loại; chữ trong lời tả không kéo sai', () => {
 for (const t of ['CPU AMD Ryzen 5 7600', 'VGA GIGABYTE GeForce RTX 4060', 'Card màn hình ASUS Dual RTX 3060', 'Màn hình ViewSonic VA2432-H 24 inch', 'Bộ phát wifi TP-Link Archer AX23', 'OPPO Find N3 16GB 512GB', 'Máy chiếu mini Eroc Mega Full HD']) la(t, 'domestic_application', 'may', 'CellphoneS');
 for (const t of ['Tủ lạnh Aqua Inverter 189 lít', 'Máy giặt LG 9kg', 'Máy lạnh Panasonic 1 HP', 'Smart Tivi Samsung 43 inch']) la(t, null, 'dien', 'Tiki');
 la('Hộp nhựa đựng thực phẩm tủ lạnh 3 ngăn', 'Gia dụng', 'bep', 'Shopee'); la('Tinh dầu sả chanh dùng trong phòng điều hòa', null, 'bep', 'Shopee');
 la('Quạt hơi nước phun sương để bàn thay điều hòa', 'Gia dụng', 'bep', 'Lazada'); la('Bảng nam châm A4 ghi chú tủ lạnh viết bút lông', null, 'hoc', 'Shopee');
 la('Mô hình Skibidi Toilet Speakman Tivi TV Man', null, 'khac', 'Shopee'); la('Bàn chải điện Halio Sonic kháng nước', null, 'da', 'Tiki'); la('Bộ 3 tinh dầu bưởi kích mọc tóc', null, 'da', 'TikTok');
 la('COMBO 5 GÓI SÁCH BÒ XÀO CAY GIÒN', 'Thực phẩm & đồ uống', 'an', 'Shopee'); la('500gr ÓC CHÓ VÀNG MỸ', null, 'an', 'Shopee'); la('Ớt Chưng Hồ Nam Hũ 280g', null, 'an', 'Shopee');
 la('Dụng Cụ Mài Dao Kéo 4 Rãnh Lock&Lock', 'book', 'bep', 'Tiki'); la('Bộ Óc Siêu Phàm', 'book', 'sach', 'Tiki'); la('Thấu hiểu nhân lực gen Z - Kazuyuki Inoue', null, 'sach', 'Tiki');
});

test('15/12 S60: kệ deals ghi loai ở mọi món; mặc định vẫn bỏ khac để gói chính không nặng thêm', () => {
 assert.equal(ganLoai({platform: 'Shopee', name: 'Mô hình robot'}, {ghiDu: true}).loai, 'khac');
 assert.equal('loai' in ganLoai({platform: 'Shopee', name: 'Mô hình robot'}), false);
 assert.match(fs.readFileSync('scripts/kv-deals-refresh.mjs', 'utf8'), /ganLoai\(\{\.\.\.p, name: ten\}, \{ghiDu: true\}\)/);
});

test('15/12 S60: bột đắp mặt, máy hút mụn là làm đẹp; chữ "Du Lịch" không phải quyển lịch; đồ ăn thật vẫn là đồ ăn', () => {
 la('Bột cám gạo trà xanh đắp mặt trắng da mờ mụn', null, 'da', 'Lazada'); la('Bột cà phê nguyên chất tẩy tế bào chết trắng da - 100gr', null, 'da', 'Lazada');
 la('MÁY HÚT MỤN SIÊU TỐC MINI CẦM TAY BLACKHEAD', null, 'da', 'Shopee'); la('Bút Che Khuyết Điểm Và Tạo Khối 2 Đầu', null, 'da', 'Lazada'); la('Sáp vuốt tóc tạo màu', null, 'da', 'Lazada');
 la('Leacat Du Lịch Thời Trang Ba Lô Chống Nước', null, 'tui', 'Lazada'); la('Lịch để bàn 2027 lò xo', null, 'bep', 'Shopee');
 la('Cà phê bột nguyên chất 500g', null, 'an', 'Shopee'); la('Bột cacao nguyên chất 200g', null, 'an', 'Tiki');
});

test('S66: do tieu dung la loai rieng, an vat dung loai, may moc va ten sach khong lot vao', () => {
 for (const t of ['Nước giặt OMO Matic túi 3.6kg', 'Giấy vệ sinh Bless You 10 cuộn', 'Khăn ướt Mamamy 100 tờ', 'Kem đánh răng Colgate 225g', 'Dầu gội Clear bạc hà 630g', 'Sữa tắm Lifebuoy 800g', 'Túi rác tự huỷ 3 cuộn', 'Băng vệ sinh Diana 8 miếng', 'Nước xả vải Downy 1.5L', 'Nước rửa chén Sunlight 750g']) la(t, 'Nhà cửa', 'tieu-dung', 'Lazada');
 la('Bàn Chải Đánh Răng Điện LocknLock ENR346', null, 'da', 'Tiki'); la('Máy Làm Sữa Hạt Mini Đa Năng SEKA', null, 'bep', 'Tiki'); la('Máy triệt lông lạnh cá nhân Halio', null, 'da', 'CellphoneS');
 la('Bánh quy bơ Danisa 454g', null, 'an', 'Shopee'); la('Khô gà lá chanh 500g', null, 'an', 'TikTok'); assert.notEqual(loaiHang('Một Năm Ở Thiên Đường', null, null, 'Tiki'), 'an');
});

test('15/12: cá nhân không phải cá, xô không phải đồ ăn, sách có nhà sách trong tên', () => {
 la('Dạy con quản lý tài chính cá nhân 1980Books', null, 'sach', 'Tiki'); la('Xô đựng nước gấp gọn 13L', 'Thực phẩm & đồ uống', 'bep', 'Shopee');
 la('Khô cá chỉ vàng 500g', null, 'an', 'Shopee'); la('Chậu rửa mặt gấp gọn', null, 'bep', 'Shopee');
});

test('15/12: gói ghi rõ loai khac khi tên có chữ gợi ăn vặt (để /mua không tự xếp theo tên)', () => {
 assert.equal(ganLoai({name: 'Yêu Tiền Tiền Yêu - Kỹ Năng Quản Lý Tài Chính Cá Nhân Cho Người Trẻ', platform: 'Tiki'}).loai !== 'an', true);
 assert.ok('loai' in ganLoai({name: 'Yêu Tiền Tiền Yêu - Kỹ Năng Quản Lý Tài Chính Cá Nhân Cho Người Trẻ', platform: 'Tiki'}));
});

test('15/12 TĐH: cá nhân, cá tính, cá cược không ra ăn vặt; chả cá, cá khô vẫn ra ăn vặt', () => {
 for (const s of ['Bộ kỹ năng quản lý tài chính cá nhân', 'Áo thun nam cá tính', 'Trò chơi cá cược mini']) assert.notEqual(loaiHang(s, null, null, 'Shopee'), 'an', s);
 for (const s of ['Chả cá Nha Trang 500g', 'Cá khô một nắng 300g']) assert.equal(loaiHang(s, null, null, 'Shopee'), 'an', s);
});

test('15/12 S60: hat giong, Creatine, keo cai thuoc khong vao an vat; hat de, hat dieu, hat huong duong, keo deo van la an vat', () => {
 for (const s of ['Hạt giống dưa leo F1 gói 20 hạt', 'Hạt giống mầm rau muống 50g', 'Kẹo dẻo Creatine Monohydrate 4000mg 60 viên', 'Combo 2 vỉ kẹo cai thuốᴄ_lá Nicorette Gum 2mg-30 viên', 'Kẹo dẻo vitamin C cho bé']) assert.notEqual(loaiHang(s, 'Thực phẩm & đồ uống', null, 'Lazada'), 'an', s);
 for (const s of ['Hạt dẻ cười rang muối 500g', 'Hạt điều rang muối Bình Phước 500g', 'Hạt hướng dương vị dừa 250g', 'Kẹo dẻo trái cây Haribo 80g', 'Bánh quy giòn 300g']) assert.equal(loaiHang(s, null, null, 'Shopee'), 'an', s);
});

test('15/12 S60 (M6): ten sach co chu Tra, dung cu bam thit, hu rac gia vi khong vao an vat; mon an Tiki van la an vat', () => {
 assert.equal(loaiHang('Sống Xanh Như Những Lá Trà', null, null, 'Tiki'), 'sach');
 assert.equal(loaiHang('Dụng Cụ Băm Nhỏ Thực Phẩm, Xay Cắt Rau Củ, Nghiền Thịt Bằng Tay LocknLock', null, null, 'Tiki'), 'bep');
 assert.equal(loaiHang('Gift Bộ hũ rắc gia vị 2 cái Fresh Choice', 'lifestyle', null, 'Tiki'), 'bep');
 for (const s of ['Hạt Óc Chó Chandler Nhập Khẩu Mỹ Pams - Hạt Óc Chó Cao Cấp Dễ Tách', 'Trà Ô Long Túi Lọc', 'MỨT GỪNG SẤY KHÔ LÁT MỎNG THÀNH LONG 500G', 'Sữa đặc có đường Dutch Lady cao cấp 380g']) assert.equal(loaiHang(s, null, null, 'Tiki'), 'an', s);
 assert.equal(loaiHang('Lá trà xanh khô', null, null, 'Shopee'), 'an');
});
