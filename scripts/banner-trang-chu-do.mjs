// 12/12 M1: bộ dò khóa 'banner:trang-chu', chạy kèm deal-floor-check mỗi giờ (không thêm lịch), tách khỏi job ghi để thấy được khi job ghi chết.
// Lỗi -> MỘT Issue nhãn banner-trang-chu, tự đóng khi đạt. Chỉ thoát 1 khi chính bộ dò hỏng (không đọc được D1). Đọc 7 dòng jayt_kv.
import {execFileSync} from 'node:child_process';
import {laWebp} from '../lib/anh-mon.mjs';
import {KHOA_BANNER, xetBanner} from '../lib/banner-tam.mjs';

const {d1Client} = await import('./price-feed-job.mjs');
try {
  const rows = (await d1Client(process.env)("SELECT key, payload FROM jayt_kv WHERE (key >= 'deals:' AND key < 'deals;') OR key IN (?, 'trang-chu:chon')", [KHOA_BANNER])).results || [];
  let p = null, chon = null; const ke = [];
  for (const r of rows) { const j = JSON.parse(r.payload); if (r.key === KHOA_BANNER) p = j; else if (r.key === 'trang-chu:chon') chon = j; else ke.push(...(j.items || [])); }
  const loi = xetBanner(p, ke, Date.now(), chon);
  // Ảnh tách nền phải tải được thật từ nhánh anh-mon (nơi Worker đọc), đúng webp, dưới 60 KB.
  for (const duong of new Set([...(p?.tam || []), ...(p?.du_phong || [])].flatMap((t) => t.mon).map((m) => m.anh_tach).filter(Boolean))) {
    const ten = duong.split('/').pop(), r = await fetch('https://raw.githubusercontent.com/jayt43com-png/jayt-data/anh-mon/img/' + ten, {signal: AbortSignal.timeout(10000)}).catch(() => null), b = r?.ok ? Buffer.from(await r.arrayBuffer()) : null;
    if (!b || !laWebp(b) || b.length > 61440) loi.push(`ảnh tách nền không tải được: ${ten} ${r ? r.status : 'lỗi mạng'} ${b?.length ?? 0} byte`);
  }
  console.log('BANNER_TRANG_CHU_DO', loi.length ? loi.join(' | ') : `OK ${p.tam.length} tam, ${p.tam.flatMap((t) => t.mon).length} mon`);
  if (process.argv.includes('--issue')) try {
    const gh = (a) => execFileSync('gh', a, {encoding: 'utf8'}).trim(), N = 'banner-trang-chu';
    try { gh(['label', 'create', N, '--color', 'D93F0B', '--description', 'Banner trang chủ cũ, thiếu tấm hoặc lệch giá']); } catch {}
    const so = gh(['issue', 'list', '--label', N, '--state', 'open', '--json', 'number', '--jq', '.[0].number']), than = loi.map((l) => '- ' + l).join('\n') + '\n\nChủ: M1. Máy: .github/workflows/chon-mon-trang-chu.yml';
    if (!loi.length) { if (so) gh(['issue', 'close', so, '--comment', 'Banner trang chủ đạt lại.']); }
    else if (so) gh(['issue', 'edit', so, '--body', than]);
    else gh(['issue', 'create', '--label', N, '--title', 'Banner trang chủ cần soát', '--body', than]);
  } catch (e) { console.log('::warning::khong ghi duoc Issue ' + String(e.message).slice(0, 120)); }
} catch (e) { console.error('BANNER_TRANG_CHU_DO_HONG', e.message); process.exit(1); }