const NGAY = 86_400_000;

export const HAN_BAT = 7 * NGAY;
export const HAN_IP = NGAY;
export const TOI_DA_THANG = 20;

function toNonNegNumber(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeHash(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function hasDuplicateMoi(moiHash, ctx) {
  if (!ctx || typeof ctx !== 'object') return false;
  if (ctx.da_ton_tai_moi === true) return true;
  const ds = ctx.ds_moi_hash;
  if (ds instanceof Set) {
    if (ds.has(moiHash)) return true;
    for (const item of ds) {
      if (normalizeHash(item) === moiHash) return true;
    }
    return false;
  }
  if (Array.isArray(ds)) {
    return ds.some((item) => normalizeHash(item) === moiHash);
  }
  return false;
}

export function hVT(vi_tri) {
  if (vi_tri === null || vi_tri === undefined) return 1;
  if (typeof vi_tri === 'string' && vi_tri.trim() === '') return 0;
  const v = Number(vi_tri);
  if (!Number.isFinite(v) || v < 8) return 0;
  if (v <= 20) return 1;
  if (v <= 30) return 0.6;
  return 0.3;
}

export function diemCoHoi(c) {
  if (!c || typeof c !== 'object') return 0;
  const tuBot = Boolean(c.tu_bot_hoac_o_tim);
  const luot = tuBot
    ? toNonNegNumber(c.so_lan_hoi_30n) * 20
    : toNonNegNumber(c.luot_thay_30n);
  const ctr = tuBot ? 0 : Math.min(1, toNonNegNumber(c.ctr));
  const d = toNonNegNumber(c.so_muc_du_lieu) >= 5 ? 1 : 0;
  const u = c.co_dia_danh_dn ? 1.5 : 1;
  const h = hVT(c.vi_tri);
  return Math.round(luot * (1 - ctr) * h * d * u * 100) / 100;
}

export function xepHang(ds) {
  if (!Array.isArray(ds) || ds.length === 0) return [];
  return ds
    .filter((item) => item && typeof item === 'object')
    .map((item) =>
      typeof item.diem === 'number' && Number.isFinite(item.diem)
        ? item
        : { ...item, diem: diemCoHoi(item) }
    )
    .sort((a, b) => b.diem - a.diem || String(a.id ?? '').localeCompare(String(b.id ?? '')));
}

export function thangVN(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 7);
}

export function danhGiaRef(r, ctx) {
  const loai = (ly_do, nghi_ngo) => ({ hop_le: 0, ly_do, nghi_ngo });
  if (!r || typeof r !== 'object') return loai('du_lieu_thieu', false);

  const gtHash = normalizeHash(r.gt_hash ?? r.nguoi_gioi_thieu_hash);
  const moiHash = normalizeHash(r.moi_hash ?? r.nguoi_moi_hash);
  if (!gtHash || !moiHash) return loai('du_lieu_thieu', false);

  if (gtHash === moiHash) return loai('tu_moi', true);

  if (typeof r.ts_vao !== 'number' || !Number.isFinite(r.ts_vao)) {
    return loai('du_lieu_thieu', false);
  }

  const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};

  if (hasDuplicateMoi(moiHash, safeCtx)) {
    return loai('trung_nguoi_moi', false);
  }

  const now =
    typeof safeCtx.now === 'number' && Number.isFinite(safeCtx.now)
      ? safeCtx.now
      : Date.now();

  if (r.ts_bat_canh_gia === null || r.ts_bat_canh_gia === undefined) {
    return now - r.ts_vao <= HAN_BAT
      ? { hop_le: null, ly_do: 'cho_bat_canh_gia', nghi_ngo: false }
      : loai('het_han_7_ngay', false);
  }

  if (typeof r.ts_bat_canh_gia !== 'number' || !Number.isFinite(r.ts_bat_canh_gia)) {
    return loai('thoi_gian_loi', true);
  }

  if (r.ts_bat_canh_gia < r.ts_vao) return loai('thoi_gian_loi', true);
  if (r.ts_bat_canh_gia - r.ts_vao > HAN_BAT) return loai('qua_7_ngay', false);

  const ipMoi = normalizeHash(r.ip_moi ?? r.ip_moi_hash);
  if (!ipMoi) return loai('du_lieu_thieu', false);

  const ipGt = safeCtx.ip_gt && typeof safeCtx.ip_gt === 'object' ? safeCtx.ip_gt : null;
  const ipGtHash = ipGt ? normalizeHash(ipGt.hash) : '';
  const ipGtTs = ipGt ? ipGt.ts : null;
  if (
    ipGtHash &&
    ipGtHash === ipMoi &&
    typeof ipGtTs === 'number' &&
    Number.isFinite(ipGtTs) &&
    Math.abs(r.ts_vao - ipGtTs) <= HAN_IP
  ) {
    return loai('cung_mang_24h', true);
  }

  const soHopLeThang = toNonNegNumber(safeCtx.so_hop_le_thang_gt);
  if (soHopLeThang >= TOI_DA_THANG) return loai('qua_20_luot_thang', false);

  return { hop_le: 1, ly_do: 'hop_le', nghi_ngo: false };
}
