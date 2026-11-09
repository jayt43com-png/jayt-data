# Cổng smoke Studio

Chạy bằng Node 24: `node qa/smoke.mjs https://URL-BAN-XEM-THU`.
Hoặc truyền `JAYT_PREVIEW_URL`. Thêm `--allow-minor` để lỗi minor/moderate
vẫn được in nhưng trả mã 0. Critical/serious, vùng chạm dưới 44px,
vượt ngưỡng tốc độ, thiếu số đo và lỗi công cụ luôn trả mã 1.

Không thêm thư viện vào repo. Máy kiểm phải có sẵn Playwright cùng Chromium
và axe-core. Nếu module không nằm trong đường tìm Node, truyền
`JAYT_PLAYWRIGHT_MODULE` (đường dẫn module Playwright) và `JAYT_AXE_PATH`
(đường dẫn axe.min.js). Không tải công cụ hoặc gọi mạng khi chạy fixture test.

`config/studio-gate.json` chứa danh sách trang, ngưỡng và profile đo.
`JAYT_GATE_CONFIG` cho phép chọn cấu hình riêng, chẳng hạn trang demo dữ liệu
`/snapshot-render-demo.html`. Mỗi trang mở trong context mới, tắt cache và
service worker, giả lập 4G 1,6 Mbps/750 Kbps, trễ 150ms, CPU chậm 4 lần.
Đo từ đầu điều hướng tới 10 giây sau load; lấy LCP cuối và CLS session lớn nhất.
Đọc số đo trước khi axe chạy để tránh làm sai tốc độ. Báo cáo stdout từng trang
có selector, đoạn HTML, quy tắc và liên kết hướng dẫn sửa. Lỗi gửi cho chat
thiết kế; cổng không sửa giao diện. Axe incomplete được in riêng để kiểm thủ công.
Kiểm tự động này không chứng nhận toàn bộ WCAG 2.2 AA; cần kiểm bàn phím,
trình đọc màn hình, thao tác và các trạng thái sau tương tác riêng.

## Hợp đồng tích hợp — GIẢ ĐỊNH

Repo dữ liệu không chứa Studio, URL bản xem thử hay pipeline V2-272 gốc.
Hai trang mặc định là hợp đồng từ yêu cầu đồng bộ hai bản HTML trong đề bài,
chưa phải danh sách trang đã xác nhận. Fixture dựa trên đường dẫn và `#status`
của trang demo hiện có; mọi số đo fixture đều mô phỏng, không phải kết quả đo.

CI V2-272 mới chạy kiểm chính sách offline mỗi push main/pull request.
`deploy-preview.yml` nhận sự kiện deployment_status thành công của môi trường
tạm, không phải production; chạy cổng thật trên runner có nhãn `jayt-studio-qa`.
Runner và hai biến đường dẫn công cụ phải được bên vận hành cấp sẵn.
Pipeline Studio cũng có thể gọi workflow này qua workflow_call, truyền
`preview_url` và `allow_minor`; bước công bố/promote phải `needs` job gọi cổng.
Lỗi cổng khiến job thất bại. Sự kiện deployment_status chỉ kiểm sau khi URL đã
được tạo, nên bên phát hành phải gắn điều kiện thành công trước khi công bố URL.
Chưa có pipeline Studio trong repo để gắn điều kiện đó trực tiếp.

`state/V2-294.status.json` ghi các đầu vào còn thiếu. Không coi fixture pass
là bản xem thử pass. Chạy `node --test tests/studio-gate.test.mjs` để kiểm hợp
đồng và cơ chế chặn, không cần mạng hoặc thư viện ngoài.
