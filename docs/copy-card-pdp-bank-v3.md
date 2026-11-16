# Kho chữ thẻ deal v3 và PDP v3 (15/11)

Tệp: `data/copy/card-pdp-bank-v3.json`. Đường dẫn tuyệt đối:
`C:\Users\tritr\.codex\visualizations\2026\10\24\01a16e2d-6b21-7b51-b9f3-f39bbdfcfa10\claude-code-bridge\opc-engine\v2\jayt-data\data\copy\card-pdp-bank-v3.json`

Mỗi câu có `text`, `fields`, `requires` (điều kiện dữ liệu thật). Thiếu trường hoặc điều kiện sai thì câu vắng mặt. Test: `tests/card-pdp-bank-v3.test.mjs` (5 ca): qua copyGate, viGate, toneGate, trần từ, trường khai báo; không số viết cứng, không tên sàn viết cứng, không hoa hồng, không phần trăm, không đồng hồ hay tồn kho; giờ kiểm chỉ khi ≤ 3 giờ; câu theo lịch sử cần ≥ 7 điểm.

Thẻ deal: cardSaving (4), cardSource (3), cardCouponChip (4), cardMeta (4: sao, đánh giá, đã bán, freeship), cardButtons (6), cardChanged (3, giá đổi so với lúc lưu).
PDP: pdpHeadings (6), pdpPriceCompare (3), pdpSinglePrice (3, một sàn có giá, không hứa so thêm), pdpNote (6, JayT nghĩ gì), pdpSeries (2), pdpSimilar (3), pdpRating (2), pdpTrust (2), pdpBuyBar (3), pdpExpired (2).

Lưu ý: tên 3 nhãn đã bán/sao chỉ hiện khi nguồn có trường thật (Tiki có; sàn khác phụ thuộc feed); nhãn "thấp nhất N ngày" dùng trong upgrade-bank-v3.json, không lặp ở đây. Chưa nối vào snapshot.copy.