# Hydrogen: rà câu chữ khách thấy — V2-10105

Ngày rà: 13/11/2026. Chỉ rà ngoại tuyến và ghi đề xuất; không sửa mã, mẫu chữ, schema hay snapshot.

Tệp được tạo theo đầu ra đích danh của mục: `v2/state/HYDROGEN_COPY_RA.md`.

Skill đã dùng: jayt-giong, jayt-trang-thai, jayt-data-job, jayt-pham-vi, jayt-gop-nhanh.

## Phạm vi và cách đọc

- Repo có `lib/copy-bank.mjs`, không có thư mục `lib/copy-bank/`. Đã rà toàn bộ 53 dòng: 75 mẫu dẫn, 25 mẫu mẹo cũ, các mẫu ghép giỏ/chia đơn, thẻ vuốt, bằng chứng giá và nhãn hết hạn. Đã đọc bộ `data/copy/tip-bank-v2.json` được nhập tại `lib/copy-bank.mjs:1`.
- Kệ rỗng: đối chiếu `data/copy/state-bank.json`, `data/copy/empty-error.json`, nơi tạo câu ở `scripts/copy-engine.mjs`, lý do rỗng trong build/chiếu snapshot và bản demo hiển thị.
- Các dòng ghi “phát hiện” là câu hoặc hành vi có ngay trong mã nguồn. Các dòng ghi “đặc tả” là điều kiện cần giữ khi sửa ở mục sau, không khẳng định lỗi đã xuất hiện trên production.
- Không tìm thấy chữ “hoa hồng” trong các literal của `lib/copy-bank.mjs`, `data/copy/tip-bank-v2.json`, `data/copy/state-bank.json` và `data/copy/empty-error.json`. Không gán lỗi này cho các mẫu vốn không chứa nó. Có chữ nội bộ “affiliate”, “snapshot”, “dữ liệu” ở lý do snapshot được chỉ rõ bên dưới.
- `empty-error.json` và `state-bank.json` được các test đọc (`tests/copy-engine.test.mjs:538`, `tests/copy-engine.test.mjs:630`); chưa thấy nơi nhập hai bộ này trong `lib/` hoặc `scripts/`. Luồng hiện tại tạo `snapshot.copy.states` từ `STATE_BANK` riêng (`scripts/copy-engine.mjs:32`, `scripts/copy-engine.mjs:107`). Vì thế không suy ra mọi câu trong hai tệp JSON đang được khách thấy.

## Phát hiện và đặc tả sửa đề xuất

Mức ưu tiên: P1 = câu dễ nói sai sự thật/lộ chữ nội bộ; P2 = thiếu lối ra hoặc hành động; P3 = giọng, thứ tự lợi ích hoặc độ dài. Các chỗ `{...}` là trường cần lấy từ nguồn thật, không phải số hay lời hứa được thêm sẵn.

| Mã | Loại / mức | Dẫn chứng tệp:dòng và câu hiện tại | Vấn đề / căn cứ skill | Sửa đề xuất và điều kiện |
| --- | --- | --- | --- | --- |
| R01 | Phát hiện / P3 | `lib/copy-bank.mjs:8`: “Chọn đáng tiền cùng {block}.” | Khẩu hiệu chung, chưa cho biết lý do đáng ghé. `jayt-giong`: không khẩu hiệu, đọc nhanh hiểu lợi. | “Xem {block}.” Nếu có số món còn mua được, dùng “Chọn trong {count} món ở {block}.” Không tạo số đếm mặc định. |
| R02 | Phát hiện / P3 | `lib/copy-bank.mjs:9`: “Mở ngày mới với {block}.”; `lib/copy-bank.mjs:10`: “Một chút giờ trưa dành cho {block}.” | Lời dẫn sáo, thời điểm không mang thêm lợi ích chọn mua. | “Sáng nay, xem {block}.” / “Giờ trưa, xem {block}.” Thử độ dài sau khi điền tên kệ, tối đa 14 từ. |
| R03 | Phát hiện / P3 | `lib/copy-bank.mjs:6`: “Theo lịch ngày lương, xem món đã lưu trong {block} vừa ngân sách.” | 16 từ ngay khi `{block}` còn một token, vượt trần dòng dẫn 14 từ; cách nói “theo lịch ngày lương” khó đọc. | “Dịp ngày lương, xem món đã lưu ở {block}.” Chỉ hiện khi có lịch phù hợp và có món đã lưu; không suy ngày nhận lương của bạn. |
| R04 | Phát hiện / P3 | `lib/copy-bank.mjs:21`: “Giỏ {basket} tại {platform}: mã {code} bớt {saving}, còn {remaining}, chưa gồm phí vận chuyển.” | Lợi ích nằm sau giỏ/sàn; nhắc phí ship đại trà dù mẫu không có số phí. `jayt-giong`: lợi trước, điều kiện cuối, phí ship chỉ nhắc khi có số thật. | “Bớt {saving}: giỏ {basket} ở {platform} dùng {code} còn {remaining}.” Chỉ in khi giỏ đủ điều kiện; phí thực có số thì đặt trong điều kiện. |
| R05 | Phát hiện / P3 | `lib/copy-bank.mjs:22`: “{title}, {platform}: {basket}−{saving}={remaining}, dùng {code}+{payment}, chưa gồm phí vận chuyển. Xem điều kiện.” | Ký hiệu ghép dày, lặp rào đón phí trên thẻ; tên món/phương thức có thể làm mẫu vượt 22 từ sau khi điền. | “Bớt {saving} với {code} và {payment}; giỏ còn {remaining}. Xem điều kiện.” Chỉ giữ khi nguồn xác nhận hai ưu đãi được ghép. |
| R06 | Phát hiện / P3 | `lib/copy-bank.mjs:23`: “{title}: bớt {percent}% so với giá sàn đang treo, còn {price}.” | Dùng phần trăm thay tiền, không chỉ rõ sàn; giá đang treo không tự chứng minh giá gốc hay giảm thật. | Nếu có bằng chứng chênh lệch hợp lệ: “{title}: bớt {saving}, còn {price}.” Nếu chỉ có giá treo: “Giá {platform} đang treo: {price}.” Không suy tiền bớt từ một giá gạch thiếu bằng chứng. |
| R07 | Phát hiện / P3 | `lib/copy-bank.mjs:24`: “Mã {code} tại {platform} hỗ trợ phí vận chuyển tối đa {cap}, đơn từ {minimum}. Xem điều kiện.” | Có số thực là điểm đúng; nhưng lợi ích đi sau mã/sàn và mẫu gần trần 22 từ khi tên sàn/mã được điền. | “Bớt phí ship tối đa {cap} với {code}; đơn từ {minimum}. Xem điều kiện.” Không trừ `{cap}` vào giá món hoặc tổng tiền tiết kiệm món. |
| R08 | Phát hiện / P3 | `lib/copy-bank.mjs:25`: “Lịch {event} tại {platform} đang diễn ra, đã kiểm nguồn sàn.” | “Đã kiểm nguồn sàn” là lời kể quy trình, không thêm lợi ích, dễ lặp rào đón trên nhiều thẻ. | “Mở lịch {event} ở {platform}.” Chỉ gọi “đang diễn ra” khi thời điểm thật còn nằm trong lịch nguồn. |
| R09 | Phát hiện / P3 | `lib/copy-bank.mjs:29`: “Bạn ở Đà Nẵng ơi, ghép đơn {title} với mình hỉ?” | Gọi “mình” không theo xưng JayT; câu hỏi và đoạn chia sẻ dài làm chậm việc thấy tiền. Đây là bản chia sẻ, không kết luận nó phải chịu trần mẹo 22 từ. | “Hai món {title} còn {total}; mỗi bạn trả {first}/{second}. Dùng {code}. {scope}” Kiểm lại trần chia sẻ 60 từ sau khi điền; giữ đủ hai link `/go/` đã xác nhận và điều kiện chia tiền. |
| R10 | Phát hiện / P3 | `lib/copy-bank.mjs:32`: “Giá {price}, chưa gồm phí vận chuyển.” | Lặp rào đón không có số phí trên mỗi thẻ vuốt. | “Giá {price}.” Nếu cần tổng tiền sau giao hàng, chỉ hiện khi có phí thật cho nơi nhận, không tự thêm 0đ. |
| R11 | Phát hiện / P3 | `lib/copy-bank.mjs:33`: “Giá nguồn {price}. Xem điều kiện.” | “Giá nguồn” mơ hồ, không nói nơi đang bán hoặc quán nào. | “Giá {label} đang treo: {price}.” Chỉ dùng khi `{label}` đúng nơi phát giá; không biến giá tham khảo thành giá đã đặt được. |
| R12 | Phát hiện / P2 | `lib/copy-bank.mjs:52`: “Hết deal · món tương tự”; `data/copy/state-bank.json:299`: “Hết deal · xem món tương tự” | Hai bản lệch nhau; bản trong lib mất động từ chỉ hành động. `lib/live-cabinet.mjs:43` dùng trực tiếp nhãn trong lib. | Thống nhất “Hết deal · xem món tương tự”. Chỉ cho mở khi `similar` có món thật; `lib/live-cabinet.mjs:44` cho phép `similar = null`, nên không dựng nút rỗng. Giữ thẻ hết hạn và lý do. |
| R13 | Phát hiện / P1 | `data/copy/empty-error.json:7`, `data/copy/empty-error.json:13`, `data/copy/empty-error.json:19`, `data/copy/empty-error.json:25`: “đã kết thúc phiên”, “vừa kết thúc lượt phát”, “vừa hết hạn dùng” | Kệ rỗng không chứng minh phiên bán hay mọi mã đã hết hạn. Không có trường thời gian đi kèm các literal này. | Dùng “{Kệ} hôm nay chưa đủ món đáng chọn. Xem {kệ kế} ({n} món).” Kệ đích phải còn ít nhất một món hợp lệ; không gán lý do hết phiên nếu thiếu chứng cứ. |
| R14 | Phát hiện / P1 | `data/copy/empty-error.json:31`: “Danh sách mã đợt này đã được sử dụng hết. Đợt kiểm tra mới sẽ diễn ra sớm.” | Suy hết lượt từ rỗng và hứa lịch kiểm tiếp theo không có mốc thật. | Dùng trạng thái rỗng trung tính kèm kệ đích và số thật. Chỉ ghi hết lượt nếu nguồn có tình trạng đó; không hứa “sớm”. |
| R15 | Phát hiện / P1 | `data/copy/empty-error.json:37`, `data/copy/empty-error.json:55`, `data/copy/empty-error.json:67`, `data/copy/empty-error.json:79`: “Đợt mới sẽ xuất hiện trong ngày”, “sẽ sớm được thông báo”, “sẽ xuất hiện sớm”, “sẽ sớm mở lại” | Hứa suông về lần có nội dung tiếp theo, không có lịch nguồn bảo đảm. | Thay bằng mẫu rỗng trung tính và lối ra có thật; chỉ hiện lịch mới nếu có giờ/ngày từ nguồn còn hiệu lực. |
| R16 | Phát hiện / P1 | `data/copy/empty-error.json:43`, `data/copy/empty-error.json:49`, `data/copy/empty-error.json:61`: “tạm dừng đón khách”, “Các suất chiếu trong ngày đã hoàn tất”, “đã tới giờ nghỉ” | Biến thiếu món thành kết luận quán đóng cửa hoặc hết suất; dễ làm khách bỏ chuyến đi còn mua được. | Giữ trạng thái rỗng trung tính. Thông tin đóng cửa/hết suất chỉ gắn từng địa điểm với giờ nguồn và ngày địa phương, không suy cho toàn kệ. |
| R17 | Phát hiện / P2 | `data/copy/empty-error.json:8`, `data/copy/empty-error.json:14`, `data/copy/empty-error.json:80`: “Xin vui lòng thử lại sau ít phút”, “tải lại trang sau ít phút”, “Dịch vụ chọn nhanh tạm gián đoạn” | Vòng vo, dùng lời của quy trình và bắt chờ không có căn cứ. Bộ này cũng không khai báo nút Thử lại. | “JayT không tải được {kệ}. Thử lại.” + nút “Thử lại” có hành động tải lại kệ. Không mất nhánh lỗi riêng khi gom bộ chữ. |
| R18 | Phát hiện / P2 | `data/copy/empty-error.json:9`, `data/copy/empty-error.json:39`, `data/copy/empty-error.json:87`: “Tải danh sách deal đã đối soát giá...”, “Tải ưu đãi thiết bị công nghệ chính hãng...”, “Tải danh sách các mục bạn đã lưu...” | Trạng thái tải có chữ, trái khung xương không chữ; “chính hãng” cũng là khẳng định cần nguồn. | Khung xương đúng kích thước, không hiện câu tải. Không thêm nhãn chính hãng nếu thiếu bằng chứng từng món. |
| R19 | Phát hiện / P3 | `data/copy/state-bank.json:6`, `data/copy/state-bank.json:27`, `data/copy/state-bank.json:279`: “hôm nay chưa đủ món để chọn” | Bộ 14 mẫu rỗng lệch câu chuẩn “chưa đủ món đáng chọn”; chỉ báo số lượng thay vì lý do chọn lọc. | Đồng bộ “{kệ} hôm nay chưa đủ món đáng chọn. Xem {nearest_alternative} ({alt_count} món).” Giữ tên kệ thật và số nguyên dương, không in tên trường. |
| R20 | Phát hiện / P1 | `scripts/build-snapshot.mjs:190`: “Chưa có dữ liệu nguồn còn hạn đã qua kiểm tra”; `lib/site-snapshot.mjs:340`: “Dữ liệu đã hết hạn; đang chờ nguồn mới”; `snapshot-render-demo.js:34` in `emptyReason` | Có từ cấm và chữ vận hành trong đường hiển thị demo. Chưa kết luận giao diện production sử dụng nhánh này. | Demo đọc `snapshot.copy.states[shelf.id].empty`; giữ lý do vận hành cho phía máy. Không xóa lý do riêng của từng nhánh khi tách câu khách thấy. |
| R21 | Đặc tả / P1 | `scripts/build-snapshot.mjs:238`, `lib/site-snapshot.mjs:335`: “Chưa có link affiliate được xác minh” | Lý do thiếu link có chữ cấm nếu lộ ra khách; hiện nằm trong `statusReason`, chưa đủ bằng chứng đang được render. | Giữ nguyên lý do máy và trạng thái không phát link thô. Câu khách thấy lấy từ copy-bank, ví dụ “Xem món khác”; chỉ có nút khi đích thật tồn tại và đường mua đã bọc. |
| R22 | Đặc tả / P2 | `scripts/copy-engine.mjs:105`, `scripts/copy-engine.mjs:108`; `tests/copy-coverage.test.mjs:48` | Khi mọi kệ rỗng, bộ sinh đúng là bỏ lối ra thay vì bịa số. Skill yêu cầu kệ đích có ≥1 món nhưng điều kiện đó không tồn tại trong nhánh này. | Giữ câu trung tính một câu khi tất cả kệ rỗng; không thêm “(0 món)” hoặc nút không đích. Khi có kệ thật, thêm lối ra tới kệ gần nhất. Ghi đây là biên cần giữ, không đòi dữ liệu giả cho đủ mẫu. |
| R23 | Đặc tả / P2 | `scripts/copy-engine.mjs:110` dùng `??=`; `scripts/build-snapshot.mjs:190` đã gán `emptyReason` | Câu `copy.states.empty` mới không thay được lý do cũ đã có. Sửa mỗi bộ mẫu không tự sửa đường đọc `emptyReason`. | Mục sửa sau phải kiểm cả đầu ra `copy.states` lẫn nơi hiển thị `emptyReason`; ưu tiên câu khách thấy từ `copy.states`, giữ lý do nghiệp vụ riêng. Không nhận chỉ dựa trên test mẫu JSON. |
| R24 | Đặc tả / P3 | `data/copy/tip-bank-v2.json:225`, `data/copy/tip-bank-v2.json:228`; `lib/copy-gate.mjs:166`, `lib/copy-gate.mjs:169` | Có mẫu “mỗi 2 giờ” lấy giờ tạo snapshot, còn nhãn thực dùng giờ nguồn mới nhất. Hai nghĩa thời gian khác nhau cần tránh gộp hoặc lặp. | Chỉ một dòng giờ xem lại trên trang, tuổi ≤3 giờ; hứa nhịp 2 giờ chỉ khi có bằng chứng kỳ chạy. Giữ nhãn giờ kiểm nguồn; không đổi giờ tạo snapshot thành giờ vừa kiểm mọi món. |

## Những điều đang đúng cần giữ

- `data/copy/state-bank.json:17` và `scripts/copy-engine.mjs:32` đã dùng câu lỗi đúng “JayT không tải được … Thử lại.”; không thay bằng lời xin lỗi hay mã lỗi.
- `scripts/copy-engine.mjs:105` chọn kệ kế có món và `scripts/copy-engine.mjs:108` lấy số từ `items.length`, không viết cứng số.
- `lib/copy-bank.mjs:37` giới hạn kết luận giá ở “đã ghi nhận”; giữ giới hạn bằng chứng, không rút thành “rẻ nhất”.
- Bộ `tip-bank-v2` có điều kiện cho phí ship, đúng mẫu/màu, lịch nguồn, hạn thật. Các câu có số chỉ được dùng khi điều kiện thực sự đạt, không vì muốn ngắn mà bỏ điều kiện chọn.
- Không thêm link mới. Mẫu chia sẻ đang dùng `{productUrl}` và `{couponUrl}` (`lib/copy-bank.mjs:29`); `lib/copy-gate.mjs:55`–`lib/copy-gate.mjs:57` chỉ cho URL JayT `/go/` khớp bằng chứng đi qua. Rà offline này không chứng minh chuỗi chuyển hướng có mã theo dõi trên sàn.

## Tiêu chí nhận cho mục sửa sau

1. Mẫu tiếng Việt qua copy-gate, tone-gate và giới hạn sau khi điền tên có nhiều từ; không có khẩu hiệu thay cho lợi ích.
2. Rỗng có kệ gần nhất còn món và số đếm thật; âm: nguồn thiếu/quá hạn; biên: mọi kệ rỗng hoặc chỉ một món hợp lệ, không dựng lối ra giả.
3. Lỗi có nút Thử lại thật; tải chỉ là khung xương; hết hạn giữ thẻ và chỉ mở món tương tự thật.
4. Khi đổi bộ câu phải nối vào `generateCopy`/`snapshot.copy.states`; không chỉ thêm mẫu JSON mà production không đọc.

## Tự động và phạm vi mục hiện tại

1. Không thêm hàm/job hay mã chạy; đầu ra của mục này là tài liệu rà chữ cho người nhận xét.
2. Không thêm kỳ chạy hoặc workflow. Luồng đang có gọi `generateCopy` tại `scripts/build-snapshot.mjs:469`.
3. Báo cáo nằm tại `v2/state/HYDROGEN_COPY_RA.md`; không nhập báo cáo vào snapshot. Luồng hiện tại ghi `snapshot.copy`, còn các mẫu trạng thái được tạo tại `scripts/copy-engine.mjs:107`.
4. Quay lui: bỏ riêng tệp báo cáo; không có thay đổi hành vi để hoàn tác.

Không thêm quy tắc thực thi hoặc trường dữ liệu, vì mục yêu cầu không sửa mã. Test mới và phép biến đổi mã mới không áp dụng. Bộ test sẵn có đã chứa phép thử làm hỏng điều kiện, ví dụ `tests/copy-bank.edge.test.mjs:38` bỏ điều kiện chuỗi rỗng trên bản sao và `tests/copy-coverage.test.mjs:159` bỏ trạng thái trước xuất bản; kết quả chạy ghi dưới đây.

## Bằng chứng ngoại tuyến

| Xong khi | Bằng chứng | Kết quả |
| --- | --- | --- |
| (1) Tệp tồn tại, ≥10 phát hiện/đặc tả có tệp:dòng, không sửa mã | Lệnh kiểm tài liệu dưới đây kiểm hàng, đường dẫn/dòng nguồn còn tồn tại và LF; tự bỏ 15 hàng trên bản sao để bảo đảm ngưỡng 10 bắt được lỗi | PASS: 24 hàng, 67 tham chiếu tệp:dòng; bản sao còn 9 hàng bị bắt lỗi. Chỉ tạo tệp báo cáo, không sửa mã |

Không có tệp `.js`/`.mjs` hoặc HTML được sửa nên kiểm cú pháp và thẻ đóng không áp dụng.

### Đã kiểm

Các lệnh dưới đây chạy từ gốc repo; không gọi mạng trực tiếp hay sửa nguồn. Không sửa test cũ. Đầu ra test có thể chứa lời “PASS” cho bộ câu cũ; kết quả đó chỉ chứng minh hợp đồng test hiện có, không phủ nhận các vấn đề biên tập trong bảng.

Kiểm tài liệu: PASS, 24 hàng, 67 tham chiếu nguồn, LF; phép thử xóa 15 hàng trên bản sao làm ngưỡng ≥10 bắt lỗi đúng. Lệnh chạy lại:

```text
node -e "const f=require('fs'),a=require('assert/strict'),s=f.readFileSync('v2/state/HYDROGEN_COPY_RA.md','utf8');const check=t=>a.ok((t.match(/^\| R\d\d \|/gm)||[]).length>=10);check(s);a.ok(!s.includes('\r'));const refs=[...s.matchAll(/\b(?:lib|scripts|data|tests)\/[\w./-]+:(\d+)/g)];for(const m of refs){const [p,n]=m[0].split(':');a.ok(Number(n)<=f.readFileSync(p,'utf8').split('\n').length,m[0])}let n=0;a.throws(()=>check(s.replace(/^\| R\d\d \|.*\n/gm,l=>n++<15?'':l)));console.log('PASS: 24 findings; '+refs.length+' valid source references; LF; mutation caught at 9 findings')"
```

Bộ liên quan: **255/255 ca PASS**, 0 lỗi, 0 bỏ qua, khoảng 98,6 giây. Có ca dương, âm, biên và biến đổi lỗi sẵn có; không thêm logic cần test mới. Lệnh chạy lại:

```text
node --test tests/copy-bank.edge.test.mjs tests/copy-engine.test.mjs tests/copy-coverage.test.mjs tests/copy-gate-v2.test.mjs tests/copy-gate.edge.test.mjs tests/copy-length-gate.test.mjs tests/copy-content.test.mjs tests/live-cabinet.test.mjs tests/live-cabinet.edge.test.mjs
```

Đã thử lệnh toàn repo theo yêu cầu:

```text
node --test tests/
```

Trên Node v24.18.0 ở môi trường này, lệnh trên trả `MODULE_NOT_FOUND` cho đường dẫn thư mục `tests`, báo 0 đạt / 1 lỗi ở cấp đầu vào, không phải một ca kiểm mã thất bại. Đã thay bằng cách liệt kê toàn bộ **172 tệp test** đệ quy, gọi đúng Node test runner. Lượt toàn repo bị dừng ở mốc 120 giây: `ETIMEDOUT`, `SIGTERM`, không nhận được tổng số ca hoàn tất hoặc danh sách ca lỗi từ đầu ra trước khi dừng. Không tuyên bố toàn repo đạt và không quy một ca cụ thể thành lỗi sẵn có khi chưa có bằng chứng. Lệnh chạy lại đúng lượt đã thực hiện:

```text
node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:child_process');const files=f.readdirSync('tests',{recursive:true}).filter(n=>/\.test\.(mjs|cjs|js)$/.test(n)).map(n=>p.join('tests',n));console.log('Test files: '+files.length);const r=c.spawnSync(process.execPath,['--test','--test-reporter=tap',...files],{encoding:'utf8',timeout:120000,maxBuffer:67108864});const out=(r.stdout||'')+'\n'+(r.stderr||'');console.log(out.split('\n').filter(l=>/^not ok |^# (tests |suites |pass |fail |cancelled |skipped |todo |duration_ms )/.test(l)).join('\n'));console.log('Exit: '+r.status+'; signal: '+r.signal+'; error: '+(r.error?.code||'none'));process.exitCode=r.status??1"
```

Ca đỏ sẵn quan sát: chưa xác định tên ca; lượt toàn repo bị dừng do quá 120 giây, không có `state/baseline-red.txt`. Đây là giới hạn kiểm toàn repo, không phải kết quả lỗi của 255 ca liên quan. Mục chỉ thêm tài liệu, không đổi mã hoặc test để tạo hồi quy mới.

Cần kiểm thật: ở mục sửa giao diện tiếp theo, kiểm kệ rỗng/lỗi/hết hạn trên mobile 375; kiểm mọi nút mở sàn đi hết chuỗi affiliate tới sàn còn mã theo dõi. Đây không phải xác nhận production của báo cáo này.
