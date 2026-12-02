-- Migration B5: 4 bảng chăm sóc khách hàng (Cloudflare D1 / SQLite)
-- ts và created là epoch mili giây (INTEGER).
-- Chỉ mục thiết kế cho ngân sách <= 5 lượt đọc mỗi tin (dự kiến <= 3 lượt).

CREATE TABLE IF NOT EXISTS bot_users (
  id_hash      TEXT NOT NULL,
  channel      TEXT NOT NULL CHECK (channel IN ('telegram','web','zalo','messenger')),
  created      INTEGER NOT NULL,
  prefs_json   TEXT,                       -- chỉ khi khách tự chọn (sàn ruột, quận, túi tiền)
  opt_in_news  INTEGER NOT NULL DEFAULT 0 CHECK (opt_in_news IN (0,1)),
  PRIMARY KEY (id_hash, channel)
);
CREATE INDEX IF NOT EXISTS idx_bot_users_news ON bot_users (channel) WHERE opt_in_news = 1;

CREATE TABLE IF NOT EXISTS price_watch (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_hash      TEXT NOT NULL,
  product_key    TEXT NOT NULL,
  platform       TEXT NOT NULL,
  target_vnd     INTEGER NOT NULL CHECK (target_vnd > 0),
  created        INTEGER NOT NULL,
  last_notified  INTEGER,
  active         INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
-- đếm trần 20 món/người: 1 lượt đọc theo chỉ mục
CREATE INDEX IF NOT EXISTS idx_pw_user ON price_watch (user_hash, active);
-- job canh giá: duyệt theo món đang canh
CREATE INDEX IF NOT EXISTS idx_pw_job ON price_watch (platform, product_key) WHERE active = 1;
-- tránh theo dõi trùng 1 món đang active cho cùng người dùng
CREATE UNIQUE INDEX IF NOT EXISTS uq_pw_user_product ON price_watch (user_hash, product_key) WHERE active = 1;

CREATE TABLE IF NOT EXISTS bot_events (
  ts         INTEGER NOT NULL,
  user_hash  TEXT NOT NULL,
  intent     TEXT NOT NULL,
  solved     INTEGER NOT NULL CHECK (solved IN (0,1)),
  clicked    INTEGER NOT NULL DEFAULT 0 CHECK (clicked IN (0,1))
);
CREATE INDEX IF NOT EXISTS idx_be_ts ON bot_events (ts);                 -- dọn quá 90 ngày + đo theo ngày
CREATE INDEX IF NOT EXISTS idx_be_user_ts ON bot_events (user_hash, ts); -- chống lạm dụng 30/10 phút, 300/ngày

CREATE TABLE IF NOT EXISTS coupon_votes (
  coupon_id  TEXT NOT NULL,
  user_hash  TEXT NOT NULL,
  vote       TEXT NOT NULL CHECK (vote IN ('ok','chet')),
  ts         INTEGER NOT NULL,
  PRIMARY KEY (coupon_id, user_hash)     -- mỗi người một phiếu mỗi mã (upsert)
);
-- ẩn mã khi có >= 2 phiếu 'chet' trong 24 giờ
CREATE INDEX IF NOT EXISTS idx_cv_dead ON coupon_votes (coupon_id, vote, ts);
