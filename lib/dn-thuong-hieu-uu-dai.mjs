// 14/12: hàm thuần kiểm ưu đãi thương hiệu ăn uống Đà Nẵng (không mạng, không đọc tệp).
const VN_OFFSET_MS = 7 * 3600 * 1000;
const TU_CAM = Object.freeze(['sốc', 'hot', 'hoa hồng']);
const HTML_ENTITIES = Object.freeze({
 nbsp: ' ',
 amp: '&',
 lt: '<',
 gt: '>',
 quot: '"',
 apos: "'",
 ndash: '–',
 mdash: '—',
});

const ngayVN = (ms) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);

// Thứ theo giờ Việt Nam (UTC+7): 1 = Chủ nhật, 2..7 = thứ 2..thứ 7.
export function thuVN(ms = Date.now()) {
 const t = Number(ms);
 return Number.isFinite(t) ? new Date(t + VN_OFFSET_MS).getUTCDay() + 1 : NaN;
}

// Kiểm ưu đãi có áp dụng vào ngày VN của mốc ms hay không (không xét truoc_gio).
export function homNay(item, ms = Date.now()) {
 const t = Number(ms);
 if (!item || !item.lich || !Array.isArray(item.lich.thu) || !Number.isFinite(t)) return false;
 if (!item.lich.thu.includes(thuVN(t))) return false;
 const ngay = ngayVN(t);
 if (Array.isArray(item.lich.ngay_tru) && item.lich.ngay_tru.includes(ngay)) return false;
 if (item.tu_ngay && ngay < String(item.tu_ngay).slice(0, 10)) return false;
 if (item.den_ngay && ngay > String(item.den_ngay).slice(0, 10)) return false;
 return true;
}

// Bỏ thẻ HTML, giải mã thực thể cơ bản, gộp khoảng trắng, chữ thường NFC (giữ dấu tiếng Việt).
export function chuanChu(s) {
 return String(s ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&([a-z]+|#\d+|#x[0-9a-f]+);/gi, (m, code) => {
   const k = code.toLowerCase();
   if (Object.prototype.hasOwnProperty.call(HTML_ENTITIES, k)) return HTML_ENTITIES[k];
   if (k.startsWith('#x')) {
    const n = parseInt(k.slice(2), 16);
    return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
   }
   if (k.startsWith('#')) {
    const n = parseInt(k.slice(1), 10);
    return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
   }
   return m;
  })
  .normalize('NFC')
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .trim();
}

// 14/12: kiểm một ưu đãi qua hàm layTrang(url) -> {status, text}; lỗi mạng/chặn -> "giu", không vượt.
// 14/12 M5: trang chặn máy đọc (Popeyes 403) hoặc chỉ dựng chữ bằng JS thì không vượt; người soát mở trang thật ghi kiem_tay (YYYY-MM-DD),
// ưu đãi hiện tối đa 7 ngày kể từ ngày đó rồi tự ẩn. Trang mất (404, 410) thì ẩn ngay dù có kiem_tay.
export const KIEM_TAY_NGAY = 7;
export function kiemTayCon(item, ms = Date.now()) {
 const t = Date.parse(String(item?.kiem_tay || '') + 'T00:00:00+07:00');
 return Number.isFinite(t) && t <= ms && ms - t < KIEM_TAY_NGAY * 864e5;
}
export async function kiemMot(item, layTrang, ms = Date.now()) {
 const kq = await kiemMay(item, layTrang);
 if (!item?.kiem_tay || kq.trang_thai === 'hien' || kq.ly_do === 'trang mất') return kq;
 return kiemTayCon(item, ms) ? {id: kq.id, trang_thai: 'hien', ly_do: `người kiểm ${item.kiem_tay} (máy: ${kq.ly_do})`} : {id: kq.id, trang_thai: 'an', ly_do: 'quá 7 ngày chưa kiểm lại'};
}
async function kiemMay(item, layTrang) {
 const id = String(item?.id || '');
 let res;
 try {
  res = await layTrang(item?.kiem_url);
 } catch (err) {
  const ten = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'TIMEOUT' : (err?.code || 'MANG');
  return {id, trang_thai: 'giu', ly_do: `LOI ${ten}`};
 }
 const status = Number(res?.status);
 if (status === 200) {
  const noiDung = chuanChu(res?.text ?? '');
  const thieu = [];
  for (const chu of item?.chu_kiem || []) {
   const daChuan = chuanChu(chu);
   if (daChuan && !noiDung.includes(daChuan)) thieu.push(chu);
  }
  if (thieu.length === 0) return {id, trang_thai: 'hien', ly_do: ''};
  return {id, trang_thai: 'an', ly_do: `trang đổi nội dung: thiếu ${thieu.join(', ')}`};
 }
 if (status === 404 || status === 410) return {id, trang_thai: 'an', ly_do: 'trang mất'};
 return {id, trang_thai: 'giu', ly_do: `LOI ${Number.isFinite(status) && status > 0 ? status : 'MANG'}`};
}

// Gộp trạng thái cũ và mới: mục "giu" giữ trạng thái cũ (không có cũ thì "an"), còn lại lấy mới.
const gopMotTrangThai = (cu, moi) => (moi === 'giu' ? (cu === 'hien' || cu === 'an' ? cu : 'an') : moi);

export function gopTrangThai(cu, moi) {
 if (typeof moi === 'string') return gopMotTrangThai(typeof cu === 'string' ? cu : cu?.trang_thai, moi);
 if (Array.isArray(moi)) {
  const dsCu = Array.isArray(cu) ? cu : Array.isArray(cu?.items) ? cu.items : [];
  const banDoCu = new Map(dsCu.filter((x) => x && x.id).map((x) => [x.id, x.trang_thai]));
  return moi.map((x) => ({...x, trang_thai: gopMotTrangThai(banDoCu.get(x.id), x.trang_thai)}));
 }
 if (moi && typeof moi === 'object') {
  const ttCu = typeof cu === 'string' ? cu : cu?.trang_thai;
  return {...moi, trang_thai: gopMotTrangThai(ttCu, moi.trang_thai)};
 }
 return gopMotTrangThai(cu, moi);
}

function coTrongSo(soChuoi, chuoi) {
 if (!soChuoi || typeof chuoi !== 'string' || !chuoi) return false;
 if (soChuoi instanceof Set) return soChuoi.has(chuoi);
 if (Array.isArray(soChuoi)) return soChuoi.some((x) => (typeof x === 'string' ? x === chuoi : x?.id === chuoi));
 if (Array.isArray(soChuoi.items)) return soChuoi.items.some((x) => x?.id === chuoi);
 return Object.prototype.hasOwnProperty.call(soChuoi, chuoi);
}

function laUrlCuThe(u) {
 if (typeof u !== 'string') return false;
 try {
  const p = new URL(u);
  return p.protocol === 'https:' && Boolean(p.hostname) && p.pathname !== '/' && p.pathname.length > 1;
 } catch {
  return false;
 }
}

// 14/12: kiểm hợp đồng dữ liệu một ưu đãi thương hiệu; trả mảng lỗi (rỗng = đạt).
export function hopLe(item, soChuoi) {
 if (!item || typeof item !== 'object') return ['mục không hợp lệ'];
 const errs = [];
 if (typeof item.id !== 'string' || !/^[a-z0-9-]+$/.test(item.id)) errs.push('id phải dạng [a-z0-9-]+');
 if (typeof item.chuoi !== 'string' || !coTrongSo(soChuoi, item.chuoi)) errs.push('chuoi không có trong sổ chuoi-go');
 const loi = typeof item.loi === 'string' ? item.loi.trim() : '';
 if (!loi) errs.push('loi không được rỗng');
 else {
  if (loi.length > 70) errs.push('loi vượt quá 70 ký tự');
  const norm = loi.normalize('NFC').toLowerCase();
  for (const w of TU_CAM) {
   if (norm.includes(w)) errs.push(`loi chứa từ cấm "${w}"`);
  }
 }
 if (!laUrlCuThe(item.url_cu_the)) errs.push('url_cu_the phải là https và không phải trang chủ');
 if (!laUrlCuThe(item.kiem_url)) errs.push('kiem_url phải là https và không phải trang chủ');
 if (!Array.isArray(item.chu_kiem) || item.chu_kiem.length < 1 || !item.chu_kiem.every((x) => typeof x === 'string' && x.trim().length > 0)) {
  errs.push('chu_kiem phải có ít nhất 1 chuỗi không rỗng');
 }
 const thu = item.lich?.thu;
 if (!Array.isArray(thu) || thu.length < 1 || !thu.every((n) => Number.isInteger(n) && n >= 1 && n <= 7)) {
  errs.push('lich.thu phải là mảng con khác rỗng của 1..7');
 }
 if (item.da_nang?.ap_dung !== true) errs.push('da_nang.ap_dung phải là true');
 if (!item.chuoi || item.go !== `/go/chuoi-${item.chuoi}`) errs.push('go phải bằng "/go/chuoi-" + chuoi');
 return errs;
}
