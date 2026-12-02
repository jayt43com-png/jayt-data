// Hàm thống kê A/B theo đặc tả B14 (hàm thuần, không phụ thuộc ngoài)

const EPS = 1e-9; // Tránh 3600.0000000000005 bị làm tròn lên 3601

function laSoHuuHan(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function docSoKhongAmTuyChon(d, ten) {
  const v = d[ten];
  if (v === undefined || v === null) return 0;
  if (!laSoHuuHan(v) || v < 0) {
    throw new RangeError(`Tham số ${ten} không hợp lệ: yêu cầu số hữu hạn >= 0`);
  }
  return v;
}

function docSoBatBuocHoacThieu(d, ten) {
  const v = d[ten];
  if (v === undefined || v === null) return null;
  if (!laSoHuuHan(v) || v < 0) {
    throw new RangeError(`Tham số ${ten} không hợp lệ: yêu cầu số hữu hạn >= 0`);
  }
  return v;
}

/**
 * Cỡ mẫu tối thiểu cho mỗi nhánh: ceil(16 * p * (1 - p) / delta^2)
 */
export function nCan(p, delta) {
  if (!laSoHuuHan(p) || !laSoHuuHan(delta) || !(p > 0 && p < 1) || !(delta > 0)) {
    throw new RangeError('Tham số không hợp lệ: yêu cầu p trong (0, 1) và delta > 0 hữu hạn');
  }
  const delta2 = delta * delta;
  const mau = (16 * p * (1 - p)) / delta2;
  if (!(delta2 > 0) || !Number.isFinite(mau)) {
    throw new RangeError('Giá trị delta quá nhỏ gây tràn số khi tính cỡ mẫu');
  }
  return Math.max(1, Math.ceil(mau - EPS));
}

/**
 * Khoảng tin cậy Wilson cho tỷ lệ x / n
 */
export function wilson(x, n, z = 1.96) {
  if (
    !laSoHuuHan(x) ||
    !laSoHuuHan(n) ||
    !laSoHuuHan(z) ||
    !(n > 0) ||
    x < 0 ||
    x > n ||
    !(z > 0)
  ) {
    throw new RangeError('Tham số không hợp lệ: yêu cầu n > 0, 0 <= x <= n và z > 0 hữu hạn');
  }
  const ph = x / n;
  const z2 = z * z;
  const d = 1 + z2 / n;
  const phuongSai = Math.max(0, (ph * (1 - ph)) / n + z2 / (4 * n * n));
  const c = (ph + z2 / (2 * n)) / d;
  const h = (z * Math.sqrt(phuongSai)) / d;
  if (!Number.isFinite(z2) || !Number.isFinite(d) || !Number.isFinite(c) || !Number.isFinite(h)) {
    throw new RangeError('Tham số vượt biên tính toán hữu hạn trong khoảng Wilson');
  }
  return {
    tam: ph,
    thap: Math.max(0, c - h),
    cao: Math.min(1, c + h),
  };
}

/**
 * Đuôi trên chuẩn Q(x) với x >= 0 (Abramowitz-Stegun 26.2.17, sai số < 7.5e-8)
 */
export function duoiChuan(x) {
  if (!laSoHuuHan(x)) {
    throw new RangeError('Tham số x phải là số hữu hạn');
  }
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.2316419 * ax);
  const phi = Math.exp((-ax * ax) / 2) / Math.sqrt(2 * Math.PI);
  const q =
    phi *
    t *
    (0.31938153 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const ketQua = Math.min(1, Math.max(0, q));
  return x < 0 ? 1 - ketQua : ketQua;
}

/**
 * Kiểm định z hai tỷ lệ độc lập (hai phía). z > 0 nghĩa là nhánh B cao hơn A.
 */
export function zHaiTyLe(xA, nA, xB, nB) {
  if (
    !laSoHuuHan(xA) ||
    !laSoHuuHan(nA) ||
    !laSoHuuHan(xB) ||
    !laSoHuuHan(nB) ||
    !(nA > 0) ||
    !(nB > 0) ||
    xA < 0 ||
    xA > nA ||
    xB < 0 ||
    xB > nB
  ) {
    throw new RangeError('Tham số không hợp lệ: yêu cầu nA > 0, nB > 0 và 0 <= x <= n');
  }

  const pA = xA / nA;
  const pB = xB / nB;
  const tongN = nA + nB;
  const pp = Number.isFinite(tongN)
    ? (xA + xB) / tongN
    : (xA / 2 + xB / 2) / (nA / 2 + nB / 2);
  const varPool = pp * (1 - pp) * (1 / nA + 1 / nB);

  if (!(varPool > 0)) {
    return { z: 0, p: 1 };
  }

  const se = Math.sqrt(varPool);
  if (!(se > 0) || !Number.isFinite(se)) {
    return { z: 0, p: 1 };
  }

  const chenhLech = pB - pA;
  if (chenhLech === 0) {
    return { z: 0, p: 1 };
  }

  const z = chenhLech / se;
  if (!Number.isFinite(z)) {
    return { z: 0, p: 1 };
  }

  const p = Math.min(1, Math.max(0, 2 * duoiChuan(Math.abs(z))));
  return { z, p };
}

/**
 * Kết luận thử nghiệm A/B. Không trả z, p khi chưa đủ mẫu (cấm xem giữa chừng).
 */
export function ketLuan(dauVao = {}) {
  if (dauVao !== null && dauVao !== undefined && typeof dauVao !== 'object') {
    throw new RangeError('Đầu vào ketLuan phải là đối tượng hoặc null/undefined');
  }
  const d = dauVao && !Array.isArray(dauVao) ? dauVao : {};

  const xA = docSoBatBuocHoacThieu(d, 'xA');
  const nA = docSoBatBuocHoacThieu(d, 'nA');
  const xB = docSoBatBuocHoacThieu(d, 'xB');
  const nB = docSoBatBuocHoacThieu(d, 'nB');
  const nc = docSoBatBuocHoacThieu(d, 'nCan');
  const ngayChay = docSoKhongAmTuyChon(d, 'ngayChay');
  const loiA = docSoKhongAmTuyChon(d, 'loiA');
  const loiB = docSoKhongAmTuyChon(d, 'loiB');

  let alpha = 0.05;
  if (d.alpha !== undefined && d.alpha !== null) {
    if (!laSoHuuHan(d.alpha) || !(d.alpha > 0 && d.alpha < 1)) {
      throw new RangeError('Tham số alpha không hợp lệ: yêu cầu số hữu hạn trong (0, 1)');
    }
    alpha = d.alpha;
  }

  if (xA !== null && nA !== null && xA > nA) {
    throw new RangeError('Tham số không hợp lệ: xA không được lớn hơn nA');
  }
  if (xB !== null && nB !== null && xB > nB) {
    throw new RangeError('Tham số không hợp lệ: xB không được lớn hơn nB');
  }

  if (loiB > 2 * loiA) return { kq: 'hong_nhanh', nhanh: 'B' };
  if (loiA > 2 * loiB) return { kq: 'hong_nhanh', nhanh: 'A' };

  if (
    nc === null ||
    !(nc > 0) ||
    nA === null ||
    !(nA > 0) ||
    nB === null ||
    !(nB > 0) ||
    Math.min(nA, nB) < nc
  ) {
    return { kq: ngayChay >= 21 ? 'khong_du_mau' : 'dang_chay' };
  }

  if (xA === null || xB === null) {
    throw new RangeError('Thiếu số chuyển đổi xA hoặc xB khi đã đủ cỡ mẫu');
  }

  const { z, p } = zHaiTyLe(xA, nA, xB, nB);
  if (p < alpha) {
    return { kq: 'khac_biet', huong: z > 0 ? 'B' : 'A', z, p };
  }
  return { kq: 'khong_khac_biet', z, p };
}
