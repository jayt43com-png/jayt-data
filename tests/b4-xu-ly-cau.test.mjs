// tests/b4-xu-ly-cau.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boDau,
  chuanHoaCau,
  coGopDuoc,
  ganYChinh,
  gopNhomCau,
  laChuDeCam,
  sapXepCoHoi,
  tinhDiemCoHoi,
  tinhJaccard,
} from '../lib/b4-xu-ly-cau.mjs';

const CAP_THU = [
  // 20 cặp phải gộp
  ['mã freeship Shopee', 'mã miễn phí vận chuyển Shopee', true],
  ['voucher Lazada hôm nay', 'mã giảm giá Lazada mới nhất', true],
  ['code giảm giá TikTok Shop', 'mã TikTok hôm nay', true],
  ['mã giảm giá Tiki sách', 'voucher Tiki mua sách', true],
  ['ưu đãi CellphoneS Đà Nẵng', 'khuyến mãi Cellphone S TP Đà Nẵng', true],
  ['mã freeship Lazada 0đ', 'free ship Lazada 0đ', true],
  ['quán bún bò Đà Nẵng ngon', 'ăn bún bò ở đâu Đà Nẵng', true],
  ['quán ăn trưa Hải Châu giá rẻ', 'ăn trưa Hải Châu ngon rẻ', true],
  ['cà phê làm việc Hải Châu', 'quán coffee làm việc ở Hải Châu', true],
  ['quán mì quảng Thanh Khê', 'mì quảng ngon Thanh Khê', true],
  ['hải sản Sơn Trà giá rẻ', 'quán ăn hải sản ở Sơn Trà', true],
  ['quán cơm sinh viên Liên Chiểu', 'cơm sinh viên rẻ Liên Chiểu', true],
  ['mua tai nghe bluetooth Shopee', 'tai nghe bluetooth giá rẻ Shopee', true],
  ['sạc dự phòng 10000mah Tiki', 'mua sạc dự phòng 10000mah trên Tiki', true],
  ['điện thoại giảm giá CellphoneS', 'khuyến mãi điện thoại CellphoneS', true],
  ['xe khách Đà Nẵng Huế', 'đặt xe khách từ Đà Nẵng đi Huế', true],
  ['thuê xe máy Đà Nẵng', 'thuê xe máy giá rẻ ở TP Đà Nẵng', true],
  ['lịch chiếu phim rạp Đà Nẵng', 'lịch chiếu phim Đà Nẵng hôm nay', true],
  ['sự kiện cuối tuần Đà Nẵng', 'cuối tuần Đà Nẵng có sự kiện gì', true],
  ['mã hoàn xu Shopee hôm nay', 'voucher hoàn xu Shopee mới nhất', true],
  // 20 cặp không gộp
  ['mã Shopee', 'mã Lazada', false],
  ['deal tai nghe bluetooth Shopee', 'deal tai nghe bluetooth Lazada', false],
  ['mã freeship Shopee', 'mã freeship TikTok', false],
  ['quán bún bò Đà Nẵng', 'quán mì quảng Đà Nẵng', false],
  ['ăn trưa Hải Châu', 'ăn trưa Liên Chiểu', false],
  ['quán cafe làm việc Hải Châu', 'quán cafe làm việc Sơn Trà', false],
  ['cơm trưa Hải Châu', 'cơm tối Hải Châu', false],
  ['mã giảm giá Shopee', 'cách bán hàng trên Shopee', false],
  ['quán trà sữa Đà Nẵng', 'quán cafe Đà Nẵng', false],
  ['xe khách Đà Nẵng Huế', 'xe khách Đà Nẵng Quy Nhơn', false],
  ['vé máy bay Đà Nẵng Hà Nội', 'vé máy bay Đà Nẵng Sài Gòn', false],
  ['thuê xe máy Đà Nẵng', 'thuê ô tô tự lái Đà Nẵng', false],
  ['lịch chiếu phim CGV Đà Nẵng', 'giá vé bắp nước Lotte Đà Nẵng', false],
  ['tai nghe chụp tai Tiki', 'bàn phím cơ Tiki', false],
  ['lẩu nướng Đà Nẵng', 'buffet chay Đà Nẵng', false],
  ['mã giảm giá Tiki', 'cách đổi trả hàng Tiki', false],
  ['sự kiện pháo hoa Đà Nẵng', 'lễ hội ẩm thực Đà Nẵng', false],
  ['deal giày chạy bộ Shopee', 'deal áo khoác gió Shopee', false],
  ['điện thoại Samsung CellphoneS', 'laptop Asus CellphoneS', false],
  ['quán nhậu Ngũ Hành Sơn', 'quán nhậu Cẩm Lệ', false],
];

for (const [idx, [cauA, cauB, kyVong]] of CAP_THU.entries()) {
  test(`cap #${idx + 1}: "${cauA}" vs "${cauB}" -> ${kyVong}`, () => {
    const kq = coGopDuoc(cauA, cauB, 0.6);
    assert.equal(
      kq.gop,
      kyVong,
      `Sai o cap #${idx + 1} (jaccard=${kq.jaccard}, lyDo=${kq.lyDo})`
    );
  });
}

test('an toan voi chuoi rong, null, undefined va ky tu dac biet', () => {
  assert.equal(boDau(null), '');
  assert.equal(boDau(undefined), '');
  assert.equal(boDau(''), '');
  assert.equal(boDau('   \t\n  '), '');
  assert.equal(boDau('!!!@@@###$$$%%%'), '');
  assert.equal(boDau('Đà Nẵng — Mã Giảm Giá 100%!!!'), 'da nang ma giam gia 100');

  assert.equal(chuanHoaCau(null).size, 0);
  assert.equal(chuanHoaCau(undefined).size, 0);
  assert.equal(chuanHoaCau('').size, 0);
  assert.equal(chuanHoaCau('!!!???').size, 0);
  assert.equal(chuanHoaCau('ở đâu có gì không').size, 0);

  assert.equal(tinhJaccard(null, undefined), 0);
  assert.equal(tinhJaccard(new Set(), new Set()), 0);

  assert.deepEqual(coGopDuoc(null, null), { gop: false, jaccard: 0, lyDo: 'rong' });
  assert.deepEqual(coGopDuoc(undefined, 'mã freeship Shopee'), {
    gop: false,
    jaccard: 0,
    lyDo: 'rong',
  });
  assert.deepEqual(coGopDuoc('', ''), { gop: false, jaccard: 0, lyDo: 'rong' });
  assert.deepEqual(coGopDuoc('!!!@@@', '###$$$'), {
    gop: false,
    jaccard: 0,
    lyDo: 'rong',
  });
  assert.deepEqual(coGopDuoc('ở đâu có gì không', 'ở đâu có gì không'), {
    gop: false,
    jaccard: 0,
    lyDo: 'rong',
  });

  const kqKyTu = coGopDuoc(
    'mã freeship Shopee!!!',
    '  MÃ MIỄN PHÍ VẬN CHUYỂN SHOPEE??  ',
    0.6
  );
  assert.equal(kqKyTu.gop, true);
  assert.equal(kqKyTu.jaccard, 1);
});

test('chan chu de cam theo B13', () => {
  assert.equal(laChuDeCam('vay tiền nhanh Đà Nẵng'), true);
  assert.equal(laChuDeCam('mua thuốc kê đơn online'), true);
  assert.equal(laChuDeCam('mã freeship Shopee'), false);
  assert.equal(laChuDeCam(null), false);
  assert.equal(laChuDeCam(''), false);

  const kq = coGopDuoc('vay tiền nhanh', 'vay tiền lãi thấp');
  assert.equal(kq.gop, false);
  assert.equal(kq.lyDo, 'chu_de_cam');
});

test('gopNhomCau gop bien the, chon cau_mau cao nhat va loc bien rong/cam', () => {
  assert.deepEqual(gopNhomCau(null), []);
  assert.deepEqual(gopNhomCau([]), []);
  assert.deepEqual(gopNhomCau([null, undefined, '', '!!!', 'vay tiền nhanh Đà Nẵng']), []);

  const nhom = gopNhomCau([
    { cau: 'mã freeship Shopee', luot_thay_30n: 500 },
    { cau: 'mã miễn phí vận chuyển Shopee', luot_thay_30n: 1200 },
    { cau: 'deal tai nghe bluetooth Shopee', luot_thay_30n: 300 },
    { cau: 'deal tai nghe bluetooth Lazada', luot_thay_30n: 400 },
    { cau: 'vay tiền nhanh Đà Nẵng', luot_thay_30n: 9999 },
    null,
    { cau: '' },
  ]);

  assert.equal(nhom.length, 3);
  assert.equal(nhom[0].cau_mau, 'mã miễn phí vận chuyển Shopee');
  assert.equal(nhom[0].so_cau, 2);
  assert.equal(nhom[0].tong_luot_thay_30n, 1700);
  assert.equal(nhom[0].y_chinh, 'ma_san');
  assert.equal(nhom[1].cau_mau, 'deal tai nghe bluetooth Lazada');
  assert.equal(nhom[2].cau_mau, 'deal tai nghe bluetooth Shopee');

  const nhomChuoi = gopNhomCau([
    'quán bún bò Đà Nẵng ngon',
    'ăn bún bò ở đâu Đà Nẵng',
    'quán mì quảng Đà Nẵng',
  ]);
  assert.equal(nhomChuoi.length, 2);
  assert.equal(nhomChuoi[0].cau_mau, 'quán bún bò Đà Nẵng ngon');
  assert.equal(nhomChuoi[0].so_cau, 2);
  assert.equal(nhomChuoi[0].y_chinh, 'quan');
  assert.equal(nhomChuoi[0].co_dia_danh_da_nang, true);
  assert.equal(nhomChuoi[1].cau_mau, 'quán mì quảng Đà Nẵng');
});

test('ganYChinh gan dung 5 y dinh va an toan voi null', () => {
  assert.equal(ganYChinh('mã freeship Shopee'), 'ma_san');
  assert.equal(ganYChinh('quán bún bò Đà Nẵng'), 'quan');
  assert.equal(ganYChinh('xe khách Đà Nẵng Huế'), 'di_lai');
  assert.equal(ganYChinh('sự kiện cuối tuần Đà Nẵng'), 'su_kien');
  assert.equal(ganYChinh('điện thoại Samsung CellphoneS'), 'mua_mon');
  assert.equal(ganYChinh(null), 'mua_mon');
});

test('cham diem co hoi C va thu tu 10 cau mau', () => {
  const muoiCauMau = [
    { id: 'Q1', cau_mau: 'quán ăn trưa Hải Châu', luot_thay_30n: 1200, ctr: 0.01, vi_tri: 11, so_muc_du_lieu: 9 },
    { id: 'Q2', cau_mau: 'mã freeship Shopee', luot_thay_30n: 2000, ctr: 0.015, vi_tri: 14, so_muc_du_lieu: 25 },
    { id: 'Q3', cau_mau: 'quán cafe làm việc Đà Nẵng', luot_thay_30n: null, so_lan_hoi_30n: 45, ctr: 0, vi_tri: null, so_muc_du_lieu: 8 },
    { id: 'Q4', cau_mau: 'mã giảm giá Lazada', luot_thay_30n: 1800, ctr: 0.02, vi_tri: 24, so_muc_du_lieu: 16 },
    { id: 'Q5', cau_mau: 'hải sản Sơn Trà', luot_thay_30n: 1000, ctr: 0.01, vi_tri: 25, so_muc_du_lieu: 6 },
    { id: 'Q6', cau_mau: 'deal tai nghe bluetooth Tiki', luot_thay_30n: null, so_lan_hoi_30n: 30, ctr: 0, vi_tri: null, so_muc_du_lieu: 12 },
    { id: 'Q7', cau_mau: 'mã giảm giá CellphoneS Đà Nẵng', luot_thay_30n: 1200, ctr: 0.01, vi_tri: 36, so_muc_du_lieu: 10 },
    { id: 'Q8', cau_mau: 'mã giảm giá TikTok', luot_thay_30n: 1500, ctr: 0.03, vi_tri: 35, so_muc_du_lieu: 6 },
    { id: 'Q9', cau_mau: 'sự kiện cuối tuần Đà Nẵng', luot_thay_30n: 2500, ctr: 0.005, vi_tri: 12, so_muc_du_lieu: 0 },
    { id: 'Q10', cau_mau: 'lịch chiếu phim rạp Đà Nẵng', luot_thay_30n: 1600, ctr: 0.01, vi_tri: 15, so_muc_du_lieu: 3 },
  ];

  const kq = sapXepCoHoi(muoiCauMau);
  assert.deepEqual(
    kq.map((x) => x.id),
    ['Q2', 'Q1', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'Q10']
  );
  assert.equal(kq[0].diem, 1970);
  assert.equal(kq[1].diem, 1782);
  assert.equal(kq[2].diem, 1350);
  assert.equal(kq[3].diem, 1058.4);
  assert.equal(kq[4].diem, 891);
  assert.equal(kq[5].diem, 600);
  assert.equal(kq[6].diem, 534.6);
  assert.equal(kq[7].diem, 436.5);
  assert.equal(kq[8].trang_thai, 'cho_du_lieu');
  assert.equal(kq[9].trang_thai, 'cho_du_lieu');

  assert.deepEqual(sapXepCoHoi(null), []);
  assert.deepEqual(tinhDiemCoHoi(null), {
    diem: 0,
    luot_thay_quy_doi: 0,
    h: 1,
    d: 0,
    u: 1,
    trang_thai: 'cho_du_lieu',
  });
});
