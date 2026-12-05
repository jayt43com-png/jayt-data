# Hợp đồng dữ liệu Flash — số có nguồn (2A/2B)

Áp dụng cho đầu vào chuẩn hóa trước khi chiếu ra giao diện. Đây là ngữ nghĩa
bổ sung cho [site-snapshot-v1](site-snapshot-v1.md) và
`config/site-snapshot-v1.schema.json`, không thay schema dây truyền hiện có.

1. **Danh tính.** Voucher dùng `voucher_id`, không dùng `code` làm danh tính
   (nhiều voucher có thể trùng code). Deal dùng cặp `item_id` + `platform`;
   quán dùng `place_id`. Khi chiếu sang snapshot, giữ ánh xạ sang `id` và
   `couponId`; không ghép hai thực thể chỉ vì tên hoặc mã giống nhau.
2. **Phạm vi mã.** `scope ∈ {platform_wide, shop, category}`. `shop` bắt buộc
   có `shop_id` đúng shop của món; `category` cần danh mục phù hợp. Thiếu scope
   thì không ghép mã. Đây là phạm vi coupon đầu vào, khác `voucher.scope`
   (`item`/`group`) của ưu đãi nhóm Đà Nẵng trong schema snapshot.
3. **Điều kiện.** Kiểm `min_spend`, `new_user_only`, `category_ids` từ nguồn
   trước khi áp mã. `null` nghĩa là **CHƯA BIẾT**, nên không áp; không đổi null
   thành 0, false hoặc mảng rỗng. Chỉ đưa mức giảm khi đủ điều kiện và có giá
   quan sát; giữ nhánh thiếu dữ liệu, lý do riêng và đường mua hợp lệ hiện có.
4. **Nguồn và thời gian.** Mỗi object có số `price*`, `lat`, `lng`, `open_hour`,
   `close_hour`, `discount*`, `saving*`, `sold`, `rating` cần `source` và
   `observed_at` cùng cấp hoặc cùng một object cha gần nhất; không ghép hai
   trường từ hai cấp. `observed_at` là lúc quan sát; `expires_at` là hạn thật
   của món/mã từ nguồn; `refresh_by` là hạn làm mới snapshot, tối đa 72 giờ
   sau quan sát. Chỉ `expires_at` thật mới dùng cho “Sắp hết hạn”/đếm ngược;
   thiếu hạn thật thì không đếm. Snapshot v1 dùng `source.checkedAt` để biểu diễn
   giờ kiểm, `goPath` cho đường mua và `expiresAt` cho **hạn hiển thị bảo thủ**
   (nhỏ nhất của hạn nguồn, hạn sự kiện và 72 giờ từ lần kiểm). Không suy ngược
   `expires_at` thật từ `expiresAt`; không thêm trường trái `additionalProperties`.
   Cổng số kiểm đầu vào snake_case; snapshot v1 vẫn qua cổng/schema hiện có.
5. **Bậc bằng chứng.** Ưu tiên `evidence_level`: `original` → `min30`
   (`point_count ≥ 7`, cùng món/biến thể và nguồn trong cửa sổ 30 ngày) →
   `cross_platform` (≥ 2 sàn, cùng món/biến thể, giá còn mới) → `drop_week` →
   `none`. `none` không lên kệ. Giữ nguồn, giờ và cách tính cho kết luận;
   giá gạch của sàn không tự chứng minh giá gốc hay giảm thật. So sánh lịch sử
   chỉ trong cùng nguồn; so chéo sàn phải ghi rõ từng nguồn, không trộn thành
   lịch sử một nguồn. Thiếu bằng chứng không tự nâng bậc.
6. **Đường hành động.** Mọi item ra giao diện có `go_path` dạng `/go/...` đã
   kiểm affiliate, chiếu sang `goPath` đúng mẫu `/go/snapshot-...` của v1.
   Nút nguồn cũng qua affiliate; URL thô chỉ ở đầu vào máy chủ. Chỉ coi link đạt
   khi chuỗi chuyển hướng tới sàn giữ mã theo dõi. V1 vẫn cho phép
   `NEEDS_AFFILIATE` với `goPath=null` để giữ thông tin/lý do thiếu link;
   bản ghi đó chưa đạt điều kiện item hành động của Flash, không phát link thô.

7. **Ảnh và thị giác (V2-362).** `item.media` và `item.visual` là hai trường tùy
   chọn của snapshot v1; snapshot cũ không có chúng vẫn hợp lệ. Build mới luôn
   sinh `media` qua `deriveMedia`: ảnh phải khớp URL trong `IMAGE_REGISTRY` và
   qua cổng quyền, chất lượng, thời gian hiện có (hoặc cổng harvester/poster).
   Chỉ dùng cặp WebP `derivatives['1x']`/`['2x']` đã có, không dựng URL ảnh.
   `media` gồm ratio, width/height, fit/padding, src/srcset/sizes,
   placeholderColor, focal và fallback. Không có ảnh đạt hoặc thiếu cặp phái
   sinh thì `src=null`, `srcset=''`, `fallback.active=true`; địa điểm có
   `fallback.excludeFromImageRow=true`, poster dùng nền tím, sản phẩm dùng chữ
   cái đầu. Giao diện đọc media từ snapshot, không giữ bảng URL ảnh trong mã.
   `visual` là object metadata tùy chọn từ bản ghi đầu vào do V2-363 sinh khi
   có; build sao chép độc lập, bỏ qua null, mảng, kiểu nguyên thủy và object
   rỗng. Chưa có bộ sinh V2-363 thì không tự suy ra visual. Schema chưa đóng
   các khóa con của visual để bộ sinh đó bổ sung hợp đồng mà không phá v1.
   Các URL hành động/nguồn vẫn theo `goPath` và cổng affiliate hiện có.

8. **Dữ liệu thẻ (V2-659).** Build sinh `item.sparkline` từ quan sát giá thật
   cùng món, biến thể, sàn, người bán và URL nguồn trong 30 ngày vừa qua;
   chỉ giữ lần quan sát cuối mỗi ngày Việt Nam, tối đa 30 điểm, không lấp ngày
   thiếu. Dưới 7 điểm hợp lệ thì trường vắng mặt. Mỗi điểm giữ `price_vnd`,
   `observed_at`, nhãn `source` và `goPath` affiliate đã kiểm của món.
   `item.expiresInHours` chỉ có khi `0 < expires_at - generatedAt ≤ 24 giờ`,
   làm tròn lên thành 1–24 giờ. Không suy hạn thật từ `expiresAt` hay `refresh_by`.
   Snapshot cũ thiếu hai trường vẫn hợp lệ; giao diện chỉ đọc dữ liệu này.

9. **Giá treo vượt lịch sử (V2-11689).** Khi có ít nhất 5 quan sát giá hợp lệ
   cùng món và nguồn, trải ít nhất 14 ngày, giá trước giảm cao hơn đỉnh lịch sử
   hơn 15% không được tính thành tiền bớt. Build và export giữ `price_original`,
   đặt `saving_vnd=null`, `list_over_history=true`, ghi `history_peak_vnd`.
   `history_drop_vnd` là đỉnh trừ giá hiện tại khi đạt đồng thời 10.000đ và 5%
   đỉnh; không đủ hai ngưỡng thì null. Các trường mới là tùy chọn; số tiền bớt
   ngoài nhóm này giữ kiểu số nguyên dương hoặc vắng như trước. Hero bỏ qua món
   bị đánh dấu, kể cả nhánh giảm phần trăm do sàn công bố. Bản xuất rút gọn đọc
   chuỗi giá cùng itemId từ productDetails khi sparkline đã được lược bỏ.

Chạy ngoại tuyến: `node qa/so-co-nguon.cjs [tệp.json|tệp.mjs|thư_mục ...]`.
Không đối số: quét đệ quy `data/`, `state/out/`, `fixtures/` hiện có. Lỗi in
tệp và đường dẫn JSON, thoát 1. Mảng literal MJS từ 3 phần tử chứa khóa
`lat|lng|price*|open*|close*` bị chặn, không thực thi module. Khóa cấu hình
được miễn bằng `// no-source-ok: lý do` trên cùng dòng hoặc ngay dòng trước;
không miễn cả tệp. Các ngoại lệ fixture JSON cũ chỉ theo đúng tệp/đường dẫn
liệt kê tại `fixtureExceptions` trong cổng, không áp cho dữ liệu mới.
Runner Flash đã có bước `so-co-nguon` theo hợp đồng của mục V2-333; gọi lệnh
trên sau mỗi bản, mã thoát 1 chặn bản. Có thể gọi cùng lệnh từ feed-jobs;
quay lui thay đổi bằng `git revert` commit do runner tạo.
