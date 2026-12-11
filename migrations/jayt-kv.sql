-- 11/12 ĐỀ XUẤT (CHƯA CHẠY - TĐH đang xin Chủ tịch duyệt đổi lược đồ; chỉ chạy khi TĐH báo chữ duyệt):
-- MỘT bảng chung dạng khóa-giá trị cho dữ liệu tách khỏi gói lớn site_snapshot_current (CHECK id = 1), luật 22.
-- Khóa theo tiền tố:
--   pdp:<id món>      chi tiết sản phẩm (scripts/pdp-enrich.mjs, M3): specs, rating, sold, warranty, official, brand, gtin, nguon{source, observed_at}
--   deal:<sàn>        deal theo sàn (M1, dự kiến)
--   ma:<sàn>          kệ mã theo sàn (M2, dự kiến)
-- Worker đọc đúng 1 dòng theo khóa chính (vd ?detail=<id> đọc 'pdp:<id>'), không quét bảng.
-- Ngân sách: pdp ghi <= 140 dòng/giờ (chỉ dòng đổi), đọc 1 dòng mỗi lần mở trang chi tiết.
CREATE TABLE IF NOT EXISTS jayt_kv (
  key TEXT PRIMARY KEY,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  generated_at TEXT NOT NULL
);
