const disclosure = 'JayT có thể nhận hoa hồng khi bạn mua qua liên kết tiếp thị liên kết (affiliate) tới sàn hoặc đối tác. Liên kết mua và liên kết nguồn tới đối tác đều có thể có mã theo dõi để ghi nhận hoa hồng cho JayT.';
const pages = {
 '/terms': {title: 'Điều khoản sử dụng', body: `<p>${disclosure}</p><p>Giá, mã giảm giá và điều kiện áp dụng có thể thay đổi. Hãy kiểm tra giá cuối cùng và điều kiện tại sàn trước khi đặt mua. Việc đặt hàng, thanh toán và đổi trả theo điều khoản của sàn hoặc đối tác.</p>`},
 '/privacy': {title: 'Quyền riêng tư', body: `<p>${disclosure}</p><p>JayT đếm lượt bấm hợp lệ qua /go theo ngày Việt Nam, sàn, mã món đã băm, nhóm nguồn truy cập và loại thiết bị. Đây là số lượt yêu cầu đã lọc, không phải số người mua hay đơn hàng.</p><p>Bộ đếm không lưu địa chỉ IP, cookie, URL đầy đủ hay chuỗi nhận diện trình duyệt đầy đủ. Yêu cầu có Do Not Track (DNT: 1) hoặc Global Privacy Control (Sec-GPC: 1), bot và tải trước được loại khỏi bộ đếm. Các sàn và đối tác có thể xử lý mã theo dõi theo chính sách riêng của họ.</p>`}
};

export function policyFetch(request) {
 const path = new URL(request.url).pathname.replace(/\/$/, '');
 const page = Object.hasOwn(pages, path) ? pages[path] : null;
 if (!page) return null;
 const headers = {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
 if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405, headers: {...headers, Allow: 'GET, HEAD'}});
 const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${page.title} · JayT</title></head><body><header><a href="/">JayT</a><p>Mỗi ngày chọn đáng tiền.</p></header><main><h1>${page.title}</h1>${page.body}</main><footer><nav aria-label="Chính sách"><a href="/terms">Điều khoản sử dụng</a> · <a href="/privacy">Quyền riêng tư</a></nav></footer></body></html>`;
 return new Response(request.method === 'HEAD' ? null : html, {headers});
}
