// lib/b4-xu-ly-cau.mjs
// Mô-đun chuẩn hóa câu hỏi tiếng Việt, tính Jaccard, gộp nhóm câu hỏi (>= 0.6) và chấm điểm cơ hội B4.

const DONG_NGHIA = [
  ['mien phi van chuyen', 'freeship'],
  ['free ship', 'freeship'],
  ['thanh pho da nang', 'danang'],
  ['tp da nang', 'danang'],
  ['da nang', 'danang'],
  ['hai chau', 'haichau'],
  ['thanh khe', 'thanhkhe'],
  ['lien chieu', 'lienchieu'],
  ['son tra', 'sontra'],
  ['ngu hanh son', 'nguhanhson'],
  ['cam le', 'camle'],
  ['hoa vang', 'hoavang'],
  ['tiktok shop', 'tiktok'],
  ['cellphone s', 'cellphones'],
  ['ma giam gia', 'ma'],
  ['code giam gia', 'ma'],
  ['voucher giam gia', 'ma'],
  ['voucher', 'ma'],
  ['code', 'ma'],
  ['khuyen mai', 'deal'],
  ['uu dai', 'deal'],
  ['giam gia', 'deal'],
  ['quan an', 'quan'],
  ['nha hang', 'quan'],
  ['ca phe', 'cafe'],
  ['coffee', 'cafe'],
  ['xe khach', 'xekhach'],
  ['ve may bay', 'vemaybay'],
  ['su kien', 'sukien'],
  ['rap chieu phim', 'rapphim'],
  ['rap phim', 'rapphim'],
  ['xem phim', 'phim'],
  ['tai nghe', 'tainghe'],
  ['ban phim co', 'banphimco'],
  ['le hoi', 'lehoi'],
  ['o to', 'oto'],
  ['tu lai', 'tulai'],
];

const TU_DUNG = new Set([
  'o', 'tai', 'cho', 'cua', 'la', 'gi', 'nao', 'dau', 'co', 'khong',
  'duoc', 'cach', 'lay', 'tim', 'xem', 'nhung', 'cac', 'mot', 'nhieu',
  'nhat', 'ngon', 're', 'tot', 'uy', 'tin', 'moi', 'hom', 'nay',
  'thang', 'nam', '2026', '2027', 'va', 'hay', 'hoac', 'voi', 'tu',
  'den', 'trong', 'ngoai', 'tren', 'duoi', 'xin', 'hoi', 'ai',
  'biet', 'chi', 'giup', 'di', 'an', 'uong', 'gan', 'quanh', 'khu',
  'vuc', 'gia', 'bao', 'tien',
]);

const SAN_TMDT = ['shopee', 'lazada', 'tiktok', 'tiki', 'cellphones'];
const QUAN_DA_NANG = [
  'haichau', 'thanhkhe', 'lienchieu', 'sontra', 'nguhanhson', 'camle', 'hoavang',
];
const DIA_DANH_DA_NANG = [
  'danang', ...QUAN_DA_NANG, 'ba na', 'my khe', 'cau rong', 'song han',
];

// Danh sách mặc định cho tới khi nạp danh sách chuẩn từ B13
const CHU_DE_CAM_MAC_DINH = [
  'vay tien', 'tin dung den', 'ca do', 'co bac', 'thuoc ke don',
  'thuoc la dien tu', 'vape', 'ma tuy', 'hang cam',
];

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DONG_NGHIA_RE = DONG_NGHIA.map(([tu, thay]) => [
  new RegExp(`(?<=^|\\s)${escapeRegex(tu)}(?=\\s|$)`, 'g'),
  thay,
]);

const DIA_DANH_DA_NANG_RE = DIA_DANH_DA_NANG.map(
  (dd) => new RegExp(`(?<=^|\\s)${escapeRegex(dd)}(?=\\s|$)`)
);

export function boDau(str) {
  if (str === null || str === undefined) return '';
  if (typeof str === 'number') {
    if (!Number.isFinite(str)) return '';
    str = String(str);
  } else if (typeof str !== 'string') {
    return '';
  }
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function apDungDongNghia(strKhongDau) {
  if (strKhongDau === null || strKhongDau === undefined) return '';
  if (typeof strKhongDau !== 'string') return '';
  let kq = strKhongDau;
  if (!kq) return '';
  for (const [re, thay] of DONG_NGHIA_RE) {
    kq = kq.replace(re, thay);
  }
  return kq.replace(/\s+/g, ' ').trim();
}

export function chuanHoaCau(cau) {
  const s = apDungDongNghia(boDau(cau));
  if (!s) return new Set();
  const tokens = s.split(' ').filter((t) => t && !TU_DUNG.has(t));
  return new Set(tokens);
}

export function laChuDeCam(cau, danhSachCam = CHU_DE_CAM_MAC_DINH) {
  const s = boDau(cau);
  if (!s) return false;
  const ds = Array.isArray(danhSachCam) ? danhSachCam : CHU_DE_CAM_MAC_DINH;
  return ds.some((tu) => {
    const sach = boDau(tu);
    if (!sach) return false;
    const re = new RegExp(`(?<=^|\\s)${escapeRegex(sach)}(?=\\s|$)`);
    return re.test(s);
  });
}

export function tinhJaccard(setA, setB) {
  const a = setA instanceof Set ? setA : new Set(Array.isArray(setA) ? setA : []);
  const b = setB instanceof Set ? setB : new Set(Array.isArray(setB) ? setB : []);
  if (a.size === 0 || b.size === 0) return 0;
  let giao = 0;
  for (const t of a) {
    if (b.has(t)) giao += 1;
  }
  const hop = a.size + b.size - giao;
  return hop === 0 ? 0 : giao / hop;
}

function xungDotThucThe(setA, setB) {
  const sanA = SAN_TMDT.filter((x) => setA.has(x));
  const sanB = SAN_TMDT.filter((x) => setB.has(x));
  if (sanA.length > 0 && sanB.length > 0 && sanA.join(',') !== sanB.join(',')) {
    return true;
  }
  const quanA = QUAN_DA_NANG.filter((x) => setA.has(x));
  const quanB = QUAN_DA_NANG.filter((x) => setB.has(x));
  if (quanA.length > 0 && quanB.length > 0 && quanA.join(',') !== quanB.join(',')) {
    return true;
  }
  return false;
}

export function coGopDuoc(cauA, cauB, nguong = 0.6, danhSachCam = CHU_DE_CAM_MAC_DINH) {
  if (laChuDeCam(cauA, danhSachCam) || laChuDeCam(cauB, danhSachCam)) {
    return { gop: false, jaccard: 0, lyDo: 'chu_de_cam' };
  }
  const setA = chuanHoaCau(cauA);
  const setB = chuanHoaCau(cauB);
  if (setA.size === 0 || setB.size === 0) {
    return { gop: false, jaccard: 0, lyDo: 'rong' };
  }
  const nguongHopLe =
    typeof nguong === 'number' && Number.isFinite(nguong) ? nguong : 0.6;
  const jaccard = Number(tinhJaccard(setA, setB).toFixed(4));
  if (xungDotThucThe(setA, setB)) {
    return { gop: false, jaccard, lyDo: 'xung_dot_thuc_the' };
  }
  return {
    gop: jaccard >= nguongHopLe,
    jaccard,
    lyDo: jaccard >= nguongHopLe ? 'dat_nguong' : 'duoi_nguong',
  };
}

export function ganYChinh(cau) {
  const s = apDungDongNghia(boDau(cau));
  if (!s) return 'mua_mon';
  const tokens = new Set(s.split(' '));
  if (tokens.has('ma') || tokens.has('freeship') || tokens.has('hoan')) {
    return 'ma_san';
  }
  if (
    tokens.has('sukien') ||
    tokens.has('lehoi') ||
    tokens.has('phim') ||
    tokens.has('rapphim')
  ) {
    return 'su_kien';
  }
  if (
    tokens.has('xekhach') ||
    tokens.has('vemaybay') ||
    tokens.has('thue') ||
    tokens.has('tau')
  ) {
    return 'di_lai';
  }
  if (
    tokens.has('quan') ||
    tokens.has('cafe') ||
    tokens.has('bun') ||
    tokens.has('mi') ||
    tokens.has('com') ||
    tokens.has('lau') ||
    tokens.has('buffet') ||
    tokens.has('tra') ||
    tokens.has('trua') ||
    (tokens.has('hai') && tokens.has('san'))
  ) {
    return 'quan';
  }
  return 'mua_mon';
}

export function coDiaDanhDaNang(cau) {
  const s = apDungDongNghia(boDau(cau));
  if (!s) return false;
  return DIA_DANH_DA_NANG_RE.some((re) => re.test(s));
}

function soKhongAm(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function gopNhomCau(danhSachCau, nguong = 0.6, danhSachCam = CHU_DE_CAM_MAC_DINH) {
  if (!Array.isArray(danhSachCau) || danhSachCau.length === 0) return [];
  const nguongHopLe =
    typeof nguong === 'number' && Number.isFinite(nguong) ? nguong : 0.6;

  const hopLe = [];
  for (const muc of danhSachCau) {
    if (muc === null || muc === undefined) continue;
    let cau = '';
    let luotThay = 0;
    let soLanHoi = 0;

    if (typeof muc === 'string') {
      cau = muc.trim();
    } else if (typeof muc === 'object') {
      if (typeof muc.cau === 'string') cau = muc.cau.trim();
      else if (typeof muc.cau_mau === 'string') cau = muc.cau_mau.trim();
      luotThay = soKhongAm(muc.luot_thay_30n);
      soLanHoi = soKhongAm(muc.so_lan_hoi_30n);
    } else {
      continue;
    }

    if (!cau || laChuDeCam(cau, danhSachCam)) continue;
    const tokens = chuanHoaCau(cau);
    if (tokens.size === 0) continue;

    const diemChon = luotThay > 0 ? luotThay : soLanHoi * 20;
    hopLe.push({ cau, luotThay, soLanHoi, diemChon, goc: muc });
  }

  hopLe.sort((a, b) => b.diemChon - a.diemChon);

  const nhomList = [];
  for (const banGhi of hopLe) {
    let daGop = false;
    for (const nhom of nhomList) {
      const kq = coGopDuoc(nhom.cau_mau, banGhi.cau, nguongHopLe, danhSachCam);
      if (kq.gop) {
        if (!nhom.bien_the.includes(banGhi.cau)) {
          nhom.bien_the.push(banGhi.cau);
        }
        nhom.so_cau += 1;
        nhom.tong_luot_thay_30n += banGhi.luotThay;
        nhom.tong_so_lan_hoi_30n += banGhi.soLanHoi;
        nhom.muc.push(banGhi.goc);
        daGop = true;
        break;
      }
    }

    if (!daGop) {
      nhomList.push({
        cau_mau: banGhi.cau,
        y_chinh: ganYChinh(banGhi.cau),
        co_dia_danh_da_nang: coDiaDanhDaNang(banGhi.cau),
        bien_the: [banGhi.cau],
        so_cau: 1,
        tong_luot_thay_30n: banGhi.luotThay,
        tong_so_lan_hoi_30n: banGhi.soLanHoi,
        muc: [banGhi.goc],
      });
    }
  }

  return nhomList;
}

export function tinhDiemCoHoi(muc) {
  const m = muc && typeof muc === 'object' ? muc : {};
  const coGsc =
    m.luot_thay_30n !== null &&
    m.luot_thay_30n !== undefined &&
    Number.isFinite(Number(m.luot_thay_30n));
  const luotThay = coGsc
    ? soKhongAm(m.luot_thay_30n)
    : soKhongAm(m.so_lan_hoi_30n) * 20;
  const ctrRaw = coGsc && Number.isFinite(Number(m.ctr)) ? Number(m.ctr) : 0;
  const ctr = Math.min(1, Math.max(0, ctrRaw));

  // Quy ước: bot/ô tìm (chưa có vi_tri) và GSC vị trí 1-20 đều lấy h = 1
  let h = 1;
  if (
    coGsc &&
    m.vi_tri !== null &&
    m.vi_tri !== undefined &&
    Number.isFinite(Number(m.vi_tri))
  ) {
    const viTri = Number(m.vi_tri);
    if (viTri > 30) h = 0.3;
    else if (viTri > 20) h = 0.6;
    else h = 1;
  }

  const soMuc = Number.isFinite(Number(m.so_muc_du_lieu))
    ? Number(m.so_muc_du_lieu)
    : 0;
  const d = soMuc >= 5 ? 1 : 0;
  const u = coDiaDanhDaNang(m.cau_mau) ? 1.5 : 1;
  const diem = Number((luotThay * (1 - ctr) * h * d * u).toFixed(2));

  return {
    diem,
    luot_thay_quy_doi: luotThay,
    h,
    d,
    u,
    trang_thai: d === 0 ? 'cho_du_lieu' : 'moi',
  };
}

export function sapXepCoHoi(danhSach) {
  if (!Array.isArray(danhSach)) return [];
  return danhSach
    .filter((muc) => muc && typeof muc === 'object')
    .map((muc) => ({ ...muc, ...tinhDiemCoHoi(muc) }))
    .sort((a, b) => {
      if (b.diem !== a.diem) return b.diem - a.diem;
      return b.luot_thay_quy_doi - a.luot_thay_quy_doi;
    });
}
