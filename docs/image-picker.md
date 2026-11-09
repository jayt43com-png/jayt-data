# Chọn ảnh từ Product Feed · V2-261

`lib/image-picker.mjs` chọn ảnh, không sửa hoặc xuất bản ảnh. Job nhận bản chụp
feed chính thức đã chuẩn hóa, chỉ xét `products[].images` của chính SKU đó.
Đưa mọi khối vào cùng một batch; cùng SKU ở hai khối là hai phần tử có `block`
khác nhau. Cờ trùng nằm ở `duplicates`, từng ứng viên và
`registry.images[].quality.duplicate`; nếu có ảnh khác đủ tốt thì chọn ảnh đó.
Nếu mọi ảnh đều trùng hoặc kém, giữ ứng viên cùng cờ để bên đọc quyết định,
không thay bằng ảnh ngoài feed.

Đầu vào `jayt-product-images-v1` có `products[]`, mỗi phần tử gồm:

- `id`, `block`, `platform` theo `config/campaign-permissions.json`.
- `product_url` nội bộ và `aff_link` JayT đã được cấp cho đúng sản phẩm.
- `images`: URL hoặc `{url, width?, height?, byteLength?, metadata?}`.
- `feed`: `{type: "product-feed", official: true,
  provider: "ACCESSTRADE_DATAFEED", campaignId, source_url, observed_at}`.
  `source_url` là endpoint Product Feed đúng sàn, `observed_at` có múi giờ.

Đây là hợp đồng đầu vào chuẩn hóa, **không phải khẳng định về schema xuất API**.
GIẢ ĐỊNH V2-261: hợp đồng trao đổi được mô tả bằng JSON Schema ở
`config/product-images.schema.json`, dựa trên các trường mà mã hiện có đọc.
Schema là tài liệu cho bên nạp dữ liệu, không phải bộ kiểm JSON Schema chạy trong job;
job vẫn kiểm nguồn/campaign/affiliate và giới hạn đầu vào bằng mã cục bộ.
Bên chuẩn hóa phải giữ nguyên nguồn và danh sách ảnh của từng SKU. Job không
gọi API, không tự tìm ảnh trên trang sản phẩm và không tự tạo link affiliate.
Nguồn feed/campaign không được xác nhận thì giữ lý do, không sinh bản ghi ảnh.
Ảnh chỉ có URL được chấm theo metadata hiện có; hash và chất lượng cục bộ để
trống tới khi host có bytes. Không suy điểm ảnh từ tên URL.

Điểm dùng cạnh ngắn, tỉ lệ khung, kích thước tệp, phần nền trắng và dấu hiệu
dải đồng màu/chữ ở 20–30% phía trên. Dải chữ là heuristic, không phải OCR hay
bộ nhận diện logo; không bảo đảm mọi ảnh đạt điểm cao đều sạch chữ. pHash DCT
64 bit (ngưỡng Hamming 6), SHA-256 và URL dùng để cờ trùng. Ảnh gần phẳng không
có pHash để tránh gộp mọi nền trắng. pHash có thể nhầm và cần rà ảnh thực tế.

Kiểm ngoại tuyến, không có transport mạng:

```powershell
node --test tests/image-picker.test.mjs
node scripts/image-fetch-host.mjs --fixture fixtures/image-picker/feed.json --now 2026-11-08T01:00:00Z --output .tmp-image-selection.json
node scripts/image-gate.mjs .tmp-image-selection.json fixtures/image-picker/feed.json
```

Fixture là hình học tự dựng bằng mã để kiểm thuật toán, cấm xuất bản; nhãn kỳ
vọng được ghi trước trong `fixtures/image-picker/generate.mjs`. 12 ca chọn và
3 cặp trùng không thay bộ ảnh feed thật có nhãn tay. Chưa có bộ đó trong repo.
`node fixtures/image-picker/generate.mjs` tái tạo toàn bộ PNG và nhãn cục bộ.

Lệnh dành riêng cho host (không chạy mạng trong sandbox):

```powershell
node scripts/image-fetch-host.mjs --host --input state/inbox/product-images.json --cache-dir state/image-cache --registry IMAGE_REGISTRY.json --output state/image-selection.json --decoder 'C:/duong-dan/ImageMagick/magick.exe'
```

PNG 8 bit không interlace được giải mã bằng Node. JPEG, WebP và PNG còn lại
dùng ImageMagick đã cài trên host (`magick` trong PATH hoặc `--decoder`), không
cài thư viện npm. Chỉ phân tích pixels trong bộ nhớ; cache giữ nguyên bytes.
Thiếu bộ giải mã thì ghi lý do và thử ứng viên kế tiếp. Tải ứng viên đang chọn,
chấm lại rồi chọn tiếp nếu ảnh xấu; không tải hết feed. Cache theo URL, dùng
lại bytes đã kiểm; URL đổi nội dung cần host xóa mục cache tương ứng để kiểm lại.
CDN theo sàn được cho phép rõ trong script; CDN mới phải được rà trước khi thêm.
Giới hạn 10 MiB/tệp, 16 triệu pixels, 200 vị trí/batch, 20 ảnh/vị trí;
redirect kiểm lại host từng bước. Không có cookie, token, login hoặc ghi D1.

Sổ tự cập nhật nguyên tử, giữ các khai báo feed cũ và bản ghi không liên quan;
thay ảnh/nguồn không hợp lệ thì thay hoặc bỏ bản ghi sinh tự động của đúng vị
trí. Bản ghi mới có `type=feed`, campaign, nguồn, SKU, link affiliate,
`attributionDisplay=none`, quyền chỉ dùng đúng Product Feed cho affiliate theo
QD-05. Đây là phạm vi quyền có điều kiện, **không xác nhận đã rà điều khoản**.
Tất cả vẫn `HELD_RIGHTS_AND_REDIRECT_REVIEW`; fixture luôn `HELD_FIXTURE`.

`scripts/image-gate.mjs` kiểm cấu trúc sổ và sự khớp với feed đầu vào, yêu cầu đúng
một bản ghi cho mỗi vị trí đủ điều kiện và đối chiếu cờ trùng với URL/hash; PASS
vẫn `publication=HELD`. Cổng V2-233 không có trong checkout này nên chưa thể
khẳng định tương thích hay PASS V2-233. Cần cổng gốc và bộ ảnh feed có nhãn tay
để chốt hai điều kiện nghiệm thu đó. Quyền ảnh từng chiến dịch và chuyển hướng
affiliate có mã theo dõi vẫn cần bằng chứng host trước khi lên production.

### Thu ảnh tự động HA-01..04 (V2-277)

`node scripts/image-auto-harvester.mjs --live` đọc sổ nguồn
`state/inbox/image-auto-harvester.json`, dạng `{schema: "jayt-image-harvest-v1",
fixtureOnly: false, items: [...]}`. Mỗi mục có `id` trùng mã bản ghi nguồn của
snapshot, `kind` là `restaurant`, `cafe`, `book`, `event` hoặc `deal`.
Quán/sự kiện có `commonsTitle` (tên File chính xác đã đối chiếu đúng chủ thể),
hoặc `openverseId` cùng `allowedImageHosts` đã duyệt. Không tự thay ảnh một quán
bằng ảnh món ăn hay địa điểm khác từ kết quả tìm kiếm. Thiếu sổ trả `NEEDS_DATA`.

Sách/deal chỉ lấy `product.images` trong feed chính thức theo QD-05, không dùng
Commons thay ảnh sản phẩm. `product` theo hợp đồng `jayt-product-images-v1`;
`rights` cần `status: APPROVED`, `campaignId`, `reviewedBy`, `reviewedAt`,
`expiresAt`, `evidenceUrl` từ lần rà điều khoản thực tế. Job tự kiểm lại toàn bộ
chuỗi affiliate bằng `traceAffiliate`, tới sản phẩm có mã theo dõi. Không tự
nâng quyền của sổ ảnh V2-261 đang chờ duyệt.

Commons/Openverse chỉ nhận ảnh chụp với tác giả, nguồn, CC BY/BY-SA phiên bản
2.0/2.5/3.0/4.0 hoặc CC0 1.0; chặn tên/metadata AI, giấy phép NC/ND và thiếu
nguồn. Kiểm HTTP 200, giải mã bytes thật, hai chiều ít nhất 300px; chặn ô trắng
và dải chữ trên ảnh bằng bộ đo pixels hiện có. Không có bộ giải mã JPEG/WebP
trên host thì giữ batch, không tin kích thước khai trong metadata. Linux dùng
`convert`, có thể đặt `JAYT_IMAGE_DECODER` tới ImageMagick có sẵn.

Batch phải qua `gateAutoImages` (cũng gọi được bằng `scripts/image-gate.mjs`)
mới ghi `IMAGE_REGISTRY.json` và `state/out/photo-credits.json`. Credits chứa
tên ảnh, tác giả, nguồn, link giấy phép, `modifications: none`; ảnh cần ghi công
đặt `attributionDisplay: info-icon`, feed/CC0 đặt `none`. Không chèn chữ lên ảnh.
Giữ nguyên bản ghi ngoài batch; lỗi kiểm hoặc lỗi ghi khôi phục các tệp cũ.
GitHub Actions giữ bản được chấp nhận trong cache `state/cloud/images`.
Snapshot chỉ nhận URL ảnh qua cổng này; giao diện vẫn chỉ đọc site-snapshot.

`--fixture` chạy 120 vị trí thuộc năm nhóm với bytes kiểm thử sẵn có, hoàn toàn
ngoại tuyến; sổ và credits nằm riêng tại `state/cloud-fixtures/images`, luôn
`HELD_FIXTURE`. Đây là pixels chẩn đoán tổng hợp, không phải bằng chứng đã thu
120 ảnh chụp thật hay đã kiểm URL công khai. Cần sổ nguồn thật và quyền chiến
dịch để nghiệm thu ảnh production; job không tạo các bằng chứng đó.

Hợp đồng sổ nguồn nằm ở `config/image-auto-harvester.schema.json`; `product`
tham chiếu schema Product Feed hiện có. GIẢ ĐỊNH: bên cung cấp nguồn nạp các
id đúng snapshot vào `state/inbox/image-auto-harvester.json`. Sổ khởi tạo rỗng
là trạng thái chờ dữ liệu thật, không phải 120 mục đã có ảnh. Quyền `PENDING`
không qua cổng; chỉ khai `APPROVED` sau khi có bằng chứng rà điều khoản thật.
Không tự sinh tác giả, giấy phép, nguồn hay tên người duyệt để lấp dữ liệu.

Mỗi lần chạy live tự ghi `state/V2-277.status.json`: `NEEDS_DATA` khi thiếu/rỗng
sổ, `HELD` kèm nguyên nhân thu thập/cổng kiểm khi batch chưa đạt, `READY` khi
đã ghi bundle. `needs_data` liệt kê phần cần nguồn thật và quyền chiến dịch.
GitHub Actions giữ tệp trạng thái trong artifact. Fixture ghi trạng thái riêng
ở `state/cloud-fixtures/images/V2-277.status.json`, không đổi trạng thái live
hoặc `state/out/photo-credits.json`. Không có kiểm mạng trong lần xây này.

Phạm vi mã cục bộ M1..M4 đã kiểm; các phần nghiệm thu cần dữ liệu thật được ghi
`NEEDS_DATA` trong `state/V2-261.status.json`, Tổng Điều Hành nạp sau. Fixture luôn
giữ riêng khỏi `IMAGE_REGISTRY.json`; không biến các hình kiểm thử thành ảnh feed.
