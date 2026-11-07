# DATA_A — KHẢO SÁT TOÀN DIỆN DỮ LIỆU TRANG CHI TIẾT & NGUỒN HỢP LỆ CHO WEB JAYT

- **Người lập:** ARGON — Giám đốc Sản phẩm & Dữ liệu
- **Ngày lập:** 07/11/2026
- **Căn cứ bắt buộc:** `QUY_CHUAN_NGUON_VA_AFFILIATE_JAYT43.md` (Chỉ thị 16 & Hiến chương THẬT – LỜI – NHANH), `THONG_KE_DU_LIEU_HIEN_CO.txt`, `feed-jobs.ps1`, log thực chạy `FEED_JOBS_log_cuoi.txt` và 4 tệp mẫu (`mau-Shopee.json`, `mau-TikTok_Shop.json`, `mau-Lazada.json`, `mau-Tiki.json`).

---

## 1. CHẨN ĐOÁN THẲNG THẮN HIỆN TRẠNG MẤT CÂN BẰNG SÀN

Dữ liệu catalog hiện tại (105 mục mẫu) và luồng `feed-jobs.ps1` đang **lệch nghiêm trọng ngược chiều hành vi mua sắm thật của khách Việt Nam**:

| Sàn / Thương hiệu | Số mục catalog | Có bằng chứng sàn (`marketplaceEvidence`) | Có bằng chứng giảm giá (`discountEvidence`) | Feed tự động 4 giờ (`feed-jobs.ps1`) | Chẩn đoán của ARGON |
|---|---:|---:|---:|---|---|
| **Shopee** | 24 | **0 (0%)** | **0 (0%)** | Chỉ có `coupon-shopee` (~5.000 mã); **0 deal sản phẩm** (`shopee-shop-items` đã dừng 02/11 vì chỉ có 33 shop, tốn D1, 0 món lên web) | **Đứt gãy nặng nhất.** Mẫu Shopee mất trắng giá (`null`), mất ảnh (`null`), không sao, không lượt bán. Sàn tạo doanh thu số 1 nhưng trang chi tiết rỗng nhất. |
| **TikTok Shop** | 5 | **0 (0%)** | **0 (0%)** | **Chưa nối vào `feed-jobs.ps1`** (dù API `tiktokshop_product_feeds` đã trả 200) | Chỉ có khoảng giá tĩnh (`priceMin`/`priceMax`), thiếu biến thể, không sao, không lượt bán, link chưa xuất bản hàng loạt. |
| **Lazada** | 11 | **8 (73%)** | **2 (18%)** | **Chưa có feed job** (dù `/v1/datafeeds` có Lazada, nhưng chiến dịch AT 143 còn chờ duyệt; LazAffiliate trực tiếp đã có tài khoản) | 8 mục có sao/đánh giá + ưu đãi ví là nhờ chụp snapshot tay (`SOURCE_OBSERVATION_NOT_LIVE`), đã cũ từ 21/10 (`historical: true`), không tự làm mới. |
| **Tiki** | 44 | **44 (100%)** | **43 (98%)** | `deal-tiki` (~170 deal xuất bản/1.000 dòng) + `price_check` 30 món qua API Tiki | **Độc chiếm hiển thị chất lượng cao** nhờ API `tiki.vn/api/v2/products` mở công khai + giấy phép ảnh Tiki từ AT. Nhưng thị phần mua sắm thực tế của Tiki nhỏ hơn Shopee/TikTok nhiều lần. |
| **CellphoneS** | *(Ngoài 105 mục gốc, nằm ở bảng deal D1)* | Chưa có sao/bán | Có giá giảm từ feed | `deal-cellphones` (~330–543 deal/lượt, quét cuốn chiếu 20 trang/lượt; thỉnh thoảng bị `HELD` do `DEAL_SELECTED_ROWS_BELOW_HALF`) | Có deal điện máy/công nghệ thật nhưng thiếu thông số sâu, thiếu đánh giá và hay bị vấp ngưỡng lọc 50% khi sang vùng trang ít giảm giá. |
| **TGDD / Điện Máy Xanh** | 4 (3 + 1) | **0** | **0** | Không có | Chưa xác nhận chiến dịch affiliate đang duyệt tạo hoa hồng; dữ liệu hoàn toàn tĩnh. |
| **Anker / Ugreen / Baseus / Điện Quang** | 17 (9+2+0+6) | **0** | **0** | Không có feed riêng | Đang đứng tên thương hiệu rời nhưng thực chất khách mua trên **Gian hàng Mall tại Shopee / Lazada / TikTok / Tiki / CellphoneS**. Để rời làm web gãy link affiliate và mất chứng cứ sàn. |
| **Quán / Địa điểm & NXB (Highlands, TCH, Kim Đồng)** | 0 trên catalog chính | **0** | **0** | Không có (dù đã nằm trong 11 chiến dịch duyệt trên AT) | Bỏ phí nguồn voucher F&B và sách chính hãng Kim Đồng có tỷ lệ chuyển đổi nhanh. |

---

## 2. KHUNG TRƯỜNG DỮ LIỆU CHUẨN CHO TRANG CHI TIẾT (THEO 4 LOẠI HÌNH)

Để một Trang Chi Tiết (PDP) thuyết phục khách bấm mua qua link affiliate JayT mà **không vi phạm luật cấm bịa dữ liệu**, mỗi loại hình cần bộ trường sau:

| Nhóm trường | 1. Sản phẩm (Điện tử, Phụ kiện, Gia dụng...) | 2. Mã giảm giá (Coupon / Voucher) | 3. Quán / Địa điểm (Highlands, TCH...) | 4. Sách (Tiki, Kim Đồng, Nhà sách Mall) |
|---|---|---|---|---|
| **Định danh & Affiliate (BẮT BUỘC)** | `id`, `name`, `platform`, `category`, `variant` (model/màu/công suất/phích cắm), `sourceUrl`, `goPath` (`aff_link` bọc mã JayT) | `couponId`, `code` (hoặc loại lưu banner), `platform`, `scope` (toàn sàn/ngành/shop/link), `affUrl` / `goPath` | `id`, `brandName`, `offerTitle`, `branchScope` (toàn quốc / danh sách tỉnh), `sourceUrl`, `goPath` (`aff_link`) | `id`, `title`, `platform`, `editionVariant` (bìa mềm/cứng, tái bản, combo), `sourceUrl`, `goPath` (`aff_link`) |
| **Hình ảnh & Pháp lý thương hiệu** | `image` (ảnh SKU chuẩn), `gallery` (2–4 ảnh phụ nếu có), `imageAlt`, tên chữ sàn (chưa dùng logo khi thiếu phép) | Tên chữ sàn/ngân hàng/đối tác, icon loại ưu đãi do JayT tự vẽ (không chép ảnh banner bản quyền khi chưa xin phép) | Ảnh ly/combo từ campaign kit chính thức của AccessTrade (nếu cấp phép) hoặc thẻ đồ họa chữ chuẩn JayT | Ảnh bìa sách đúng ấn bản (`spid`/SKU), `imageAlt` ghi rõ tên sách + tác giả |
| **Giá & Bằng chứng giảm giá** | `observedPrice` (giá bán), `listingPrice` (giá gốc cùng phiên), `priceMin`–`priceMax`, `discountEvidence`, `observedAt` | `discountValue` (% hoặc VNĐ), `maxCapVnd` (giảm tối đa), `minSpendVnd` (đơn tối thiểu), `observedAt` | Giá combo / mệnh giá voucher / mức giảm (`discountValue`, `minSpendVnd`), `observedAt` | `observedPrice` (giá bán), `listingPrice` (giá bìa in trên sách / giá niêm yết sàn), `discountEvidence`, `observedAt` |
| **Lịch sử biến động** | `priceHistory[]` (chuỗi `observedAt` + `price` cùng đúng SKU/biến thể, tối thiểu ≥ 2 mốc thật mới vẽ đồ thị) | Trạng thái kiểm gần nhất (`lastVerifiedAt`), lịch sử lần phát hành mã | Lịch sử các đợt tung deal/mua 1 tặng 1 của chuỗi | `priceHistory[]` theo đúng `spid`/nhà bán (sách hay đổi mức chiết khấu 15%–45% theo đợt sale) |
| **Bằng chứng xã hội / Sàn** | `rating.value` (điểm sao), `rating.count` / `reviewCount`, `productSold` (đã bán) kèm `scope` (toàn sản phẩm hay biến thể) | `quotaRemaining` / `% đã dùng` (nếu API trả), lượt báo dùng được/hết từ cộng đồng JayT (`coupon-feedback`) | Số cửa hàng áp dụng, lượt dùng ưu đãi (nếu campaign cung cấp) | `rating.value`, `reviewCount`, `productSold` (số bản đã bán trên sàn) |
| **Thông số & Mô tả chuyên biệt** | Bảng thông số kỹ thuật (`specs`: công suất, cổng, chuẩn sạc, kích thước, model), tóm tắt mô tả, `editorialGuide` | Điều kiện áp dụng chi tiết: ngành hàng loại trừ, thiết bị (App/Web), khung giờ hiệu lực (`startAt` – `endAt`), đối tượng (khách mới/cũ) | Thể lệ đổi mã tại quầy hay đặt qua link/app, khung giờ áp dụng, ngày lễ loại trừ, danh sách tỉnh/quận áp dụng | **Tác giả, Dịch giả, NXB, Nhà phát hành, Năm XB, Số trang, Kích thước, Loại bìa, ISBN/SKU**, tóm tắt nội dung, `editorialGuide` |
| **Người bán, Ví/Thẻ & Hậu mãi** | `sellerName`, `officialBadge` (Shopee Mall / LazMall / Tiki Trading / TikTok Mall), `walletOffers`, `couponsByUrl`, vận chuyển, bảo hành/đổi trả | Loại thanh toán bắt buộc (ShopeePay, ZaloPay, thẻ tín dụng ngân hàng X...), số lượt/tài khoản | Phương thức thanh toán tại quán hoặc mua e-voucher trước | `sellerName` (Tiki Trading / NXB Kim Đồng Official / Fahasa...), màng co/bookmark tặng kèm (nếu mô tả ghi rõ), chính sách đổi sách lỗi in |

---

## 3. MA TRẬN KHẢO SÁT CHI TIẾT TỪNG SÀN & THƯƠNG HIỆU

### 3.1. SHOPEE (Ưu tiên doanh thu số 1 — Cần giải cứu gấp nhất)
- **Đã có hiện tại:**
  - *Mã giảm giá:* Rất mạnh (~5.000 mã hoạt động từ `coupon-shopee` qua AccessTrade `/v1/offers_informations/coupon`, có điều kiện, hạn dùng, link bọc).
  - *Sản phẩm & Sách:* 24 mục trong catalog tĩnh nhưng **trống rỗng** (`observedPrice: null`, `image: null`, không sao, không lượt bán, không lịch sử giá, không thông số). Job `shopee-shop-items` cũ đã tắt ngày 02/11 vì chỉ quét 33 shop lẻ không khớp nhu cầu web.
- **Còn thiếu:** Giá hiện tại, giá niêm yết, ảnh hợp lệ, điểm sao, lượt đánh giá, đã bán, tên shop/Mall, thông số, mô tả, lịch sử giá, mã gắn trực tiếp vào từng sản phẩm.
- **Nguồn hợp lệ để lấy & Đánh giá:**
  1. **AccessTrade Datafeed Shopee (`/v1/datafeeds?domain=shopee.vn`) + Product Feeds (`pub2.accesstrade.vn/tool/product-feeds`):**
     - *Lấy được:* Tên, giá bán (`discount`), giá niêm yết (`price`), URL gốc, `aff_link` (hoặc bọc qua Smartlink 128 đã duyệt), ảnh URL, danh mục, mô tả ngắn, tên/mã shop (tùy feed).
     - *Độ tin cậy:* Khá (cập nhật theo đợt đồng bộ AT, độ trễ vài giờ). *Rủi ro pháp lý:* Thấp (kênh publisher chính thức; lưu ý quyền ảnh phải kiểm điều khoản AT/Shopee, dùng URL ảnh CDN gốc hoặc chỉ hiện khi AT cấp trong feed thương mại). *Chi phí:* Rẻ nếu lọc theo danh mục/từ khóa thay vì quét mù từng shop như `shopee-shop-items` cũ.
  2. **AccessTrade Coupon-by-URL API (`/v1/offers_informations/coupon?URL=<encoded_shopee_url>`):**
     - *Lấy được:* Danh sách mã giảm giá gợi ý áp được cho đúng link sản phẩm Shopee đó (thư AT 23/10 xác nhận).
     - *Độ tin cậy:* Cao cho tầng gợi ý mã (cần ghi rõ `"Mã gợi ý theo link, chưa xác minh biến thể"`). *Rủi ro:* Thấp. *Chi phí:* 1 request/sản phẩm hot (chỉ gọi cho top sản phẩm trang chi tiết).
  3. **Shopee Affiliate trực tiếp (`tritran7` — CSV Product Offer / CustomLink trên Portal):**
     - *Lấy được:* Hoa hồng Xtra cao hơn qua AT, file CSV Top sản phẩm bán chạy của Shopee Affiliate Portal thường có **lượt bán/tháng, điểm sao shop/sản phẩm, tên shop Mall, giá, link rút gọn**. (Lưu ý: OpenAPI trực tiếp chưa có do email xin bị bounce).
     - *Độ tin cậy:* Rất cao. *Rủi ro:* Thấp (file chính thức sàn xuất cho Affiliate). *Chi phí:* 0đ API, cần bán tự động tải CSV định kỳ 1–2 lần/tuần đưa vào thư mục nạp của máy chủ cho đến khi mở được OpenAPI.
  4. **Cào trực tiếp trang web/API ẩn `shopee.vn/api/v4/item/get`:**
     - **KHÔNG LẤY ĐƯỢC HỢP LỆ.** Shopee chặn gắt bằng anti-bot/fingerprinting/đăng nhập bắt buộc; cố lách sẽ vi phạm điều khoản sàn, khóa tài khoản Affiliate `tritran7` và vi phạm Quy chuẩn JayT43 mục 4.3.
- **Trường KHÔNG LẤY ĐƯỢC tự động & Cách thay thế trên UI:**
  - *Điểm sao, lượt đánh giá, lượt bán (nếu sản phẩm chỉ đi từ AT Datafeed mà không nằm trong CSV Shopee Affiliate), phí ship theo địa chỉ khách, tồn kho biến thể thời gian thực, ưu đãi SPayLater cá nhân hóa:* **KHÔNG LẤY ĐƯỢC.**
  - *Thay thế trên UI:* **Ẩn hoàn toàn khối sao/đã bán** (tuyệt đối không hiện `0 sao` hay `0 đã bán`), thay bằng huy hiệu **"Đã đối chiếu mã giảm giá áp dụng cho link này (X mã)"** + **Biểu đồ lịch sử giá từ các phiên feed AT lưu trong D1** + nút **"Xem phân loại, đánh giá & phí ship thực tế trên Shopee"** (bọc `aff_link`).

### 3.2. TIKTOK SHOP (Ưu tiên số 2 — Sẵn API nhưng đang bỏ không)
- **Đã có hiện tại:**
  - Chiến dịch TikTok Shop CPS (`748` / UID `6648523843406889655`) đã duyệt **Tạo link ngay**. API `tiktokshop_product_feeds` đã gọi trả HTTP 200 (có giá, tên shop, **lượt đã bán**, `commission.rate`).
  - Nhưng trên web mới có 5 mục tĩnh (`mau-TikTok_Shop.json`: chỉ có `priceMin`/`priceMax` = 49.000đ, không sao, không lượt bán, chưa lên lịch 4 giờ).
- **Còn thiếu:** Đưa `tiktokshop_product_feeds` vào `feed-jobs.ps1`; thiếu điểm sao chi tiết từng biến thể, thông số kỹ thuật sâu, lịch sử giá, voucher live/video.
- **Nguồn hợp lệ để lấy & Đánh giá:**
  1. **AccessTrade `tiktokshop_product_feeds` API + Link Generator API:**
     - *Lấy được:* Tên sản phẩm, giá bán / khoảng giá, ảnh sản phẩm trong feed, tên shop, **số lượng đã bán (`sold`)**, danh mục, link affiliate chính thức.
     - *Độ tin cậy:* Cao (nguồn chính thức duy nhất hiện chạy ổn định). *Rủi ro:* Thấp, **NHƯNG TUYỆT ĐỐI KHÔNG GỬI TICKET/EMAIL HỎI LẠI AT VỀ TIKTOK SHOP CPS** (cảnh báo ngưng hỗ trợ ngày 23/10). Đọc kỹ phản hồi JSON sẵn có từ thư 21–22/10. *Chi phí:* Thấp (gọi theo trang mỗi 4–8 giờ).
  2. **TikTok Creator / Affiliate Studio trực tiếp:**
     - Ticket `2026101909120200010` chưa phân công, chưa có OpenAPI. Chưa dùng tự động được.
- **Trường KHÔNG LẤY ĐƯỢC & Cách thay thế:**
  - *Voucher tung riêng trên phiên Livestream / Video ngắn, giá trợ giá tài khoản mới TikTok, bảng thông số kỹ thuật bóc tách sâu, phí ship:* **KHÔNG LẤY ĐƯỢC.**
  - *Thay thế:* Hiển thị rõ `priceScope: "Giá từ Product Feed đối tác (chưa gồm voucher phiên Live/App)"`, hiển thị **Lượt đã bán + Tên Shop** từ feed, ẩn điểm sao nếu JSON feed không trả trường `rating`, và tự gom lịch sử giá vào D1 sau mỗi chu kỳ 4 giờ.

### 3.3. LAZADA (Ưu tiên số 3 — Cửa ngõ thương hiệu Mall điện tử/phụ kiện)
- **Đã có hiện tại:**
  - 11 mục catalog, 8 mục có `marketplaceEvidence` (sao, lượt đánh giá) và `sourceWalletOffers` rất đẹp (như `mau-Lazada.json` Ugreen 20W), nhưng toàn bộ là **snapshot tĩnh ngày 21/10**, không tự động.
  - Quyền kênh: Datafeed Lazada trên AT trả 200 (mục 00), **NHƯNG** cổng chiến dịch Lazada AT (143) ngày 31/10 vẫn ghi `"Chờ duyệt hồ sơ"`. Ngược lại, **LazAffiliate trực tiếp (Member `262501305`)** đã hoạt động và phát hành được link riêng!
- **Còn thiếu:** Luồng cập nhật giá/deal tự động, xác nhận kênh bọc link nào trả hoa hồng thật hôm nay (AT 143 hay LazAffiliate `262501305`), lượt bán, thông số chuẩn hóa cho danh mục lớn.
- **Nguồn hợp lệ để lấy & Đánh giá:**
  1. **AccessTrade Datafeed Lazada (`/v1/datafeeds?domain=lazada.vn`):**
     - *Lấy được:* Giá niêm yết, giá giảm, tên, ảnh, mô tả ngắn, danh mục, URL. *Rủi ro CỰC QUAN TRỌNG:* Nếu campaign 143 trên AT chưa chuyển sang *Approved*, dùng `aff_link` của AT sẽ **mất trắng hoa hồng**! Phải kiểm tra cổng AT trước; nếu 143 chưa duyệt thì chỉ được xuất bản các món đã có link bọc từ **LazAffiliate trực tiếp (`262501305`)** hoặc chờ AT duyệt 143.
  2. **LazAffiliate Portal (Product Feed CSV / OpenAPI nếu cấp key):**
     - *Lấy được:* Giá promo, tỷ lệ hoa hồng, tên gian hàng LazMall, đánh giá, link tracking trực tiếp `s.lazada.vn/...`. *Độ tin cậy:* Cao. *Chi phí:* Thấp.
  3. **Trang công khai Lazada:** Chặn CAPTCHA trượt (`punish?x5secdata=...`) rất gắt -> **KHÔNG LẤY TỰ ĐỘNG ĐƯỢC** (luật cấm vượt CAPTCHA).
- **Trường KHÔNG LẤY ĐƯỢC & Cách thay thế:**
  - *Tồn kho, ưu đãi ví/voucher thu thập tự động hàng giờ từ PDP Lazada (bị chặn CAPTCHA), lượt bán từng biến thể:* **KHÔNG LẤY ĐƯỢC tự động.**
  - *Thay thế:* Không gia hạn `sourceWalletOffers` cũ khi đã qua `reviewUntil` (chuyển sang ẩn khối ưu đãi ví đã hết hạn thay vì để thông tin cũ gây hiểu lầm); chỉ hiện giá & giảm giá từ Datafeed hợp lệ + lịch sử giá D1.

### 3.4. TIKI (Đang tốt nhất — Giữ làm chuẩn đối chiếu & mở rộng Sách/Trading)
- **Đã có hiện tại:**
  - `deal-tiki` chạy 4 giờ/lần (~170 deal xuất bản), có `price_check` gọi `https://tiki.vn/api/v2/products/<id>?spid=<spid>` kiểm 30 món/lượt.
  - Có file CSV toàn sàn `http://datafeed.accesstrade.me/tiki.vn.csv` (45.106 SKU, 11.833 SKU giảm ≥20%), Coupon API (91 mã), Coupon-by-URL API, và **thư AT 23/10 cho phép toàn quyền dùng ảnh Tiki đúng món**.
- **Còn thiếu trên web hiện tại:** Dù API Tiki trả về **bảng thông số (`specifications`), mô tả (`short_description`/`description`), tên nhà bán (`current_seller.name` — Tiki Trading), tác giả/NXB/số trang (với sách), huy hiệu chính hãng (`badges_new`), bộ ảnh phụ (`images`)**, nhưng pipeline hiện tại mới rút lấy giá, sao, lượt đánh giá, lượt bán mà **chưa nạp thông số, mô tả, nhà bán vào catalog trang chi tiết!**
- **Nguồn hợp lệ & Đánh giá:**
  - Kết hợp **AT CSV/Datafeed Tiki** (lọc tập ứng viên giảm sâu) + **Tiki Public Product API v2** (chỉ gọi có giới hạn tốc độ, ví dụ 50–80 món/chu kỳ 4 giờ, để làm giàu `specs`, `seller`, `rating`, `sold`, `author/publisher`) + **AT Coupon API**.
  - *Độ tin cậy:* Rất cao (99%, khớp thời gian thực theo `spid`). *Rủi ro:* Thấp (đã có thư xác nhận ảnh + campaign active). *Chi phí:* Rất thấp.
- **Trường KHÔNG LẤY ĐƯỢC:** Ưu đãi thẻ/ví bước thanh toán cá nhân hóa của khách trên app Tiki -> Ghi `"Kiểm tra ưu đãi thanh toán thẻ/ví tại bước giỏ hàng Tiki"`.

### 3.5. CELLPHONES (Chuyên gia Công nghệ / Điện thoại / Phụ kiện chính hãng)
- **Đã có hiện tại:** `deal-cellphones` chạy 4 giờ/lần (cuốn chiếu 20 trang/210 trang), xuất bản ~330–543 deal/lượt, có giá gốc, giá giảm, tên, URL, `aff_link` AT.
- **Còn thiếu:** Điểm sao, lượt đánh giá, lượt bán, bảng thông số kỹ thuật chi tiết, ưu đãi thu cũ đổi mới / thẻ ngân hàng, tình trạng còn hàng theo chi nhánh; lỗi `DEAL_SELECTED_ROWS_BELOW_HALF` làm job thỉnh thoảng bị `HELD` (như 15:45 và 19:45 ngày 06/11).
- **Nguồn hợp lệ & Đánh giá:**
  1. **AccessTrade Datafeed `cellphones.com.vn`:** Nguồn chính cho giá bán, giá niêm yết, tên, danh mục, `aff_link`, mô tả ngắn (`desc` nếu có trong feed). *Độ tin cậy:* Cao về link & giá niêm yết hệ thống.
  2. **Trích xuất thông số có cấu trúc từ chính Tên & Mô tả feed (`name` + `desc`):** Với đồ công nghệ (VD: *"Củ sạc Anker 30W Nano 3 A2147"*, *"iPhone 16 Pro Max 256GB Chính hãng VN/A"*), parser deterministic của Codex có thể tách chính xác Dung lượng, RAM/ROM, Công suất (W), Chuẩn kết nối, Mã model mà **không cần bịa đặt hay cào web**.
  3. **Kiểm tra quyền ảnh CellphoneS:** Chưa có thư riêng như Tiki -> Cần hỏi xác nhận hoặc chỉ dùng khi điều khoản campaign CellphoneS trên AT cho phép publisher hiển thị ảnh feed; nếu chưa rõ thì ưu tiên kiểm tra điều khoản campaign trên cổng AT ngay.
- **Trường KHÔNG LẤY ĐƯỢC:** Lượt bán nội bộ (CellphoneS không công bố lượt bán kiểu sàn TMĐT), tồn kho từng cửa hàng, giá Smember theo hạng cá nhân -> **Ghi rõ `NOT_APPLICABLE` (Hệ thống bán lẻ không công bố lượt bán)** và ẩn mục lượt bán thay vì coi là lỗi thiếu dữ liệu!

### 3.6. THƯƠNG HIỆU RỜI (Anker, Ugreen, Baseus, Điện Quang, Samsung Student, TGDD/ĐMX)
- **Vấn đề cốt lõi:** Trong `THONG_KE_DU_LIEU_HIEN_CO.txt`, Anker (9), Điện Quang (6), TGDD (3), Ugreen (2), ĐMX (1) đang có **0 bằng chứng sàn, 0 bằng chứng giảm giá**, và phần lớn website hãng riêng **không có chương trình affiliate trực tiếp với JayT** (trừ Samsung Student có trong danh sách AT duyệt). Nếu dẫn khách ra web hãng không có affiliate = **vi phạm Chỉ thị 16 (0đ hoa hồng)!**
- **Chiến lược nguồn hợp lệ của ARGON:**
  - **Chuyển mô hình "Thương hiệu" thành "Thực thể Sản phẩm Đa Sàn" (`Canonical Brand SKU -> Multi-Platform Offers`):** Một củ sạc Anker/Ugreen/Baseus hay ổ cắm Điện Quang phải gom các thẻ bán hàng chính hãng từ **Shopee Mall (Anker/Ugreen Official) + LazMall + Tiki Trading + CellphoneS + TikTok Shop Mall**!
  - Khi đó: **Thông số gốc (Specs)** lấy từ dữ liệu chuẩn nhà sản xuất/Tiki API/biên tập kiểm chứng 1 lần dùng chung cho cả 4–5 sàn; còn **Giá + Sao + Link mua** trỏ 100% về các gian hàng Mall có hoa hồng affiliate của JayT!
  - **Với TGDD / Điện Máy Xanh:** Kiểm tra trên cổng AT xem có chiến dịch active không; nếu **không có affiliate active**, chuyển trạng thái `HELD` / ẩn nút mua trực tiếp sang TGDD và điều hướng khách sang gian hàng chính hãng tương đương tại CellphoneS / Shopee Mall / Tiki Trading / LazMall (nơi JayT có hoa hồng hợp pháp).
  - **Với Samsung Student:** Đã duyệt trên AT -> Kiểm tra feed/coupon trên cổng AT để mở chuyên mục ưu đãi sinh viên chính hãng.

### 3.7. QUÁN / ĐỊA ĐIỂM F&B & DỊCH VỤ (Highlands Coffee, The Coffee House, Vexere) & SÁCH (NXB Kim Đồng)
- **Hiện trạng:** Cả 4 tên (**Highlands, The Coffee House, Kim Đồng, Vexere**) đều đã nằm trong danh sách chiến dịch được duyệt trên AccessTrade (mục 1 `QUY_CHUAN`), nhưng trên web đang bằng 0!
- **Nguồn hợp lệ để lấy:**
  - **Highlands & The Coffee House (Loại Quán/Địa điểm):** Lấy từ **AccessTrade Offers / Coupon API & Campaign Landing Pages** (ví dụ: e-voucher Mua 2 tính tiền 1, giảm 30K đơn từ 99K, combo trà/cà phê). Trường dữ liệu gồm: tên ưu đãi, mức giảm, hạn dùng, khung giờ, điều kiện tại quầy/đặt đơn, danh sách khu vực không áp dụng (sân bay, VinWonders...), link nhận mã bọc affiliate AT (`aff_link`). *Không cần và không thể lấy tồn kho ly nước theo quán.*
  - **NXB Kim Đồng & Sách đa sàn (Loại Sách):** Kết hợp **(1) Chiến dịch web Kim Đồng qua AT** (nếu có datafeed/coupon trên AT) + **(2) Gian hàng NXB Kim Đồng Official / Fahasa / Tiki Trading trên Tiki (`tiki.vn.csv` có tới >20.000 SKU sách!), Shopee, TikTok Shop**. Thông số sách (tác giả, NXB, số trang, bìa) lấy từ Tiki API v2 làm từ điển chuẩn (`Book Metadata Registry`) khi trùng ISBN/tên + ấn bản, hiển thị rõ nguồn thông số!

---

## 4. BẢNG TỔNG KẾT QUY TẮC XỬ LÝ TRƯỜNG "KHÔNG LẤY ĐƯỢC" (CHỐNG BỊA DỮ LIỆU 100%)

Theo Luật dữ liệu mục 2 (`QUY_CHUAN_NGUON_VA_AFFILIATE_JAYT43.md`), Codex bắt buộc lập trình giao diện trang chi tiết theo bảng fallback trung thực này:

| Trường dữ liệu | Khi nào đánh dấu `MISSING` / `NOT_APPLICABLE` | Tuyệt đối CẤM | Hiển thị thay thế trên Trang Chi Tiết JayT |
|---|---|---|---|
| **Điểm sao & Lượt đánh giá** | Sàn không trả trong feed (Shopee AT, CellphoneS) | Cấm ghi `5.0 ★`, cấm ghi `0 đánh giá`, cấm lấy sao của Tiki gắn vào thẻ Shopee | **Ẩn dòng sao của thẻ sàn đó.** Hiện nhãn: *"Xem đánh giá thực tế trực tiếp trên [Tên Sàn]"* |
| **Lượt đã bán (`productSold`)** | Nhà bán lẻ không công bố (CellphoneS, Kim Đồng web) hoặc feed thiếu | Cấm ghi `Đã bán 0` hoặc tự ước lượng | Với chuỗi bán lẻ: `status = NOT_APPLICABLE` -> Ẩn hoàn toàn. Với sàn TMĐT thiếu số: ẩn ô "Đã bán". |
| **Giá niêm yết / % Giảm giá** | Feed chỉ có 1 mức giá hoặc `listingPrice <= salePrice` | Cấm tự cộng thêm % tạo giá gạch ngang giả | Chỉ hiện **Giá ghi nhận (`observedPrice`)** + giờ quan sát (`observedAt`), ẩn nhãn `-%`. |
| **Lịch sử giá & Nhãn "Giá thấp nhất"** | Có `< 2` điểm giá thực khác thời điểm của đúng SKU/biến thể trong D1 | Cấm vẽ đường ngang giả hoặc gắn nhãn *"Rẻ nhất lịch sử"* | Hiện hộp: *"JayT bắt đầu theo dõi giá món này từ [ngày] — Mốc ghi nhận hiện tại: [Giá]"*. Đủ ≥ 2 mốc biến động mới bật biểu đồ. |
| **Tồn kho & Đồng hồ đếm ngược** | Feed không trả số lượng tồn SKU hoặc giờ kết thúc Flash Sale chính xác | Cấm chạy đồng hồ đếm ngược giả reset mỗi ngày; cấm ghi `"Sắp cháy hàng"` | Ẩn đồng hồ. Ghi rõ: *"Tình trạng còn hàng phụ thuộc phân loại bạn chọn trên sàn"*. |
| **Phí vận chuyển & Ưu đãi ví cá nhân** | Phụ thuộc địa chỉ nhận hàng và hạng tài khoản người mua | Cấm cộng trừ sẵn phí ship/voucher cá nhân vào "Giá cuối" | Tách riêng **"Giá niêm yết trên feed"** và hộp **"Mã gợi ý có thể áp thêm"** (ghi rõ điều kiện đơn tối thiểu). |
| **Logo Sàn / Đối tác** | Chưa có giấy phép logo bằng văn bản (Shopee, Lazada, TikTok) | Cấm nhúng file SVG/PNG logo thương hiệu đăng ký | Dùng **Badge chữ chuẩn hóa** (`Shopee`, `TikTok Shop`, `Lazada`, `Tiki`, `CellphoneS`) với bảng màu trung tính của JayT. |
