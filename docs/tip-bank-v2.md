# Ngân hàng mẹo V2-346

`data/copy/tip-bank-v2.json` chép ý nghĩa 30 dòng FABLE_K mục 3 theo
đặc tả V2-346. Đây là khuôn chữ, không phải bản ghi giá thực tế.
`template` là mảng biến thể theo hợp đồng `templateBank` hiện có; mỗi biến thể
dùng đúng `fields`. `numberFields` chỉ rõ biến nào mang số, tiền, ngày hoặc giờ.
`tones` dùng tên giọng của đặc tả: `tiet-kiem`, `chot-nhanh`.

Mỗi biểu thức `trigger` của `tip-01` đến `tip-30` mô tả điều kiện trên ngữ cảnh
snapshot và các đầu vào có nguồn; không phải JavaScript để thực thi bằng eval.
Điều kiện chung khi triển khai bộ chọn: mọi trường bắt buộc phải có giá trị đúng
kiểu; mọi phép so phải cùng món/mẫu và cùng nguồn khi so lịch sử; mọi số phải
có nguồn và giờ quan sát còn hiệu lực. Null không phải số 0. Mã phải đúng
voucher_id, scope, shop, danh mục và khách đủ điều kiện; mã quá 24 giờ không
kiểm lại hoặc hết hạn không được dùng. Giảm phần trăm phải có trần; phí ship
không trừ vào giá món. Chỉ số đếm phải loại trùng danh tính.

Mốc mẹo 2 là gap không vượt 20% giỏ hiện tại. Mẹo 3 cần ít nhất 7 điểm trong
30 ngày, không nói thấp nhất mọi nơi. Mẹo 8 không dùng hạn làm mới thay hạn
mã thật. Mẹo 30 chỉ một lần trên trang, tuổi snapshot từ 0 đến đúng 3 giờ;
quá mốc hoặc thời gian tương lai thì ẩn. Tên món/quán dài cần rút từ nguồn
hoặc ẩn câu khi `lengthGate` không đạt, không cắt mất điều kiện.

Các chỉnh câu so với bảng: thêm `days` (30) ở mẹo 3, `min_spend` ở mẹo 7 và
`date` ở mẹo 26 để có số có nghĩa. Giữ nguyên tập trường giữa các biến thể.
Mẹo 26 bỏ suy đoán 0h khi lịch chỉ có ngày. Mẹo 29 là ngoại lệ không số có
`noNumberReason`, bỏ lời hứa 1 giây chưa đo. Mẹo 24 nói “mở mua” vì log /go
không chứng minh đã mua. Mẹo 21 không coi số mua là số đánh giá.
Mẹo 17, 20, 22, 24 có cờ chờ trường; mẹo 22 cần thêm phê duyệt. Cờ không
cho phép tạo giá trị thay thế khi thiếu nguồn.

## Đường gọi hiện có và giới hạn phạm vi

- `lib/copy-bank.mjs:1,41` nhập JSON, `templateBank` và `renderCopy` đọc mọi
  mảng khuôn mới. Test dựng cả 30 mẹo qua chính đường đọc này.
- `scripts/copy-engine.mjs:244` duyệt ngân hàng trong `generateCopy`;
  `scripts/build-snapshot.mjs` gọi nó và ghi `snapshot.copy.tips`.
  `.github/workflows/feed-jobs.yml:184` gọi cloud-feed-jobs theo lịch hai giờ.
- Bộ chọn hiện chỉ tính `platform`, `n`, `max`. Giữ mục `platformCoupons`
  cùng hợp đồng trigger object và 5 biến thể để không mất mẹo tự động sẵn có.
  30 biểu thức mô tả mới không được bộ chọn hiện tại thực thi; test chứng minh
  chúng không sinh từ đầu vào thiếu trường. Chưa nối bộ đánh giá 30 trigger
  vào kỳ quét thật; việc đó cần mục sửa lõi riêng, ngoài phạm vi chỉ dữ liệu.
- Đầu ra đang hoạt động vẫn là `snapshot.copy.tips`; không thêm trường snapshot,
  không sửa schema hoặc mã lõi. Quay lui bằng git revert commit runner tạo.

Kiểm offline: `node --test tests/tip-bank-v2.test.mjs` và
`node --test tests/tip-triggers.test.mjs`, sau đó toàn bộ `node --test tests/`.
Fixture chỉ nằm ở `tests/fixtures/v2-346/`, có nguồn fixture và giờ quan sát.
Test đột biến thay câu bằng mỗi giá hiện tại hoặc thêm chữ cấm rồi xác nhận
hợp đồng bắt lỗi; không sửa tệp dữ liệu để ép test qua.
Các tệp mới là tài liệu hợp đồng, fixture và test tương ứng, cần để kiểm
ngân hàng bằng đầu ra `renderCopy` và `buildSnapshot`. Không đổi thiết kế
theo C3/C6; giữ sự thật theo C5 và nêu rõ giới hạn tự động theo Q11.
