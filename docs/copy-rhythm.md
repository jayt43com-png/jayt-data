# Khuôn câu Đà Nẵng và sách

V2-354 chỉ cung cấp dữ liệu và hợp đồng ngoại tuyến. Chưa nối worker/feed;
việc chọn và điền câu trong kỳ tự động thuộc mục riêng theo đặc tả bổ sung.
Không thêm trường snapshot hay thay đổi giao diện trong mục này.

Nguồn câu: đặc tả V2-354 ngày 11/11, việc 17 và 22 của FABLE_K.
Giữ các câu cũ phù hợp; thêm 16 câu sách, rút gọn câu tiếng Anh để đủ 14 từ.
Các chủ đề học tập dùng nhóm gần nhất `ky-nang`; đọc thư giãn dùng `song-cham`.
Giữ năm khóa nhóm đã có trong kho và tests/copy-engine.test.mjs.
`tag` là khóa chọn theo book.tags, không phải chỗ điền. `fields` ở từng mẫu
khớp chính xác các chỗ điền; `fields` ở cấp kho liệt kê các trường được phép.
Các bản `pattern`, `text`, khóa nhóm trực tiếp và `lines` giữ tương thích kho cũ.

Hợp đồng cho mục nối tiếp:

- Chọn giờ máy khách: sáng [05:00, 10:00), trưa [10:00, 14:00),
  chiều [14:00, 17:00), tối [17:00, 22:00), khuya [22:00, 05:00).
  Thứ bảy và chủ nhật ưu tiên nhóm cuối tuần. Giờ không lấy từ máy chủ.
- Chỉ chọn quán thật đang mở trong snapshot còn hiệu lực. Không suy ra trạng thái
  đang mở chỉ từ tên nhịp. Câu nhắc riêng buổi sáng chỉ dùng buổi sáng.
  Câu nói mở cả cuối tuần cần lịch mở cho cả thứ bảy và chủ nhật;
  câu hẹn kịp bữa cần thời gian đi thực tế, thiếu căn cứ thì bỏ mẫu đó.
- `venue` lấy tên quán, `price` từ venue.price_ref có nguồn và giờ quan sát,
  `close` từ giờ đóng thật. Không điền giờ mặc định.
- `distance` là số km tính từ vị trí khách đã cho phép; mẫu có đơn vị km thì
  điền số, không thêm đơn vị lần nữa. Chưa cho vị trí dùng mẫu không có trường này.
  Mẫu cũ không ghi đơn vị nhận khoảng cách đã định dạng kèm đơn vị.
- Với sách, `price`, `platform` lấy từ đúng món; `price_original` chỉ điền
  khi evidence_level bằng original như `requires` trong mẫu. `minutes` chỉ dùng
  khi có căn cứ thật, không suy từ số trang hay gán một thời lượng mặc định.
- Thiếu bất kỳ trường bắt buộc hoặc bằng chứng thì bỏ mẫu đó, thử mẫu đủ trường;
  hết mẫu hợp lệ thì giữ nhánh rỗng có lý do của luồng hiện có.
- Mỗi khuôn tối đa 14 từ và qua copyGate; sau khi điền phải qua cổng lần nữa.
  Tên quán có dấu, nhiều từ giữ nguyên, không cắt để ép độ dài khuôn.
- Không có URL trong hai kho câu. Đường mua và đường nguồn do mục nối tiếp
  lấy từ đường affiliate đã kiểm. Quay lui bằng git revert commit của runner.

Kiểm hợp đồng: node --test tests/copy-content.test.mjs tests/copy-engine.test.mjs.
Test biến đổi đã chủ động thay giá bằng số cứng, bỏ trường, đổi bằng chứng
giá cũ và thêm lời hứa để kiểm tra cổng bắt lỗi.
