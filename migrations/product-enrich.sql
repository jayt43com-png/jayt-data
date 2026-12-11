-- 11/12 M3 ĐỀ XUẤT (CHƯA CHẠY - chờ TĐH xin Chủ tịch duyệt đổi lược đồ):
-- Bảng riêng cho khâu làm giàu trang chi tiết (scripts/pdp-enrich.mjs, .github/workflows/pdp-enrich.yml).
-- Mỗi món một dòng, khóa = id món trên kệ (vd tiki:tiki.vn:62_7541713). payload = {specs, rating, sold, warranty, official, brand, gtin, nguon:{source, observed_at}, source_url}.
-- Không đụng gói lớn site_snapshot_current (CHECK id = 1). Đọc ở Worker: 1 dòng theo khóa chính khi mở trang chi tiết (?detail=).
-- Ngân sách: ghi <= 140 dòng/giờ (chỉ dòng đổi), đọc 1 dòng/lượt mở trang chi tiết.
CREATE TABLE IF NOT EXISTS product_enrich (
  item_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  observed_at TEXT NOT NULL
);
