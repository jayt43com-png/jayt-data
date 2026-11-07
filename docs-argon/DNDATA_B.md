# DNDATA_B — KIẾN TRÚC DỮ LIỆU ĐÀ NẴNG ĂN CHƠI, CƠ CHẾ ẨN KHỐI, THỨ TỰ ƯU TIÊN & BẢNG GIAO VIỆC

- **Người lập:** ARGON — Giám đốc Sản phẩm & Dữ liệu
- **Ngày lập:** 07/11/2026
- **Mục tiêu:** Xóa sạch tình trạng báo `0` kéo dài 13–21 ngày của 4 mảng kho xem thử, nuôi sống Trụ 2 *"Đà Nẵng ăn chơi"* để giữ chân **sinh viên & dân văn phòng Đà Nẵng** quay lại hàng tuần, tuân thủ 100% luật Affiliate & Chống bịa, giữ tổng ngân sách D1 toàn hệ thống an toàn tuyệt đối.

---

## 1. THIẾT KẾ CÁC JOB DỮ LIỆU & LUẬT HẾT HẠN TỰ ĐỘNG (TTL CỨNG)

Mọi job chạy trên máy chủ trong chu kỳ `feed-jobs.ps1`, tính giờ chuẩn `Asia/Ho_Chi_Minh (UTC+7)`, diff SHA-256 cục bộ trước khi chạm D1:

| Mã / Tên Job | Nguồn hợp lệ đầu vào | Tần suất chạy | Trường dữ liệu chính nạp vào D1 | Luật Hết Hạn Tự Động (`expires_at` -> Tự ẩn) |
|---|---|---|---|---|
| **`book-deals-sync`** *(Sách)* | `tiki.vn.csv` + AT `/v1/datafeeds?domain=tiki.vn` + `tiki.vn/api/v2/products/<id>?spid=<spid>` + AT NXB Kim Đồng + tệp câu *"Đọc khi bạn…"* (`state/editorial/books-curated.json`) | **Mỗi 4 giờ** (giá & tồn kho); CSV tổng **24 giờ/lần** | `id`, `isbn`, `title`, `author`, `publisher`, `pages`/`publish_year` *(chỉ giữ khi khớp nguồn)*, `need_tag` (5 nhóm nhu cầu), `why_read_one_liner`, `observed_price`, `listing_price`, `image_url`, `go_path` (`aff_link`), `observed_at`, `expires_at` | **Giá quá 72 giờ (`observed_at + 72h`)** không kiểm lại được hoặc sách hết hàng -> tự động hạ `HELD` và ẩn khỏi kệ Sách. |
| **`fnb-coffee-offers`** *(Ưu đãi cà phê)* | **(1)** AT `/v1/offers_informations/coupon` & `/v1/offers_informations` (Highlands, The Coffee House, e-voucher cà phê Tiki/Shopee); **(2)** Tệp kiểm tay hàng tuần `state/editorial/coffee-local-promos.json` | **Mỗi 4 giờ** (nối chung luồng đối tác `V2-246`) | `id`, `brand_name`, `benefit_headline`, `condition_line`, `code`, `danang_scope` (cửa hàng áp dụng/loại trừ ở Đà Nẵng), `source_url`, `go_path` (`aff_link` nếu có chương trình), `observed_at`, `expires_at` | **Ngay giây phút qua `expires_at` (hạn ưu đãi)** hoặc quá 7 ngày chưa kiểm lại với ưu đãi tại chỗ không ghi ngày kết thúc -> **ẩn tức thì**. |
| **`dn-cinema-sync`** *(Phim & Lịch chiếu 5 rạp)* | **Chế độ An toàn (mặc định ngay):** `state/editorial/dn-cinema-weekly.json` (phim đang chiếu + bảng giá vé ngày rẻ/U22 của CGV, Galaxy, Metiz, Lotte, Starlight + link rạp gốc / voucher ví AT). **Chế độ Tự động:** chỉ bật cho rạp nào Tổng Điều Hành xác nhận ToS cho phép. | **07:00 & 13:00 hàng ngày** (khớp lịch Hiến chương 5.8) | `movie_id`, `title`, `age_rating` (`P`/`K`/`T13`/`T16`/`T18`), `duration_min`, `genre`, `poster_url` *(hoặc `null` dùng khung chữ)*, `cinema_showtimes[]`, `cinema_promos[]`, `booking_url`/`go_path`, `observed_at`, `showtimes_expires_at` | **Lịch chiếu quá 24 giờ (`observed_at + 24h`)**: tự động ẩn toàn bộ giờ chiếu chi tiết, tự chuyển nút sang *"Xem lịch hôm nay tại [Tên Rạp]"*. Phim ngừng chiếu -> ẩn thẻ phim. |
| **`dn-events-sync`** *(Sự kiện Đà Nẵng)* | Tệp biên tập kiểm chứng từ `danangfantasticity.com` / cổng chính thức (`state/editorial/dn-events.json`) + RSS hợp lệ (nếu xác nhận được) + link Vexere/vé AT (nếu khớp) | **Mỗi 4 giờ** quét gác cổng hạn; người cập nhật **Thứ Hai & Thứ Năm** | `event_id`, `title`, `start_at`, `end_at`, `venue_name`, `district`, `map_url`, `ticket_price_text` (`Miễn phí` / số tiền), `target_fit` (SV/VP/Gia đình/Du khách), `source_url`, `go_path`, `expires_at` | **Sự kiện qua ngày / qua giờ kết thúc (`now > end_at`, hoặc `23:59:59` ngày cuối sự kiện)** -> **tự động ẩn ngay trong đêm**, 0 giờ sáng hôm sau không còn trên web. |
| **`dn-venues-sync`** *(Quán ăn & Cà phê làm việc)* | Kho biên tập chuẩn hóa `state/editorial/dn-venues.json` (kiểm thực đơn, giờ mở, địa chỉ Maps, ≥ 3 thuộc tính thật) | **Mỗi 4 giờ** đồng bộ delta; người bồi & kiểm định kỳ **hàng tuần** | `venue_id`, `type` (`food` \| `coffee`), `name`, `district`, `address`, `map_url`, `open_time`, `close_time`, `price_range`, `signature_item_price`, `work_attrs[]` (ổ cắm, wifi, máy lạnh, yên tĩnh, gửi xe...), `active_promo_id`, `verified_at`, `expires_at` | **Quá 90 ngày kể từ lần kiểm (`verified_at + 90d`)** hoặc quán báo đóng cửa -> tự động hạ `HELD`, ẩn khỏi danh sách gợi ý. |

---

## 2. CÁCH NHẬP VÀO BẢNG TRẠNG THÁI KHO (XÓA TÌNH TRẠNG BÁO `0` TRÊN KHO OPC)

### 2.1. Vì sao bảng kho bản xem thử hiện báo `0/5`, `0/2`, `0/27`, `0/2`?
Bảng trạng thái kho của OPC đang đếm theo điều kiện kép: **`status = 'AVAILABLE' AND expires_at > NOW()`** (cột tử số) trên tổng số bản ghi tĩnh từng chép tay hồi tháng 10 (cột mẫu số: 5 cà phê, 2 phim, 27 sách, 2 sự kiện), kèm cờ *"Dữ liệu mới trong 24h (`observed_at >= NOW() - 24h`)"*. Vì 13–21 ngày qua không có job nào chạy cập nhật `observed_at` và `expires_at`, toàn bộ 36 bản ghi mẫu đã chết hạn -> tử số tụt về `0`.

### 2.2. Luồng cập nhật Bảng Trạng Thái Kho (`inventory_health` / `feed_stats`)
1. **Tạo bảng nhẹ `inventory_health` trong D1 (chỉ đúng 10 dòng cho toàn bộ các nhóm kho):**
   - Cột: `bucket_key` (`coffee_offers`, `cinema_dn`, `books`, `events_dn`, `food_dn`, `coffee_work_dn`, `coupons_shopee`, `deals_multi`), `active_count`, `total_tracked`, `fresh_24h_count`, `last_observed_at`, `last_job_run_at`, `min_threshold`, `health_state` (`OK` | `LOW` | `HIDDEN`).
2. **Cập nhật nguyên tử cuối mỗi Job:**
   - Ngay khi `book-deals-sync`, `fnb-coffee-offers`, `dn-cinema-sync`, `dn-events-sync`, `dn-venues-sync` chạy xong upsert delta, chính script đó ghi đè 1 dòng thống kê vào `inventory_health` (và xuất đồng thời ra tệp trạng thái JSON cho trang quản trị OPC xem thử đọc).
3. **Quy tắc tính tử số trung thực (cấm làm đẹp số ảo):**
   - Chỉ đếm vào `active_count` những mục **còn hạn thật** (`expires_at > now`) và đạt chuẩn hiển thị. Không bao giờ cộng nhồi giờ `observed_at` mới cho dữ liệu tĩnh nếu nguồn chưa thực sự được kiểm lại!

---

## 3. DỰ TOÁN NGÂN SÁCH D1 CHO CẢ 5 MẢNG TRỤ 2 + SÁCH

Áp dụng đúng kiến trúc **Local Hash Diff (`state/hash-cache/*.json`) + PK Lookup + Worker Edge Cache 15 phút**:

| Hạng mục D1 (Riêng phần Đà Nẵng Ăn Chơi + Sách) | Tần suất / ngày | `rows_read` / lần | Tổng `rows_read` / ngày | `rows_written` / ngày |
|---|---:|---:|---:|---:|
| 5 Job đồng bộ trên máy chủ (diff hash trên ổ cứng trước, chỉ ghi dòng đổi) | 6 chu kỳ | ~150 | **~900** | ~120 dòng đổi/ngày |
| Cập nhật & đọc bảng `inventory_health` (10 dòng cố định) | 20 lần | 10 | **~200** | ~60 dòng/ngày |
| Khách xem trang Cà phê, Ăn uống, Phim, Sách, Sự kiện (giả định 4.000 lượt/ngày, Edge Cache 15 phút trúng 85% -> 600 miss x 40 dòng có Index) | 600 miss | ~40 | **~24.000** | 0 |
| Khách mở chi tiết Sách / Quán / Rạp (PK Lookup `WHERE id = ?`, cache hit 75% -> 1.000 miss) | 1.000 miss | **1** | **~1.000** | 0 |
| **TỔNG PHÁT SINH THÊM CỦA DNDATA** | | | **~26.100 dòng/ngày** | **~180 dòng/ngày** |
| **CỘNG GỘP TOÀN WEB JAYT (Trụ 1 `DATA_B` 618K + Trụ 2 `DNDATA` 26,1K)** | | | **~644.100 dòng/ngày** | **~18,4% trần 3,5 triệu dòng/ngày!** |

---

## 4. THỨ TỰ ƯU TIÊN THEO TÁC ĐỘNG GIỮ CHÂN SINH VIÊN & DÂN VĂN PHÒNG ĐÀ NẴNG

| Hạng | Mảng triển khai | Đối tượng & Tình huống thực tế hàng tuần | Vừa giữ chân vừa tạo Hoa hồng? | Mục tiêu số lượng sống | Thời gian lên kệ |
|---:|---|---|---|---|---|
| **Ưu tiên 1** | **Sách chọn lọc (30+ cuốn)** | Sinh viên & dân văn phòng mua sách kỹ năng, tài chính cá nhân, chữa lành, truyện Kim Đồng; tìm chỗ chiết khấu 25%–45% không lo sách giả. | **CÓ HOA HỒNG NGAY** (Tiki AT + Kim Đồng AT + Shopee/TikTok), chạy tự động 100% hôm nay, giải quyết ngay ổ `0/27`. | ≥ 30 cuốn đạt chuẩn (từ 27 mục cũ nâng cấp + lọc `tiki.vn.csv`) | **Ngay trong 24h** |
| **Ưu tiên 2** | **Cà phê làm việc + Ưu đãi cà phê Đà Nẵng** | Sinh viên chạy deadline cần ổ cắm + wifi mạnh giá 25K–45K; dân văn phòng mua chung Highlands/TCH giờ nghỉ trưa (Mua 2 tặng 1 / giảm 30K). | **Tần suất mở web cao nhất (3–5 lần/tuần)** + **Có hoa hồng** khi nổ mã Highlands/TCH trên AccessTrade. | ≥ 5 ưu đãi sống (nếu hãng đang chạy) + 20 -> 40 quán cà phê làm việc | **24h – 72h** |
| **Ưu tiên 3** | **Ăn trưa văn phòng & Ăn vặt/tối sinh viên (< 50K – 150K)** | Dân văn phòng có đúng 15 phút lúc 11h30 cầm điện thoại 1 tay quyết *"Trưa nay ăn gì gần Hải Châu/Thanh Khê vừa túi?"*; sinh viên tìm quán ngon dưới 40K. | **Mỏ neo thói quen hàng ngày** kéo khách vào trang chủ (từ đó thấy luôn Mã Shopee & Deal của ngày ở trên!). | Đợt 1: 25 quán cốt lõi -> Cán mốc ≥ 60 quán trong 3 tuần | **Tuần 1** |
| **Ưu tiên 4** | **Phim cuối tuần & Vé ngày rẻ 5 rạp Đà Nẵng** | Tối Thứ Ba/Thứ Tư vé đồng giá 45K–55K và cuối tuần của sinh viên, cặp đôi trẻ ở CGV, Metiz, Galaxy, Lotte, Starlight. | Giữ chân nhịp cuối tuần + chia sẻ qua Zalo nhóm bạn rất mạnh; có thể gắn ưu đãi ví/voucher Tiki nếu có. | 5/5 rạp có bảng giá ưu đãi chuẩn + phim hot tuần này | **Tuần 1 (chế độ link + ưu đãi rạp)** |
| **Ưu tiên 5** | **Sự kiện Đà Nẵng cuối tuần** | Dân Đà Nẵng, gia đình & du khách xem tối Thứ Bảy – Chủ Nhật đi đâu chơi miễn phí / vừa túi. | Bổ sung không khí *"web sống ở Đà Nẵng"*, tốn chỉ 15 phút biên tập/tuần. | 2–5 sự kiện còn hạn (hoặc tự ẩn khi tuần trống) | **Tuần 1–2** |

---

## 5. MẪU DỮ LIỆU CHUẨN (3 MỤC MỖI LOẠI — ĐÚNG SCHEMA NGUỒN HỢP LỆ)

> **Lưu ý tuân thủ Luật Dữ Liệu:** 15 bản ghi dưới đây là **khung dữ liệu chuẩn hóa từ nguồn hợp lệ thực tế** để Codex viết parser/UI và Biên tập viên nhập theo đúng khuôn. Các trường giá động (`[AUTO_TIKI_API]`) và mã động (`[AUTO_AT_API]`) chỉ bật `status = AVAILABLE` khi job đọc phản hồi thật từ API/trang gốc kèm `observed_at` thực!

### 5.1. Loại 1: Ưu đãi Cà phê (3 mục mẫu)
| `id` | Chuỗi & Mức lợi (`benefit_headline`) | Điều kiện 1 dòng (`condition_line`) | Nguồn hợp lệ (`source_kind`) | Link đích (`go_path`) | Hết hạn tự động (`expires_at`) |
|---|---|---|---|---|---|
| `cf-promo-highlands-at-01` | **Highlands Coffee · Mua 2 tính tiền 1 / E-voucher giảm giá** | Áp dụng cỡ vừa/lớn dòng PhinDi, Trà, Freeze tại quầy (trừ sân bay Đà Nẵng) | AccessTrade Offers/Coupon API (`Highlands` đã duyệt) | `/go/at-highlands-...` *(bọc `aff_link` AT)* | Theo trường `end_date` của API AT (quá giờ tự ẩn) |
| `cf-promo-tch-at-02` | **The Coffee House · Giảm 30K đơn từ 99K** | Đặt qua link ưu đãi chiến dịch hoặc dùng mã tại cửa hàng Đà Nẵng áp dụng | AccessTrade Offers/Coupon API (`The Coffee House` đã duyệt) | `/go/at-tch-...` *(bọc `aff_link` AT)* | Theo trường `end_date` của API AT |
| `cf-promo-phela-local-03` | **Cộng Cà Phê / Chuỗi Đà Nẵng · Khung giờ ưu đãi / Combo bánh nước** | Áp dụng khung giờ công bố trên trang chính thức chuỗi tại Đà Nẵng | Trang khuyến mãi chính thức của thương hiệu (kiểm tay thứ Hai hàng tuần) | Link bài thông báo gốc của hãng (`rel="noopener"`) | Chủ Nhật tuần kiểm `23:59:59+07:00` (tối đa 7 ngày) |

### 5.2. Loại 2: Sách (3 mục mẫu — Lấy tự động từ Tiki AT + Kim Đồng AT)
| `id` | Tên sách & Tác giả | Nhóm nhu cầu & Câu *"Đọc khi bạn…"* | Nguồn giá & Ảnh bìa hợp lệ | Link mua (`go_path`) | Hết hạn tự động (`expires_at`) |
|---|---|---|---|---|---|
| `book-tam-ly-hoc-ve-tien` | **Tâm Lý Học Về Tiền** — Morgan Housel | *Tài chính cá nhân* · "Đọc khi bạn muốn giữ được tiền và ngủ ngon thay vì chạy theo làm giàu nhanh." | `tiki.vn.csv` + Tiki API v2 (`Tiki Trading`, ảnh Tiki có phép AT 23/10) | `/go/tiki-book-tam-ly-hoc-ve-tien` *(bọc `aff_link` AT)* | `observed_at + 72 giờ` |
| `book-atomic-habits` | **Thay Đổi Tí Hon, Hiệu Quả Bất Ngờ (Atomic Habits)** — James Clear | *Kỹ năng làm việc* · "Đọc khi bạn hay bỏ dở kế hoạch và cần cách rèn thói quen tốn dưới 5 phút mỗi ngày." | `tiki.vn.csv` + Tiki API v2 + đối chiếu gian hàng Mall Shopee | `/go/tiki-book-atomic-habits` *(bọc `aff_link` AT)* | `observed_at + 72 giờ` |
| `book-doraemon-kim-dong` | **Combo Truyện Ngắn Doraemon / Sách thiếu nhi chọn lọc** — Fujiko F. Fujio (NXB Kim Đồng) | *Sách cho bé* · "Đọc khi bạn tìm bộ truyện tranh lành mạnh, in chuẩn chính hãng cho bé hoặc làm quà." | Chiến dịch **NXB Kim Đồng** trên AccessTrade + Tiki `Kim Đồng Official` | `/go/kimdong-or-tiki-...` *(bọc `aff_link` AT)* | `observed_at + 72 giờ` |

### 5.3. Loại 3: Phim & Rạp Đà Nẵng (3 mục mẫu — Chế độ hợp pháp 100%, không cào trộm)
| `id` | Rạp / Phim Đà Nẵng | Ưu đãi thật kiểm từ trang chính thức rạp | Trạng thái Lịch chiếu | Hành động chính | Hết hạn tự động (`expires_at`) |
|---|---|---|---|---|---|
| `cine-metiz-happy-tue` | **Metiz Cinema Đà Nẵng** *(Helio, Đường 2/9, Hải Châu)* | **Thứ Ba Vui Vẻ** & giá vé ưu đãi học sinh – sinh viên U22 (theo bảng giá công bố tại `metiz.vn`) | Chỉ hiện giờ chiếu hôm nay nếu kiểm `≤ 24h`; quá 24h ẩn khung giờ, chỉ giữ thẻ ưu đãi rạp | `Xem giờ chiếu & đặt vé tại Metiz` | Lịch chiếu: `observed_at + 24h`; Ưu đãi rạp: kiểm lại mỗi 7 ngày |
| `cine-galaxy-dn-tue` | **Galaxy Đà Nẵng** *(Tầng 3 Co.opmart, 478 Điện Biên Phủ, Thanh Khê)* | **Happy Tuesday (Thứ Ba giá vé ưu đãi 2D)** & giá vé U22 có thẻ HSSV/CCCD (từ `galaxycine.vn`) | Như trên (cấm hiện lịch chiếu cũ > 24h) | `Xem giờ chiếu tại Galaxy Đà Nẵng` | Lịch chiếu: `24h`; Bảng giá ưu đãi: `7 ngày` |
| `cine-cgv-dn-wed` | **CGV Vincom Đà Nẵng & CGV Vĩnh Trung Plaza** *(Sơn Trà & Thanh Khê)* | **Culture Day / Happy Wednesday (Thứ Tư Vui Vẻ vé 2D đồng giá)** & giá U22 (từ `cgv.vn`) | Như trên; gắn kèm mã ví VNPAY/ZaloPay hoặc e-voucher CGV trên Tiki *(nếu AT có)* | `Xem lịch tại CGV` (hoặc `Mua voucher CGV` bọc `aff_link` nếu có) | Lịch chiếu: `24h`; Bảng giá ưu đãi: `7 ngày` |

### 5.4. Loại 4: Sự kiện Đà Nẵng (3 mục mẫu — Nguồn Cổng Du lịch / Công bố chính thức)
| `id` | Tên sự kiện & Khu vực | Thời gian & Giá vé | Đối tượng phù hợp | Nguồn gốc (`source_url`) | Hết hạn tự động (`expires_at`) |
|---|---|---|---|---|---|
| `ev-cau-rong-cuoi-tuan` | **Cầu Rồng phun lửa và phun nước cuối tuần** · *Quận Hải Châu / Sơn Trà* | **21:00 Thứ Sáu, Thứ Bảy, Chủ Nhật** hàng tuần (~15 phút) · **Miễn phí** | Du khách ngắn ngày, gia đình, nhóm bạn sinh viên đi dạo tối | Cổng Du lịch Đà Nẵng (`danangfantasticity.com`) | Kiểm lịch vận hành hàng tuần; nghỉ bảo trì thì ẩn ngay |
| `ev-cho-dem-son-tra-helio` | **Không gian âm nhạc / Hội chợ cuối tuần tại Đà Nẵng** *(chỉ bật khi có lịch tuần cụ thể công bố)* | Theo thông báo tuần của BTC · Ghi rõ **Miễn phí vào cổng** hoặc giá vé thật | Sinh viên, dân văn phòng xả stress tối Thứ Bảy | Bài công bố chính thức trên `danangfantasticity.com` | **`23:59:59` ngày kết thúc sự kiện** (qua ngày tự ẩn) |
| `ev-trien-lam-bao-tang-dn` | **Triển lãm chuyên đề tháng 11 tại Bảo tàng Mỹ thuật / Bảo tàng Đà Nẵng** | Giờ mở cửa bảo tàng (ngày diễn ra cụ thể từ thông báo gốc) · Giá vé niêm yết thật | Sinh viên, người thích không gian yên tĩnh cuối tuần, du khách | Cổng TTĐT / Sở Văn hóa & Du lịch Đà Nẵng | **`end_at` của đợt triển lãm** |

### 5.5. Loại 5: Quán ăn & Cà phê làm việc Đà Nẵng (3 mục mẫu — Biên tập chuẩn Hiến chương 5.4 & 5.5)
| `id` | Loại & Tên mô hình (Xác minh thực địa) | Khu vực & Giờ mở có nguồn | Giá & Món nên gọi / Ly chuẩn | ≥ 3 Thuộc tính xác minh thật | Hết hạn kiểm (`expires_at`) |
|---|---|---|---|---|---|
| `vn-cf-work-haichau-01` | **[Cà phê làm việc]** *(VD nhóm quán học bài/chạy việc khu Hải Châu / Nguyễn Văn Linh)* | Hải Châu · Mở sớm `06:30 – 22:30` (đối chiếu menu & trang chính thức quán) | Ly phổ biến: **29.000đ – 45.000đ** (Cà phê muối / Bạc xỉu) | `Ổ cắm nhiều bàn` · `Wifi ổn định` · `Máy lạnh` · `Chỗ để xe máy rộng` | `verified_at + 90 ngày` |
| `vn-food-lunch-haichau-02` | **[Ăn trưa văn phòng]** *(VD nhóm Mì Quảng / Cơm phần / Bún chả cá khu trung tâm Hải Châu)* | Hải Châu · `06:30 – 21:00` (phục vụ nhanh < 5 phút cho người nghỉ trưa) | Khoảng giá: **< 50K** (`35.000đ – 45.000đ`/tô đặc biệt) | Phân nhóm: `Trưa · Sáng` · `< 50K` · `Một mình / Đồng nghiệp` · `Đặc sản Đà Nẵng` | `verified_at + 90 ngày` |
| `vn-cf-quiet-nguhanhson-03` | **[Cà phê sinh viên học nhóm]** *(VD khu Làng Đại học / Kinh tế — Ngũ Hành Sơn)* | Ngũ Hành Sơn · `07:00 – 23:00` (mở khuya mùa thi) | Ly phổ biến: **22.000đ – 35.000đ** | `Ổ cắm từng bàn` · `Yên tĩnh đọc sách` · `Mở khuya sau 22h` · `Hợp túi sinh viên` | `verified_at + 90 ngày` |

---

## 6. CƠ CHẾ CHO TRANG NHẬN "CHƯA CÓ NGUỒN" BẰNG CÁCH ẨN KHỐI (TUYỆT ĐỐI KHÔNG THÚ NHẬN)

Khách Đà Nẵng ghét thấy câu *"Chưa có dữ liệu"*, *"0 ưu đãi"*, *"Đang cập nhật"* vì tạo cảm giác web chết hoặc nghiệp dư. Codex lập trình cơ chế **Silent Auto-Collapse (Tự Thu Gọn Im Lặng)** ở cả 3 tầng:

| Tình huống thiếu nguồn / Hết hạn | CẤM HIỂN THỊ (Vi phạm bị đánh lỗi P1) | HÀNH VI CHUẨN TRÊN GIAO DIỆN JAYT |
|---|---|---|
| **Ưu đãi cà phê = `0` mục còn hạn** | *"Hiện chưa có mã cà phê mới"*, *"0/5 ưu đãi"* | **Ẩn hoàn toàn dải "Mã cà phê"**; trang Cà phê chỉ hiển thị ngay danh sách **Quán cà phê làm việc Đà Nẵng đang mở cửa giờ này** (ổ cắm, wifi, giá ly). |
| **Lịch chiếu phim quá 24 giờ hoặc chưa có phép lấy giờ chiếu** | *"Không tải được lịch chiếu hôm nay"*, hoặc hiện suất chiếu ngày hôm qua | **Ẩn dòng giờ chiếu (`19:15`, `21:00`)**; giữ nguyên thẻ **Bảng ngày vé rẻ 5 rạp Đà Nẵng (Thứ 3 / Thứ 4 / U22)** + nút *"Xem lịch hôm nay tại [Tên Rạp]"*. |
| **Sự kiện Đà Nẵng tuần đó = `0` sự kiện còn hạn** | Khung trống ghi *"Tuần này chưa có sự kiện nào"* | **Ẩn hẳn khối Sự kiện khỏi điều hướng phụ & trang chủ.** Trên Trang chủ mục *"Đà Nẵng hôm nay"* (Hiến chương 5.1 gồm 3 ô), ô thứ 3 tự động điền bằng **1 Rạp có vé đồng giá hôm nay** hoặc **1 Quán cà phê làm việc mở tối**! |
| **Sách < 30 cuốn hoặc 1 nhóm nhu cầu trống** | Chip lọc bấm vào hiện *"0 cuốn sách"* | **Ẩn luôn chip lọc của nhóm đang trống**; chỉ render các chip có `≥ 3` cuốn `AVAILABLE` còn hạn giá `< 72h`. |
| **Bảng quản trị kho OPC vs Trang khách hàng** | Để lộ cảnh báo kho nội bộ (`0/27`, `13 ngày trước`) ra giao diện công khai | Tách bạch 100%: Cảnh báo ngưỡng thiếu (`min_threshold`) chỉ nằm trong `inventory_health` nội bộ cho Tổng Điều Hành/OPC thấy; trang khách chỉ render khối `count > 0`. |

---

## 7. DANH SÁCH GIAO VIỆC CỤ THỂ (CODEX & TỔNG ĐIỀU HÀNH)

### 7.1. 12 Việc cụ thể giao cho CODEX (Nối khít với `V2-246`)
*(Ghi chú: **`V2-246`** đã là đầu việc nối job đối tác AccessTrade vào `feed-jobs.ps1`; 12 việc dưới đây mở rộng trực tiếp trên nền `V2-246`, không làm trùng lặp)*:

1. **Mở rộng `V2-246` thêm lọc đối tác F&B & Sách (`fnb-coffee-offers`):** Trong luồng gọi AT Coupon/Offers của `V2-246`, tách riêng bộ lọc chiến dịch **Highlands Coffee, The Coffee House, NXB Kim Đồng** và các e-voucher cà phê/vé phim trên Tiki/Shopee, gắn `aff_link` bắt buộc và `expires_at` chuẩn UTC+7.
2. **Viết job `book-deals-sync.mjs` giải cứu ngay kho Sách (`0/27` -> `≥ 30` cuốn):** Đọc `tiki.vn.csv` / AT Tiki Datafeed lọc ngành Sách giảm `≥ 20%`, gọi kiểm giá & metadata có giới hạn tốc độ (`≤ 40` cuốn/chu kỳ) qua `tiki.vn/api/v2/products/<id>?spid=<spid>` để lấy tác giả, NXB, số trang, năm XB (chỉ lưu năm XB/số trang khi khớp nguồn) và bọc `aff_link` AT.
3. ** Ghép từ điển biên tập sách `state/editorial/books-curated.json`:** Cho phép nối theo `spid`/`isbn` để gắn câu *"Đọc khi bạn…"* và 1 trong 5 nhóm nhu cầu Hiến chương 5.7 mà không bị mất khi giá tự động cập nhật mỗi 4 giờ.
4. **Áp luật TTL cứng bằng SQL/Worker (`expires_at` Gatekeeper):** Cài điều kiện lọc bắt buộc ở mọi query hiển thị: Ưu đãi `expires_at > now`, Lịch chiếu `observed_at > now - 24h`, Sách `observed_at > now - 72h`, Sự kiện `end_at > now`, Quán `verified_at > now - 90d`.
5. **Xây bộ nạp chuẩn hóa `editorial-dn-loader.mjs` cho Trụ 2:** Đọc 3 tệp JSON kiểm soát (`dn-venues.json`, `dn-cinema-weekly.json`, `dn-events.json`), validate đủ trường bắt buộc của Hiến chương 5.4–5.6 (thiếu giờ mở, thiếu giá ly, thiếu `< 3` thuộc tính cà phê hoặc thiếu `source_url` -> đánh `HELD` kèm log lỗi rõ ràng).
6. **Tích hợp Local SHA-256 Hash Diff cho cả 5 luồng mới:** Lưu hash vào `state/hash-cache/dndata-hashes.json` để các chu kỳ 4 giờ không ghi đè lại vào D1 những cuốn sách/quán/sự kiện không đổi dữ liệu.
7. **Tạo bảng & bộ đếm `inventory_health` trong D1 (xóa lỗi báo `0` mù trên kho OPC):** Cuối mỗi chu kỳ `feed-jobs.ps1`, ghi chính xác `active_count`, `fresh_24h_count`, `last_observed_at` cho từng nhóm (`coffee_offers`, `cinema_dn`, `books`, `events_dn`, `food_dn`, `coffee_work_dn`) để bảng kho bản xem thử phản ánh đúng số thực đang sống.
8. **Lập trình cơ chế Ẩn Khối (`Silent Auto-Collapse`) trên UI & Trang chủ:** Sửa component Trang chủ (*"Đà Nẵng hôm nay"*) và các trang chuyên mục: nếu mảng nào có `0` bản ghi đạt chuẩn còn hạn, ẩn hoàn toàn section/tab/chip lọc đó và tự điền slot trang chủ bằng mảng Đà Nẵng đang còn hạn tiếp theo; xóa sạch mọi câu chữ thú nhận thiếu dữ liệu.
9. **Chế độ hiển thị thông minh cho Thẻ Rạp & Phim (`Cinema Fallback Mode`):** Khi `showtimes` trống hoặc quá 24 giờ, tự động ẩn lưới giờ chiếu và hiển thị đẹp thẻ **Ưu đãi ngày vé rẻ / Giá U22 của 5 rạp Đà Nẵng** kèm nút mở thẳng trang lịch chiếu gốc của rạp.
10. **Bộ tính trạng thái `"Đang mở · đóng HH:MM"` theo giờ Đà Nẵng (`UTC+7`):** Tính trực tiếp từ `open_time` / `close_time` có nguồn trên thẻ Quán ăn và Cà phê; tự đẩy quán đang mở lên trước quán đã đóng cửa khi khách xem vào giờ nghỉ trưa (11:00–13:30) hoặc tối muộn.
11. **Rà quét xóa chữ hoa hồng trên mọi Thẻ mua & Nút bấm:** Kiểm toàn bộ template thẻ Sách, Deal, Mã cà phê đảm bảo không xuất hiện chữ hoa hồng tại nơi mua; giữ đúng dòng công bố chung ở Footer/Cách sử dụng và thuộc tính `rel="sponsored nofollow noopener"`.
12. **Cài Edge Cache 15 phút + Covering Index cho Trụ 2 & Sách:** Thêm index `(bucket_key, status, expires_at)` và cache Worker `s-maxage=900` để toàn bộ lưu lượng đọc Trụ 2 + Sách tốn `< 30.000 rows_read/ngày`.

### 7.2. Việc cụ thể giao cho TỔNG ĐIỀU HÀNH (Trên Cổng & Trình duyệt — Chỉ đọc)
1. **Kiểm cổng AccessTrade cho Highlands, The Coffee House, NXB Kim Đồng, Vexere:** Mở `pub2.accesstrade.vn`, chụp/ghi nhận rõ: chiến dịch còn đang chạy (`Active`) không, có trả Coupon/Datafeed API không, điều khoản có cấm dùng ảnh voucher/bìa sách không.
2. **Tra danh mục chiến dịch mới trên AccessTrade (chưa bấm đăng ký):** Tìm xem có chiến dịch **Phê La, Phúc Long, Katinat, GrabFood/ShopeeFood, CGV, Lotte, Galaxy, Klook, Ticketbox** hoặc gian hàng e-voucher F&B/vé phim trên Shopee/Tiki/Lazada không -> lập danh sách trình Chủ tịch duyệt.
3. **Đọc Điều khoản sử dụng (ToS) & `robots.txt` của 5 rạp Đà Nẵng:** Mở `cgv.vn`, `galaxycine.vn`, `metiz.vn`, `lottecinemavn.com`, `starlight.vn` trên trình duyệt, ghi biên bản xác nhận rạp nào cấm bot thu thập tự động (để khóa chặt ở chế độ *Ưu đãi rạp tuần + Link ngoài*, tuyệt đối không cho viết crawler trái phép).
4. **Kiểm tra nguồn Sự kiện `danangfantasticity.com`:** Xem cổng Du lịch Đà Nẵng có RSS công khai và cho phép dẫn tiêu đề + giờ + địa điểm + link bài gốc không; đồng thời duyệt mẻ dữ liệu biên tập đầu tiên (30 đầu sách có câu *"Đọc khi bạn…"*, bảng ngày vé rẻ 5 rạp, và 20 quán ăn trưa/cà phê làm việc đầu tiên ở Hải Châu – Thanh Khê – Ngũ Hành Sơn).

---

## 8. SÁU CÂU HỎI CẦN CHỦ TỊCH QUYẾT BẰNG NÚT CHỌN

Để Codex và Tổng Điều Hành bắt tay chạy ngay không chờ đợi sai hướng, xin Chủ tịch bấm chốt 6 quyết định sau:

1. **Cách xử lý mảng Phim & Lịch chiếu 5 rạp Đà Nẵng ngay tuần này (khi các rạp không có API mở miễn phí):**
   - **[A - Khuyên chọn]** Hiển thị **Bảng ngày vé rẻ / ưu đãi U22 của 5 rạp Đà Nẵng** (kiểm tay 15 phút/tuần) + nút *"Xem giờ chiếu hôm nay tại rạp"* (kèm voucher ví/Tiki bọc affiliate nếu có), **không cào lịch chiếu tự động** để tránh rủi ro ToS.
   - **[B]** Nhập tay thêm giờ chiếu tối nay cho 2–3 phim hot nhất vào Thứ Sáu – Chủ Nhật cuối tuần (tự ẩn sau 24h).
   - **[C]** Tạm ẩn hoàn toàn mảng Phim cho tới khi xin được nguồn đối tác chính thức có hoa hồng.

2. **Chiến lược lấp đầy ngay kho Sách (`0/27` hiện tại -> `≥ 30` cuốn đạt chuẩn):**
   - **[A - Khuyên chọn]** Cho chạy tự động ngay hôm nay từ **Datafeed Tiki + Tiki API + NXB Kim Đồng qua AccessTrade** (100% có ảnh hợp pháp + `aff_link`), biên tập sẵn 35 câu *"Đọc khi bạn…"* cho 5 nhóm nhu cầu của sinh viên & dân văn phòng.
   - **[B]** Chỉ giữ đúng 27 tựa sách cũ trong kho xem thử và nối giá tự động từ Tiki/Shopee cho 27 cuốn đó.
   - **[C]** Chờ nối xong cả Shopee Mall + TikTok Shop Sách rồi mới mở kệ Sách.

3. **Nguồn cho Quán ăn trưa văn phòng & Cà phê làm việc Đà Nẵng (mục tiêu 60 quán ăn + 40 cà phê):**
   - **[A - Khuyên chọn]** Biên tập có kiểm soát theo đợt (mỗi tuần bồi 15–20 quán xác minh thật ở Hải Châu, Thanh Khê, Sơn Trà, Ngũ Hành Sơn; dùng **khung chữ thiết kế sạch của JayT** khi chưa có ảnh tự chụp; tốn ≤ 45 phút/tuần).
   - **[B]** Chỉ đưa lên những quán đã có ảnh do đội JayT tự chụp thực tế tại Đà Nẵng (chấp nhận số lượng ban đầu ít hơn, khoảng 10–15 quán).
   - **[C]** Chỉ đưa lên các chuỗi cà phê/quán ăn đang có mã hoặc e-voucher affiliate trên AccessTrade/Tiki/Shopee.

4. **Cách vận hành mảng Sự kiện Đà Nẵng (`0/2` hiện tại):**
   - **[A - Khuyên chọn]** Biên tập nhẹ 2 lần/tuần (15 phút/tuần) từ Cổng Du lịch Đà Nẵng (`danangfantasticity.com`); qua ngày tự ẩn; tuần nào không có sự kiện đáng đi thì **tự động ẩn khối Sự kiện** (không cố nhồi tin nhạt).
   - **[B]** Chỉ giữ các hoạt động cố định cuối tuần đã xác minh (như Cầu Rồng phun lửa) + lễ hội lớn cấp thành phố.
   - **[C]** Bỏ hẳn mục Sự kiện Đà Nẵng, dồn 100% chỗ cho Ăn uống, Cà phê, Mã và Deal.

5. **Cho phép đăng ký thêm chiến dịch F&B / Giải trí / Vé phim trên AccessTrade:**
   - **[A - Khuyên chọn]** Sau khi Tổng Điều Hành rà cổng AccessTrade (chỉ đọc), nếu có chiến dịch hợp lệ cho **Phê La, Phúc Long, Katinat, CGV/Lotte/Galaxy voucher, Ticketbox/Klook**, cho phép nộp đăng ký chiến dịch ngay để lấy `aff_link`.
   - **[B]** Tổng Điều Hành chỉ lập danh sách báo cáo trước, Chủ tịch duyệt từng tên thương hiệu rồi mới bấm đăng ký.

6. **Quy tắc thay thế trên Trang chủ mục *"Đà Nẵng hôm nay"* (gồm 3 ô) khi 1 mảng tạm thời = `0`:**
   - **[A - Khuyên chọn]** Tự động ẩn mảng `0` và đôn thêm 1 thẻ Quán ăn trưa / Cà phê làm việc đang mở cửa lên đủ 3 ô (khách luôn thấy trang chủ đầy đặn, đúng giờ ăn/giờ làm việc, không bao giờ thấy ô trống).
   - **[B]** Thu gọn mục *"Đà Nẵng hôm nay"* xuống còn 1–2 ô tương ứng số mảng đang có dữ liệu.
