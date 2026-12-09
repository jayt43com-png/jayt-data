-- Bảng D1 cho M6 Canh hộ (ẩn danh theo mã thiết bị ngẫu nhiên, không lưu PII)
-- Chú ý: Bước nhắc Web Push / Telegram đọc các dòng WHERE status = 'hit' AND notified_at IS NULL

CREATE TABLE IF NOT EXISTS san_watch (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('shopee', 'lazada', 'tiktok')),
  item_key TEXT NOT NULL,
  source_url TEXT NOT NULL,
  item_title TEXT,
  target_price INTEGER NOT NULL CHECK (target_price > 0),
  status TEXT NOT NULL DEFAULT 'watching' CHECK (status IN ('watching', 'hit', 'notified', 'expired')),
  matched_price INTEGER,
  matched_session_id TEXT,
  matched_price_id TEXT,
  matched_url TEXT,
  matched_at TEXT,
  notified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Chỉ mục cho job M6 quét mục canh đang chờ theo khóa món và hạn
CREATE INDEX IF NOT EXISTS idx_san_watch_status_key_expires
  ON san_watch (status, item_key, expires_at);

-- Chỉ mục cho API Worker đếm hạn mức và liệt kê mục canh theo thiết bị
CREATE INDEX IF NOT EXISTS idx_san_watch_device_status_updated
  ON san_watch (device_id, status, updated_at DESC);

-- Chỉ mục cho bước nhắc Web Push / Telegram đọc các mục đã chạm giá nhưng chưa gửi nhắc
CREATE INDEX IF NOT EXISTS idx_san_watch_hit_notify
  ON san_watch (status, notified_at, matched_at);

-- Đảm bảo mỗi thiết bị chỉ có tối đa 1 mục canh đang chờ cho cùng một món (hỗ trợ upsert gọn)
CREATE UNIQUE INDEX IF NOT EXISTS idx_san_watch_unique_device_item_watching
  ON san_watch (device_id, item_key)
  WHERE status = 'watching';
