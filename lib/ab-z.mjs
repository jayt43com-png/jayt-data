// Kiem dinh z hai ty le, p-value hai phia, ket luan A/B va cau lich su gia theo dac ta B3 (2026-12-01.md).
// Thuan Node.js >= 20, khong goi mang, khong goi ngoai.

function laSoHopLe(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function docNhom(nhom) {
  if (!nhom || typeof nhom !== 'object') {
    return { bam: NaN, xem: NaN, hopLe: false };
  }
  const { bam, xem } = nhom;
  const hopLe = laSoHopLe(bam) && laSoHopLe(xem) && xem > 0 && bam >= 0 && bam <= xem;
  return { bam, xem, hopLe };
}

function datHon15PhanTram(bamA, xemA, bamB, xemB) {
  if (!(bamA > 0)) return false;
  if (
    Number.isSafeInteger(bamA) &&
    Number.isSafeInteger(xemA) &&
    Number.isSafeInteger(bamB) &&
    Number.isSafeInteger(xemB)
  ) {
    return BigInt(bamB) * BigInt(xemA) * 100n >= 115n * BigInt(bamA) * BigInt(xemB);
  }
  return bamB * xemA * 100 >= 115 * bamA * xemB;
}

export function zHaiTiLe(bamA, xemA, bamB, xemB) {
  if (!laSoHopLe(bamA) || !laSoHopLe(xemA) || !laSoHopLe(bamB) || !laSoHopLe(xemB)) {
    return NaN;
  }
  if (!(xemA > 0 && xemB > 0)) return NaN;
  if (bamA < 0 || bamB < 0 || bamA > xemA || bamB > xemB) return NaN;

  const pA = bamA / xemA;
  const pB = bamB / xemB;
  const p = (bamA + bamB) / (xemA + xemB);
  const varPool = p * (1 - p) * (1 / xemA + 1 / xemB);
  const se = Math.sqrt(varPool);
  if (se === 0) return 0;
  return (pB - pA) / se;
}

// p-value hai phia cua phan phoi chuan tac: 2 * (1 - Phi(|z|)) = erfc(|z| / sqrt(2)).
// Xap xi Abramowitz & Stegun 7.1.26, sai so tuyet doi < 1.5e-7.
export function pValueHaiPhia(z) {
  if (typeof z !== 'number' || Number.isNaN(z)) return NaN;
  if (!Number.isFinite(z)) return 0;
  if (z === 0) return 1;

  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t);
  const val = poly * Math.exp(-x * x);
  return Math.min(1, Math.max(0, val));
}

// A, B: { bam, xem } cong don theo cung khung gio. ngay: so ngay da chay.
export function ketLuanAB(dauVao = {}) {
  const safe = dauVao && typeof dauVao === 'object' ? dauVao : {};
  const a = docNhom(safe.A);
  const b = docNhom(safe.B);
  const ngayHopLe = laSoHopLe(safe.ngay) && safe.ngay >= 0;

  const ctrA = a.hopLe ? a.bam / a.xem : NaN;
  const ctrB = b.hopLe ? b.bam / b.xem : NaN;
  const z = a.hopLe && b.hopLe ? zHaiTiLe(a.bam, a.xem, b.bam, b.xem) : NaN;
  const pValue = pValueHaiPhia(z);

  const duMau = a.hopLe && b.hopLe && a.bam >= 300 && b.bam >= 300;
  const hon15 = a.hopLe && b.hopLe && datHon15PhanTram(a.bam, a.xem, b.bam, b.xem);
  const vuotZ = Number.isFinite(z) && z >= 1.96;

  let ket_qua;
  if (!ngayHopLe) {
    ket_qua = 'chua_ket_luan';
  } else if (safe.ngay < 14) {
    ket_qua = 'dang_chay';
  } else {
    ket_qua = duMau && hon15 && vuotZ ? 'B_thang' : 'chua_ket_luan';
  }

  return { ctrA, ctrB, z, pValue, duMau, hon15, vuotZ, ket_qua };
}

// Chon nhan cau lich su gia cho hai nhanh du va thieu lich su theo 2026-12-01.md.
export function cauLichSu(dauVao = {}) {
  const safe = dauVao && typeof dauVao === 'object' ? dauVao : {};
  const { giaNay, gia30ngay = [], giaNamNgoai = null } = safe;
  const cau = [];

  if (laSoHopLe(giaNay) && giaNay > 0 && Array.isArray(gia30ngay)) {
    const hopLe30 = gia30ngay.filter((g) => laSoHopLe(g) && g > 0);
    if (hopLe30.length >= 30) {
      let minGia = hopLe30[0];
      for (let i = 1; i < hopLe30.length; i += 1) {
        if (hopLe30[i] < minGia) minGia = hopLe30[i];
      }
      if (giaNay <= minGia) cau.push('thap_nhat_30_ngay');
    }
  }

  if (laSoHopLe(giaNamNgoai) && giaNamNgoai > 0) {
    cau.push('so_voi_nam_ngoai');
  }

  return cau;
}
