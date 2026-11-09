# Cổng vận hành tự trị

Luật áp dụng: `docs-argon/SO_Y_TUONG_CHU_TICH.md` Luật 1–8, QL-01,
QL-02; Q9–Q11 trong `docs-argon/DA_CHOT_THIET_KE_JAYT.md`.
Không có `DA_CHOT.md`, `vong-thiet-ke` hay bộ điều phối cũ trong kho này.
Các script mới không đọc tài liệu, trạng thái hoặc tài khoản ngoài kho.

Actions kiểm fixture trên yêu cầu gộp thay đổi, kiểm đầu vào thật mỗi 30 phút
và khi gọi thủ công. Lịch Actions có thể trễ; đây không phải cam kết thời gian
thực. Không có đầu vào thì lượt vận hành thất bại rõ ràng, không dùng fixture.
Không thay đổi giao diện hoặc đường đọc `site-snapshot-v1` của khách.

## Đầu vào thật bắt buộc

- `SO_Y_TUONG.md`: bảng Markdown với cột `ID`, `Trạng thái`, `Nội dung`,
  `Phòng chủ trì`, `Đã giao`, `Ghi chú`. Mỗi mục mở phải có `V2-N`,
  người chủ trì và `ARGON: <phân tích>`. Bảng phụ lục không có cột `Đã giao`
  không tạo thêm mục. Sổ gốc trong `docs-argon` là quy tắc, không tự coi bản
  kiểm kê ngày 07/11 là trạng thái vận hành hiện tại.
- `BACKLOG.md`: mỗi mục bắt đầu bằng heading chứa `V2-N` và nhãn như
  `[READY]`, `[DONE]`. Brief chứa `Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: <ID>`,
  `CHAN_DUNG_KHACH_JAYT.md`, luật cứng và dòng `Tự động: ...`.
- `src/site-snapshot.json`: snapshot thật có `schema: site-snapshot-v1`,
  `fixtureOnly: false`, `generatedAt`, `shelves[].items[].id`. Mục sổ đã xong
  phải có `snapshotItemIds` trỏ tới dữ liệu thật. Đối chiếu này xác minh sự hiện
  diện, không thay thế cổng chất lượng/affiliate hiện có của snapshot.
- `state/operations/progress.json`: `{generatedAt, items}` do bộ theo dõi máy
  sinh không quá 30 phút. Mỗi item có `id` là mã V2, `assignee`, `assignedAt`,
  `updatedAt`, `dueAt` và `snapshotItemIds` khi xong. Thời gian ISO có múi giờ;
  quá 24 giờ không tiến triển hoặc quá hạn sẽ chặn lượt tiếp theo.
- `state/operations/design-round.json`: `argonScore`, `selfReview`,
  `complete`, `commercial`, `distanceTo100`, `next10`. Năm khóa chiều thương
  mại: `voucherOnCard`, `realDeepDeals`, `choice`, `interaction`, `liveliness`.
  Mỗi dòng commercial có `dimension`, `jayt` (0–100), `evidence`,
  `benchmarks.{shopee,tiktokshop,lazada}.{score,evidence}`. Bảng distance có
  đúng năm dòng `{dimension, score, gap}` với `gap = 100 - score`.
  `next10` có đúng mười việc riêng biệt `{id, dimension, action, acceptance,
  owner}`. 85 chỉ cho phép tiếp tục vòng; hoàn tất đòi đủ 100 ở cả năm chiều
  và không thấp hơn ba sàn. Bằng chứng do Argon cung cấp, không tự bịa điểm.
- `state/operations/codex-accounts.json`: mảng `{id, status, remainingTasks,
  checkedAt, quotaExpiresAt}` do máy theo dõi tài khoản sinh. `remainingTasks`
  là số việc tối đa được đặt chỗ theo hạn mức đã xác minh, không suy từ phần
  trăm còn lại. Chỉ dùng `idle`, còn hạn, số nguyên dương, kiểm không quá
  30 phút. ID chỉ chứa chữ thường, số, dấu gạch ngang; không chứa khóa bí mật.

Chạy cổng bằng `node scripts/so-y-tuong-kiem.cjs [root]`, chấm vòng bằng
`node scripts/vong-thiet-ke.cjs <round.json>`, xuất phương án chia bằng
`node scripts/dispatch-ready-codex.cjs [root]`. Kết quả JSON ra stdout;
không ghi báo cáo hoặc sửa các nguồn. Thiếu tổng hạn mức thì không xuất
phương án từng phần; báo `CODEX_QUOTA_EXHAUSTED_OR_STALE` và danh sách còn thiếu.

## Thực thi trên mây và quay lui

Mỗi tài khoản cần một runner Linux riêng, luôn sẵn sàng trên mây, có nhãn
`self-hosted`, `linux`, `codex`, `<account-id>`. Actions mở đồng thời các batch;
mỗi tài khoản làm tuần tự trong batch, không giao hai việc cùng lúc cho một
tài khoản. Năm việc và ba tài khoản đủ hạn mức được chia 2–2–1.

Runner phải cài adapter `jayt-codex-task` và đăng nhập tài khoản Codex tương ứng.
Adapter nhận JSON qua stdin `{accountId, id, brief, idempotencyKey}` và trả JSON
`{status: "completed", taskId, accountId, idempotencyKey, durableClaim: true}`
sau khi đã lưu bền kết quả. Adapter chịu trách nhiệm đặt chỗ nguyên tử theo
`idempotencyKey` (ổn định theo mã V2), chống chạy lại giữa các lượt 30 phút,
không ghi đè việc đã hoàn tất, cô lập checkout, cập nhật tiến độ/hạn mức từ máy
và đưa thay đổi qua quy trình kiểm/gộp hiện có. Khóa nằm ở runner, không nằm
trong repository hoặc matrix. Không tự gọi Codex bằng khóa lấy từ môi trường
khác và không coi lập phương án là đã thực thi.

Cổng kiểm lại ngay trước batch. Adapter lỗi, trả sai xác nhận, quá 20 phút
hoặc không có lệnh thì batch thất bại; việc kế tiếp trên tài khoản đó dừng.
Các tài khoản khác tiếp tục; không thể quay lui việc đã được thực thi thành
công ở tài khoản khác. Khi lỗi, adapter phải giải phóng đặt chỗ của việc chưa
xong, giữ kết quả đã nhận và snapshot đang phục vụ. Scripts chỉ lập phương án
trong bộ nhớ và không ghi dữ liệu khách nên lỗi cổng giữ nguyên trạng thái cũ.

Các nguồn máy, runner và adapter nêu trên chưa được cung cấp trong kho.
Workflow cố ý chặn vận hành thật cho tới khi các đầu vào và hạ tầng đó có đủ;
fixture không phải bằng chứng hệ thống nhiều tài khoản đã hoạt động thật.
