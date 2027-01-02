// lib/ghi-it-dong.mjs (16/12 M1, TĐH P0: D1 miễn phí 100.000 dòng ghi/ngày, 15/12 hết trần lúc 23:50).
// Món đọc lại mà nội dung khách thấy không đổi thì KHÔNG ghi lại dòng: giờ đọc thật của cả lượt gom vào MỘT dòng jayt_kv 'gio-doc:<nguồn>',
// kv-deals-refresh ghép giờ đó vào khóa deals:<sàn>. Dòng bảng chỉ làm mới khi đã cũ quá LAM_MOI_GIO (Worker quét bảng còn nhận món <= 6 giờ).
// Chỉ ghi giờ cho món lượt này ĐỌC THẬT, không làm mới giờ món chưa đọc lại.
export const LAM_MOI_GIO = {vong: 3, 'cau-noi': 4};
export const GIU_GIO_DOC_MS = 6 * 3600000;
export const KHOA_GIO_DOC = ['gio-doc:vong', 'gio-doc:lazada', 'gio-doc:tiktok', 'gio-doc:tiki'];

// Trường khách thấy hoặc bấm: đổi một trong số này thì ghi ngay. Trường khác (đã bán, lịch sử giá) theo lượt làm mới.
export const TRUONG_KHACH = ['name', 'priceVnd', 'listingPriceVnd', 'discountRate', 'unverifiedDiscount', 'list_over_history', 'discount_label', 'hiddenReason',
 'image', 'goPath', 'affiliateUrl', 'route.aff_link', 'route.destination_url',
 'gtin', 'ean', 'barcode', 'upc', 'productCode', 'variant', 'unit', 'qty', 'condition', 'currency',
 'stock_read_at', 'stock_left', 'inStock', 'outOfStock', 'stock_source', 'status', 'hidden', 'expiresAt',
 'best_coupon.code', 'best_coupon.expires_at', 'price_after_coupon'];
const lay = (p, duong) => duong.split('.').reduce((o, k) => o?.[k], p) ?? null;
export const noiDung = p => JSON.stringify(TRUONG_KHACH.map(k => lay(p, k)));
export const SQL_NOI_DUNG = bang => `json_extract(${bang}.payload, ${TRUONG_KHACH.map(k => `'$.${k}'`).join(', ')})`;

const doc = s => { try { return JSON.parse(s); } catch { return null; } };
const MA = ['best_coupon', 'coupons_applicable', 'price_after_coupon', 'final_price_view'];
const GIA_TREO = ['unverifiedDiscount', 'list_over_history', 'history_peak_vnd', 'discountRate', 'listedDiscountRate'];

// cu.gio_doc = lần đọc thật mới nhất của món (giờ ở bảng có thể cũ hơn vì không đổi thì không ghi): so bản nào mới hơn phải theo giờ này.
// Một món: dòng mới của vòng so với dòng đang có ở bảng. Trả {ghi: dòng cần ghi} hoặc {gio: giờ đọc mới hơn cần nhớ} hoặc {}.
export function xetDong(moi, cu, nowMs, lamMoiGio = LAM_MOI_GIO.vong) {
 const b = cu && doc(cu.payload);
 if (!b) return {ghi: moi};
 const a = doc(moi.payload), docCu = cu.gio_doc > cu.observed_at ? cu.gio_doc : cu.observed_at;
 if (moi.observed_at > docCu) {
  if (noiDung(a) !== noiDung(b) || nowMs - Date.parse(cu.observed_at) >= lamMoiGio * 3600000) return {ghi: moi};
  return {gio: moi.observed_at};
 }
 // Cầu nối hoặc máy khác đã đọc món này mới hơn gói: giữ giá và giờ của bản mới hơn, chỉ đưa thêm mã và cờ giá gạch treo của vòng (cùng giá).
 if (Number(a.priceVnd) !== Number(b.priceVnd)) return {};
 const p = {...b};
 for (const k of MA) if (a[k] === undefined) delete p[k]; else p[k] = a[k];
 if (a.list_over_history && Number(a.listingPriceVnd) === Number(b.listingPriceVnd)) for (const k of GIA_TREO) if (a[k] !== undefined) p[k] = a[k];
 return noiDung(p) === noiDung(b) ? {} : {ghi: {...moi, observed_at: docCu, payload: JSON.stringify({...p, observedAt: docCu})}};
}

export async function ghiGioDoc(query, nguon, gio, nowMs) {
 const key = 'gio-doc:' + nguon;
 if (!KHOA_GIO_DOC.includes(key)) throw Error('GIO_DOC_NGUON_LA');
 if (!Object.keys(gio).length) return 0;
 const cu = doc((await query('SELECT payload FROM jayt_kv WHERE key = ?', [key])).results?.[0]?.payload || '{}')?.ids || {};
 const ids = {};
 for (const [id, at] of [...Object.entries(cu), ...Object.entries(gio)]) if (nowMs - Date.parse(at) <= GIU_GIO_DOC_MS && !(ids[id] > at)) ids[id] = at;
 const iso = new Date(nowMs).toISOString();
 await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
  [key, JSON.stringify({ids}), iso, 'ghi-it-dong', iso]);
 return Object.keys(ids).length;
}

// Giờ đọc mới nhất theo id. Lỗi đọc thì trả rỗng: khi đó dùng giờ ở bảng như cũ.
export async function docGioDoc(query, keys = KHOA_GIO_DOC) {
 const ra = new Map();
 let rows = [];
 try { rows = (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${keys.map(() => '?').join(', ')})`, keys)).results || []; } catch { return ra; }
 for (const r of rows) if (keys.includes(r.key)) for (const [id, at] of Object.entries(doc(r.payload)?.ids || {})) if (!(ra.get(id) > at)) ra.set(id, at);
 return ra;
}

// Ghép giờ vào dòng bảng (không lùi giờ, không gọi lại món đã ẩn, không nhận giờ tương lai).
export function ganGio(rows, gio, nowMs) {
 let gan = 0;
 for (const r of rows) {
  const p = doc(r.payload), at = gio.get(r.id ?? p?.id);
  if (!p || p.hiddenReason || !at || !(at > r.observed_at) || Date.parse(at) > nowMs || r.observed_at < '2000') continue;
  p.observedAt = at; if (p.discountEvidence?.observedAt) p.discountEvidence = {...p.discountEvidence, observedAt: at};
  r.observed_at = at; r.payload = JSON.stringify(p); gan++;
 }
 return gan;
}
