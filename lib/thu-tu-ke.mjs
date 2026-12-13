// lib/thu-tu-ke.mjs (13/12 M1, TĐH: kệ deal jayt43.com 0 món Lazada). Worker go-live-1 đọc
//   SELECT payload FROM live_deals_multi WHERE observed_at > now-6h ORDER BY rowid LIMIT 800
// nên sàn ghi sau cùng bị cắt hết khi bảng có hơn 800 món tươi (đo 09:59Z: 1.911 món, Lazada hạng 1.571-1.911 -> 0 món).
// Sửa phía dữ liệu: sàn có dưới `san` món trong 800 dòng đầu thì đưa món giảm sâu nhất của sàn đó lên đầu bằng rowid nhỏ hơn.
// Không xóa, không sửa nội dung dòng nào. Kệ vẫn 800 chỗ: món đưa lên thay chỗ món của sàn đang dư nhiều nhất.
// 13/12 (TĐH): kệ đủ 146 món TikTok nhưng 0 món giảm >= 30%, vì 23 món TikTok có giá gốc cùng trang (SAME_LISTING) nằm sau 800.
// Nên ngoài số món, mỗi sàn còn cần món giảm >= SAU_KE% trong kệ: món giảm sâu của sàn chưa đủ được đưa lên trước, thay món giảm nông.
export const TRAN_KE = 800, GIO_KE = 6, SAN_KE = 100, SAU_KE = 30;

// rows: [{id, platform, rowid, observed_at, giam}] -> {truoc, sau, dua: [{id, rowid}]}
export function xepKe(rows, {now = Date.now(), tran = TRAN_KE, san = SAN_KE, gio = GIO_KE, rowidNho = null} = {}) {
  const tuoi = rows.filter((r) => Number.isSafeInteger(r.rowid) && now - Date.parse(r.observed_at) < gio * 3600e3).sort((a, b) => a.rowid - b.rowid);
  const dem = (ds) => { const c = {}; for (const r of tuoi) c[r.platform] ??= 0; for (const r of ds.slice(0, tran)) c[r.platform]++; return c; };
  const truoc = dem(tuoi);
  if (tuoi.length <= tran) return {truoc, sau: truoc, dua: []};
  const cuoi = tuoi.at(-1).id; // Worker lấy published_at của dòng rowid lớn nhất làm mốc phiên bản: không dời dòng này
  let ds = tuoi; const dua = [];
  // Đưa một sàn lên có thể đẩy sàn khác xuống dưới mức tối thiểu: lặp tới khi mọi sàn đủ (có chặn số vòng).
  for (let vong = 0; vong < 20; vong++) {
    const c = dem(ds), sauTran = ds.slice(tran);
    const sau = {}; for (const r of ds.slice(0, tran)) if (Number(r.giam) >= SAU_KE) sau[r.platform] = (sau[r.platform] || 0) + 1;
    const len = Object.keys(c).flatMap((p) => {
      const co = sauTran.filter((r) => r.platform === p && r.id !== cuoi).sort((a, b) => (Number(b.giam) || 0) - (Number(a.giam) || 0) || a.rowid - b.rowid);
      const nSau = Math.max(0, Math.min(san - (sau[p] || 0), co.filter((r) => Number(r.giam) >= SAU_KE).length)); // món sâu đứng đầu co
      return co.slice(0, Math.max(nSau, san - c[p]));
    });
    if (!len.length) break;
    const bo = new Set(len.map((r) => r.id)); dua.push(...len);
    ds = [...len, ...ds.filter((r) => !bo.has(r.id))];
  }
  const day = Math.min(rowidNho ?? Infinity, tuoi[0].rowid);
  // Món đưa lên sau cùng đứng trước nhất, khớp thứ tự vừa mô phỏng.
  const id = new Set(dua.map((r) => r.id)), thuTu = ds.filter((r) => id.has(r.id));
  return {truoc, sau: dem(ds), dua: thuTu.map((r, i) => ({id: r.id, rowid: day - thuTu.length + i}))};
}

// Xếp rồi ghi. Mốc rowid lấy theo CẢ bảng (1 dòng đọc): món cũ quá 6 giờ hay dòng ẩn có thể mang rowid nhỏ hơn món tươi,
// lấy mốc theo món tươi thì UPDATE trùng rowid và bị từ chối. Không cần đưa món nào thì không đọc thêm.
export async function canBangKe(query, rows, opt = {}) {
  let x = xepKe(rows, opt);
  if (!x.dua.length) return {truoc: x.truoc, sau: x.sau, dua: 0, ghi: 0};
  const nho = (await query('SELECT MIN(rowid) AS nho FROM live_deals_multi')).results?.[0]?.nho;
  if (!Number.isSafeInteger(nho)) throw Error('KHONG_DOC_DUOC_MIN_ROWID');
  x = xepKe(rows, {...opt, rowidNho: nho});
  const ghi = await ghiThuTu(query, x.dua);
  if (ghi !== x.dua.length) throw Error(`GHI_THIEU ${ghi}/${x.dua.length}`);
  return {truoc: x.truoc, sau: x.sau, dua: x.dua.length, ghi};
}

export async function ghiThuTu(query, dua) {
  let ghi = 0;
  for (let i = 0; i < dua.length; i += 30) { // D1 tối đa 100 tham số mỗi câu: 3 x 30
    const p = dua.slice(i, i + 30);
    const r = await query(`UPDATE live_deals_multi SET rowid = CASE id ${p.map(() => 'WHEN ? THEN ?').join(' ')} END WHERE id IN (${p.map(() => '?').join(', ')})`, [...p.flatMap((x) => [x.id, x.rowid]), ...p.map((x) => x.id)]);
    ghi += Number(r?.meta?.changes ?? 0);
  }
  return ghi;
}
