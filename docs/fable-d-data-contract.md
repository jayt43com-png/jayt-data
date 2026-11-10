# Hợp đồng Dữ liệu FABLE_D · Nâng cấp Snapshot (V2-321 đến V2-329)

> **Mã công việc:** V2-331  
> **Áp dụng cho:** Kho dữ liệu `jayt-data` và các luồng xuất bản snapshot `site-snapshot-v1`  
> **Bộ nâng cấp:** FABLE_D (V2-321 đến V2-329)  
> **Nguyên tắc tối cao:** **"Thiếu thì vắng mặt, không bịa"** (Zero Hallucination / Sourced Truth)

---

## 1. Triết lý Dữ liệu và Luật Cứng JayT

Tuân thủ nguyên văn chỉ thị của Chủ tịch tại `docs-argon/DA_CHOT_THIET_KE_JAYT.md`, `FABLE_D.md` và tôn chỉ "Mỗi ngày chọn đáng tiền":

1. **Tuyệt đối không bịa số:** Mọi con số phân vị giá, chênh lệch giữa các sàn, tọa độ địa lý, giờ vàng săn sale, lịch trình du khách, và điều kiện vận chuyển phải bắt nguồn từ dữ liệu nguồn xác minh (datafeed đối tác, API chính thức, sổ tay biên tập Đà Nẵng đã kiểm chứng trong vòng 24–72 giờ).
2. **Quy tắc "Thiếu thì vắng mặt":** Khi dữ liệu nguồn thiếu, chưa qua kiểm toán, không đạt ngưỡng tối thiểu hoặc quá hạn, trường dữ liệu tương ứng **hoàn toàn vắng mặt** (`undefined`, không nằm trong JSON output của item/snapshot), tuyệt đối không gán giá trị mặc định (như 0, null, false, tọa độ giả `0,0`, dải giá ước tính, hay ô trống giả).
3. **Cách ly mẫu thử tuyệt đối (`fixtureOnly: true`):** Mọi tệp mẫu thử dùng cho phát triển và kiểm thử ngoại tuyến (`fixtures/fable-d/*.json`) bắt buộc phải mang cờ `fixtureOnly: true`. Bộ sinh snapshot `buildSnapshot` và bộ đọc `currentSnapshot` tự động từ chối và loại bỏ 100% dữ liệu có gắn cờ này khi chạy ở chế độ thật.

---

## 2. Bảng Tổng hợp Hợp đồng 9 Việc FABLE_D (V2-321 đến V2-329)

| Việc | Tên nâng cấp | Các trường snapshot mới | Kiểu dữ liệu | Ngưỡng & Quy tắc "Thiếu thì vắng mặt" |
| :--- | :--- | :--- | :--- | :--- |
| **V2-321** | Chuẩn giá theo ngành | `category_price_band`, `price_position` | `object`, `string` | Ngưỡng: Tiểu mục có `≥ 8` món thật có bằng chứng; dải `min < max`. Dưới 8 món hoặc dải sai thì cả 2 trường vắng mặt (`undefined`). |
| **V2-322** | Sàn nào rẻ tuần này | `platform_lead_by_category` | `object` | Ngưỡng: Tiểu mục có `≥ 5` cặp so sánh thật tươi `≤ 72h` ở `≥ 2` sàn. Dưới 5 cặp thì trường vắng mặt; cấm thiên vị sàn. |
| **V2-323** | Địa điểm Gần tôi | `lat`, `lng`, `district`, `source_ref` | `number`, `number`, `string`, `string` | Tọa độ phải có nguồn và trong khung Đà Nẵng (15.9–16.2 lat, 108.1–108.3 lng). Thiếu tọa độ nguồn thì `lat`/`lng` vắng mặt (cấm null, cấm 0). |
| **V2-324** | Nền nhắc chạm đáy | `push_notification` | `object` | Gating cứng: Tối đa 1 tin/món/ngày và 3 tin/ngày/người. Chưa chạm đáy 30 ngày, thiếu mã hoặc thiếu kênh/khóa VAPID thì tự im lặng (vắng mặt). |
| **V2-325** | Tuần này ở Đà Nẵng | `week_timeline` | `array<object>` | Mốc trong 7 ngày tới, có `source_ref`. Mốc quá giờ tự rơi (`at < now`); mốc thiếu nguồn bị loại bỏ (vắng mặt). |
| **V2-326** | Giờ vàng thật | `best_hours` | `object` | Ngưỡng: `≥ 20` quan sát, rẻ hơn `≥ 5%` trung vị ngày, lịch sử `≥ 30 ngày`. Dưới ngưỡng thì trường vắng mặt; cấm bịa giờ. |
| **V2-327** | Gửi Tủ qua link sống | `resolved_items` | `array<object>` | Tối đa 12 ID (quá 12 bị cắt). ID lạ không có trong snapshot bị loại bỏ; món hết deal trả trạng thái `EXPIRED` kèm 1 món tương đương. |
| **V2-328** | Freeship về Đà Nẵng | `ships_free_to_danang` | `boolean` (`true`) | Chỉ xuất hiện khi feed/nguồn chính thức nêu rõ phạm vi Đà Nẵng. Không nêu rõ thì trường vắng mặt (cấm `false`, cấm `null`). |
| **V2-329** | Du khách 48 giờ | `visitor48h` | `object` | Không có mục ngoài giờ mở cửa; mọi mục có `source_ref` và giá. Quán đóng cửa trong khung giờ hoặc thiếu nguồn thì khung giờ đó vắng mặt. |

---

## 3. Đặc tả Chi tiết Từng Hợp đồng

### 3.1. V2-321 · Chuẩn giá theo ngành (`category_price_band`, `price_position`)
- **Mục đích:** Giúp khách biết món mình xem đang ở mức rẻ, vừa hay đắt so với mặt bằng chung cùng ngành.
- **Trường dữ liệu:**
  - `category_price_band`: Đối tượng `{min, max, n, as_of}` biểu thị phân vị 25% (min) và 75% (max) của các món cùng tiểu mục có bằng chứng giá thật.
  - `price_position`: Phân loại vị trí giá của món (`"rẻ"` nếu `< min`, `"vừa"` nếu nằm trong khoảng `[min, max]`, `"đắt"` nếu `> max`).
- **Ngưỡng kích hoạt:** Tiểu mục phải có ít nhất **8 món** (`n >= 8`) có bằng chứng giá thật (`SAME_LISTING_SAME_OBSERVATION`) và dải giá hợp lệ (`min < max`).
- **Ca đủ dữ liệu:** Tiểu mục có 8 món trở lên -> `category_price_band` và `price_position` xuất hiện chính xác.
- **Ca thiếu dữ liệu:** Dưới 8 món hoặc dải bất thường (`min >= max`) -> cả 2 trường **hoàn toàn vắng mặt** (`undefined`).

### 3.2. V2-322 · Sàn nào rẻ tuần này (`platform_lead_by_category`)
- **Mục đích:** Cung cấp thông tin khách quan sàn nào đang có lợi thế giá ở từng ngành hàng trong tuần.
- **Trường dữ liệu:**
  - `platform_lead_by_category[category]`: Đối tượng `{platform, median_gap_vnd, pairs, as_of}`.
- **Ngưỡng kích hoạt:** Tiểu mục phải có ít nhất **5 cặp so sánh giá thật** (`pairs >= 5`) giữa ít nhất 2 sàn đối tác, với dữ liệu tươi trong vòng **72 giờ**.
- **Ca đủ dữ liệu:** Có từ 5 cặp so sánh tươi trở lên -> xuất hiện sàn dẫn đầu kèm chênh lệch trung vị VND.
- **Ca thiếu dữ liệu:** Dưới 5 cặp hoặc dữ liệu quan sát cũ hơn 72 giờ -> trường **hoàn toàn vắng mặt** (`undefined`).

### 3.3. V2-323 · Dữ liệu địa điểm Gần tôi (`lat`, `lng`, `district`, `source_ref`)
- **Mục đích:** Phục vụ tính năng tìm điểm ăn uống, cà phê, rạp chiếu phim gần vị trí khách tại Đà Nẵng.
- **Trường dữ liệu:**
  - `lat`, `lng`: Tọa độ GPS (số thực).
  - `district`: Quận thuộc Đà Nẵng (`"Hải Châu"`, `"Thanh Khê"`, `"Ngũ Hành Sơn"`, `"Liên Chiểu"`, `"Sơn Trà"`, `"Cẩm Lệ"`).
  - `source_ref`: Đường dẫn truy vết nguồn gốc (ví dụ: `docs/so-quan-an-da-nang.md#L45`).
- **Ngưỡng kích hoạt:** Tọa độ phải nằm trong khung Đà Nẵng (`15.9 <= lat <= 16.2` và `108.1 <= lng <= 108.3`) và có `source_ref` xác thực.
- **Ca đủ dữ liệu:** Sổ nguồn có ghi nhận tọa độ GPS -> `lat` và `lng` xuất hiện đầy đủ.
- **Ca thiếu dữ liệu:** Sổ nguồn không ghi tọa độ -> `lat` và `lng` **hoàn toàn vắng mặt** (`undefined`), tuyệt đối không gán `null`, `0` hay đoán tọa độ từ tên quán.

### 3.4. V2-324 · Nền nhắc chạm đáy và đẩy thông báo (`push_notification`)
- **Mục đích:** Báo cho khách khi món đã lưu giảm về mức thấp nhất 30 ngày hoặc có mã mới, không làm phiền khách.
- **Trường dữ liệu:**
  - `push_notification`: Đối tượng `{status, title, body, sent_at}`.
- **Ngưỡng kích hoạt (Gating cứng):**
  - Tối đa **1 thông báo / món / ngày**.
  - Tối đa **3 thông báo / ngày / người dùng**.
  - Điều kiện: Giá giảm chạm đáy 30 ngày (`PRICE_MIN_30D`) hoặc có mã mới áp được (`BEST_COUPON_AVAILABLE`).
  - Phải có khóa VAPID hợp lệ.
- **Ca đủ dữ liệu:** Thỏa mãn điều kiện giá/mã và chưa vượt trần trong ngày -> thông báo được tạo và gửi (`status: "SENT"`).
- **Ca thiếu dữ liệu / Bị chặn:** Đã gửi 1 tin cho món này hôm nay, hoặc người dùng đã nhận đủ 3 tin trong ngày, hoặc thiếu khóa VAPID -> hệ thống tự im lặng, trường `push_notification` **hoàn toàn vắng mặt**.

### 3.5. V2-325 · Dòng thời gian Tuần này ở Đà Nẵng (`week_timeline`)
- **Mục đích:** Tổng hợp các mốc săn sale, sự kiện thành phố, phim mới và ngày lương trong tuần.
- **Trường dữ liệu:**
  - `week_timeline`: Mảng các mốc `{at, kind, label, source_ref}` với `kind` thuộc `["sale", "event", "movie", "payday"]`.
- **Ngưỡng kích hoạt:** Mốc thời gian phải nằm trong **7 ngày tới** theo giờ Việt Nam và có `source_ref` kiểm chứng.
- **Ca đủ dữ liệu:** Mốc thời gian tương lai có nguồn xác minh -> xuất hiện trong timeline theo thứ tự thời gian tăng dần.
- **Ca thiếu dữ liệu:** Mốc đã quá giờ (`at < now`) tự động rơi khỏi danh sách; mốc thiếu nguồn bị loại bỏ (vắng mặt).

### 3.6. V2-326 · Dữ liệu Giờ vàng thật (`best_hours`)
- **Mục đích:** Chỉ ra khung giờ thực sự có giá rẻ hơn cho từng ngành hàng trên từng sàn dựa trên dữ liệu lớn.
- **Trường dữ liệu:**
  - `best_hours`: Đối tượng `{hours, day_of_week, median_gap_pct, n, as_of}`.
- **Ngưỡng kích hoạt:**
  - Tích lũy tối thiểu **30 ngày lịch sử giá**.
  - Tối thiểu **20 quan sát** (`n >= 20`) trong khung giờ đó.
  - Mức giá trung vị rẻ hơn tối thiểu **5%** (`median_gap_pct >= 5.0%`) so với các giờ khác trong ngày.
- **Ca đủ dữ liệu:** Thỏa mãn đủ 3 điều kiện trên -> `best_hours` xuất hiện.
- **Ca thiếu dữ liệu:** Dưới 20 quan sát, chênh lệch dưới 5%, hoặc lịch sử dưới 30 ngày -> trường `best_hours` **hoàn toàn vắng mặt** (`undefined`).

### 3.7. V2-327 · Nền Gửi Tủ qua link sống (`/tu`)
- **Mục đích:** Chia sẻ danh sách món trong tủ đồ lên Zalo/mạng xã hội với giá và mã luôn cập nhật theo thời gian thực.
- **Trường dữ liệu:**
  - `resolved_items`: Mảng các mục được giải quyết `{id, title, priceVnd, best_coupon, goPath, status}`.
- **Ngưỡng kích hoạt:**
  - Tối đa **12 ID** được giải quyết trong 1 liên kết.
  - ID lạ (không có trong snapshot hiện hành) tự động bị bỏ qua.
  - Món đã hết hạn trả về trạng thái `EXPIRED` kèm 1 món thay thế (`similar_item`).
- **Ca đủ dữ liệu:** Các ID hợp lệ còn hạn -> giải quyết đầy đủ giá và link affiliate `/go`.
- **Ca thiếu dữ liệu:** Liên kết chỉ chứa ID lạ hoặc rác -> `resolved_items` **hoàn toàn vắng mặt** (`undefined`), không lỗi và không lưu thông tin cá nhân.

### 3.8. V2-328 · Kiểm nguồn Freeship về Đà Nẵng (`ships_free_to_danang`)
- **Mục đích:** Gắn huy hiệu miễn phí vận chuyển về Đà Nẵng một cách trung thực nhất.
- **Trường dữ liệu:**
  - `ships_free_to_danang`: Boolean `true` duy nhất.
- **Ngưỡng kích hoạt:** Datafeed đối tác hoặc văn bản chính sách giao hàng của nhà bán hàng nêu rõ điều kiện miễn phí vận chuyển về khu vực Đà Nẵng.
- **Ca đủ dữ liệu:** Có bằng chứng rõ ràng về giao hàng Đà Nẵng -> `ships_free_to_danang: true`.
- **Ca thiếu dữ liệu:** Nguồn chỉ freeship chung chung toàn quốc hoặc không nêu rõ phạm vi -> trường **hoàn toàn vắng mặt** (`undefined`), cấm gán `false` hay `null`.

### 3.9. V2-329 · Lịch trình Du khách 48 giờ (`visitor48h`)
- **Mục đích:** Gợi ý lịch trình 2 ngày ăn uống, tham quan, giải trí hợp túi tiền tại Đà Nẵng.
- **Trường dữ liệu:**
  - `visitor48h`: Đối tượng phân theo `day_1`, `day_2` với các buổi (sáng, trưa, chiều, tối).
- **Ngưỡng kích hoạt:**
  - **Không có mục ngoài giờ mở cửa:** Địa điểm phải đang trong khung giờ phục vụ của buổi đó.
  - 100% địa điểm/hoạt động phải có `source_ref` và thông tin chi phí ước tính.
- **Ca đủ dữ liệu:** Các địa điểm mở cửa đúng giờ và có nguồn đầy đủ -> hiển thị trong lịch trình.
- **Ca thiếu dữ liệu:** Quán đóng cửa trong khung giờ hoặc thiếu nguồn/giá -> khung giờ đó **hoàn toàn vắng mặt** (`undefined`), không tạo ô trống giả "Tùy chọn".

---

## 4. Kiểm thử Hợp đồng Tự động

1. **Bộ test chính:** `tests/fable-d-contract.test.mjs`
2. **Cơ chế Skip tự động:**
   - Khi việc tương ứng trong V2-321..V2-329 chưa hoàn thành trong mã nguồn sản phẩm (`site-snapshot-v1.schema.json` hoặc `buildSnapshot`), bộ test tự động skip ca kiểm đó với lý do rõ ràng.
   - Khi một việc được hoàn thành và tích hợp vào snapshot builder, ca test tương ứng sẽ tự động chuyển sang trạng thái kích hoạt và kiểm chứng hợp đồng nghiêm ngặt.
3. **Cổng kiểm CI:** Test được tích hợp chạy trong workflow `feed-jobs.yml` để chặn mọi trường hợp vi phạm nguyên tắc "thiếu thì vắng mặt".
