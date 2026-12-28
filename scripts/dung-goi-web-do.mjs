// 19/12 M6: bộ dò tuổi các gói dung-san:* mà jayt43.com trả cho khách. Chạy kèm deal-floor-check mỗi giờ, tách khỏi job ghi để thấy được khi job ghi chết.
// Gói cũ quá 90 phút hoặc thiếu -> MỘT Issue nhãn goi-dung-san, tự đóng khi đạt. Chỉ thoát 1 khi chính bộ dò không đọc được D1.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const GOI = ['snapshot', 'lite', 'lite-chu', 'ke-deals', 'commerce', 'muc-luc', 'deal-th', 'san', 'san-now', 'san-now-gon', 'home-chon', 'anh-cat', 'chu', 'banner', 'ma', 'trang-ma-shopee', 'trang-ma-tiki', 'sitemap'].flatMap((x) => [`dung-san:${x}:dl3ck`, `dung-san:${x}:dl3k`]).concat([...'0123456789abcdef'].map((x) => `dung-san:go-${x}:dl3`));
export function xetTuoi(rows, now, tranPhut = 90) {
  const by = new Map(rows.map((r) => [r.key, Date.parse(r.updated_at)])), loi = [];
  for (const k of GOI) { const at = by.get(k); if (!Number.isFinite(at)) loi.push(`${k}: chưa có`); else if (at > now) loi.push(`${k}: giờ tương lai`); else if (now - at > tranPhut * 60000) loi.push(`${k}: cũ ${Math.round((now - at) / 60000)} phút`); }
  return loi;
}

async function chay() {
  const { CLOUDFLARE_ACCOUNT_ID: tk, CLOUDFLARE_API_TOKEN_V3: khoa, CLOUDFLARE_DATABASE_ID: db } = process.env;
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(tk)}/d1/database/${encodeURIComponent(db)}/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${khoa}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: "SELECT key, updated_at FROM jayt_kv WHERE key >= 'dung-san:' AND key < 'dung-san;'", params: [] }), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => null); if (!r.ok || !j?.success) throw new Error('D1_' + r.status);
  const loi = xetTuoi(j.result[0].results, Date.now()); console.log('GOI_DUNG_SAN_DO', loi.length ? loi.join(' | ') : `OK ${GOI.length} goi`);
  if (!process.argv.includes('--issue')) return;
  try {
    const gh = (a) => execFileSync('gh', a, { encoding: 'utf8' }).trim(), N = 'goi-dung-san';
    try { gh(['label', 'create', N, '--color', 'D93F0B', '--description', 'Gói dựng sẵn cho khách cũ quá 90 phút hoặc thiếu']); } catch {}
    const so = gh(['issue', 'list', '--label', N, '--state', 'open', '--json', 'number', '--jq', '.[0].number']);
    const than = loi.map((l) => '- ' + l).join('\n') + '\n\nChủ: M6. Leo thang: TĐH. Máy: .github/workflows/dung-goi-web.yml. Quá 100 phút thì Worker tự dựng và dễ bị Cloudflare cắt (1102).';
    if (!loi.length) { if (so) gh(['issue', 'close', so, '--comment', 'Gói dựng sẵn đã mới lại.']); }
    else if (so) gh(['issue', 'edit', so, '--body', than]);
    else gh(['issue', 'create', '--label', N, '--title', 'Gói dựng sẵn cho khách bị cũ', '--body', than]);
  } catch (e) { console.log('::warning::khong ghi duoc Issue ' + String(e.message).slice(0, 120)); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) chay().catch((e) => { console.error('GOI_DUNG_SAN_DO_HONG', String(e.message).slice(0, 80)); process.exitCode = 1; });
