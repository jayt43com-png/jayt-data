# Kho sách, cà phê, phim và sự kiện — V2-247

`node scripts/book-deals-sync.mjs --dry-run` đọc `state/inbox/discovery.json`
và `state/editorial/discovery-manual.json`. Không gọi mạng, không ghi D1,
không bật `feed-jobs -Execute`. Dùng `--input <json>` để kiểm bản chụp riêng,
`--now <ISO có múi giờ>` để kiểm tái lập và `--status-file <json>` để xuất trạng thái.
Không có bản chụp nguồn thật trong repo; mẫu kiểm thử không được công bố.

Kho sách chính dùng `state/books.status.json` từ `scripts/books-price-refresh.mjs`
(V2-254); cách nhập luồng CSV và chạy HOST có trong [books-inventory.md](books-inventory.md).
Không có kho ứng viên thì vẫn có thể kiểm lại đầu vào `tiki`: `csv` nguyên bản
hoặc `csvFile` (cột sku,name,url,price,discount,image,desc,category),
`observed_at` từ Last-Modified, `affiliates` ánh xạ spid sang link đã cấp,
và `products` ánh xạ spid sang `{status:200, observed_at, body}` của Tiki API v2.
CSV và bản chụp phải mới dưới 24 giờ; mỗi lượt kiểm tối đa 50 cuốn. Tên,
mã hàng và spid phải khớp sản phẩm còn hàng. Dùng giá mới của API, giảm ít
nhất 20%, ISBN đúng số kiểm tra, đủ tác giả/NXB/số trang/bìa và ảnh Tiki đúng
sản phẩm. Luồng discovery giới hạn hạn sách ở giá xác nhận +24 giờ,
kể cả khi kho ứng viên giữ hạn dài hơn; không dùng giờ chạy để gia hạn.
`booksCurated` chọn nhóm nhu cầu; câu “Đọc khi bạn…” chỉ lấy từ `booksBlurbs`
có `approved:true`, cùng hợp đồng tệp biên tập của V2-254.

`partnerOffers` dùng hợp đồng của `fixtures/partner-offers.sample.json`:
bản chụp chiến dịch đã duyệt, `campaignStatus` và phản hồi Coupon API. Luồng gọi lại bộ kiểm
`partner-offers-job`, lấy Highlands và The Coffee House cho cà phê, Kim Đồng
cho mã sách. Điều kiện giờ/cửa hàng phải có trong nguồn. Không chạy job thật.
Từ V2-256, job mặc định đọc `state/partners/at-campaign-status.json` do người
vận hành cung cấp; thiếu/hỏng tệp thì giữ lại ưu đãi, không dùng mẫu thay thế.
Schema nằm ở `config/at-campaign-status.schema.json`; ví dụ **giả lập** nằm
trong `campaignStatus` của fixture trên. Mỗi campaign có `campaign` (ID chuỗi),
`merchant`, `domain`, `status`, `checked_at`, `source_url`, `sample_link`,
`redirect`. Chỉ `approved` mới qua cổng; ngày kiểm phải mới dưới 24 giờ.
`redirect` phải chứa chuỗi chuyển hướng liên tục, kết thúc HTTP 2xx ở đúng
trang đối tác với mã theo dõi theo bộ kiểm hiện có. Duyệt API hoặc link đúng
cấu trúc chưa đủ. Hạn hiển thị đối tác không vượt ngày kiểm cổng +24 giờ.
Link mẫu không thay bằng chứng kiểm đích của từng ưu đãi lúc công bố.
`bookCoupons` là `{observed_at, data:[dòng Coupon API]}`; mỗi dòng cần category
Sách/Books rõ ràng, merchant theo config, campaign_id đã duyệt, status=1,
start_date/end_date có múi giờ (hoặc thời gian civil bảo thủ như adapter cũ),
link, aff_link, content và coupons[].coupon_code. Không đếm mã là đầu sách.

`products` là mảng SKU từ adapter feed đã chuẩn hóa: `id`, `status:AVAILABLE`,
`title`, `merchant`, `product_id`, `spid` nếu Tiki, `source_url`, `affiliate_url`,
`observed_at`, `expires_at`, `price_vnd`, `listing_price_vnd`, `image_url`,
`in_stock:true`, `category`, `source_updated_at`, `priceSource.provider`.
LazAffiliate cần thêm `affiliateEvidence` theo guard hiện có; Lazada AT giữ
cổng chờ duyệt. `marketplaceFeed` là nguồn thay thế cho mảng này, nhận
`{records:[SKU chuẩn hóa]}` hoặc bản chụp AT `{provider, endpoint, observed_at,
data:[dòng gốc]}` với `url,aff_link,name,cate,price,discount,update_time,image,
inventory_status:available`. `price` là giá niêm yết, `discount` là giá bán.
Không dùng giờ chạy thay giờ cập nhật; giá phải giảm ít nhất 20%, nguồn mới
dưới 72 giờ, có ảnh và bằng chứng còn hàng. Không suy giá từ mức giảm quảng cáo.

Kho cà phê bổ sung **e-voucher đồ uống**, nhận dạng đồng thời qua tên và
danh mục nguồn. Cần `terms`/`desc` và hạn đổi voucher thật ở
`provider_end_time`/`end_date`/`provider_expires_at`; `expires_at` làm mới giá
không thay hạn đổi voucher. Ly giữ nhiệt, cà phê gói/hòa tan/phin giấy/văn phòng
giảm từ 20% được tính riêng với `kind:COFFEE_GOODS`, dùng hạn giá nguồn;
không biến thành voucher. Tên và danh mục phải cùng khớp. Bản ghi cà phê dùng
id `coffee-<id SKU>`; SKU gốc vẫn được giữ cho cross-sell với `/go` riêng.
Không có năm ứng viên hợp lệ thì JSON ghi thiếu, không tạo thêm ưu đãi.

`lib/cross-sell.mjs` trả tối đa ba món theo ngữ cảnh: `cinema_dn`, `events_dn`
lấy sạc dự phòng/quạt mini/áo mưa gọn; `coffee_work` lấy cáp 2m/củ sạc/ly giữ
nhiệt; `books` lấy đèn đọc. Ưu tiên đa sàn rồi đa danh mục; thiếu hai món hoặc
hai sàn thì ghi `INSUFFICIENT_VERIFIED_DEALS` và giữ những món đúng đang có.
Tệp tùy chọn `state/editorial/cross-sell-picks.json` có cấu trúc
`{"schema":"jayt-cross-sell-picks-v1","contexts":{"coffee_work":[{"merchant":"shopee","sku":"SKU đã chọn"}]}}`.
Thứ tự biên tập chỉ ưu tiên trong ứng viên đã qua cổng; không cứu giá cũ,
link sai hoặc món sai ngữ cảnh. SKU phải kèm sàn để không nhầm giữa các sàn.

Kết quả `collectDiscovery` và JSON `--status-file` có `coffeeInventory`
(`fresh_count`, `total_count`, `by_source` với số tươi/tổng, trạng thái thiếu)
và `crossSell` theo ngữ cảnh. Thẻ công khai dùng `/go/discovery?id=...` cho cả
hành động và nguồn; URL sàn thô chỉ nằm trong ứng viên nội bộ. Mẫu luôn chặn
công bố, kể cả khi chỉ có cờ mẫu trong tệp kiểm cổng hoặc tệp biên tập.
Các lệnh kiểm V2-256 hoàn toàn cục bộ:

```powershell
node --test tests/coffee-cross-sell.test.mjs tests/enrich-tiki-and-partners.test.mjs tests/discovery-feed.test.mjs tests/truth-and-affiliate-guard.test.mjs
node scripts/partner-offers-job.mjs --fixture fixtures/partner-offers.sample.json
```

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

Mọi link công khai cần `affiliate_url` đã cấp và bằng chứng theo tới trang đích
có mã theo dõi JayT. `link_policy:OFFICIAL_NO_AFFILIATE` kèm `action_url`
trùng `source_url`, `reviewed_by`, `no_affiliate_reason` chỉ giữ dữ kiện nguồn
nội bộ; không đủ điều kiện công bố. `/go` không chuyển tới link thô, kể cả
bản ghi cũ từng được nhập. Không tạo campaign hoặc link rạp chưa được cấp.
Schema nhập tay: `config/discovery-manual.schema.json`; runtime kiểm thêm
nguồn, thời gian và affiliate. Các đường `/fixture-only/` trong mẫu không
phải đường lịch chiếu đã xác minh.

`redirectWitnesses[id]` lưu kết quả người vận hành đã theo link:
`affiliate_url`, `publisher_id` đúng JayT, `observed_at`, `final_url`,
`tracking_key` (aff_id, aff_sid, affiliate_id, publisher_id hoặc click_id),
`tracking_value` khớp query trang đích. Không lấy link đúng cấu trúc làm bằng
chứng redirect. Chứng cứ quá 24 giờ cần kiểm lại. Dữ liệu giả lập phải có
`fixtureOnly:true`, tuyệt đối không xóa cờ để công bố.

Khi chạy mặc định, có thể nạp riêng `state/inbox/discovery-marketplace.json`,
`state/inbox/book-coupons.json`, `state/inbox/partner-offers.json`; nội dung
theo đúng các trường `marketplaceFeed`, `bookCoupons`, `partnerOffers` ở trên.
Trường đã có trong `discovery.json` được ưu tiên. Đây là hợp đồng GIẢ ĐỊNH
theo adapter; không xác nhận đã có dữ liệu thật hoặc đã bật lịch vận hành.
JSON `--status-file` ghi `result:DONE`, phạm vi mã offline, cùng `NEEDS_DATA`
theo bốn loại: chủ nhập, tên tệp, trường nguồn/hạn/link và bằng chứng còn thiếu.
`active_count:null` nghĩa là chưa công bố, không phải kho thật bằng 0;
`candidate_count` chỉ là số qua kiểm. Fixture nằm ở `fixtures/discovery.sample.mjs`
(35 sách, ưu đãi cà phê, 5 lối tắt rạp và 5 sự kiện kiểm thử có hạn).
Kiểm tái lập bằng `node --test tests/discovery-feed.test.mjs`; mẫu không
được ghi D1. Các nguồn và redirect thật do Tổng Điều Hành nạp sau.

Triển khai sau khi có dữ liệu thật: áp migration `migrations/v2-247-discovery.sql`,
runner gọi `collectDiscovery` rồi `publishDiscovery(result, D1, {redirectWitnesses})`.
API nhập chỉ là hàm nội bộ, không mở endpoint ghi công khai; CLI chỉ dry-run.
V2-246 thêm bộ điều phối cục bộ `feed-jobs.ps1`; lịch máy vận hành bên ngoài repo chưa được thay đổi.
Worker phục vụ `GET /v1/discovery`, `GET /v1/inventory-health` và
`GET /go/discovery?id=...`. Triển khai cùng origin hoặc proxy ba route này
trên host giao diện để giữ đường dẫn tương đối đúng. Chưa sửa giao diện.
Kho và `/go` kiểm lại nguồn/hạn/affiliate; hết hạn trả 410, không chuyển sàn.

## Bộ điều phối V2-246

```powershell
./feed-jobs.ps1 -PartnerOffers -BooksTiki
./feed-jobs.ps1 -Highlands -TheCoffeeHouse -PheLa -KimDong -SamsungStudent -Vexere -BooksTiki -InputFile <discovery.json>
node --test tests/feed-jobs.test.mjs tests/enrich-tiki-and-partners.test.mjs tests/discovery-feed.test.mjs
```

Mặc định chỉ dry-run; từng job tắt tới khi có cờ bật. `-PartnerOffers` bật sáu
đối tác, hoặc bật riêng từng tên như ví dụ. Mutex `Local\JayTFeedJobs` giữ một
lượt chạy; runner nhận lịch gọi mỗi bốn giờ, mốc 00/04/08/12/16/20 giờ Việt Nam.
Không cài tác vụ Windows hay đổi lịch bên ngoài repo, không nhận Execute,
không tải mạng và không cào HTML. Bộ điều phối dùng lại adapter ưu đãi cùng
`parseTikiDetails` trong luồng sách V2-247 (chung với `enrich-tiki-pdp`).
Phê La chỉ có bản ghi khi có chiến dịch đã duyệt và link đã cấp trong bản chụp;
không tự tạo campaign. Samsung Student/Vexere được giữ riêng trong `partnerRecords`.

Đầu vào mặc định vẫn là `state/inbox/discovery.json`, hợp đồng như trên. Đầu ra
`state/feed-jobs.status.json` gồm `sources` theo từng job và `buckets` theo bốn
loại cà phê/phim/sách/sự kiện. `fresh_count` là số ứng viên qua bộ kiểm,
`total_tracked` là số mã khác nhau đã kiểm trong lượt và bản trước; mã sách
Kim Đồng không tính thành đầu sách. Thiếu nguồn ghi `chưa có nguồn` và `null`,
không thay bằng số 0. `active_count` luôn `null` vì dry-run chưa công bố;
không dùng số ứng viên mẫu làm tồn kho thật. JSON giữ cờ `fixtureOnly` và
`publication`; bảng OPC cần đọc các cờ này. Log nối thêm các sự kiện
`FEED_SOURCE_STATUS`, `FEED_BUCKET_STATUS`, `FEED_CLEANUP` vào `FEED_JOBS.log`.

Mỗi lượt kiểm lại toàn bộ bản ghi đầu ra trước, kể cả job đang tắt: ưu đãi quá
hạn nguồn/cửa sổ bảo thủ hoặc quá 48 giờ không được giữ; sách chạm 72 giờ
không được giữ, API trang chủ kiểm lại khi đọc. Nguồn lỗi vẫn giữ bản cũ còn
hợp lệ với nguyên giờ nguồn. Dữ liệu mẫu không chuyển vào lượt dữ liệu thật.
JSON trạng thái được thay nguyên tử sau khi dọn; không xóa hay ghi D1.
Chỉ kiểm cấu trúc affiliate cục bộ; chưa có chứng cứ tới sàn kèm mã theo dõi
thì giữ `HELD_REDIRECT_NOT_CHECKED`. Không coi dry-run là dữ liệu sống đã lên web.

JSON trạng thái có bốn loại, `candidate_count` là số mẫu/ứng viên, `active_count`
chỉ có số khi đọc dữ liệu công bố thật. Chưa xác minh thì null/UNVERIFIED,
không nâng mẫu thành kho thật và không lặp các mẫu số tĩnh 27/5/2 cũ.
API trạng thái lấy số đang sống và tổng theo dõi từ D1 ở thời điểm đọc.

Kiểm ngoại tuyến: `node --test tests/discovery-feed.test.mjs` gồm 35 đầu sách
và năm ưu đãi cà phê tổng hợp có nhãn mẫu, kiểm biên giảm giá, nguồn cũ,
giá/seller không khớp, link sai, nhập tay có hạn, SQLite và đường `/go`.
Đây là bằng chứng hành vi phần mềm; không xác nhận giá hay chiến dịch thật.
