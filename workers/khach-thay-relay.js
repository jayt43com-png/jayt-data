// 11/12 M3 (TĐH P0 sóng 12.12): cửa chuyển tiếp cho máy đo KHÁCH THẤY.
// jayt43.com trả 403 cho IP GitHub; không mở WAF. Máy đo chạy trên GitHub (Playwright) gọi qua Worker này.
// Chỉ GET/HEAD, chỉ host jayt43.com, cần khóa; không D1, không cron, không phân tích thân trang (CPU ~0).
const HOST = 'jayt43.com';

export function guard(request, key) {
  if (!['GET', 'HEAD'].includes(request.method)) return 405;
  key = String(key || '').trim(); // khóa nạp qua ống lệnh có thể dính \r\n (bài học M2 bbeb949f)
  if (!key || String(request.headers.get('x-jayt-key') || '').trim() !== key) return 401;
  const u = new URL(request.url).searchParams.get('u') || '';
  if (!u.startsWith('/') || u.startsWith('//')) return 400;
  return 0;
}

export default {
  async fetch(request, env) {
    const bad = guard(request, env.KHACH_THAY_KEY);
    if (bad) return new Response(null, {status: bad});
    const target = new URL(new URL(request.url).searchParams.get('u'), 'https://' + HOST);
    if (target.hostname !== HOST) return new Response(null, {status: 400});
    const r = await fetch(target, {
      method: request.method,
      redirect: 'manual',
      headers: {
        'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36 jayt-khach-thay',
        'accept': request.headers.get('accept') || '*/*',
        'accept-language': 'vi-VN,vi;q=0.9',
      },
    });
    const h = new Headers();
    for (const k of ['content-type', 'cache-control', 'location', 'last-modified', 'etag', 'cf-mitigated']) {
      const v = r.headers.get(k);
      if (v) h.set(k, v);
    }
    h.set('x-upstream-status', String(r.status));
    return new Response(request.method === 'HEAD' ? null : r.body, {status: r.status, headers: h});
  },
};
