import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { tenHang, ganHang } from '../lib/ten-hang.mjs';

describe('tenHang - nhận diện chuẩn và biến thể', () => {
  it('nhận diện hãng quen thuộc và biến thể chính tả', () => {
    assert.equal(tenHang('Bình giữ nhiệt LocknLock 500ml'), 'Lock&Lock');
    assert.equal(tenHang('Hộp cơm thủy tinh Lock & Lock'), 'Lock&Lock');
    assert.equal(tenHang('Router Wifi TPLink Archer C6'), 'TP-Link');
    assert.equal(tenHang('Nước tẩy trang LOreal 400ml'), "L'Oréal");
    assert.equal(tenHang('Giày thể thao Bitis Hunter X'), "Biti's");
    assert.equal(tenHang('Son kem lì Rom&nd Zero Velvet'), 'Romand');
    assert.equal(tenHang('Sữa tươi tiệt trùng TH true MILK 1L'), 'TH true MILK');
    assert.equal(tenHang('Kem đánh răng P/S bảo vệ 123'), 'P/S');
    assert.equal(tenHang('Kem chống nắng La Roche-Posay 50ml'), 'La Roche-Posay');
    assert.equal(tenHang('Cà phê hòa tan Nescafe 3in1'), 'Nescafé');
    assert.equal(tenHang('Sữa rửa mặt Cocoon chiết xuất bí đao'), 'Cocoon');
  });

  it('khớp nguyên từ và KHÔNG bỏ dấu tiếng Việt', () => {
    assert.equal(tenHang('Bút bi Thiên Long TL-027'), 'Thiên Long');
    assert.equal(tenHang('Bút bi Thien Long TL-027'), null);
    assert.equal(tenHang('Mì Hảo Hảo tôm chua cay'), 'Hảo Hảo');
    assert.equal(tenHang('Mì Hao Hao tôm chua cay'), null);
    assert.equal(tenHang('Cáp sạc AnkerPro 100W'), null);
    assert.equal(tenHang('Sữa milo123 hộp lớn'), null);
  });

  it('quy tắc phân biệt hoa thường cho Deli, HP, Sharp và loại trừ apple watch strap', () => {
    assert.equal(tenHang('Bút bi Deli 0.5mm'), 'Deli');
    assert.equal(tenHang('Kéo văn phòng DELI'), 'Deli');
    assert.equal(tenHang('Bánh mì deli buổi sáng'), null);

    assert.equal(tenHang('Laptop HP Pavilion 15'), 'HP');
    assert.equal(tenHang('Máy lạnh 1.5 hp tiết kiệm điện'), null);
    assert.equal(tenHang('Laptop Hp cũ'), null);

    assert.equal(tenHang('Nồi cơm điện Sharp 1.8L'), 'Sharp');
    assert.equal(tenHang('Tủ lạnh SHARP Inverter'), 'Sharp');
    assert.equal(tenHang('Màn hình hiển thị sharp rõ nét'), null);

    assert.equal(tenHang('apple watch strap silicon 44mm'), null);
    assert.equal(tenHang('Dây đeo Apple Watch 44mm'), null);
    assert.equal(tenHang('Apple Watch Series 9 GPS'), 'Apple');
  });
});

describe('tenHang - tương thích, thiết bị Apple, hàng nhái và thứ tự', () => {
  it('bỏ tên hãng đứng sau từ chỉ tương thích', () => {
    assert.equal(tenHang('Ốp lưng cho iPhone 15 Apple'), null);
    assert.equal(tenHang('Cáp Baseus cho Samsung'), 'Baseus');
    assert.equal(tenHang('Bao da dành cho iPad Apple'), null);
    assert.equal(tenHang('Dây sạc dùng cho Xiaomi OPPO'), null);
    assert.equal(tenHang('Chuột Logitech tương thích MacBook'), 'Logitech');
    assert.equal(tenHang('Đế tản nhiệt phù hợp ASUS'), null);
    assert.equal(tenHang('Củ sạc Anker for Samsung'), 'Anker');
    assert.equal(tenHang('Case for Apple iPhone 15'), null);
  });

  it('nhận iPhone/iPad/MacBook/AirPods ở đầu tên, nhưng loại khi là phụ kiện', () => {
    assert.equal(tenHang('iPhone 15 Pro Max 256GB'), 'Apple');
    assert.equal(tenHang('iPad Air 5 64GB WiFi'), 'Apple');
    assert.equal(tenHang('MacBook Air M2 13 inch'), 'Apple');
    assert.equal(tenHang('AirPods Pro 2 USB-C'), 'Apple');

    assert.equal(tenHang('Ốp iPhone 14 trong suốt'), null);
    assert.equal(tenHang('Kính cường lực iPhone 15'), null);
    assert.equal(tenHang('Bao da iPad Pro 11 inch'), null);
    assert.equal(tenHang('Miếng dán màn hình MacBook Air'), null);
    assert.equal(tenHang('Dây đeo AirPods chống rơi'), null);
    assert.equal(tenHang('Dán kính cường lực iPhone 11 MiPow'), 'MiPow');
  });

  it('trả null khi có dấu hiệu hàng nhái hoặc dạng chiết', () => {
    const caAm = [
      'Son môi dupe Romand',
      'Tai nghe AirPods Pro rep 1:1',
      'Giày Nike Air Force replica',
      'Giày Adidas super fake',
      'Áo khoác kiểu dáng Uniqlo',
      'Giày phong cách Converse',
      'Nước hoa chiết 10ml Innisfree',
      'Kem dưỡng CeraVe mẫu thử 5ml',
      'Son Maybelline tester',
      'Giày Nike auth giá rẻ',
    ];
    for (const ten of caAm) {
      assert.equal(tenHang(ten), null, `Phải trả null cho: ${ten}`);
    }
  });

  it('nhiều hãng -> lấy hãng xuất hiện sớm nhất; đầu vào rỗng/lỗi -> null', () => {
    assert.equal(tenHang('Combo chuột Logitech và cáp Anker'), 'Logitech');
    assert.equal(tenHang('Combo cáp Anker và chuột Logitech'), 'Anker');
    assert.equal(tenHang(''), null);
    assert.equal(tenHang(null), null);
    assert.equal(tenHang(123), null);
  });
});

describe('ganHang', () => {
  it('gắn brand từ name hoặc title và không sửa tham số gốc', () => {
    const mon1 = { id: '1', name: 'Chuột không dây Logitech M331' };
    const kq1 = ganHang(mon1);
    assert.equal(kq1.brand, 'Logitech');
    assert.equal('brand' in mon1, false);

    const mon2 = { id: '2', title: 'Bình giữ nhiệt LocknLock 500ml' };
    assert.equal(ganHang(mon2).brand, 'Lock&Lock');
  });

  it('không nhận ra: giữ brand cũ hợp lệ, xóa brand cũ nếu rỗng', () => {
    const giuBrand = { id: '3', name: 'Áo thun trơn cotton', brand: 'LocalBrand' };
    const kqGiu = ganHang(giuBrand);
    assert.equal(kqGiu.brand, 'LocalBrand');
    assert.notEqual(kqGiu, giuBrand);

    const xoaRong = { id: '4', name: 'Áo thun trơn cotton', brand: '   ' };
    const kqXoa = ganHang(xoaRong);
    assert.equal('brand' in kqXoa, false);
    assert.equal(xoaRong.brand, '   ');

    const xoaNull = { id: '5', name: 'Bút chì gỗ', brand: null };
    assert.equal('brand' in ganHang(xoaNull), false);
  });
});

test('tên món thật 14/12: ốp, dán, vỏ không lấy hãng máy; hãng phụ kiện vẫn nhận', () => {
  assert.equal(tenHang('Ốp lưng Samsung Galaxy S25 Plus Clear'), null);
  assert.equal(tenHang('Ốp lưng Samsung Galaxy M55 Zagg Esntl Clear'), 'Zagg');
  assert.equal(tenHang('Dán kính cường lực màn hình Xiaomi 14t/14t Pro Zeelot Full Viền Đen'), 'Zeelot');
  assert.equal(tenHang('IPhone 17 15 11 12 13 Pro Max Frosted Vỏ Bảo Vệ'), null);
  assert.equal(tenHang('Sạc Samsung 45W không kèm cáp T4511'), 'Samsung');
  assert.equal(tenHang('iPhone 16 128GB'), 'Apple');
});
