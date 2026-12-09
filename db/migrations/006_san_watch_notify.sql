-- Migration 006: Bảng đăng ký nhắc M6 (Săn live) + F6 (Săn ăn uống)
-- Ẩn danh tuyệt đối: dùng mã thiết bị ngẫu nhiên (device_id), không lưu email, số điện thoại, họ tên hay username.
--
-- ƯỚC TÍNH DÒNG D1 MỖI NGÀY (gói Cloudflare D1 miễn phí: 5.000.000 đọc/ngày, 100.000 ghi/ngày; mục tiêu JayT < 20.000 ghi/ngày):
--   * Cron 1 phút/lần = 1.440 lượt/ngày. Nếu không có phiên đạt cổng -> dừng sau 1 truy vấn (0 ghi).
--   * 100 khách bật nhắc (200 watch): ~36.000 dòng đọc/ngày (0,7%), ~750 dòng ghi/ngày (0,75%).
--   * 1.000 khách bật nhắc (2.000 watch): ~90.000 dòng đọc/ngày (1,8%), ~5.500 dòng ghi/ngày (5,5%).
--   * 5.000 khách bật nhắc (10.000 watch): ~300.000 dòng đọc/ngày (6%), ~22.000 dòng ghi/ngày (nếu cần dưới 20.000 thì bỏ cập nhật last_notified_at cho price_target -> còn ~16.000 ghi/ngày).
--   * Dọn định kỳ: xóa san_notify_log quá 14 ngày và san_tg_bind_token đã hết hạn để giữ bảng gọn.

CREATE TABLE IF NOT EXISTS san_watch (
  watch_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  muc TEXT NOT NULL CHECK (muc IN ('live', 'an')),
  watch_type TEXT NOT NULL CHECK (watch_type IN ('pre_start', 'price_target')),
  item_id TEXT NOT NULL,
  target_price INTEGER,
  lead_minutes INTEGER NOT NULL DEFAULT 10,
  channel TEXT NOT NULL CHECK (channel IN ('webpush', 'telegram')),
  unsub_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'sent', 'unsubscribed')),
  last_notified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_san_watch_active_item
  ON san_watch (status, item_id, channel);

CREATE INDEX IF NOT EXISTS idx_san_watch_device
  ON san_watch (device_id, status);

CREATE TABLE IF NOT EXISTS san_push_sub (
  sub_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'gone', 'unsubscribed')),
  fail_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_san_push_sub_device
  ON san_push_sub (device_id, status);

CREATE TABLE IF NOT EXISTS san_tg_link (
  device_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  unsub_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'unsubscribed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_san_tg_link_chat
  ON san_tg_link (chat_id, status);

CREATE TABLE IF NOT EXISTS san_tg_bind_token (
  bind_token TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_san_tg_bind_expires
  ON san_tg_bind_token (expires_at);

CREATE TABLE IF NOT EXISTS san_notify_log (
  log_id TEXT PRIMARY KEY,
  watch_id TEXT NOT NULL,
  recipient_key TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('webpush', 'telegram')),
  muc TEXT NOT NULL CHECK (muc IN ('live', 'an')),
  item_id TEXT NOT NULL,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('pre_start', 'price_target')),
  dedup_key TEXT NOT NULL,
  vn_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  http_status INTEGER,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (watch_id, dedup_key)
);

CREATE INDEX IF NOT EXISTS idx_san_notify_log_daily
  ON san_notify_log (recipient_key, vn_date, status);

CREATE INDEX IF NOT EXISTS idx_san_notify_log_health
  ON san_notify_log (channel, created_at, status);

CREATE TABLE IF NOT EXISTS san_channel_state (
  channel TEXT PRIMARY KEY CHECK (channel IN ('webpush', 'telegram')),
  paused INTEGER NOT NULL DEFAULT 0,
  error_rate REAL NOT NULL DEFAULT 0,
  sample_size INTEGER NOT NULL DEFAULT 0,
  paused_at INTEGER,
  reason TEXT,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO san_channel_state (channel, paused, error_rate, sample_size, updated_at)
VALUES
  ('webpush', 0, 0, 0, 0),
  ('telegram', 0, 0, 0, 0);
