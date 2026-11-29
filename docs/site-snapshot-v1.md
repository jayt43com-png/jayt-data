# Hợp đồng site-snapshot-v1

`assistantCombos` chứa đáp án từ `lib/assistant-and-combo-generator.mjs`, kiểm bằng
`config/assistant-combos.schema.json`. Actions chạy bộ sinh mỗi hai giờ; builder
cloud cũng sinh lại từ catalog, mã qua kiểm và `danang-live-feed` trước khi xuất
snapshot. Bản máy đọc riêng là `state/out/assistant-combos.json`; giao diện vẫn chỉ
đọc site-snapshot. Gói có hạn tối đa hai giờ và bị lọc lại khi đọc hoặc chuyển hướng.
Job độc lập `node scripts/assistant-and-combo-generator.mjs` chỉ đọc tệp cục bộ;
 nguồn hỏng thì xây lại từ đầu vào đã nhận trong `state/cloud/assistant/input.json`,
không gia hạn bằng chứng và không thay bản đang phục vụ nếu cổng kiểm lỗi.

Nguồn máy bổ sung `state/inbox/assistant-locations.json` có dạng `{records: [...]}`.
Mỗi bản ghi gồm `id` trùng mã quán/rạp, `city: "da-nang"`, `district` dùng một trong
`hai-chau`, `thanh-khe`, `son-tra`, `ngu-hanh-son`, `lien-chieu`, `cam-le`, `hoa-vang`,
`lat`, `lng`, `status: "verified"`, `source_url` HTTPS, `observed_at`, `expires_at`
có múi giờ. Không suy tọa độ từ tên, không suy quận từ rạp. Cùng quận và khoảng cách
đường chim bay tối đa 3 km là điều kiện chọn; không khẳng định khoảng cách đường đi.
Không đủ bằng chứng thì giữ gói rỗng cùng mã lý do. Combo dùng giờ Việt Nam, bắt đầu
ăn từ 18 giờ hoặc giờ hiện tại nếu muộn hơn; chừa 40 phút ăn, 10 phút chuyển quán,
30 phút cà phê và ít nhất 20 phút trước phim. Đây là lịch gợi ý, không phải cam kết
thời gian di chuyển. Link vé và mọi món/mã phải có bằng chứng affiliate tới đích;
không có thì giữ rỗng, không xuất đường mua trực tiếp.

Luồng cập nhật: `scripts/cloud-feed-jobs.mjs --live` gọi builder với publisher D1
hiện có. Builder kiểm schema, honesty, affiliate, giao diện và đối chiếu nguồn
trên chính cặp tệp vừa xây trước mọi lệnh ghi snapshot vào D1. Gate lỗi giữ bản
đang phục vụ. Actions chạy kiểm tra hồi quy trước bước live. Bảng
`site_snapshot_current` được tạo khi xuất bản lần đầu; một hàng chứa cả snapshot
và registry riêng, thay thế nguyên tử bằng một câu SQL. Build cũ không ghi đè build
mới. Lượt chạy không có feed dùng được cũng không thay bản đã xuất bản. Worker đọc
hàng này qua `JAYT_DATA_DB` ở mỗi yêu cầu snapshot hoặc `/go/snapshot-*`, không
đọc JSON đóng gói và không cần deploy lại để cập nhật dữ liệu. Lỗi lưu giữ bản trước;
thiếu bản hoặc lỗi đọc trả 503, không dùng fixture hay bundle làm dự phòng.
`/go/discovery` và các namespace khác tiếp tục tới handler cũ mà không đọc snapshot.

Luồng cloud lưu cả đầu vào riêng trong cùng hàng D1 để lần chạy sau giữ nguyên
bản ghi, giờ kiểm và registry của từng feed chưa xuất bản được; vẫn loại mục hết
hạn khi xây/đọc, không gia hạn nguồn. Chỉ job giá hoặc selector thành công không
được xuất snapshot. Capture coupon rỗng, lỗi chuẩn hóa hoặc còn bản ghi bị giữ
không thay capture trước. Shopee trực tiếp và capture coupon là hai nguồn độc lập.
GIẢ ĐỊNH khi nâng cấp bản D1 cũ chưa có đầu vào: chỉ dùng cache nếu xây lại khớp
toàn bộ snapshot cũ; thiếu cache thì giữ nguyên bản đang phục vụ, cần dữ liệu nguồn.

Actions chạy luồng live trên và kiểm lại đúng cặp tệp trong `state/cloud/`; artifact
chỉ phục vụ kiểm tra, không phải nguồn runtime. Builder CLI và `feed-jobs.mjs`
chạy cục bộ vẫn chỉ tạo tệp để kiểm tra; không tự ghi D1 hay gọi mạng. Publisher là
tham số có chủ ý của `runBuildSnapshot`, chỉ luồng live truyền vào.

Cổng HTML cho entrypoint mới dùng shell rỗng của demo: `main`, `h1`, `p`, `div`,
hai id `status`/`shelves` và ba câu chữ trình bày đã duyệt trong gate. Mọi nội dung
kệ và sản phẩm phải dựng từ snapshot; HTML có dữ liệu, thuộc tính `data-*`, template,
comment hoặc câu chữ ngoài shell đều bị chặn. Đây là kiểm tra bảo thủ: muốn đổi chữ
shell phải duyệt cùng thay đổi gate. Gán href chỉ được dùng `.href = item.goPath`
hoặc `.href = item.source.goPath`; các cách `setAttribute`, kể cả tên thuộc tính
động và namespace, đều bị chặn. Không dùng cách đổi thuộc tính để né hợp đồng.
JavaScript chỉ được dùng tập chữ trình bày đã duyệt trong gate; chữ sản phẩm trong
lời gọi hàm, gán biến, textContent hoặc template cũng bị chặn. Mọi phép ghi qua
thuộc tính tính toán, kể cả `action['h'+'ref']`, nằm ngoài hợp đồng renderer này.

Một giao diện mới chỉ đọc `GET /studio-api/snapshot`. Schema máy đọc nằm tại
`config/site-snapshot-v1.schema.json` (JSON Schema draft 2020-12). Không nối lại
API deal, voucher, phim hoặc sách tại giao diện. Không nhập catalog trong HTML,
JavaScript, JSON trong thẻ script, thuộc tính data hay mã JSX. Không nhúng sản phẩm,
giá, mã, lịch hoặc link mua để làm bản dự phòng khi API lỗi.

## Dữ liệu công khai

Gốc có `schema`, `generatedAt`, `fixtureOnly`, `shelves`. Kệ giữ thứ tự từ máy xây:

| Mã kệ | Nguồn và thứ tự |
| --- | --- |
| deals | Catalog chuẩn hóa qua `selectDeals` V2-267, giữ nguyên ranking |
| vouchers-shopee, vouchers-tiktokshop, vouchers-lazada, vouchers-tiki, vouchers-cellphones | `feeds.coupons.records` V2-253/266, giữ thứ tự nguồn trong mỗi sàn |
| danang-places | Fact từ venue-source và menu/giờ mở cửa qua bộ chiếu Đà Nẵng; hoặc bản ghi biên tập có bằng chứng |
| danang-cinemas | films và cheapDays/hotMovies/shortcuts trong inventory giải trí, hoặc discovery đã chuẩn hóa |
| danang-events | events trong inventory giải trí và discovery đã chuẩn hóa |
| danang-coffee | Discovery coffee_offers và partnerRecords |
| books | Books inventory qua inventoryRecords hoặc discovery books đã kiểm |
| countdown11 | Verification của sale-calendar, chỉ lịch 11.11 đã xác minh |
| quick-picks | Bản ghi biên tập có bằng chứng; nếu thiếu thì dùng ba deal đầu đã qua cùng cổng |
| my-cabinet | Kệ cá nhân rỗng trên máy chủ; trình bày các id đã lưu còn có trong snapshot |

Mỗi kệ có `id`, `title`, `status` READY/EMPTY, `emptyReason`, `items`. Không bỏ kệ
rỗng và không thay bằng khẳng định có ưu đãi. `emptyReason` đến từ dữ liệu máy chủ.
Thứ tự mảng là thứ tự hiển thị; `rank` bắt đầu từ 1 trong từng kệ. Ngoài deal,
thứ tự biên tập/nguồn là thứ tự đã chọn, không tự gán điểm ưu đãi tưởng tượng.

Mỗi mục có cùng cấu trúc:

| Trường | Cách dùng |
| --- | --- |
| id | Danh tính có tiền tố sàn/nhóm; giữ nguyên để lưu Tủ của tôi |
| rank, title, platform | Thứ tự, chữ chính và nhãn sàn |
| image | URL ảnh nguồn hoặc null khi thiếu; không bịa ảnh hay bắt buộc tải font |
| source.label, source.checkedAt, source.goPath | Nhãn nguồn, giờ kiểm có múi giờ, nút nguồn qua affiliate |
| expiresAt | Hạn hiển thị bảo thủ: nhỏ nhất của hạn nguồn, hạn sự kiện và 72 giờ từ lần kiểm |
| reason | Lý do hiển thị; deal lấy số giảm thật từ selector |
| status, statusReason | AVAILABLE có nút; NEEDS_AFFILIATE giữ thông tin nguồn, không phát link chưa đạt |
| goPath | `/go/snapshot-<slug>` đã có bộ xử lý; null nếu chưa có bằng chứng affiliate |
| priceVnd | Số nguyên đồng đã kiểm ở selector/discovery; null khi không có giá chắc chắn |
| terms, code | Điều kiện, mã có nguồn hoặc null |

`generatedAt` là giờ xây, **không** thay giờ kiểm của từng mục. Không dùng nó để
gia hạn feed. Không suy giá gốc, tồn kho, đánh giá hay đếm ngược từ dữ liệu thiếu.
Lịch 11.11 hiển thị khoảng ngày đã xác minh trong reason; hợp đồng này không phát
đồng hồ đếm ngược hoặc khẳng định khan hiếm. `image: null` chỉ ẩn ảnh.

## Đầu vào và lệnh xây, hoàn toàn cục bộ

`node scripts/build-snapshot.mjs` đọc các tệp tùy chọn dưới repo:

| Khóa đầu vào | Tệp mặc định |
| --- | --- |
| catalog | preview-commerce-catalog.json |
| feeds | state/feed-jobs.status.json |
| entertainment | state/entertainment/inventory.json |
| venues | state/editorial/dn-venues.json |
| books | state/books.status.json |
| bookCurated, bookBlurbs | state/editorial/books-curated.json, books-blurbs.json |
| saleCalendar | state/sale-calendar.verification.json |
| quickPicks | state/quick-picks.json |
| links | state/snapshot-links.json |
| couponInput, couponSnapshot | state/inbox/coupon-multi.json hoặc coupons-accesstrade.json |

Tệp chưa có được xem là thiếu nguồn; JSON hỏng làm lần xây độc lập thất bại. Khi chạy cloud, từng nguồn lỗi giữ bản cũ còn hạn; nguồn mới hợp lệ vẫn được gộp riêng, kể cả sách, phim, sự kiện và lịch 11.11. Catalog nhận
records/items/catalog.items/batches như selector. Books nhận inventory candidates
hoặc records chuẩn hóa. Venues nhận venues theo hợp đồng menu/giờ hiện có, hoặc
records biên tập. Quick-picks nhận records biên tập theo evidenceValid: id, title,
selection_reason, source_url, status=verified, source_type, verified_by,
verified_at, expires_at. Đây là hợp đồng biên tập nội bộ, không giả định schema API sàn.

Chỉ nhận đầu ra chuẩn hóa, không gọi mạng, không đọc token, không nạp fixture khi
nguồn thật vắng. `--input <tệp>` thay toàn bộ đầu vào bằng một envelope có các khóa
trên. `--now <ISO>`, `--output <tệp>`, `--routes <tệp>`, `--root <thư-mục>` phục vụ
kiểm tra và đóng gói. Kết quả mặc định là `src/site-snapshot.json` và registry riêng
`src/snapshot-routes.json`. Registry **không** được đưa vào trang hay thư mục tĩnh.
Coupon inbox V2-253 hoặc snapshot API V2-266 được chuẩn hóa lại bằng
collectMultiCoupons với cùng giờ xây; không đọc dữ liệu API thô ở trình duyệt.

### Đo độ phủ ảnh Đà Nẵng ở pha 2 (V2-11475, V2-11501)

Sau khi runner cập nhật nguồn thật và sổ ảnh, chạy từ gốc repo để **xây lại**
snapshot trước khi đọc số đo; không dùng snapshot đã xuất hoặc fixture làm đầu vào:

```sh
node scripts/build-snapshot.mjs --root . --output state/phase2/site-snapshot.json --routes state/phase2/snapshot-routes.json
```

Lệnh chỉ xây cục bộ, không công bố lên D1. Đọc dòng
`SNAPSHOT_DANANG_PHOTO_COVERAGE` của chính lần chạy này: `snapshotFile` phải là
`state/phase2/site-snapshot.json`, `generatedAt` là giờ xây mới và `fixtureOnly`
phải là `false` để dùng làm bằng chứng thực tế. Nếu build lỗi thì không dùng tệp
cũ còn lại. Thiếu nguồn thì ghi thiếu, không thay bằng fixture hay đổi giờ kiểm.

`coverage_pct` đo mục có **ảnh hoặc lý do thiếu ảnh**, không phải tỷ lệ có ảnh.
Đọc riêng `with_photo`, `with_reason`, `uncovered` và `by_block`; chỉ kết luận đủ
phủ khi `total > 0`, `uncovered = 0`. Tổng bằng 0 có phần trăm `null`, không phải
100%. Kết quả 100% trong `tests/danang-photo-contract.test.mjs` là bằng chứng
fixture offline; độ phủ thực tế phải lấy từ lệnh pha 2 trên.

`runFeedJobs` gọi builder sau lần gom feed, ghi cạnh status của lần chạy. Dữ liệu
mẫu nằm riêng tại thư mục đầu ra thử nghiệm và luôn mang fixtureOnly. V2-268 dùng
các bản ghi đã PUBLISHED, lưu đầu vào vào `state/cloud/snapshot-input.json`, rồi xây
snapshot và registry cạnh đó. Builder chạy gate với chính đầu vào này trước khi
ghi D1; GitHub Actions kiểm lại artifact sau lần chạy. Không có bước deploy mới,
không commit từ workflow.

## Affiliate và cổng kiểm

`links` dùng hợp đồng registry đã có trong `lib/entertainment-links.mjs`:
goPath, platform, destination_url, aff_link, status=verified, fixtureOnly=false,
affiliateEvidence khi nhà cung cấp cần, redirect_report. Report phải là bản chụp
HOST trong bảy ngày, đúng sàn, URL đích, link đã cấp và chuỗi chuyển hướng liên tục
đến HTTP thành công có mã theo dõi tại sàn. Sai chủ affiliate, campaign, trang đăng
nhập, URL cuối, mã theo dõi, trùng binding hoặc hết hạn đều không phát nút.

Chỉ `/go/` chưa đủ để đạt. Builder dùng lại entertainmentAction, guardRecord và
redirectResultPass; bộ xử lý GET `/go/snapshot-<slug>` kiểm lại bằng chứng và hạn mục trước
khi trả 302 tới đúng aff_link. Registry thiếu giữ mục NEEDS_AFFILIATE và goPath=null.
Nút nguồn cũng dùng đường này, không bao giờ dùng source_url thô. Raw URL chỉ ở
đầu vào riêng của máy chủ; ngoại lệ media là image, không được dùng image làm href.

`node scripts/snapshot-gate.mjs` chạy JSON Schema, cửa sổ thời gian, rank, binding
affiliate và **xây lại từ đầu vào để đối chiếu toàn bộ snapshot**. Khi dùng đầu vào
riêng phải truyền cùng `--input`. Thay giá, tiêu đề, lý do hay giờ trong kết quả
sẽ không khớp. Gate giao diện mặc định kiểm demo; `--html <tệp>` dành cho trang mới
với một script module cùng thư mục. Gate chặn dữ liệu mục nhúng, anchor tĩnh, href
khác goPath, script inline, API phụ, remote script/style và HTML động. Đây là quy
ước cho các entrypoint mới; không tuyên bố đã chuyển các giao diện cũ sang snapshot.

Endpoint `/studio-api/snapshot` chỉ nhận GET, luôn no-store, bỏ mục hết hạn tại lúc
đọc, bỏ hành động nếu bằng chứng affiliate quá hạn. Bundle fixture bị từ chối 503;
link đã hết điều kiện trả 410. Không tự lấy dữ liệu khác khi API lỗi.

## Dựng trang tham chiếu

`snapshot-render-demo.html` + `.js` + `.css` là ví dụ nhỏ, dùng font hệ thống và
CSP chỉ cho script/style/connect cùng nguồn. Đặt ba tệp trên cùng origin có endpoint
snapshot. Không cần API key, thư viện, CSP cho nhà cung cấp hay nối từng feed.
Tại repo dữ liệu này các tệp chỉ là tham chiếu; không thay giao diện chính thức và
không tự công bố trang mới. Worker hiện có phục vụ endpoint dữ liệu và go registry.

Trình bày shelf.title, emptyReason, item.title/reason bằng textContent. Nút chỉ có
khi status=AVAILABLE và goPath hợp lệ; điều kiện đặt trong details. Không nối aff_link
ở trình duyệt. Tủ của tôi chỉ lưu mảng id trong `jayt-saved-snapshot-ids`, rồi tìm
trong snapshot mới nhất; không giữ bản sao giá hay link trong localStorage. Demo
chỉ minh họa đọc các id này. Trang tải lại dữ liệu theo chu kỳ, máy chủ tiếp tục
chặn hành động hết hạn. Mọi id mà script dùng đều có trong HTML.

Kiểm tra không mạng: `node --test tests/site-snapshot.test.mjs`, rồi chạy builder
và gate. Fixture trong `fixtures/site-snapshot.sample.mjs` chỉ chứng minh hợp đồng,
không được đổi nhãn thành dữ liệu thật. Không dùng fixture làm fallback sản phẩm.

## Dán link ngoài kho (V2-278)

Worker nhận `GET /studio-api/resolve?url=…` hoặc `POST /studio-api/resolve`
với JSON `{ "url": "…" }`. Kết quả `jayt-link-result-v1` gồm `platform`,
`itemId`, `shopId`, `goPath`, `primaryCoupon`, `backupCoupons`, `couponStatus`.
Giải link và kiểm tracking dùng chung hạn 1.400 ms; mỗi bước chỉ được tới host
đã cho phép của cùng sàn. Không tải tài nguyên trang hoặc gửi cookie.

Builder giữ `resolver` riêng trong cùng bản ghi D1 với snapshot: catalog, mã sống
đã bỏ hàng chờ kiểm lại, registry, template và biên nhận link. Template/biên nhận
đọc từ `state/inbox/deeplink-backfill.json`, giữ quy ước `templates`/`issuedLinks`
của bộ backfill. Phải có nguồn cấp thật và `verified: true`; không suy template
từ một link mẫu. Lazada dùng biên nhận LazAffiliate đúng link và tài khoản đã duyệt.
Thiếu nguồn cấp link thì giữ lỗi máy; không tạo đường mua giả. Thiếu mã thì vẫn giữ
đường mua đã xác minh, trả `SOURCE_REFRESH_REQUIRED` hoặc `PRIMARY_ONLY`, không bịa
mã dự phòng. Khi chưa có giá đã kiểm, mã ghi `conditional: true`, `discountVnd: null`.

Registry của resolver giữ riêng các link đã kiểm, kể cả mã không được chọn lên kệ.
`/go/snapshot-…` cho mã này kiểm lại thời gian nguồn (dưới 72 giờ), hạn mã, hàng chờ
kiểm lại và bằng chứng affiliate lúc bấm. Không đưa registry hoặc URL nguồn thô vào
snapshot công khai. Khi không có giá, `rankingBasis: CONDITIONS_ONLY` ưu tiên mức
đơn tối thiểu thấp hơn; các mã giảm tiền cùng ngưỡng được xếp theo mức giảm sau
giới hạn giảm, rồi id ổn định. Mã phần trăm giữ thứ tự ổn định khi chưa biết giá;
không so mức giảm trên các giỏ tự giả định.
Khi có giá đã kiểm, `rankingBasis: VERIFIED_PRICE` xếp theo số tiền giảm thực tế.

GitHub Actions có thể nhận cấu hình cấp link từ biến kho `JAYT_RESOLVER_SOURCES`
(JSON cùng cấu trúc `templates`/`issuedLinks` của inbox). Luồng cloud giữ cấu hình
đã nhận khi inbox vắng hoặc không hợp lệ. Mỗi template hoặc biên nhận phải có
`verified: true`, `source` là nguồn cấp thật không rỗng, không mang nhãn fixture.
Template dùng các biến `{url}`, `{publisherId}`, `{campaignId}` đã được bộ backfill
hỗ trợ; biên nhận giữ `url`, `aff_link` và `affiliateEvidence` cho đúng đích được cấp.
Không có template mặc định, không suy từ ví dụ, không tự mở chiến dịch Lazada AT.
LazAffiliate vẫn cần biên nhận link riêng cho đúng sản phẩm. Kho hiện không kèm
nguồn cấp thật cho mọi sản phẩm của cả năm sàn; cấu hình/inbox phải do nguồn cấp
được xác minh cung cấp. Kiểm thử giả lập không thay thế bằng chứng này.

`/go/resolve-<id>` đọc `resolver_links` (migration `0278_resolver_links.sql`),
kiểm lại bằng chứng và hết hiệu lực sau tối đa một giờ. Dữ liệu giả lập không được
phục vụ ở chế độ thật. Snapshot công khai có `resolverEnabled`, mặc định bật;
đặt biến Worker `STUDIO_RESOLVER_ENABLED=false` để tắt API và đường mua mới.
Actions chạy `tests/link-resolver.test.mjs` trước triển khai, áp migration,
và hoàn tác Worker dữ liệu nếu cổng sau triển khai thất bại. Snapshot không qua
cổng kiểm giữ nguyên bản D1 trước đó. Kiểm thử không mạng bằng
`node --test tests/link-resolver.test.mjs tests/site-snapshot.test.mjs`.
