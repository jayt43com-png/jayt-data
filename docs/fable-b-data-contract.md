# Hợp đồng Dữ liệu FABLE_B · Nâng cấp Snapshot (V2-311 đến V2-318)

> **Mã công việc:** V2-320  
> **Áp dụng cho:** Kho dữ liệu `jayt-data` và các luồng xuất bản snapshot `site-snapshot-v1`  
> **Bộ nâng cấp:** FABLE_B (V2-311 đến V2-318)  
> **Nguyên tắc tối cao:** **"Thiếu thì vắng mặt, không bịa"** (Zero Hallucination / Sourced Truth)

---

## 1. Triết lý Dữ liệu và Luật Cứng JayT

Tuân thủ nguyên văn chỉ thị của Chủ tịch tại `docs-argon/DA_CHOT_THIET_KE_JAYT.md` và tôn chỉ "Mỗi ngày chọn đáng tiền":

1. **Không bịa số:** Mọi con số, giá bán, phần trăm giảm giá, đánh giá sao, số lượt bán, thời gian kết thúc, suất chiếu phim và mã giảm giá phải bắt nguồn từ dữ liệu nguồn xác minh (API sàn đối tác, feed chính thức, lịch rạp chính thức đã kiểm trong vòng 24–72 giờ).
2. **Quy tắc "Thiếu thì vắng mặt":** Khi dữ liệu nguồn thiếu, chưa kiểm hoặc quá hạn, trường dữ liệu tương ứng **hoàn toàn vắng mặt** (`undefined`, không nằm trong JSON output của item), tuyệt đối không gán giá trị mặc định (như 0, false, "5.0 sao", "còn 3 suất", hay nhãn rỗng).
3. **Cách ly mẫu thử tuyệt đối (`fixtureOnly: true`):** Mọi tệp mẫu thử dùng cho phát triển và kiểm thử ngoại tuyến đều phải mang cờ `fixtureOnly: true`. Bộ sinh snapshot `buildSnapshot` và bộ đọc `currentSnapshot` tự động từ chối và loại bỏ 100% dữ liệu có gắn cờ này khi chạy ở chế độ thật.

---

## 2. Bảng Tổng hợp Hợp đồng 8 Việc FABLE_B (V2-311 đến V2-318)

| Việc | Tên nâng cấp | Các trường snapshot mới | Kiểu dữ liệu | Quy tắc "Thiếu thì vắng mặt" |
| :--- | :--- | :--- | :--- | :--- |
| **V2-311** | Mức minh chứng & nhãn căn cứ | `evidence_level`, `label` | `string`, `string` | Không có bằng chứng kiểm nguồn còn hạn thì cả 2 trường vắng mặt; cấm bịa nhãn "Đã kiểm nguồn". |
| **V2-312** | Mã tốt nhất & giá sau mã | `best_coupon`, `price_after_coupon` | `object`, `integer` | Không có mã hợp lệ hoặc chưa đạt mức đơn tối thiểu thì cả 2 trường vắng mặt; cấm gán mã giả hoặc tự tính giá ảo. |
| **V2-313** | Món sinh viên dưới 50K | `under50k` | `boolean` (`true`) | Giá > 50.000đ hoặc chưa xác minh giá thực đơn thì trường vắng mặt; không để `false` hay gán bừa. |
| **V2-314** | Đánh giá, lượt bán & freeship | `rating`, `sold`, `freeship` | `number`, `integer`, `boolean` | Không có số liệu từ sàn có kèm `fieldEvidence` thì trường vắng mặt; cấm bịa sao 5.0 hay số bán giả. |
| **V2-315** | Suất còn & thời hạn kết thúc | `slots`, `expiring` | `integer`, `object` | Không có số tồn kho thật hoặc thiếu mốc giờ chính xác thì trường vắng mặt; cấm đồng hồ đếm lùi giả. |
| **V2-316** | Chuỗi lịch sử giá thật | `price_series` | `array<object>` | Dưới 2 mốc quan sát giá ở các thời điểm khác nhau thì trường vắng mặt; cấm vẽ chuỗi giá phẳng giả. |
| **V2-317** | Tín hiệu cộng đồng thật | `community` | `object` | Chưa có lượt bình chọn hoặc tương tác từ người dùng thật thì trường vắng mặt; cấm sinh số ảo. |
| **V2-318** | Poster, suất chiếu & độ tuổi rạp | `poster`, `next_showtime`, `rating_age` | `string`, `array<string>`, `string` | Lịch chiếu quá 24h hoặc thiếu poster/độ tuổi chính thức thì trường vắng mặt; cấm giữ suất cũ hôm trước. |

---

## 3. Đặc tả Chi tiết Từng Hợp đồng

### 3.1. V2-311 · Mức minh chứng và nhãn căn cứ (`evidence_level`, `label`)
- **Mục đích:** Khách hàng cần biết vì sao món này đáng tin và được kiểm chứng ở cấp độ nào (TL-01 Nấc 2: Tin).
- **Trường dữ liệu:**
  - `evidence_level`: Enum phân cấp minh chứng (`VERIFIED_OFFICIAL`, `VERIFIED_FEED`, `PRICE_OBSERVATION`, `EDITORIAL_FACT`).
  - `label`: Chuỗi tiếng Việt ngắn gọn mô tả căn cứ (ví dụ: `"Đã kiểm giá sàn và nguồn gốc"`, `"Đúng giá đáy 30 ngày"`).
- **Ca đủ dữ liệu:** Có liên kết nguồn sản phẩm, có `source.checkedAt` trong 72 giờ và qua truth-guard.
- **Ca thiếu dữ liệu:** Không có nguồn kiểm tra -> cả 2 trường vắng mặt (`undefined`).

### 3.2. V2-312 · Mã tốt nhất và giá sau mã (`best_coupon`, `price_after_coupon`)
- **Mục đích:** Tự động chọn 1 mã lợi nhất theo mức giỏ hàng (UX-03, CT-03) để khách thấy ngay số tiền tiết kiệm.
- **Trường dữ liệu:**
  - `best_coupon`: Đối tượng `{couponId, code, discount_vnd, min_spend_vnd, terms, expiresAt}`.
  - `price_after_coupon`: Số nguyên dương VND = `priceVnd - discount_vnd`.
- **Ca đủ dữ liệu:** Có deal còn hạn và có coupon cùng sàn/ngành thỏa mãn `priceVnd >= min_spend_vnd`.
- **Ca thiếu dữ liệu:** Không có coupon áp dụng được -> `best_coupon` và `price_after_coupon` vắng mặt.

### 3.3. V2-313 · Món giá rẻ sinh viên dưới 50K (`under50k`)
- **Mục đích:** Phục vụ trọng tâm tệp Sinh viên Đà Nẵng (KH-02, KH-03) tìm món ăn trưa, cà phê giá mềm.
- **Trường dữ liệu:**
  - `under50k`: Boolean `true` duy nhất.
- **Ca đủ dữ liệu:** Món ăn/uống tại Đà Nẵng có giá kiểm chứng `priceVnd <= 50000` -> `under50k: true`.
- **Ca thiếu dữ liệu:** Giá > 50.000đ hoặc chưa có giá niêm yết -> trường `under50k` vắng mặt.

### 3.4. V2-314 · Đánh giá thật, số đã bán và freeship (`rating`, `sold`, `freeship`)
- **Mục đích:** Bằng chứng thương mại từ sàn chính thức (CT-02, TL-04).
- **Trường dữ liệu:**
  - `rating`: Số thực từ 1.0 đến 5.0 (ví dụ `4.8`).
  - `sold`: Số nguyên dương lượt bán đã xác nhận (ví dụ `1250`).
  - `freeship`: Boolean `true` khi có chính sách hoặc mã miễn phí vận chuyển đi kèm.
- **Ca đủ dữ liệu:** Sàn cung cấp đầy đủ các chỉ số có kèm `fieldEvidence` và giờ quan sát còn hạn.
- **Ca thiếu dữ liệu:** Sàn không cung cấp hoặc chưa cào được -> từng trường tương ứng vắng mặt.

### 3.5. V2-315 · Suất còn và thời hạn kết thúc thật (`slots`, `expiring`)
- **Mục đích:** Tạo nhịp thúc đẩy quyết định mua bằng sự thật, tuân thủ nghiêm ngặt KC-04 (cấm đồng hồ giả).
- **Trường dữ liệu:**
  - `slots`: Số nguyên không âm chỉ số suất/tồn kho còn lại thật từ API đối tác.
  - `expiring`: Đối tượng `{expiring_at, countdown_seconds, exact: true}` với mốc kết thúc thật.
- **Ca đủ dữ liệu:** API đối tác báo rõ số lượng tồn kho và thời gian hết hạn chính xác.
- **Ca thiếu dữ liệu:** Không có số lượng tồn kho hoặc hạn không cố định -> cả 2 trường vắng mặt.

### 3.6. V2-316 · Chuỗi lịch sử giá thật (`price_series`)
- **Mục đích:** Minh bạch biến động giá quá khứ để chứng minh món đang ở giá đáy hoặc giảm thật (CT-01, UT-01).
- **Trường dữ liệu:**
  - `price_series`: Mảng tối thiểu 2 phần tử `[{observed_at, price_vnd, source_url}]` ở các thời điểm khác nhau.
- **Ca đủ dữ liệu:** Đã ghi nhận lịch sử quan sát giá qua ít nhất 2 lần quét feed hợp lệ.
- **Ca thiếu dữ liệu:** Món mới xuất hiện hoặc chỉ có 1 lần quan sát -> trường `price_series` vắng mặt.

### 3.7. V2-317 · Tín hiệu tương tác cộng đồng thật (`community`)
- **Mục đích:** Cảm giác web sống và có người khác tương tác thật (KC-03, TL-07).
- **Trường dữ liệu:**
  - `community`: Đối tượng `{verified_votes, helpful_count, unhelpful_count, last_voted_at}`.
- **Ca đủ dữ liệu:** Có dữ liệu bình chọn thực tế từ người dùng được ghi nhận trong inbox.
- **Ca thiếu dữ liệu:** Chưa có người dùng nào tương tác -> trường `community` vắng mặt.

### 3.8. V2-318 · Poster, suất chiếu tiếp theo và độ tuổi rạp phim (`poster`, `next_showtime`, `rating_age`)
- **Mục đích:** Cung cấp thông tin rạp phim Đà Nẵng đầy đủ và chính xác trong ngày (DN-03, DN-05).
- **Trường dữ liệu:**
  - `poster`: URL ảnh HTTPS chính thức của phim.
  - `next_showtime`: Mảng các mốc giờ chiếu hôm nay dạng ISO datetime có múi giờ.
  - `rating_age`: Nhãn phân loại độ tuổi theo quy chuẩn điện ảnh (`P`, `K`, `T13`, `T16`, `T18`, `C`).
- **Ca đủ dữ liệu:** Có lịch chiếu chính thức hôm nay còn hạn, có ảnh poster và nhãn độ tuổi.
- **Ca thiếu dữ liệu:** Không có lịch chiếu hôm nay hoặc thiếu poster/độ tuổi -> các trường tương ứng vắng mặt.

---

## 4. Kiểm thử Hợp đồng Tự động

1. **Bộ test chính:** `tests/fable-b-contract.test.mjs`
2. **Cơ chế tự động bỏ qua (Skip):**
   - Khi việc tương ứng trong V2-311..V2-318 chưa hoàn thành trong mã nguồn sản phẩm (`buildSnapshot`), bộ test tự động skip ca kiểm đó với lý do rõ ràng.
   - Khi một việc được hoàn thành và tích hợp vào snapshot builder, ca test tương ứng sẽ tự động chuyển sang trạng thái kích hoạt và kiểm chứng hợp đồng nghiêm ngặt.
3. **Cổng kiểm CI:** Test được tích hợp chạy trong workflow `feed-jobs.yml` để chặn mọi trường hợp vi phạm nguyên tắc "thiếu thì vắng mặt".
