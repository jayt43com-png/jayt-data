# Hợp đồng dữ liệu FABLE_B — V2-320

Bộ số tổng hợp phục vụ kiểm thử ngoại tuyến, không chứng minh dữ liệu ngoài đời. Mọi JSON trong `fixtures/fable-b/` có `fixtureOnly: true`. Các bộ đầu vào mới có `source: "fixture"`, `observed_at` và đồng hồ cố định. Test không gọi mạng, D1 hay xuất snapshot ra ổ đĩa.

`full_data` là đầu vào của `buildSnapshot`, không phải item đầu ra tự viết. `missing_data` chứa đầu vào độc lập cho từng trường bị thiếu. `expected` chỉ là giá trị đối chiếu. Mọi phép khẳng định nghiệp vụ chạy trên snapshot do mã sản phẩm dựng; không lấy trường đầu vào làm bằng chứng đầu ra.

| Việc phụ trách | Trường và vị trí thực tế | Đủ dữ liệu | Thiếu thì vắng mặt; biên kiểm |
| --- | --- | --- | --- |
| V2-311 | item.evidence_level, item.label | Minh chứng giá cùng món, nguồn và giờ kiểm | Thiếu minh chứng tương ứng thì không có khóa. Hiện chưa có trong schema: 8 ca skip ghi rõ tên trường. |
| V2-312 | item.best_coupon, item.price_after_coupon | Mã định danh riêng, phạm vi, điều kiện và nguồn; giá sau mã đúng | Thiếu mã/điều kiện thì không xuất hai trường; không mặc định giá hoặc mã. Hiện chưa có trong schema: 8 ca skip. |
| V2-313 | snapshot.under50k | Danh sách id món có bằng chứng, giá dương dưới 50.000 và affiliate, tối thiểu 8 món | Thiếu minh chứng không có id trong danh sách; biên 7/8 món. Hợp đồng v1 hiện giữ khóa với `[]`, không phải boolean trên item. Không sửa mã sản phẩm để đổi hợp đồng này. |
| V2-314 | item.rating, item.sold, item.freeship | Đúng 4,89 sao, 1.101 lượt, miễn phí ship có bằng chứng riêng | Bỏ từng trường nguồn và bằng chứng thì khóa tương ứng vắng mặt; biên 5 sao, sold=0 và freeship=false có nguồn vẫn được giữ. |
| V2-315 | item.slots, item.expiring | Suất và giờ kết thúc từ nguồn | Thiếu nguồn thì không xuất trường, không suy từ hạn làm mới. Hiện chưa có trong schema: 8 ca skip. |
| V2-316 | snapshot.productDetails[].price_series | Đúng từng giá, giờ, nguồn và goPath của 7 quan sát cùng món/biến thể | Không quan sát hoặc chỉ 6 điểm thì không có khóa; không nội suy. Bộ hiện có còn yêu cầu ít nhất hai ngày. |
| V2-317 | snapshot.community | Map theo mã, copies_24h và as_of, đếm hành động copy_code | Thiếu counts thì không có khóa; 19 dưới ngưỡng fixture 20 không xuất. Ngưỡng 20 CHỈ thuộc fixture; cấu hình production hiện null, không bật cộng đồng thật bằng test. |
| V2-318 | item.poster, item.next_showtime, item.rating_age | Poster có sổ quyền đúng phim, suất gần nhất dạng chuỗi thời gian, mức tuổi có nguồn | Thiếu sổ ảnh/lịch/mức tuổi thì từng khóa vắng mặt; quyền hết đúng giờ bị loại; suất đúng giờ được giữ; tuổi không hợp lệ bị bỏ. |

Mỗi trường có bốn ca: đủ nguồn, thiếu nguồn, biên dữ liệu, nhiều dữ liệu lỗi. Skip kiểm từng trường tại đúng nhánh schema, không skip cả việc khi một trường khác chưa xong. Trường đã có schema mà không tới được snapshot sẽ FAIL. Với các trường chưa triển khai, fixture giữ giá trị hợp đồng tổng hợp; khi nối mã cần giữ đúng hợp đồng hoặc cập nhật adapter fixture theo giao diện đầu vào được chốt, không đổi test để bỏ qua lỗi.

Kiểm cách ly gồm: tất cả JSON được builder thật từ chối; đầu vào thực tế với cờ gốc hoặc cờ lồng sâu đều bị từ chối khi không bật allowFixtures; bản mẫu được cổng thật từ chối và currentSnapshot xóa mọi item, chỉ mục under50k, productDetails và community. Bản không có fixture dựng được với fixtureOnly=false. Phép thử cố ý tăng sold đầu ra một đơn vị phải bị bộ so chính xác bắt bằng AssertionError.

`contracts-manifest.json` là tệp có sẵn, không dùng để quyết định skip hay làm hợp đồng thực thi; bảng này và phép kiểm snapshot mới phản ánh đúng vị trí trường hiện tại. `FABLE_B.md` không có trong checkout; dùng phạm vi FABLE_B được nhúng trong đề bài, DATA_CONTRACT.md, schema và chốt Q11 hiện có.

## Tự động và quay lui

1. `tests/site-snapshot.test.mjs:2` import bộ hợp đồng mới; đây là nơi gọi thật trong cùng thay đổi, chỉ thêm một dòng trong test có sẵn.
2. Bước `Snapshot regression gates before publication` của `.github/workflows/feed-jobs.yml` đã gọi test snapshot trong kỳ cron và workflow_dispatch. Không sửa workflow; toàn bộ test cũng được scripts/test-offline.mjs thu thập tự động.
3. Đầu ra là kết quả test của cổng, không ghi dữ liệu sản phẩm. Giao diện tiếp tục chỉ đọc snapshot đã qua kiểm (Q11).
4. Runner quay lui bằng git revert commit chứa các fixture, test và tài liệu này.

## Lệnh chạy từ gốc repo

```sh
node --test tests/fable-b-contract.test.mjs
node --test tests/site-snapshot.test.mjs
node --check tests/fable-b-contract.test.mjs
node --check tests/site-snapshot.test.mjs
node scripts/test-offline.mjs
```

Trên Node 24.18.0/Windows ở checkout này, `node --test tests/` báo MODULE_NOT_FOUND vì nhận thư mục như module. Lệnh toàn bộ thay thế đã có của repo là `node scripts/test-offline.mjs`: chạy `node --test --test-concurrency=1 --test-reporter=tap tests/**/*.test.*` trong bản sao tạm rồi xóa bản sao, tránh các test cũ ghi cache vào checkout. Mục này không sửa giao diện nên không chạy smoke trình duyệt.

Cần kiểm thật: runner xác nhận cổng feed-jobs thực thi bộ hợp đồng sau khi gộp và kiểm dữ liệu nguồn của V2-311..318 ở pha có mạng; số fixture không được dùng làm số thật.
