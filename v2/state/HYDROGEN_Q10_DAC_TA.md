# Hydrogen Q10 — mã thật Lazada, TikTok Shop, Shopee freeship

Ngày khảo sát: 13/11/2026. Phạm vi: checkout jayt-data hiện tại, ngoại tuyến.
Đầu ra duy nhất của V2-10103 là đặc tả này; không sửa mã, schema, workflow,
test hay dữ liệu xuất bản. Tệp được tạo tại đường dẫn mục yêu cầu, là ngoại lệ
cụ thể cho quy tắc chung không tạo báo cáo. Các phần dưới là việc cần triển khai,
không phải tuyên bố đã có nguồn mã thật hoặc đã kiểm affiliate trên mạng.

## Nguồn đọc và giới hạn

- Đã đọc `state/NEEDS_COVAN.md:1`: chỉ ghi thiếu nguồn deal nhỏ V2-313,
  không cung cấp voucher Lazada/TikTok hoặc Shopee freeship.
- Không tìm thấy `DUONG_AFFILIATE_SO_DO.md` bằng tìm tên tệp đệ quy trong repo.
  Không đọc ngoài repo để bù tài liệu thiếu; sơ đồ dưới đối chiếu trực tiếp mã.
- `docs/coupon-sources-gap.md:20-29` ghi khoảng trống capture AccessTrade,
  danh sách chiến dịch LazAffiliate và mẫu feed sản phẩm. Đây là ghi nhận cũ
  trong repo, không chứng minh tình trạng tài khoản hoặc số mã hiện tại.
- Không lấy tổng mã, giá trị giảm hoặc hạn chiến dịch làm dữ liệu voucher.
  Các số tiền giỏ trong kế hoạch test là đầu vào kiểm thử theo yêu cầu,
  không phải giá bán hoặc mã đang có trên sàn.

## Phát hiện và đặc tả có dẫn chứng

| Mã | Dẫn chứng tệp:dòng | Hiện trạng và quyết định Q10 |
| --- | --- | --- |
| Q01 | `docs/DATA_CONTRACT.md:7-10`; `scripts/marketplace-coupon-job.mjs:28-30,61`; `scripts/coupon-multi-job.mjs:65-67` | Hợp đồng định danh bằng voucher_id nhưng parser dựng id từ merchant/provider/row/code, bộ thu loại trùng theo merchant/code/shop. Phải giữ id voucher gốc; cùng code khác voucher_id không được gộp. Chỉ bỏ bản sao cùng danh tính và cùng lần quan sát. |
| Q02 | `docs/DATA_CONTRACT.md:11-18`; `scripts/coupon-multi-job.mjs:60`; `lib/coupon-matcher.mjs:46-52` | Hợp đồng có platform_wide/shop/category, bộ thu đang dùng toan_san/shop/null. Chuẩn hóa phạm vi có chứng cứ; chuyển platform_wide sang toan_san chỉ tại adapter cũ. Thiếu phạm vi không thành toàn sàn; không mất giới hạn ngành hoặc shop. |
| Q03 | `lib/coupon-benefits.mjs:33-56`; `lib/coupon-matcher.mjs:48-52` | Điều kiện lấy từ cấp mã rồi cấp bản ghi. null vẫn là chưa biết; không đổi thành 0/false/mọi ngành. Lưu tham chiếu trường nguồn và đoạn điều kiện đã dùng để người kiểm có thể tái lập. |
| Q04 | `docs/DATA_CONTRACT.md:19-29`; `scripts/marketplace-coupon-job.mjs:41-48,66-67` | Parser hiện dùng cửa sổ 48 giờ. Tách observed_at, checked_at, expires_at và refresh_by; không dùng stop_display_at hoặc expiresAt của snapshot làm hạn thật. |
| Q05 | `lib/coupon-matcher.mjs:38-42`; `lib/deal-coupon-matcher.mjs:45-47`; `lib/site-snapshot.mjs:217,328` | Đường ghép thường chấp nhận quan sát dưới 72 giờ, đường deal có kiểm 24 giờ. Q10 dùng checked_at hợp lệ, không ở tương lai và tuổi không quá 24 giờ cho mọi đường mã; đúng 24 giờ còn hợp lệ, vượt ranh giới thì ẩn. Không hồi sinh mã khi đọc lại snapshot cũ. |
| Q06 | `lib/coupon-benefits.mjs:17-29,53-57`; `scripts/coupon-snapshot-job.mjs:31-32` | Có phân loại freeship/tiền/xu và nhận diện văn bản, nhưng bộ capture lọc freeship qua chuỗi. Giữ câu nguồn, trường freeship có kiểu boolean, phủ định và giới hạn ship; không suy freeship từ giá sale, tên chiến dịch hoặc hoa hồng. |
| Q07 | `lib/coupon-benefits.mjs:79-88`; `lib/coupon-matcher.mjs:13-23`; `lib/coupon-basket-optimizer.mjs:65-72` | Hàm giỏ riêng tính giảm phí ship nhưng optimizer công khai lọc qua hàm chỉ tính tiền món. Cần đầu ra shipping_discount_vnd riêng; thiếu shipping_fee hoặc trần có nguồn thì không hứa số tiền ship. Không cộng vào discount_vnd của món, không trừ giá món. |
| Q08 | `lib/coupon-matcher.mjs:14-23`; `lib/deal-coupon-matcher.mjs:73-75,122` | Mã phần trăm cần trần, tính tiền nguyên có kiểm số an toàn. Chỉ nhận min_spend <= giỏ; loại kết quả giá món <= 0. Không công bố giá 0đ và không dùng xu như tiền mặt. |
| Q09 | `lib/coupon-matcher.mjs:61`; `lib/coupon-benefits.mjs:93`; `lib/coupon-basket-optimizer.mjs:68`; `lib/deal-coupon-matcher.mjs:93-96` | Ba đường đầu ưu tiên hạn gần hơn khi hòa, đường deal ưu tiên hạn xa hơn. Thống nhất max(actual_discount), rồi hạn thật xa hơn, rồi Shopee/TikTok Shop/Lazada/Tiki. Bảng theo sàn hiện có không tự chứng minh đã chọn tốt nhất xuyên sàn. |
| Q10 | `scripts/coupon-snapshot-job.mjs:10-14,38-39` | Danh sách trường capture chưa giữ scope, id ở cấp coupon, điều kiện ngành/khách mới và checked_at. Khi nguồn có các trường đó, whitelist phải giữ để adapter không đánh mất chứng cứ; thiếu từ nguồn thì giữ thiếu, không bổ sung mặc định. |
| Q11 | `scripts/coupon-snapshot-job.mjs:21-23,43-47,54-56,78-84` | Capture đầy đủ có kiểm phân trang; peak-light có thể partial nhưng buộc đầu ra riêng. Không được dùng nguồn partial/rỗng như bằng chứng hết mã toàn sàn hoặc ghi đè capture đầy đủ đang dùng. |
| Q12 | `config/campaign-permissions.json:5-10,15-16`; `scripts/marketplace-coupon-job.mjs:34-39,69-72` | Quyền AccessTrade Lazada đang bị giữ; LazAffiliate là kênh riêng. Không nâng quyền từ việc nhìn thấy mã hoặc feed. So campaign_id đúng loại ID cấu hình; không nhầm merchant_id, portalId hay memberId. |
| Q13 | `scripts/coupon-multi-job.mjs:88-97`; `docs/coupon-sources-gap.md:22-25` | Có adapter CSV voucher LazAffiliate, chưa phải bằng chứng đã có export thật. Thu voucher gốc cùng điều kiện và link cấp cho JayT; TikTok cần capture voucher AccessTrade hoặc export đối tác thật, không lấy product feed thay voucher. |
| Q14 | `scripts/coupon-multi-job.mjs:38,61-64,99-117`; `lib/truth-and-affiliate-guard.mjs:244-264` | Qua cấu trúc vẫn giữ chờ redirect. Chỉ xuất mã có link cấp đúng và chuỗi tới đúng nội dung sàn giữ tracking. Không coi validation=PUBLISHED, PASS cấu trúc hay số record là đã kiểm thật. |
| Q15 | `lib/truth-and-affiliate-guard.mjs:200-208,255-261`; `config/site-snapshot-v1.schema.json:233-237` | Gate hiện nhận một số tracking và cho tối đa 8 phần tử trong chuỗi; chưa đồng nghĩa đạt yêu cầu /go 302 trong tối đa 2 chuyển hướng. Bổ sung kiểm theo mạng, kể cả sub_aff_id LazAffiliate; tham số phải gắn quyền JayT có bằng chứng, không chỉ có tên khóa. Không đổi hành vi sàn ngoài phạm vi. |
| Q16 | `docs/DATA_CONTRACT.md:37-42`; `scripts/marketplace-coupon-job.mjs:64`; `config/site-snapshot-v1.schema.json:234-237` | source_url chỉ làm nguồn riêng máy chủ; publicLinks hiện giữ aff_link ở tầng chuẩn hóa. Snapshot dùng source.goPath và item.goPath. Mọi nút mua/nguồn chỉ nhận /go đã kiểm, thiếu link thì giữ lý do hiện có và không đưa URL sàn thô lên giao diện. |
| Q17 | `scripts/build-snapshot.mjs:63-69,277-286,461-473`; `config/site-snapshot-v1.schema.json:134-152,307,335` | Luồng có thu mã, tối ưu, kệ voucher, best_coupon và freeshipHighlight. Boolean freeship không đủ chứng minh giảm bao nhiêu; trường ship mới phải sửa schema đóng cùng lúc với phép chiếu và test, giao diện chỉ đọc snapshot. |
| Q18 | `scripts/cloud-feed-jobs.mjs:201-205,261-275,331-340,501-513`; `scripts/coupon-snapshot-job.mjs:78-84` | Đã có giữ envelope trước và từ chối capture lỗi. Cần cổng riêng so nguồn tương đương: thiếu nguồn, giảm số dòng quá nửa, toàn mã lỗi thì HELD; giữ bản cũ chỉ khi vẫn đạt hạn/affiliate hiện tại, không xuất rỗng ghi đè. Không dùng tổng lịch sử làm số chuẩn cứng. |
| Q19 | `tests/coupon-sources-gap.test.mjs:21-29,32-59,63-70` | Test phân biệt thiếu nguồn/rỗng, chiến dịch/feed/mẫu và thiếu affiliate. Giữ các ca này; fixture chỉ chứng minh hành vi ngoại tuyến, không bật mã thật hoặc chip sàn. |

## Hợp đồng đầu vào chuẩn hóa đề xuất

Đây là hợp đồng cần xây tiếp, không thêm khóa tùy ý vào snapshot v1 hiện tại.
Mỗi trường suy từ văn bản cần lưu tên trường và câu nguồn trong evidence_fields;
không có chứng cứ rõ thì null và không đủ điều kiện áp mã.

| Nhóm | Trường và điều kiện |
| --- | --- |
| Danh tính | voucher_id là chuỗi id voucher của nguồn; platform trong shopee/tiktokshop/lazada (giữ tương thích Tiki); provider, provider_row_id và campaign_id lưu riêng. Nếu nguồn chỉ có offer id và code, giữ candidate ngoài kệ đến khi có khóa voucher được chứng minh; không tự đặt voucher_id từ code. code là chuỗi đơn, không tách chuỗi dấu phẩy thành nhiều mã. |
| Xuất xứ | source ghi nhãn nhà cung cấp; source_url HTTPS là nguồn riêng; source_endpoint, capture_ref và evidence_fields trỏ tới capture đã che bí mật. observed_at là giờ quan sát gốc, checked_at là giờ kiểm điều kiện mã thực sự. Đọc lại tệp không làm mới hai giờ này. |
| Phạm vi | scope đúng platform_wide/shop/category từ nguồn; shop_id bắt buộc với shop, category_ids có đối chiếu danh mục với category. all_categories=true chỉ khi nguồn nói rõ mọi ngành; [] không tự có nghĩa mọi ngành. |
| Điều kiện | min_spend nguyên không âm hoặc null; new_user_only boolean hoặc null; category_ids mảng hoặc null. Khi có giới hạn phương thức trả tiền, khu vực, tài khoản hay sản phẩm phải biết ngữ cảnh tương ứng mới áp; thiếu thông tin thì giữ lý do, không hứa mức giảm. |
| Lợi ích | benefit_kind AMOUNT/PERCENT/FREESHIP/COINS; discount_value và max_discount tính VND, discount_percent trong (0,100]. PERCENT thiếu max_discount không áp. Adapter ánh xạ sang classification.discount_value/discount_percentage/max_value/minimum_spend hiện có. Xu và ship không là tiền giảm món. |
| Ship | shipping_fee là đầu vào giỏ thực tế có nguồn/observed_at; shipping_cap_vnd lấy từ điều kiện voucher. shipping_discount_vnd=min(shipping_fee, shipping_cap_vnd) chỉ khi đủ phạm vi/điều kiện và số dương. Không có phí ship thì chỉ giữ thông tin freeship đã chứng minh, không công bố tiền tiết kiệm. Mã vừa ship vừa tiền cần tách lợi ích có chứng cứ và quy tắc cộng dồn rõ. |
| Thời gian | starts_at <= now < expires_at là cửa sổ nguồn; checked_at <= now và now-checked_at <= 24 giờ. refresh_by không quá observed_at+72 giờ; stop_display_at là min(hạn nguồn, hạn kiểm lại, hạn làm mới), không thay expires_at. Giữ lại mã cũ cũng phải chạy lại các điều kiện này. |
| Affiliate | Registry riêng giữ id, platform, target_url, network, campaign_id, checked_at, status cùng bằng chứng issued link và redirect. Thiếu campaign_id thì NO_CAMPAIGN, không lên kệ. go_path chỉ trỏ registry đã đạt, source_go_path cũng qua affiliate. Không dùng chứng cứ của sản phẩm khác hoặc link chiến dịch thay link mã. |
| Phép chiếu | voucher_id ánh xạ ổn định sang item.id/couponId, không ghép theo code; source.checkedAt từ checked_at; source.goPath/goPath từ registry. expiresAt là hạn hiển thị bảo thủ, expires_at là hạn thật nếu nguồn có. price_after_coupon chỉ từ giảm tiền món, số nguyên >0. Trường ship mới chỉ thêm sau khi schema và validator đồng bộ. |

## Cổng kiểm và bằng chứng cần bàn giao

1. Thu nguồn: xác nhận endpoint, merchant/campaign, capture_ref, phân trang đầy đủ,
   observed_at, phân biệt nguồn vắng và nguồn rỗng. Không mạng ở test.
2. Truth: kiểm từng trường số và điều kiện với source/observed_at, loại null
   khỏi phép áp; code/id/phạm vi không mất qua capture và adapter.
3. Độ mới: kiểm starts_at, expires_at, checked_at, refresh_by độc lập tại thu,
   dựng và đọc snapshot; fail đúng ranh giới, không tự gia hạn.
4. Affiliate: kiểm quyền theo provider, link được cấp, registry và chuỗi redirect;
   /go trả 302, tối đa hai chuyển hướng tính từ /go đến sàn; đích đúng mã/nội dung,
   tracking đúng mạng và quyền JayT. Cả nguồn và mua đều dùng /go.
5. Giỏ: kiểm danh tính, phạm vi, điều kiện, tiền nguyên, trần phần trăm,
   ship/xu riêng; chọn xuyên sàn theo Q09 mà không cộng giỏ khác sàn thành một đơn.
6. Xuất bản: schema + validateSnapshot + copy-gate, không fixture lên kệ;
   cổng tụt dòng giữ bản trước còn hợp lệ. Không hạ cổng để bù thiếu nguồn.

Mỗi quy tắc triển khai phải có bốn ca trên đầu ra build/select/gate: đủ dữ liệu
ra đúng giá trị; thiếu một trường bị loại; biên danh tính/giờ/tiền; biên tải hoặc
toàn phần tử lỗi. Fixture mới đặt `tests/fixtures/<mục-con>/`, ghi source=fixture,
observed_at và fixtureOnly, không dùng làm dữ liệu khách. Thử làm hỏng một điều
kiện kỳ vọng để chứng minh test thất bại rồi khôi phục trước bàn giao.

Ma trận bắt buộc: cùng code khác voucher_id; cùng id khác provider; shop khác;
scope thiếu; category null và []; min_spend đúng bằng giỏ; percent thiếu trần;
checked_at đúng 24 giờ/vượt ranh giới; hết hạn đúng now; phí ship thiếu/0/vượt trần;
giảm bằng giá món; chuỗi code dấu phẩy; dấu tiếng Việt; cả lô lỗi và phân trang
thiếu. Giỏ 100.000/300.000/500.000 VND là ca test, không phải số liệu sàn.

## Chia mục con — một đầu ra, tối đa hai tệp mỗi mục

Mỗi dòng giao một builder, ngân sách tối đa 25 phút; không giao gộp các dòng.
Đường dẫn test mới dưới đây là kế hoạch, chưa được tạo trong V2-10103.

| Mục | Tối đa hai tệp được sửa | Đầu ra, nơi gọi thật và nghiệm thu |
| --- | --- | --- |
| H01 | `scripts/coupon-snapshot-job.mjs`; `tests/coupon-snapshot.test.mjs` | Giữ id voucher, scope, điều kiện, giờ kiểm mà nguồn thực sự có; kiểm output couponSnapshot với trường thiếu và toàn lô lỗi. Đã có caller runCouponSnapshotJob. |
| H02 | `scripts/coupon-multi-job.mjs`; `tests/coupon-multi.test.mjs` | Giữ voucher_id, loại trùng theo danh tính thay code; adapter phạm vi có chứng cứ và giữ null. Caller collectMultiCoupons từ build/cloud; test trùng code khác id và shop/category. |
| H03 | `lib/coupon-matcher.mjs`; `tests/hydrogen-q10-matcher.test.mjs` | Hợp đồng scope, checked_at 24 giờ và trần; không xóa nhánh lỗi. matchCoupons được gọi ở `lib/final-price.mjs:36` và `lib/decide.mjs:54`; nghiệm thu đầu ra âm/dương/biên. |
| H04 | `lib/coupon-benefits.mjs`; `tests/hydrogen-q10-benefits.test.mjs` | Chuẩn hóa có chứng cứ, tính ship riêng và hòa ưu tiên hạn xa; bestCouponForBasket được optimizer gọi. Test ship 0/thiếu/trần và tiền phần trăm bằng số cụ thể. |
| H05 | `lib/coupon-basket-optimizer.mjs`; `tests/coupon-basket-optimizer.test.mjs` | Giữ định danh và thống nhất hòa theo Q09 ở bảng giỏ hiện có; chưa thêm trường công khai. optimizeCoupons được build gọi; test ba cỡ giỏ, thứ tự sàn khi hòa và tất cả lỗi. |
| H06 | `lib/deal-coupon-matcher.mjs`; `tests/deal-coupon-matcher.test.mjs` | Dùng danh tính/phạm vi/giờ kiểm chuẩn, không ghép theo code hoặc tạo giá 0; attachDealCoupons đã được build gọi. Test cùng code khác id và ranh giới 24 giờ. |
| H07 | `lib/truth-and-affiliate-guard.mjs`; `tests/truth-and-affiliate-guard.test.mjs` | Bằng chứng tracking theo mạng/quyền JayT và giới hạn redirect cho ba sàn mục này; giữ các sàn khác. Caller redirectResultPass trong cloud. Fixture đích sai, tracking sai, dư bước, thiếu campaign phải bị giữ. |
| H08 | `config/site-snapshot-v1.schema.json`; `tests/hydrogen-q10-schema.test.mjs` | Trường ship tùy chọn có cấu trúc chặt, không thay boolean cũ; snapshot cũ vẫn hợp lệ. validateSnapshot đã đọc schema. Test schema dương/âm/biên/all-invalid; chưa bật xuất trường mới. |
| H09 | `lib/site-snapshot.mjs`; `tests/hydrogen-q10-reader.test.mjs` | Validator và lúc đọc loại mã stale/ship không chứng cứ, giữ lý do rỗng hiện có. Chỉ dùng trường H08 đã cho phép, chưa bật producer; test đọc lại snapshot qua mốc hạn. |
| H10 | `scripts/build-snapshot.mjs`; `tests/hydrogen-q10-build.test.mjs` | Bật phép chiếu ship sau H08/H09, dùng đường thu hiện có, source và mua qua /go. Test đầu ra snapshot cho ba sàn, không ship vào giá món, không fixture xuất bản. |
| H11 | `scripts/cloud-feed-jobs.mjs`; `tests/cloud-feed-jobs.test.mjs` | Cổng tụt quá nửa theo nguồn tương đương, giữ bản trước còn hạn; thử toàn lô lỗi/partial/queue đầy. Handler coupon-snapshot hiện có chạy trong kỳ thật, không đổi workflow. |

Phụ thuộc: H01 → H02 → H03/H04 → H05/H06; H07 có thể làm độc lập;
H08 → H09 → H10; H11 sau H02/H10. Chỉ bật đầu ra công khai khi cả chuỗi cổng đạt.
Nếu một dòng cần tệp thứ ba, chia tiếp trước khi sửa; không sửa chung schema,
workflow hoặc thư viện khác ngoài cặp đã giao. Không tạo adapter API mới khi chưa
có capture thật; trước hết xác nhận cấu trúc nguồn theo pha có mạng.

## Tự động: bốn câu có dẫn chứng

1. Ai gọi? `scripts/cloud-feed-jobs.mjs:503,506` gọi runCouponSnapshotJob rồi
   collectMultiCoupons; `scripts/build-snapshot.mjs:65,68` gọi thu và tối ưu.
2. Chạy lúc nào? `.github/workflows/feed-jobs.yml:6-7` có hai lịch cron;
   dòng 196 chạy cloud-feed-jobs --live. Đây là dây hiện hữu, không được sửa mục này.
3. Ghi đâu, ai đọc? `scripts/coupon-snapshot-job.mjs:8,82-88` ghi capture inbox;
   `scripts/build-snapshot.mjs:277-286,461-473` dựng kệ, bestCouponByBasket,
   freeshipHighlight và gọi validateSnapshot. Chưa thêm mã hoặc trường nên không
   có producer mới phải nối; tài liệu này là đầu vào giao các mục H01–H11.
4. Quay lui? V2-10103 chỉ bỏ tệp đặc tả này; các mục triển khai sau tắt phép chiếu
   mới trước, dùng bản trước còn qua cổng và nhờ runner revert thay đổi tương ứng.

Cần kiểm thật: cung cấp capture voucher đủ trang và giờ nguồn cho ba sàn;
xuất voucher LazAffiliate nếu AccessTrade không có mã, xác minh quyền kênh;
theo link mua và nguồn từ /go tới đúng sàn với tracking JayT. Danh sách id kiểm
thật chỉ lập từ mã thực tế sau khi có nguồn, không tạo id mẫu giả trong mục này.

## Kết quả ngoại tuyến V2-10103

Skill đã dùng: jayt-data-job, jayt-gio-ma, jayt-test-hop-dong, jayt-noi-day,
jayt-pham-vi, jayt-gop-nhanh. Chỉ dùng nội dung skill đã nhúng trong mục.
Tệp đã sửa: `v2/state/HYDROGEN_Q10_DAC_TA.md` (tệp mới duy nhất).
Không có mã mới, quy tắc thực thi mới, HTML hoặc JavaScript sửa nên không có
tệp cần node --check và không thêm test triển khai cho các mục tương lai.

| Xong khi | Bằng chứng ngoại tuyến |
| --- | --- |
| Tệp báo cáo tồn tại | Lệnh kiểm tài liệu dưới đây đọc thành công đúng đường dẫn mục yêu cầu. |
| Ít nhất 10 phát hiện/đặc tả có tệp:dòng | Cổng tài liệu đếm 19 dòng Q01–Q19; kiểm sự tồn tại tệp và dòng bắt đầu của từng dẫn chứng. |
| Không sửa mã | Thao tác ghi duy nhất là thêm/cập nhật tệp Markdown này; không chạy git theo luật worktree. Runner đối chiếu danh sách tệp sửa. |
| Chia mục con tối đa hai tệp | Bảng H01–H11 ghi từng cặp tệp, đầu ra, caller, điều kiện nghiệm thu và phụ thuộc. |

Đã kiểm liên quan: năm tệp test bên dưới, 112 ca PASS, 0 FAIL, 0 SKIP.
Cổng dẫn chứng đã bắt được lỗi khi thay đường dẫn DATA_CONTRACT thành tệp không
tồn tại trong bộ nhớ; không sửa tệp nguồn để thử lỗi.

Đã thử `node --test tests/`: Node v24.18.0 lỗi MODULE_NOT_FOUND với thư mục
tests (một lỗi khởi chạy, không phải một ca hồi quy của mã).
Sau đó đã chạy toàn bộ glob tuần tự bằng lệnh dưới, chủ động dừng do thời gian
khi tiến trình chưa kết thúc; không có tổng PASS/FAIL hoàn tất để công bố.
Không có `state/baseline-red.txt`; không quy kết ca cụ thể nào là lỗi có sẵn.
Đã chạy riêng năm tệp liên quan đạt như trên sau khi bắt đầu lượt toàn bộ.

Lệnh kiểm chạy từ gốc repo (lệnh glob toàn bộ có thể cần runner giới hạn thời gian):

```text
node --test tests/
node --test --test-concurrency=1 "tests/**/*.test.mjs" "tests/**/*.test.cjs"
node --test tests/coupon-sources-gap.test.mjs tests/coupon-multi.test.mjs tests/coupon-snapshot.test.mjs tests/coupon-basket-optimizer.test.mjs tests/deal-coupon-matcher.test.mjs
node -e "const fs=require('fs'),a=require('assert/strict'),s=fs.readFileSync('v2/state/HYDROGEN_Q10_DAC_TA.md','utf8');a.equal((s.match(/^\| Q\d{2} \|/gm)||[]).length,19);for(const [,p,n] of s.matchAll(/([A-Za-z0-9_./-]+\.(?:md|mjs|json|yml)):(\d+)/g))a.ok(fs.existsSync(p)&&fs.readFileSync(p,'utf8').split('\n').length>=Number(n),p);console.log('PASS: 19 phat hien, dan chung hop le')"
```

Lệnh glob thực tế được gọi qua child_process.spawn của Node để chỉ giữ phần
cuối log trong bộ nhớ, không tạo log hay báo cáo phụ. Không tuyên bố lượt toàn
bộ đạt khi đã dừng giữa chừng.
