-- Migration: B4 referrals table (SQLite / Cloudflare D1)
-- Theo dac ta B4 2026-12-01 muc C, kem rang buoc chong trung va chong tu gioi thieu.

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ma_ref TEXT NOT NULL CHECK (length(ma_ref) = 6),
  nguoi_gioi_thieu_hash TEXT NOT NULL CHECK (length(trim(nguoi_gioi_thieu_hash)) > 0),
  nguoi_moi_hash TEXT NOT NULL CHECK (length(trim(nguoi_moi_hash)) > 0),
  ts_vao INTEGER NOT NULL CHECK (ts_vao > 0),
  ts_bat_canh_gia INTEGER,
  ip_moi_hash TEXT NOT NULL CHECK (length(trim(ip_moi_hash)) > 0),
  hop_le INTEGER CHECK (hop_le IN (0, 1)),
  ly_do TEXT,
  nghi_ngo INTEGER NOT NULL DEFAULT 0 CHECK (nghi_ngo IN (0, 1)),
  CHECK (nguoi_gioi_thieu_hash <> nguoi_moi_hash),
  UNIQUE (nguoi_moi_hash)
);

CREATE INDEX IF NOT EXISTS idx_ref_gt_thang
  ON referrals (nguoi_gioi_thieu_hash, hop_le, ts_bat_canh_gia);

CREATE INDEX IF NOT EXISTS idx_ref_ma
  ON referrals (ma_ref);

CREATE INDEX IF NOT EXISTS idx_ref_ip_ts
  ON referrals (ip_moi_hash, ts_vao);
