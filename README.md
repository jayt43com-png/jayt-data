# jayt-data

Worker kéo dữ liệu chỉ đọc cho jayt43.com. Xem mục V2-20 trong v2\BACKLOG.md.
reference/ là mã gốc để đối chiếu; test/fixtures/ cắt từ lần kéo chỉ đọc 30/10.

Luồng giá Tiki V2-28 (chỉ xây, chưa deploy):

- `src/tiki.js` chỉ GET `https://tiki.vn/api/v2/products/<id>?spid=<spid>`, không token, không theo redirect, không trộn giá sàn khác hay dùng `/v1/datafeeds`. Mỗi món tối đa 1 GET, 10 giây kể cả đọc body, body tối đa 256 KiB; vượt ngưỡng thì HELD, không thử lại trong lượt.
- Giữ nguyên hai cron trong `wrangler.toml`. Mỗi lượt lần lượt xử lý tối đa 3 cặp sản phẩm/spid, ưu tiên món chưa kiểm rồi món kiểm lâu nhất; món lỗi vẫn chuyển xuống cuối hàng. Hai lượt/ngày xử lý tối đa 6 cặp/ngày, không hứa mỗi món được kiểm hai lần/ngày nếu danh sách dài hơn 3. Không tự tăng lịch hoặc tạo lượt gọi nối tiếp.
- `tiki_products` là danh sách đầu vào đã duyệt, mặc định rỗng. Khóa là `product_id` và `spid` dạng chuỗi số; `baseline` là JSON theo hợp đồng đầu vào của `reference/collect-product-prices-r26.cjs`: `id` dạng `tiki:<id>`, `product_api`, `source_url`, `affiliate_url`, `title`, `image.source_url`, `seller` (`id`, `name`, `sku`, `seller_product_id` dạng chuỗi), và `selected_variant` nếu có. Chỉ nhập nhận dạng đã kiểm nguồn; không lấy tên, giá hay mã sản phẩm giả lập trong test để làm dữ liệu thật.
- `prices` lưu lần thử mới nhất; `price_history` lưu mọi lần thử, cả HELD. Có `requested_at` trước khi gọi, `received_at` khi nhận header, `observed_at` sau khi đọc body, nguồn API, seller, spid, HTTP Date, Age và hạn giá. Chưa nhận/đọc được thì giờ tương ứng là NULL, không điền giờ giả. View `current_tiki_prices` chỉ trả giá PUBLISHED còn hạn và sản phẩm còn bật; bên đọc phải dùng view này. Không có điểm công khai dữ liệu trong Worker.
- Cầu chì kiểm đúng món, seller, SKU, tên, ảnh và biến thể theo mã đối chiếu; thiếu giá, giá 0, thiếu giá niêm yết, hết hàng, lỗi mạng/JSON/HTTP, thiếu đồng hồ hoặc dữ liệu cũ đều HELD. Không suy ra giá gốc. Chọn ngưỡng thận trọng: lệch hơn 50% so với lần PUBLISHED gần nhất cùng cặp thì HELD; đúng biên 50% vẫn nhận. Giá HELD không làm mốc so sánh; lần lỗi làm rỗng giá đang dùng, lịch sử cũ vẫn giữ. Ghi lịch sử, giá hiện tại và tiến độ bằng một giao dịch D1; lượt đến muộn không đè lượt mới hơn.
- Hạn giá tối đa 12 giờ từ đồng hồ nguồn, có tính Age; Date vượt giờ nhận hơn 5 phút bị giữ. `observed_at` là giờ Worker đọc nguồn, không phải lời khẳng định giờ người bán đổi giá. Không tính hoặc gắn nhãn giá thấp nhất từ lịch sử.
- Bộ kiểm: `node test/run.mjs`; transport trong test được giả lập và chặn gọi mạng thật. `node --check src/index.js`, `node --check src/fuse.js`, `node --check src/tiki.js`. Số liệu CPU Node không xác nhận CPU Cloudflare; giới hạn lô và body giúp chặn khối lượng công việc, không cam kết phép đo chưa có.

Bước deploy cần Chủ tịch duyệt trước khi chạy bất cứ lệnh remote nào: bổ sung bản quy chuẩn nguồn mục 2, 5 (hiện chưa có trong `reference/`) và danh sách nhận dạng Tiki đã duyệt (hiện chưa có), rà lại ngưỡng lệch/hạn nguồn và sức chứa 3 món/lượt, kiểm thử schema trên D1 cục bộ, rồi duyệt áp dụng `schema.sql` vào D1 thật và deploy Worker bằng cấu hình hiện tại. Lượt không có danh sách trả HELD với lý do `TIKI_PRODUCTS_MISSING`. Chưa gọi API Tiki thật hoặc kiểm quyền/khả dụng nguồn trong mục này; chưa deploy và không đổi cron.

Job datafeed Tiki V2-46 (chỉ xây, chưa bật):

- Chạy trên máy bằng Node 24 trở lên, không thêm thư viện và không nối vào Worker hay cron. Nguồn cố định `http://datafeed.accesstrade.me/tiki.vn.csv`, không theo chuyển hướng. `price` là giá niêm yết, `discount` là giá bán, `sku` là spid; không tự suy ra giá gốc. `observed_at` và `source_date` lấy nguyên thời điểm Last-Modified của file, không phải giờ tải hay giờ người bán đổi giá. Hạn dùng tối đa 36 giờ từ mốc đó; không có nhãn giá thấp nhất.
- Đọc CSV theo luồng, hỗ trợ dấu phẩy, dấu nháy và xuống dòng trong trường; bỏ nội dung `desc` ngay khi đọc. Chỉ giữ tối đa 5.000 món: ưu tiên toàn bộ danh sách spid JayT được truyền bằng file JSON dạng mảng chuỗi số, rồi sách giảm ít nhất 20% theo thứ tự trong feed. Danh sách rỗng `[]` cho phép chỉ chọn sách. Thiếu bất kỳ spid JayT nào, trùng spid JayT hay danh sách vượt trần đều HELD.
- Nhận sách từ thành phần category bắt đầu bằng `Sách`, hoặc thành phần `Book`/`Books`. Không đoán từ tên sản phẩm hay riêng nhãn `Nhà Sách Tiki`, vì có thể chứa văn phòng phẩm. Nếu nguồn dùng mã/nhãn khác, truyền `--book-categories <file.json>` là mảng nhãn category nguyên văn đã duyệt. Chưa kiểm trực tiếp cách phân loại trong feed thật; cần duyệt ánh xạ trước khi bật để phủ đủ sách.
- Kiểm hết file trước khi ghi: sai CSV/UTF-8/nhận dạng/URL, giá không phải số nguyên dương, giá bán cao hơn niêm yết, thiếu Last-Modified, mốc tương lai, nguồn từ 36 giờ trở lên, không có món được chọn hay tổng dòng giảm quá nửa đều HELD. Dòng lỗi ở ngoài tập chọn và sau trần 5.000 vẫn chặn cả lượt. Mốc đầu là 45.106 dòng theo đầu bài; `--previous-rows` chỉ thay mốc đầu, cần duyệt khi chạy thật. Lần sau D1 dùng tổng dòng của lượt chốt gần nhất và kiểm lại trong giao dịch để chặn lượt chạy đồng thời vượt cầu chì. Dry-run dùng mốc đầu hoặc số truyền vào, không đọc D1.
- Cần áp dụng phần bổ sung trong `schema.sql` trước khi chạy thật: `price_feed_stage`, `price_feed_runs`, view nội bộ và trigger chốt lượt. REST API ghi lô tối đa 100 món và khoảng 48 KiB JSON mỗi lô; không thử lại tự động. Bảng tạm không được dùng để hiển thị. Chỉ câu lệnh chốt cuối mới ghi đồng thời `prices`, `price_history` và mốc lượt thành công. Lỗi bất kỳ lô nào không chốt; lỗi trong giao dịch chốt hoàn tác toàn bộ giá/lịch sử của lượt. Lô tạm của lượt lỗi có thể còn lại để dọn bằng thao tác riêng đã duyệt; chúng không làm mốc số dòng. Khi phản hồi chốt bị mất, kết quả trên máy có thể HELD dù D1 đã chốt đủ lượt; kiểm `price_feed_runs` trước khi chạy lại. Không có trạng thái công bố nửa lượt.
- `prices` làm mới nguồn/giờ/hạn cho mỗi lượt thành công; `price_history` thêm bản đầu và khi giá bán hoặc giá niêm yết đổi so với bản PUBLISHED gần nhất của đúng cặp product/spid. Không thêm lịch sử HELD. Lượt có thời điểm yêu cầu hoặc thời điểm nguồn cũ hơn giá đang lưu bị giữ toàn lượt. Dữ liệu seller chỉ ghi spid, xuất xứ feed, thông tin dòng nguồn và `seller_identity_verified:false`; feed không cấp danh tính người bán hay tồn kho nên không khẳng định các thông tin đó. Không tự thêm nhận dạng vào `tiki_products`: sách mới được lưu trong hai bảng giá nhưng chỉ sản phẩm đã đăng ký, đang bật và còn hạn mới qua view `current_tiki_prices` hiện có.

Lệnh kiểm thử hoàn toàn cục bộ (file mẫu là dữ liệu giả lập chỉ dành cho test):

```powershell
node --check scripts/price-feed-job.mjs
node --check test/price-feed.mjs
node --check test/run.mjs
node test/run.mjs
```

Chạy thử với bản CSV đã tải và Last-Modified đi cùng chính bản đó; không dùng giờ sửa file trên máy. Lệnh sau minh họa tham số, cần thay các phần trong dấu `<...>` bằng đầu vào thật đã duyệt:

```powershell
node scripts/price-feed-job.mjs --spids <danh-sach-spid.json> --feed-file <tiki.vn.csv> --last-modified "<Last-Modified nguyên văn>" --dry-run
```

Mặc định luôn dry-run; cờ này không cần token và không gọi D1. Bỏ `--feed-file` và `--last-modified` thì job GET đúng nguồn feed để lấy body theo luồng cùng Last-Modified; đây là lệnh mạng, chưa chạy trong mục này. Khi được duyệt ghi thật, thêm `--execute` (không kết hợp với `--dry-run`); cấu hình qua môi trường `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_DATABASE_ID`, `CLOUDFLARE_API_TOKEN_V3`. Token cần quyền D1 cho đúng tài khoản/cơ sở dữ liệu, không đặt vào file, lệnh tham số hay log. Chẩn đoán chỉ in mã lỗi cố định, không in body lỗi hay token. HELD trả mã thoát 1. Có thể dùng cùng lệnh trên với `--execute` sau phê duyệt; job không tự tạo lịch, áp dụng schema hay deploy.

Chủ tịch cần duyệt trước khi bật: quyền dùng và cách tải nguồn HTTP do đối tác cấp; danh sách spid JayT, ánh xạ category sách và độ phủ của feed; mốc đầu 45.106 dòng, hạn 36 giờ và trần 5.000; cách diễn giải Last-Modified ở cấp file cùng giới hạn danh tính seller/tồn kho; tài khoản D1, quyền token, schema bổ sung và thử lô/chốt trên D1 riêng. Việc thêm sách vào danh sách sản phẩm công khai, dọn lô tạm và bất kỳ lịch chạy nào cần duyệt riêng. Chưa gọi nguồn/D1 thật, chưa bật job, chưa tạo lịch và chưa deploy trong V2-46.

Job mã Shopee V2-47 (chỉ xây, chưa bật):

- `scripts/coupon-job.mjs` gọi `GET https://api.accesstrade.vn/v1/offers_informations/coupon?limit=50&page=<n>&is_next_day_coupon=false&merchant=<id>` qua `src/accesstrade.js` (merchant Shopee cố định `4742147753565840242` theo đầu bài, không tự dò). Chạy trên máy như `price-feed-job.mjs`, không nối Worker hay cron.
- Token không bao giờ ở tham số dòng lệnh, biến User, log hay repo: biến môi trường `ACCESSTRADE_ENV_FILE` chỉ tới một file, dòng `ACCESSTRADE_API_TOKEN=<token>`; job đọc dòng đó và không in ra bất cứ đâu, kể cả khi lỗi (chẩn đoán chỉ in mã lỗi cố định).
- Chuẩn hoá tái dùng `src/normalize.js`: `route()` kiểm đúng cấu trúc link phát hành của AccessTrade (`go.isclix.com/deep_link/<publisher>/<campaign_id>?url=...` trỏ đúng `shopee.vn`), `currentFeedWindow()` tính hạn hiển thị thận trọng từ `start_date`/`end_date`/`status`/`time_left`, `minimum()` đọc đơn tối thiểu từ mô tả. Mỗi dòng cần đúng một mã copy-code hợp lệ; không có mã (chỉ có link) hay có nhiều mã cùng lúc đều loại, không suy đoán mã đúng.
- Loại: mã hết hạn (`EXPIRED`), thiếu điều kiện/không mã (`MISSING_OR_AMBIGUOUS_CODE`), không đúng merchant hay cấu trúc link (`MERCHANT_MISMATCH`, `LINK_STRUCTURE_INVALID`), trùng `id` trong cùng lượt (`DUPLICATE_ID`, giữ bản đầu). Mã bị loại không ghi vào D1, chỉ đếm để báo cáo.
- Ghi `coupon_feed_shopee` theo lô qua `coupon_feed_stage`/`coupon_feed_runs` và trigger `publish_coupon_feed` trong `schema.sql`: lượt chốt thay toàn bộ tập mã hiện hành (mã không còn trong lượt mới bị gỡ, vì mã Shopee xoay vòng/hết hạn liên tục, khác giá Tiki theo spid cố định). Cầu chì: tổng dòng lượt mới phải ít nhất bằng nửa tổng dòng lượt chốt gần nhất (hoặc mốc đầu 3.716 nếu chưa có lượt nào); hụt quá nửa thì HELD, không ghi gì. Không nhãn giá/mã "tốt nhất" hay giả định chưa kiểm.
- `--dry-run` mặc định (không cần token nếu dùng dữ liệu đã tải sẵn; gọi API thật vẫn cần token). Thêm `--execute` khi được duyệt ghi D1, cấu hình D1 qua `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_DATABASE_ID`, `CLOUDFLARE_API_TOKEN_V3` như job giá.
- Bộ kiểm: `node test/run.mjs` (gồm `test/coupon-feed.mjs`) — không gọi mạng thật, có đủ ca mã thường, mã hết hạn, thiếu điều kiện (chỉ link), trùng `id`, cầu chì hụt quá nửa, và đọc file token không in ra.

```powershell
$env:ACCESSTRADE_ENV_FILE = "<đường dẫn file có dòng ACCESSTRADE_API_TOKEN=...>"
node scripts/coupon-job.mjs --publisher-id <publisher_id_thật> --dry-run
```

Đây vẫn là lệnh gọi mạng thật tới AccessTrade (đọc, không ghi D1 vì `--dry-run`); chưa thử trong việc này. Khi được duyệt ghi thật, thêm `--execute` (không kết hợp `--dry-run`). HELD trả mã thoát 1. Chủ tịch cần duyệt trước khi bật: gọi API thật lần đầu để xem hình dạng dữ liệu, mốc đầu 3.716 mã, áp `schema.sql` (bảng `coupon_feed_stage`, `coupon_feed_runs`, `coupon_feed_shopee`, trigger `publish_coupon_feed`) vào D1 thật, tài khoản D1 và quyền token, cùng bất kỳ lịch chạy. Chưa gọi nguồn/D1 thật, chưa bật job, chưa tạo lịch và chưa deploy trong V2-47.

Job deal Shopee/CellphoneS/Lazada V2-48 (chỉ xây, chưa bật):

- `scripts/deal-feed-job.mjs` chạy cho ĐÚNG MỘT domain mỗi lượt (`--domain shopee.vn|cellphones.com.vn|lazada.vn`), gọi `GET https://api.accesstrade.vn/v1/datafeeds?domain=<domain>&limit=50&page=<n>`. Chạy trên máy như các job trước, không nối Worker/cron. Token qua `ACCESSTRADE_ENV_FILE` (dòng `ACCESSTRADE_API_TOKEN=`), không in.
- `rawGet()` riêng (không dùng `get()` của `src/accesstrade.js`): `/v1/datafeeds` từng trả 403 thân rỗng (mục 00 `QUY_CHUAN_NGUON_VA_AFFILIATE_JAYT43.md`) — 403 phải HELD mã `DEAL_SOURCE_FORBIDDEN_403` riêng, không lẫn với HTTP lỗi khác hay đọc thành "feed rỗng".
- Lọc ngành JayT (điện thoại, phụ kiện, gia dụng, thông minh, sách, học tập) bằng từ khoá tiếng Việt trên trường `cate`, hoặc danh sách category đã duyệt qua `--categories <file.json>`. Giảm giá dùng `discount_rate` nguyên văn của nguồn, không suy từ giá niêm yết (nguồn không có trường đó): thiếu hoặc bằng 0 thì loại (`DISCOUNT_RATE_MISSING`, "giá bằng nhau không tính là giảm"), dưới 20% thì loại (`DISCOUNT_BELOW_THRESHOLD`). `affiliate_url` phải là link `go.isclix.com` do AccessTrade phát hành, không tự ghép, không gọi thử.
- Lazada có 1.055.719 dòng: mỗi lượt chỉ lấy tối đa `--max-pages` trang (mặc định 20, ~1.000 dòng) — dừng vì chạm trần này (`PAGE_CAP_REACHED`) là **cố ý**, vẫn được ghi. Dừng vì lặp trang (`REPEATED_PAGE`) hay chạm trần vòng lặp an toàn (`MAX_PAGES_REACHED`) là **bất ngờ**: HELD mã `DEAL_FETCH_INCOMPLETE`, không ghi gì.
- Ghi `deal_feed`/`deal_history` qua `deal_feed_stage`/`deal_feed_runs` và trigger `publish_coupon_feed`-kiểu `publish_deal_feed`, nhưng **chỉ UPSERT theo (domain, product_id), không bao giờ xoá** deal ngoài phần vừa quét — vì hầu hết lượt (đặc biệt Lazada) chỉ thấy một phần nhỏ của sàn, khác hẳn `coupon_feed_shopee` (nơi mỗi lượt coi như thấy toàn bộ mã đang hiệu lực). Cầu chì: tổng dòng và **số dòng được chọn** của lượt mới phải ít nhất bằng nửa lượt chốt gần nhất CỦA ĐÚNG DOMAIN đó (bỏ qua vế số dòng được chọn nếu domain đó chưa có lượt nào) — áp cả bài học V2-47 (tụt total_rows không đủ, phải đo cả số dòng thật sự công bố).
- `requested_at`/`observed_at`/`received_at`/`published_at` theo đúng thứ tự đồng hồ thật (`observed_at` là lúc đọc xong phản hồi của `rawGet()`, không phải mtime file nguồn): CHECK là `requested_at <= received_at AND observed_at <= received_at AND received_at <= published_at` — bài học V2-47 (CHECK cũ `observed_at <= requested_at` chỉ đúng với đồng hồ cố định trong test, sai với đồng hồ thật nên mọi lượt `--execute` thật đều HELD `D1_REQUEST_FAILED`; đã có test dùng đồng hồ tăng dần để không lặp lại).
- `--dry-run` mặc định; `--execute` khi được duyệt, cấu hình D1 như các job trước.
- Bộ kiểm: `node test/run.mjs` (gồm `test/deal-feed.mjs`) — không gọi mạng; đủ ca: ngành đúng/sai, giá bằng nhau không tính giảm, dưới/đúng ngưỡng 20%, link affiliate sai, 403 HELD riêng, `PAGE_CAP_REACHED` (cố ý, được ghi) khác `REPEATED_PAGE`/`MAX_PAGES_REACHED` (bất ngờ, HELD), upsert không xoá ngoài phần quét, cầu chì `selected_rows` theo domain, đồng hồ tăng dần thật, đọc token không in. Cả 3 "bài học V2-47" đã được xác nhận: tạm bỏ từng chặn tương ứng trong mã khiến đúng test đó FAIL, rồi mới khôi phục.

```powershell
$env:ACCESSTRADE_ENV_FILE = "<đường dẫn file có dòng ACCESSTRADE_API_TOKEN=...>"
node scripts/deal-feed-job.mjs --domain shopee.vn --max-pages 20 --dry-run
```

Đây vẫn là lệnh gọi mạng thật (đọc, không ghi D1); chưa thử trong việc này. `--categories <file.json>` thêm category đã duyệt ngoài từ khoá mặc định. HELD trả mã thoát 1. Chủ tịch cần duyệt trước khi bật: gọi API thật lần đầu (cả 403 lẫn hình dạng dữ liệu thật mỗi domain), mốc đầu/`--previous-rows` và `--max-pages` cho mỗi domain, danh sách category đã duyệt nếu từ khoá mặc định chưa đủ, áp `schema.sql` (`deal_feed_stage`, `deal_feed_runs`, `deal_feed`, `deal_history`, trigger `publish_deal_feed`) vào D1 thật, tài khoản D1 và lịch chạy riêng cho từng domain. Chưa gọi nguồn/D1 thật, chưa bật job, chưa tạo lịch và chưa deploy trong V2-48.
