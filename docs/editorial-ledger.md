# Sổ nhập tay Đà Nẵng — V2-259

Nhập CSV UTF-8 hoặc UTF-16 có BOM bằng Excel, dấu phẩy hoặc chấm phẩy.
`state/editorial/dn-ledger/template.csv` chỉ có tiêu đề; sao chép thành tệp
CSV khác trong cùng thư mục. Không chép fixture thành nguồn thật. Không gọi mạng,
không cào, không ghi D1, không dùng `-Execute`. Tất cả đầu ra là dữ liệu nội bộ.

Mỗi dòng cần `type,venue_id,field,value,unit,source_url,source_type,verified_by,
verified_at,expires_at,status`. Schema JSON: `config/dn-ledger.schema.json`.
`source_url` HTTPS trỏ đúng bằng chứng đã lưu/đã kiểm; ảnh menu và email đối tác
cần URL kho bằng chứng có quyền đọc, không nhập đường dẫn máy hay địa chỉ email.
Nguồn: `official_site`, `menu_photo_by_jayt`, `partner_email`, `gov_portal`.
Người biên tập chịu trách nhiệm nguồn đúng loại, đúng quán, đúng giá/phạm vi.
`draft_agy` luôn bị giữ; chỉ người đã kiểm nguồn mới đặt `verified`, tên người
kiểm và giờ kiểm thật. Không dùng giờ chạy job để làm mới.

`verified_at` và hạn nhập dạng ISO có múi giờ. Hạn trống lấy từ giờ kiểm +30
ngày (giá/giờ/thuộc tính/đơn vị), +7 ngày (vé rạp). Hạn nhập dài hơn cũng bị
cắt về giới hạn này; hạn ngắn hơn được giữ. Đúng lúc hết hạn tự loại bỏ.

| Loại | field | value | unit |
| --- | --- | --- | --- |
| venue_price | price_per_person hoặc dish:<id-món> | số nguyên VND mỗi người | VND/person |
| venue_hours | weekly | JSON lịch bên dưới | Asia/Ho_Chi_Minh |
| cafe_attr | wifi, outlets, air_conditioning, parking, quiet | true hoặc false | boolean |
| cinema_price | ticket:<id-điều-kiện> | số nguyên VND | VND/ticket |
| unit_price | ID đơn vị trong bộ quy đổi | số nguyên VND | VND/<id-đơn-vị> |
| event_once | schedule | JSON title, location, starts_at, ends_at, booking_url tùy chọn | Asia/Ho_Chi_Minh |

V2-260 bổ sung `event_once`: danh tính preview có `kind:event`, nguồn ban tổ
chức/trang chính thức/cổng du lịch, hạn bắt buộc bằng giờ kết thúc trong JSON,
không áp hạn 30 ngày của giá. Hướng dẫn đầy đủ: `docs/danang-entertainment.md`.

Không chia giá món nhóm thành giá mỗi người khi chưa có khẩu phần xác minh.
Vé rẻ phải có điều kiện cụ thể qua ID loại vé và nguồn tương ứng, không suy giá
tối thiểu vô điều kiện cho mọi suất. Giá ngoài ngưỡng cần người kiểm lại nguồn:
giá người/đơn vị 1.000–2.000.000 đồng, vé 10.000–1.000.000 đồng. Đây là ngưỡng
giữ dữ liệu bất thường, không phải khẳng định giá thị trường. Các giá trong
khoảng cũng không tự được coi là rẻ. Có ít nhất ba dòng verified khác cùng
loại/đơn vị (giá người còn phải cùng trường) thì giữ giá lệch quá 5 lần trung vị
của nhóm còn lại để kiểm; draft và dòng hết hạn không tham gia tính nhóm.
Dòng verified trùng quán/loại/trường đều
bị giữ, không tùy tiện lấy dòng cuối; hãy sửa nguồn trùng trước khi chạy lại.

Lịch JSON có `week` gồm đủ khóa 0 (Chủ nhật) đến 6 (thứ Bảy), mỗi ngày là
mảng cặp `["07:00","22:00"]`; mảng rỗng là không bắt đầu ca ngày đó.
Đóng sớm hơn mở là qua đêm, ví dụ `["18:00","02:00"]`. `24:00` chỉ dùng
giờ đóng; `00:00–24:00` là cả ngày. Giờ mở bằng đóng bị từ chối.
`exceptions` tùy chọn ánh xạ ngày `YYYY-MM-DD` sang mảng ca; `[]` đóng trọn
ngày, cắt cả ca qua đêm từ hôm trước. Không tự đoán ngày lễ. Các ca liên tiếp
được nối để tính giờ đóng. `openNow` bao gồm giờ mở, loại giờ đóng; `closeAt`
là ISO đích ca đang mở, hoặc null khi đóng/không có giờ đóng (lịch mở 24/7).
`openLate` nghĩa lịch ngày hiện tại có thời
gian mở sau 21:00, không có nghĩa đang mở lúc kiểm. Múi giờ Asia/Ho_Chi_Minh.
Thiếu hoặc hết hạn nguồn giờ: cả ba giá trị null, không suy thành đóng cửa.

Job đối chiếu ID chính xác với `state/preview-local-discovery.json`, hợp đồng
`{"venues":[{"id":"...","kind":"restaurant|cafe|cinema|event"}]}`. Dùng `--preview`
cho bản chụp ở vị trí khác. Không tạo tệp preview thay cho nguồn thật, không
đoán ID từ tên. Repo hiện chưa có tệp đó; mặc định báo `MISSING_PREVIEW`.
Định dạng preview chưa hỗ trợ thì trả thiếu dữ liệu, cần ánh xạ có kiểm tra.

Bộ quy đổi V2-231 nhận registry `state/editorial/conversion-units.json` dạng
`{"units":[{"id":"..."}]}` (hoặc `--units`). Chỉ một giá verified, còn hạn,
có nguồn và đơn vị khớp registry mới đặt `needsPrice:false`. Không có giá thì
không xuất giá cũ; `needsPrice:true`. Chưa có registry thật nên không tự tạo
đơn vị. Đầu ra `conversion-units.json` là bảng giá bổ sung theo ID, không thay
câu chữ hay ngữ cảnh V2-231; bên đọc phải kiểm lại expires_at mỗi lần dùng.

```powershell
node scripts/editorial-ledger-job.mjs --dry-run --output-dir state/dn-ledger
node --test tests/editorial-ledger.test.mjs
```

`records.json` giữ các dữ kiện độc lập; `missing.json` chỉ rõ quán/rạp cần kiểm
và dòng bị giữ; `opc-status.json` là trạng thái kho. Quán ăn cần ít nhất một
giá món và giá mỗi người độc lập. Cà phê cần giá mỗi người,
giờ, wifi, ổ cắm và ít nhất ba thuộc tính; giá trị false có nguồn vẫn là dữ kiện
đã biết. `d1-dry-run.sql` là snapshot thay toàn bộ bảng riêng `dn_editorial_ledger`
trong transaction: dòng hết hạn/draft biến mất, không để bản verified cũ sống
mãi. Chỉ sinh SQL, không thực thi. Khi đọc D1 phải thêm `expires_at > giờ-hiện-tại`
để dữ liệu tự hết hạn giữa hai lượt job. Không tác động bảng dữ liệu sẵn có.

Raw `source_url` chỉ là bằng chứng nội bộ, `publicLinks` rỗng. Mục này không
tạo nút hay link công khai. Nếu sau này hiện nguồn/đặt vé/mua từ dữ liệu này,
adapter công khai phải dùng `/go` và kiểm chuyển hướng affiliate của JayT đến
đích với mã theo dõi theo Chỉ thị 16; không đưa URL raw thẳng lên giao diện.
Fixture có cờ `fixtureOnly`, đường dẫn fixtures cũng tự giữ cờ; SQL mẫu không
có INSERT. Honesty gate kiểm mọi bản ghi được chọn có nguồn, verified, còn hạn;
PASS với kho rỗng chỉ xác nhận không có dữ liệu sai được chọn, không báo kho đủ.
