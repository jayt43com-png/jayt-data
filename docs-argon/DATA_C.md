# DATA_C — KẾ HOẠCH GIAO VIỆC CHI TIẾT CHO CODEX, MÁY CHỦ & 5 QUYẾT ĐỊNH TRÌNH CHỦ TỊCH

- **Người lập:** ARGON — Giám đốc Sản phẩm & Dữ liệu
- **Ngày lập:** 07/11/2026
- **Nguyên tắc phân công:**
  - **Codex (Chạy trong Sandbox KHÔNG MẠNG):** Viết toàn bộ mã nguồn chuẩn hóa, bộ lọc chất lượng, bộ diff tiết kiệm D1, parser thông số, đóng gói dữ liệu Trang Chi Tiết (PDP), thuật toán cân bằng sàn và kiểm thử 100% bằng tệp dữ liệu mẫu cục bộ (`fixtures/` + SQLite/mock D1).
  - **Máy chủ / Tổng Điều Hành (Có mạng & khóa `.env.collector`):** Chạy migration D1, kiểm tra cổng đối tác, thả file CSV affiliate (nếu dùng), chạy `--dry-run` kiểm tra mạng thật rồi bật lịch `feed-jobs.ps1 -Execute` mỗi 4 giờ.

---

## 1. DANH SÁCH 10 MỤC CÔNG VIỆC CỤ THỂ GIAO CHO CODEX

> **RANH GIỚI CẤM CHUNG ÁP DỤNG CHO CẢ 10 MỤC CỦA CODEX:**
> 1. **KHÔNG dùng mạng:** Không gọi `fetch`/`curl` ra internet thực; mọi HTTP client phải nhận `fetchImpl` tiêm từ ngoài (dependency injection) để test offline bằng fixture.
> 2. **KHÔNG deploy / KHÔNG ghi D1 thật:** Không chạy `wrangler deploy`, không chạy `wrangler d1 execute --remote`, không chạy bất kỳ script nào kèm cờ `--execute` nối tới Cloudflare thật.
> 3. **KHÔNG đụng bí mật:** Không đọc, in, sao chép hay commit `.env.collector` hoặc biến môi trường chứa token.

---

### `CDX-01` — Mở rộng Schema D1 cho Trang Chi Tiết Giàu Dữ Liệu, Lịch Sử Giá & Covering Index
- **Mô tả:** Bổ sung migration SQL mới (marker `-- V2-49` trở đi) thêm bảng `price_observations` (lưu lịch sử biến động giá thật), cột `canonical_group_key`, `pdp_payload_json`, `specs_json`, `seller_json`, `content_hash` cho bảng sản phẩm/deal catalog, cùng bộ **Covering Index** chống quét toàn bảng để bảo vệ hạn mức < 3,5 triệu dòng đọc D1.
- **Tệp cần sửa/tạo:**
  - Sửa `jayt-data/schema.sql` (thêm phần `-- V2-49` ở cuối tệp, giữ nguyên phần cũ).
  - Tạo `studio/migrations/v2-49-pdp-and-indexes.sql` và `jayt-data/tests/schema-v2-49.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Nạp `schema.sql` vào SQLite in-memory (`node:sqlite` hoặc mock runner hiện có trong repo), chạy `EXPLAIN QUERY PLAN` cho 4 câu truy vấn chính (PDP theo `id`, kệ deal theo sàn, lọc coupon theo sàn, lịch sử giá theo `item_id`).
- **Tiêu chí xong (DoD):** 100% câu truy vấn đọc trang web dùng `SEARCH ... USING INDEX` hoặc `PRIMARY KEY` (0 câu `SCAN TABLE`); chạy lặp migration 2 lần không lỗi (`IF NOT EXISTS`).
- **Ranh giới:** Chỉ viết tệp `.sql` và test SQLite cục bộ; không gọi `wrangler d1` từ xa.

---

### `CDX-02` — Xây dựng Bộ Kiểm Định Affiliate Bắt Buộc & Chống Bịa (`affiliate-and-truth-guard`)
- **Mô tả:** Viết module kiểm tra cổng ra dùng chung cho mọi feed job: (1) Bắt buộc 100% bản ghi xuất bản có `aff_link` / `goPath` hợp lệ của JayT; (2) Chặn cứng các chiến dịch đang đánh dấu `PENDING_APPROVAL` trong cấu hình (mặc định chặn link Lazada qua AT 143 cho tới khi mở khóa, chỉ cho qua link LazAffiliate `262501305`); (3) Chặn mọi giá trị bịa (`rating = 0` giả, `stock = 0` khi nguồn `null`, giảm giá ảo khi `listingPrice <= salePrice`, hạn coupon kiểu năm `2042`).
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/lib/truth-and-affiliate-guard.mjs`.
  - Tạo `jayt-data/config/campaign-permissions.json` (khai báo rõ 5 quyền từng kênh: chiến dịch, API, link, ảnh, xuất bản theo đúng `QUY_CHUAN_NGUON_VA_AFFILIATE_JAYT43.md`).
  - Tạo `jayt-data/tests/truth-and-affiliate-guard.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Đưa 12 mẫu đầu vào cố tình gài lỗi (thiếu `aff_link`, link gốc trần chưa bọc, Lazada AT 143 chưa duyệt, giá giảm bằng giá gốc, sao rỗng, coupon năm 2042) và 4 mẫu chuẩn từ `mau-*.json`.
- **Tiêu chí xong (DoD):** Chặn chính xác 12/12 mẫu lỗi sang trạng thái `HELD` kèm mã lý do rõ ràng (`MISSING_AFF_LINK`, `CAMPAIGN_NOT_APPROVED`, `FAKE_DISCOUNT_STRIPPED`, `SUSPICIOUS_EXPIRY`...).
- **Ranh giới:** Không tự ghép chuỗi tracking đoán mò nếu thiếu mẫu link do sàn/AT cấp; không gọi mạng.

---

### `CDX-03` — Xây dựng Bộ So Khớp Hash Cục Bộ (`local-delta-sync`) Cắt 90% D1 Reads/Writes
- **Mô tả:** Tạo lớp trung gian lưu chữ ký SHA-256 của từng bản ghi (`id -> content_hash + last_price + last_observed_at`) ra tệp JSON cục bộ trên máy chủ (`state/hash-cache/<job-name>.json`). Khi job chạy: chỉ sinh lệnh SQL `UPSERT` cho bản ghi mới hoặc đổi nội dung, và **chỉ sinh lệnh ghi `price_observations` khi giá thực sự thay đổi** so với lần trước. Áp dụng ngay cho cả `coupon-shopee` (đang ghi đè 5.000 mã mỗi 4 giờ!).
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/lib/local-delta-sync.mjs`.
  - Sửa `jayt-data/scripts/coupon-job.mjs` và `jayt-data/scripts/deal-feed-job.mjs` để đi qua `local-delta-sync`.
  - Tạo `jayt-data/tests/local-delta-sync.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Mô phỏng 2 chu kỳ chạy liên tiếp với lô 1.000 coupon mẫu trong đó chỉ 25 mã đổi trạng thái và 975 mã giữ nguyên.
- **Tiêu chí xong (DoD):** Lượt chạy thứ 2 chỉ phát sinh đúng 25 câu lệnh ghi D1 và **0 câu lệnh `SELECT` dò bảng D1**; nếu chạy `--dry-run` thì không ghi đè tệp hash thật.
- **Ranh giới:** Chỉ thao tác tệp trong thư mục tạm khi test; không kết nối D1 remote.

---

### `CDX-04` — Phát triển Job Thu Thập Sản Phẩm Shopee Đa Nguồn (`deal-shopee` + Nạp CSV `tritran7`)
- **Mô tả:** Giải quyết khoảng trống số 1 (Shopee hiện 0 bằng chứng, mất giá, mất ảnh):
  1. Kéo sản phẩm từ AccessTrade Datafeed (`--domain shopee.vn`) theo danh mục trọng tâm (Công nghệ, Phụ kiện, Gia dụng, Sách, Đời sống) thay vì quét 33 shop lẻ như `shopee-shop-items` cũ đã hủy.
  2. Hỗ trợ đọc gộp thêm tệp CSV xuất từ Shopee Affiliate Portal (`state/inbox/shopee-affiliate/*.csv` nếu có) để bổ sung **điểm sao, lượt bán thực tế và link hoa hồng Xtra**.
  3. Hỗ trợ gắn mã giảm giá gợi ý theo link (`shopee-url-coupons` cho Top N sản phẩm ưu tiên).
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/scripts/shopee-product-job.mjs` và `jayt-data/lib/importers/shopee-csv-importer.mjs`.
  - Tạo fixture `jayt-data/fixtures/at-datafeed-shopee.sample.json`, `jayt-data/fixtures/shopee-affiliate-export.sample.csv` và `jayt-data/tests/shopee-product-job.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Chạy job với `mau-Shopee.json` kết hợp fixture AT Datafeed + fixture CSV Shopee Affiliate.
- **Tiêu chí xong (DoD):** Biến mục Shopee rỗng (`observedPrice: null`) thành bản ghi đầy đủ giá, ảnh hợp lệ, `aff_link`, phân loại nguồn giá; khi không có sao từ AT feed thì để `marketplaceEvidence: null` chuẩn xác (không bịa sao), khi có dòng khớp từ CSV thì nạp đúng sao + lượt bán.
- **Ranh giới:** Cấm tuyệt đối viết code cào `shopee.vn` trực tiếp; không gọi mạng.

---

### `CDX-05` — Phát triển Job Thu Thập TikTok Shop (`deal-tiktokshop`)
- **Mô tả:** Đưa nguồn `tiktokshop_product_feeds` (Campaign UID `6648523843406889655` đã hoạt động trả 200) vào pipeline chuẩn hóa tự động. Ánh xạ chính xác: tên, giá/khoảng giá, tên shop, **lượt đã bán (`productSold`)**, ảnh, danh mục, `aff_link`; giữ nguyên `commission.rate` thô ở trường quản trị nội bộ (không hiển thị lộn xộn cho khách).
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/scripts/tiktokshop-feed-job.mjs`.
  - Tạo fixture `jayt-data/fixtures/tiktokshop-product-feeds.sample.json` (dựa trên cấu trúc thực đã ghi nhận ngày 11/10 & 21/10 và `mau-TikTok_Shop.json`).
  - Tạo `jayt-data/tests/tiktokshop-feed-job.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Chạy parser và validator trên 15 bản ghi mẫu TikTok Shop (có đơn giá cố định, khoảng giá biến thể, món thiếu link, món có `sold_count`).
- **Tiêu chí xong (DoD):** Chuẩn hóa đúng `marketplaceEvidence.productSold`, gắn đúng `priceScope`, chặn các bản ghi chưa có `aff_link` xuất bản được.
- **Ranh giới:** Không gửi bất kỳ request mạng nào; tuyệt đối không sinh script tự động ping/hỏi hỗ trợ AccessTrade.

---

### `CDX-06` — Phát triển Job Lazada Kép (`deal-lazada`: LazAffiliate CSV + AccessTrade Datafeed có Khóa An Toàn)
- **Mô tả:** Xây dựng bộ thu nạp Lazada từ 2 đầu vào: (1) File CSV/Feed từ tài khoản **LazAffiliate trực tiếp (`262501305`)** — cho phép xuất bản ngay khi link hợp lệ; (2) AccessTrade Datafeed `lazada.vn` — tích hợp sẵn nhưng mặc định khóa xuất bản (`HELD: AT_CAMPAIGN_143_PENDING`) cho đến khi cờ cấu hình `lazada_at_approved = true`. Đồng thời tự động hết hạn các khối `sourceWalletOffers` đã quá hạn `reviewUntil` (như trong `mau-Lazada.json`).
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/scripts/lazada-feed-job.mjs`.
  - Tạo `jayt-data/tests/lazada-feed-job.test.mjs` + bộ fixture dựa trên `mau-Lazada.json`.
- **Cách thử bằng dữ liệu mẫu:** Chạy thử với `mau-Lazada.json` tại mốc thời gian giả lập `2026-11-07` (quá hạn `reviewUntil: 2026-10-22` và ưu đãi hết hạn `31/10`).
- **Tiêu chí xong (DoD):** Ưu đãi ví hết hạn `31/10` tự động ẩn/chuyển trạng thái hết hạn (không treo thông tin cũ lên PDP tháng 11); khóa an toàn chiến dịch 143 hoạt động đúng 100% khi bật/tắt cờ.
- **Ranh giới:** Không cào trang Lazada (tránh CAPTCHA); không gọi mạng.

---

### `CDX-07` — Sửa Lỗi `DEAL_SELECTED_ROWS_BELOW_HALF` của CellphoneS & Viết Bộ Bóc Tách Thông Số (`spec-parser`)
- **Mô tả:**
  1. Khắc phục lỗi làm `deal-cellphones` chết `exit=1` (lúc 15:45 và 19:45 ngày 06/11 trong `FEED_JOBS_log_cuoi.txt`): tách riêng ngưỡng kiểm tra "lỗi gãy nguồn feed" (`< 10%` dòng đọc được cấu trúc) với "tỷ lệ món đang giảm giá sâu". Món không giảm giá vẫn được cập nhật giá tham khảo cho PDP thay vì đánh sập cả mẻ thành 0 bản ghi!
  2. Viết `spec-parser.mjs` bóc tách thông số kỹ thuật xác định (Deterministic Regex, không đoán mò) từ tên & mô tả sản phẩm công nghệ/phụ kiện/gia dụng: Công suất (`20W`, `65W`, `100W`), Công nghệ (`GaN`, `PD`, `QC`, `MagSafe`), Cổng (`1C1A`, `Type-C`, `Lightning`), Dung lượng (`256GB`, `10000mAh`), Phích cắm (`EU`, `US`), Mã model (`A2147`, `55533`).
- **Tệp cần sửa/tạo:**
  - Sửa `jayt-data/scripts/deal-feed-job.mjs`.
  - Tạo `jayt-data/lib/spec-parser.mjs` và `jayt-data/tests/spec-parser-and-cellphones.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Đưa lô 1.000 dòng mẫu CellphoneS chỉ có 320 dòng giảm giá (dưới 50%) + 30 tên sản phẩm Anker/Ugreen/Apple/Samsung/Điện Quang thực tế.
- **Tiêu chí xong (DoD):** Lô 320 dòng giảm giá xuất bản thành công `status: PUBLISHED` (không bị `HELD` oan); `spec-parser` trích đúng 100% thông số có mặt trong chuỗi gốc và **trả rỗng tuyệt đối (0 bịa)** khi chuỗi không ghi thông số.
- **Ranh giới:** Không suy diễn thông số ngoài văn bản nguồn; không gọi mạng.

---

### `CDX-08` — Nâng Cấp Làm Giàu PDP Tiki, Sách & Đối Tác F&B (`enrich-tiki-pdp` + `coupon-partners`)
- **Mô tả:**
  1. Mở rộng parser Tiki API (`tiki.vn/api/v2/products/<id>?spid=<spid>`) và importer `tiki.vn.csv` để lấy trọn vẹn **thông số kỹ thuật (`specifications`), tác giả, NXB, năm XB, số trang, loại bìa, tên nhà bán (`current_seller`), bộ ảnh phụ, mô tả ngắn** đưa vào PDP (với hạn mức gọi tối đa `limit = 50` món/chu kỳ).
  2. Tạo job `partner-offers-job.mjs` thu nhận ưu đãi/coupon của **Highlands Coffee, The Coffee House, NXB Kim Đồng, Samsung Student, Vexere** từ AccessTrade Coupon/Offers API về đúng loại hình `Quán/Địa điểm` và `Sách`.
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/scripts/enrich-tiki-pdp.mjs` và `jayt-data/scripts/partner-offers-job.mjs`.
  - Tạo fixture phản hồi đầy đủ của Tiki API v2 (1 cuốn sách + 1 thiết bị điện tử) và fixture coupon Highlands/TCH/Kim Đồng; tạo `jayt-data/tests/enrich-tiki-and-partners.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Chạy làm giàu trên `mau-Tiki.json` + fixture API Tiki và lô ưu đãi Highlands/Kim Đồng.
- **Tiêu chí xong (DoD):** Bản ghi sách có đủ Tác giả, NXB, Số trang, Bìa, Nhà bán, Ảnh hợp lệ; bản ghi Highlands/TCH hiển thị đúng điều kiện áp dụng quán, giờ áp dụng và link affiliate.
- **Ranh giới:** Chỉ đọc qua interface HTTP giả lập; không gọi API thật trong sandbox.

---

### `CDX-09` — Bộ Gom Nhóm Đa Sàn (`canonical-matcher`), Đóng Gói `pdp_payload_json` & Cân Bằng Sàn
- **Mô tả:**
  1. Gom các thẻ cùng một sản phẩm thật (theo ISBN sách, hoặc cặp `Thương hiệu + Mã Model / Công suất chuẩn`, ví dụ củ sạc Anker/Ugreen/Baseus, sách Kim Đồng) thành bảng **"So sánh giá & ưu đãi giữa các sàn"** ngay trong `pdp_payload_json` — tự động nối các mục thương hiệu rời (Anker, Ugreen, Điện Quang) về gian hàng có affiliate trên Shopee/Lazada/Tiki/CellphoneS/TikTok.
  2. Viết hàm xếp kệ cân bằng sàn (`fairPlatformInterleave`) theo hạn ngạch mục tiêu (**Shopee 30%, TikTok Shop 20%, Lazada 20%, Tiki 15%, CellphoneS & Đối tác 15%**) và xếp thứ tự nơi mua theo **lợi ích thực của khách** (giá thực thấp hơn, đủ chứng cứ, còn mã).
- **Tệp cần sửa/tạo:**
  - Tạo `jayt-data/lib/canonical-matcher.mjs`, `jayt-data/lib/pdp-packager.mjs`, `jayt-data/lib/fair-ranking.mjs`.
  - Tạo `jayt-data/tests/fair-ranking-and-pdp-packager.test.mjs`.
- **Cách thử bằng dữ liệu mẫu:** Đưa tập hỗn hợp 105 mục hiện tại (44 Tiki, 24 Shopee đã bổ sung giá từ `CDX-04`, 11 Lazada, 10 TikTok Shop, 16 CellphoneS/F&B).
- **Tiêu chí xong (DoD):** Trang đầu 20 sản phẩm có mặt tối thiểu 4 sàn khác nhau (Tiki không vượt quá 25% trang đầu khi các sàn khác có hàng hợp lệ); mỗi `pdp_payload_json` tự chứa đủ dữ liệu để Worker đọc 1 dòng D1 duy nhất là vẽ xong toàn bộ Trang Chi Tiết.
- **Ranh giới:** Không ghép chung 2 biến thể khác dung lượng/khác phích cắm/khác ấn bản vào một đường lịch sử giá!

---

### `CDX-10` — Giao Diện Trang Chi Tiết (PDP) Đa Loại Hình, Trung Thực Tuyệt Đối & Cập Nhật `feed-jobs.ps1`
- **Mô tả:**
  1. Nâng cấp giao diện Trang Chi Tiết (HTML/JS/Worker template của web JayT) hiển thị trọn vẹn các khối mới: **Thư viện ảnh (lazy-load + fallback khung chữ sạch), Giá & Bằng chứng giảm giá, Biểu đồ lịch sử giá (chỉ bật khi ≥ 2 điểm thật), Bảng so sánh nơi mua đa sàn, Thông số kỹ thuật / Thông tin Sách / Thể lệ Quán, Hộp mã giảm giá gợi ý & Ưu đãi ví còn hạn, Checklist tự kiểm `editorialGuide`, và dòng công bố minh bạch hoa hồng affiliate**.
  2. Ẩn sạch sẽ mọi khối `MISSING`/`NOT_APPLICABLE` theo đúng Bảng Mục 4 của `DATA_A.md` (dùng badge chữ thay logo sàn chưa xin phép).
  3. Cập nhật kịch bản điều phối `feed-jobs.ps1` (thêm cờ bật/tắt từng job mới an toàn, truyền `--dry-run` mặc định, bảo toàn Mutex và ghi log chuẩn).
- **Tệp cần sửa/tạo:**
  - Sửa các tệp template/component render PDP & danh sách trên repo web JayT + cập nhật bản mới cho `feed-jobs.ps1`.
  - Tạo `tests/pdp-rendering-truthfulness.test.mjs` kiểm tra HTML xuất ra với cả 4 mẫu (`Shopee`, `TikTok Shop`, `Lazada`, `Tiki`) + 1 mẫu Quán + 1 mẫu Sách.
- **Cách thử bằng dữ liệu mẫu:** Render HTML tĩnh cho 6 mẫu đại diện rồi quét assert tự động: kiểm tra 100% link ra ngoài đi qua `/go/...` hoặc `aff_link`, 0 chuỗi `"null"`/`"undefined"`/`"NaN"`, 0 logo trái phép, 0 nhãn `"Giá thấp nhất"` khi mới có 1 điểm giá.
- **Tiêu chí xong (DoD):** Tất cả bài test render xanh 100%; `feed-jobs.ps1` hợp lệ cú pháp và mặc định chạy `--dry-run`.
- **Ranh giới:** Không chạy `feed-jobs.ps1 -Execute`, không deploy web.

---

## 2. THỨ TỰ THỰC HIỆN & SƠ ĐỒ PHỤ THUỘC (3 ĐỢT / WAVES)

```
ĐỢT 1 — NỀN TẢNG & AN TOÀN (Làm trước, độc lập nhau):
  ├── CDX-01 (Schema D1 + Bảng Lịch sử giá + Covering Index)
  ├── CDX-02 (Bộ chặn Affiliate & Chống bịa dữ liệu)
  └── CDX-03 (Local Hash Diff cắt 90% D1 Reads/Writes)
           │
           ▼
ĐỢT 2 — THU THẬP ĐA SÀN & LÀM GIÀU (Chạy song song sau Đợt 1):
  ├── CDX-04 (Job Shopee Datafeed + CSV tritran7 + Coupon-by-URL)  <-- ƯU TIÊN SỐ 1
  ├── CDX-05 (Job TikTok Shop Product Feeds)                       <-- ƯU TIÊN SỐ 2
  ├── CDX-06 (Job Lazada Kép + Hết hạn tự động Wallet Offers)      <-- ƯU TIÊN SỐ 3
  ├── CDX-07 (Sửa lỗi HELD CellphoneS + Bộ bóc tách Thông số)
  └── CDX-08 (Làm giàu PDP Tiki Sách/Điện tử + Quán Highlands/TCH/Kim Đồng)
           │
           ▼
ĐỢT 3 — HỢP NHẤT CATALOG, CÂN BẰNG SÀN & TRANG CHI TIẾT (Sau Đợt 2):
  ├── CDX-09 (Gom nhóm Đa sàn Canonical + Đóng gói pdp_payload_json + Cân bằng sàn)
  └── CDX-10 (Render UI Trang Chi Tiết chống bịa + Hoàn thiện feed-jobs.ps1)
```

---

## 3. VIỆC CHỈ MÁY CHỦ / TỔNG ĐIỀU HÀNH LÀM ĐƯỢC (NGOÀI SANDBOX)

Sau khi Codex bàn giao mã đã pass toàn bộ test offline, Tổng Điều Hành / Máy chủ thực hiện theo đúng thứ tự 6 bước an toàn (Mục 5 `QUY_CHUAN`):

1. **Kiểm tra Cổng Đối Tác (Chỉ đọc trên trình duyệt đã đăng nhập):**
   - Mở AccessTrade Portal (`pub2.accesstrade.vn`): kiểm tra trạng thái mới nhất ngày 07/11 của **Lazada (143)**, **Shopee Smartlink (128 — chế độ giao diện cũ)**, **Product Feeds (`tool/product-feeds`)** xem có những domain nào đang mở tải CSV/API, và đọc điều khoản quyền hiển thị ảnh của Shopee / CellphoneS / TikTok Shop / Highlands / The Coffee House / Kim Đồng.
   - Tải thử 1 bản CSV Top Sản Phẩm từ **Shopee Affiliate Portal (`tritran7`)** và **LazAffiliate Portal (`262501305`)** bỏ vào thư mục `state/inbox/` trên máy chủ.
2. **Áp Schema D1 mới (`V2-49`):**
   - Chạy `feed-jobs.ps1 -ApplySchema` trên máy chủ để tạo bảng lịch sử giá và các Covering Index trên Cloudflare D1 `jayt-data`.
3. **Thu thử Chế độ Chỉ Đọc (`--dry-run`):**
   - Chạy từng job mới (`deal-shopee`, `deal-tiktokshop`, `deal-lazada`, `enrich-tiki-pdp`, `partner-offers`) với `--dry-run` trên máy chủ có mạng thật; kiểm tra số bản ghi đạt / `HELD` và lưu mẫu phản hồi đã khử token.
4. **Kiểm Link Thực Tế (Theo phép Chủ tịch duyệt 02/11):**
   - Bấm kiểm tra tối đa **3 link mỗi sàn** (Shopee, TikTok Shop, Lazada, Tiki, CellphoneS, Highlands/Kim Đồng) xem có nhảy đúng tới trang đích kèm tham số affiliate của JayT hay không (**tuyệt đối không đặt hàng**).
5. **Bật Lịch Tự Động 4 Giờ & Giám Sát Ngân Sách D1:**
   - Mở khóa `-Execute` từng sàn theo thứ tự ưu tiên sau khi Chủ tịch duyệt; theo dõi `FEED_JOBS.log` và bảng thống kê `d1-inventory.ps1` sau 24 giờ đầu tiên để xác nhận tổng `rows_read` nằm gọn dưới 1 triệu dòng/ngày.

---

## 4. NĂM (05) CÂU HỎI CẦN CHỦ TỊCH QUYẾT ĐỊNH NGAY

Để không vướng luật mục 3.6 & 4.1 (`"Bật tạo deep link qua API, đăng ký chiến dịch, nộp form, gửi thư cần Chủ tịch duyệt"`), ARGON kính trình Chủ tịch chốt 5 quyết định ngắn gọn sau:

1. **Duyệt bật tạo Deep Link / Smartlink tự động qua API cho Shopee (128) và TikTok Shop (748) trên máy chủ?**
   - *Hiện trạng:* Cả hai chiến dịch đã ghi **"Tạo link ngay"** trên cổng AccessTrade, nhưng Luật Affiliate mục 3.6 yêu cầu Chủ tịch duyệt trước khi cho máy chủ gọi tạo deep link tự động hàng loạt cho các món trong feed.
   - *Kiến nghị của ARGON:* **DUYỆT BẬT** (kèm kiểm thử 3 link/sàn trước khi lên web).

2. **Phương án xử lý Lazada trong thời gian chờ AccessTrade xét duyệt chiến dịch 143?**
   - *Hiện trạng:* Đơn Lazada trên AT nộp từ 21/10 vẫn ghi chờ xét thủ công; trong khi tài khoản **LazAffiliate trực tiếp (Member `262501305`)** đã hoạt động và xuất được Product Feed/link riêng.
   - *Kiến nghị của ARGON:* **Dùng ngay link & CSV từ LazAffiliate trực tiếp (`262501305`)** để Lazada có hàng và có hoa hồng ngay tuần này; đồng thời khóa tự động link Lazada của AT cho tới khi cổng 143 báo *Approved*.

3. **Duyệt gửi lại đơn xin Shopee Affiliate OpenAPI đúng địa chỉ/form chính thức cho tài khoản `tritran7`?**
   - *Hiện trạng:* Thư xin OpenAPI ngày 20/10 bị trả lại (`bounce 550 5.1.1` do sai hộp thư nhận). Có OpenAPI của `tritran7` sẽ lấy tự động được **điểm sao + lượt bán + hoa hồng Xtra cao gấp 1,5–2 lần qua trung gian**. Trong lúc chờ duyệt, cho phép vận hành tải CSV từ portal `tritran7` 2 lần/tuần vào thư mục `state/inbox/`?
   - *Kiến nghị của ARGON:* **DUYỆT cả hai** (nộp form OpenAPI trên portal `affiliate.shopee.vn` thay vì gửi email bị bounce + dùng CSV bán tự động ngay lập tức).

4. **Quyết định xử lý các mục mang tên chuỗi chưa có Affiliate (Thế Giới Di Động, Điện Máy Xanh) và các hãng rời (Anker, Ugreen, Baseus, Điện Quang)?**
   - *Hiện trạng:* Để mục riêng trỏ sang web hãng không có affiliate sẽ vi phạm **Chỉ thị 16 (100% link phải tạo hoa hồng cho JayT)**.
   - *Kiến nghị của ARGON:* **Gộp toàn bộ Anker, Ugreen, Baseus, Điện Quang thành trang sản phẩm đa sàn trỏ về Gian hàng Chính hãng (Mall) trên Shopee / Lazada / Tiki / CellphoneS / TikTok Shop**; tạm **ẩn nút mua trực tiếp sang TGDD/ĐMX** cho tới khi đăng ký được chiến dịch affiliate có hoa hồng thật.

5. **Phạm vi sử dụng ảnh sản phẩm của Shopee, Lazada, TikTok Shop, CellphoneS khi chưa có thư xác nhận riêng như Tiki?**
   - *Hiện trạng:* Mới có Tiki trả lời thư cho toàn quyền dùng ảnh (23/10). Các sàn khác trả URL ảnh trong AccessTrade Product Feed thương mại nhưng chưa có thư xác nhận riêng; logo sàn chưa có giấy phép.
   - *Kiến nghị của ARGON:* **Tiếp tục dùng tên chữ (không dùng logo sàn)**; cho phép hiển thị ảnh sản phẩm **chỉ đối với những SKU nằm trong Product Feed chính thức do AccessTrade/Sàn cấp cho Publisher để quảng bá đúng link affiliate của món đó** (không tự cào ảnh ngoài feed), đồng thời Tổng Điều Hành rà lại mục Điều khoản hiển thị ảnh trong từng chiến dịch trên cổng AT trước khi bấm publish.
