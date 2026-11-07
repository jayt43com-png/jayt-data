# Chọn hằng ngày và outbox · V2-241

Mã chuẩn bị cục bộ, chưa nối feed, Worker, lịch chạy hay bộ gửi. Không đổi giao diện. Không áp migration hoặc ghi D1 trong mục này. Giờ đề xuất chạy là 06:00 Việt Nam (`0 23 * * *` UTC), lấy bản chụp nguồn đã kiểm trước lúc chạy. Bên triển khai chỉ bật sau khi duyệt và thử cổng trên dữ liệu thật.

```powershell
node scripts/daily-picks.mjs <snapshot.json> <thu-muc-co-san/picks> <gio-ISO-co-mui-gio> [telegram|zalo|webpush]
node --test tests/daily-picks.test.mjs
```

Lệnh chỉ đọc một tệp JSON và ghi ba đầu ra cùng tiền tố: `.json` cho trang, `.md` cho bản tin, `.outbox.json` chứa bản ghi pending. Không có mặc định lấy fixture, mạng, khóa bí mật, D1 hoặc gửi thật. Không truyền kênh thì outbox rỗng. Lần chạy sau ghi đè các đầu ra của lần chạy trước.

`buildDailyPicks()` trả `{page, markdown, diagnostics}`. Chỉ đưa `page` ra trang; `diagnostics` dành cho vận hành. Trang phải ẩn nội dung khi `publication` khác `READY_OFFLINE`, quá `validUntil` hoặc khác ngày Việt Nam hiện tại; từng khối null được ẩn. `READY_OFFLINE` chỉ xác nhận đã kiểm các bằng chứng được cung cấp, không khẳng định mô-đun này đã truy cập sàn. Dữ liệu gắn `fixtureOnly` giữ `HELD_FIXTURE`, không tạo outbox. Giữ nguyên nhãn fixture khi chuyển bản chụp giữa các mô-đun.

## Đầu vào

- Deal: `deals[]`, hoặc commerce `liveDeals[]`/`liveDeals.items[]`, `catalog.items[]`. Mã: `coupons[]`, `liveCoupons[]`/`.items[]`, `shopeeShopCoupons[]`/`.items[]`. Dùng bản ghi chuẩn hóa từ feed, không dùng trực tiếp phản hồi API thô.
- Trường chung: `id`, `platform` (Shopee, TikTok Shop, Lazada, Tiki, CellphoneS theo mã hiện có), `name` hoặc `title`, `observed_at`, `source_url`/`product_url`, `affiliate_url`/`aff_link`. Nếu có `source_updated_at`, cả hai mốc phải dưới 48 giờ; chạy lại không làm mới chúng. Mọi cửa sổ bắt đầu/kết thúc hiện có đều được giữ. Giờ có múi giờ; hỗ trợ thời gian dân sự Việt Nam theo bộ đọc hiện có.
- Giữ `affiliateEvidence` của LazAffiliate. Cổng affiliate hiện có kiểm publisher, campaign, đích sản phẩm và tất cả `publicLinks`. Lazada qua AccessTrade vẫn chờ duyệt; không mở khóa ở mô-đun này.
- `redirectEvidence`: `{affiliate_url, final_url, observed_at, publisher_id, tracking: {parameter, value}}`; LazAffiliate dùng `member_id` thay publisher. Đây phải là bằng chứng đi theo **đúng link** tới **đúng đường dẫn sản phẩm** trên sàn, có tham số theo dõi đã xác nhận thuộc JayT, còn tươi dưới 48 giờ. Bên cấp dữ liệu chịu trách nhiệm xác minh receipt; không suy từ chuỗi link, không tự đặt `tracking`. Thiếu receipt thì không chọn. Không có bước gọi mạng hoặc tự tạo receipt ở đây.
- Deal có giá nguyên dương `price_vnd` (hoặc các alias commerce hiện có). Chỉ nói số tiền bớt nếu có `discountEvidence` khớp giá niêm yết, giá bán, thời điểm và URL nguồn; không tự suy giá gốc. Đây là giảm so với giá niêm yết nguồn, không phải giá thấp nhất lịch sử.
- Mã có `code`, `terms`/`description`, `minimum_spend`, `discount_value` hoặc `discount_percentage`, tùy chọn `max_value`, giữ shop/phạm vi và hạn thật. So tiền bớt trên cùng `couponBasketVnd` (mặc định giỏ tham chiếu 100.000đ; được ghi rõ trong lý do). Mã yêu cầu giỏ cao hơn, thiếu điều kiện hoặc chỉ freeship chưa biết phí không tham gia xếp số tiền tiết kiệm. Không cộng chồng hai mã hoặc tự trừ mã vào giá deal.
- `venues`: đúng đầu vào `projectDanangVenues()` đã có; chỉ chọn quán đang mở với giá mỗi người và giờ còn nguồn độc lập. Không suy giá từ món nhóm. Menu/giờ chưa đủ nguồn thì không có gợi ý; giữ source gốc ở bản chụp nội bộ, chỉ xuất nhãn nguồn và giờ kiểm, không xuất link quán chưa bọc.
- `savingsUnits[]`: `{approved, label, priceVnd, source_url, source_label, observed_at, expires_at}` do quản trị bộ quy đổi cung cấp sau khi duyệt ngôn từ và chân dung khách. Không có giá mặc định. Nguồn quá bảy ngày hoặc hết hạn thì bỏ; chỉ quy đổi 1–5 đơn vị, xoay đơn vị theo ngày/vị trí. `tips[]`: `{approved, offer_id, platform, text, source_url, observed_at, expires_at}`; mẹo phải gắn đúng nguồn món, dưới 48 giờ. Thiếu thì bỏ riêng mẹo/quy đổi. Hợp đồng này là điểm nhận dữ liệu V2-230/V2-231; chưa có bảng đó trong repo nên không bịa dữ liệu thay thế.

## Luật chọn

Mỗi ngày tối đa một deal, hai mã và một gợi ý Đà Nẵng. Ba suất mua sắm không thể hiển thị năm sàn cùng lúc: xoay sàn đứng đầu mỗi ngày, ưu tiên sàn khác nhau giữa ba suất; trong sàn chọn lợi ích cao hơn rồi số tiền bớt và mã định danh ổn định. Với đủ nguồn mỗi ngày, năm buổi sáng cho mỗi sàn ba suất và một lượt deal chốt. Thiếu sàn thì chuyển suất cho nguồn hợp lệ còn lại. Mã “lợi nhất” được so trong lượt sàn đã cân bằng, trên giỏ tham chiếu và điều kiện nguồn, không tuyên bố tốt nhất toàn thị trường.

Đầu ra hết hiệu lực ở mốc sớm nhất giữa nửa đêm Việt Nam, tuổi nguồn 48 giờ, hạn thật, cửa sổ hiển thị, receipt, nguồn quy đổi/mẹo hoặc lúc quán đóng. Lý do ngắn, không có chữ hoa hồng hay câu thú nhận thiếu dữ liệu trong bản tin. Link mua và link nguồn cùng dùng affiliate đã kiểm; URL gốc/receipt không được xuất ra trang.

## Nhắc tôi và triển khai sau duyệt

`reminderOutbox(snapshot, subscriptions, {channel, existing, now})` chỉ nhận opt-in `remind: true`. Mỗi subscription có `anonymous_key` là 32 byte ngẫu nhiên dạng 64 ký tự hex từ thiết bị, `item_id`, `platform`, `event` là `price_drop` hoặc `expiring`; sự kiện hết hạn còn có `kind` (`deal`/`coupon`). Không truyền tên, email, điện thoại, địa chỉ, mã tài khoản hoặc token gửi. Các trường dư không đi vào nội dung.

Giảm giá cần `saved_price_vnd`, `saved_at`, `variant_key`, `seller_key`; phải trùng biến thể và người bán ở bản ghi nguồn, giá mới thực sự thấp hơn, quan sát mới hơn lần lưu. Hết hạn cần hạn thật trong 24 giờ tới; không dùng TTL hoặc hạn không biết để kích hoạt. Ưu tiên nhắc hết hạn nếu khách có nhiều điều kiện cùng đạt. Một khóa ngày cho mọi nhắc và mọi kênh; cả pending/sent/failed đều chiếm suất đến hết ngày, không xóa bản ghi trong ngày để thử lại.

Outbox chỉ lưu SHA-256 của ngày + khóa ngẫu nhiên, không lưu khóa gốc hoặc thông tin định tuyến. Bộ định tuyến sau này phải do kênh quản lý bên ngoài bảng này. `existing` là các dòng outbox trong ngày đã đọc bởi bên gọi; chỉ số unique `(day, recipient_day_key)` trong migration chặn cả hai tiến trình cùng tạo tin. Chỉ enqueue theo kế hoạch SQL, không gửi dựa trực tiếp trên danh sách ứng viên trước khi lưu thành công.

Migration `migrations/v2-241-daily-picks-outbox.sql` thêm `daily_picks` và `notification_outbox`, không sửa bảng cũ. `dailyPicksInsert()` và `outboxInsert()` trả SQL cùng bind params để bên triển khai duyệt và thực thi, không tự kết nối cơ sở dữ liệu. Khi đọc bản chọn từ bảng, kiểm ngày, `valid_until` và trạng thái publication. `dailyPicksOutbox()` chuẩn bị bản tin theo từng kênh; nhắc khách được giới hạn riêng như trên.

`createChannelAdapter('telegram'|'zalo'|'webpush')` có cùng giao diện `send(row, {now})`, hiện luôn `enabled: false`, trả `sent: false`, giữ pending và lý do stub/hết hạn. Không có credential hoặc implementation gửi thật. Trước khi thay adapter: kiểm lại hạn, lựa chọn kênh, opt-in, khóa suất ngày và dữ liệu thật; chỉ đánh sent khi nhà cung cấp xác nhận. Test hiện tại dùng receipt giả lập có ghi rõ để chứng minh thuật toán, không phải bằng chứng affiliate thật. Bộ chọn chưa nối vào feed/trang nên không áp cổng mới lên nguồn đang chạy.
