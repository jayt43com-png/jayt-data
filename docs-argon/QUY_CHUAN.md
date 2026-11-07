# Quy chuẩn chung nguồn dữ liệu và affiliate JayT

> **HIẾN PHÁP TỐI CAO, Chỉ thị 16 (Chủ tịch 02/11), bắt buộc với mọi agent:** khách vào để săn rẻ hơn nhưng mục đích cuối cùng là JayT có hoa hồng. 100% link sang sàn và đối tác phải được bọc để JayT nhận affiliate, kể cả link "nguồn". Link chỉ đạt khi đã theo tới trang của sàn kèm mã theo dõi. Làm theo nơi khách mua: Shopee, TikTok Shop, Lazada, Tiki. Thiếu feed phải có phương án, không bịa. Bản đầy đủ: Kim Chỉ Nam điều 9 (`KIM_CHI_NAM.md`).

Bản 3, 31/10/2026. Claude Cố vấn soạn, Codex Cố vấn đối chiếu (`opc-engine\co-van-codex\BAN_GIAO_co-van_3110.md`), Cố vấn đọc trực tiếp Gmail công ty ngày 31/10. Áp dụng cho mọi agent. Hiến chương (THẬT, LỜI, NHANH) đứng trên tài liệu này.

Mọi trạng thái dưới đây là quan sát lịch sử theo ngày ghi, không khẳng định còn đúng hôm nay. Quá 30 ngày phải kiểm lại. Chưa kiểm được: portal ngày 31/10, giấy phép logo Shopee, Lazada, TikTok, bảng hoa hồng hiện hành.

## 00. Đính chính 403

`/v1/datafeeds` trả 403 ngày 31/10 KHÔNG phải do thiếu quyền. Biến User ACCESSTRADE_API_TOKEN trên máy chỉ là chữ giữ chỗ. Dùng token thật trong `.env.collector`, API trả 200, 11 chiến dịch đã duyệt, datafeed Shopee, Lazada, CellphoneS, Tiki có `aff_link`, mã Shopee 3.716. Mọi kết luận cũ về 403 trong tài liệu này và bàn giao Codex bỏ đi. Xem `BAN_DO_NGUON_THU_JAYT43.md`.

## 0a. Cổng AccessTrade, Cố vấn tự xem 31/10

| Chiến dịch | Trạng thái trên cổng | Hoa hồng ghi trên cổng |
|---|---|---|
| Shopee Smartlink (128) | **Tạo link ngay**, sau khi tắt Giao diện mới | 24% / đơn, đối soát 75–105 ngày, trả ngày 18 và 25 |
| TikTok Shop CPS (748) | **Tạo link ngay** | 20% / đơn |
| Lazada Việt Nam (143) | Chờ duyệt hồ sơ | 40% / đơn |

"Hoa hồng X%" là số quảng bá của chiến dịch, không phải mức JayT chắc chắn nhận. Thẻ sản phẩm TikTok ghi "Up to 6,48%". Product Feeds có giá, shop, đã bán cho TikTok. Cổng có nhắc cập nhật thông tin thanh toán; Chủ tịch 31/10: chỉ cập nhật được khi đã có doanh thu, nên làm lúc đó, không phải việc chặn bây giờ. Hôm 31/10: 2 click, 0 đơn, 0 hoa hồng.

## 0. Tin mới từ Gmail (đọc 31/10, thư từ support@accesstrade.vn)

Đọc trên giao diện Gmail, chưa kiểm lại đầu thư. Hồ sơ cũ ghi thư AccessTrade có DKIM pass, SPF fail: chỉ xác nhận tính năng qua portal và phép gọi thật, không nâng thư thành hợp đồng.

1. **Shopee Smartlink đã duyệt:** thư 23/10 17:49 báo đã duyệt cho tất cả thiết bị. Cổng campaign 128 vẫn hiện Chờ duyệt; AT trả lời 26/10: tắt "Giao diện mới" trên website, dùng giao diện cũ để tạo link.
2. **Ảnh Tiki:** thư 23/10 09:01: được toàn quyền dùng ảnh từ Tiki, trừ khi sai thông tin (ảnh món A gắn link món B). Có thể gửi link trước để AT kiểm.
3. **Datafeed Tiki:** cùng thư: feed đồng bộ thời gian thực gồm ảnh, giá, thông tin; có file `http://datafeed.accesstrade.me/tiki.vn.csv`. Cố vấn tải 31/10: 38 MB, 45.106 SKU, cột sku (spid), name, url, price (giá niêm yết), discount (giá bán), image, desc, category; 20.026 SKU có giảm, 11.833 SKU giảm từ 20%; chủ yếu sách; khớp 25 trên 44 món Tiki của JayT. So 4 món với API Tiki cùng lúc: khớp cả 4. Không có giờ quan sát từng dòng, dùng Last-Modified của file.
4. **API:** thư 22/10: mọi API trong `developers.accesstrade.vn/api-publisher-vietnamese` mở cho publisher, trừ Get New Campaign. Product Feeds ở `pub2.accesstrade.vn/tool/product-feeds`. 403 của `/v1/datafeeds` do đó càng chưa rõ gốc.
5. **Mã theo link:** thư 23/10 09:43: `/v1/offers_informations/coupon` nhận tham số `URL` (mã hóa URL) cùng limit, page, is_next_day_coupon, cho Shopee và Tiki. Đây là mã gợi ý, không xác minh biến thể.
6. **Cảnh báo:** thư 23/10 09:10: AT sẽ tạm ngưng hỗ trợ nếu còn hỏi lặp về TikTok Shop CPS. Đọc thư cũ trước, tuyệt đối không hỏi lại.

## 1. Hiện trạng từng kênh

Phải tách năm loại quyền, có một quyền không kéo theo quyền khác: chiến dịch, API, phát hành link, ảnh, xuất bản. Không tráo ID portal ngắn (128, 132, 143, 748) với campaign UID dùng trong API.

| Kênh | Đã có bằng chứng | Còn thiếu | Ngày |
|---|---|---|---|
| Tiki qua AccessTrade | Campaign UID 4348614231480407268, có feed, đã phát hành link. Coupon API chạy thật trong Worker, 91 mã ngày 31/10. Thư 23/10 cho dùng ảnh Tiki khi đúng món | Múi giờ giao dịch chưa rõ | 23/10, 31/10 |
| TikTok Shop qua AccessTrade | Campaign 6648523843406889655 ghi successful; `tiktokshop_product_feeds` trả 200, 20 bản ghi ngày 11/10, 10 bản ghi ngày 21/10; đã tạo một link riêng | Thiếu vùng bán, ánh xạ biến thể; link chưa xuất bản. commission.rate giữ giá trị thô | 21–22/10 |
| Shopee qua AccessTrade | Thư báo đã duyệt Smartlink 23/10; hướng dẫn tạo link qua giao diện cũ 26/10 | Chưa thử tạo link, cổng chưa kiểm lại | 26/10 |
| Shopee Affiliate trực tiếp | Tài khoản tritran7, đã phát hành một CustomLink qua giao diện | Không chứng minh OpenAPI. Thư xin OpenAPI bị bounce 550 5.1.1 | 20/10 |
| Lazada qua AccessTrade | Đã nộp form 21/10 14:17 | Chờ xét thủ công; nộp đơn không phải được duyệt | 21/10 |
| LazAffiliate trực tiếp | Member 262501305, đã phát hành một link riêng; Product Feed ghi IN USE | IN USE không chứng minh gọi API được. Link giữ riêng vì cùng SKU lệch giá 80.000đ | 20–21/10 |
| TikTok Creator trực tiếp | Studio có chương trình đang hoạt động | Chưa có API hay link. Ticket 2026101909120200010 chưa được phân công | 19/10 |
| Khác qua AccessTrade | Highlands, The Coffee House, Samsung Student, CellphoneS, Kim Đồng, Vexere có tên trong danh sách duyệt | Không có nghĩa đã có deal, feed, quyền ảnh, hoa hồng | 19/10 |

**Nguồn giá:** chưa xác nhận nguồn giá tự động đang chạy trong V2. Nhưng đã có đường: `tiki.vn/api/v2/products/<id>?spid=<spid>` từng lấy 44 hồ sơ ngày 26/10 (31 đạt, 13 HELD), mã ở `04_DATA_PIPELINE\machine_pipeline\collect-product-prices-r26.cjs`; `tiktokshop_product_feeds` của AccessTrade. `/v1/datafeeds` được báo 403 ngày 31/10, nguyên nhân chưa xác định; lượt 11/10 là timeout, không phải danh sách rỗng.

**Hoa hồng:** chưa có bảng hiện hành. Ví dụ Lazada 8,01% và 11,15% ngày 11/10 chỉ là từng thẻ cụ thể.

## 2. Luật dữ liệu

1. Không bịa giá, giảm giá, đánh giá, đã bán, tồn, hạn, URL, hoa hồng. Thiếu thì ghi thiếu, tồn kho null không phải 0.
2. Giữ riêng `requested_at`, `received_at`, `observed_at`, HTTP Date và Age, timestamp nghiệp vụ. Thiếu múi giờ phải ghi thiếu. Cache hay lỗi không gia hạn dữ liệu.
3. So sánh chỉ khi cùng SKU, biến thể, seller, quy cách, ấn bản, nguồn, thời điểm, điều kiện thanh toán. Giá trước và sau trong cùng nguồn khác với so giữa hai nguồn. Giá tham khảo không được gọi là tổng thanh toán. Giá bằng nhau không phải đang giảm.
4. Mã chỉ hiện khi vừa kiểm trong hạn web quy định và còn hạn thật. Hạn bất thường (ví dụ 31/03/2042) phải đánh dấu kiểm lại.
5. Món không có ưu đãi riêng thì nói không có, không gán mã chung là mã của món.
6. Trạng thái dùng chung: AVAILABLE, MISSING, NOT_APPLICABLE, HELD. Không đổi HELD thành đạt chỉ vì test hay hash qua.
7. Không có nhãn "giá thấp nhất" khi chưa có lịch sử giá thật.
8. Ảnh truy cập công khai không có nghĩa có quyền dùng lại. Không dùng logo để suy ra Mall hay chính hãng.

## 3. Luật affiliate

1. Nút mua từ dán link phải dùng link do đơn vị phát hành cấp cho JayT. Không tự ghép mã, không âm thầm mở link gốc.
2. Thứ tự gợi ý theo lợi ích của khách, không theo hoa hồng.
3. Công bố rõ trên trang rằng JayT có thể nhận hoa hồng.
4. Không tự mua. Được bấm kiểm tối đa 3 link mỗi sàn mỗi đợt production, theo tới trang của sàn, không đặt hàng (Chủ tịch duyệt 02/11, vì link chết suốt nhiều đợt mà không ai biết). Ngoài kiểm link thì không tự bấm. TikTok Shop ghi last-click, cookie 14 ngày, cấm tự mua (19/10, cần xác nhận lại).
5. Tách ba loại số: quan sát, đối tác xác nhận, thực nhận. Không cộng lẫn.
6. Bật tạo deep link qua API cần Chủ tịch duyệt.
7. Chưa có giấy phép logo cụ thể cho Shopee, Lazada, TikTok: dùng tên chữ.
8. Seller được duyệt không phải Creator được duyệt. HTTP 200 hay link đã phát hành không chứng minh đúng biến thể, dùng được mã hay có hoa hồng.

## 4. Luật gọi đối tác và thư

1. Chỉ đọc. Gọi ghi, đăng ký chiến dịch, nộp form, gửi thư cần Chủ tịch duyệt.
2. Token chỉ ở biến User hoặc secret Worker, không in, không ghi vào file, log, chat, URL, ticket. Biến User không phải kho mã hóa. Token từng lộ thì không dùng khi chưa xác nhận đã thay.
3. Bị từ chối (401, 403) thì dừng, lưu phản hồi gốc đã khử bí mật, không đoán nguyên nhân, không đổi cách để lách. Hỏng tạm thời mới thử lại có giới hạn.
4. Không chạy `run-r24-coupon-job.cjs --publish`. Không thêm lịch thu song song với Worker.
5. Mọi thay đổi đụng API đối tác phải qua rà bảo mật.
6. Trước khi gửi thư, nộp đơn: tra các luồng đã có ở mục 7, trả lời đúng luồng cũ, không tạo trùng. Gửi được không phải đã đến, nộp được không phải được duyệt.
7. Thư có DKIM pass nhưng SPF fail chưa xác lập miền gửi: không nâng thành phê duyệt, cũng không kết luận là giả.

## 5. Thêm nguồn mới, đủ 6 bước

1. Có quyền: tách đủ năm loại ở mục 1, có bằng chứng.
2. Đọc điều khoản, ghi điều được và không được dùng.
3. Ghi trường dữ liệu, nghĩa, đồng hồ, giới hạn gọi.
4. Thu thử chỉ đọc, không đăng.
5. Cầu chì: thiếu dữ liệu thì ẩn. Chỉ giữ bản cũ khi còn hạn nguồn; hết hạn thì ẩn hoặc ghi tham khảo, không tự gia hạn.
6. Cố vấn rà, Chủ tịch duyệt lên.

## 6. Tài liệu gốc

Giữ: `JayT-Web-V2-Candidate-D22\review\WO-D22-AUTONOMOUS-DIRECT-AFFILIATE-AND-FRESH-MERCHANDISING\` (biên nhận thư, form), `docs\CEO_HANDOFF_DEAL_VOUCHER_REQUIREMENTS.md`, `04_DATA_PIPELINE\machine_pipeline\` mã R24, R26 để tham khảo, không phải lệnh chạy lại.

Không dùng làm chứng cứ: `05_DEAL_AND_AFFILIATE\accesstrade_campaign_registry.json` (28/08), `SHOPEE_AFFILIATE_PROGRAM_CAMPAIGNS_MATRIX.md` (24/08), `ACCESS_TRADE_SUPPORT_TICKET_DRAFT.md` (10/10, đã có các luồng mới hơn).

## 7. Luồng đang mở, không tạo trùng

| Luồng | Mã | Chờ gì | Lần cuối |
|---|---|---|---|
| Duyệt Shopee, Lazada và quyền API | Gmail "[JayT43.com] Nhờ hỗ trợ duyệt Shopee/Lazada…" | Lazada; Shopee đã có thư duyệt | 23/10 |
| Shopee cổng 128 | Gmail "thư báo đã duyệt Shopee nhưng cổng campaign 128…" | Thử giao diện cũ | 26/10 |
| Schema feed TikTok Shop | Gmail "xác nhận schema feed TikTok Shop Publisher v2" | KHÔNG hỏi lại, AT đã cảnh báo; đọc thư 21–22/10 | 23/10 |
| Quyền ảnh Tiki | Gmail "Xác nhận phạm vi sử dụng ảnh sản phẩm Tiki…" | Đã trả lời 23/10 | 23/10 |
| Lazada qua AccessTrade | Form 21/10 14:17 | Xét thủ công | 21/10 |
| LazAffiliate | Góp ý trong app | Chưa có biên nhận gửi | 21/10 |
| TikTok Creator | 2026101909120200010 | Chưa được phân công | 19/10 |

## 8. Việc mở

| Việc | Ai |
|---|---|
| Kiểm portal: Shopee giao diện cũ, Product Feeds, Lazada, TikTok | Cố vấn, chỉ đọc, cần đăng nhập portal |
| Thử datafeed Tiki từ file CSV của AT, so với đường giá R26 | Cố vấn, Codex |
| 403 `/v1/datafeeds`: đọc tài liệu API trước, không hỏi AT khi chưa đọc | Cố vấn |
| V2-28: giá thật, ưu tiên datafeed Tiki của AT | Codex |
| Dán link: mã theo tham số URL cho Shopee, Tiki (V2-38) | Codex, sau V2-28 |
