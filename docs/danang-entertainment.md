# Phim và sự kiện Đà Nẵng — V2-260

## Ứng viên cà phê và sự kiện tuần — V2-308

`snapshotInputs` đọc `docs-argon/danang_40_quan_ca_phe.json` và
`docs-argon/danang_su_kien_tuan.json`. `collectDanangCards` được builder gọi
để xuất vào hai kệ `danang-coffee`, `danang-events` của site-snapshot; renderer
hiện có đọc các kệ đó, không cần thêm API hay dữ liệu vào trang.

Chỉ nhận `verification_status: DA_XAC_MINH` đồng thời `can_xac_minh: false`,
nguồn HTTPS, loại nguồn theo evidenceValid, người kiểm, `verified_at`,
`expires_at`, khu vực, địa chỉ/địa điểm và `image_url` từ nguồn đã kiểm.
Cà phê cần giá nguyên đồng dương `verified_price_vnd` và `verified_hours`
dạng `HH:mm - HH:mm`; sự kiện cần `schedule_info` cùng khung giờ và nhãn
`hàng ngày` hoặc `hàng tuần`. Không suy ngày diễn ra cụ thể, giờ đang mở,
giá vé hay miễn phí từ mô tả ứng viên. Giữ nguyên lịch nguồn trong reason,
địa chỉ trong terms; thiếu bằng chứng trả về held với `CHUA_XAC_MINH`.
Không sửa nhãn ứng viên để đạt số thẻ. Cờ `can_xac_minh: true` vẫn chặn
theo hướng dẫn AGY, kể cả khi nhãn xác minh khác mâu thuẫn.

Hạn hiển thị là nhỏ hơn giữa hạn nguồn và 72 giờ từ giờ kiểm. Actions
`feed-jobs.yml` chạy builder cloud theo lịch hiện có, kiểm test V2-308 trước
xuất bản. `recoverDanangCards` giữ nguồn cũ nếu nguồn mới rỗng/hỏng hoặc mất
quá nửa số mục hợp lệ; builder vẫn loại mục cũ đúng hạn, không gia hạn giờ kiểm.
Registry affiliate hiện có kiểm cả hành động và nút nguồn; chưa đủ bằng chứng
tracking thì giữ thông tin, không phát link thẳng. Quay lui bằng revert phần
nối hai khóa ứng viên trong builder/cloud, các nguồn Đà Nẵng cũ vẫn hoạt động.

Fixture riêng `tests/fixtures/V2-308/candidates.json` chứng minh 8 cà phê,
6 sự kiện qua snapshot và renderer, không phải dữ liệu xuất bản. Nguồn hiện
cần giải quyết cờ xác minh mâu thuẫn và bổ sung ảnh có nguồn trước khi kiểm thật.
Job chỉ đọc bằng chứng cục bộ; bên cấp nguồn phải kiểm lại và cập nhật dữ kiện,
không dùng giờ chạy hằng ngày thay cho giờ kiểm nguồn.

Chỉ nhập và phát lại nguồn cục bộ. Không mạng, không cào rạp, không ghi D1,
không triển khai, không đổi giao diện. Các URL nguồn trong JSON là bằng chứng
nội bộ. Bên hiển thị chỉ dùng `publicLinks`, ánh xạ `/go` từ `goRoutes`; không
biến `source_url`, `booking_url` hoặc `destination_url` thành nút trực tiếp.

## M1 — Nhập nhanh lúc 07:30

Tổng Điều Hành hoặc Flash sao chép tiêu đề từ
`state/editorial/showtimes/template.csv` thành `YYYY-MM-DD.csv` trong cùng thư
mục, theo ngày Việt Nam. Job không tự kiểm nguồn, không tự chạy lúc 07:30 và
không thay giờ kiểm bằng giờ xuất. Lịch gọi 07:30 thuộc bên điều phối ngoài repo.

Các cột bắt buộc (giá trị là chuỗi):

| Cột | Nội dung |
| --- | --- |
| cinema_id | `cgv`, `galaxy`, `metiz`, `lotte`, `starlight`; danh tính từ hàng chờ rạp hiện có, không phải lịch đã xác minh |
| movie | Tên phim đúng nguồn, mỗi rạp/phim một dòng |
| age_rating | `P`, `K`, `T13`, `T16`, `T18`, `C`, đúng nguồn phân loại |
| showtimes | Các suất `HH:mm` cách nhau bằng `\|`, từ 18:00 đến 22:00, không trùng |
| booking_url | Trang đặt vé chính thức đúng domain rạp; chỉ lưu nội bộ tới khi có affiliate |
| source_url | Trang bằng chứng HTTPS đã kiểm lịch chiếu |
| source_type | `official_site` |
| verified_by | Người thật đã kiểm nguồn |
| verified_at | ISO có giây và múi giờ, ví dụ mẫu định dạng `YYYY-MM-DDTHH:mm:ss+07:00` |
| status | `verified` sau khi kiểm; `draft_agy` không được xuất |

CSV nhận dấu phẩy/chấm phẩy, UTF-8 hoặc UTF-16 có BOM, dấu nháy theo Excel.
Ngày lịch lấy từ tên tệp, không từ giờ chạy. Chỉ lấy ngày hiện tại ở Việt Nam;
bỏ từng suất có giờ bắt đầu nhỏ hơn hoặc bằng giờ đọc. Đúng mốc
`verified_at + 24 giờ` bỏ cả dòng, kể cả tệp mang ngày hôm nay. Suất tương lai
có thể nằm sau mốc đó nhưng dữ kiện chỉ được dùng trước hạn kiểm.
Dòng xung đột cùng rạp/phim bị giữ, không lấy dòng cuối. Tệp lỗi cú pháp bị giữ
riêng, không làm mất khối dự phòng có nguồn còn hạn.

## M2 — Lịch định kỳ và ngoại lệ

Nhập `recurring.rules` và `recurring.exceptions` trong
`state/editorial/entertainment.json`. Mỗi luật có `id,title,location,days`,
`start_time,end_time,ends_next_day`, `season:{from,through}` theo ngày
`YYYY-MM-DD`; `days` là 0 Chủ nhật đến 6 thứ Bảy. Mùa có cả hai đầu mút.
Giờ `HH:mm`; qua đêm phải khai `ends_next_day:true`. Tất cả luật và ngoại lệ
cần `status,source_type,source_url,verified_by,verified_at,expires_at` riêng.
Nguồn nhận `official_site`, `partner_email`, `gov_portal`; chỉ `verified`.
Nguồn luật và ngoại lệ tối đa 30 ngày từ giờ kiểm, hạn nhập ngắn hơn được giữ.
Không tự suy lịch Cầu Rồng, phố đi bộ hay ngày lễ từ trí nhớ.

Ngoại lệ có `event_id,date,action`: `cancel` hủy lần đó; `reschedule` cần thêm
`start_time,end_time,ends_next_day`. Đổi giờ giữ nguyên ngày bắt đầu đã định;
đổi sang ngày khác cần luật có nguồn riêng. Nhiều ngoại lệ cùng ngày hoặc
ngoại lệ thiếu/hết hạn nguồn: giữ lần đó để biên tập kiểm, không quay về lịch
cũ. Ngoại lệ chưa đến giờ kiểm cũng không được áp như nguồn đã kiểm.

`lib/recurring-events.mjs` sinh hôm nay và 13 ngày kế tiếp theo UTC+7, cộng
lần bắt đầu hôm qua còn đang diễn ra qua đêm. Mỗi lần có nhãn chính xác
`theo lịch định kỳ, kiểm lúc …`, nguồn luật và nguồn thay đổi riêng. Loại lần
đã kết thúc; không sinh lần bắt đầu sau hạn bằng chứng. `expires_at` là thời
điểm sớm hơn giữa kết thúc và hạn bằng chứng. Không gia hạn khi chạy lại.

## M3 — Sự kiện một lần chung sổ V2-259

Nhập vào CSV `state/editorial/dn-ledger/`, giữ nguyên 11 cột hiện có.
Preview dùng chung cần danh tính `{id,kind:"event"}` trong `venues`.
Không có danh tính preview thì báo thiếu, không tự tạo ID thay cho nguồn thật.

Dòng `type:event_once`, `field:schedule`, `unit:Asia/Ho_Chi_Minh`, `venue_id`
khớp preview. `value` là JSON có `title,location,starts_at,ends_at`, tùy chọn
`booking_url` HTTPS. Nguồn từ ban tổ chức dùng `partner_email` với URL bằng
chứng, cổng du lịch dùng `gov_portal`, trang chính thức dùng `official_site`.
`expires_at` bắt buộc bằng đúng `ends_at`; không dùng hạn 30 ngày của giá,
không cắt hạn thành ngày kiểm +30. Đúng giờ kết thúc tự ẩn. Có thể hiện sự
kiện đang diễn ra nếu chưa kết thúc. Dòng draft, trùng hoặc thiếu nguồn vẫn
được giữ theo cơ chế V2-259. Các loại giá, giờ và thông báo thiếu cũ giữ nguyên.

## M4 — Khối dự phòng và trạng thái kho

`fallback` là danh sách các dữ kiện riêng, mỗi dữ kiện có `id,kind,cinema_id,
title,destination_url` và bộ bằng chứng như luật định kỳ. `destination_url`
phải đúng trang rạp chính thức. Các loại:

| kind | Trường bổ sung | Hạn tối đa từ verified_at |
| --- | --- | --- |
| cheap_day | `days`, `price_vnd` nguyên 10.000–1.000.000, `conditions` đúng điều kiện vé | 7 ngày |
| hot_movie | `movie,age_rating,selection_reason`; nguồn danh sách phim tuần hoặc lựa chọn biên tập có lý do, không tự nhận doanh thu | 7 ngày |
| cinema_shortcut | Một trang rạp đã kiểm cho mỗi trong 5 cinema_id | 30 ngày |

Không suy ngày vé rẻ từ giá vé thường hoặc tự thêm phim hot. `cinemaBlock`
luôn có `visible:true`, giữ đủ ba nhóm ngày vé rẻ/phim hot/lối tắt, chỉ chứa
thẻ verified còn hạn. Đủ ít nhất một ngày vé rẻ, một phim hot và đúng năm
lối tắt thì `COMPLETE`. Thiếu nguồn ghi `MISSING_VERIFIED_DATA` và danh sách
cần biên tập, không lấy fixture bù. Giữ dữ kiện độc lập: lịch chiếu quá hạn
không xóa lối tắt còn hạn; ưu đãi hết hạn không xóa lịch chiếu còn hạn.
Theo C7, bên tích hợp giữ khối và hành động sẵn có còn đúng, không thay toàn
bộ trang bằng danh sách mới. Kho này không chứa dữ liệu web thật để sao chép.

## Link affiliate và cách chạy

`links` là registry do người vận hành cung cấp từ nguồn cục bộ, mỗi phần tử
có `destination_url,goPath,platform,aff_link,status:"verified",redirect_report`,
tùy chọn `affiliateEvidence` theo cổng hiện có. `goPath` duy nhất dạng
`/go/<id>`, đích khớp chính xác với URL cần đặt. `platform` phải có chiến dịch
được phép trong `config/campaign-permissions.json`. Không tự bật chiến dịch
rạp, không tự tạo mã affiliate. Link nguồn nếu cần hiện công khai phải qua
cùng registry và cổng; mặc định không xuất link nguồn công khai.

`redirect_report` dùng hợp đồng `jayt-redirect-evidence-v1` đã có, đúng
platform, một kết quả đúng URL và link đã cấp; sản xuất cần `mode:HOST`,
`fixtureOnly:false`, `checked_at` chưa quá 7 ngày. Cổng dùng lại `guardRecord`
và `redirectResultPass` để kiểm quyền sở hữu, chuỗi chuyển hướng hợp lệ và
trang đích có tracking. Không gọi mạng trong job; đây chỉ là kiểm bản chụp đã
có. `/go` trống, link raw, campaign chưa duyệt, thiếu bản chụp hoặc thiếu
tracking: `publicLinks:{}`, `needs_affiliate:true` và lý do trong `actionsHeld`.
Tổng Điều Hành bổ sung chiến dịch/link/bằng chứng bằng quy trình được phép;
không biến `/go` thành đường vòng tới URL thô. Job không tạo endpoint HTTP.

```powershell
node scripts/entertainment-job.mjs --dry-run --output-dir state/entertainment
node --test tests/entertainment.test.mjs tests/editorial-ledger.test.mjs
```

`inventory.json`, `films.status.json`, `events.status.json` là dữ liệu nội bộ
và trạng thái kho Phim/Sự kiện; số mới không bao gồm thẻ dự phòng. `writes:0`
chỉ số ghi D1; ghi tệp cục bộ khi có `--output-dir`. Không có cờ Execute.
Mỗi lần đọc phải chạy lại projection với giờ hiện tại, kiểm lại từng suất
`showtime > now`, `expires_at > now`; không phục vụ snapshot bất biến sau hạn.
`goRoutes` là hợp đồng cho adapter `/go` sẵn có, chưa triển khai route lên web.

Honesty gate PASS khi các bản ghi được chọn có nguồn và còn hạn; rỗng là
`NO_DATA`. Affiliate gate PASS chỉ xác nhận các link công khai được xuất đều
đạt cổng; `checked:0,NO_PUBLIC_LINKS` không chứng minh có hoa hồng. Fixture
luôn `HELD_FIXTURE`, kể cả gate PASS. Nguồn thật thiếu affiliate bị
`HELD_MISSING_AFFILIATE`; không có nguồn thật là `HELD_MISSING_DATA`. Đầu ra
có dữ kiện chỉ dùng được sau khi bên đọc áp hạn hiện tại; không phải chấp
thuận triển khai hay bảo đảm tracking tương lai.

## Đầu vào máy cho lịch chạy Đà Nẵng (V2-276)

GIẢ ĐỊNH: bên cung cấp nguồn ghi `state/inbox/danang-input.json` trong checkout
trước lượt chạy, theo `config/danang-input.schema.json`. Đây là hợp đồng chờ
nguồn thật, chưa có bộ thu tự làm mới được xác minh. Job không gọi mạng.
`schema:jayt-danang-input-v1`, `fixtureOnly:false`; `sources` theo V2-249,
`preview,units,rows` theo V2-259, `showtimes,entertainment` theo V2-260.
Mỗi dòng lịch chiếu thêm `show_date`; `value` của sổ quán vẫn là chuỗi CSV.
Thiếu tệp thì giữ đường đọc bản chụp/CSV cũ. Tệp lỗi thì phục hồi cache còn hạn;
không đổi giờ kiểm, không chép suất chiếu sang ngày mới. Muốn qua ngày phải có
bằng chứng mới từ nguồn, không dùng fixture bù. Fixture chỉ ở nhánh `--fixture`.

GitHub Actions chạy kiểm nguồn mỗi 2 giờ, lượt xen kẽ tính lại cache; cả hai
xuất `state/out/danang-live-feed.json`, outbox `state/cloud/outbox/danang.json`
và cập nhật `state/V2-276.status.json`. Trạng thái `NEEDS_DATA` liệt kê nguồn
và affiliate còn thiếu. Cache được lưu giữa các lượt; đầu ra và trạng thái được
giữ trong artifact. Giao diện tiếp tục chỉ đọc site-snapshot qua cổng đang có.
