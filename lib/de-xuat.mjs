// lib/de-xuat.mjs
const GIO_24_MS = 24 * 60 * 60 * 1000;
const PHUT_5_MS = 5 * 60 * 1000;
const DON_VI_QUY_DOI = {
  g: { heSo: 100, nhan: '/100g' },
  ml: { heSo: 100, nhan: '/100ml' },
  goi: { heSo: 1, nhan: '/gói' },
  chiec: { heSo: 1, nhan: '/chiếc' },
};
const KHOA_SHOP = ['ten', 'loai', 'diem', 'so_danh_gia', 'so_nam', 'nguon', 'doc_luc'];
const LOAI_SHOP_HOP_LE = new Set(['chinh_hang', 'chuoi', 'shop']);

// Chuyển mốc thời gian now sang mili-giây
function docMocNow(now) {
  if (now instanceof Date) {
    const ms = now.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  if (typeof now === 'string') {
    const ms = Date.parse(now);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

// Kiểm tra một món có dùng được hay trả về lý do loại
function kiemTraMon(mon, nowMs) {
  if (!mon || typeof mon !== 'object') return 'khong_co_trong_goi';
  if (mon.status !== 'AVAILABLE') return 'het_hang';
  if (typeof mon.priceVnd !== 'number' || !Number.isInteger(mon.priceVnd) || mon.priceVnd <= 0) {
    return 'gia_sai';
  }
  if (typeof mon.goPath !== 'string' || !mon.goPath.startsWith('/go/')) {
    return 'khong_link';
  }
  const checkedAt = mon.source?.checkedAt;
  if (typeof checkedAt !== 'string' || checkedAt.length === 0) return 'gia_cu';
  const lucKiem = Date.parse(checkedAt);
  if (!Number.isFinite(lucKiem)) return 'gia_cu';
  const doTre = nowMs - lucKiem;
  if (doTre > GIO_24_MS || doTre < -PHUT_5_MS) return 'gia_cu';
  return null;
}

// Kiểm tra trường luong hợp lệ
function luongHopLe(luong) {
  return (
    Boolean(luong) &&
    typeof luong === 'object' &&
    typeof luong.so === 'number' &&
    Number.isFinite(luong.so) &&
    luong.so > 0 &&
    Object.hasOwn(DON_VI_QUY_DOI, luong.don_vi)
  );
}

// Tính giá quy đổi theo đơn vị và làm tròn tới 10 đồng
function tinhGiaDonVi(priceVnd, luong) {
  const { heSo, nhan } = DON_VI_QUY_DOI[luong.don_vi];
  const giaThuc = (priceVnd * heSo) / luong.so;
  return {
    gia: Math.round(giaThuc / 10) * 10,
    nhan,
  };
}

// Gọi shopOf an toàn và lọc khóa hợp lệ
function chuanHoaShop(shopOf, mon) {
  if (typeof shopOf !== 'function') return null;
  let goc;
  try {
    goc = shopOf(mon);
  } catch {
    return null;
  }
  if (!goc || typeof goc !== 'object' || Array.isArray(goc)) return null;
  if (typeof goc.ten !== 'string' || goc.ten.trim().length === 0) return null;

  const kq = {};
  for (const khoa of KHOA_SHOP) {
    const giaTri = goc[khoa];
    if (giaTri === null || giaTri === undefined || giaTri === '') continue;
    if (khoa === 'loai' && !LOAI_SHOP_HOP_LE.has(giaTri)) continue;
    kq[khoa] = giaTri;
  }
  return kq;
}

// Sao chép kệ và xóa de_xuat cũ trên từng món
function saoChepKeSach(shelves) {
  if (!Array.isArray(shelves)) return [];
  return shelves.map((ke) => {
    if (!ke || typeof ke !== 'object') return ke;
    const { items, ...phanKe } = ke;
    const banSaoKe = structuredClone(phanKe);
    banSaoKe.items = Array.isArray(items)
      ? items.map((mon) => {
          if (!mon || typeof mon !== 'object') return mon;
          const { de_xuat: _bo, ...phanMon } = mon;
          return structuredClone(phanMon);
        })
      : [];
    return banSaoKe;
  });
}

// Trả mảng id món chọn và món so không trùng theo thứ tự trong doc
export function idsGhim(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.de_xuat)) return [];
  const daThay = new Set();
  const kq = [];
  const them = (id) => {
    if (typeof id === 'string' && id.length > 0 && !daThay.has(id)) {
      daThay.add(id);
      kq.push(id);
    }
  };

  for (const muc of doc.de_xuat) {
    if (!muc || typeof muc !== 'object') continue;
    them(muc.chon?.id);
    if (Array.isArray(muc.so_voi)) {
      for (const monSo of muc.so_voi) {
        them(monSo?.id);
      }
    }
  }
  return kq;
}

// Gắn đề xuất vào các món hợp lệ trên mọi kệ, không sửa dữ liệu đầu vào
export function ganDeXuat({ shelves, doc, now, shopOf } = {}) {
  const keMoi = saoChepKeSach(shelves);
  const baoCao = {
    tong: 0,
    hien: 0,
    thieu: [],
    bo_mon_so: [],
    theo_san: {},
  };

  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.de_xuat)) {
    return { shelves: keMoi, baoCao };
  }

  // Lập chỉ mục các bản sao món theo id trên toàn bộ kệ
  const monTheoId = new Map();
  const tatCaBanSao = new Map();
  for (const ke of keMoi) {
    if (!ke || !Array.isArray(ke.items)) continue;
    for (const mon of ke.items) {
      if (!mon || typeof mon.id !== 'string' || mon.id.length === 0) continue;
      if (!monTheoId.has(mon.id)) {
        monTheoId.set(mon.id, mon);
        tatCaBanSao.set(mon.id, []);
      }
      tatCaBanSao.get(mon.id).push(mon);
    }
  }

  const nowMs = docMocNow(now);
  const idDaGan = new Set();
  baoCao.tong = doc.de_xuat.length;

  for (const muc of doc.de_xuat) {
    const nhuCau = typeof muc?.nhu_cau === 'string' ? muc.nhu_cau : '';
    const chonDoc = muc && typeof muc === 'object' ? muc.chon : null;
    const chonId = typeof chonDoc?.id === 'string' ? chonDoc.id : '';

    const monChon = chonId ? monTheoId.get(chonId) : undefined;
    const lyDoChon = kiemTraMon(monChon, nowMs);
    if (lyDoChon) {
      baoCao.thieu.push({ nhu_cau: nhuCau, ly_do: lyDoChon, id: chonId });
      continue;
    }

    if (idDaGan.has(chonId)) {
      baoCao.thieu.push({ nhu_cau: nhuCau, ly_do: 'trung_mon', id: chonId });
      continue;
    }

    // Kiểm tra tăng giá quá 15% bằng phép nhân nguyên tránh sai số dấu phẩy động
    const giaLucSoan = chonDoc?.gia_luc_soan;
    if (
      typeof giaLucSoan === 'number' &&
      Number.isFinite(giaLucSoan) &&
      giaLucSoan > 0 &&
      monChon.priceVnd * 100 > giaLucSoan * 115
    ) {
      baoCao.thieu.push({ nhu_cau: nhuCau, ly_do: 'tang_gia', id: chonId });
      continue;
    }

    const chonCoLuong = luongHopLe(chonDoc?.luong);
    const dsSoVoiDoc = Array.isArray(muc?.so_voi) ? muc.so_voi : [];
    const dsSoVoi = [];
    let coQuyDoi = false;

    for (const monSoDoc of dsSoVoiDoc) {
      const monSoId = typeof monSoDoc?.id === 'string' ? monSoDoc.id : '';
      const monSo = monSoId ? monTheoId.get(monSoId) : undefined;
      const lyDoSo = kiemTraMon(monSo, nowMs);
      if (lyDoSo) {
        baoCao.bo_mon_so.push({ nhu_cau: nhuCau, id: monSoId, ly_do: lyDoSo });
        continue;
      }

      const mucSo = {
        id: monSo.id,
        title: monSo.title ?? monSoDoc?.title ?? '',
        price_vnd: monSo.priceVnd,
        go_path: monSo.goPath,
        khac: monSoDoc?.khac ?? '',
        chenh_vnd: monSo.priceVnd - monChon.priceVnd,
      };

      if (
        chonCoLuong &&
        luongHopLe(monSoDoc?.luong) &&
        monSoDoc.luong.don_vi === chonDoc.luong.don_vi
      ) {
        mucSo.gia_don_vi = tinhGiaDonVi(monSo.priceVnd, monSoDoc.luong);
        coQuyDoi = true;
      }

      dsSoVoi.push(mucSo);
    }

    if (dsSoVoi.length === 0) {
      baoCao.thieu.push({ nhu_cau: nhuCau, ly_do: 'het_mon_so', id: chonId });
      continue;
    }

    const deXuat = {
      nhu_cau: nhuCau,
      cho_ai: muc?.cho_ai ?? '',
      vi_sao: muc?.vi_sao ?? '',
      so_voi: dsSoVoi,
    };

    if (coQuyDoi) {
      deXuat.gia_don_vi = tinhGiaDonVi(monChon.priceVnd, chonDoc.luong);
    }

    const shop = chuanHoaShop(shopOf, monChon);
    if (shop) {
      deXuat.shop = shop;
    }

    // Gắn đề xuất vào mọi kệ có món này
    for (const banSao of tatCaBanSao.get(chonId)) {
      banSao.de_xuat = structuredClone(deXuat);
    }

    idDaGan.add(chonId);
    baoCao.hien += 1;
    const san = typeof monChon.platform === 'string' && monChon.platform ? monChon.platform : 'khac';
    baoCao.theo_san[san] = (baoCao.theo_san[san] ?? 0) + 1;
  }

  return { shelves: keMoi, baoCao };
}

// Đưa món có de_xuat lên đầu xen kẽ theo platform, giữ nguyên thứ tự phần còn lại
export function xepDeXuatLenDau(items) {
  if (!Array.isArray(items)) return [];
  const nhomTheoSan = new Map();
  const conLai = [];

  for (const mon of items) {
    if (mon && mon.de_xuat) {
      const san = mon.platform ?? '';
      if (!nhomTheoSan.has(san)) nhomTheoSan.set(san, []);
      nhomTheoSan.get(san).push(mon);
    } else {
      conLai.push(mon);
    }
  }

  const dauXenKe = [];
  const hangDoi = [...nhomTheoSan.values()];
  let chiSo = 0;
  while (true) {
    let coThem = false;
    for (const ds of hangDoi) {
      if (chiSo < ds.length) {
        dauXenKe.push(ds[chiSo]);
        coThem = true;
      }
    }
    if (!coThem) break;
    chiSo += 1;
  }

  return [...dauXenKe, ...conLai];
}
