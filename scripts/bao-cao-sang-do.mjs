// 11/12 M3 (TĐH điểm 5): bộ dò báo cáo sáng, chạy kèm deal-floor-check mỗi giờ (không thêm lịch).
// Khóa jayt_kv 'bao-cao-sang:moi-nhat' cũ hơn 26 giờ, hoặc lượt gần nhất không gửi được Telegram -> MỘT Issue nhãn bao-cao-sang;
// tự đóng khi bình thường. Chỉ thoát 1 khi chính bộ dò hỏng (không đọc được D1).
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function xet(row, now) {
  if (!row) return {loi: 'chưa có khóa bao-cao-sang:moi-nhat'};
  const gio = (now - Date.parse(row.generated_at)) / 3600e3;
  if (!(gio <= 26)) return {loi: `báo cáo sáng cũ ${Number.isFinite(gio) ? Math.round(gio) : '?'} giờ (quá 26 giờ)`};
  let gui = null; try { gui = JSON.parse(row.payload).gui; } catch {}
  if (!gui?.ok) return {loi: 'lượt gần nhất không gửi được Telegram: ' + (gui?.loi || 'không rõ')};
  return {loi: null};
}

// 12/12 M3: bộ đếm máy ghé đã từng chạy mà hôm qua không có dòng nào = bộ đếm chết (JayT không ngày nào 0 máy ghé).
export function xetKhach(tu, coHomQua, homQua) {
  return tu && tu <= homQua && !coHomQua ? {loi: `bộ đếm máy ghé không ghi ngày ${homQua} (khóa khach:${homQua} trống)`} : {loi: null};
}

async function main() {
  const {d1Client} = await import('./price-feed-job.mjs');
  const q = d1Client(process.env);
  const row = (await q("SELECT generated_at, payload FROM jayt_kv WHERE key = 'bao-cao-sang:moi-nhat'")).results?.[0] || null;
  const homQua = new Date(Date.now() + 7 * 3600e3 - 86400e3).toISOString().slice(0, 10);
  const tu = (await q("SELECT min(key) AS k FROM jayt_kv WHERE key >= 'khach:2' AND key < 'khach:3'")).results?.[0]?.k?.slice(6) || null;
  const co = !!(await q('SELECT key FROM jayt_kv WHERE key = ?', ['khach:' + homQua])).results?.length;
  const loi = [xet(row, Date.now()).loi, xetKhach(tu, co, homQua).loi].filter(Boolean).join('; ') || null;
  console.log('BAO_CAO_SANG_DO', loi || 'OK');
  const gh = a => execFileSync('gh', a, {encoding: 'utf8'}).trim();
  try {
    try { gh(['label', 'create', 'bao-cao-sang', '--color', 'D93F0B', '--description', 'Báo cáo sáng không chạy hoặc không gửi được']); } catch {}
    const so = gh(['issue', 'list', '--label', 'bao-cao-sang', '--state', 'open', '--json', 'number', '--jq', '.[0].number']);
    if (!loi) { if (so) gh(['issue', 'close', so, '--comment', 'Báo cáo sáng chạy lại bình thường.']); return; }
    if (so) gh(['issue', 'comment', so, '--body', 'Vẫn lỗi: ' + loi]);
    else gh(['issue', 'create', '--label', 'bao-cao-sang', '--title', 'Báo cáo sáng hoặc bộ đếm máy ghé có lỗi', '--body', 'LỖI: ' + loi + '\nChủ: M3. Máy: .github/workflows/bao-cao-sang.yml']);
  } catch (e) { console.error('khong ghi duoc Issue', e.message); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error('BAO_CAO_SANG_DO_HONG', e.message); process.exit(1); });
