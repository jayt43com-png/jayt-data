// 13/12 M2 (TĐH P0, luật 22): gói site_snapshot_current vượt trần 3,3 MiB (vòng 49055765567). Phần chỉ vòng dữ liệu đọc (packed, resolver.links,
// resolver.catalog; ~318 KB) sang khóa jayt_kv goi-phu:<generatedAt>. Worker go-live-1 và go-live-3 chỉ đọc resolver.generatedAt nên không phải sửa.
// Thứ tự ghi: khóa phụ TRƯỚC, dòng gói SAU; giữ khóa của gói trước để snapshot-probe trả gói cũ vẫn còn phần phụ.
export const TIEN_TO = 'goi-phu:';
const GHI = "INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, 'jayt-data/goi-phu', ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at";

// Tách tại chỗ; trả phần phụ hoặc null khi không có gì để tách. Thiếu generatedAt thì không tách (không có khóa để tìm lại).
export function tachPhu(goi) {
 const luc = goi?.snapshot?.generatedAt;
 if (typeof luc !== 'string' || !goi.resolver || typeof goi.resolver !== 'object' || goi.phu) return null;
 const phu = {generatedAt: luc};
 if (typeof goi.packed === 'string') { phu.packed = goi.packed; delete goi.packed; }
 for (const k of ['links', 'catalog']) if (Array.isArray(goi.resolver[k])) { phu[k] = goi.resolver[k]; delete goi.resolver[k]; }
 if (Object.keys(phu).length === 1) return null;
 goi.phu = TIEN_TO + luc;
 return phu;
}
// Dựng lại gói đầy đủ, không sửa gói vào.
export function ghepPhu(goi, phu) {
 if (!goi?.phu || !phu) return goi;
 const {phu: _, ...g} = goi, {generatedAt, packed, ...bang} = phu;
 return {...g, ...(packed ? {packed} : {}), resolver: {...g.resolver, ...bang}};
}
// Thiếu khóa hoặc lệch giờ: gói còn packed (kiểu cũ) thì đọc packed, không thì NÉM LỖI. Phần này giữ dữ liệu vòng trước nên không được coi là rỗng.
export async function docPhu(query, goi) {
 if (!goi?.phu) return null;
 const r = ((await query('SELECT payload FROM jayt_kv WHERE key = ?', [goi.phu])).results || [])[0];
 let phu = null; try { phu = r ? JSON.parse(r.payload) : null; } catch {}
 if (phu && phu.generatedAt === goi.snapshot?.generatedAt) return phu;
 if (typeof goi.packed === 'string') return null;
 const ma = phu ? 'GOI_PHU_LECH_GIO' : 'GOI_PHU_THIEU';
 console.error('::error::' + ma + ' ' + goi.phu);
 throw Object.assign(Error(ma + ':' + goi.phu), {code: ma});
}
export const docGoiDu = async (query, goi) => ghepPhu(goi, await docPhu(query, goi));
// Ghi rồi đọc lại; không khớp từng ký tự thì ném lỗi để dòng gói không được ghi.
export async function ghiPhu(query, phu, now = new Date().toISOString()) {
 const key = TIEN_TO + phu.generatedAt, text = JSON.stringify(phu);
 await query(GHI, [key, text, phu.generatedAt, now]);
 if (((await query('SELECT payload FROM jayt_kv WHERE key = ?', [key])).results || [])[0]?.payload !== text) throw Object.assign(Error('GOI_PHU_DOC_LAI_LECH:' + key), {code: 'GOI_PHU_DOC_LAI_LECH'});
}
// Chỉ giữ khóa của gói vừa ghi và gói ngay trước.
export const donPhu = (query, giu) => { const k = giu.filter(Boolean); return query(`DELETE FROM jayt_kv WHERE key >= 'goi-phu:' AND key < 'goi-phu;' AND key NOT IN (${k.map(() => '?').join(',')})`, k); };
