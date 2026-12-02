// lib/click-zero-order.mjs
// Phát hiện bất thường "bấm mà 0 đơn" theo đặc tả B12 (Node.js >= 20, không gói ngoài).

export const NGUONG_XAC_SUAT = 0.01;
export const NGUONG_NGHIEM_TRONG = 0.001;
export const N_CO_DINH = 300; // ngưỡng cố định cho sàn mới chưa có dữ liệu 14 ngày

const SO_BUOC_HIEU_CHINH_TOI_DA = 64;

export const MUC_CANH_BAO = Object.freeze({
  BINH_THUONG: 'binh_thuong',
  CANH_BAO: 'canh_bao',
  NGHIEM_TRONG: 'nghiem_trong',
  DU_LIEU_KHONG_HOP_LE: 'du_lieu_khong_hop_le',
});

/**
 * Tính số lượt bấm tối thiểu n_min để xác suất ra 0 đơn dưới 1%: (1 - r)^n < 0.01.
 * Dùng Math.exp(n * Math.log1p(-r)) nhất quán ở biên và giới hạn số bước hiệu chỉnh
 * để tránh triệt tiêu chữ số có nghĩa và tránh treo vòng lặp với r dương rất nhỏ.
 * Bảo vệ biên: r <= 0 hoặc không hợp lệ trả null; r >= 1 trả 1.
 */
export function nMin(r) {
  if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0) return null;
  if (r >= 1) return 1;

  const mau = Math.log1p(-r);
  if (!Number.isFinite(mau) || !(mau < 0)) return null;

  let n = Math.ceil(Math.log(NGUONG_XAC_SUAT) / mau);
  if (!Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER) return null;
  if (n < 1) n = 1;

  // Hiệu chỉnh sai số số thực ở biên theo cùng công thức log1p/exp và có trần số bước
  let buoc = 0;
  while (buoc < SO_BUOC_HIEU_CHINH_TOI_DA && Math.exp(n * mau) >= NGUONG_XAC_SUAT) {
    if (n >= Number.MAX_SAFE_INTEGER) return null;
    n++;
    buoc++;
  }
  if (Math.exp(n * mau) >= NGUONG_XAC_SUAT) return null;

  buoc = 0;
  while (buoc < SO_BUOC_HIEU_CHINH_TOI_DA && n > 1 && Math.exp((n - 1) * mau) < NGUONG_XAC_SUAT) {
    n--;
    buoc++;
  }
  return n;
}

export const n_min = nMin;

/**
 * Đánh giá cảnh báo "bấm mà 0 đơn" trong cửa sổ 48 giờ.
 * @param {object} dauVao
 * @param {string|null} [dauVao.san]
 * @param {number} dauVao.luotBam48h
 * @param {number} dauVao.don48h
 * @param {number|null} [dauVao.r14] - tỷ lệ đơn/lượt bấm 14 ngày (null nếu sàn mới)
 * @param {number} [dauVao.nCoDinh=300]
 * @returns {{ san: string|null, bao: boolean, muc: string, ly_do: string, n_min: number|null, xac_suat: number|null }}
 */
export function canhBaoBam0Don(dauVao) {
  if (!dauVao || typeof dauVao !== 'object') {
    return {
      san: null,
      bao: false,
      muc: MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE,
      ly_do: 'thieu_du_lieu_dau_vao',
      n_min: null,
      xac_suat: null,
    };
  }

  const san = dauVao.san ?? null;
  const { luotBam48h, don48h, r14 = null } = dauVao;
  const nCoDinh = dauVao.nCoDinh === undefined || dauVao.nCoDinh === null ? N_CO_DINH : dauVao.nCoDinh;

  if (!Number.isInteger(luotBam48h) || luotBam48h < 0) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE,
      ly_do: 'luot_bam_khong_hop_le',
      n_min: null,
      xac_suat: null,
    };
  }

  if (!Number.isInteger(don48h) || don48h < 0) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE,
      ly_do: 'so_don_khong_hop_le',
      n_min: null,
      xac_suat: null,
    };
  }

  if (typeof nCoDinh !== 'number' || !Number.isFinite(nCoDinh) || nCoDinh <= 0) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE,
      ly_do: 'n_co_dinh_khong_hop_le',
      n_min: null,
      xac_suat: null,
    };
  }

  if (r14 !== null && r14 !== undefined && (typeof r14 !== 'number' || !Number.isFinite(r14) || r14 < 0)) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE,
      ly_do: 'r14_khong_hop_le',
      n_min: null,
      xac_suat: null,
    };
  }

  if (don48h > 0) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.BINH_THUONG,
      ly_do: 'co_don',
      n_min: null,
      xac_suat: null,
    };
  }

  if (r14 === null || r14 === undefined) {
    const bao = luotBam48h >= nCoDinh;
    const muc = !bao
      ? MUC_CANH_BAO.BINH_THUONG
      : luotBam48h >= nCoDinh * 2
        ? MUC_CANH_BAO.NGHIEM_TRONG
        : MUC_CANH_BAO.CANH_BAO;
    return {
      san,
      bao,
      muc,
      ly_do: bao ? `san_moi_>=${nCoDinh}_luot_0_don` : 'san_moi_chua_du_luot',
      n_min: nCoDinh,
      xac_suat: null,
    };
  }

  if (r14 === 0) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.BINH_THUONG,
      ly_do: 'r14_bang_0_khong_ap_dung_cong_thuc',
      n_min: null,
      xac_suat: null,
    };
  }

  const n = nMin(r14);
  if (n === null) {
    return {
      san,
      bao: false,
      muc: MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE,
      ly_do: 'r14_qua_nho_khong_tinh_duoc',
      n_min: null,
      xac_suat: null,
    };
  }

  const xs = r14 >= 1 ? (luotBam48h > 0 ? 0 : 1) : Math.exp(luotBam48h * Math.log1p(-r14));
  const bao = luotBam48h >= n && xs < NGUONG_XAC_SUAT;
  const muc = !bao
    ? MUC_CANH_BAO.BINH_THUONG
    : xs < NGUONG_NGHIEM_TRONG
      ? MUC_CANH_BAO.NGHIEM_TRONG
      : MUC_CANH_BAO.CANH_BAO;

  return {
    san,
    bao,
    muc,
    ly_do: bao ? 'xac_suat_<1%' : 'chua_du_luot',
    n_min: n,
    xac_suat: xs,
  };
}
