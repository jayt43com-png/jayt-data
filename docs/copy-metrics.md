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
