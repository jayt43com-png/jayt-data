-- 11/12: Chủ tịch đã duyệt; TĐH đã tạo bảng trên D1 lúc 12:25. Tệp này ghi lại đúng câu đã chạy (IF NOT EXISTS: chạy lại vô hại).
-- Một bảng chung khóa-giá trị, tách khỏi gói lớn site_snapshot_current (luật 22). Quy ước khóa: GIAO_VIEC_M_1112.md mục "BẢNG D1 jayt_kv".
--   pdp:<item_id>  chi tiết sản phẩm, ghi bởi jayt-data scripts/pdp-enrich.mjs (M3); Worker đọc 1 dòng ở /studio-api/snapshot?detail=.
CREATE TABLE IF NOT EXISTS jayt_kv (key TEXT PRIMARY KEY, payload TEXT NOT NULL, generated_at TEXT NOT NULL, source TEXT, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
