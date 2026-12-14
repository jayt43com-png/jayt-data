import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  chonPhien,
  monCuaPhien,
  dungFlashSessions,
  ganFlashSale,
} from '../lib/phien-flash.mjs';

const T0 = Date.parse('2026-05-01T10:00:00Z');
const GIO = 3600000;
const s = (ms) => Math.floor(ms / 1000);
const iso = (ms) => new Date(ms).toISOString();

describe('chonPhien', () => {
  it('chọn đúng phiên đang chạy kết thúc sớm nhất và phiên kế gần nhất', () => {
    const phien = [
      { promotionid: 1, start_time: s(T0 - 2 * GIO), end_time: s(T0 - GIO) }, // đã hết
      { promotionid: 2, start_time: s(T0 - GIO), end_time: s(T0 + 3 * GIO) }, // đang chạy dài
      { promotionid: 3, start_time: s(T0 - 1800000), end_time: s(T0 + GIO) }, // đang chạy hết sớm hơn
      { promotionid: 4, start_time: s(T0 + 4 * GIO), end_time: s(T0 + 6 * GIO) },
      { promotionid: 5, start_time: s(T0 + 2 * GIO), end_time: s(T0 + 3 * GIO) }, // kế gần nhất
    ];

    const kq = chonPhien(phien, T0);
    assert.equal(kq.dangChay?.promotionid, 3);
    assert.equal(kq.phienKe?.promotionid, 5);
  });

  it('biên: now bằng đúng start_time là đang chạy, bằng đúng end_time là hết', () => {
    const p1 = { promotionid: 10, start_time: s(T0), end_time: s(T0 + GIO) };
    const p2 = { promotionid: 11, start_time: s(T0 - GIO), end_time: s(T0) };

    assert.equal(chonPhien([p1], T0).dangChay?.promotionid, 10);
    assert.equal(chonPhien([p2], T0).dangChay, null);
    assert.equal(chonPhien([p2], T0).phienKe, null);
  });

  it('bỏ qua phiên thiếu hoặc hỏng số', () => {
    const phien = [
      null,
      { promotionid: 1, start_time: NaN, end_time: s(T0 + GIO) },
      { promotionid: 2, start_time: String(s(T0)), end_time: s(T0 + GIO) },
      { promotionid: 3, start_time: s(T0 + GIO), end_time: s(T0) }, // end <= start
      { promotionid: 4, start_time: s(T0), end_time: s(T0) },
      { promotionid: 5, start_time: -10, end_time: s(T0 + GIO) },
    ];

    assert.deepEqual(chonPhien(phien, T0), { dangChay: null, phienKe: null });
    assert.deepEqual(chonPhien(null, T0), { dangChay: null, phienKe: null });
  });
});

describe('monCuaPhien', () => {
  const phienDangChay = { promotionid: 1, start_time: s(T0), end_time: s(T0 + GIO) };
  const phienKe = { promotionid: 2, start_time: s(T0 + GIO), end_time: s(T0 + 2 * GIO) };

  const chuyen = (it) =>
    it.price > 0
      ? { record: { id: `shopee:${it.itemid}`, name: it.name } }
      : { drop: 'thieu-gia' };

  it('bẫy API: hỏi phiên kế nhưng trả món phiên đang chạy -> bỏ và đếm saiPhien', () => {
    const items = [
      { itemid: 1, name: 'Mon chay', price: 10000000, start_time: phienDangChay.start_time, end_time: phienDangChay.end_time },
      { itemid: 2, name: 'Mon sai end', price: 10000000, start_time: phienKe.start_time, end_time: phienKe.end_time + 60 },
      { itemid: 3, name: 'Mon dung ke', price: 10000000, start_time: phienKe.start_time, end_time: phienKe.end_time },
    ];

    const kq = monCuaPhien(items, phienKe, T0, chuyen);
    assert.equal(kq.saiPhien, 2);
    assert.equal(kq.dropped, 0);
    assert.deepEqual(kq.records, [{ id: 'shopee:3', name: 'Mon dung ke' }]);
  });

  it('bỏ trùng theo record.id (giữ món đầu) và đếm dropped', () => {
    const items = [
      { itemid: 10, name: 'Dau', price: 10000000, start_time: phienDangChay.start_time, end_time: phienDangChay.end_time },
      { itemid: 10, name: 'Trung', price: 20000000, start_time: phienDangChay.start_time, end_time: phienDangChay.end_time },
      { itemid: 11, name: 'Khong gia', price: 0, start_time: phienDangChay.start_time, end_time: phienDangChay.end_time },
    ];

    const kq = monCuaPhien(items, phienDangChay, T0, chuyen);
    assert.equal(kq.saiPhien, 0);
    assert.equal(kq.dropped, 1);
    assert.deepEqual(kq.records, [{ id: 'shopee:10', name: 'Dau' }]);
  });
});

describe('dungFlashSessions', () => {
  const taoRecord = (ghiDe = {}) => ({
    id: 'shopee:100',
    name: 'Tai nghe',
    image: 'img.jpg',
    price_vnd: 100000,
    listing_price_vnd: 200000,
    sale_pct_declared: 99, // cố tình sai để kiểm tra không dùng
    aff_link: 'https://aff.example/100',
    url: 'https://shopee.vn/100',
    units_sold: 15,
    flash_sale: { stock: 8 },
    ...ghiDe,
  });

  it('tính lại trạng thái, discountRate từ 2 giá, sắp giảm dần, cắt toiDaMon và xử lý con_suat/units_sold', () => {
    const doc = {
      observed_at: iso(T0 - 60000),
      sessions: [
        // Phiên đã hết (ends_at === now) -> bỏ
        { starts_at: iso(T0 - 2 * GIO), ends_at: iso(T0), records: [taoRecord()] },
        // Phiên đang chạy (starts_at === now), nhãn cũ sai vẫn tính lại đúng
        {
          trang_thai: 'sap-toi',
          starts_at: iso(T0),
          ends_at: iso(T0 + 2 * GIO),
          records: [
            taoRecord({ id: 'shopee:1', price_vnd: 133000, listing_price_vnd: 200000, units_sold: 0, flash_sale: { stock: 0 } }), // 33%
            taoRecord({ id: 'shopee:2', price_vnd: 50000, listing_price_vnd: 200000, units_sold: 20, flash_sale: { stock: 5 } }), // 75%
            taoRecord({ id: 'shopee:3', price_vnd: 100000, listing_price_vnd: 200000, units_sold: 3, flash_sale: { stock: 2 } }), // 50%
            // Các món lỗi phải bỏ: thiếu giá gốc dù có sale_pct_declared, giá gốc <= giá bán, thiếu aff_link
            taoRecord({ id: 'shopee:bad1', listing_price_vnd: null, sale_pct_declared: 50 }),
            taoRecord({ id: 'shopee:bad2', price_vnd: 200000, listing_price_vnd: 200000 }),
            taoRecord({ id: 'shopee:bad3', aff_link: '   ' }),
          ],
        },
        // Hai phiên sắp tới -> chỉ lấy phiên gần nhất, không có con_suat
        { starts_at: iso(T0 + 4 * GIO), ends_at: iso(T0 + 6 * GIO), records: [taoRecord({ id: 'shopee:xa' })] },
        { starts_at: iso(T0 + 2 * GIO), ends_at: iso(T0 + 4 * GIO), records: [taoRecord({ id: 'shopee:ke', flash_sale: { stock: 12 } })] },
      ],
    };

    const kq = dungFlashSessions(doc, T0, { toiDaMon: 2 });
    assert.equal(kq.length, 2);

    const [dangChay, sapToi] = kq;
    assert.equal(dangChay.platform, 'Shopee');
    assert.equal(dangChay.trang_thai, 'dang-chay');
    assert.equal(dangChay.items.length, 2);
    assert.equal(dangChay.items[0].id, 'shopee:2');
    assert.equal(dangChay.items[0].discountRate, 75);
    assert.equal(dangChay.items[0].units_sold, 20);
    assert.equal(dangChay.items[0].flash_sale.con_suat, 5);
    assert.equal(dangChay.items[1].id, 'shopee:3');
    assert.equal(dangChay.items[1].discountRate, 50);

    // Phiên sắp tới tuyệt đối không có con_suat
    assert.equal(sapToi.trang_thai, 'sap-toi');
    assert.equal(sapToi.starts_at, iso(T0 + 2 * GIO));
    assert.equal('con_suat' in sapToi.items[0].flash_sale, false);
  });

  it('biên: stock = 0 và units_sold = 0 không thêm trường vào kết quả', () => {
    const doc = {
      observed_at: iso(T0),
      sessions: [
        {
          starts_at: iso(T0 - GIO),
          ends_at: iso(T0 + GIO),
          records: [taoRecord({ units_sold: 0, flash_sale: { stock: 0 } })],
        },
      ],
    };

    const [phien] = dungFlashSessions(doc, T0);
    const mon = phien.items[0];
    assert.equal('con_suat' in mon.flash_sale, false);
    assert.equal('units_sold' in mon, false);
  });

  it('biên observed_at: đúng 2 giờ vẫn hiện món; quá 2 giờ, tương lai hoặc hỏng -> giữ giờ nhưng items rỗng', () => {
    const phienGoc = [
      { starts_at: iso(T0 - GIO), ends_at: iso(T0 + GIO), records: [taoRecord()] },
    ];

    // Đúng 2 giờ
    const dung2h = dungFlashSessions({ observed_at: iso(T0 - 2 * GIO), sessions: phienGoc }, T0);
    assert.equal(dung2h.length, 1);
    assert.equal(dung2h[0].items.length, 1);

    // Quá 2 giờ 1ms
    const qua2h = dungFlashSessions({ observed_at: iso(T0 - 2 * GIO - 1), sessions: phienGoc }, T0);
    assert.equal(qua2h.length, 1);
    assert.equal(qua2h[0].starts_at, iso(T0 - GIO));
    assert.deepEqual(qua2h[0].items, []);

    // Ở tương lai
    const tuongLai = dungFlashSessions({ observed_at: iso(T0 + 1000), sessions: phienGoc }, T0);
    assert.equal(tuongLai.length, 1);
    assert.deepEqual(tuongLai[0].items, []);

    // Hỏng chuỗi ngày
    const hong = dungFlashSessions({ observed_at: 'khong-hop-le', sessions: phienGoc }, T0);
    assert.equal(hong.length, 1);
    assert.deepEqual(hong[0].items, []);
  });
});

describe('ganFlashSale', () => {
  const flashSessions = [
    {
      platform: 'Shopee',
      trang_thai: 'dang-chay',
      starts_at: iso(T0),
      ends_at: iso(T0 + 2 * GIO),
      items: [
        {
          id: 'shopee:flash:42829560219',
          priceVnd: 199000,
          flash_sale: { starts_at: iso(T0), ends_at: iso(T0 + 2 * GIO), con_suat: 9 },
        },
      ],
    },
    {
      platform: 'Shopee',
      trang_thai: 'sap-toi',
      starts_at: iso(T0 + 2 * GIO),
      ends_at: iso(T0 + 4 * GIO),
      items: [
        {
          id: 'shopee:flash:99999',
          priceVnd: 150000,
          flash_sale: { starts_at: iso(T0 + 2 * GIO), ends_at: iso(T0 + 4 * GIO) },
        },
      ],
    },
  ];

  it('khớp Shopee, mã dạng shop_item và đúng giá flash; không sửa tham số đầu vào', () => {
    const mon = { id: 'sp:322_42829560219', platform: 'Shopee', priceVnd: 199000, name: 'Cáp' };
    const kq = ganFlashSale(mon, flashSessions, T0);

    assert.deepEqual(kq.flash_sale, {
      starts_at: iso(T0),
      ends_at: iso(T0 + 2 * GIO),
      con_suat: 9,
    });
    assert.equal('flash_sale' in mon, false);
  });

  it('giá kệ khác giá flash, khác sàn, hoặc phiên đã hết/chưa chạy -> trả bản sao đã xóa flash_sale cũ', () => {
    const fsCu = { starts_at: iso(T0 - 2 * GIO), ends_at: iso(T0 - GIO) };

    // Giá kệ khác giá flash
    const khacGia = { id: 'sp:322_42829560219', platform: 'Shopee', priceVnd: 205000, flash_sale: fsCu };
    assert.equal('flash_sale' in ganFlashSale(khacGia, flashSessions, T0), false);
    assert.deepEqual(khacGia.flash_sale, fsCu); // không sửa gốc

    // Không phải Shopee
    const khacSan = { id: 'lz:42829560219', platform: 'Lazada', priceVnd: 199000, flash_sale: fsCu };
    assert.equal('flash_sale' in ganFlashSale(khacSan, flashSessions, T0), false);

    // Biên phiên hết (now === ends_at)
    const hetPhien = { id: 'sp:42829560219', platform: 'Shopee', priceVnd: 199000, flash_sale: fsCu };
    assert.equal('flash_sale' in ganFlashSale(hetPhien, flashSessions, T0 + 2 * GIO), false);

    // Món thuộc phiên sắp tới (chưa chạy)
    const sapToi = { id: 'sp:99999', platform: 'Shopee', priceVnd: 150000, flash_sale: fsCu };
    assert.equal('flash_sale' in ganFlashSale(sapToi, flashSessions, T0), false);
  });
});
