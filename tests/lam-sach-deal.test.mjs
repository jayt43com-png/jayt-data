import test from 'node:test';
import assert from 'node:assert/strict';
import {lamSachTen, loaiTheoTen, lamSachDeals} from '../lib/lam-sach-deal.mjs';

test('ten: bo ngoac khuyen mai o dau, giu ten that', () => {
 assert.equal(lamSachTen('(Mega sale 12.12) Bình giữ nhiệt Lock&Lock 500ml'), 'Bình giữ nhiệt Lock&Lock 500ml');
 assert.equal(lamSachTen('[Flash Sale] Tai nghe Bluetooth'), 'Tai nghe Bluetooth');
 assert.equal(lamSachTen('(11.11) [Sale] Áo khoác'), 'Áo khoác');
 assert.equal(lamSachTen('Decal Trang Trí Noel 2025'), 'Decal Trang Trí Noel 2025');
 assert.equal(lamSachTen('[HÀNG AUTH] Nước hoa 212'), '[HÀNG AUTH] Nước hoa 212');
 assert.equal(lamSachTen('(Mới) Bình nước'), '(Mới) Bình nước');
});

test('loai duong: may tinh ve Cong nghe, sach ve Sach, hop nhua ve Gia dung', () => {
 for (const t of ['CPU Intel Core i5 12400F', 'CPU AMD Ryzen 7 5700X', 'Card màn hình MSI RTX 3060 Ventus', 'Màn hình Samsung Odyssey G5 32 inch',
  'Hệ thống Wifi Mesh cho toàn ngôi nhà AC1300', 'DJI Action 4 Combo', 'Điện thoại OPPO Find N3 16GB'])
  assert.equal(loaiTheoTen(t), 'Công nghệ', t);
 for (const t of ['Combo Minh Triết Nội Tại Bản Ngã', 'Combo 365 ngày luyện vẽ Nhân Vật Manga 2 Tập', 'HBR On Leadership'])
  assert.equal(loaiTheoTen(t), 'Sách', t);
 assert.equal(loaiTheoTen('Hộp nhựa đựng thực phẩm Inochi 1L'), 'Gia dụng');
 assert.equal(loaiTheoTen('Tinh dầu xả JAVA 100ml'), 'Làm đẹp');
 assert.equal(loaiTheoTen('Đèn led dán trần xe hơi 12V'), 'Xe & phụ tùng');
});

test('loai am: phu kien va chu gan giong khong bi keo nham', () => {
 assert.equal(loaiTheoTen('Dán kính cường lực màn hình iPhone 11 KingKong'), 'Phụ kiện');
 assert.equal(loaiTheoTen('Ốp lưng điện thoại Samsung A15'), 'Phụ kiện');
 assert.equal(loaiTheoTen('Đồng hồ thông minh HONOR Watch 2i Màn hình 1.85'), null);
 assert.equal(loaiTheoTen('Kệ sách gỗ 5 tầng'), null);
 assert.equal(loaiTheoTen('Đèn đọc sách kẹp bàn'), null);
 assert.equal(loaiTheoTen('Nồi chiên không dầu Lock&Lock'), null);
});

test('gop trung cung san giu mon giam sau hon, khac san giu ca hai', () => {
 const items = [
  {id: 'a', platform: 'shopee', title: 'Mặt nạ Nhau Thai cừu cấp ẩm', discountRate: 0.3},
  {id: 'b', platform: 'lazada', title: 'Tinh dầu nước hoa Aroma Perfume'},
  {id: 'c', platform: 'shopee', title: '(Flash Sale) Mặt nạ nhau thai cừu cấp ẩm', discountRate: 0.5},
  {id: 'd', platform: 'tiktokshop', title: 'Tinh dầu nước hoa Aroma Perfume'},
  {id: 'e', platform: 'lazada', title: 'Tinh dầu nước hoa Aroma Perfume', listed_price_original: 200000, priceVnd: 100000}
 ];
 const r = lamSachDeals(items);
 assert.deepEqual(r.items.map(x => x.id), ['c', 'e', 'd']);
 assert.equal(r.dem.trung, 2);
 assert.equal(r.items[0].title, 'Mặt nạ nhau thai cừu cấp ẩm');
});

test('ten ngan cut con 2 chu thi dung ten du', () => {
 const x = {platform: 'tiki', title: 'HBR On Leadership - Lãnh Đạo Hiệu Quả', title_short: 'HBR ON'};
 lamSachDeals([x]);
 assert.equal(x.title_short, 'HBR On Leadership - Lãnh Đạo Hiệu Quả');
 assert.equal(x.category, 'Sách');
});

test('S27: bỏ dòng tên rác, giữ món thật có quà kèm', async () => {
 const {laTenRac, lamSachDeals: sach} = await import('../lib/lam-sach-deal.mjs');
 for (const t of ['Liên kết này dành cho một món quà tặng kèm; đó là một món quà bổ sung, cáp Type-C. Vui lòng không để lại đánh giá nếu chưa được phép', 'Link bù tiền chênh lệch', 'Bù phí vận chuyển', 'Không đặt mua sản phẩm này']) assert.equal(laTenRac(t), true, t);
 for (const t of ['Sạc dự phòng 10000mAh kèm quà tặng cáp Type-C', 'Cáp TP-Link 1m', 'Kem bù nước ban đêm', 'Nồi chiên không dầu 5L', 'Áo thun không cổ']) assert.equal(laTenRac(t), false, t);
 const r = sach([{platform: 'TikTok', name: 'Liên kết này dành cho quà'}, {platform: 'TikTok', name: 'Ghế gấp'}]);
 assert.equal(r.items.length, 1); assert.equal(r.dem.rac, 1);
});
