# Kho sách Tiki — V2-254

CSV thật chưa được đặt trong repo. `fixtures/tiki-books.sample.mjs` dựng dữ liệu
kiểm thử, không đại diện cho sách, giá, tác giả hay số lượng hàng thật. Bộ kiểm
tạo một tệp CSV 2.000 bản ghi trên đĩa, đọc lại bằng luồng rồi dọn tệp tạm.

`lib/importers/tiki-csv-stream.mjs` đọc đúng tám cột của `tiki.vn.csv`:
`sku,name,url,price,discount,image,desc,category`. `price` là giá niêm yết,
`discount` là giá bán, không phải phần trăm. Thống kê tính bản ghi CSV, không
tính dòng vật lý trong trường có xuống dòng. Quét toàn bộ tệp để đếm tổng,
sách, giảm từ 20%; giữ tối đa 5.000 ứng viên. Dòng hỏng được đếm riêng; trường
và bản ghi quá lớn bị bỏ. Một dấu nháy không đóng được phục hồi ở bản ghi SKU
hợp lệ tiếp theo. Mô tả chỉ cung cấp thông số khi có bảng thuộc tính rõ ràng.

ISBN-10 và ISBN-13 phải đúng số kiểm tra; ISBN-10 chuyển về ISBN-13 để ghép
biên tập. ISBN sai trong CSV bị loại ngay; thiếu ISBN được chờ thông số API.
API phải trả đúng sản phẩm, đúng seller SKU, tên sách, giá nhà bán, còn hàng,
giảm từ 20%, tác giả, nhà xuất bản, số trang, loại bìa và ảnh CDN Tiki.
Giá API thay giá CSV khi có thay đổi. Thiếu trường thì giữ lại, không suy đoán.
Quyền ảnh feed được ghi trong `IMAGE_REGISTRY.json`, chỉ cho đúng sản phẩm.

Trên HOST, đặt link đã cấp tại `state/inbox/books-affiliates.json`: đối tượng
`{"sellerSku":"https://go.isclix.com/deep_link/..."}`. Không tự tạo affiliate
từ một link mẫu. Lần đầu chạy:

```sh
node scripts/books-price-refresh.mjs --host --csv state/inbox/tiki.vn.csv
```

Các chu kỳ sau dùng `--host`, không cần truyền lại CSV; nhập CSV mới bằng
`--csv` khi có feed mới. Mỗi chu kỳ gọi tối đa 50 cuốn, ưu tiên cuốn chưa kiểm
rồi đến lần thử cũ nhất trong mỗi nhóm; chia lượt đều cho năm nhu cầu.
Lỗi từng cuốn không làm mất các cuốn khác. Lỗi API
hoặc hết hàng chặn ngay cuốn đó; giờ xác nhận không được gia hạn khi lỗi.
Sau 72 giờ kể từ xác nhận, sách hết điều kiện xuất hiện. Script chỉ ghi JSON
cục bộ, không ghi D1, không deploy và không tự bật lịch chạy.

`state/editorial/books-curated.json` là đối tượng khóa ISBN-13 hoặc seller SKU,
mỗi giá trị có `need` thuộc đúng năm nhu cầu. Nếu không có tệp, dùng từ khóa
danh mục; không gán nhu cầu từ tên sách. `state/editorial/books-blurbs.json`
dùng cùng khóa: `{"approved":true,"text":"Đọc khi bạn… ..."}`. Chỉ cờ boolean
`true` được nhận; thiếu duyệt thì không xuất câu. Gỡ duyệt cũng gỡ câu cũ.

`state/books.status.json` giữ ứng viên và thống kê kho. `book-deals-sync.mjs`
đọc kho này, các tệp biên tập và `state/inbox/books-redirects.json` để chuẩn bị
kho discovery. Mọi hành động và link nguồn công khai dùng `/go/discovery?id=...`.
Đường `/go` và xuất bản sẵn có tiếp tục yêu cầu bằng chứng đã theo affiliate
đến trang đúng sản phẩm, đúng seller và có mã theo dõi. Không có bằng chứng
thì chỉ có ứng viên, không đếm thành hàng thật trên trang chủ.

Kiểm ngoại tuyến (không có gọi mạng dự phòng):

```sh
node --test tests/tiki-books.test.mjs tests/discovery-feed.test.mjs tests/truth-and-affiliate-guard.test.mjs
node fixtures/tiki-books.sample.mjs --out-dir .tmp-books-fixture
node scripts/books-price-refresh.mjs --fixture .tmp-books-fixture/tiki-books-api.json --state-file .tmp-books-fixture/books.status.json
```

Fixture luôn có `fixtureOnly:true`, `HELD_FIXTURE`, số sách trang chủ bằng 0;
không thể đem trạng thái fixture chạy tiếp bằng `--host`. Chế độ HOST phải
được chọn rõ, không phải mặc định của lệnh. Không chạy HOST trong sandbox.
