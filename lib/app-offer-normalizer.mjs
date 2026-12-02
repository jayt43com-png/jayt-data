// lib/app-offer-normalizer.mjs
import crypto from "node:crypto";

export const TZ_OFFSET = "+07:00";
export const MAX_HAN_NGAY = 540;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const THANG_EN = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

export const TU_KHOA_NGU_CANH = {
  an_trua: ["grabfood", "shopeefood", "befood", "ăn trưa", "cà phê", "highlands", "quán ăn", "đồ uống", "trà sữa"],
  di_lai: ["grabcar", "grabbike", "xanh sm", "be bike", "be car", "đặt xe", "di chuyển", "vexere"],
  hoi_an: ["hội an", "cửa đại", "an bàng", "bà nà", "đà nẵng - hội an"],
  dien_thoai: ["điện thoại", "iphone", "samsung", "cellphones", "laptop", "tablet", "điện máy"],
  san_tmdt: ["shopee", "lazada", "tiki", "tiktok shop", "sàn tmđt"],
  phim: ["cgv", "lotte cinema", "galaxy", "rạp phim", "vé xem phim", "bhd"],
  hoa_don: ["tiền điện", "tiền nước", "hóa đơn", "internet", "truyền hình", "điện nước"],
};

export const GIO_CHUAN = {
  an_trua: 100000,
  di_lai: 60000,
  hoi_an: 150000,
  san_tmdt: 300000,
  dien_thoai: 5000000,
  phim: 120000,
  hoa_don: 300000,
};

const REGEX_TU_CAM_KIEM_TRA = [
  { ma: "dau_cham_than", re: /!/ },
  { ma: "hoa_hong", re: /hoa\s+hồng/iu },
  { ma: "tu_cam_hot", re: /(?<![\p{L}\p{N}])hot(?![\p{L}\p{N}])/iu },
  { ma: "tu_cam_soc", re: /(?<![\p{L}\p{N}])sốc(?![\p{L}\p{N}])/iu },
  { ma: "tu_cam_nhe", re: /(?<![\p{L}\p{N}])nhé(?![\p{L}\p{N}])/iu },
  { ma: "tu_cam_sieu", re: /(?<![\p{L}\p{N}])siêu(?!\s+thị(?![\p{L}\p{N}]))(?![\p{L}\p{N}])/iu },
];

export function dinhDangVnd(so) {
  const n = Number(so);
  if (!Number.isFinite(n)) return "0đ";
  const rounded = Math.round(n);
  const sign = rounded < 0 ? "-" : "";
  const formatted = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${formatted}đ`;
}

export function doiDonViTien(soStr, donVi = "") {
  if (soStr === null || soStr === undefined) return null;
  const raw = String(soStr).trim();
  if (!raw) return null;

  let normalized;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(raw)) {
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(raw)) {
    normalized = raw.replace(/,/g, "");
  } else {
    normalized = raw.replace(",", ".");
  }

  const val = Number.parseFloat(normalized);
  if (!Number.isFinite(val) || val < 0) return null;

  const dv = String(donVi || "").trim().toLowerCase();
  if (dv === "k" || dv === "nghìn" || dv === "nghin" || dv === "ngàn" || dv === "ngan") return Math.round(val * 1000);
  if (dv === "tr" || dv === "triệu" || dv === "trieu") return Math.round(val * 1000000);
  return Math.round(val);
}

export function lamSachVanBanKhach(text) {
  if (text === null || text === undefined) return "";
  let s = String(text).normalize("NFC");
  s = s.replace(/!+/g, "");
  s = s.replace(/[\[(]\s*(?:hot|sốc|siêu\s+hot|siêu\s+sốc)\s*[\])]/giu, " ");
  s = s.replace(/(?<![\p{L}\p{N}])(?:nhận\s+)?hoa\s+hồng(?:\s+hấp\s+dẫn)?(?![\p{L}\p{N}])/giu, " ");
  s = s.replace(/(?<![\p{L}\p{N}])siêu(?!\s+thị(?![\p{L}\p{N}]))(?![\p{L}\p{N}])/giu, " ");
  s = s.replace(/(?<![\p{L}\p{N}])(?:hot|sốc|nhé)(?![\p{L}\p{N}])/giu, " ");
  s = s.replace(/[\[(]\s*[\])]/g, " ");
  s = s.replace(/\s+([,.;:])/g, "$1");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > 0 && /^[\p{Ll}]/u.test(s)) {
    s = s[0].toLocaleUpperCase("vi-VN") + s.slice(1);
  }
  return s;
}

export function kiemTraVanBanKhach(text) {
  const s = String(text ?? "").normalize("NFC");
  const viPham = [];
  for (const rule of REGEX_TU_CAM_KIEM_TRA) {
    if (rule.re.test(s)) viPham.push(rule.ma);
  }
  return { hopLe: viPham.length === 0, viPham };
}

export function taoKhoaOffer(app, tieuDe, hetHanIso) {
  const normTitle = String(tieuDe || "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  const payload = `${String(app || "").toLowerCase().trim()}|${normTitle}|${String(hetHanIso || "").trim()}`;
  return crypto.createHash("sha1").update(payload).digest("hex");
}

function phanTichNow(nowIso) {
  if (nowIso instanceof Date) {
    return Number.isNaN(nowIso.getTime()) ? new Date() : nowIso;
  }
  if (nowIso === null || nowIso === undefined || nowIso === "") {
    return new Date();
  }
  const s = String(nowIso).trim();
  const dt = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00${TZ_OFFSET}`) : new Date(s);
  return Number.isNaN(dt.getTime()) ? new Date() : dt;
}

function layNgayGioVn(dt) {
  const vn = new Date(dt.getTime() + VN_OFFSET_MS);
  return {
    y: vn.getUTCFullYear(),
    m: vn.getUTCMonth() + 1,
    d: vn.getUTCDate(),
    hh: vn.getUTCHours(),
    mm: vn.getUTCMinutes(),
    ss: vn.getUTCSeconds(),
  };
}

function taoNgayVn(y, m, d, hh = 23, mm = 59, ss = 59) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1970 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || !Number.isInteger(ss)) return null;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;

  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  const pad = (n) => String(n).padStart(2, "0");
  const ngay = `${y}-${pad(m)}-${pad(d)}`;
  const iso = `${ngay}T${pad(hh)}:${pad(mm)}:${pad(ss)}${TZ_OFFSET}`;
  const ms = new Date(iso).getTime();
  return { y, m, d, hh, mm, ss, ngay, iso, ms };
}

function soNgayLich(nowVn, targetY, targetM, targetD) {
  const startUtc = Date.UTC(nowVn.y, nowVn.m - 1, nowVn.d);
  const endUtc = Date.UTC(targetY, targetM - 1, targetD);
  return Math.round((endUtc - startUtc) / MS_PER_DAY);
}

function ketQuaHanLoi(lyDo, batDauObj = null, hetHanObj = null, conLaiNgay = null) {
  return {
    hopLe: false,
    lyDo,
    batDauNgay: batDauObj ? batDauObj.ngay : null,
    batDauIso: batDauObj ? batDauObj.iso : null,
    batDau: batDauObj ? batDauObj.iso : null,
    hetHanNgay: hetHanObj ? hetHanObj.ngay : null,
    hetHanIso: hetHanObj ? hetHanObj.iso : null,
    hetHan: hetHanObj ? hetHanObj.iso : null,
    conLaiNgay,
    sapHetHan: false,
  };
}

function hoanTatKetQuaHan(hetHanObj, batDauObj, nowDt, nowVn) {
  if (!hetHanObj) return ketQuaHanLoi("ngay_khong_hop_le", batDauObj, null, null);

  const diffMs = hetHanObj.ms - nowDt.getTime();
  const conLaiNgay = soNgayLich(nowVn, hetHanObj.y, hetHanObj.m, hetHanObj.d);

  if (diffMs <= 0) {
    return ketQuaHanLoi("da_het_han", batDauObj, hetHanObj, conLaiNgay);
  }
  if (conLaiNgay > MAX_HAN_NGAY) {
    return ketQuaHanLoi("dai_han_bat_thuong", batDauObj, hetHanObj, conLaiNgay);
  }

  const conLaiGio = diffMs / 3600000;
  return {
    hopLe: true,
    lyDo: null,
    batDauNgay: batDauObj ? batDauObj.ngay : null,
    batDauIso: batDauObj ? batDauObj.iso : null,
    batDau: batDauObj ? batDauObj.iso : null,
    hetHanNgay: hetHanObj.ngay,
    hetHanIso: hetHanObj.iso,
    hetHan: hetHanObj.iso,
    conLaiNgay,
    sapHetHan: conLaiGio > 0 && conLaiGio < 24,
  };
}

const HAN_PREFIX = String.raw`(?<![\p{L}\p{N}])(?:đến\s+hết|đến\s+hạn|đến|tới\s+hết|tới|hết\s+hạn|hết|hsd|hạn\s+(?:sử\s+dụng|dùng|chót|áp\s+dụng|cuối)|hiệu\s+lực(?:\s+(?:đến|tới)(?:\s+hết)?)?|duy\s+nhất|chỉ\s+(?:áp\s+dụng\s+)?(?:trong\s+)?ngày|áp\s+dụng\s+(?:duy\s+nhất|(?:trong\s+)?ngày)|valid\s+(?:until|till|thru|through|to)|expires?(?:\s+on)?|exp\.?|ends?(?:\s+on)?|until|before)(?![\p{L}])(?:\s*:\s*|\s+)(?:ngày\s+|lúc\s+)?`;
const BARE_PREFIX = String.raw`^(?:ngày\s+|lúc\s+)?`;
const BARE_SUFFIX = String.raw`\.?$`;

function taoBoRegexMocHan(prefix, suffix) {
  return {
    iso: new RegExp(
      String.raw`${prefix}((\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2})))(?!\d)${suffix}`,
      "iu"
    ),
    gioTruoc: new RegExp(
      String.raw`${prefix}(\d{1,2})(?::(\d{2})(?!\d)|h(\d{2})?(?![\p{L}\p{N}]))\s*(?:ngày\s*)?(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)${suffix}`,
      "iu"
    ),
    gioSau: new RegExp(
      String.raw`${prefix}(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s+(?:lúc\s+)?(\d{1,2})(?::(\d{2})(?!\d)|h(\d{2})?(?![\p{L}\p{N}]))${suffix}`,
      "iu"
    ),
    enDmy: new RegExp(
      String.raw`${prefix}(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})(?!\d)${suffix}`,
      "iu"
    ),
    enMdy: new RegExp(
      String.raw`${prefix}(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})(?!\d)${suffix}`,
      "iu"
    ),
    chuVn: new RegExp(
      String.raw`${prefix}(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})(?!\d)${suffix}`,
      "iu"
    ),
    isoDate: new RegExp(
      String.raw`${prefix}(\d{4})-(\d{2})-(\d{2})(?!\d)${suffix}`,
      "iu"
    ),
    full: new RegExp(
      String.raw`${prefix}(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)${suffix}`,
      "iu"
    ),
  };
}

const RE_MOC_CO_TU_KHOA = taoBoRegexMocHan(HAN_PREFIX, "");
const RE_MOC_DOC_LAP = taoBoRegexMocHan(BARE_PREFIX, BARE_SUFFIX);

function phanTichGioPhut(hhStr, mmStr) {
  if (hhStr === undefined || hhStr === null || hhStr === "") return null;
  let hh = Number(hhStr);
  let mm = mmStr !== undefined && mmStr !== null && mmStr !== "" ? Number(mmStr) : 0;
  let ss = 0;
  if (hh === 24 && mm === 0) {
    hh = 23;
    mm = 59;
    ss = 59;
  }
  return { hh, mm, ss };
}

function docMocDon(raw, boRe, nowDt, nowVn) {
  const mIso = raw.match(boRe.iso);
  if (mIso) {
    const iy = Number(mIso[2]);
    const im = Number(mIso[3]);
    const id = Number(mIso[4]);
    const ihh = Number(mIso[5]);
    const imm = Number(mIso[6]);
    const iss = Number(mIso[7]);
    const tz = mIso[8];
    if (tz.toUpperCase() !== "Z") {
      const tzH = Number(mIso[10]);
      const tzM = Number(mIso[11]);
      if (tzH > 23 || tzM > 59) return ketQuaHanLoi("ngay_khong_hop_le");
    }
    if (!taoNgayVn(iy, im, id, ihh, imm, iss)) {
      return ketQuaHanLoi("ngay_khong_hop_le");
    }
    const dt = new Date(mIso[1]);
    if (Number.isNaN(dt.getTime())) return ketQuaHanLoi("ngay_khong_hop_le");
    const vn = layNgayGioVn(dt);
    const hetHanObj = taoNgayVn(vn.y, vn.m, vn.d, vn.hh, vn.mm, vn.ss);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mGio = raw.match(boRe.gioTruoc);
  if (mGio) {
    const t = phanTichGioPhut(mGio[1], mGio[2] ?? mGio[3]);
    const hetHanObj = taoNgayVn(Number(mGio[6]), Number(mGio[5]), Number(mGio[4]), t.hh, t.mm, t.ss);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mNgayGio = raw.match(boRe.gioSau);
  if (mNgayGio) {
    const t = phanTichGioPhut(mNgayGio[4], mNgayGio[5] ?? mNgayGio[6]);
    const hetHanObj = taoNgayVn(Number(mNgayGio[3]), Number(mNgayGio[2]), Number(mNgayGio[1]), t.hh, t.mm, t.ss);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mEnDmy = raw.match(boRe.enDmy);
  if (mEnDmy) {
    const hetHanObj = taoNgayVn(Number(mEnDmy[3]), THANG_EN[mEnDmy[2].toLowerCase()], Number(mEnDmy[1]), 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mEnMdy = raw.match(boRe.enMdy);
  if (mEnMdy) {
    const hetHanObj = taoNgayVn(Number(mEnMdy[3]), THANG_EN[mEnMdy[1].toLowerCase()], Number(mEnMdy[2]), 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mChu = raw.match(boRe.chuVn);
  if (mChu) {
    const hetHanObj = taoNgayVn(Number(mChu[3]), Number(mChu[2]), Number(mChu[1]), 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mIsoDate = raw.match(boRe.isoDate);
  if (mIsoDate) {
    const hetHanObj = taoNgayVn(Number(mIsoDate[1]), Number(mIsoDate[2]), Number(mIsoDate[3]), 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  const mFull = raw.match(boRe.full);
  if (mFull) {
    const hetHanObj = taoNgayVn(Number(mFull[3]), Number(mFull[2]), Number(mFull[1]), 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  return null;
}

export function chuanHoaHan(text, nowIso) {
  const raw = typeof text === "string" ? text.trim() : "";
  const nowDt = phanTichNow(nowIso);
  const nowVn = layNgayGioVn(nowDt);

  if (!raw || /thường\s+xuyên|không\s+giới\s+hạn\s+thời\s+gian|vô\s+thời\s+hạn/i.test(raw)) {
    return ketQuaHanLoi("khong_co_han");
  }

  // 1. Khoang ngay "tu A den B" hoac "A - B" (co ho tro gio o moc bat dau / ket thuc)
  const mRange = raw.match(
    /(?:từ\s*)?(?:(?<!\d)(?<s1h>\d{1,2})(?::(?<s1m>\d{2})(?!\d)|h(?<s1m2>\d{2})?(?![\p{L}\p{N}]))\s*)?(?:ngày\s+)?(?<!\d)(?<a1>\d{1,2})[./-](?<a2>\d{1,2})(?:[./-](?<y1>\d{4}))?(?!\d)(?:\s+(?:lúc\s+)?(?<s2h>\d{1,2})(?::(?<s2m>\d{2})(?!\d)|h(?<s2m2>\d{2})?(?![\p{L}\p{N}])))?\s*(?:đến(?:\s+hết)?|[-–—])\s*(?:(?<!\d)(?<e1h>\d{1,2})(?::(?<e1m>\d{2})(?!\d)|h(?<e1m2>\d{2})?(?![\p{L}\p{N}]))\s*)?(?:ngày\s+)?(?<!\d)(?<b1>\d{1,2})[./-](?<b2>\d{1,2})[./-](?<y2>\d{4})(?!\d)(?:\s+(?:lúc\s+)?(?<e2h>\d{1,2})(?::(?<e2m>\d{2})(?!\d)|h(?<e2m2>\d{2})?(?![\p{L}\p{N}])))?/iu
  );
  if (mRange) {
    const g = mRange.groups;
    const a1 = Number(g.a1);
    const a2 = Number(g.a2);
    const y2 = Number(g.y2);
    const b1 = Number(g.b1);
    const b2 = Number(g.b2);
    const y1 = g.y1 ? Number(g.y1) : (a2 > b2 ? y2 - 1 : y2);

    const startTime = phanTichGioPhut(g.s1h ?? g.s2h, g.s1m ?? g.s1m2 ?? g.s2m ?? g.s2m2) || { hh: 0, mm: 0, ss: 0 };
    const endTime = phanTichGioPhut(g.e1h ?? g.e2h, g.e1m ?? g.e1m2 ?? g.e2m ?? g.e2m2) || { hh: 23, mm: 59, ss: 59 };
    if (startTime.hh > 23 || startTime.mm > 59 || endTime.hh > 23 || endTime.mm > 59) {
      return ketQuaHanLoi("ngay_khong_hop_le");
    }

    let batDauObj = taoNgayVn(y1, a2, a1, startTime.hh, startTime.mm, startTime.ss);
    let hetHanObj = taoNgayVn(y2, b2, b1, endTime.hh, endTime.mm, endTime.ss);

    if (!batDauObj || !hetHanObj || batDauObj.ms > hetHanObj.ms) {
      const y1Alt = g.y1 ? Number(g.y1) : (a1 > b1 ? y2 - 1 : y2);
      const batDauAlt = taoNgayVn(y1Alt, a1, a2, startTime.hh, startTime.mm, startTime.ss);
      const hetHanAlt = taoNgayVn(y2, b1, b2, endTime.hh, endTime.mm, endTime.ss);
      if (batDauAlt && hetHanAlt && batDauAlt.ms <= hetHanAlt.ms) {
        batDauObj = batDauAlt;
        hetHanObj = hetHanAlt;
      } else {
        return ketQuaHanLoi("ngay_mau_thuan");
      }
    }
    return hoanTatKetQuaHan(hetHanObj, batDauObj, nowDt, nowVn);
  }

  // 2. "het thang MM/YYYY" hoac "cuoi thang MM/YYYY"
  const mThang = raw.match(/(?<![\p{L}\p{N}])(?:hết|cuối)\s+tháng\s+(\d{1,2})[./-](\d{4})(?!\d)/iu);
  if (mThang) {
    const m = Number(mThang[1]);
    const y = Number(mThang[2]);
    if (m < 1 || m > 12) return ketQuaHanLoi("ngay_khong_hop_le");
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const hetHanObj = taoNgayVn(y, m, lastDay, 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  // 3. Moc han don di sau tu khoa han (uu tien truoc ngay tran de tranh bat ngay dang / ngay mo ban)
  const kqTuKhoa = docMocDon(raw, RE_MOC_CO_TU_KHOA, nowDt, nowVn);
  if (kqTuKhoa) return kqTuKhoa;

  // 4. "den het dd/mm" (khong co nam; chi vat nam khi dang cuoi nam va thang toi da 2 thang sau)
  const mShort = raw.match(
    /(?<![\p{L}\p{N}])(?:đến\s*hết|đến|tới\s*hết|tới|hết\s*hạn|hết|hsd|hiệu\s*lực(?:\s*đến)?)(?![\p{L}])(?:\s*:\s*|\s+)(?:ngày\s+)?(\d{1,2})[./-](\d{1,2})(?!\d|[./-]\d)/iu
  );
  if (mShort) {
    const d = Number(mShort[1]);
    const m = Number(mShort[2]);
    const y = m <= nowVn.m - 10 ? nowVn.y + 1 : nowVn.y;
    const hetHanObj = taoNgayVn(y, m, d, 23, 59, 59);
    return hoanTatKetQuaHan(hetHanObj, null, nowDt, nowVn);
  }

  // 5. Chuoi chi chua dung mot moc ngay/gio doc lap (VD: truong raw.han tu API/bang)
  const kqDocLap = docMocDon(raw, RE_MOC_DOC_LAP, nowDt, nowVn);
  if (kqDocLap) return kqDocLap;

  return ketQuaHanLoi("khong_co_han");
}

export const docHan = chuanHoaHan;

export function kiemTraVung(text) {
  const s = typeof text === "string" ? text : "";
  const coDaNang = /đà\s+nẵng/iu.test(s);
  const chiNgoaiDn = /(?:chỉ\s+(?:áp\s+dụng\s+)?|duy\s+nhất\s+|riêng\s+)tại\s+[^.;\n]*(?:hà\s+nội|tp\.?\s*hcm|hồ\s+chí\s+minh|sài\s+gòn|cần\s+thơ|hải\s+phòng)/iu.test(s);
  if (chiNgoaiDn && !coDaNang) {
    return { hopLe: false, lyDo: "ngoai_da_nang", vung: null, ghiChuVung: null };
  }
  if (coDaNang) {
    const mQuan = s.match(/tại\s+([^,.;\n]+?đà\s+nẵng)/iu);
    const ghiChuRaw = mQuan ? `áp dụng tại ${mQuan[1].trim()}` : "áp dụng tại Đà Nẵng";
    const ghiChuSach = lamSachVanBanKhach(ghiChuRaw);
    const ghiChuVung = ghiChuSach ? ghiChuSach[0].toLocaleLowerCase("vi-VN") + ghiChuSach.slice(1) : "áp dụng tại Đà Nẵng";
    return { hopLe: true, lyDo: null, vung: "da_nang", ghiChuVung };
  }
  return { hopLe: true, lyDo: null, vung: "toan_quoc", ghiChuVung: null };
}

export function chuanHoaGiaTri(text) {
  const raw = typeof text === "string" ? text.trim() : "";
  if (!raw) {
    return { hopLe: false, lyDo: "khong_doc_duoc_gia_tri_va_dieu_kien" };
  }

  if (/quay\s+số|vòng\s+quay|bốc\s+thăm|rút\s+thăm|trúng\s+thưởng|may\s+mắn/iu.test(raw)) {
    return { hopLe: false, lyDo: "vong_quay_boc_tham" };
  }

  // Bo ma giam gia thuc su (tranh xoa nham so tien sau "ma giam gia 50K" hoac "ma uu dai 100.000d")
  const clean = raw.replace(
    /(?:(?:nhập|dùng|áp\s+dụng)\s+)?(?:mã(?:\s+ưu\s+đãi|\s+giảm\s+giá)?|code)\s*:?\s*([A-Za-z0-9_-]{3,24})(?![\p{L}\p{N}]|[.,]\d|%)/giu,
    (match, code) => {
      if (/^\d+(?:k|tr|trieu|d|vnd|dong|nghin|ngan)?$/i.test(code)) return match;
      if (/^(?:vnd|dong)$/i.test(code)) return match;
      if ((/\d/.test(code) && /[A-Za-z]/.test(code)) || /^[A-Z][A-Z0-9_-]{2,23}$/.test(code)) {
        return " ";
      }
      return match;
    }
  );

  // Doc so suat neu nguon ghi nguyen van
  const mSuat = raw.match(/(\d+(?:[.,]\d+)*\s*suất\s*\/\s*(?:ngày|tuần|tháng|chương\s+trình))/iu);
  const soSuat = mSuat ? mSuat[1].replace(/\s+/g, " ").trim() : null;

  // Doc nguong don toi thieu (bat buoc don vi tien hoac nguong >= 1000 khong kem %/ve/lan)
  let nguongVnd = 0;
  const mNguong = clean.match(
    /(?:(?:đơn(?:\s+hàng)?|hóa\s+đơn|thanh\s+toán|giao\s+dịch)(?:\s+(?:có\s+)?giá\s+trị)?|min\s*(?:spend|order)|orders?\s+from)\s*(?:tối\s+thiểu\s*)?(?:từ\s*)?(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đồng|dong|vnđ|vnd|đ|d)(?![\p{L}\p{N}])/iu
  );
  if (mNguong) {
    const val = doiDonViTien(mNguong[1], mNguong[2]);
    if (val !== null) nguongVnd = val;
  } else {
    const mNguongPhu = clean.match(
      /(?:(?:khi|cho|áp\s+dụng)\s+[^,.;\n]{1,40}?\s+từ|tối\s+thiểu)\s+(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đồng|dong|vnđ|vnd|đ|d)(?![\p{L}\p{N}])/iu
    );
    if (mNguongPhu) {
      const val = doiDonViTien(mNguongPhu[1], mNguongPhu[2]);
      if (val !== null) nguongVnd = val;
    } else {
      const mNguongKhongDonVi = clean.match(
        /(?:(?:đơn(?:\s+hàng)?|hóa\s+đơn|thanh\s+toán|giao\s+dịch)(?:\s+(?:có\s+)?giá\s+trị)?\s*(?:tối\s+thiểu|từ)|min\s*(?:spend|order)|orders?\s+from)\s+(\d+(?:[.,]\d+)*)(?!\s*(?:%|lần|vé|suất|\/)|[\p{L}\p{N}])/iu
      );
      if (mNguongKhongDonVi) {
        const val = doiDonViTien(mNguongKhongDonVi[1], "");
        if (val !== null && val >= 1000) nguongVnd = val;
      }
    }
  }

  // Doc tran toi da (bat buoc co don vi tien de tranh nham "toi da 2 lan")
  let tranVnd = null;
  const mTran = clean.match(
    /(?:tối\s+đa(?:\s+(?:đến|tới))?|giảm(?:\s+giá)?\s+(?:lên\s+)?(?:đến|tới)|hoàn(?:\s+tiền)?\s+(?:lên\s+)?(?:đến|tới)|lên\s+(?:đến|tới)|up\s+to|max)\s*(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đồng|dong|vnđ|vnd|đ|d)(?![\p{L}\p{N}])/iu
  );
  if (mTran) {
    const val = doiDonViTien(mTran[1], mTran[2]);
    if (val !== null && val > 0) tranVnd = val;
  }

  // 1. Hoan tien theo %
  const mHoanPct = clean.match(
    /(?:hoàn(?:\s+tiền|\s+ngay|\s+thêm)?|cashback)\s*(?:(?:lên\s+)?(?:đến|tới)\s*|tối\s+đa(?:\s+(?:đến|tới))?\s*)?(\d+(?:[.,]\d+)?)\s*%/iu
  );
  if (mHoanPct) {
    const pct = Number.parseFloat(mHoanPct[1].replace(",", "."));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return { hopLe: false, lyDo: "gia_tri_khong_hop_le" };
    }
    const khongTran = tranVnd === null;
    const giaTriText = khongTran
      ? `Hoàn ${pct}%`
      : `Hoàn tối đa ${dinhDangVnd(tranVnd)} (${pct}%)`;
    return {
      hopLe: true,
      lyDo: null,
      kieuGiaTri: "hoan",
      phanTram: pct,
      soTienVnd: null,
      tranVnd,
      khongTran,
      nguongVnd,
      giaTriText,
      soSuat,
    };
  }

  // 2. Hoan tien co dinh
  const mHoanTien = clean.match(
    /(?:hoàn(?:\s+tiền|\s+ngay|\s+thêm)?|cashback)\s*(?:((?:lên\s+)?(?:đến|tới)|tối\s+đa(?:\s+(?:đến|tới))?|up\s+to)\s*)?(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đồng|dong|vnđ|vnd|đ|d)(?![\p{L}\p{N}])/iu
  );
  if (mHoanTien) {
    const soTienVnd = doiDonViTien(mHoanTien[2], mHoanTien[3]);
    if (!soTienVnd || soTienVnd <= 0) {
      return { hopLe: false, lyDo: "gia_tri_khong_hop_le" };
    }
    const laToiDa = Boolean(mHoanTien[1]);
    return {
      hopLe: true,
      lyDo: null,
      kieuGiaTri: "hoan",
      phanTram: null,
      soTienVnd,
      tranVnd: soTienVnd,
      khongTran: false,
      nguongVnd,
      giaTriText: laToiDa ? `Hoàn tối đa ${dinhDangVnd(soTienVnd)}` : `Hoàn ${dinhDangVnd(soTienVnd)}`,
      soSuat,
    };
  }

  // 3. Giam theo %
  const mGiamPct =
    clean.match(/(?:giảm(?:\s+giá)?(?:\s+trực\s+tiếp|\s+ngay|\s+thêm)?|get|off|save|discount)\s*(?:(?:lên\s+)?(?:đến|tới)\s*|tối\s+đa(?:\s+(?:đến|tới))?\s*)?(\d+(?:[.,]\d+)?)\s*%/iu) ||
    clean.match(/(\d+(?:[.,]\d+)?)\s*%\s*off(?![\p{L}\p{N}])/iu);
  if (mGiamPct) {
    const pct = Number.parseFloat(mGiamPct[1].replace(",", "."));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return { hopLe: false, lyDo: "gia_tri_khong_hop_le" };
    }
    const khongTran = tranVnd === null;
    const giaTriText = khongTran
      ? `Giảm ${pct}%`
      : `Giảm tối đa ${dinhDangVnd(tranVnd)} (${pct}%)`;
    return {
      hopLe: true,
      lyDo: null,
      kieuGiaTri: "phan_tram",
      phanTram: pct,
      soTienVnd: null,
      tranVnd,
      khongTran,
      nguongVnd,
      giaTriText,
      soSuat,
    };
  }

  // 4. Giam so tien (co dinh hoac "giam den X")
  const mGiamTien = clean.match(
    /(?:giảm(?:\s+giá)?(?:\s+trực\s+tiếp|\s+ngay|\s+thêm)?|save|discount)\s*(?:((?:lên\s+)?(?:đến|tới)|tối\s+đa(?:\s+(?:đến|tới))?|up\s+to)\s*)?(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đồng|dong|vnđ|vnd|đ|d)(?![\p{L}\p{N}])/iu
  );
  if (mGiamTien) {
    const soTienVnd = doiDonViTien(mGiamTien[2], mGiamTien[3]);
    if (!soTienVnd || soTienVnd <= 0) {
      return { hopLe: false, lyDo: "gia_tri_khong_hop_le" };
    }
    const laToiDa = Boolean(mGiamTien[1]);
    return {
      hopLe: true,
      lyDo: null,
      kieuGiaTri: "giam",
      phanTram: null,
      soTienVnd,
      tranVnd: soTienVnd,
      khongTran: false,
      nguongVnd,
      giaTriText: laToiDa ? `Giảm tối đa ${dinhDangVnd(soTienVnd)}` : `Giảm ${dinhDangVnd(soTienVnd)}`,
      soSuat,
    };
  }

  // 5. Tang qua / tang voucher (ngat truoc menh de dieu kien, giu dau cham/phay trong so tien)
  const mTang = clean.match(
    /tặng\s+((?:[^,.;\n]|[.,](?=\d))+?)(?=\s+(?:khi|cho\s+(?:đơn|hóa\s+đơn|giao\s+dịch)|đơn(?:\s+hàng)?\s+từ|hóa\s+đơn|áp\s+dụng|với\s+đơn)|[;\n]|[.,](?!\d)|$)/iu
  );
  if (mTang) {
    const moTaQua = lamSachVanBanKhach(mTang[1]);
    if (!moTaQua) {
      return { hopLe: false, lyDo: "khong_doc_duoc_gia_tri_va_dieu_kien" };
    }
    const mTienTang = moTaQua.match(
      /(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đồng|dong|vnđ|vnd|đ|d)(?![\p{L}\p{N}])/iu
    );
    const soTienVnd = mTienTang ? (doiDonViTien(mTienTang[1], mTienTang[2]) || 0) : 0;
    const phanQuaHienThi = moTaQua[0].toLocaleLowerCase("vi-VN") + moTaQua.slice(1);
    return {
      hopLe: true,
      lyDo: null,
      kieuGiaTri: "tang",
      phanTram: null,
      soTienVnd,
      tranVnd: soTienVnd > 0 ? soTienVnd : null,
      khongTran: false,
      nguongVnd,
      giaTriText: `Tặng ${phanQuaHienThi}`,
      soSuat,
    };
  }

  return { hopLe: false, lyDo: "khong_doc_duoc_gia_tri_va_dieu_kien" };
}

export const docGiaTriVaNguong = chuanHoaGiaTri;

export function docDoiTuong(text) {
  const s = typeof text === "string" ? text : "";
  if (/người(?:\s+dùng)?\s+mới|lần\s+đầu|khách\s+hàng\s+mới|new\s+user|first\s+(?:order|time)/iu.test(s)) {
    return "nguoi_moi";
  }
  if (/chủ\s+thẻ|thẻ\s+(?:tín\s+dụng|ghi\s+nợ|vib|vcb|tcb|vpbank|mb|acb|tpbank|sacombank|visa|mastercard|jcb)/iu.test(s)) {
    return "chu_the";
  }
  return "moi_nguoi";
}

export function ganNguCanh(text, phamVi = "") {
  const s = `${text || ""} ${phamVi || ""}`.toLowerCase();
  const kq = [];
  for (const [nc, ds] of Object.entries(TU_KHOA_NGU_CANH)) {
    if (ds.some((kw) => s.includes(kw))) kq.push(nc);
  }
  return kq;
}

export function tinhGiaTriV(offer, gioOverride = null) {
  const item = offer || {};
  const ncChinh = Array.isArray(item.ngu_canh) && item.ngu_canh.length > 0 ? item.ngu_canh[0] : "san_tmdt";
  const gioChuan = gioOverride ?? (GIO_CHUAN[ncChinh] || 300000);
  const nguong = Math.max(0, Number(item.nguong_vnd) || 0);
  const G = Math.max(gioChuan, nguong);

  let vGoc = 0;
  if (item.kieu_gia_tri === "giam" || item.kieu_gia_tri === "tang") {
    vGoc = Math.max(0, Number(item.so_tien_vnd) || 0);
  } else if (item.kieu_gia_tri === "phan_tram") {
    const raw = ((Number(item.phan_tram) || 0) / 100) * G;
    vGoc = item.tran_vnd ? Math.min(raw, item.tran_vnd) : raw;
  } else if (item.kieu_gia_tri === "hoan") {
    if (item.phan_tram !== null && item.phan_tram !== undefined) {
      const raw = ((Number(item.phan_tram) || 0) / 100) * G;
      vGoc = item.tran_vnd ? Math.min(raw, item.tran_vnd) : raw;
    } else {
      vGoc = Math.max(0, Number(item.so_tien_vnd) || 0);
    }
    vGoc = Math.round(vGoc * 0.8);
  }

  return { G, V_vnd: Math.round(vGoc) };
}

export function chamDiemUuDai(offer, nowIso, luotBam7Ngay = 0) {
  const item = offer || {};
  const nowMs = phanTichNow(nowIso).getTime();
  const { G, V_vnd } = tinhGiaTriV(item);

  const dGiaTri = 40 * Math.min(V_vnd / 50000, 1);
  const dDoiTuong = item.doi_tuong === "moi_nguoi" ? 15 : 5;
  const dNguong = G > 0 ? 15 * (1 - Math.min((Number(item.nguong_vnd) || 0) / G, 1)) : 15;

  const hetHanMs = new Date(item.het_han).getTime();
  const conLaiGio = Number.isNaN(hetHanMs) ? -1 : (hetHanMs - nowMs) / 3600000;
  let dHan = 0;
  let nhanHan = null;
  if (conLaiGio > 72) {
    dHan = 10;
  } else if (conLaiGio > 0 && conLaiGio < 24) {
    dHan = 10;
    nhanHan = "Hết hạn hôm nay";
  }

  const lanDauMs = new Date(item.lan_dau_thay).getTime();
  const tuoiGio = Number.isNaN(lanDauMs) ? Infinity : (nowMs - lanDauMs) / 3600000;
  const dMoi = tuoiGio >= 0 && tuoiGio < 24 ? 10 : 0;

  const bam = Math.max(0, Number(luotBam7Ngay) || 0);
  const dBam = 10 * Math.min(bam / 50, 1);

  const diem = Math.round((dGiaTri + dDoiTuong + dNguong + dHan + dMoi + dBam) * 100) / 100;
  return { ...item, V_vnd, G_vnd: G, diem, nhan_han: nhanHan };
}

export const chamDiemOffer = chamDiemUuDai;

export function ganNhanTrongNgay(dsOfferDaCham) {
  if (!Array.isArray(dsOfferDaCham) || dsOfferDaCham.length === 0) return [];
  const sorted = [...dsOfferDaCham].sort((a, b) => {
    if ((b.diem || 0) !== (a.diem || 0)) return (b.diem || 0) - (a.diem || 0);
    if ((b.V_vnd || 0) !== (a.V_vnd || 0)) return (b.V_vnd || 0) - (a.V_vnd || 0);
    return String(a.id || "").localeCompare(String(b.id || ""));
  });

  const n = sorted.length;
  const soSuatTop10 = Math.max(1, Math.ceil(n * 0.1));
  const soSuatTop30 = Math.max(1, Math.ceil(n * 0.3));

  let daGanDangDungNhat = 0;
  return sorted.map((item, idx) => {
    let nhan = null;
    if (!item.khong_tran && daGanDangDungNhat < soSuatTop10) {
      nhan = "Đáng dùng nhất";
      daGanDangDungNhat += 1;
    } else if (idx < soSuatTop30) {
      nhan = "Đang được dùng";
    }
    return { ...item, nhan };
  });
}

export function chuanHoaUuDai(raw, nowIso) {
  const nowDt = phanTichNow(nowIso);
  const nowVn = layNgayGioVn(nowDt);
  const nowIsoChuan = taoNgayVn(nowVn.y, nowVn.m, nowVn.d, nowVn.hh, nowVn.mm, nowVn.ss).iso;

  const taoBiLoai = (lyDo, app = "", tieuDe = "", url = "") => ({
    hopLe: false,
    biLoai: {
      ts: nowIsoChuan,
      app: String(app || "").trim(),
      tieu_de: String(tieuDe || "").trim(),
      ly_do: lyDo,
      url: String(url || "").trim(),
    },
  });

  if (!raw || typeof raw !== "object") {
    return taoBiLoai("du_lieu_rong");
  }

  const app = String(raw.app || "").trim();
  const tieuDeGoc = String(raw.tieu_de ?? raw.tieuDe ?? raw.title ?? "").trim();
  const moTa = String(raw.mo_ta ?? raw.moTa ?? raw.description ?? raw.dieu_kien ?? raw.dieuKien ?? "").trim();
  const phamVi = String(raw.pham_vi ?? raw.phamVi ?? "").trim();
  const url = String(raw.link_chinh_thuc ?? raw.linkChinhThuc ?? raw.url ?? "").trim();

  if (!app) return taoBiLoai("thieu_app", app, tieuDeGoc, url);
  if (!tieuDeGoc && !moTa) return taoBiLoai("thieu_noi_dung", app, tieuDeGoc, url);

  const vanBanDayDu = [tieuDeGoc, moTa, phamVi].filter(Boolean).join(". ");
  const hanNguon = String(raw.han ?? raw.het_han ?? raw.hetHan ?? raw.thoi_gian ?? raw.thoiGian ?? "").trim();

  const kqHan = chuanHoaHan(hanNguon || vanBanDayDu, nowIsoChuan);
  if (!kqHan.hopLe) {
    return taoBiLoai(kqHan.lyDo, app, tieuDeGoc, url);
  }

  const kqVung = kiemTraVung(vanBanDayDu);
  if (!kqVung.hopLe) {
    return taoBiLoai(kqVung.lyDo, app, tieuDeGoc, url);
  }

  const kqGiaTri = chuanHoaGiaTri([tieuDeGoc, moTa].filter(Boolean).join(". "));
  if (!kqGiaTri.hopLe) {
    return taoBiLoai(kqGiaTri.lyDo, app, tieuDeGoc, url);
  }

  const tieuDeSach = lamSachVanBanKhach(tieuDeGoc || kqGiaTri.giaTriText);
  if (!tieuDeSach) {
    return taoBiLoai("tieu_de_rong_sau_lam_sach", app, tieuDeGoc, url);
  }

  const doiTuong = raw.doi_tuong || raw.doiTuong || docDoiTuong(vanBanDayDu);
  const nguCanh = Array.isArray(raw.ngu_canh) && raw.ngu_canh.length > 0
    ? raw.ngu_canh
    : ganNguCanh(vanBanDayDu, phamVi);

  const phamViSach = lamSachVanBanKhach(phamVi);
  const id = taoKhoaOffer(app, tieuDeSach, kqHan.hetHanIso);
  const lanDauRaw = String(raw.lan_dau_thay ?? raw.lanDauThay ?? "").trim();
  const lanCuoiRaw = String(raw.lan_cuoi_thay ?? raw.lanCuoiThay ?? "").trim();
  const lanDauThay = lanDauRaw || nowIsoChuan;
  const lanCuoiThay = lanCuoiRaw || nowIsoChuan;
  const luotBam7Ngay = Number(raw.luot_bam_7_ngay ?? raw.luotBam7Ngay ?? 0) || 0;

  const offerCoBan = {
    id,
    app,
    tieu_de: tieuDeSach,
    gia_tri_text: kqGiaTri.giaTriText,
    kieu_gia_tri: kqGiaTri.kieuGiaTri,
    so_tien_vnd: kqGiaTri.soTienVnd,
    phan_tram: kqGiaTri.phanTram,
    tran_vnd: kqGiaTri.tranVnd,
    khong_tran: kqGiaTri.khongTran,
    nguong_vnd: kqGiaTri.nguongVnd,
    so_suat: kqGiaTri.soSuat,
    doi_tuong: doiTuong,
    pham_vi: phamViSach,
    vung: kqVung.vung,
    ghi_chu_vung: kqVung.ghiChuVung,
    ngu_canh: nguCanh,
    bat_dau: kqHan.batDauIso,
    bat_dau_ngay: kqHan.batDauNgay,
    het_han: kqHan.hetHanIso,
    het_han_ngay: kqHan.hetHanNgay,
    con_lai_ngay: kqHan.conLaiNgay,
    link_chinh_thuc: url,
    lan_dau_thay: lanDauThay,
    lan_cuoi_thay: lanCuoiThay,
    active: 1,
  };

  const offerDaCham = chamDiemUuDai(offerCoBan, nowIsoChuan, luotBam7Ngay);
  return { hopLe: true, offer: offerDaCham };
}

export function chuanHoaDanhSachUuDai(rawList, nowIso) {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return {
      hopLe: [],
      biLoai: [],
      thongKe: { tong: 0, hopLe: 0, biLoai: 0, trungLap: 0 },
    };
  }

  const nowDt = phanTichNow(nowIso);
  const nowVn = layNgayGioVn(nowDt);
  const nowIsoChuan = taoNgayVn(nowVn.y, nowVn.m, nowVn.d, nowVn.hh, nowVn.mm, nowVn.ss).iso;
  const theoId = new Map();
  const biLoai = [];
  let trungLap = 0;

  for (const raw of rawList) {
    const kq = chuanHoaUuDai(raw, nowIso);
    if (!kq.hopLe) {
      biLoai.push(kq.biLoai);
      continue;
    }

    // Lop bao ve cuoi: dam bao 0 uu dai het han lot qua
    if (new Date(kq.offer.het_han).getTime() <= nowDt.getTime()) {
      biLoai.push({
        ts: nowIsoChuan,
        app: kq.offer.app,
        tieu_de: kq.offer.tieu_de,
        ly_do: "da_het_han",
        url: kq.offer.link_chinh_thuc,
      });
      continue;
    }

    const daCo = theoId.get(kq.offer.id);
    if (daCo) {
      trungLap += 1;
      if (kq.offer.diem > daCo.diem) {
        theoId.set(kq.offer.id, kq.offer);
      }
    } else {
      theoId.set(kq.offer.id, kq.offer);
    }
  }

  const hopLe = ganNhanTrongNgay([...theoId.values()]);
  return {
    hopLe,
    biLoai,
    thongKe: {
      tong: rawList.length,
      hopLe: hopLe.length,
      biLoai: biLoai.length,
      trungLap,
    },
  };
}
