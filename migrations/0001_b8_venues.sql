-- Migration: 0001_b8_venues.sql
-- Bo phan: B8_DA_NANG_DOI_TAC
-- Muc tieu: Khoi tao 4 bang D1 (SQLite) cho kho quan Da Nang, chi luu place_id tu Google.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS venues (
  id TEXT PRIMARY KEY,
  place_id TEXT UNIQUE,
  ten TEXT NOT NULL CHECK (length(trim(ten)) > 0),
  ten_cu TEXT,
  quan TEXT NOT NULL CHECK (length(trim(quan)) > 0),
  dia_chi TEXT NOT NULL CHECK (length(trim(dia_chi)) > 0),
  lat REAL NOT NULL CHECK (lat BETWEEN 15.80 AND 16.30),
  lng REAL NOT NULL CHECK (lng BETWEEN 107.80 AND 108.50),
  periods_json TEXT,
  ngoai_le_json TEXT,
  loai TEXT NOT NULL DEFAULT 'an_uong'
    CHECK (loai IN ('an_uong', 'ca_phe', 'an_vat', 'nhau', 'khac')),
  muc_gia TEXT
    CHECK (muc_gia IS NULL OR muc_gia IN ('binh_dan', 'tam_trung', 'cao')),
  doi_tac INTEGER NOT NULL DEFAULT 0 CHECK (doi_tac IN (0, 1)),
  uu_dai_rieng TEXT,
  du_chuan INTEGER NOT NULL DEFAULT 0 CHECK (du_chuan IN (0, 1)),
  lan_kiem TEXT,
  trang_thai TEXT NOT NULL DEFAULT 'cho_duyet'
    CHECK (trang_thai IN ('hoat_dong', 'cho_duyet', 'an_tam_thoi', 'an_bao_sai', 'da_dong_cua')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS venue_dishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  venue_id TEXT NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  ten_mon TEXT NOT NULL CHECK (length(trim(ten_mon)) > 0),
  gia_vnd INTEGER NOT NULL CHECK (gia_vnd > 0),
  ngay_thay TEXT NOT NULL CHECK (ngay_thay GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  nguon TEXT NOT NULL CHECK (nguon IN ('thuc_don_chup', 'quan_gui'))
);

CREATE TABLE IF NOT EXISTS venue_photos (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  path_r2 TEXT NOT NULL CHECK (length(trim(path_r2)) > 0),
  nguon TEXT NOT NULL CHECK (nguon IN ('quan_gui', 'tu_chup', 'commons', 'fanpage_dong_y')),
  tac_gia TEXT NOT NULL CHECK (length(trim(tac_gia)) > 0),
  giay_phep TEXT NOT NULL CHECK (length(trim(giay_phep)) > 0),
  bang_chung_path TEXT NOT NULL CHECK (length(trim(bang_chung_path)) > 0),
  ngay_chup TEXT NOT NULL CHECK (ngay_chup GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  phash TEXT NOT NULL CHECK (length(trim(phash)) > 0),
  duyet_boi TEXT,
  ngay_duyet TEXT,
  trang_thai TEXT NOT NULL DEFAULT 'cho_duyet'
    CHECK (trang_thai IN ('da_duyet', 'cho_duyet', 'da_go'))
);

CREATE TABLE IF NOT EXISTS venue_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  venue_id TEXT NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_hash TEXT NOT NULL CHECK (length(trim(user_hash)) > 0),
  loai TEXT NOT NULL CHECK (loai IN ('sai_gio', 'dong_cua', 'sai_gia', 'anh_sai')),
  ts TEXT NOT NULL,
  xu_ly TEXT NOT NULL DEFAULT 'mo'
    CHECK (xu_ly IN ('mo', 'dang_kiem', 'da_sua', 'da_an', 'xac_minh_quan', 'khong_hop_le')),
  xac_minh TEXT
    CHECK (xac_minh IS NULL OR xac_minh IN ('quan', 'ctv', 'chu_tich', 'places')),
  ghi_chu TEXT,
  closed_at TEXT
);

-- Chi muc phuc vu xuat ke, kiem lai 10 quan/ngay, phat hien trung pHash va an nhanh khi >= 2 phieu
CREATE INDEX IF NOT EXISTS idx_venues_ke
  ON venues(du_chuan, trang_thai, quan);

CREATE INDEX IF NOT EXISTS idx_venues_lan_kiem
  ON venues(trang_thai, lan_kiem);

CREATE INDEX IF NOT EXISTS idx_venue_dishes_venue
  ON venue_dishes(venue_id);

CREATE INDEX IF NOT EXISTS idx_venue_photos_venue_status
  ON venue_photos(venue_id, trang_thai);

CREATE INDEX IF NOT EXISTS idx_venue_photos_phash
  ON venue_photos(phash);

CREATE INDEX IF NOT EXISTS idx_venue_reports_venue_open
  ON venue_reports(venue_id, xu_ly, ts);

-- Tranh 1 nguoi gui trung lap cung loai bao sai dang mo de an oan quan
CREATE UNIQUE INDEX IF NOT EXISTS uq_venue_reports_user_open
  ON venue_reports(venue_id, user_hash, loai)
  WHERE xu_ly IN ('mo', 'dang_kiem');
