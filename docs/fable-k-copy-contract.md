# Hợp đồng câu chữ FABLE_K — V2-356

Chỉ kiểm ngoại tuyến: `fixtures/fable-k/snapshot-input.json` chứa đầu vào tổng hợp;
`fixtures/fable-k/gates.json` chứa ngưỡng và câu thử cổng. Cả hai có
`fixtureOnly: true`, `source: "fixture"`, `observed_at`. Không phải bằng chứng giá,
mã hay affiliate thật. Các URL nguồn nằm trong đầu vào riêng; đường hành động
trên snapshot được dựng bằng registry `/go/snapshot-...` hiện có.

Đã đọc `docs-argon/DA_CHOT_THIET_KE_JAYT.md`: tuân thủ Q11, kiểm đầu ra snapshot;
không đổi giao diện hay bỏ kệ (C7). `FABLE_K_NGON_TU.md` không có trong checkout
này. Bảng dưới dựa trên yêu cầu V2-356 và các bộ sinh/cổng đang có, không thay
thế tài liệu thiết kế còn thiếu. Không thêm trường schema hay mã sản phẩm.

| Trường/quy tắc | Việc phụ trách / mã hiện có | Ngưỡng và hành vi thiếu | Bằng chứng ngoại tuyến |
| --- | --- | --- | --- |
| `copy.tips`, `tip-v2:platformCoupons` | FABLE_K ngân hàng/trigger; `data/copy/tip-bank-v2.json`, `generateCopy` | `n > 0`, `max > 0`; chỉ mã PUBLISHED, toàn sàn, đủ điều kiện đã biết; thiếu trường thì vắng mẹo | Dương: 1 mã, 20.000đ; âm: thiếu từng điều kiện; biên: 0, rỗng, hết hạn đúng giờ; tải: 100 mã thiếu + 1 mã đúng |
| `copy.cards[id].evidence/reason` | FABLE_K thẻ; `homepageCopy` trong copy-engine | Nguồn có nhãn, giờ không ở tương lai, tuổi <72 giờ, hạn > giờ dựng; evidence ≤6 từ, reason ≤22 từ; thiếu nguồn thì loại thẻ và món | Dương: giá 100.000đ; âm: thiếu nhãn/giờ; biên: trùng id khác giá, hết hạn; tải: 200 nguồn lỗi |
| `copy.states[shelfId].empty/error` | FABLE_K trạng thái; `STATE_BANK`, `coverageGate` | Mọi kệ, cả kệ có món và kệ rỗng; ≤2 câu; lối ra chỉ tới kệ có món thật | Đủ khóa theo mọi shelf; xóa từng empty/error bị chặn; tất cả rỗng; tất cả nguồn lỗi |
| `copy.meta.checked_label` | V2-343; `checkedLabel`, `newestCheck` | Tuổi ≤3 giờ, không ở tương lai; quá 1 mili giây thì bỏ meta, không in giờ thay thế | Nhãn Việt Nam chính xác; thiếu/sai; đúng 3 giờ và quá 1 mili giây; 200 giờ cũ |
| Độ dài | FABLE_K cổng; `lengthGate` | Hero ≤22 từ, dẫn ≤14, mẹo ≤22, nút ≤3 (+giá), evidence ≤6; trạng thái ≤2 câu | Đúng ngưỡng, rỗng, vượt 1 từ/câu, 200 câu lỗi; giá 1.234.000đ không bị đếm thành nhiều câu |
| Từ cấm/giọng | FABLE_K cổng; `copyGate`, `toneGate` | Danh sách trong gates.json; kiểm nguyên từ, dấu tiếng Việt và không dấu; không tự hứa lợi ích | Từng từ viết hoa/không dấu; câu đúng; Photoshop không bị chặn nhầm; tải nhiều câu lỗi |
| Khuôn ngân hàng | FABLE_K ngân hàng; `renderCopy` | Chỉ khuôn đã có; thiếu giá trị hoặc variant sai trả null | So câu đúng giá trị cụ thể; thiếu max, variant -1; mẹo snapshot khớp khuôn đã chọn |
| Cách ly số thật | V2-356; `buildSnapshot`, `validateSnapshot`, `currentSnapshot` | Không allowFixtures: từ chối cờ ở ngoài và lồng sâu; đường đọc thật loại món/mẹo mẫu | Từng JSON bị từ chối; bản mẫu đạt schema khi có registry fixture; cờ con; 200 cờ lồng sâu |

Mỗi JSON mới còn qua `jsonIssues` của `qa/so-co-nguon.cjs` ngay trong bộ test;
các số quan sát phải có đủ cặp nguồn và giờ theo quy tắc của cổng.

Test chạy trực tiếp trên đầu ra `buildSnapshot` và `generateCopy`, không viết bộ
sinh thay thế. Ca kiểm cổng gọi đúng cổng sản phẩm. Các ca âm không cho phép
giá trị mặc định thay trường thiếu. Đã thử làm hỏng: xóa `states.deals.empty`
và cho câu “Deal sốc” qua cổng; assertion phát hiện lỗi. Một tiến trình riêng
đổi điều kiện tuổi `>3 giờ` thành `>=3 giờ` qua loader trong bộ nhớ; assertion
nhãn đúng ba giờ phải thất bại. Không sửa mã sản phẩm trên đĩa.

Các hợp đồng nêu trên đều có mã nên hiện không skip. Khi bổ sung ca cho việc
chưa có mã, dùng `test(..., {skip: 'V2-xxx: thiếu bộ sinh/trường cụ thể'}, ...)`;
ghi rõ việc phụ trách và bỏ skip khi bộ sinh được nối. Không skip bằng cách
bắt mọi exception hay giấu lỗi cổng đang có.

| Xong khi | Bằng chứng trong `tests/fable-k-contract.test.mjs` |
| --- | --- |
| (1) Hợp đồng xanh | 35 ca đạt, 0 skip; gọi bộ dựng/cổng sản phẩm |
| (2) Cách ly fixture | Nhóm `fixture:` kiểm từng JSON, cờ con, tải nhiều, schema và đường đọc thật |
| (3) Trường, việc, ngưỡng | Bảng hợp đồng ở trên ánh xạ từng trường tới bộ sinh, cổng và ngưỡng |
| (4) Số đạt/skip | TAP từ lệnh riêng: `tests 35`, `pass 35`, `skipped 0` |

## Chạy và nối tự động

```sh
node --test tests/fable-k-contract.test.mjs
node --check tests/fable-k-contract.test.mjs
node scripts/test-offline.mjs
```

`node --test tests/` không được Node 24.18.0 trên Windows nhận là glob: báo
MODULE_NOT_FOUND cho thư mục tests. Dùng runner sẵn có để quét toàn bộ
`tests/**/*.test.*`, chạy node --test trong các bản sao tạm, tránh test cũ ghi
cache vào checkout. Không thêm file chạy, báo cáo hay workflow.

1. Ai gọi: `scripts/test-offline.mjs` quét `tests/**/*.test.*`, tự nhận
   `tests/fable-k-contract.test.mjs`; test gọi các hàm sản phẩm nhập ở đầu file.
2. Khi chạy: `.github/workflows/purchase-latency.yml` gọi `testOffline()` theo
   lịch `17 */6 * * *` và khi dispatch. `feed-jobs.yml` hiện liệt kê từng test,
   chưa gọi riêng bộ FABLE_K. Khi việc tương ứng xong, cần bổ sung lệnh test
   trên vào bước cổng trước xuất bản; mục này chỉ cho tạo fixture/test/docs
   nên không sửa workflow. Không tuyên bố feed-jobs đã chạy bộ mới.
3. Đầu ra: chỉ kết quả test ở stdout và snapshot trong bộ nhớ; không ghi D1,
   không xuất fixture vào src/state. `buildSnapshot` đang gọi `generateCopy`
   để sinh copy.*; các assertion đọc chính các trường đó.
4. Quay lui: runner tạo commit; `git revert` commit đó bỏ bộ fixture/test/docs.

Cần kiểm thật: đối chiếu FABLE_K_NGON_TU.md khi có trong repo; runner xác nhận
bước cổng feed-jobs gọi bộ hợp đồng trước khi phát hành việc tương ứng. Fixture
không chứng minh giá, mã hoặc chuỗi chuyển hướng affiliate ngoài production.
