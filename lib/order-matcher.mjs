// lib/order-matcher.mjs
// Bộ ghép lượt bấm /go với đơn hàng theo đặc tả B12 (Node.js >= 20, không gói ngoài).

export const CUA_SO_PHUT_MAC_DINH = 10;
export const CUA_SO_GIO_GHEP_LAI_MAC_DINH = 72;
export const NGUONG_TY_LE_GHEP_MEM = 0.2;
export const MUI_GIO_VN_PHUT = 420; // UTC+7

const TRANG_THAI_HUY = new Set([
  'huy',
  'da_huy',
  'huy_don',
  'cancelled',
  'canceled',
  'rejected',
  'tu_choi',
  'void',
  'refunded',
  'refund',
  'returned',
  'return',
  'return_refund',
  'invalid',
  'hoan_tien',
  'da_hoan_tien',
  'hoan_tra',
  'da_hoan_tra',
  'tra_hang',
  'da_tra_hang',
  'khong_hop_le',
  'failed',
  'that_bai',
]);

const TIEN_TO_HUY = [
  'cancelled_',
  'canceled_',
  'rejected_',
  'refunded_',
  'returned_',
  'huy_',
  'da_huy_',
  'hoan_tien_',
  'tra_hang_',
  'khong_hop_le_',
];

const BIEU_THUC_NGAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const BIEU_THUC_NGAY_GIO =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:\s*(Z|[+-]\d{2}(?::?\d{2})?))?$/i;
const BIEU_THUC_CO_MUI_GIO_RO = /(?:GMT|UTC|Z|[+-]\d{2}(?::?\d{2})?)\s*$/i;
const BIEU_THUC_TIEN_TO_10 = /^[a-z0-9]{10}$/i;
const BIEU_THUC_SO_SACH = /^[+-]?\d+(?:\.\d+)?$/;

function chuanHoaChuoi(giaTri) {
  if (giaTri === null || giaTri === undefined) return '';
  return String(giaTri).trim().toLowerCase();
}

function layChuoiSach(giaTri) {
  if (giaTri === null || giaTri === undefined) return '';
  return String(giaTri).trim();
}

function docOffsetPhut(tzChuoi) {
  if (!tzChuoi) return null;
  if (tzChuoi === 'Z' || tzChuoi === 'z') return 0;
  const khop = /^([+-])(\d{2})(?::?(\d{2}))?$/.exec(tzChuoi);
  if (!khop) return null;
  const dau = khop[1] === '-' ? -1 : 1;
  const gio = Number(khop[2]);
  const phut = khop[3] ? Number(khop[3]) : 0;
  if (gio > 23 || phut > 59) return null;
  return dau * (gio * 60 + phut);
}

function taoMocUtcHopLe(nam, thang, ngay, gio, phut, giay, miliGiay) {
  if (thang < 1 || thang > 12 || ngay < 1 || ngay > 31 || gio > 23 || phut > 59 || giay > 59) {
    return null;
  }
  const utcMs = Date.UTC(nam, thang - 1, ngay, gio, phut, giay, miliGiay);
  if (!Number.isFinite(utcMs)) return null;
  const kiemTra = new Date(utcMs);
  if (
    kiemTra.getUTCFullYear() !== nam ||
    kiemTra.getUTCMonth() !== thang - 1 ||
    kiemTra.getUTCDate() !== ngay
  ) {
    return null;
  }
  return utcMs;
}

/**
 * Chuẩn hóa thời gian về mốc epoch (ms) độc lập với múi giờ máy chạy.
 * - Chuỗi có Z hoặc offset (+07:00, +0700, +07, -05:00, có hoặc không có khoảng trắng trước offset) được đọc đúng offset.
 * - Chuỗi ngày (YYYY-MM-DD) hoặc ngày giờ không có offset (kể cả phần thập phân micro/nano giây) hiểu theo muiGioMacDinhPhut (mặc định +07:00).
 * - Số Unix giây (1e9..1e12) được đổi sang ms; số ms giữ nguyên.
 */
export function chuanHoaThoiGian(giaTri, muiGioMacDinhPhut = MUI_GIO_VN_PHUT) {
  if (giaTri === null || giaTri === undefined || giaTri === '') return null;

  if (giaTri instanceof Date) {
    const ms = giaTri.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof giaTri === 'number') {
    if (!Number.isFinite(giaTri)) return null;
    if (giaTri >= 1e9 && giaTri < 1e12) return Math.round(giaTri * 1000);
    return giaTri;
  }

  if (typeof giaTri !== 'string') return null;
  const chuoi = giaTri.trim();
  if (!chuoi) return null;

  const offsetMacDinh = Number.isFinite(muiGioMacDinhPhut) ? muiGioMacDinhPhut : MUI_GIO_VN_PHUT;

  const khopNgay = BIEU_THUC_NGAY.exec(chuoi);
  if (khopNgay) {
    const utcMs = taoMocUtcHopLe(Number(khopNgay[1]), Number(khopNgay[2]), Number(khopNgay[3]), 0, 0, 0, 0);
    return utcMs === null ? null : utcMs - offsetMacDinh * 60_000;
  }

  const khopNgayGio = BIEU_THUC_NGAY_GIO.exec(chuoi);
  if (khopNgayGio) {
    const nam = Number(khopNgayGio[1]);
    const thang = Number(khopNgayGio[2]);
    const ngay = Number(khopNgayGio[3]);
    const gio = Number(khopNgayGio[4]);
    const phut = Number(khopNgayGio[5]);
    const giay = khopNgayGio[6] ? Number(khopNgayGio[6]) : 0;
    const miliGiay = khopNgayGio[7] ? Number(khopNgayGio[7].slice(0, 3).padEnd(3, '0')) : 0;
    const tzChuoi = khopNgayGio[8];
    const offsetPhut = tzChuoi ? docOffsetPhut(tzChuoi) : offsetMacDinh;
    if (offsetPhut === null) return null;

    const utcMs = taoMocUtcHopLe(nam, thang, ngay, gio, phut, giay, miliGiay);
    return utcMs === null ? null : utcMs - offsetPhut * 60_000;
  }

  if (BIEU_THUC_CO_MUI_GIO_RO.test(chuoi)) {
    const ms = Date.parse(chuoi);
    return Number.isFinite(ms) ? ms : null;
  }

  return null;
}

/**
 * Kiểm tra trạng thái đơn có phải đã hủy, hoàn tiền, trả hàng hoặc không hợp lệ hay không.
 */
export function laDonHuy(trangThai) {
  if (typeof trangThai !== 'string') return false;
  const khongDau = trangThai
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[-_\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!khongDau) return false;
  if (TRANG_THAI_HUY.has(khongDau)) return true;
  return TIEN_TO_HUY.some((tienTo) => khongDau.startsWith(tienTo));
}

/**
 * Kiểm tra lượt bấm có phải lưu lượng thử nghiệm QA (from=qa) hay không.
 */
export function laClickQa(click) {
  if (!click || typeof click !== 'object') return false;
  return chuanHoaChuoi(click.from) === 'qa';
}

/**
 * Tách giá trị 1 sub dạng "from-b-p-sub4" (hỗ trợ cả trường hợp from có dấu "-").
 */
export function tachSubDon(subGiaTri) {
  if (typeof subGiaTri !== 'string') return null;
  const sach = subGiaTri.trim();
  if (!sach) return null;
  const phan = sach.split('-');
  if (phan.length < 4) return null;

  const sub4 = phan[phan.length - 1].trim();
  const p = phan[phan.length - 2].trim();
  const b = phan[phan.length - 3].trim();
  const from = phan.slice(0, -3).join('-').trim();
  if (!sub4 || !from) return null;

  return {
    from,
    b,
    p,
    sub4,
    sub4DuPhong: phan.length > 4 ? phan.slice(3).join('-').trim() : null,
  };
}

/**
 * Lọc danh sách lượt bấm /go thật (loại bản ghi không hợp lệ và lượt bấm from=qa).
 */
export function locClickThat(clickList) {
  if (!Array.isArray(clickList)) return [];
  return clickList.filter(
    (item) => item && typeof item === 'object' && layChuoiSach(item.click_id) !== '' && !laClickQa(item),
  );
}

function docSoTien(giaTri) {
  if (typeof giaTri === 'number') {
    return Number.isFinite(giaTri) ? giaTri : null;
  }
  if (typeof giaTri === 'string') {
    const sach = giaTri.trim();
    if (sach && BIEU_THUC_SO_SACH.test(sach)) {
      const so = Number(sach);
      return Number.isFinite(so) ? so : null;
    }
  }
  return null;
}

function docTienTuDon(don) {
  if (!don || typeof don !== 'object') return null;
  const tienGhiNhan = docSoTien(don.tien_ghi_nhan);
  if (tienGhiNhan !== null) return tienGhiNhan;
  const soTien = docSoTien(don.so_tien);
  if (soTien !== null) return soTien;
  return null;
}

function layTienGoc(don) {
  const tien = docTienTuDon(don);
  return tien !== null ? tien : 0;
}

function layMaDon(don) {
  const ma = layChuoiSach(don.order_id) || layChuoiSach(don.ma_don) || layChuoiSach(don.id);
  return ma || null;
}

function laCoGhepMem(giaTri) {
  if (giaTri === true || giaTri === 1) return true;
  if (typeof giaTri === 'string') {
    const chuan = giaTri.trim().toLowerCase();
    return chuan === '1' || chuan === 'true';
  }
  return false;
}

function layOffsetBanGhi(banGhi, offsetMacDinh) {
  return typeof banGhi?.mui_gio_phut === 'number' && Number.isFinite(banGhi.mui_gio_phut)
    ? banGhi.mui_gio_phut
    : offsetMacDinh;
}

function dinhDangPhanTram(tyLe) {
  const phanTram = Math.round(tyLe * 10000) / 100;
  return `${String(phanTram).replace('.', ',')}%`;
}

/**
 * Gộp các bản ghi đơn trùng mã theo (san, order_id không phân biệt hoa thường) để không tính trùng.
 * - Hợp nhất tiền an toàn giữa tien_ghi_nhan và so_tien: ưu tiên số hợp lệ của bản mới hơn,
 *   không để null/undefined ở bản cập nhật xóa mất tiền hợp lệ ở bản trước.
 * - Nếu một bản ghi có trạng thái hủy/hoàn/trả, trạng thái hủy được ưu tiên và vẫn giữ thông tin sub/click_id.
 */
function gopDonTrungMa(donList, muiGioDonPhut) {
  const danhSach = [];
  const viTriTheoKhoa = new Map();
  let soDonTrungMa = 0;

  if (!Array.isArray(donList)) {
    return { danhSach, soDonTrungMa };
  }

  for (const don of donList) {
    if (!don || typeof don !== 'object') continue;

    const maDon = layMaDon(don);
    const sanNorm = chuanHoaChuoi(don.san);

    if (!maDon) {
      danhSach.push({ ...don, _trungMaDaGop: false });
      continue;
    }

    const khoa = `${sanNorm}::${maDon.toLowerCase()}`;
    if (!viTriTheoKhoa.has(khoa)) {
      viTriTheoKhoa.set(khoa, danhSach.length);
      danhSach.push({ ...don, _trungMaDaGop: false });
      continue;
    }

    soDonTrungMa++;
    const idx = viTriTheoKhoa.get(khoa);
    const cu = danhSach[idx];

    const tsCapNhatCu = chuanHoaThoiGian(cu.ts_cap_nhat, layOffsetBanGhi(cu, muiGioDonPhut));
    const tsCapNhatMoi = chuanHoaThoiGian(don.ts_cap_nhat, layOffsetBanGhi(don, muiGioDonPhut));
    let moiLaBanSau = true;
    if (tsCapNhatCu !== null && tsCapNhatMoi !== null) {
      moiLaBanSau = tsCapNhatMoi >= tsCapNhatCu;
    } else if (tsCapNhatCu !== null && tsCapNhatMoi === null) {
      moiLaBanSau = false;
    }

    const banTruoc = moiLaBanSau ? cu : don;
    const banSau = moiLaBanSau ? don : cu;

    const clickIdSau = layChuoiSach(banSau.click_id);
    const clickIdTruoc = layChuoiSach(banTruoc.click_id);
    const tienBanSau = docTienTuDon(banSau);
    const tienBanTruoc = docTienTuDon(banTruoc);
    const tienHopNhat = tienBanSau !== null ? tienBanSau : tienBanTruoc;

    const hopNhat = {
      ...banTruoc,
      ...banSau,
      order_id: layMaDon(banSau) || layMaDon(banTruoc),
      sub4: layChuoiSach(banSau.sub4) || layChuoiSach(banTruoc.sub4) || null,
      sub_id: layChuoiSach(banSau.sub_id) || layChuoiSach(banTruoc.sub_id) || null,
      sub: layChuoiSach(banSau.sub) || layChuoiSach(banTruoc.sub) || null,
      sub1: layChuoiSach(banSau.sub1) || layChuoiSach(banTruoc.sub1) || null,
      from: layChuoiSach(banSau.from) || layChuoiSach(banTruoc.from) || null,
      click_id: clickIdSau || clickIdTruoc || null,
      ghep_mem: clickIdSau ? banSau.ghep_mem : banTruoc.ghep_mem,
      ts_dat: banSau.ts_dat ?? banTruoc.ts_dat,
      ts_cap_nhat: banSau.ts_cap_nhat ?? banTruoc.ts_cap_nhat,
      tien_ghi_nhan: tienHopNhat !== null ? tienHopNhat : 0,
      _trungMaDaGop: true,
    };

    if (laDonHuy(cu.trang_thai) || laDonHuy(don.trang_thai)) {
      hopNhat.trang_thai = laDonHuy(banSau.trang_thai) ? banSau.trang_thai : banTruoc.trang_thai;
      hopNhat.tien_ghi_nhan = 0;
    }

    danhSach[idx] = hopNhat;
  }

  return { danhSach, soDonTrungMa };
}

function chonClickTheoSanVaThoiGian(ungVien, sanNorm, tsDatMs) {
  if (!ungVien || ungVien.length === 0) return null;

  let tap = ungVien;
  if (sanNorm) {
    tap = tap.filter((c) => !c.sanNorm || c.sanNorm === sanNorm);
    if (tap.length === 0) return null;
    const cungSan = tap.filter((c) => c.sanNorm === sanNorm);
    if (cungSan.length > 0) tap = cungSan;
  }

  if (tsDatMs !== null) {
    tap = tap.filter((c) => c.tsMs === null || c.tsMs <= tsDatMs);
    if (tap.length === 0) return null;
  }

  const tapClickId = new Set(tap.map((c) => c.click_id.toLowerCase()));
  const trungNhieuClickId = tapClickId.size > 1;

  if (tap.length === 1 || tsDatMs === null) {
    return { click: tap[0], trungNhieuClickId };
  }

  const coThoiGian = tap.filter((c) => c.tsMs !== null);
  if (coThoiGian.length === 0) {
    return { click: tap[0], trungNhieuClickId };
  }

  coThoiGian.sort((a, b) => {
    const lechA = tsDatMs - a.tsMs;
    const lechB = tsDatMs - b.tsMs;
    if (lechA !== lechB) return lechA - lechB;
    if (a.tsGhiMs !== null && b.tsGhiMs !== null && a.tsGhiMs !== b.tsGhiMs) {
      return a.tsGhiMs - b.tsGhiMs;
    }
    return a.thuTu - b.thuTu;
  });
  return { click: coThoiGian[0], trungNhieuClickId };
}

function xayChiMucClick(clickList, nowMs, muiGioClickPhut) {
  const clickTheoId = new Map();
  const clickTheoTienTo10 = new Map();
  const clickGhepMem = new Map();
  let tongClickThat = 0;
  let soClickQaBiLoai = 0;

  if (!Array.isArray(clickList)) {
    return { clickTheoId, clickTheoTienTo10, clickGhepMem, tongClickThat, soClickQaBiLoai };
  }

  let thuTu = 0;
  for (const click of clickList) {
    if (!click || typeof click !== 'object') continue;
    const clickId = layChuoiSach(click.click_id);
    if (!clickId) continue;

    if (laClickQa(click)) {
      soClickQaBiLoai++;
      continue;
    }

    const offsetClick = layOffsetBanGhi(click, muiGioClickPhut);
    const tsGhiMs = chuanHoaThoiGian(click.ts_ghi, offsetClick);
    if (nowMs !== null && tsGhiMs !== null && tsGhiMs > nowMs) {
      continue;
    }

    tongClickThat++;
    const sanNorm = chuanHoaChuoi(click.san);
    const fromNorm = chuanHoaChuoi(click.from);
    const tsMs = chuanHoaThoiGian(click.ts ?? click.ts_bam ?? click.ts_click, offsetClick);

    const banGhi = {
      click_id: clickId,
      sanNorm,
      fromNorm,
      tsMs,
      tsGhiMs,
      thuTu: thuTu++,
    };

    const khoaId = clickId.toLowerCase();
    if (!clickTheoId.has(khoaId)) clickTheoId.set(khoaId, []);
    clickTheoId.get(khoaId).push(banGhi);

    if (clickId.length > 10) {
      const tienTo10 = khoaId.slice(0, 10);
      if (!clickTheoTienTo10.has(tienTo10)) clickTheoTienTo10.set(tienTo10, []);
      clickTheoTienTo10.get(tienTo10).push(banGhi);
    }

    if (sanNorm && fromNorm && tsMs !== null) {
      const khoaMem = `${sanNorm}::${fromNorm}`;
      if (!clickGhepMem.has(khoaMem)) clickGhepMem.set(khoaMem, []);
      clickGhepMem.get(khoaMem).push(banGhi);
    }
  }

  return { clickTheoId, clickTheoTienTo10, clickGhepMem, tongClickThat, soClickQaBiLoai };
}

function timClickGhepCung(maSub4, sanNorm, tsDatMs, chiMuc) {
  const sach = layChuoiSach(maSub4);
  if (!sach) return null;
  const khoa = sach.toLowerCase();

  const trungKhit = chiMuc.clickTheoId.get(khoa);
  if (trungKhit && trungKhit.length > 0) {
    const ketQuaChon = chonClickTheoSanVaThoiGian(trungKhit, sanNorm, tsDatMs);
    if (ketQuaChon) {
      return {
        click: ketQuaChon.click,
        kieu: 'chinh_xac',
        trungNhieuClickId: ketQuaChon.trungNhieuClickId,
      };
    }
  }

  if (sach.length === 10 && BIEU_THUC_TIEN_TO_10.test(sach)) {
    const theoTienTo = chiMuc.clickTheoTienTo10.get(khoa);
    if (theoTienTo && theoTienTo.length > 0) {
      const ketQuaChon = chonClickTheoSanVaThoiGian(theoTienTo, sanNorm, tsDatMs);
      if (ketQuaChon) {
        return {
          click: ketQuaChon.click,
          kieu: 'tien_to_10',
          trungNhieuClickId: ketQuaChon.trungNhieuClickId,
        };
      }
    }
  }

  return null;
}

/**
 * Ghép danh sách đơn hàng với danh sách lượt bấm /go theo đặc tả B12.
 * @param {Array<object>} donList
 * @param {Array<object>} clickList
 * @param {object} [tuyChon]
 * @param {number} [tuyChon.cuaSoPhut=10]
 * @param {number} [tuyChon.cuaSoGioGhepLai=72]
 * @param {string|number|Date|null} [tuyChon.now=null]
 * @param {number} [tuyChon.muiGioMacDinhPhut=420]
 * @param {number} [tuyChon.muiGioDonPhut]
 * @param {number} [tuyChon.muiGioClickPhut]
 * @param {number} [tuyChon.nguongTyLeGhepMem=0.2]
 */
export function ghepDon(donList, clickList, tuyChon = {}) {
  const opts = tuyChon && typeof tuyChon === 'object' ? tuyChon : {};
  const cuaSoPhut =
    typeof opts.cuaSoPhut === 'number' && Number.isFinite(opts.cuaSoPhut) && opts.cuaSoPhut >= 0
      ? opts.cuaSoPhut
      : CUA_SO_PHUT_MAC_DINH;
  const cuaSoGioGhepLai =
    typeof opts.cuaSoGioGhepLai === 'number' &&
    Number.isFinite(opts.cuaSoGioGhepLai) &&
    opts.cuaSoGioGhepLai >= 0
      ? opts.cuaSoGioGhepLai
      : CUA_SO_GIO_GHEP_LAI_MAC_DINH;
  const muiGioMacDinhPhut =
    typeof opts.muiGioMacDinhPhut === 'number' && Number.isFinite(opts.muiGioMacDinhPhut)
      ? opts.muiGioMacDinhPhut
      : MUI_GIO_VN_PHUT;
  const muiGioDonPhut =
    typeof opts.muiGioDonPhut === 'number' && Number.isFinite(opts.muiGioDonPhut)
      ? opts.muiGioDonPhut
      : muiGioMacDinhPhut;
  const muiGioClickPhut =
    typeof opts.muiGioClickPhut === 'number' && Number.isFinite(opts.muiGioClickPhut)
      ? opts.muiGioClickPhut
      : muiGioMacDinhPhut;
  const nguongTyLeGhepMem =
    typeof opts.nguongTyLeGhepMem === 'number' &&
    Number.isFinite(opts.nguongTyLeGhepMem) &&
    opts.nguongTyLeGhepMem >= 0 &&
    opts.nguongTyLeGhepMem <= 1
      ? opts.nguongTyLeGhepMem
      : NGUONG_TY_LE_GHEP_MEM;

  const nowMs = chuanHoaThoiGian(opts.now ?? opts.thoiDiemChay ?? null, muiGioMacDinhPhut);
  const cuaSoMs = cuaSoPhut * 60_000;
  const cuaSoGhepLaiMs = cuaSoGioGhepLai * 3_600_000;

  const { danhSach: danhSachDon, soDonTrungMa } = gopDonTrungMa(donList, muiGioDonPhut);
  const chiMuc = xayChiMucClick(clickList, nowMs, muiGioClickPhut);

  const ketQua = [];
  let soGhepCung = 0;
  let soGhepMem = 0;
  let soChuaGhep = 0;
  let soQuaHanGhepLai = 0;
  let soDonHuy = 0;
  let soCanhBaoTienTo10 = 0;
  let tongTienGhiNhan = 0;

  for (const don of danhSachDon) {
    const orderId = layMaDon(don);
    const sanNorm = chuanHoaChuoi(don.san);
    const trangThai = layChuoiSach(don.trang_thai) || 'hop_le';
    const daHuy = laDonHuy(trangThai);
    const tienGhiNhan = daHuy ? 0 : layTienGoc(don);

    if (daHuy) soDonHuy++;
    tongTienGhiNhan += tienGhiNhan;

    const offsetDon = layOffsetBanGhi(don, muiGioDonPhut);
    const tsDatMs = chuanHoaThoiGian(don.ts_dat, offsetDon);

    // Giữ nguyên ghép đã có trước đó (ví dụ đơn đổi trạng thái sang hủy)
    const clickDaCo = layChuoiSach(don.click_id);
    if (clickDaCo) {
      const laMem = laCoGhepMem(don.ghep_mem) ? 1 : 0;
      if (laMem) soGhepMem++;
      else soGhepCung++;
      ketQua.push({
        order_id: orderId,
        san: sanNorm,
        click_id: clickDaCo,
        ghep_mem: laMem,
        ly_do: daHuy ? 'giu_ghep_don_huy' : 'da_ghep_truoc_do',
        tien_ghi_nhan: tienGhiNhan,
        trang_thai: trangThai,
        da_huy: daHuy,
        qua_han_ghep_lai: false,
        trung_ma_da_gop: Boolean(don._trungMaDaGop),
        canh_bao_tien_to: false,
      });
      continue;
    }

    // Quá cửa sổ ghép lại (72 giờ): dừng ghép, giữ trạng thái chưa ghép
    if (nowMs !== null && tsDatMs !== null && nowMs - tsDatMs > cuaSoGhepLaiMs) {
      soChuaGhep++;
      soQuaHanGhepLai++;
      ketQua.push({
        order_id: orderId,
        san: sanNorm,
        click_id: null,
        ghep_mem: 0,
        ly_do: 'qua_han_ghep_lai',
        tien_ghi_nhan: tienGhiNhan,
        trang_thai: trangThai,
        da_huy: daHuy,
        qua_han_ghep_lai: true,
        trung_ma_da_gop: Boolean(don._trungMaDaGop),
        canh_bao_tien_to: false,
      });
      continue;
    }

    // Bước 1: Ghép cứng bằng sub4 trực tiếp (chính xác hoặc tiền tố 10 ký tự base32)
    const sub4TrucTiep = layChuoiSach(don.sub4);
    let ketQuaCung = timClickGhepCung(sub4TrucTiep, sanNorm, tsDatMs, chiMuc);
    let lyDoCung =
      ketQuaCung?.kieu === 'tien_to_10'
        ? ketQuaCung.trungNhieuClickId
          ? 'ghep_cung_tien_to_10_nhieu_ung_vien'
          : 'ghep_cung_tien_to_10'
        : 'ghep_cung_sub4';

    // Bước 2: Ghép cứng bằng 1 trường sub dạng from-b-p-sub4 (không tách nhầm sub4 trực tiếp)
    let fromTuSubDon = '';
    if (!ketQuaCung) {
      const nguonSubDon = [don.sub_id, don.sub, don.sub1];
      for (const chuoiSub of nguonSubDon) {
        const daTach = tachSubDon(chuoiSub);
        if (!daTach) continue;
        if (!fromTuSubDon) fromTuSubDon = daTach.from;

        ketQuaCung = timClickGhepCung(daTach.sub4, sanNorm, tsDatMs, chiMuc);
        if (!ketQuaCung && daTach.sub4DuPhong) {
          ketQuaCung = timClickGhepCung(daTach.sub4DuPhong, sanNorm, tsDatMs, chiMuc);
        }
        if (ketQuaCung) {
          lyDoCung =
            ketQuaCung.kieu === 'tien_to_10'
              ? ketQuaCung.trungNhieuClickId
                ? 'ghep_cung_tach_sub_tien_to_10_nhieu_ung_vien'
                : 'ghep_cung_tach_sub_tien_to_10'
              : 'ghep_cung_tach_sub';
          break;
        }
      }
    }

    if (ketQuaCung && ketQuaCung.click) {
      const canhBaoTienTo = ketQuaCung.kieu === 'tien_to_10' && Boolean(ketQuaCung.trungNhieuClickId);
      if (canhBaoTienTo) soCanhBaoTienTo10++;
      soGhepCung++;
      ketQua.push({
        order_id: orderId,
        san: sanNorm,
        click_id: ketQuaCung.click.click_id,
        ghep_mem: 0,
        ly_do: lyDoCung,
        tien_ghi_nhan: tienGhiNhan,
        trang_thai: trangThai,
        da_huy: daHuy,
        qua_han_ghep_lai: false,
        trung_ma_da_gop: Boolean(don._trungMaDaGop),
        canh_bao_tien_to: canhBaoTienTo,
      });
      continue;
    }

    // Bước 3: Ghép mềm (cùng sàn, cùng from khác qa, click trước ts_dat trong cửa sổ gồm biên)
    const fromNorm = chuanHoaChuoi(don.from || fromTuSubDon);
    let ungVienHopLe = [];
    if (sanNorm && fromNorm && fromNorm !== 'qa' && tsDatMs !== null) {
      const danhSachUngVien = chiMuc.clickGhepMem.get(`${sanNorm}::${fromNorm}`) || [];
      ungVienHopLe = danhSachUngVien.filter((c) => {
        const lech = tsDatMs - c.tsMs;
        return lech >= 0 && lech <= cuaSoMs;
      });
    }

    if (ungVienHopLe.length > 0) {
      ungVienHopLe.sort((a, b) => {
        const lechA = tsDatMs - a.tsMs;
        const lechB = tsDatMs - b.tsMs;
        if (lechA !== lechB) return lechA - lechB; // gần nhất trước ts_dat
        if (a.tsGhiMs !== null && b.tsGhiMs !== null && a.tsGhiMs !== b.tsGhiMs) {
          return a.tsGhiMs - b.tsGhiMs; // hòa thì chọn lượt sớm hơn
        }
        return a.thuTu - b.thuTu;
      });

      const duocChon = ungVienHopLe[0];
      soGhepMem++;
      ketQua.push({
        order_id: orderId,
        san: sanNorm,
        click_id: duocChon.click_id,
        ghep_mem: 1,
        ly_do: ungVienHopLe.length > 1 ? 'nhieu_ung_vien' : 'ghep_mem',
        tien_ghi_nhan: tienGhiNhan,
        trang_thai: trangThai,
        da_huy: daHuy,
        qua_han_ghep_lai: false,
        trung_ma_da_gop: Boolean(don._trungMaDaGop),
        canh_bao_tien_to: false,
      });
      continue;
    }

    soChuaGhep++;
    ketQua.push({
      order_id: orderId,
      san: sanNorm,
      click_id: null,
      ghep_mem: 0,
      ly_do: nowMs !== null ? 'chua_ghep_cho_thu_lai' : 'khong_tim_thay_click',
      tien_ghi_nhan: tienGhiNhan,
      trang_thai: trangThai,
      da_huy: daHuy,
      qua_han_ghep_lai: false,
      trung_ma_da_gop: Boolean(don._trungMaDaGop),
      canh_bao_tien_to: false,
    });
  }

  const tongDon = ketQua.length;
  const tyLeGhep = tongDon > 0 ? (soGhepCung + soGhepMem) / tongDon : 0;
  const tyLeGhepMem = tongDon > 0 ? soGhepMem / tongDon : 0;
  const canhBaoSubId = tyLeGhepMem > nguongTyLeGhepMem;

  return {
    ket_qua: ketQua,
    thong_ke: {
      tong_don: tongDon,
      so_ghep_cung: soGhepCung,
      so_ghep_mem: soGhepMem,
      so_chua_ghep: soChuaGhep,
      so_qua_han_ghep_lai: soQuaHanGhepLai,
      so_don_huy: soDonHuy,
      so_don_trung_ma: soDonTrungMa,
      so_canh_bao_tien_to_10: soCanhBaoTienTo10,
      tong_tien_ghi_nhan: tongTienGhiNhan,
      tong_click_that: chiMuc.tongClickThat,
      so_click_qa_bi_loai: chiMuc.soClickQaBiLoai,
      ty_le_ghep: tyLeGhep,
      ty_le_ghep_mem: tyLeGhepMem,
      canh_bao_sub_id: canhBaoSubId,
      thong_bao_sub_id: canhBaoSubId
        ? `Tỉ lệ ghép mềm vượt ${dinhDangPhanTram(nguongTyLeGhepMem)}, cần kiểm tra lại việc truyền sub_id.`
        : null,
    },
  };
}

/**
 * Tiện ích ghép một đơn lẻ với danh sách lượt bấm.
 */
export function ghepMotDon(don, clickList, tuyChon = {}) {
  if (!don || typeof don !== 'object') {
    return {
      order_id: null,
      san: '',
      click_id: null,
      ghep_mem: 0,
      ly_do: 'du_lieu_don_khong_hop_le',
      tien_ghi_nhan: 0,
      trang_thai: '',
      da_huy: false,
      qua_han_ghep_lai: false,
      trung_ma_da_gop: false,
      canh_bao_tien_to: false,
    };
  }
  const { ket_qua } = ghepDon([don], clickList, tuyChon);
  return ket_qua[0];
}
