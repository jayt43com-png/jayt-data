// 15/12 M1 (TĐH: Lazada trên jayt43.com 36 món trong khi D1 có 186). Worker production chỉ nhận ảnh Lazada từ lzd-img-global.slatic.net
// (LIVE_MULTI_IMG_RE và CSP), món có ảnh ở máy chủ khác của Lazada bị bỏ cả món. Cùng tệp ảnh có sẵn ở máy chủ được nhận:
// *.slatic.net/p/<tệp> = /g/p/<tệp>; filebroker-cdn.lazada.vn/kf/<tệp> = /kf/<tệp>. Đo 15/12: 188/188 ảnh trả 200, xem 4 cặp cùng hình, cùng cỡ.
// Dạng khác thì giữ nguyên, không đoán.
const NHAN = 'https://lzd-img-global.slatic.net';
export function anhLazada(url) {
 let u; try { u = new URL(String(url ?? '')); } catch { return url; }
 if (u.protocol !== 'https:' || u.search || u.hash) return url;
 if (/^[a-z]{2}-(?:live|test)(?:-\d+)?\.slatic\.net$/.test(u.hostname) && /^\/p\/[A-Za-z0-9_.-]+$/.test(u.pathname)) return NHAN + '/g' + u.pathname;
 if (u.hostname === 'filebroker-cdn.lazada.vn' && /^\/kf\/[A-Za-z0-9_.-]+$/.test(u.pathname)) return NHAN + u.pathname;
 return url;
}
