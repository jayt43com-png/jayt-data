# Hợp đồng dữ liệu FABLE_D — V2-331

Fixture trong `fixtures/fable-d/*.json` là dữ liệu tổng hợp, không phải số thật.
Mọi tệp có `fixtureOnly: true`; object chứa số có `source: "fixture"` và
`observed_at`. `source_ref: "fixture"` không xác nhận địa điểm hay chiến dịch thật.
Không dùng fixture làm đầu vào xuất bản. Test gọi `buildSnapshot` không bật
`allowFixtures` cho từng tệp để chứng minh bị chặn, kể cả cờ fixture lồng bên trong.
Snapshot cho phép mẫu chỉ phục vụ kiểm ngoại tuyến; `currentSnapshot` loại mẫu khỏi
đầu ra đọc. Không gọi mạng, D1 hay sửa mã sản phẩm.

Đã đọc `docs/DATA_CONTRACT.md`, schema và
`docs-argon/DA_CHOT_THIET_KE_JAYT.md` (Q11: giao diện đọc snapshot).
Checkout không có `FABLE_D.md`; ngưỡng dưới đây lấy từ mục V2-331 đã giao.

| Việc phụ trách | Trường / hành vi | Ngưỡng và ca thiếu | Kiểm trong checkout |
| --- | --- | --- | --- |
| V2-321 | `category_price_band`, `price_position` | Ít nhất 8 món có nguồn; 7 món hoặc min bằng max thì vắng mặt | 4 ca skip: chưa có hàm sản phẩm |
| V2-322 | `platform_lead_by_category` | Ít nhất 5 cặp; 4 cặp, cặp trùng hoặc quá hạn không tạo bằng chứng | 4 ca skip: chưa có hàm sản phẩm |
| V2-323 | geo-index | Tọa độ có nguồn; không đoán từ tên, không dùng null/0 thay tọa độ thiếu | 4 ca skip: chưa có hàm sản phẩm |
| V2-324 | push gating | Tối đa 1 tin/món/ngày và 3 tin/người/ngày; thiếu kênh thì không gửi | 4 ca skip: chưa có hàm sản phẩm |
| V2-325 | `week_timeline` | `now < at <= now + 7 ngày`; thiếu nguồn, đúng giờ hoặc quá giờ thì loại mốc | 4 ca đạt trên snapshot dựng bằng `buildSnapshot` |
| V2-326 | `best_hours` | Ít nhất 20 quan sát và 5%; 19 quan sát hoặc dưới 5% thì vắng mặt | 4 ca skip: chưa có hàm sản phẩm |
| V2-327 | link `/tu` | Bỏ ID lạ, tối đa 12 ID, không nhân đôi ID | 4 ca skip: chưa có hàm sản phẩm trong repo này |
| V2-328 | `ships_free_to_danang` | Chỉ true khi nguồn nêu rõ Đà Nẵng; thiếu thì vắng mặt, không false/null | 4 ca skip: chưa có hàm sản phẩm |
| V2-329 | `visitor48h` | Chỉ chọn địa điểm mở trong khung giờ; thiếu giá/nguồn thì bỏ khung | 4 ca đạt trên đầu ra `visitor48h(dayStart, snapshot)` |

Mỗi việc đã có mã được kiểm ca dương, âm, biên thời gian và tải 200 mục lỗi.
Timeline không có mốc trả mảng rỗng theo hợp đồng sản phẩm hiện có; lịch trình
trả `days[].slots` rỗng, không phải object `day_1/day_2` trong mẫu mô tả cũ.
Các trường/hàng bị loại vắng mặt trên đầu ra, không điền số hay ô giả.
Fixture `full_data` / `missing_data` của việc chưa có mã là mô tả hợp đồng,
không phải kết quả chạy. Không báo ca sản phẩm đạt bằng cách assert JSON đó.
Khi việc tương ứng hoàn tất, thay ca skip bằng lời gọi thật và assert đầu ra;
không dùng việc schema có một khóa để tự kết luận job đã được nối.

## Chạy và tự động

`node --test tests/fable-d-contract.test.mjs`: 47 ca, 19 đạt, 28 skip có lý do.
`node --check tests/fable-d-contract.test.mjs`: kiểm cú pháp.
`node qa/so-co-nguon.cjs fixtures/fable-d`: 11 tệp đạt cổng nguồn.
Chạy toàn bộ test bằng `node scripts/test-offline.mjs`: runner hiện có sao chép repo
vào thư mục tạm, quét `tests/**/*.test.*` (cả MJS và CJS), chạy tuần tự để tránh
tranh mutex PowerShell, rồi dọn bản sao. Không bỏ test lỗi để lấy kết quả xanh.
`node --test tests/` tại đây báo `MODULE_NOT_FOUND` vì nhận thư mục như module.

1. Node test runner nạp trực tiếp `tests/fable-d-contract.test.mjs`; test gọi
   `buildSnapshot`, `currentSnapshot` và `visitor48h` có sẵn. Không thêm hàm sản phẩm.
2. `.github/workflows/purchase-latency.yml` đã gọi `testOffline()` từ
   `scripts/test-offline.mjs` trước bước đo thật, theo cron `17 */6 * * *`.
   Pattern mặc định `tests/**/*.test.*` tự nạp test FABLE_D. Ca kiểm nối dây đọc
   cả workflow, runner và tên tệp thật để bắt khi đường gọi này mất đi.
   Đây là đường tự động có sẵn; chưa xác nhận một lượt chạy trên mây.
   Bước cổng trong `feed-jobs.yml` vẫn liệt kê tệp riêng; việc phụ trách workflow
   cần thêm test này khi các việc tương ứng hoàn tất. Mục này không sửa workflow.
3. Đầu ra kiểm nằm trong bộ nhớ, chỉ Node test runner đọc; không ghi snapshot thật.
   `build-snapshot.mjs` gọi `buildWeekTimeline` để sinh `week_timeline`; fixture chỉ
   kiểm luồng đó với cờ an toàn. Không đưa trường thử vào schema hay giao diện.
4. Quay lui bằng `git revert` commit của runner; không đổi workflow, D1 hay `/go`.

Đã thử làm sai kỳ vọng giá từ 35000 thành 35001 trên bản module trong bộ nhớ:
test dương visitor48h thất bại (tiến trình con thoát 1); tệp gốc không bị đổi.
Cần kiểm thật: runner nối và chạy cổng FABLE_D trên mây khi các việc phụ trách hoàn tất.

## Bằng chứng cách ly fixture

Các ca bổ sung gọi `buildSnapshot` trên từng `full_data`, `missing_data` và
`snapshot_input`; cả ba đều bị chặn khi không bật `allowFixtures`.
Bỏ cờ ngoài rồi bọc các mẫu trong mảng vẫn bị chặn; 200 mẫu lồng sâu cũng vậy.
Snapshot mẫu dựng offline qua schema khi cho phép fixture, nhưng chính snapshot
đó bị `validateSnapshot` từ chối với `SNAPSHOT_CLOCK_OR_FIXTURE` ở chế độ thật.
Không thêm thuật toán thay thế hay trường sản phẩm để làm test xanh.
