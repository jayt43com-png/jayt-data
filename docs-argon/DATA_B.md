# DATA_B — KIẾN TRÚC THU THẬP DỮ LIỆU ĐA SÀN HIỆU QUẢ NHẤT & BẢO VỆ NGÂN SÁCH D1

- **Người lập:** ARGON — Giám đốc Sản phẩm & Dữ liệu
- **Ngày lập:** 07/11/2026
- **Mục tiêu thiết kế:** Đưa đủ dữ liệu Trang Chi Tiết (PDP) và cân bằng kệ hàng cho **Shopee, TikTok Shop, Lazada, Tiki, CellphoneS, F&B & Sách** trên lịch `feed-jobs.ps1` (mỗi 4 giờ = 6 chu kỳ/ngày), tuân thủ 100% luật Affiliate & Chống bịa, giữ tổng đọc D1 **< 2,0 triệu dòng/ngày** (dưới xa ngưỡng trần ~3,5 triệu dòng).

---

## 1. NGUYÊN TẮC KIẾN TRÚC CỐT LÕI: "THU TRÊN MÁY CHỦ — DIFF CỤC BỘ — GHI DELTA VÀO D1"

Bài học xương máu từ việc phải tắt `shopee-shop-items` ngày 02/11 (quét 33 shop tốn 100 lệnh gọi nguồn và đốt sạch D1 reads mà 0 món lên web) cho thấy: **Tuyệt đối không dùng D1 làm nơi lọc thô hay so khớp toàn bảng mỗi 4 giờ.**

```
[Nguồn AT / Sàn API / CSV]
        │ (Máy chủ chạy feed-jobs.ps1 mỗi 4 giờ — CÓ MẠNG)
        ▼
[Tầng 1: Collector & Normalizer (Node.js .mjs)]
  - Chuẩn hóa về Schema Catalog thống nhất + Kiểm cổng Affiliate (100% có aff_link)
  - Chấm điểm chất lượng & Gắn cờ HELD nếu thiếu bằng chứng bắt buộc
        │
        ▼
[Tầng 2: Local State Diff Engine (state/hash-cache/*.json trên ổ cứng máy chủ)]
  - Tính SHA-256 (price + listingPrice + status + rating + sold + affUrl)
  - Loại bỏ 85%–95% dòng KHÔNG ĐỔI so với chu kỳ 4 giờ trước (0 tốn D1 Read/Write!)
        │ (Chỉ đẩy 5%–15% dòng MỚI / ĐỔI GIÁ / HẾT HẠN)
        ▼
[Tầng 3: Cloudflare D1 (jayt-data) + Bảng price_observations]
  - Upsert theo lô (batch SQL) vào products_catalog, deals_live, coupons_live
  - Chỉ chèn dòng mới vào price_history khi giá thực sự thay đổi!
        │
        ▼
[Tầng 4: Trang Chi Tiết (PDP) & Kệ Cân Bằng Sàn (Worker Cache 15–30 phút)]
```

---

## 2. DANH MỤC CÁC FEED JOB MỚI & NÂNG CẤP TRONG `feed-jobs.ps1`

### 2.1. Bảng thiết kế tổng thể các Feed Job

| Thứ tự doanh thu | Tên Job | Nguồn dữ liệu hợp lệ | Tần suất chạy | Trường thu thập chính | Kiểm tra chất lượng & Luật `HELD` |
|---:|---|---|---|---|---|
| **P1** | `deal-shopee` *(MỚI)* | AT `/v1/datafeeds?domain=shopee.vn` + Nạp bổ sung file CSV Top Offer từ Shopee Affiliate (`tritran7` thả vào `state/inbox/shopee-affiliate/*.csv`) | Mỗi **4 giờ** (xoay vòng nhóm ngành Công nghệ, Gia dụng, Sách, Thời trang) | `id`, `name`, `price` (niêm yết), `discount` (giá bán), `url`, `aff_link` (hoặc bọc Smartlink 128), `image`, `category`, `desc`, `rating`/`sold` (từ CSV `tritran7` nếu khớp `item_id`) | `HELD` nếu: thiếu `aff_link` hợp lệ, `discount <= 0`, thiếu `name`, hoặc URL không trỏ đúng `shopee.vn`. Nếu `price <= discount`: vẫn nhận sản phẩm vào catalog (`priceScope = OBSERVED_NO_DISCOUNT`), không gắn nhãn giảm giá. |
| **P1** | `coupon-shopee` *(ĐANG CHẠY — TỐI ƯU)* | AT `/v1/offers_informations/coupon` (Shopee) | Mỗi **4 giờ** | ~5.000 mã: `code`, `aff_link`, `min_spend`, `max_cap`, `start_at`, `end_at`, `banners/shop_list`, ngành áp dụng | Giữ luật `HELD` hiện tại (mã hết hạn, hạn ảo kiểu năm `2042` đánh cờ `SUSPICIOUS_EXPIRY`, thiếu link bọc). **Tối ưu mới:** diff hash cục bộ để không ghi đè 5.000 dòng y hệt mỗi 4 giờ. |
| **P1.5** | `shopee-url-coupons` *(MỚI)* | AT `/v1/offers_informations/coupon?URL=<encoded>` | Mỗi **8 giờ** (chỉ chạy cho Top 100 SKU Shopee/Tiki có lượt xem/click cao nhất) | Danh sách mã giảm giá gợi ý áp dụng riêng cho đúng URL sản phẩm trên PDP | Ghi rõ `kind = SUGGESTED_BY_URL_UNVERIFIED_VARIANT`. Quá 12h không làm mới thì ẩn khỏi PDP. |
| **P2** | `deal-tiktokshop` *(MỚI)* | AT `tiktokshop_product_feeds` (Campaign UID `6648523843406889655`) | Mỗi **4 giờ** (tối đa 10–20 trang/lượt tùy quota phản hồi thực tế) | `product_id`, `title`, `price`/`sale_price`, `shop_name`, **`sold_count`**, `image_url`, `category`, `aff_link` (`commission.rate` lưu nội bộ, không cộng lẫn) | `HELD` nếu: thiếu `aff_link` của JayT, giá `<= 0`, không rõ tiền tệ VNĐ. Ghi rõ `scope = PRODUCT_FEED_NOT_LIVE_VOUCHER`. |
| **P3** | `deal-lazada` *(MỚI — Có khóa an toàn hoa hồng)* | Nguồn 1: CSV Product Feed từ **LazAffiliate (`262501305`)**. Nguồn 2: AT `/v1/datafeeds?domain=lazada.vn` *(CHỈ BẬT khi cổng AT 143 chuyển sang Approved)* | Mỗi **4 giờ** (nếu API) hoặc quét thư mục `state/inbox/lazada/*.csv` mỗi **4 giờ** | `sku_id`, `name`, `listing_price`, `sale_price`, `seller_name`, `is_lazmall`, `rating`, `review_count`, `image`, `aff_link` | **Cầu chì sống còn:** Nếu `aff_link` thuộc campaign AT 143 đang `PENDING`, tự động **CHẶN (`HELD: CAMPAIGN_NOT_APPROVED`)** để tránh dẫn khách miễn phí không có hoa hồng! Chỉ xuất bản khi có link `LazAffiliate 262501305` hoặc AT 143 đã duyệt. |
| **P4** | `deal-tiki` & `enrich-tiki-pdp` *(NÂNG CẤP)* | AT `/v1/datafeeds?domain=tiki.vn` + file `tiki.vn.csv` (quét 1 lần/ngày) + API `tiki.vn/api/v2/products/<id>?spid=<spid>` | Deal: **4 giờ**. CSV tổng: **24 giờ**. Enrich PDP: **50 SKU/4 giờ** | Bổ sung vào PDP: **`specifications` (thông số/tác giả/NXB/số trang), `short_description`, `current_seller.name`, `is_official`, `images[]`**, `rating`, `review_count`, `all_time_quantity_sold` | Giữ `price_check` như hiện tại (`TIKI_PRICE_MISMATCH` -> `HELD` nhãn giảm giá, cập nhật sang giá thực của API Tiki cùng `spid`). |
| **P5** | `deal-cellphones` *(SỬA LỖI HELD)* | AT `/v1/datafeeds?domain=cellphones.com.vn` + Bộ bóc tách thông số từ tên/mô tả (`spec-parser.mjs`) | Mỗi **4 giờ** (cuốn chiếu 20 trang/lượt) | `id`, `name`, `price`, `discount`, `aff_link`, `category`, `parsed_specs` (RAM/ROM, W, cổng, màn hình, mã model) | **Sửa lỗi `DEAL_SELECTED_ROWS_BELOW_HALF`:** Khi 20 trang rơi vào vùng phụ kiện ít giảm sâu, không đánh sập cả mẻ thành `0 records`! Tách riêng: dòng có giảm thật -> lên kệ Deal; dòng đúng giá niêm yết -> vẫn cập nhật giá vào Catalog PDP; chỉ `HELD` cả mẻ nếu lỗi cấu trúc feed hoặc `< 10%` dòng hợp lệ. |
| **P6** | `coupon-partners-fnb-books` *(MỚI)* | AT Coupon / Offers API cho **Highlands, The Coffee House, Kim Đồng, Samsung Student, Tiki, Vexere** | Mỗi **8 giờ** (3 lần/ngày) | Ưu đãi quán/địa điểm, combo F&B, mã sách Kim Đồng/Tiki, khu vực áp dụng, khung giờ, `aff_link` | `HELD` nếu hết hạn (`end_at < now`), thiếu điều kiện áp dụng, hoặc chiến dịch chưa có quyền tạo link. |

---

## 3. CHUẨN HÓA SCHEMA CATALOG & CÁCH NỐI VÀO TRANG CHI TIẾT (PDP)

### 3.1. Ánh xạ thống nhất về Schema Catalog hiện có
Mọi bản ghi từ các feed job trên đều đi qua hàm thuần `normalizeToCatalogItem(raw, sourceMeta)` để khớp tương thích ngược với cấu trúc JSON của JayT (`mau-Lazada.json`, `mau-Tiki.json`) đồng thời mở rộng thêm 3 khối thông tin giàu cho PDP:

1. **Khối Định danh & Nhóm Đa Sàn (`canonicalGroupKey`):**
   - Chuẩn hóa mã model nhà sản xuất / ISBN sách / cặp `(brand + modelCode + capacity)` (ví dụ: `ugreen:55533:20w-eu`, `isbn:978604...`, `apple:iphone-16-pro-max:256gb`).
   - Nhờ khóa này, các mục từng nằm lẻ ở "Anker Việt Nam (9)", "Ugreen Việt Nam (2)", "Điện Quang (6)" tự động **gộp chung Trang Chi Tiết với các deal đang bán trên Shopee, Lazada, Tiki, CellphoneS, TikTok Shop**, hiện bảng **"So sánh nơi mua có sẵn hôm nay"** (xếp theo lợi ích khách hàng đúng Luật Affiliate 3.2).
2. **Khối Chi tiết Sản phẩm Mới (`productDetails`):**
   - `specs`: mảng `[{ label, value, source }]` (từ Tiki API, feed attribute, hoặc `spec-parser` trích từ tên chuẩn — ghi rõ `source` của thông số).
   - `shortSummary`: tóm tắt sạch HTML từ `desc` của feed (tối đa 400 ký tự).
   - `bookMeta` *(nếu `category == 'Sách'`)*: `{ author, translator, publisher, publishYear, pages, coverType, isbn }`.
   - `venueMeta` *(nếu loại Quán/Địa điểm)*: `{ chainName, applyChannels, excludedLocations, timeWindow }`.
   - `sellerInfo`: `{ name, mallType: 'SHOPEE_MALL' | 'LAZMALL' | 'TIKI_TRADING' | 'TIKTOK_MALL' | 'OFFICIAL_RETAILER' | 'UNKNOWN', verifiedBySource: boolean }`.
3. **Khối Lịch sử giá thật tự động (`priceSourceHistory`):**
   - Mỗi khi một SKU đổi giá ở chu kỳ 4 giờ, máy chủ ghi 1 dòng vào bảng `price_observations(item_id, variant_key, price_vnd, listing_price_vnd, observed_at, source_kind)`.
   - Chỉ sau 2–5 ngày chạy tự động, mọi sản phẩm Shopee, TikTok Shop, CellphoneS, Lazada, Tiki đều có **Lịch sử giá thật 100%** mà không tốn tiền mua dịch vụ bên thứ ba!

### 3.2. Thuật toán Cân Bằng Sàn trên Trang Chủ / Danh Mục (Chống nghiêng Tiki)
Hiện tại Tiki chiếm 44/105 mục và 100% có sao nên nếu sắp xếp theo "độ đầy đủ bằng chứng", Tiki nuốt trọn trang đầu. Codex sẽ áp dụng **Cơ chế Phân Bổ Kệ Cân Bằng (`Fair Platform Interleaving`)**:
- Kệ mặc định chia theo vòng quay tỷ trọng nhu cầu thực (khi có hàng hợp lệ đạt chuẩn giá + `aff_link`): **Shopee (30%) – TikTok Shop (20%) – Lazada (20%) – Tiki (15%) – CellphoneS & Đối tác khác (15%)**.
- Không phạt điểm xếp hạng các sàn mà feed đối tác vốn không cung cấp số sao (như Shopee AT Datafeed, CellphoneS); chỉ yêu cầu bắt buộc: **Giá thật mới kiểm + Link Affiliate sống + Tên/Phân loại rõ**.

---

## 4. BÀI TOÁN NGÂN SÁCH D1 CHI TIẾT (< 3,5 TRIỆU DÒNG ĐỌC/NGÀY)

Cloudflare D1 tính phí/hạn mức theo **số dòng quét thực tế (`rows_read`)**, không phải số dòng trả về! Nếu một câu `SELECT` hoặc `UPDATE` thiếu chỉ mục quét qua bảng 10.000 dòng, 300 lượt khách mở trang sẽ tiêu tốn `3.000.000 rows_read`!

### 4.1. 4 Quy tắc Kỹ thuật Bắt buộc để Cắt 90% D1 Reads
1. **Cấm đọc D1 từ `feed-jobs.ps1` để kiểm trùng:** Máy chủ lưu tệp `state/d1-mirror-hashes.json` ngay trên đĩa cứng cục bộ. Mỗi chu kỳ 4 giờ, script đọc tệp local (0 D1 read!), so hash, và **chỉ gửi lệnh `INSERT ... ON CONFLICT(id) DO UPDATE` cho đúng các dòng thay đổi** (~300–600 dòng/chu kỳ thay vì 7.000 dòng).
2. **Đóng gói sẵn cột `pdp_payload_json` trên dòng `catalog_items`:** Khi khách mở 1 Trang Chi Tiết (`/p/<slug>`), Worker chỉ chạy **ĐÚNG 1 câu truy vấn theo Primary Key (`SELECT pdp_payload_json FROM catalog_items WHERE id = ?`) = ĐÚNG 1 DÒNG ĐỌC D1!** (Bên trong `pdp_payload_json` máy chủ đã nhúng sẵn 10 mốc lịch sử giá gần nhất, danh sách nơi mua cùng `canonicalGroupKey`, và top 5 mã giảm giá khớp sẵn lúc chạy job 4 giờ!).
3. **Bắt buộc Covering Index cho trang danh sách & tìm kiếm mã:**
   - `CREATE INDEX idx_deals_feed ON catalog_items(status, platform, category, updated_at DESC);` (Query lấy 24 món mỗi sàn dùng `LIMIT 24` -> đọc đúng 24 dòng, không quét bảng!).
   - `CREATE INDEX idx_coupons_active ON coupons(status, platform, end_at, priority_score DESC);` (Query lấy 50 mã Shopee đọc đúng 50 dòng thay vì quét 5.000 mã!).
4. **Edge Cache (`caches.default`) trên Cloudflare Worker:** Cache JSON phản hồi của trang chủ, danh mục và PDP trong **15 phút** (`s-maxage=900, stale-while-revalidate=3600`). Vì dữ liệu chỉ đổi mỗi 4 giờ, cache 15 phút giảm 95% truy vấn từ khách trùng lặp xuống D1.

### 4.2. Dự toán dòng đọc D1 hàng ngày (Sau tối ưu)

| Hạng mục tiêu thụ D1 | Số lần / ngày | Dòng đọc / lần | Tổng `rows_read` / ngày | Ghi chú |
|---|---:|---:|---:|---|
| `feed-jobs.ps1` (6 chu kỳ x toàn bộ 7 job, dùng local hash diff + PK upsert) | 6 | ~2.500 | **~15.000** | Đã bỏ hẳn SELECT dò bảng từ máy chủ |
| Job `qa/d1-inventory.ps1` kiểm tổng định kỳ (dùng bảng đếm `feed_stats` hoặc index count) | 6 | ~5.000 | **~30.000** | Thay `SELECT *` bằng đọc bảng tổng hợp |
| Khách truy cập Trang chủ & Danh mục (giả định 5.000 lượt/ngày, tỷ lệ trúng Edge Cache 85% -> 750 miss) | 750 | ~120 | **~90.000** | Có Covering Index + `LIMIT` chặt |
| Khách mở Trang Chi Tiết PDP (10.000 lượt/ngày, cache hit 70% -> 3.000 miss x 1 PK lookup) | 3.000 | **1** | **~3.000** | Nhờ đóng gói sẵn `pdp_payload_json` |
| Khách tìm kiếm / lọc Mã giảm giá (3.000 lượt miss x 60 dòng index) | 3.000 | ~60 | **~180.000** | Quét theo index `(status, platform)` |
| Dự phòng tra cứu dán link / click tracking / admin QA | — | — | **~300.000** | Biên độ dự phòng rộng |
| **TỔNG CỘNG TOÀN HỆ THỐNG** | | | **~618.000 dòng/ngày** | **Chỉ chiếm ~17,6% ngân sách 3,5 triệu dòng!** |

---

## 5. CẬP NHẬT ẢNH & ĐIỂM SAO KHÔNG LÀM CHẬM HỆ THỐNG

1. **Tách làm 2 nhịp tốc độ (Two-Speed Pipeline):**
   - **Nhịp Nhanh (Mỗi 4 giờ, hoàn thành < 3 phút):** Chỉ kéo Datafeed/Coupon API từ AT & CSV inbox -> chuẩn hóa giá, khuyến mãi, link affiliate -> diff hash -> ghi D1. Tuyệt đối không tải file ảnh nặng hay gọi hàng trăm API lẻ trong nhịp này.
   - **Nhịp Làm Giàu Chậm (`enrich-pdp-job.mjs`, chạy cuối phiên mỗi 4 giờ với trần cứng `MAX_CALLS = 50`, timeout 25 giây):** Lấy 50 SKU ưu tiên nhất (ưu tiên món mới lên kệ hoặc món có click cao mà chưa có `specs`/sao/ảnh kiểm chứng) để gọi API hợp lệ (Tiki Product API v2, AT Coupon-by-URL) và kiểm `HEAD` URL ảnh.
2. **Chiến lược Ảnh Nhanh & An toàn Pháp lý:**
   - Không tải toàn bộ hàng chục nghìn ảnh về git repo gây phình bộ nhớ!
   - Với nguồn đã cho phép dùng ảnh feed (Tiki xác nhận qua thư 23/10; các chiến dịch AT cấp `image` trong Product Feed dành cho hiển thị affiliate): lưu URL CDN gốc đã qua kiểm tra `HTTPS + Content-Type: image/*`, trên web gắn `loading="lazy" decoding="async" referrerpolicy="no-referrer"`, kèm fallback khung ảnh chữ sạch của JayT nếu ảnh CDN gốc bị xóa (404) hoặc chiến dịch chưa xác nhận quyền ảnh.

---

## 6. CƠ CHẾ CẦU CHÌ & FALLBACK KHI NGUỒN LỖI (CIRCUIT BREAKER)

| Tình huống lỗi nguồn | Hành động tự động của `feed-jobs.ps1` & Worker | Hiển thị trung thực cho khách trên Web |
|---|---|---|
| **HTTP 401 / 403 (Từ chối quyền / Token lỗi)** | **DỪNG NGAY job đó**, không thử lại, khử sạch token khỏi thông báo lỗi, ghi cảnh báo vào `NEEDS_COVAN.md`. Các job sàn khác vẫn chạy bình thường. | Giữ dữ liệu phiên hợp lệ cuối cùng nếu chưa quá 24h; quá 24h tự hạ trạng thái về `HISTORICAL_REFERENCE`. |
| **HTTP 429 / 5xx / Timeout mạng tạm thời** | Thử lại tối đa **2 lần** (backoff 3s -> 9s). Nếu vẫn lỗi: bỏ qua ghi đè bảng của sàn đó (không xóa trắng dữ liệu đang sống trên web!). | Hiện rõ thời điểm kiểm thực tế: *"Giá ghi nhận lúc 11:45 07/11/2026"* (tuyệt đối không nâng `observedAt` lên giờ mới). |
| **Feed trả về rỗng hoặc sụt đột ngột > 70% số dòng hợp lệ** | Kích hoạt cầu chì `FEED_ANOMALY_HELD`: không xóa các deal cũ còn hạn trong D1, lưu bản chụp JSON lỗi ra `state/quarantine/` để kiểm tra. | Kệ hàng không bị trắng trang; những deal đã quá hạn `end_at` vẫn tự động ẩn đúng giờ nhờ điều kiện lọc thời gian trên Worker. |
| **Lệch giá khi kiểm chéo (`PRICE_MISMATCH`, ví dụ Tiki API khác AT Feed)** | Đánh dấu `HELD` tuyên bố giảm giá cũ; cập nhật ngay sang giá thực vừa kiểm từ API gốc nếu cùng đúng `spid`, hoặc ẩn nhãn `% giảm`. | Không bao giờ treo mức giảm giá ảo khi giá sàn vừa tăng lại. |
| **Link Affiliate lỗi / Chiến dịch tạm dừng (VD: Lazada AT 143 chưa duyệt)** | Bộ lọc đầu ra `assertAffiliateWrapped()` chặn cứng trước khi ghi D1. Không có link affiliate sống của JayT = không lên kệ Deal! | Ẩn nút mua hoặc chuyển sang gian hàng sàn khác đang có sẵn cùng sản phẩm đó với link affiliate hợp lệ. |
