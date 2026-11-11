# Ngân hàng dòng dẫn khối

`data/copy/lead-bank-v2.json` chứa `name: LEAD_BANK_V2` và mảng `entries`.
Mỗi mẫu có `id` duy nhất, `tone`, `situation`, `text`, `fields` bắt buộc.
Mỗi tone `first`, `return`, `rush`, `compare`, `browse` có ba biến thể cho
mỗi tình huống `morning`, `noon`, `afternoon`, `evening`, `lateNight`, `weekday`.
Các câu thực hiện chốt C5 (nội dung thật) và Q11 (hợp đồng dữ liệu cho máy).

Ba biến đều phải lấy từ cùng kệ, cùng lần quét:

- `count`: số món đủ bằng chứng về khoản bớt và còn hạn trong kệ, lớn hơn không.
- `top_saving`: khoản bớt lớn nhất của chính tập món được đếm, có nguồn và giờ
  quan sát; tiền định dạng `1.234.000đ`. Không suy từ giá gạch thiếu bằng chứng.
- `block`: tên ngắn có dấu của kệ; kiểm lại câu sau khi thay biến, tối đa 14 từ.

Thiếu trường hoặc bằng chứng thì không chọn mẫu. Không điền số mặc định.
Giờ dùng múi giờ Việt Nam và ranh giới của `situations()` hiện có: sáng từ
05:00, trưa từ 11:00, chiều từ 14:00, tối từ 18:00, khuya từ 22:00 đến trước
05:00. `weekday` chỉ dùng thứ hai đến thứ sáu. Tone `return` không khẳng định
giá đã giảm thêm so với lần trước; `compare` chỉ mời so trong kệ.

Test ngoại tuyến dựng câu với giá trị fixture, chạy `copyGate` thật và kiểm
ma trận, trường, độ dài cả khuôn lẫn đầu ra; các ca sửa hỏng phải bị bắt.
V2-386 kiểm thêm `toneGate` thật trên câu đã thay biến: giọng `first` tối đa
12 từ, `rush` tối đa 8 từ, các giọng còn lại vẫn tối đa 14 từ cho dòng dẫn.
Giọng vội dùng giờ ngắn; mẫu ngày thường lấy tình huống từ `situation`.
Test thử thêm từ thứ chín vào giọng vội và thêm từng câu mở bị cấm vào mọi
cặp giọng/giờ; cả hai loại sửa hỏng đều bị bắt. Chạy từ gốc repo:
`node --test tests/lead-bank-v2.test.mjs` và
`node --test --test-concurrency=1 "tests/*.test.*"`.
Trên Node 24 hiện tại, `node --test tests/` báo `MODULE_NOT_FOUND`; mẫu đường
dẫn trên chọn toàn bộ tệp test `.mjs` và `.cjs` ở thư mục `tests/`.
Chạy tuần tự để tránh tranh chấp khóa feed và ghi lịch sử giá trên Windows.

## Điểm tích hợp

Repo hiện dùng `LEAD_BANK` trong `lib/copy-bank.mjs`; `generateCopy()` trong
`scripts/copy-engine.mjs` chưa đọc tệp JSON mới. Luồng hiện tại là
`.github/workflows/feed-jobs.yml` → feed jobs → `runBuildSnapshot()` →
`generateCopy()` → `snapshot.copy.blockLeads`. Vì mục này chỉ cho sửa dữ liệu,
tài liệu và test, ngân hàng mới chưa tham gia luồng đó. Cần mục nối bộ chọn
đọc JSON, chọn tone/giờ, tính ba biến từ nguồn và giữ cổng xuất bản hiện có.
Sau khi nối, chỉ thêm mẫu qua JSON; quay lui bằng `git revert` commit của runner.
