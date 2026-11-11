# Nguồn mã Lazada và TikTok Shop — V2-426

Ngày kiểm ngoại tuyến: 11/11/2026. Phạm vi: các tệp trong checkout jayt-data này;
không gọi mạng, không mở phiên đăng nhập đối tác. Chưa có mã thật đủ bằng chứng
để bổ sung snapshot. Không đổi trạng thái chip, không tạo mã từ tên chiến dịch.

## Bằng chứng nguồn

Đối chiếu lại ngày 11/11/2026 với bối cảnh ngoại tuyến runner cung cấp:
runner có bản chiến dịch LazAffiliate và cấu hình quyền, nhưng không kèm nội dung
capture 6.790 mã hay phản hồi sản phẩm thật. Không dùng con số 6.790 để suy ra
phân bố mã theo sàn. Inbox tại lần kiểm chỉ có `image-auto-harvester.json` và
`status.json`; không đọc token hay gọi API để bù nguồn thiếu.

| Sàn | Kết luận ngoại tuyến |
| --- | --- |
| Lazada | Nguồn Campaign Offer đã kiểm không chứa mã; nguồn coupon AccessTrade chưa có capture để xác định. Chưa bổ sung mã vào snapshot. |
| TikTok Shop | Mẫu product feed đã kiểm không chứa voucher; nguồn coupon AccessTrade chưa có capture để xác định. Chưa bổ sung mã vào snapshot. |

| Sàn | Nguồn đã kiểm | Kết quả và giới hạn | Việc cần |
| --- | --- | --- | --- |
| Lazada | `state/inbox/coupons-accesstrade.json`, `state/inbox/coupon-multi.json`, `state/inbox/lazaffiliate-coupons.csv`; tìm tên tệp coupon/accesstrade trong repo | Cả ba đầu vào không có trong checkout. Không có bản 6.790 mã để lọc merchant/campaign; **chưa xác định** AccessTrade có trả mã Lazada hay không, không kết luận số mã bằng 0. | Đưa bản capture AccessTrade đầy đủ cùng endpoint, giờ lấy, thông tin phân trang vào inbox; lọc merchant `lazada` và campaign `5087153089503673507`, kiểm các `coupons[].coupon_code`. |
| Lazada | `docs-argon/lazada-campaigns-0911.json` | Có 7 chiến dịch, mỗi dòng chỉ có `ten`, `tu`, `den`; không có code, voucher_id, điều kiện giỏ hoặc link affiliate của mã. `doc_luc` ghi 09/11/2026; nguồn ghi LazAffiliate, Campaign Offer (Ongoing), member 262501305. `ghi_chu` xác nhận đây là chiến dịch, không phải mã. Không dùng tên “TRỢ GIÁ 30%” làm mã, hoặc `den` làm hạn voucher. | Xuất **mã voucher và điều kiện** từ cổng Lazada Affiliate đã đăng nhập; danh sách Campaign Offer hiện có chưa đủ. Giữ nguyên member 262501305. |
| TikTok Shop | Hai đầu vào JSON AccessTrade nêu trên; `test/fixtures/coupons-page.json` | Capture thật không có. Fixture coupon cũ có 12 dòng, tất cả merchant `tikivn`, trường `campaign` là `62` (khác campaign UID Tiki `4348614231480407268` trong cấu hình); đây chỉ là mẫu test, không đại diện 6.790 mã. Không có bằng chứng mã TikTok thật trong các tệp đó. | Cung cấp capture đủ trang; lọc merchant `tiktokshop`, `tiktok_cps`, `tiktok`, `tiktok-shop` và campaign `6648523843406889655`, đối chiếu loại ID trước khi lọc. Nếu nguồn AccessTrade không trả mã, đăng nhập TikTok Shop Affiliate để xuất voucher có điều kiện và link cấp cho JayT. |
| Shopee / TikTok Shop | `scripts/partner-sync-job.mjs`, `scripts/shopee-product-job.mjs`, `scripts/tiktokshop-feed-job.mjs`, `fixtures/partner-sync.sample.json` | partner-sync đọc datafeeds Shopee và tiktokshop_product_feeds: luồng sản phẩm. Mẫu có 1 dòng mỗi sàn, không có trường voucher/coupon/code. TikTok ghi `PRODUCT_FEED_NOT_LIVE_VOUCHER`; giá bán/giá gốc không phải mã. Shopee có đầu vào `urlCoupons` riêng nhưng partner-sync không truyền vào, nên không tự có mã từ feed. Không có capture feed thật để khẳng định API không bao giờ có voucher. | Kiểm phản hồi feed thật ở kỳ có mạng; nếu có trường voucher, giữ nguyên bằng chứng và hợp đồng của từng mã trước khi thêm adapter. Không suy mã từ giá sale, freeship hay hoa hồng. |

`fixtures/coupon-multi.sample.mjs` là mã TESTONLY tự dựng, không phải kho mã thật.
`docs-argon/mau-Shopee.json` và `docs-argon/mau-TikTok_Shop.json` cũng là mẫu
sản phẩm, không phải nguồn voucher. Không dùng các mẫu này để bật chip.

## Đường tự động đang có

1. Ai gọi: `scripts/cloud-feed-jobs.mjs:478-481` gọi `runCouponSnapshotJob`
   rồi `collectMultiCoupons({snapshots: [capture]})`; `scripts/build-snapshot.mjs:59`
   cũng gọi `collectMultiCoupons` với `couponInput` hoặc `couponSnapshot`.
2. Khi chạy: `.github/workflows/feed-jobs.yml:6-7` có hai lịch cron xen kẽ;
   dòng 152 chạy `node scripts/cloud-feed-jobs.mjs --live`. partner-sync chạy
   `--live` ở dòng 99. Không thêm job hoặc thay workflow trong mục này.
3. Đầu ra và nơi đọc: capture mặc định của `scripts/coupon-snapshot-job.mjs`
   là `state/inbox/coupons-accesstrade.json`; nhánh cloud lưu capture trong
   root cloud và đưa qua `staged['coupon-snapshot']`. `scripts/build-snapshot.mjs:417`
   nạp capture inbox để dựng snapshot. `runCouponMultiJob` riêng đọc
   `state/inbox/coupon-multi.json`; có sẵn hỗ trợ CSV LazAffiliate. Chỉ bản ghi
   qua truth/affiliate và kiểm redirect mới được xuất bản; fixture luôn bị giữ.
4. Quay lui: bỏ tài liệu và test V2-426; không có thay đổi luồng chạy, schema,
   quyền chiến dịch, dữ liệu sinh tự động hay liên kết ra sàn.

Quyền Lazada AccessTrade trong `config/campaign-permissions.json` đang là
`PENDING_APPROVAL`, `lazada_at_approved: false`. Dù capture có mã cũng chưa được
tự nâng quyền. Với mọi nguồn mới cần danh tính mã, merchant/campaign đúng, giờ
kiểm, hạn thật, mức giảm và điều kiện giỏ có nguồn; thiếu thì giữ lại ngoài kệ.
Link mua và link nguồn phải qua đường affiliate JayT; pha có mạng phải theo
đến sàn và xác nhận tracking, không thay bằng link sàn trần.

## Kiểm ngoại tuyến

Thêm `tests/coupon-sources-gap.test.mjs` để kiểm trên đầu ra bộ thu mã hiện có:
thiếu capture khác với nguồn rỗng; chiến dịch không thành mã; feed sản phẩm
không thành mã; mã mẫu đủ trường vẫn bị giữ fixture; thiếu affiliate bị loại.
Đây là kiểm hồi quy, không thêm quy tắc hoặc hàm sản xuất cần nối dây.

| Xong khi | Bằng chứng |
| --- | --- |
| Có mã thật hoặc tài liệu nêu bằng chứng từng sàn | Bảng nguồn ở trên; `node --test tests/coupon-sources-gap.test.mjs`: 6 ca PASS, kiểm các trường hợp thiếu nguồn và không xuất mã giả. |

Đã thử làm hỏng kỳ vọng mức giảm 20.000 thành 20.001 trong bản test chạy qua
stdin, không sửa tệp gốc: test bắt được lỗi `20000 !== 20001` (5 PASS, 1 FAIL).
`node --check tests/coupon-sources-gap.test.mjs` đạt. Node 24 trên môi trường này
không nhận thư mục trong `node --test tests/` (`MODULE_NOT_FOUND`); lệnh tương
đương để chạy tất cả tệp test là:

```text
node --test --test-concurrency=1 "tests/**/*.test.mjs" "tests/**/*.test.cjs"
```

Chạy toàn bộ tệp test tuần tự để các ca dùng khóa/cache chung không chạy chồng.
Không đổi test runner hay luồng sản xuất trong mục khảo sát nguồn mã này.
Kết quả lượt tuần tự: 1.593 ca, 1.565 PASS, 0 FAIL, 28 SKIP.

Cần kiểm thật: lấy lại capture 6.790 mã AccessTrade đủ trang để thống kê theo
merchant/campaign; xuất voucher LazAffiliate hoặc TikTok Shop Affiliate khi
API không có mã; kiểm điều kiện, độ mới và chuỗi affiliate tới sàn trước khi bật chip.
