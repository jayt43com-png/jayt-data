-- B1: Lược đồ bảng coupon_seen cho SQLite / Cloudflare D1
-- Gộp trùng theo (platform, coupon_id, value_vnd); missed_runs >= 2 đánh dấu mã hết.

CREATE TABLE IF NOT EXISTS coupon_seen (
  platform     TEXT NOT NULL,
  coupon_id    TEXT NOT NULL,
  value_vnd    INTEGER NOT NULL CHECK (value_vnd >= 0),
  first_seen   TEXT NOT NULL,
  last_seen    TEXT NOT NULL,
  seen_count   INTEGER NOT NULL DEFAULT 1 CHECK (seen_count >= 1),
  missed_runs  INTEGER NOT NULL DEFAULT 0 CHECK (missed_runs >= 0),
  PRIMARY KEY (platform, coupon_id, value_vnd)
);

-- Lọc mã còn sống / mã hết (missed_runs >= 2) và quét cập nhật theo từng sàn mỗi lượt thu (:20)
CREATE INDEX IF NOT EXISTS idx_coupon_seen_platform_missed
  ON coupon_seen (platform, missed_runs, last_seen);

-- Truy vấn mã mới phát hiện theo sàn để tính độ mới và thống kê
CREATE INDEX IF NOT EXISTS idx_coupon_seen_platform_first_seen
  ON coupon_seen (platform, first_seen DESC);

-- Hỗ trợ dọn bản ghi cũ và đối chiếu mã theo thời điểm thấy gần nhất
CREATE INDEX IF NOT EXISTS idx_coupon_seen_last_seen
  ON coupon_seen (last_seen);

-- Quy ước cập nhật mỗi lượt thu mã (:20):
-- 1) Mã có trong nguồn:
--    INSERT INTO coupon_seen (platform, coupon_id, value_vnd, first_seen, last_seen, seen_count, missed_runs)
--    VALUES (?, ?, ?, ?, ?, 1, 0)
--    ON CONFLICT (platform, coupon_id, value_vnd) DO UPDATE SET
--      last_seen = excluded.last_seen,
--      seen_count = coupon_seen.seen_count + 1,
--      missed_runs = 0;
-- 2) Mã không còn trong nguồn của lượt đó:
--    UPDATE coupon_seen
--    SET missed_runs = missed_runs + 1
--    WHERE platform = ? AND last_seen < ? AND missed_runs < 2;
-- 3) Mã có missed_runs >= 2 được xem là đã hết.
