# V2-143 · Đưa bảng OPC lên Cloudflare

## Mục tiêu và giới hạn
- Bảng vẫn mở được khi tắt máy cá nhân; hiển thị bản tóm tắt cuối đã nhận.
- Runner trên máy vẫn dừng khi tắt máy: không nhận việc, không chạy agent, không tạo kết quả mới.
- Đây là thiết kế, chưa viết mã, tạo tài nguyên hay triển khai; không chuyển runner lên cloud trong mục này.
- Căn cứ repo: `wrangler.toml` dùng Worker và D1 `JAYT_DATA_DB`; `src/index.js` có lịch chạy và HTTP trả 404.
- `schema.health.sql` có mẫu lưu trạng thái/giờ kiểm. Repo chưa có mã bảng OPC, cấu hình Pages hay chi phí tài khoản.
- Không coi cron dữ liệu/health có sẵn là runner OPC; không sửa lịch, bảng hay API dữ liệu đang phục vụ JayT.

## Kiến trúc đề xuất
- Trình xuất trên máy → HTTPS qua Access → Worker nhận bản tóm tắt → D1 riêng → API đọc → bảng Pages.
- Pages chứa giao diện tĩnh; Worker riêng phục vụ API, gắn binding D1 riêng cho OPC, không dùng lại DB thương mại.
- Chọn D1 vì repo đã dùng; chưa cần KV. API đọc một dòng theo khóa cố định, có LIMIT 1, không quét lịch sử.
- D1 lưu một bản JSON mới nhất và giờ máy chủ nhận; mỗi lần ghi thay nguyên bản trong một thao tác nguyên tử.
- Bảng chỉ quan sát; không có nút điều khiển máy hay lệnh chạy agent trong giai đoạn này.

## Dữ liệu được đẩy lên
- Chỉ cho phép: phiên bản cấu trúc, mã nguồn máy không định danh, số thứ tự tăng dần và giờ tạo UTC.
- Thêm giờ nhịp báo, số việc theo trạng thái, tối đa 100 mục: mã việc, tên đã lọc, trạng thái, giờ cập nhật, mã lỗi cố định.
- Máy chủ tự ghi giờ nhận UTC; không tin giờ máy gửi để quyết định còn kết nối.
- Không gửi nội dung hội thoại, prompt, log thô, đường dẫn máy, email, dữ liệu khách, cấu hình hay thông tin xác thực.
- Không gửi URL hay HTML tùy ý; tên việc phải được lọc tại máy, giới hạn độ dài và hiển thị dạng văn bản.
- Mỗi bản tối đa 64 KiB; chỉ nhận đúng trường cho phép, đúng kiểu và trạng thái trong danh sách cố định.
- Thiếu dữ liệu thì để trống kèm lý do; không suy ra việc đã hoàn tất hay doanh thu từ số liệu khác.

## Đồng bộ và trạng thái khi tắt máy
- Khi máy bật: gửi mỗi 60 giây và khi trạng thái đổi, gộp thay đổi để tối đa một lần gửi trong 60 giây.
- Bảng đọc mỗi 60 giây khi đang mở; ngừng đọc định kỳ khi tab bị ẩn.
- Worker từ chối bản cũ/trùng theo số thứ tự nguồn đã lưu; máy giữ bộ đếm qua lần khởi động lại.
- Gửi lỗi thì giữ bản hợp lệ trước, thử lại có giãn cách; không ghi đè bằng bản rỗng hay lỗi.
- Quá 3 phút chưa nhận: hiện “Mất kết nối với máy”, giờ nhận cuối và “Dữ liệu có thể đã cũ”.
- Trạng thái việc chỉ là lần ghi nhận cuối, không tự đổi thành đang chạy trực tuyến hoặc hoàn tất.
- D1 chưa có bản: hiện “Chưa nhận dữ liệu”; API lỗi: giữ bản đang xem với nhãn lỗi, không báo dữ liệu mới.
- Máy bật lại thì gửi bản hiện tại; bảng tự cập nhật. Không hứa xử lý bù các việc runner bỏ lỡ.

## Bảo vệ truy cập
- Giữ Cloudflare Access: chỉ tài khoản Chủ tịch/người được chỉ định được xem; mặc định từ chối.
- Bảo vệ cả trang và API; không để tên miền Pages mặc định, preview hay Worker mặc định thành đường vòng công khai.
- API xác minh chữ ký, issuer, audience và hạn JWT Access; từ chối thiếu/sai, kể cả gọi trực tiếp Worker.
- Tách quyền: người xem chỉ GET; trình xuất chỉ POST bằng danh tính dịch vụ Access, không có quyền điều khiển bảng.
- Thông tin xác thực dịch vụ chỉ nằm trong kho bí mật của máy; không nhúng vào JavaScript Pages hoặc JSON.
- Khi triển khai cần chốt danh tính, tên miền, audience và cấu hình bí mật; tài liệu này không chứa giá trị bí mật.
- Chỉ cho nguồn trang đã chọn gọi API, không CORS mở; phản hồi API no-store, không cache nội dung riêng tư công khai.
- Giới hạn kích thước/tần suất, ghi log mã lỗi và giờ nhận, không ghi body hay header xác thực; có cách thu hồi quyền gửi.

## Chi phí và lưu giữ
- Ước tính tải, chưa phải báo giá: 1 máy gửi tối đa 1.440 lần/ngày; 1 tab mở 8 giờ đọc khoảng 480 lần/ngày.
- Giữ một bản tối đa 64 KiB, không lưu lịch sử; sao lưu thủ công chỉ bản đã lọc khi cần chuyển hệ thống.
- Hạng mục phí: Pages, lời gọi Worker, hàng D1 đọc/ghi và dung lượng, số người dùng Access, tên miền nếu cần mua.
- Có thể nằm trong hạn mức miễn phí nếu tài khoản đủ điều kiện và còn quota; không cam kết chi phí bằng 0.
- Chưa kiểm bảng giá/quota trực tiếp theo yêu cầu không gọi mạng; trước triển khai phải kiểm gói, mức dùng chung và giá hiện hành.
- Đề xuất ngân sách tối đa 5 USD/tháng, chưa gồm tên miền/thuế; cần chốt trước triển khai và đặt cảnh báo sử dụng.
- Cảnh báo không phải trần chi tiêu cứng; khi gần ngưỡng, giảm nhịp đọc/gửi hoặc dừng đồng bộ, giữ bản cuối với nhãn cũ.

## Các bước triển khai và nghiệm thu sau này
1. Kiểm kê mã giao diện/nguồn trạng thái trong phạm vi được giao; chốt hợp đồng JSON, danh tính Access, tên miền và ngân sách.
2. Tạo D1 OPC riêng cùng Worker/API và Pages; migration chạy riêng bởi người vận hành, không tạo bảng trong đường đọc.
3. Cấu hình Access cho trang/API, khóa mọi hostname phụ và preview; cấp riêng quyền xem/quyền gửi, lưu bí mật ngoài repo.
4. Thêm trình xuất lọc dữ liệu tại máy; thử bằng bản giả, kiểm giới hạn, bản cũ, lỗi mạng, lỗi DB và từ chối trường lạ.
5. Thử truy cập vô danh, JWT sai/hết hạn, người xem gửi POST và truy cập hostname phụ: tất cả phải bị từ chối.
6. Gửi bản giả rồi tắt máy: bảng vẫn mở, sau hơn 3 phút báo mất kết nối, giờ nhận cuối không đổi; bật lại phải cập nhật.
7. Chỉ chuyển địa chỉ bảng sau khi kiểm đạt; lỗi thì quay về địa chỉ bảng cũ khi máy bật, giữ D1 để điều tra, thu hồi quyền gửi nếu cần.
- Chuyển runner sang máy chủ luôn bật là mục riêng cần quyết định sau; Pages/D1 chỉ giữ bảng và dữ liệu tóm tắt.
