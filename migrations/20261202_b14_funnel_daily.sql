-- Migration B14_DO_LUONG (2026-12-02): 3 bang do luong pheu 7 buoc, quay lai 7 ngay va muoi ngay
-- Tuong thich SQLite / Cloudflare D1; chi luu so dem cong don, khong luu IP hay thong tin ca nhan.
-- Quy uoc ngay: gio Viet Nam (UTC+7), dinh dang YYYY-MM-DD.

CREATE TABLE IF NOT EXISTS funnel_daily (
  ngay        TEXT    NOT NULL CHECK (length(ngay) = 10),
  buoc        INTEGER NOT NULL CHECK (buoc BETWEEN 1 AND 7),
  su_kien     TEXT    NOT NULL CHECK (length(su_kien) BETWEEN 1 AND 64),
  from_kenh   TEXT    NOT NULL CHECK (length(from_kenh) BETWEEN 1 AND 32),
  b           TEXT    NOT NULL DEFAULT 'khac' CHECK (length(b) BETWEEN 2 AND 24),
  p           INTEGER NOT NULL DEFAULT 0 CHECK (p BETWEEN 0 AND 99),
  ref_share   INTEGER NOT NULL DEFAULT 0 CHECK (ref_share IN (0, 1)),
  ty_le_mau   REAL    NOT NULL DEFAULT 1.0 CHECK (ty_le_mau > 0 AND ty_le_mau <= 1.0),
  dem         INTEGER NOT NULL DEFAULT 0 CHECK (dem >= 0),
  cap_nhat_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (ngay, buoc, su_kien, from_kenh, b, p, ref_share, ty_le_mau)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_funnel_daily_ngay_buoc
  ON funnel_daily (ngay, buoc);

CREATE INDEX IF NOT EXISTS idx_funnel_daily_ngay_from
  ON funnel_daily (ngay, from_kenh);

CREATE INDEX IF NOT EXISTS idx_funnel_daily_ngay_b
  ON funnel_daily (ngay, b);

CREATE TABLE IF NOT EXISTS return_daily (
  ngay_dau    TEXT    NOT NULL CHECK (length(ngay_dau) = 10),
  from_kenh   TEXT    NOT NULL CHECK (length(from_kenh) BETWEEN 1 AND 32),
  so_ma       INTEGER NOT NULL DEFAULT 0 CHECK (so_ma >= 0),
  quay_lai_7n INTEGER NOT NULL DEFAULT 0 CHECK (quay_lai_7n >= 0),
  cap_nhat_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (ngay_dau, from_kenh)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_return_daily_from_ngay
  ON return_daily (from_kenh, ngay_dau);

CREATE TABLE IF NOT EXISTS daily_salts (
  ngay        TEXT    NOT NULL PRIMARY KEY CHECK (length(ngay) = 10),
  salt_hex    TEXT    NOT NULL CHECK (length(salt_hex) >= 16),
  tao_luc     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) WITHOUT ROWID;
