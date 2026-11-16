# Kho chữ nâng cấp web v3 (13/11)

Tệp: `data/copy/upgrade-bank-v3.json` (trong repo jayt-data, đã vào main). Đường dẫn tuyệt đối cho chat thiết kế:
`C:\Users\tritr\.codex\visualizations\2026\10\24\01a16e2d-6b21-7b51-b9f3-f39bbdfcfa10\claude-code-bridge\opc-engine\v2\jayt-data\data\copy\upgrade-bank-v3.json`

Quy ước: mỗi câu có `text` (khuôn, chỗ trống `{tên}`), `fields` (trường điền), `requires` (điều kiện dữ liệu thật). Thiếu trường hoặc điều kiện không đúng thì câu VẮNG MẶT, không có chữ thay thế, không điền số tay. Mọi câu qua copyGate, viGate, toneGate và trần từ; test `tests/upgrade-bank-v3.test.mjs` (8 ca).

| Nhóm | Dùng ở | Số câu | Ghi chú |
|---|---|---|---|
| hero | dòng hero về MÓN (FABLE_N 3.1 #2) | 5 | món có savings_amount lớn nhất; "nhiều nhất" chỉ khi đúng món đó |
| heroReason | một dòng lý do dưới hero | 5 | mỗi câu một trường thật (giá cũ, giờ kiểm ≤3h, tuần trước, sàn khác, đáy) |
| heroCode | dòng phụ mã thay hộp phụ | 3 | "Có mã −40.000đ cho giỏ 100K." |
| timeChips | chip giờ (#6) | 4 nhịp | sáng 05–10, trưa 10–14, chiều 14–17 "Chiều cà phê đâu", tối 17–24; cuộn tới #danang |
| codeLead | dòng dẫn khối Mã (#4) | 3 + 3 | dạng một sàn "Hôm nay Shopee có N mã; lời nhất bớt X"; thay tiêu đề cũ theo sàn |
| budget | nút ngân sách và combo (#3, 3.2 #4) | 2 + 1 + 3 chủ đề | tên 3 món ≤ 3 từ mỗi món; combo Bàn học / Đi tập / Sách & cà phê, ẩn khi không đủ 3 món theo category_tags |
| evidence | nhãn bằng chứng giá trên thẻ | 6 | "Thấp nhất 30 ngày" chỉ khi cửa sổ ≥ 30 ngày và ≥ 7 điểm; ngắn hơn thì "Thấp nhất N ngày qua" |
| chipEmpty | trạng thái rỗng chip sàn | 5 | luôn có lối đi tiếp (sàn khác hoặc deal), không nói lỗi |

## Điều chat thiết kế cần biết
1. Chip giờ "tối 17–24" khớp khối Đà Nẵng: khối Đà Nẵng tách `toi` (17–22h) và `khuya` (22–05h) trong `danang-rhythm.json`. Chip ánh xạ `toi` + `khuya` (xem `danangSlots`); 00–05h chip ẩn, khối Đà Nẵng vẫn hiện nhịp khuya. Cuối tuần: khối Đà Nẵng ưu tiên nhịp `cuoi_tuan`; chip vẫn theo giờ.
2. `price_by_platform`, `price_min_30d`, `price_avg_30d`, `category_tags` theo chủ đề: FABLE_N ghi là CHƯA có hoặc thiếu lịch sử. Câu dùng các trường này đã có `requires`; chưa có trường thì chưa hiện, đừng viết chữ thay.
3. Kho này CHƯA nối vào snapshot.copy (không đụng schema, không đụng HTML/CSS/JS). Khi cần nối, dùng cùng cách với `copy.rhythm` (sentenceBank trong scripts/copy-engine.mjs); báo kỹ sư chữ.