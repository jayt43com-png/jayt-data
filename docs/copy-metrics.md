# Đếm câu chữ ẩn danh (V2-352)

Đối chiếu V2-292: tái dùng `trafficFetch`, `eligibleTraffic`, `trafficDay`,
`JAYT_DATA_DB` và công tắc `traffic_control.enabled`/`TRAFFIC_DISABLED`.
V2-263 dùng hành động `copy_code`/`go` theo mã để chọn mã; route mới không đổi
hợp đồng đó, phiếu V2-279 hay bộ đếm cộng đồng. Không tìm thấy triển khai mang
nhãn V2-244 hoặc tài liệu `FABLE_K_NGON_TU.md` trong repo này.

## Hợp đồng gửi

`POST /studio-api/copy-event`, cùng origin, tối đa 1024 byte JSON:

```json
{"type":"copy_view","copy_id":"lead:vouchers-shopee","tone":"neutral","context":"home"}
```

- `type`: `copy_view`, `copy_tap`, `go`. `go` chỉ là phép đo, không chuyển hướng
  và không thay đường mua affiliate hiện có.
- `copy_id`: chính xác một `snapshot.copy.tips[].id` hoặc
  `snapshot.copy.blockLeads.*.id` còn hạn; snapshot fixture không được ghi.
- `tone`: `neutral`, `friendly`, `concise`.
- `context`: `home`, `product`, `voucher`, `saved`, `shelf`.
- Trường thừa bị bỏ; trường bắt buộc sai hoặc thiếu bị từ chối.
- Header `X-Copy-Session`: UUID v4 ngẫu nhiên chỉ sống trong phiên của bên gửi.
  Bên gửi giữ cùng nonce trong phiên, không dùng tài khoản, thiết bị hay mã quảng
  cáo; không chuyển nonce sang bên thứ ba. Giao diện do chat thiết kế nối sau.
  Không gửi nội dung câu chữ, địa chỉ trang hay thông tin người dùng.

204 là đã xử lý hoặc bỏ qua do tần suất/quyền riêng tư, không phải cam kết đã
đếm. 400 là nội dung sai, 403 khác origin, 405 sai phương thức, 409 không có câu
chữ hợp lệ, 413 quá dung lượng, 503 thiếu D1/bảng hoặc bị tắt/lỗi ghi.
Không có route đọc công khai; giao diện chỉ gửi, không đọc.

## Bảng và biến cần cấp

Migration `migrations/v2-352-copy-metrics.sql` chạy sau V2-292, trước deploy,
trong `.github/workflows/deploy-workers.yml`:

- `copy_daily(day, kind, copy_id, tone, context, total)`: khóa chính năm trường
  đầu, cộng `total` theo ngày Việt Nam UTC+7; không có bản ghi sự kiện riêng lẻ.
  Đây là đầu ra dành cho truy vấn tổng hợp nội bộ; chưa nối đọc vào giao diện.
- `copy_rate(session_hash, expires_ms)`: bản băm SHA-256 của nonce ngẫu nhiên
  chỉ phục vụ cổng tần suất, không liên kết vào bảng tổng hợp. Hết 30 giây không
  còn chặn; xóa vật lý ở yêu cầu hợp lệ kế tiếp. Không phải lịch sử phiên.
  Tối đa 100.000 cổng đang sống; đầy thì bỏ yêu cầu. D1 batch giao dịch dùng
  `changes()` để chỉ tăng bộ đếm khi chiếm cổng thành công, kể cả đồng thời.
- Binding cần cấp: `JAYT_DATA_DB` (đã khai báo ở `wrangler.toml`). Không thêm
  secret, IP, cookie, dấu vân tay, mã người dùng hay URL vào bảng/nhật ký.
- Biến tùy chọn: `COPY_METRICS_DISABLED=1` tắt riêng route; `TRAFFIC_DISABLED=1`
  tắt chung. `traffic_control.enabled=0` chặn tăng tổng hợp.

Giới hạn theo phiên do bên gửi khai báo, không phải số người duy nhất; đổi nonce
có thể vượt cổng và không được diễn giải thành người dùng thật. DNT/GPC, bot và
prefetch không được đếm. Thiếu D1 không tạo số 0 giả; cần runner kiểm thật sau
khi áp migration. Quay lui bằng công tắc riêng hoặc bỏ nhánh gọi route trong
`trafficFetch`, giữ bảng và đường mua cũ.

Các tệp mới gồm route, migration, test và fixture để thực hiện hợp đồng này;
không đổi snapshot schema vì không thêm trường snapshot hay giao diện.

## Job tuần và chọn biến thể (V2-351)

`scripts/copy-metrics.mjs --execute` chỉ chạy SELECT trên `sqlite_master` và
`copy_daily`, phân trang 2.000 dòng, tối đa một triệu dòng; không đọc bảng phiên,
không ghi D1. Mặc định hoặc `--dry-run` không đọc mạng và không ghi tệp.
Workflow `copy-metrics-weekly.yml` gọi thứ Hai 09:10 giờ Việt Nam sau toàn bộ
test offline. Máy sinh `state/copy-metrics.json`, tải artifact và cache cho
`feed-jobs.yml`; báo cáo một trang nằm trong Actions Summary của kỳ tuần để OPC
đọc, không thêm trang hay tệp báo cáo thủ công. Lỗi truy vấn/đầu vào giữ tệp cũ;
thiếu bảng hoặc không có sự kiện xuất trạng thái EMPTY và ghi rõ thiếu sự kiện
trong báo cáo, không tạo lượt xem giả. Không thay đổi schema snapshot.

Kỳ gồm bảy ngày Việt Nam đã kết thúc, gộp theo `copy_id` và `tone` qua các
context được phép. `rate = go / taps`; không có tap thì rate là null. Đây là
tỉ lệ hành động được đếm, không phải số người hay kết luận nhân quả. Báo cáo
liệt kê tối đa năm mã câu cao và thấp nhất, kèm giọng và ba số đếm; chỉ xét mẫu
đủ 200 views và phễu `0 <= go <= taps <= views`. `copy_daily` không có giờ:
báo cáo luôn nêu thiếu sự kiện theo giờ, tuyệt đối không suy diễn giọng thắng
ở giờ nào. Cần bổ sung nguồn sự kiện theo giờ ở mục thu nhận riêng.

Bước collect thật bật `COPY_METRICS_ENABLED=1`. Copy-engine đọc cache tối đa
tám ngày, chụp bộ metrics vào input được giữ lại để cổng tái dựng cùng kết quả.
Mỗi mẹo phát mã `${id}:m:${template}:v${variant}` để route hiện có nhận đúng mã
trong snapshot; dữ liệu cũ không phân biệt biến thể không tham gia xếp hạng.
Mã vượt 250 ký tự giữ hành vi cũ. Với mỗi khuôn, bắt đầu từ thứ tự xoay ngày
UTC+7, rồi xếp giảm theo rate CHỈ khi mọi biến thể đều có một dòng hợp lệ,
ít nhất 200 views và có tap. Hòa giữ thứ tự ngày. Thiếu bất kỳ biến thể nào,
metrics cũ, trùng khóa hoặc phễu bất thường đều giữ xoay ngày.

Các ngân hàng hiện dùng cùng câu đã duyệt cho mọi giọng; chọn khuôn chỉ dùng
giọng neutral, không diễn giải nhãn friendly/concise thành câu mới. Không gọi
bộ viết lại khi đang đo vì cùng mã phải đại diện cùng khuôn. Giữ nguyên ID
blockLeads theo hợp đồng hiện có; chưa thể đo riêng biến thể lead bằng ID cũ,
nên chúng tiếp tục xoay ngày. Không sửa nội dung câu, link hoặc nút mua.
`FABLE_K_NGON_TU.md` không có trong repo; không tạo tài liệu thay thế.

Quay lui: git revert thay đổi; tắt bước weekly và cờ collect sẽ trở về xoay
ngày, không phải xóa hay sửa số đếm D1. Cần kiểm thật: migration copy_daily,
quyền SELECT D1, bên gửi mang đúng copy_id của snapshot và tone neutral,
cache tuần đến collect, và OPC đọc Actions Summary. Nếu bên gửi chưa phát
sự kiện thì vẫn giữ xoay ngày, không tự tạo mẫu để đạt ngưỡng.
