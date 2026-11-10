# Cổng vận hành tự trị

Luật áp dụng: `docs-argon/SO_Y_TUONG_CHU_TICH.md` Luật 1–8, QL-01,
QL-02; Q9–Q11 trong `docs-argon/DA_CHOT_THIET_KE_JAYT.md`.
Không thay đổi giao diện hoặc đường đọc `site-snapshot-v1` của khách.

`autonomous-ops.yml` giữ lịch duy nhất mỗi 30 phút và gọi workflow dùng lại
`autonomy-gates.yml`. Yêu cầu gộp thay đổi chỉ chạy kiểm tra ngoại tuyến.
Lịch Actions có thể trễ; đây không phải cam kết thời gian thực.

## Hợp đồng đầu vào đang dùng

`produce-autonomy-inputs.cjs` lấy Issues trong chính repository, chỉ nhận nguồn
từ OWNER, MEMBER hoặc COLLABORATOR. Issue có mã V2 và nhãn READY thành việc
sẵn sàng; chỉ đóng với `state_reason: completed` mới được coi là DONE.
Issue đang mở có nhãn `autonomy-q10` chứa khối JSON `{round, proposals}`.
Thiếu phép đo hoặc đề xuất thì ghi thiếu, không tự bịa điểm hay dùng fixture.

Danh sách tài khoản lấy từ biến `CODEX_ACCOUNTS`: mảng
`{id, environment, maxParallel}`; mỗi environment riêng có thông tin đăng nhập
`CODEX_AUTH_JSON` hoặc `CODEX_API_KEY`. `CODEX_CLI_VERSION` phải là phiên bản
cụ thể. Từng tài khoản được đo hạn mức trong chính lượt chạy; không dùng lại
artifact hạn mức cũ. Phần trăm hạn mức không được diễn giải thành số việc.

Bộ sinh xuất `state/autonomy/BACKLOG.md` (mảng JSON được parser hỗ trợ),
`design-round.json`, `design-result.json`, `argon-proposals.json`,
`codex-accounts.json` và `sources.json`. Cổng và bộ chia việc cùng đọc các
đường dẫn mặc định này. Không cần `SO_Y_TUONG.md`, `BACKLOG.md` ở gốc hoặc
`state/operations/` trên máy Chủ tịch.

Sổ ý tưởng đọc trực tiếp `docs-argon/SO_Y_TUONG_CHU_TICH.md`; đối chiếu
snapshot thật `src/site-snapshot.json` và các trường tiến độ trong brief.
Mọi brief phải có ID sổ, `CHAN_DUNG_KHACH_JAYT.md`, luật cứng, dòng `Tự động:`.
Q10 dùng năm chiều `vouchersOnCard`, `realDeepDeals`, `choice`, `interaction`,
`liveness`, bằng chứng JayT/Shopee/TikTok Shop/Lazada có giờ kiểm,
`distanceTo100`, `next10` và tự soi Argon. 85 chỉ là cổng tối thiểu.

## Cổng và quay lui

Workflow sinh và lưu artifact đầu vào trước khi gọi hai cổng. Khoảng trống sổ
hoặc Q10 chưa đạt sẽ chặn phân việc, đặt chỗ và khởi chạy worker, đồng thời báo lỗi
lượt chạy. Chỉ phân việc khi cả hai cổng đạt. Brief sai hoặc phụ thuộc chưa DONE
không được giao. Thiếu hạn mức báo rõ việc còn chờ.

Các worker trên GitHub Actions chạy song song theo environment; claims được
đặt chỗ và lưu trước khi khởi chạy. Kết quả thành công hoặc chưa rõ giữ claim;
thất bại xác nhận mới giải phóng. Đầu vào giữ artifact các lượt trước, thay
thế state nguyên tử có bản `.previous`; lỗi không thay snapshot phục vụ khách.

GIẢ ĐỊNH: repository đã cấu hình Issues, tài khoản/environment, phiên bản CLI
và thông tin đăng nhập như hợp đồng hiện có. Phiên sửa ngoại tuyến chỉ chứng
minh hợp đồng bằng fixture và kiểm tra chuỗi CLI, không xác nhận cấu hình
GitHub hay hạn mức thật. Phần cần dữ liệu thật ghi trong `state/V2-290.status.json`.
