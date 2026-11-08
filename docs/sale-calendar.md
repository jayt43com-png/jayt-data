# Lịch sale và nhắc trước giờ G · V2-262

Chỉ xử lý bản chụp cục bộ. Không gọi mạng, gửi tin, ghi D1, đăng ký cron hoặc
sửa giao diện. Không có lịch thật hay thông báo AccessTrade thật trong repo;
mẫu trong `fixtures/sale-*` tự dựng, luôn giữ `HELD_FIXTURE` khi xuất lịch và
không tạo nhắc. Kiểm thử mô phỏng không xác nhận ngày sale thực tế của sàn.

```powershell
node --test tests/sale-calendar.test.mjs tests/daily-picks.test.mjs
node scripts/sale-calendar-job.mjs fixtures/sale-notices.sample.json .tmp-sale/sample 2026-11-08T08:00:00+07:00
```

Đầu vào JSON có `events[]` hoặc `calendarFile` trỏ tới JSON có `events[]`;
mỗi sự kiện gồm `id`, `platform`, `event`, `title`. `event` là khóa kỳ cụ thể,
ví dụ `11.11-2026`, `payday-2026-11`; không dùng chung khóa giữa hai năm/kỳ.
Bốn sàn là `shopee`, `tiktokshop`, `lazada`, `tiki`. Giờ cũ, trạng thái verified,
đếm ngược hay link trong bản nhập không tự trở thành bằng chứng xác minh.
Không thêm ngày lương, Black Friday, 11.11 hay 12.12 theo suy đoán.

`accessTrade` nhận `{data: [...], fieldMap: {...}, fixtureOnly: boolean}`.
`fieldMap` ánh xạ sáu tên chuẩn `platform,event,start,end,source_url,verified_at`
sang đúng tên trường đã đối chiếu trong bản chụp thông báo; tùy chọn `theme`.
Ví dụ đầy đủ có trong fixture; đó là ánh xạ kiểm thử, **chưa phải schema API
thông báo AccessTrade đã xác minh**. Không dùng coupon/product feed để suy lịch.
CSV AccessTrade nhận qua `accessTradeCsv: {file, fieldMap, fixtureOnly}`; tiêu đề
phải khớp ánh xạ, không tự đoán. Chỉ đọc JSON/CSV đã xuất, không nhận URL API
để gọi mạng. Merchant là tên sàn hoặc alias sẵn có, không suy sàn từ ID số.

`editorialFile` mặc định `state/editorial/sale-verify.csv`, có tiêu đề:

```csv
platform,event,start,end,source_url,verified_at
```

Có thể thêm cột `theme`. CSV hỗ trợ UTF-8/UTF-16, dấu phẩy/chấm phẩy và dấu nháy
qua parser sổ biên tập hiện có. Người vận hành chỉ ghi ngày sau khi đọc nguồn.
CSV mẫu có cột `fixtureOnly` với giá trị `true` ở từng dòng; importer giữ nhãn
này kể cả khi đầu vào đặt `fixtureOnly: false`. Cột này chỉ nhận `true`/`false`;
không được bỏ hoặc đổi nhãn để dùng dữ liệu mẫu làm nguồn thật.
Nguồn trang phải thuộc đúng tên miền sàn; thông báo AT phải thuộc accesstrade.vn.
Giờ ISO cần múi giờ; dạng `YYYY/MM/DD HH:mm` theo quy ước nguồn Việt Nam hiện có.
Không chấp nhận ngày vô lý, thời gian kiểm trong tương lai, hết hạn hoặc khoảng
đảo chiều. Lần kiểm mới nhất thắng; nguồn mới lỗi không được lùi về nguồn cũ.
Hai nguồn cùng giờ kiểm nhưng lệch thời gian/chủ đề sẽ giữ unverified để kiểm lại.
Chủ đề chỉ dùng khi nguồn có; lịch chủ đề từng ngày dùng sự kiện và khoảng giờ
riêng của ngày đó, không nhân một chủ đề của một ngày sang cả chiến dịch.

Lệnh xuất ba tệp dữ liệu với tiền tố được chỉ định:

- `.verification.json`: chứng cứ nội bộ, trạng thái nâng verified và lý do giữ lại.
- `.studio.json`: lịch 14 ngày Việt Nam, gồm hôm nay; nhóm sàn/ngày, chủ đề và
  đếm ngược tới giờ bắt đầu đã xác minh. Mốc kết thúc và mép ngày thứ 15 loại trừ.
- `.outbox.json`: toàn bộ trạng thái cũ và các nhắc mới, không có mã thiết bị thô.

Không có hợp đồng V2-236 trong phạm vi repo này. Tệp đồng bộ có schema tường
minh `jayt-sale-calendar-sync-v1`; chưa xác nhận Studio đọc trực tiếp schema này.
Không thay tệp lịch/UI Studio. Chứng cứ URL thô chỉ ở dữ liệu nội bộ; lịch cho
khách và nội dung nhắc không xuất URL sàn hoặc URL nguồn. Không tạo link affiliate
giả và không coi kiểm cấu trúc ngoại tuyến là đã theo link tới sàn có tracking.

Để tạo nhắc, truyền kênh `telegram`, `zalo` hoặc `webpush` và giờ chạy trước ở
hai tham số cuối. JSON có `subscriptions[]` gồm `anonymous_key` (64 ký tự hex
ngẫu nhiên), `event_id`, `platform`, `remind: true`, `opted_in_at`. Chỉ cấp quyền
sau thao tác Nhắc tôi ở nơi thu đăng ký; bản thân thao tác lưu không đăng ký.
Mã nguồn này chỉ nhận đăng ký đã có, không xin quyền hoặc gửi thông báo.

Mốc ứng viên là start−24 giờ và start−1 giờ, xét trong `(since, now]`, bỏ mốc
trước lúc đăng ký hoặc thuộc ngày Việt Nam đã qua. Khi chạm mốc đầu tiên, gộp
các sự kiện có mốc nhắc trong cùng ngày vào một tin, kể cả khác giờ. Sự kiện
gộp sớm giữ giờ bắt đầu thật, `groupedEarly: true`, `leadHours: null`. Hạn mức
một tin/ngày ưu tiên hơn việc gửi đủ hai mốc hoặc gửi riêng từng sự kiện.
Nếu hai mốc khác ngày, có thể tạo một tin ở mỗi ngày; nếu cùng ngày, chỉ một.
Mỗi tin hết hạn ở giờ bắt đầu sớm nhất trong nhóm.

Mỗi lần chạy cần dựng lại lịch theo giờ thật và truyền lần chạy thành công trước;
khuyến nghị poll mỗi phút. Đọc lại cùng `.outbox.json` khi chạy lại. Nếu dùng
chung V2-241, bắt buộc cung cấp `existingOutboxFile` là bản xuất đầy đủ outbox
chung (kể cả pending/sent/failed, mọi kênh). Trạng thái chung ưu tiên bản pending
cục bộ. Loại `saved_reminder` và mã ngày dùng nguyên hợp đồng V2-241, nên SQL
`outboxInsert`/chỉ mục duy nhất hiện có chặn trùng cả nhắc sale lẫn món lưu.
Tệp cục bộ dành cho một tiến trình chạy tuần tự; writer thật phải dùng chỉ mục
SQL này để chặn tranh chấp. Không áp migration hay INSERT vào D1 trong mục này.

Cổng `validateSaleHonesty` đối chiếu ngày, nguồn, giờ kiểm, chủ đề, trạng thái
và số giây với chứng cứ; từ chối đếm ngược unverified, URL thô trong lịch khách
và việc đổi mẫu thành dữ liệu được công bố. Test có các ca cố ý sửa sai để
chứng minh cổng từ chối. Repo không có `qa/build-entry.cjs` hoặc `qa/smoke`;
không có thay đổi HTML hay phần hiển thị để đo trình duyệt.
