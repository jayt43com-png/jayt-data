# ĐÃ CHỐT THIẾT KẾ JAYT (nguyên văn Chủ tịch, không được diễn giải lại)
Mọi việc thiết kế, mọi job Argon, mọi tin nhắn cho chat thiết kế PHẢI đính kèm file này và ghi mỗi thay đổi liên quan tới chốt nào. Muốn đổi một chốt: hỏi Chủ tịch, cho xem ảnh so cạnh web thật. Không được tự suy ra "ý Chủ tịch là...".

## MÀU
- C1 (06/11, màu Apple): "nâng cấp theo màu sắc trước đó của Apple và cũng cốt lõi vẫn như màu sắc bản mới nhất". 
- C2 (06/11, màu thương hiệu): "màu thương hiệu không phải màu vàng cũng được, tôi muốn màu xanh rêu nếu được" rồi "chốt rêu". Hiểu đúng: rêu là MÀU THƯƠNG HIỆU (nhấn, logo, điểm riêng), KHÔNG thay nền Apple. (Chỗ nào rêu xuất hiện trên nền Apple: Argon đang đề xuất ở apple-thich-nghi, Chủ tịch xem rồi duyệt.)
- C3 (08/11): "thiết kế hiện tại trên web chúng ta vẫn là apple tôi rất ưng", "ban đầu là tôi chọn màu apple", "chỉ là biến đổi sao để phù hợp với ngành nghề web jayt kinh doanh và tâm lý người vào". => GIỮ tông sáng Apple của web thật jayt43.com (nền trắng/xám nhạt, thẻ #F5F5F7, nút đen, xanh link kiểu Apple). Chỉ biến đổi NHẸ theo ngành và tâm lý khách. Không đổi nền, nút chính, logo.
- C4 (08/11): phương án "mái hiên rừng sâu / ngà-be" của Argon: "xấu và rất xấu", "khó chịu cho tông màu sáng". Đã BÁC.
- C5: "tuyệt đối không làm AI quá đà", "tất cả đều phải thật nhất có thể" (cấm sparkle ngoài logo, gradient bóng, kính mờ, bóng đổ, emoji).

## LOGO
- L1 (06/11): "vẫn giữ logo này không được đổi, chỉ đổi màu nếu muốn và làm đẹp hơn thôi" (ký hiệu JT, Logo_JT_Monogram_Gold.svg).
- L2 (08/11): lockup trên bảng OPC và web thật (ký hiệu JT + chữ JayT serif + sao champagne + vạch đứng + "Đà Nẵng" + "Mỗi ngày chọn đáng tiền"): "tôi vẫn thấy như này là đẹp". Chọn V1 (LOGO_BIEN_TAU\V1_sang_ngà.svg). Các bản Opus vẽ lại: "vẫn rất xấu", đã BÁC.

## QUY TRÌNH
- Q1: Argon CHỈ phân tích, đề xuất, chấm; Claude chat thiết kế làm; Codex không làm giao diện.
- Q2: không đưa production khi chưa có chữ "chốt" của Chủ tịch trong chat cho đúng bản đó.
- Q3: tự xem ảnh đủ khổ, sáng tối, TRƯỚC khi gửi Chủ tịch; mọi đổi màu/logo lớn gửi ảnh SO CẠNH web thật trước khi đi tiếp.
- Q4: khách chính sinh viên và dân văn phòng Đà Nẵng (CHAN_DUNG_KHACH_JAYT.md).
- Q5: điểm Argon KHÔNG thắng lời Chủ tịch. Gặp mâu thuẫn giữa điểm Argon và chốt ở trên thì theo chốt.
- C6 (08/11): 'chốt màu argon đưa đi, chạy làm đi' = áp NGUYÊN Hướng 2 'Apple chủ đề đa sắc tiết chế' trong jobs\apple-toan-dien-20261108T1000\TD_C.md (rêu thương hiệu, xanh lá tiết kiệm, xanh ngọc vé mã/sách, champagne Đà Nẵng/sao, tím phim, dải 11.11 #1D1D1F + vàng kim #F5C451). Nền/thẻ/nút Apple giữ nguyên.
- C7 (08/11): KHÔNG được bỏ khối nào có trên web thật (phim, rạp, sự kiện, cà phê...) khi Chủ tịch chưa nói bỏ; thiếu dữ liệu thì dùng dữ liệu hiện có của web thật.

- Q6: cổng máy v2\qa\kiem-chot.cjs (so khối với web thật, quét nền rừng/ngà). Bản nào không ĐẠT thì không gửi Chủ tịch, không cho Argon chấm.

- C8 (08/11): LỘ TRÌNH ĐƯA LÊN: (1) bản XEM THỬ pages.dev như các link 78a6ce67/02ba1a97/01e388e5; (2) Chủ tịch xem, chỉnh cuối cùng; (3) sau đó đưa lên jayt43.com chính thức TOÀN DIỆN: bản D4 hoặc nâng cấp D5 (Chủ tịch chọn lúc đó), chỉ khi có chữ 'chốt' trong chat. Trước production: nút mua phải đi qua /go (D4 hiện href=#), đủ khối Chủ tịch muốn giữ, cổng đường mua do-duong-mua.cjs PASS.

- C9 (09/11): CHỦ TỊCH CHO PHÉP đọc cổng đối tác (AccessTrade, LazAffiliate) để nạp dữ liệu thật (chỉ đọc; tiền/tài khoản vẫn hỏi). Mốc production KHÔNG ép giờ: chọn mốc sau khi bản xem thử ĐẠT. Cho Flash cập nhật chi tiết bảng OPC (cc-state). 'bỏ x1,5' là Chủ tịch nói nhầm, bỏ qua.

- Q7 (09/11): khi bị bộ phân loại chặn, Tổng Điều Hành dùng chế độ thủ công để Chủ tịch bấm thẻ duyệt rồi trở về auto; KHÔNG bắt Chủ tịch tự chạy tay. Lần nào đưa Chủ tịch vào thế tự làm tay (trừ nhập khóa/mật khẩu): Tổng Điều Hành viết đơn nhận lỗi.

- Q8 (09/11, CHỈ THỊ CỦA CHỦ TỊCH, BỰC): mọi việc cần Chủ tịch làm: Tổng Điều Hành tự làm HẾT các bước (điền tên, chọn quyền, mở trang, điền form), chỉ chừa BƯỚC CUỐI là việc tôi không được làm (tạo/sao chép/nhập khóa, mật khẩu, đăng nhập). Không để Chủ tịch làm bước đầu hay giữa. Không hỏi lại, không giải thích dài.

- Q9 (09/11, CHỈ THỊ CHỦ TỊCH): dùng HẾT hạn mức Codex mọi tài khoản còn lại, chạy song song nhiều tài khoản; cạn hết thì báo ngay Chủ tịch cấp tiếp (ông còn nhiều lượt reset). Không dè dặt, không để việc nằm chờ khi còn tài khoản.

- Q10 (09/11, CHỈ THỊ CHỦ TỊCH, BỰC): MỤC TIÊU LÀ 100%, không phải 85/86 điểm. Giao diện và mọi yếu tố của JayT phải HẤP DẪN NGANG HOẶC HƠN TikTok Shop, Shopee, Lazada ở từng chiều (voucher ngay trên thẻ, deal sâu thật, nhiều lựa chọn, tương tác, cảm giác sống) rồi mới xin chốt. 85 điểm Argon chỉ là cổng tối thiểu, không phải đích. Mỗi vòng Argon phải ghi KHOẢNG CÁCH TỚI 100 và 10 việc kế tiếp.

- Q11 (09/11, CHỈ THỊ CHỦ TỊCH): 'web jayt43 phải tự động, làm một lần là tự động hết, xây cái móng phải như vậy'. LUẬT GỐC: xem MONG_TU_DONG.md. Mọi việc mới phải đạt DoD tự động (dữ liệu do máy sinh, chạy không cần máy, giao diện chỉ đọc snapshot, có cổng và quay lui) mới được gọi là xong; mọi mục BACKLOG có dòng 'Tự động:'.
