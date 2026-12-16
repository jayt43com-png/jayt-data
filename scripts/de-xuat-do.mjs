// 16/12 M1 (luật 24): bộ dò mỗi giờ (chạy kèm deal-floor-check, không thêm lịch): đếm số nhu cầu đề xuất có trong gói khách đang nhận.
// Thiếu so với data/de-xuat.json -> MỘT Issue nhãn de-xuat kèm tên và lý do, tự đóng khi đủ. Chỉ thoát 1 khi chính bộ dò hỏng. Đọc 1 dòng D1 + các món thiếu.
import {execFileSync} from 'node:child_process';
import {docDeXuat, docDongGhim} from '../lib/de-xuat-goi.mjs';
import {idsGhim} from '../lib/de-xuat.mjs';

export function soatDeXuat(goi, doc, rows = [], now = Date.now()) {
 const s = goi?.snapshot ?? goi, ke = (s?.shelves || []).find(x => x?.id === 'deals')?.items || [], co = new Set(ke.filter(x => x?.de_xuat?.vi_sao).map(x => x.de_xuat.nhu_cau)), kho = new Map(rows.map(r => [r.id, r]));
 const viMon = id => { if (ke.some(x => x?.id === id)) return 'có trong kệ'; const r = kho.get(id); return !r ? 'không có ở kho' : r.hiddenReason ? 'bị ẩn: ' + r.hiddenReason : 'kho đọc giá ' + Math.round((now - Date.parse(r.giaLuc)) / 3600e3) + ' giờ trước'; };
 const thieu = doc.de_xuat.filter(m => !co.has(m.nhu_cau)).map(m => ({nhu_cau: m.nhu_cau, id: m.chon.id, vi: 'món chọn ' + viMon(m.chon.id) + '; món so ' + m.so_voi.map(x => viMon(x.id)).join(', ')}));
 return {hien: doc.de_xuat.length - thieu.length, tong: doc.de_xuat.length, thieu, goi: s?.generatedAt || null};
}

if (process.argv[1]?.endsWith('de-xuat-do.mjs')) try {
 const {d1Client} = await import('./price-feed-job.mjs'), q = d1Client(process.env), doc = await docDeXuat();
 const dong = (await q('SELECT payload FROM site_snapshot_current WHERE id = 1')).results?.[0]; if (!dong) throw Error('KHONG_CO_GOI');
 const goi = JSON.parse(dong.payload); let r = soatDeXuat(goi, doc);
 if (r.thieu.length) { const ten = new Set(r.thieu.map(x => x.nhu_cau)); r = soatDeXuat(goi, doc, await docDongGhim(q, idsGhim({de_xuat: doc.de_xuat.filter(m => ten.has(m.nhu_cau))}))); }
 console.log(`DE_XUAT_DO ${r.hien}/${r.tong} gói ${r.goi}` + r.thieu.map(x => '\n- ' + x.nhu_cau + ' (' + x.id + '): ' + x.vi).join(''));
 if (process.argv.includes('--issue')) try {
  const gh = a => execFileSync('gh', a, {encoding: 'utf8'}).trim(), N = 'de-xuat';
  try { gh(['label', 'create', N, '--color', 'D93F0B', '--description', 'Nhu cầu đề xuất thiếu trong gói khách']); } catch {}
  const so = gh(['issue', 'list', '--label', N, '--state', 'open', '--json', 'number', '--jq', '.[0].number']);
  const than = `Khách thấy ${r.hien}/${r.tong} nhu cầu (gói ${r.goi}).\n` + r.thieu.map(x => `- ${x.nhu_cau} (${x.id}): ${x.vi}`).join('\n') + '\n\nMón hết bán hoặc tăng giá: TĐH chọn món khác trong data/de-xuat.json, máy không tự thay. Chủ: M1.';
  if (!r.thieu.length) { if (so) gh(['issue', 'close', so, '--comment', `Đủ ${r.hien}/${r.tong} nhu cầu.`]); }
  else if (so) gh(['issue', 'edit', so, '--body', than]); else gh(['issue', 'create', '--label', N, '--title', 'Đề xuất của JayT thiếu nhu cầu', '--body', than]);
 } catch (e) { console.log('::warning::khong ghi duoc Issue ' + String(e.message).slice(0, 120)); }
} catch (e) { console.error('DE_XUAT_DO_HONG', String(e?.message || e).slice(0, 200)); process.exit(1); }