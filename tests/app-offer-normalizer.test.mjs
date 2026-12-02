// tests/app-offer-normalizer.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_HAN_NGAY,
  dinhDangVnd,
  doiDonViTien,
  lamSachVanBanKhach,
  kiemTraVanBanKhach,
  taoKhoaOffer,
  chuanHoaHan,
  chuanHoaGiaTri,
  kiemTraVung,
  docDoiTuong,
  ganNguCanh,
  tinhGiaTriV,
  chamDiemUuDai,
  ganNhanTrongNgay,
  chuanHoaUuDai,
  chuanHoaDanhSachUuDai,
} from "../lib/app-offer-normalizer.mjs";

const NOW = "2026-12-02T07:00:00+07:00";

test("01. chuanHoaHan: dinh dang ngay VN dd/mm/yyyy, dd.mm.yyyy, dd-mm-yyyy va chu tieng Viet ve ISO YYYY-MM-DD +07:00", () => {
  const c1 = chuanHoaHan("Áp dụng đến 15/12/2026", NOW);
  assert.equal(c1.hopLe, true);
  assert.equal(c1.hetHanNgay, "2026-12-15");
  assert.equal(c1.hetHanIso, "2026-12-15T23:59:59+07:00");

  const c2 = chuanHoaHan("HSD: 28.12.2026", NOW);
  assert.equal(c2.hopLe, true);
  assert.equal(c2.hetHanNgay, "2026-12-28");

  const c3 = chuanHoaHan("Hiệu lực đến 19-12-2026", NOW);
  assert.equal(c3.hopLe, true);
  assert.equal(c3.hetHanNgay, "2026-12-19");

  const c4 = chuanHoaHan("Đến hết ngày 24 tháng 12 năm 2026", NOW);
  assert.equal(c4.hopLe, true);
  assert.equal(c4.hetHanNgay, "2026-12-24");
});

test("02. chuanHoaHan: ho tro gio phut, het thang, ngay ngan vat qua nam, ISO Z va tieng Anh", () => {
  const g1 = chuanHoaHan("Hết hạn 18:00 ngày 10/12/2026", NOW);
  assert.equal(g1.hopLe, true);
  assert.equal(g1.hetHanNgay, "2026-12-10");
  assert.equal(g1.hetHanIso, "2026-12-10T18:00:00+07:00");

  const g2 = chuanHoaHan("Đến 23h59 ngày 31/12/2026", NOW);
  assert.equal(g2.hopLe, true);
  assert.equal(g2.hetHanIso, "2026-12-31T23:59:00+07:00");

  const t1 = chuanHoaHan("Áp dụng hết tháng 12/2026", NOW);
  assert.equal(t1.hopLe, true);
  assert.equal(t1.hetHanNgay, "2026-12-31");

  const s1 = chuanHoaHan("Áp dụng đến hết 15/01", NOW);
  assert.equal(s1.hopLe, true);
  assert.equal(s1.hetHanNgay, "2027-01-15");

  const iso1 = chuanHoaHan("2026-12-31T16:59:59Z", NOW);
  assert.equal(iso1.hopLe, true);
  assert.equal(iso1.hetHanNgay, "2026-12-31");
  assert.equal(iso1.hetHanIso, "2026-12-31T23:59:59+07:00");

  const en1 = chuanHoaHan("Valid until 20 Dec 2026", NOW);
  assert.equal(en1.hopLe, true);
  assert.equal(en1.hetHanNgay, "2026-12-20");
});

test("03. chuanHoaHan: khoang ngay hop le, khoang vat nam va ngay map mo MM/DD cuu duoc", () => {
  const r1 = chuanHoaHan("Từ 01/12 đến 25/12/2026", NOW);
  assert.equal(r1.hopLe, true);
  assert.equal(r1.batDauNgay, "2026-12-01");
  assert.equal(r1.hetHanNgay, "2026-12-25");

  const r2 = chuanHoaHan("Từ 20/12 đến 15/01/2027", NOW);
  assert.equal(r2.hopLe, true);
  assert.equal(r2.batDauNgay, "2026-12-20");
  assert.equal(r2.hetHanNgay, "2027-01-15");

  const r3 = chuanHoaHan("Từ 11/10/2026 đến 12/05/2026", NOW);
  assert.equal(r3.hopLe, true);
  assert.equal(r3.batDauNgay, "2026-11-10");
  assert.equal(r3.hetHanNgay, "2026-12-05");
});

test("04. chuanHoaHan: loai tuyet doi uu dai het han (ngay cu, qua gio trong ngay, dung moc hien tai)", () => {
  const e1 = chuanHoaHan("Áp dụng đến 01/12/2026", NOW);
  assert.equal(e1.hopLe, false);
  assert.equal(e1.lyDo, "da_het_han");

  const e2 = chuanHoaHan("Hết hạn 06:00 ngày 02/12/2026", NOW);
  assert.equal(e2.hopLe, false);
  assert.equal(e2.lyDo, "da_het_han");

  const e3 = chuanHoaHan("2026-12-02T00:00:00Z", NOW);
  assert.equal(e3.hopLe, false);
  assert.equal(e3.lyDo, "da_het_han");
});

test("05. chuanHoaHan: giu uu dai con han trong ngay hom nay (<24h) va bat co sapHetHan", () => {
  const today = chuanHoaHan("Áp dụng duy nhất 02/12/2026", NOW);
  assert.equal(today.hopLe, true);
  assert.equal(today.hetHanNgay, "2026-12-02");
  assert.equal(today.hetHanIso, "2026-12-02T23:59:59+07:00");
  assert.equal(today.sapHetHan, true);
});

test("06. chuanHoaHan: loai thieu han, chuong trinh thuong xuyen, ngay mau thuan va ngay sai lich", () => {
  for (const input of [null, undefined, "", "   ", "Chương trình thường xuyên cho mọi khách hàng", "Ưu đãi ví điện tử"]) {
    const kq = chuanHoaHan(input, NOW);
    assert.equal(kq.hopLe, false);
    assert.equal(kq.lyDo, "khong_co_han");
  }

  const m1 = chuanHoaHan("Từ 20/12/2026 đến 15/12/2026", NOW);
  assert.equal(m1.hopLe, false);
  assert.equal(m1.lyDo, "ngay_mau_thuan");

  const inv1 = chuanHoaHan("Áp dụng đến 31/02/2026", NOW);
  assert.equal(inv1.hopLe, false);
  assert.equal(inv1.lyDo, "ngay_khong_hop_le");

  const inv2 = chuanHoaHan("Áp dụng hết tháng 13/2026", NOW);
  assert.equal(inv2.hopLe, false);
  assert.equal(inv2.lyDo, "ngay_khong_hop_le");
});

test("07. chuanHoaHan: loai han dai bat thuong >540 ngay va chap nhan dung bien 540 ngay", () => {
  assert.equal(MAX_HAN_NGAY, 540);

  // 2026-12-02 + 540 ngay (2028 la nam nhuan) = 2028-05-25
  const ok540 = chuanHoaHan("Áp dụng đến 25/05/2028", NOW);
  assert.equal(ok540.hopLe, true);
  assert.equal(ok540.hetHanNgay, "2028-05-25");
  assert.equal(ok540.conLaiNgay, 540);

  const over541 = chuanHoaHan("Áp dụng đến 26/05/2028", NOW);
  assert.equal(over541.hopLe, false);
  assert.equal(over541.lyDo, "dai_han_bat_thuong");

  const farFuture = chuanHoaHan("Hiệu lực đến 31/12/2099", NOW);
  assert.equal(farFuture.hopLe, false);
  assert.equal(farFuture.lyDo, "dai_han_bat_thuong");
});

test("08. chuanHoaGiaTri: giam tien thang (d, K, VND, trieu va so nhieu dau cham ngan)", () => {
  const g1 = chuanHoaGiaTri("Giảm 50.000đ cho đơn từ 200.000đ");
  assert.equal(g1.hopLe, true);
  assert.equal(g1.kieuGiaTri, "giam");
  assert.equal(g1.soTienVnd, 50000);
  assert.equal(g1.nguongVnd, 200000);
  assert.equal(g1.giaTriText, "Giảm 50.000đ");

  const g2 = chuanHoaGiaTri("Giảm 30K đơn từ 99K");
  assert.equal(g2.soTienVnd, 30000);
  assert.equal(g2.nguongVnd, 99000);

  const g3 = chuanHoaGiaTri("Giảm 1,5 triệu đơn từ 15 triệu");
  assert.equal(g3.soTienVnd, 1500000);
  assert.equal(g3.nguongVnd, 15000000);

  const g4 = chuanHoaGiaTri("Giảm trực tiếp 500.000đ khi trả thẻ VIB đơn từ 10.000.000đ");
  assert.equal(g4.soTienVnd, 500000);
  assert.equal(g4.nguongVnd, 10000000);
});

test("09. chuanHoaGiaTri: giam % co tran (tien truoc %) va giam % khong tran", () => {
  const p1 = chuanHoaGiaTri("Giảm 20% tối đa 30K cho đơn từ 100K");
  assert.equal(p1.hopLe, true);
  assert.equal(p1.kieuGiaTri, "phan_tram");
  assert.equal(p1.phanTram, 20);
  assert.equal(p1.tranVnd, 30000);
  assert.equal(p1.khongTran, false);
  assert.equal(p1.nguongVnd, 100000);
  assert.equal(p1.giaTriText, "Giảm tối đa 30.000đ (20%)");

  const p2 = chuanHoaGiaTri("Giảm 10% (giảm đến 100K) đơn từ 300K");
  assert.equal(p2.tranVnd, 100000);
  assert.equal(p2.giaTriText, "Giảm tối đa 100.000đ (10%)");

  const p3 = chuanHoaGiaTri("Giảm 12,5% tối đa 25K đơn từ 150K");
  assert.equal(p3.phanTram, 12.5);
  assert.equal(p3.tranVnd, 25000);

  const p4 = chuanHoaGiaTri("Giảm 25% không ghi mức tối đa, đơn từ 80K");
  assert.equal(p4.phanTram, 25);
  assert.equal(p4.tranVnd, null);
  assert.equal(p4.khongTran, true);
  assert.equal(p4.nguongVnd, 80000);
});

test("10. chuanHoaGiaTri: hoan tien %, hoan co dinh, hoan khong tran va nguong hoa don", () => {
  const h1 = chuanHoaGiaTri("Hoàn 10% tối đa 100.000đ đơn từ 500.000đ");
  assert.equal(h1.hopLe, true);
  assert.equal(h1.kieuGiaTri, "hoan");
  assert.equal(h1.phanTram, 10);
  assert.equal(h1.tranVnd, 100000);
  assert.equal(h1.nguongVnd, 500000);
  assert.equal(h1.giaTriText, "Hoàn tối đa 100.000đ (10%)");

  const h2 = chuanHoaGiaTri("Hoàn tiền 20.000đ cho hóa đơn từ 100.000đ");
  assert.equal(h2.kieuGiaTri, "hoan");
  assert.equal(h2.soTienVnd, 20000);
  assert.equal(h2.nguongVnd, 100000);
  assert.equal(h2.giaTriText, "Hoàn 20.000đ");

  const h3 = chuanHoaGiaTri("Hoàn ngay 5% không trần khi thanh toán QR");
  assert.equal(h3.kieuGiaTri, "hoan");
  assert.equal(h3.phanTram, 5);
  assert.equal(h3.tranVnd, null);
  assert.equal(h3.khongTran, true);
  assert.equal(h3.nguongVnd, 0);

  const h4 = chuanHoaGiaTri("Hoàn 8% tối đa 80K khi đóng tiền điện nước từ 300K");
  assert.equal(h4.tranVnd, 80000);
  assert.equal(h4.nguongVnd, 300000);
});

test("11. chuanHoaGiaTri: chuan hoa giam den thanh toi da va tang qua khong suy dien gia tri tien", () => {
  const d1 = chuanHoaGiaTri("Giảm đến 100K khi quét VNPAY-QR");
  assert.equal(d1.hopLe, true);
  assert.equal(d1.kieuGiaTri, "giam");
  assert.equal(d1.soTienVnd, 100000);
  assert.equal(d1.giaTriText, "Giảm tối đa 100.000đ");

  const t1 = chuanHoaGiaTri("Tặng voucher 30.000đ cho lần đặt xe tiếp theo");
  assert.equal(t1.hopLe, true);
  assert.equal(t1.kieuGiaTri, "tang");
  assert.equal(t1.soTienVnd, 30000);
  assert.equal(t1.nguongVnd, 0);

  const t2 = chuanHoaGiaTri("Tặng 01 ly cà phê khi thanh toán từ 120.000đ");
  assert.equal(t2.hopLe, true);
  assert.equal(t2.kieuGiaTri, "tang");
  assert.equal(t2.soTienVnd, 0);
  assert.equal(t2.nguongVnd, 120000);
  assert.equal(t2.giaTriText, "Tặng 01 ly cà phê");
});

test("12. chuanHoaGiaTri: khong doc nham so trong ten ma uu dai, giu so suat va doc dinh dang tieng Anh", () => {
  const m1 = chuanHoaGiaTri("Nhập mã GIAM20 giảm 20.000đ đơn từ 120K");
  assert.equal(m1.hopLe, true);
  assert.equal(m1.soTienVnd, 20000);
  assert.equal(m1.nguongVnd, 120000);

  const s1 = chuanHoaGiaTri("Giảm 10.000đ, 500 suất/ngày, đơn từ 50.000đ");
  assert.equal(s1.soTienVnd, 10000);
  assert.equal(s1.nguongVnd, 50000);
  assert.equal(s1.soSuat, "500 suất/ngày");

  const en1 = chuanHoaGiaTri("Get 25% off up to 40,000 VND, min spend 100,000 VND");
  assert.equal(en1.kieuGiaTri, "phan_tram");
  assert.equal(en1.phanTram, 25);
  assert.equal(en1.tranVnd, 40000);
  assert.equal(en1.nguongVnd, 100000);

  const en2 = chuanHoaGiaTri("Save 30K on GrabFood orders from 90K");
  assert.equal(en2.kieuGiaTri, "giam");
  assert.equal(en2.soTienVnd, 30000);
  assert.equal(en2.nguongVnd, 90000);

  const en3 = chuanHoaGiaTri("Cashback 15% max 50K min order 200K");
  assert.equal(en3.kieuGiaTri, "hoan");
  assert.equal(en3.phanTram, 15);
  assert.equal(en3.tranVnd, 50000);
  assert.equal(en3.nguongVnd, 200000);
});

test("13. chuanHoaGiaTri: khong nham 'toi da 2 lan' thanh tran tien va xu ly don khong gioi han", () => {
  const c1 = chuanHoaGiaTri("Giảm 20% tối đa 2 lần/tháng cho đơn từ 100K");
  assert.equal(c1.hopLe, true);
  assert.equal(c1.tranVnd, null);
  assert.equal(c1.khongTran, true);
  assert.equal(c1.nguongVnd, 100000);

  const c2 = chuanHoaGiaTri("Giảm 15k không giới hạn đơn tối thiểu");
  assert.equal(c2.hopLe, true);
  assert.equal(c2.soTienVnd, 15000);
  assert.equal(c2.nguongVnd, 0);
});

test("14. chuanHoaGiaTri: loai vong quay/boc tham, phan tram sai va chuoi nhieu/null", () => {
  const l1 = chuanHoaGiaTri("Quay số trúng thưởng lên tới 1.000.000đ");
  assert.equal(l1.hopLe, false);
  assert.equal(l1.lyDo, "vong_quay_boc_tham");

  const l2 = chuanHoaGiaTri("Bốc thăm nhận hoàn tiền lên đến 500K");
  assert.equal(l2.hopLe, false);
  assert.equal(l2.lyDo, "vong_quay_boc_tham");

  const badPct = chuanHoaGiaTri("Giảm 150% tối đa 50K");
  assert.equal(badPct.hopLe, false);
  assert.equal(badPct.lyDo, "gia_tri_khong_hop_le");

  for (const noisy of [null, undefined, "", "   ### ---  ", "Ưu đãi đặc biệt tháng 12 cho khách hàng thân thiết"]) {
    const res = chuanHoaGiaTri(noisy);
    assert.equal(res.hopLe, false);
    assert.equal(res.lyDo, "khong_doc_duoc_gia_tri_va_dieu_kien");
  }
});

test("15. doiDonViTien va dinhDangVnd: xu ly bien chuoi, dau ngan cach va gia tri loi", () => {
  assert.equal(doiDonViTien("50.000", "đ"), 50000);
  assert.equal(doiDonViTien("10.000.000", "đ"), 10000000);
  assert.equal(doiDonViTien("40,000", "VND"), 40000);
  assert.equal(doiDonViTien("1,5", "triệu"), 1500000);
  assert.equal(doiDonViTien("-10", "k"), null);
  assert.equal(doiDonViTien(null, "k"), null);

  assert.equal(dinhDangVnd(50000), "50.000đ");
  assert.equal(dinhDangVnd(1500000), "1.500.000đ");
  assert.equal(dinhDangVnd(Number.NaN), "0đ");
});

test("16. kiemTraVung: loai uu dai chi ngoai Da Nang va giu dung ghi chu Da Nang / toan quoc", () => {
  const ngoai = kiemTraVung("Giảm 50.000đ đơn từ 250.000đ, chỉ áp dụng tại Hà Nội và TP.HCM");
  assert.equal(ngoai.hopLe, false);
  assert.equal(ngoai.lyDo, "ngoai_da_nang");

  const dn = kiemTraVung("Giảm 30.000đ tại Highlands Coffee Đà Nẵng đơn từ 90.000đ");
  assert.equal(dn.hopLe, true);
  assert.equal(dn.vung, "da_nang");
  assert.equal(dn.ghiChuVung, "áp dụng tại Highlands Coffee Đà Nẵng");

  const tq = kiemTraVung("Giảm 20.000đ khi thanh toán QR");
  assert.equal(tq.hopLe, true);
  assert.equal(tq.vung, "toan_quoc");
  assert.equal(tq.ghiChuVung, null);
});

test("17. docDoiTuong va ganNguCanh: nhan dien chinh xac doi tuong va ngu canh", () => {
  assert.equal(docDoiTuong("Ưu đãi người mới: giảm 40K đơn 0đ"), "nguoi_moi");
  assert.equal(docDoiTuong("Giảm 500.000đ cho chủ thẻ tín dụng VIB"), "chu_the");
  assert.equal(docDoiTuong("Giảm 20.000đ khi thanh toán QR"), "moi_nguoi");

  assert.deepEqual(ganNguCanh("Đặt GrabFood ăn trưa giảm 30K"), ["an_trua"]);
  assert.deepEqual(ganNguCanh("Hoàn 8% khi đóng tiền điện nước từ 300K"), ["hoa_don"]);
  assert.deepEqual(ganNguCanh("Mua vé xem phim CGV và thanh toán Shopee"), ["san_tmdt", "phim"]);
});

test("18. lamSachVanBanKhach va kiemTraVanBanKhach: loai dau cham than va tu cam, giu 'sieu thi'", () => {
  const dirty = "Siêu ưu đãi HOT giảm sốc 50K ngay nhé!!! Nhận hoa hồng hấp dẫn!";
  const clean = lamSachVanBanKhach(dirty);
  assert.equal(clean.includes("!"), false);
  assert.equal(/hoa\s+hồng/i.test(clean), false);
  assert.equal(kiemTraVanBanKhach(clean).hopLe, true);

  const supermarket = lamSachVanBanKhach("Giảm 30.000đ tại siêu thị Co.opmart Đà Nẵng");
  assert.equal(supermarket, "Giảm 30.000đ tại siêu thị Co.opmart Đà Nẵng");
  assert.equal(kiemTraVanBanKhach(supermarket).hopLe, true);

  const checkBang = kiemTraVanBanKhach("Giảm ngay 50.000đ!");
  assert.equal(checkBang.hopLe, false);
  assert.ok(checkBang.viPham.includes("dau_cham_than"));

  const checkComm = kiemTraVanBanKhach("Nhận hoa hồng 5% mỗi đơn");
  assert.equal(checkComm.hopLe, false);
  assert.ok(checkComm.viPham.includes("hoa_hong"));
});

test("19. tinhGiaTriV va chamDiemUuDai: khop cong thuc diem M1, M2, M3, M4 trong tai lieu B2", () => {
  const m2 = chamDiemUuDai({
    id: "m2",
    ngu_canh: ["san_tmdt"],
    kieu_gia_tri: "phan_tram",
    phan_tram: 20,
    tran_vnd: null,
    khong_tran: true,
    nguong_vnd: 0,
    doi_tuong: "moi_nguoi",
    het_han: "2026-12-07T07:00:00+07:00",
    lan_dau_thay: "2026-12-02T05:00:00+07:00",
  }, NOW, 50);
  assert.equal(m2.V_vnd, 60000);
  assert.equal(m2.diem, 100);

  const m1 = chamDiemUuDai({
    id: "m1",
    ngu_canh: ["san_tmdt"],
    kieu_gia_tri: "giam",
    so_tien_vnd: 50000,
    khong_tran: false,
    nguong_vnd: 0,
    doi_tuong: "moi_nguoi",
    het_han: "2026-12-07T07:00:00+07:00",
    lan_dau_thay: "2026-12-02T01:00:00+07:00",
  }, NOW, 40);
  assert.equal(m1.V_vnd, 50000);
  assert.equal(m1.diem, 98);

  const m3 = chamDiemUuDai({
    id: "m3",
    ngu_canh: ["an_trua"],
    kieu_gia_tri: "giam",
    so_tien_vnd: 35000,
    khong_tran: false,
    nguong_vnd: 50000,
    doi_tuong: "moi_nguoi",
    het_han: "2026-12-02T19:00:00+07:00",
    lan_dau_thay: "2026-12-02T02:00:00+07:00",
  }, NOW, 30);
  assert.equal(m3.V_vnd, 35000);
  assert.equal(m3.diem, 76.5);
  assert.equal(m3.nhan_han, "Hết hạn hôm nay");

  const m4 = chamDiemUuDai({
    id: "m4",
    ngu_canh: ["phim"],
    kieu_gia_tri: "hoan",
    phan_tram: 20,
    tran_vnd: 30000,
    khong_tran: false,
    nguong_vnd: 80000,
    doi_tuong: "moi_nguoi",
    het_han: "2026-12-07T07:00:00+07:00",
    lan_dau_thay: "2026-11-29T07:00:00+07:00",
  }, NOW, 25);
  assert.equal(m4.V_vnd, 19200);
  assert.equal(m4.diem, 50.36);

  const vOverride = tinhGiaTriV({ kieu_gia_tri: "phan_tram", phan_tram: 10, tran_vnd: 40000, nguong_vnd: 300000 }, 850000);
  assert.equal(vOverride.V_vnd, 40000);
});

test("20. ganNhanTrongNgay: uu dai khong_tran khong vao Dang dung nhat du diem cao nhat", () => {
  const ds = ganNhanTrongNgay([
    { id: "m2", diem: 100, V_vnd: 60000, khong_tran: true },
    { id: "m1", diem: 98, V_vnd: 50000, khong_tran: false },
    { id: "m3", diem: 76.5, V_vnd: 35000, khong_tran: false },
    { id: "m6", diem: 60.5, V_vnd: 30000, khong_tran: false },
    { id: "m7", diem: 58, V_vnd: 500000, khong_tran: false },
  ]);

  assert.equal(ds[0].id, "m2");
  assert.equal(ds[0].nhan, "Đang được dùng");
  assert.equal(ds[1].id, "m1");
  assert.equal(ds[1].nhan, "Đáng dùng nhất");
  assert.equal(ds[2].nhan, null);
});

test("21. taoKhoaOffer: sha1 on dinh theo ten app, tieu de chuan hoa va han", () => {
  const k1 = taoKhoaOffer("MoMo", "  Giảm   50K  ", "2026-12-31T23:59:59+07:00");
  const k2 = taoKhoaOffer("momo", "giảm 50k", "2026-12-31T23:59:59+07:00");
  const k3 = taoKhoaOffer("momo", "giảm 50k", "2026-12-30T23:59:59+07:00");

  assert.equal(k1.length, 40);
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test("22. chuanHoaUuDai: chuan hoa tron ven ban ghi hop le va bao dam chu sach cho khach", () => {
  const kq = chuanHoaUuDai({
    app: "ZaloPay",
    tieu_de: "[HOT] Siêu ưu đãi giảm 20% tối đa 30K tại Highlands Coffee Đà Nẵng nhé!!!",
    mo_ta: "Áp dụng đơn từ 100K đến hết 20/12/2026",
    link_chinh_thuc: "https://zalopay.vn/uu-dai/highlands",
    luot_bam_7_ngay: 25,
  }, NOW);

  assert.equal(kq.hopLe, true);
  assert.equal(kq.offer.het_han_ngay, "2026-12-20");
  assert.equal(kq.offer.het_han, "2026-12-20T23:59:59+07:00");
  assert.equal(kq.offer.kieu_gia_tri, "phan_tram");
  assert.equal(kq.offer.phan_tram, 20);
  assert.equal(kq.offer.tran_vnd, 30000);
  assert.equal(kq.offer.nguong_vnd, 100000);
  assert.equal(kq.offer.gia_tri_text, "Giảm tối đa 30.000đ (20%)");
  assert.equal(kq.offer.vung, "da_nang");
  assert.ok(kq.offer.ngu_canh.includes("an_trua"));
  assert.equal(kiemTraVanBanKhach(kq.offer.tieu_de).hopLe, true);
  assert.equal(kiemTraVanBanKhach(kq.offer.gia_tri_text).hopLe, true);
  assert.equal(kiemTraVanBanKhach(kq.offer.ghi_chu_vung).hopLe, true);
  assert.ok(kq.offer.diem > 0);
});

test("23. chuanHoaUuDai: xu ly an toan dau vao null/undefined/thieu app/het han/dai han", () => {
  assert.equal(chuanHoaUuDai(null, NOW).hopLe, false);
  assert.equal(chuanHoaUuDai(undefined, NOW).hopLe, false);
  assert.equal(chuanHoaUuDai({}, NOW).biLoai.ly_do, "thieu_app");

  const expired = chuanHoaUuDai({
    app: "MoMo",
    tieu_de: "Giảm 50K đơn từ 200K",
    han: "01/12/2026",
  }, NOW);
  assert.equal(expired.hopLe, false);
  assert.equal(expired.biLoai.ly_do, "da_het_han");

  const tooLong = chuanHoaUuDai({
    app: "MoMo",
    tieu_de: "Giảm 50K đơn từ 200K",
    han: "31/12/2029",
  }, NOW);
  assert.equal(tooLong.hopLe, false);
  assert.equal(tooLong.biLoai.ly_do, "dai_han_bat_thuong");
});

test("24. chuanHoaDanhSachUuDai: 0 uu dai het han lot qua, khu trung sha1, gan nhan va an toan khi rong/null", () => {
  const empty1 = chuanHoaDanhSachUuDai(null, NOW);
  assert.deepEqual(empty1.hopLe, []);
  assert.equal(empty1.thongKe.tong, 0);

  const empty2 = chuanHoaDanhSachUuDai([], NOW);
  assert.deepEqual(empty2.hopLe, []);

  const rawList = [
    {
      app: "ShopeePay",
      tieu_de: "Giảm 50.000đ đơn từ 150.000đ trên Shopee",
      han: "15/12/2026",
      luot_bam_7_ngay: 40,
    },
    {
      app: "shopeepay",
      tieu_de: "  giảm   50.000đ đơn từ 150.000đ trên Shopee ",
      han: "15/12/2026",
      luot_bam_7_ngay: 10,
    },
    {
      app: "VNPAY-QR",
      tieu_de: "Giảm 35.000đ ăn trưa đơn từ 50.000đ!",
      han: "02/12/2026",
      luot_bam_7_ngay: 30,
    },
    { app: "MoMo", tieu_de: "Giảm 40K đơn 100K", han: "01/12/2026" },
    { app: "MoMo", tieu_de: "Giảm 40K đơn 100K", han: "06:00 ngày 02/12/2026" },
    { app: "ZaloPay", tieu_de: "Giảm 20K chương trình thường xuyên" },
    { app: "ZaloPay", tieu_de: "Giảm 20K đơn 100K", han: "31/12/2030" },
    { app: "Viettel Money", tieu_de: "Quay số trúng thưởng 1.000.000đ", han: "20/12/2026" },
    { app: "Grab", tieu_de: "Giảm 30K chỉ áp dụng tại Hà Nội", han: "20/12/2026" },
    null,
  ];

  const kq = chuanHoaDanhSachUuDai(rawList, NOW);
  assert.equal(kq.thongKe.tong, 10);
  assert.equal(kq.thongKe.trungLap, 1);
  assert.equal(kq.hopLe.length, 2);
  assert.equal(kq.biLoai.length, 7);

  const nowMs = new Date(NOW).getTime();
  for (const offer of kq.hopLe) {
    assert.ok(new Date(offer.het_han).getTime() > nowMs, "Khong duoc de lot uu dai het han");
    assert.equal(kiemTraVanBanKhach(offer.tieu_de).hopLe, true);
    assert.equal(kiemTraVanBanKhach(offer.gia_tri_text).hopLe, true);
    assert.equal(kiemTraVanBanKhach(offer.pham_vi).hopLe, true);
    if (offer.nhan) assert.equal(kiemTraVanBanKhach(offer.nhan).hopLe, true);
    if (offer.nhan_han) assert.equal(kiemTraVanBanKhach(offer.nhan_han).hopLe, true);
  }

  assert.equal(kq.hopLe[0].nhan, "Đáng dùng nhất");
});

test("25. chuanHoaHan: chan gio het han trong khoang ngay, gio thieu phut, ISO roll-over, ngay ngan cu va bai mo ban", () => {
  const rExpired = chuanHoaHan("Từ 01/12/2026 đến 02/12/2026 06:00", NOW);
  assert.equal(rExpired.hopLe, false);
  assert.equal(rExpired.lyDo, "da_het_han");

  const hNoMin = chuanHoaHan("Hết hạn 06h ngày 02/12/2026", NOW);
  assert.equal(hNoMin.hopLe, false);
  assert.equal(hNoMin.lyDo, "da_het_han");

  const isoRollover = chuanHoaHan("2026-02-31T23:59:59Z", NOW);
  assert.equal(isoRollover.hopLe, false);
  assert.equal(isoRollover.lyDo, "ngay_khong_hop_le");

  const oldShort = chuanHoaHan("Áp dụng đến hết 15/03", NOW);
  assert.equal(oldShort.hopLe, false);
  assert.equal(oldShort.lyDo, "da_het_han");

  const startOnly = chuanHoaHan("Mở bán từ 20/12/2026", NOW);
  assert.equal(startOnly.hopLe, false);
  assert.equal(startOnly.lyDo, "khong_co_han");

  const publishAndEnd = chuanHoaHan("Đăng ngày 01/12/2026, áp dụng đến 20/12/2026", NOW);
  assert.equal(publishAndEnd.hopLe, true);
  assert.equal(publishAndEnd.hetHanNgay, "2026-12-20");
});

test("26. chuanHoaGiaTri: khong xoa nham so tien sau cum ma giam gia / ma uu dai", () => {
  const c1 = chuanHoaGiaTri("Tặng mã giảm giá 50K đơn từ 200K");
  assert.equal(c1.hopLe, true);
  assert.equal(c1.soTienVnd, 50000);
  assert.equal(c1.nguongVnd, 200000);

  const c2 = chuanHoaGiaTri("Tặng mã ưu đãi 100.000đ đơn từ 500.000đ");
  assert.equal(c2.hopLe, true);
  assert.equal(c2.kieuGiaTri, "tang");
  assert.equal(c2.soTienVnd, 100000);
  assert.equal(c2.nguongVnd, 500000);

  const c3 = chuanHoaGiaTri("Áp dụng mã giảm giá 30K cho đơn từ 150K");
  assert.equal(c3.hopLe, true);
  assert.equal(c3.soTienVnd, 30000);
  assert.equal(c3.nguongVnd, 150000);
});

test("27. chuanHoaGiaTri: chan nham so khong phai tien o mNguong va ho tro mau tieng Viet / don vi khong dau", () => {
  const n1 = chuanHoaGiaTri("Giảm 20K cho giao dịch 100% online, đơn tối thiểu 100K");
  assert.equal(n1.hopLe, true);
  assert.equal(n1.soTienVnd, 20000);
  assert.equal(n1.nguongVnd, 100000);

  const n2 = chuanHoaGiaTri("Giảm 50K khi thanh toán 02 vé CGV");
  assert.equal(n2.hopLe, true);
  assert.equal(n2.soTienVnd, 50000);
  assert.equal(n2.nguongVnd, 0);

  const v1 = chuanHoaGiaTri("Giảm giá 50.000d");
  assert.equal(v1.hopLe, true);
  assert.equal(v1.soTienVnd, 50000);
  assert.equal(v1.giaTriText, "Giảm 50.000đ");

  const v2 = chuanHoaGiaTri("Giảm tới 20% tối đa đến 30K");
  assert.equal(v2.hopLe, true);
  assert.equal(v2.kieuGiaTri, "phan_tram");
  assert.equal(v2.phanTram, 20);
  assert.equal(v2.tranVnd, 30000);
  assert.equal(v2.khongTran, false);
  assert.equal(v2.giaTriText, "Giảm tối đa 30.000đ (20%)");

  const v3 = chuanHoaGiaTri("Giảm 25 nghin cho đơn hàng có giá trị từ 150 ngan");
  assert.equal(v3.hopLe, true);
  assert.equal(v3.soTienVnd, 25000);
  assert.equal(v3.nguongVnd, 150000);
});

test("28. chuanHoaUuDai: lam sach pham_vi, don ngoac rong, fallback lan_dau_thay rong va chan bai chi co ngay mo ban", () => {
  const ok = chuanHoaUuDai({
    app: "ZaloPay",
    tieu_de: "Giảm giá 50.000d đơn từ 200K",
    pham_vi: "Áp dụng toàn quốc (nhận hoa hồng) nhé!!!",
    han: "20/12/2026",
    lan_dau_thay: "",
  }, NOW);
  assert.equal(ok.hopLe, true);
  assert.equal(ok.offer.pham_vi, "Áp dụng toàn quốc");
  assert.equal(kiemTraVanBanKhach(ok.offer.pham_vi).hopLe, true);
  assert.equal(ok.offer.lan_dau_thay, NOW);

  const noExpiry = chuanHoaUuDai({
    app: "MoMo",
    tieu_de: "Giảm 50K đơn từ 200K",
    mo_ta: "Mở bán từ 20/12/2026",
  }, NOW);
  assert.equal(noExpiry.hopLe, false);
  assert.equal(noExpiry.biLoai.ly_do, "khong_co_han");
});
