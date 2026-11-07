# Kho sách, cà phê, phim và sự kiện — V2-247

`node scripts/book-deals-sync.mjs --dry-run` đọc `state/inbox/discovery.json`
và `state/editorial/discovery-manual.json`. Không gọi mạng, không ghi D1,
không bật `feed-jobs -Execute`. Dùng `--input <json>` để kiểm bản chụp riêng,
`--now <ISO có múi giờ>` để kiểm tái lập và `--status-file <json>` để xuất trạng thái.
Không có bản chụp nguồn thật trong repo; mẫu kiểm thử không được công bố.

Đầu vào `tiki` gồm `csv` nguyên bản (cột sku,name,url,price,discount,image,desc,category),
`observed_at` từ Last-Modified, `affiliates` ánh xạ spid sang link đã cấp,
và `products` ánh xạ spid sang `{status:200, observed_at, body}` của Tiki API v2.
CSV phải mới dưới 24 giờ; mỗi lượt kiểm tối đa 40 cuốn. Giá bán, giá niêm yết,
tên, mã hàng và spid phải khớp bản chụp sản phẩm còn hàng. Giảm ít nhất 20%,
có tác giả và ảnh Tiki đúng sản phẩm. Hạn là mốc sớm hơn của giá +72 giờ
và CSV +36 giờ. Không dùng giờ chạy để gia hạn. `booksCurated[spid]` giữ riêng
câu “Đọc khi bạn…” và nhóm nhu cầu đã biên tập.

`partnerOffers` dùng hợp đồng của `fixtures/partner-offers.sample.json`:
bản chụp chiến dịch đã duyệt và phản hồi Coupon API. Luồng gọi lại bộ kiểm
`partner-offers-job`, lấy Highlands và The Coffee House cho cà phê, Kim Đồng
cho mã sách. Điều kiện giờ/cửa hàng phải có trong nguồn. Không chạy job thật.
`bookCoupons` là `{observed_at, data:[dòng Coupon API]}`; mỗi dòng cần category
Sách/Books rõ ràng, merchant theo config, campaign_id đã duyệt, status=1,
start_date/end_date có múi giờ (hoặc thời gian civil bảo thủ như adapter cũ),
link, aff_link, content và coupons[].coupon_code. Không đếm mã là đầu sách.

`products` là mảng SKU từ adapter feed đã chuẩn hóa: `id`, `status:AVAILABLE`,
`title`, `merchant`, `product_id`, `spid` nếu Tiki, `source_url`, `affiliate_url`,
`observed_at`, `expires_at`, `price_vnd`, `listing_price_vnd`, `image_url`,
`in_stock:true`. LazAffiliate cần thêm `affiliateEvidence` theo guard hiện có.
Chỉ lấy ly/bình giữ nhiệt, cà phê gói/văn phòng, sạc dự phòng, đèn đọc sách,
củ sạc và cáp giảm từ 20%. Các món cà phê cũng được chiếu vào kho cà phê.

Flash và Tổng Điều Hành thêm bản ghi vào `manual.records` (hoặc file mặc định).
Trường chung: `id` duy nhất, `bucket:cinema_dn|events_dn`, `status:AVAILABLE`,
`title`, `source_url`, `observed_at`, `expires_at`. Thiếu nguồn/hạn bị giữ lại.
Rạp: `cinema:cgv|galaxy|metiz|lotte|starlight`, `kind:OFFICIAL_SCHEDULE` và
URL lịch chính thức đã mở kiểm. Danh sách trong file là hàng đợi DRAFT,
không phải lịch đã xác minh. Không ghi giá vé hay suất chiếu nếu chưa kiểm.
Sự kiện: `location`, `start_at`, `end_at`; hạn không được sau lúc kết thúc.
Lịch cuối tuần phải là từng lần diễn ra có ngày cụ thể, `recurring:true` và
`exceptions_checked_at` trong bảy ngày. Không tự suy ra sự kiện tuần sau.
Giờ kiểm/hạn rạp tối đa 24 giờ; sự kiện tối đa bảy ngày, API tự ẩn quá hạn.

Mọi link có chương trình affiliate cần `affiliate_url` đã cấp. Với trang rạp
hoặc nguồn công cộng không có chương trình, chỉ dùng `link_policy:OFFICIAL_NO_AFFILIATE`
kèm `action_url` trùng `source_url`, `reviewed_by`, `no_affiliate_reason` đã rà soát.
Chỉ cho năm domain rạp và danangfantasticity.com/danang.gov.vn; vẫn đi qua `/go`.
Không biến link sàn/đối tác có affiliate thành ngoại lệ này.

`redirectWitnesses[id]` lưu kết quả người vận hành đã theo link:
`affiliate_url`, `publisher_id` đúng JayT, `observed_at`, `final_url`,
`tracking_key` (aff_id, aff_sid, affiliate_id, publisher_id hoặc click_id),
`tracking_value` khớp query trang đích. Không lấy link đúng cấu trúc làm bằng
chứng redirect. Chứng cứ quá 24 giờ cần kiểm lại. Dữ liệu giả lập phải có
`fixtureOnly:true`, tuyệt đối không xóa cờ để công bố.

Triển khai sau khi có dữ liệu thật: áp migration `migrations/v2-247-discovery.sql`,
runner gọi `collectDiscovery` rồi `publishDiscovery(result, D1, {redirectWitnesses})`.
API nhập chỉ là hàm nội bộ, không mở endpoint ghi công khai; CLI chỉ dry-run.
Chưa nối lịch chạy máy cũ vì file đó nằm ngoài repo và chưa có nguồn thật.
Worker phục vụ `GET /v1/discovery`, `GET /v1/inventory-health` và
`GET /go/discovery?id=...`. Triển khai cùng origin hoặc proxy ba route này
trên host giao diện để giữ đường dẫn tương đối đúng. Chưa sửa giao diện.
Kho và `/go` kiểm lại nguồn/hạn/affiliate; hết hạn trả 410, không chuyển sàn.

JSON trạng thái có bốn loại, `candidate_count` là số mẫu/ứng viên, `active_count`
chỉ có số khi đọc dữ liệu công bố thật. Chưa xác minh thì null/UNVERIFIED,
không nâng mẫu thành kho thật và không lặp các mẫu số tĩnh 27/5/2 cũ.
API trạng thái lấy số đang sống và tổng theo dõi từ D1 ở thời điểm đọc.

Kiểm ngoại tuyến: `node --test tests/discovery-feed.test.mjs` gồm 35 đầu sách
và năm ưu đãi cà phê tổng hợp có nhãn mẫu, kiểm biên giảm giá, nguồn cũ,
giá/seller không khớp, link sai, nhập tay có hạn, SQLite và đường `/go`.
Đây là bằng chứng hành vi phần mềm; không xác nhận giá hay chiến dịch thật.
