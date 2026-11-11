# Quy cách mẫu nội dung: Nhịp giờ Đà Nẵng và Câu dẫn Sách (V2-354)

Tài liệu mô tả hai tệp dữ liệu mẫu câu phục vụ dòng dẫn tự động cho khối địa điểm Đà Nẵng và kệ Sách theo yêu cầu thiết kế JayT (FABLE_K việc 17 và 22, Q11).

## 1. Dòng dẫn theo nhịp giờ Đà Nẵng: `data/copy/danang-rhythm.json`

### 1.1 Mục tiêu
Kho câu dành cho dòng dẫn Đà Nẵng theo giờ máy khách và quán thật đang mở trong snapshot (`danang-places`, `danang-coffee`). Hai JSON hiện mới được test đọc; chưa có bộ chọn trong luồng xuất snapshot hoặc giao diện đọc chúng. Đây là hợp đồng nội dung để nối tiếp.

### 1.2 Cấu trúc 6 nhịp giờ
1. **Sáng (`sang`)**: 05:00 – 10:59 (giờ sáng, khởi đầu ngày mới).
2. **Trưa (`trua`)**: 11:00 – 13:59 (nghỉ trưa, ăn trưa nhanh).
3. **Chiều (`chieu`)**: 14:00 – 17:59 (thư thả xế chiều, cà phê gặp gỡ).
4. **Tối (`toi`)**: 18:00 – 21:59 (ăn tối, gặp gỡ, thư giãn).
5. **Khuya (`khuya`)**: 22:00 – 04:59 (ăn đêm, ngắm phố muộn).
6. **Cuối tuần (`cuoi_tuan`)**: Thứ 7 và Chủ nhật (cuối tuần, thong thả hẹn hò).

### 1.3 Quy tắc nội dung
- **Trường khai báo bắt buộc**: `{venue}`, `{price}`, `{close}`, `{distance}`. Mọi trường được khai báo rõ ràng trong mảng `fields` của mỗi khuôn câu.
- **Không viết cứng**: Tuyệt đối không ghi cứng tên quán hoặc số tiền trong khuôn. Mọi giá trị phải được điền từ cùng một quán trong snapshot còn hạn, có nguồn và giờ kiểm, đang mở (`isOpenNow === true`). Không suy đoán quán bán đồ ăn từ nhịp trưa/khuya; không biến giá quan sát thành giá tối thiểu bằng chữ “từ”. Thiếu trường thì bỏ mẫu, giữ nhánh thông báo đúng hiện có. Khoảng cách cần vị trí khách và tọa độ có nguồn, không điền mặc định.
- **Giới hạn độ dài**: Mỗi khuôn câu có độ dài không quá 14 từ (≤ 14 từ). Các mẫu hiện dài tối đa 11 từ; test điền tên quán bốn từ vẫn đạt 14 từ. Tên dài hơn cần bộ chọn kiểm lại độ dài, không cắt tên hay tự rút gọn giá.
- **Cổng an toàn từ ngữ (`copyGate`)**: Không chứa từ ngữ cấm (hoa hồng, affiliate, giảm giá ảo, cam kết 100%, v.v.), không chứa thẻ HTML, liên kết ngoài hoặc ký tự điều khiển.

---

## 2. Câu dẫn kệ Sách theo tags: `data/copy/book-lines.json`

### 2.1 Mục tiêu
Thay thế câu mặc định "Lời nhắn do JayT biên soạn" bằng các câu dẫn mang phong cách đồng hành "Đọc khi bạn…" bám sát theo danh mục nhu cầu sách (`book.tags` / `BOOK_NEEDS`).

### 2.2 Phân nhóm theo `book.tags`
1. **`tai-chinh` (Tài chính cá nhân)**: Quản lý chi tiêu, tiết kiệm, quỹ dự phòng, ngân sách.
2. **`ky-nang` (Kỹ năng)**: Rèn luyện thói quen, kỷ luật, giao tiếp, tư duy làm việc.
3. **`song-cham` (Sống chậm)**: Bình yên, chữa lành, lắng nghe bản thân, giải tỏa âu lo.
4. **`kinh-doanh` (Kinh doanh nhỏ)**: Khởi sự kinh doanh, quản trị cửa hàng, tìm kiếm khách hàng.
5. **`sach-cho-be` (Sách cho bé)**: Khám phá thế giới, truyện kể trước giờ ngủ, nuôi dưỡng trí tò mò.

### 2.3 Quy tắc nội dung
- **Mẫu câu bắt buộc**: Mọi câu đều mở đầu bằng cụm từ "Đọc khi bạn …" (khớp biểu thức `/^Đọc khi bạn[\s….]/u`).
- **Bỏ câu cũ**: Không sử dụng câu "Lời nhắn do JayT biên soạn".
- **Không viết cứng**: Không ghi cứng tên sách hay số liệu.
- **Giới hạn độ dài**: Mỗi câu có độ dài không quá 14 từ (≤ 14 từ).
- **Cổng an toàn từ ngữ (`copyGate`)**: Vượt qua bộ lọc `copyGate` nghiêm ngặt.

---

## 3. Hợp đồng tương thích
- Giữ nguyên id, thứ tự mẫu, nhóm nhịp và tag: 30 mẫu Đà Nẵng (5 mỗi nhịp), 20 mẫu Sách (4 mỗi tag).
- Nhóm chuẩn là `rhythms` và `tags`; các khóa cùng tên ở cấp gốc là bản sao tương thích. `lines` của Sách là danh sách phẳng theo thứ tự nhóm. Test kiểm các bản sao luôn khớp nhau.
- `template`, `pattern`, `text` của mỗi mẫu phải giống nhau. Bốn trường Đà Nẵng đều là chỗ điền; `tag` của Sách là điều kiện chọn theo phần tử trong `book.tags`, không phải chỗ điền vào câu. Tag lạ không có câu mặc định.
- Không thêm đường dẫn sang sàn trong kho câu.

## 4. Tự động: tình trạng nối dây
1. Ai gọi: chưa có nơi gọi hai kho câu ngoài tests. `lib/copy-bank.mjs` vẫn dùng bank riêng, không đọc hai JSON này.
2. Khi nào: `scripts/build-snapshot.mjs` gọi `generateCopy` từ `scripts/copy-engine.mjs`; workflow `.github/workflows/feed-jobs.yml` kiểm copy-engine. Chưa có kỳ chạy nào tiêu thụ hai kho câu này.
3. Đầu ra và nơi đọc: chưa có trường snapshot hay bộ đọc giao diện cho hai kho câu. Schema hiện có `copy.tips` và `copy.blockLeads`, chưa nối với các mẫu này. Bộ chọn theo giờ máy khách và `book.tags` cần mục nối riêng; không sửa mã chạy hoặc schema trong mục chỉ dữ liệu này.
4. Quay lui: `git revert` commit do runner tạo để trả lại dữ liệu, tài liệu và test.

## 5. Bằng chứng offline
| Xong khi | Lệnh | Kết quả |
| --- | --- | --- |
| (1) copyGate, độ dài, trường khai báo | `node --test tests/copy-content.test.mjs` | 11 ca đạt, gồm câu đã điền và biên 14/15 từ |
| (2) số mẫu theo nhịp và tag | `node --test tests/copy-content.test.mjs` | 30 mẫu Đà Nẵng, 20 mẫu Sách qua hợp đồng |
| (3) tài liệu | `docs/copy-danang-and-books.md` | Cấu trúc, giới hạn, test và phần chưa nối mô tả tại đây |

Thêm `tests/copy-content.test.mjs` để kiểm hợp đồng nội dung và các bản sao mà test cũ chưa kiểm. Test bắt được lỗi khi bỏ từng trường, thay chỗ điền bằng số cứng, thêm từ thứ 15, chèn lời hứa, sai tag, trùng id hoặc lệch bản sao. Chuỗi giả lập chỉ ở bộ nhớ, không gọi mạng, không tuyên bố quán thật đang mở.

Tệp `FABLE_K_NGON_TU.md` không có trong checkout; dùng yêu cầu việc 17/22 được giao và `docs-argon/DA_CHOT_THIET_KE_JAYT.md` (C5: mọi thứ thật; Q11: tự động đọc snapshot). Chưa xác nhận hành vi chọn câu trên giao diện.

Đã kiểm từ gốc repo:
```text
node --test tests/copy-content.test.mjs
node --test tests/copy-engine.test.mjs tests/copy-content.test.mjs
node --test --test-concurrency=1 --test-reporter=spec "tests/**/*.test.*"
node --check tests/copy-content.test.mjs
node qa/so-co-nguon.cjs data/copy/danang-rhythm.json data/copy/book-lines.json
```
Kết quả: bộ mới 11/11 đạt; bộ copy liên quan 27/27 đạt; toàn repo 1.076/1.081 đạt, 5 ca `cloud-feed-jobs.test.mjs` lỗi `DEAL_INPUT_INVALID` tại `scripts/deal-selector.mjs:32`, ngoài phần nội dung đang sửa. Kiểm cú pháp đạt; cổng số có nguồn đạt cả hai JSON. Lệnh nguyên văn `node --test tests/` cũng đã thử nhưng Node 24 trên Windows báo `MODULE_NOT_FOUND`; dùng mẫu glob trên để chạy toàn bộ cả MJS và CJS. Chạy tuần tự loại bỏ lỗi khóa feed xuất hiện khi chạy song song.

Tệp đã sửa: `data/copy/danang-rhythm.json`, `data/copy/book-lines.json`, `docs/copy-danang-and-books.md`, `tests/copy-content.test.mjs`. Chưa đủ điều kiện DONE vì chưa nối hai kho câu vào luồng tự động trong phạm vi chỉ dữ liệu. Cần kiểm thật: câu được chọn theo giờ máy khách, quán còn mở và tag sách sau khi có mục nối dây.

Skill đã dùng: jayt-data-job, jayt-test-hop-dong, jayt-noi-day, jayt-pham-vi, jayt-giong, jayt-gop-nhanh.
