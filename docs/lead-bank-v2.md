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

Các mẫu đã được rút gọn để tên kệ từ một đến bốn từ vẫn giữ giới hạn
14 từ sau khi thay biến. Khoản bớt luôn là mức tối đa trong tập món,
không phải lời hứa mọi món đều bớt bằng số đó. Test kiểm cả tên kệ
`Đồ dùng nhà bếp`; tên dài hơn vẫn phải kiểm câu sau khi thay biến.

Thiếu trường hoặc bằng chứng thì không chọn mẫu. Không điền số mặc định.
Giờ dùng múi giờ Việt Nam và ranh giới của `situations()` hiện có: sáng từ
05:00, trưa từ 11:00, chiều từ 14:00, tối từ 18:00, khuya từ 22:00 đến trước
05:00. `weekday` chỉ dùng thứ hai đến thứ sáu. Tone `return` không khẳng định
giá đã giảm thêm so với lần trước; `compare` chỉ mời so trong kệ.

Test ngoại tuyến dựng câu với giá trị fixture, chạy `copyGate` thật và kiểm
ma trận, trường, độ dài cả khuôn lẫn đầu ra; các ca sửa hỏng phải bị bắt.

## Điểm tích hợp

V2-385 chỉ nghiệm thu tiêu chí nội dung (1) của V2-345: ngân hàng JSON và
test ngoại tuyến. Không thêm hàm chạy thật, trường snapshot hay bộ chọn trong
mục này. Test đọc trực tiếp ngân hàng và gọi `copyGate` hiện có qua
`node --test tests/lead-bank-v2.test.mjs`; bộ test chung gọi lại bằng
`node --test tests/`. Test kiểm cả tình huống trong câu và khai báo trường sai
kiểu; ca cố ý đổi sáng thành trưa phải bị bắt.
Nếu Node trên Windows không nhận đối số thư mục `tests/`, chạy hai lệnh
`node --test "tests/**/*.test.mjs"` và `node --test "tests/**/*.test.cjs"`
để quét đầy đủ các tệp test của repo, không chạy các mô-đun fixture độc lập.

Repo hiện dùng `LEAD_BANK` trong `lib/copy-bank.mjs`; `generateCopy()` trong
`scripts/copy-engine.mjs` chưa đọc tệp JSON mới. Luồng hiện tại là
`.github/workflows/feed-jobs.yml` → feed jobs → `runBuildSnapshot()` →
`generateCopy()` → `snapshot.copy.blockLeads`. Vì mục này chỉ cho sửa dữ liệu,
tài liệu và test, ngân hàng mới chưa tham gia luồng đó. Cần mục nối bộ chọn
đọc JSON, chọn tone/giờ, tính ba biến từ nguồn và giữ cổng xuất bản hiện có.
Sau khi nối, chỉ thêm mẫu qua JSON; quay lui bằng `git revert` commit của runner.
