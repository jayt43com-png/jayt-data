// 14/12 M1 (TĐH, M7 chấm a8f99def, HOC_TGDD mục 4 C4): làm sạch món deal trước khi ghi.
// 1) Tên: bỏ phần đầu trong ngoặc mang chữ khuyến mãi ("(Mega sale 12.12) Bình..." -> "Bình...").
// 2) Loại: luật so chữ CÓ DẤU (luật 19c) cho các nhóm hay lạc; không có luật thì giữ loại cũ / classifyItemCategory.
// 3) Trùng: cùng sàn + tên chuẩn hóa thì giữ món giảm sâu hơn. Chỉ bỏ món trùng thật (luật 22).
import {classifyItemCategory} from './item-category.mjs';

const B = '(?<![\\p{L}\\p{N}])', E = '(?![\\p{L}\\p{N}])';
const w = (s) => new RegExp(B + '(?:' + s + ')' + E, 'iu');
const NGOAC_KM = /^\s*[([【]([^)\]】]{0,40})[)\]】]\s*[-–:|]?\s*/u;
const CHU_KM = w('sale|mega\\s*sale|siêu\\s*sale|flash\\s*sale|flash|\\d{1,2}\\.\\d{1,2}|black\\s*friday|deal\\s*sốc|giờ\\s*vàng');

export function lamSachTen(title) {
 let t = String(title ?? '').normalize('NFC');
 for (let i = 0; i < 3; i++) {
  const m = NGOAC_KM.exec(t);
  if (!m || !CHU_KM.test(m[1])) break;
  const rest = t.slice(m[0].length);
  if (rest.trim().length < 4) break;
  t = rest;
 }
 return t.trim();
}

// 15/12 M1 (TĐH S27): dòng không phải hàng bán thật: link quà tặng kèm, link bù tiền/phí, dặn khách đừng mua hoặc đừng đánh giá.
// "kèm quà tặng" trong tên món bình thường thì vẫn giữ.
const TEN_RAC = [
 /^\s*(?:đây\s+là\s+)?(?:liên\s+kết|đường\s+link|link)\s+(?:này|quà|bù|chênh|phụ\s+phí|thanh\s+toán|đặt\s+cọc)(?![\p{L}\p{N}])/iu,
 /(?<![\p{L}\p{N}])(?:vui\s+lòng|xin|đừng)\s+(?:không\s+|đừng\s+)?(?:để\s+lại\s+đánh\s+giá|đánh\s+giá\s+khi\s+chưa|đặt\s+(?:mua|hàng)\s+(?:link|liên\s+kết|sản\s+phẩm)\s+này)/iu,
 /^\s*(?:quà\s+tặng\s+)?không\s+(?:bán|đặt\s+mua|đặt\s+hàng)(?![\p{L}\p{N}])/iu,
 /^\s*(?:bù|phụ\s+thu)\s+(?:tiền|chênh\s+lệch|phí|cước)(?![\p{L}\p{N}])/iu
];
export const laTenRac = (ten) => { const t = String(ten ?? '').normalize('NFC'); return TEN_RAC.some(re => re.test(t)); };

// Phụ kiện đi kèm (dán, ốp...) không phải món chính: "Dán kính màn hình iPhone" vẫn là Phụ kiện.
const PHU_KIEN_DAU = /^(?:miếng\s+)?(?:dán|ốp|bao\s+da|kính\s+cường\s+lực|cáp|giá\s+đỡ|túi\s+chống\s+sốc)(?![\p{L}\p{N}])/iu;
const LUAT_LOAI = [
 ['Sách', w('luyện\\s+vẽ|minh\\s+triết|bản\\s+ngã|tiểu\\s+thuyết|truyện\\s+tranh|sách|hbr|harvard\\s+business\\s+review')],
 ['Công nghệ', w('cpu|intel\\s+core\\s+i\\d|core\\s+i[3579]|ryzen\\s*\\d?|rtx\\s*\\d{3,4}|gtx\\s*\\d{3,4}|vga|card\\s+màn\\s+hình|wifi\\s+mesh|mesh\\s+wifi|bộ\\s+phát\\s+wifi|router|dji|action\\s+\\d|camera\\s+hành\\s+trình|gopro|oppo\\s+find|galaxy\\s+z\\s+fold|điện\\s+thoại|laptop|máy\\s+tính\\s+bảng')],
 ['Công nghệ', /^màn\s+hình(?![\p{L}\p{N}])/iu],
 ['Gia dụng', w('hộp\\s+(?:nhựa|thủy\\s+tinh)?\\s*đựng\\s+(?:thực\\s+phẩm|cơm|đồ\\s+ăn)|hộp\\s+cơm')],
 ['Làm đẹp', w('tinh\\s+dầu\\s+(?:xả|sả|tràm|bạc\\s+hà|quế|oải\\s+hương|thiên\\s+nhiên|thơm)')],
 ['Xe & phụ tùng', w('(?:dán\\s+)?trần\\s+xe\\s+hơi|đèn\\s+led\\s+(?:dán\\s+)?(?:trần\\s+)?(?:ô\\s*tô|xe\\s+hơi)')]
];

export function loaiTheoTen(title) {
 const t = String(title ?? '').normalize('NFC');
 if (PHU_KIEN_DAU.test(t)) return 'Phụ kiện';
 for (const [loai, re] of LUAT_LOAI) {
  if (!re.test(t)) continue;
  if (loai === 'Sách' && /(?<![\p{L}\p{N}])(?:kệ|giá|bìa|bọc|đèn|tủ)\s+(?:để\s+|đọc\s+)?sách/iu.test(t)) continue;
  return loai;
 }
 return null;
}

export function mucGiam(x) {
 const r = Number(x?.discountRate ?? x?.discount_rate);
 if (Number.isFinite(r) && r > 0) return r > 1 ? r / 100 : r;
 const goc = Number(x?.listed_price_original ?? x?.listPriceVnd ?? x?.originalPriceVnd), gia = Number(x?.priceVnd ?? x?.price_vnd);
 if (goc > 0 && gia > 0 && goc > gia) return (goc - gia) / goc;
 return 0;
}

// Khong co ten thi khong co khoa: khong bao gio coi la trung.
export const khoaTrung = (x) => { const ten = lamSachTen(x?.title ?? x?.name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return ten ? String(x?.platform ?? '').toLowerCase() + '|' + ten : null; };

// Sửa tại chỗ tên + loại; trả mảng đã gộp trùng (giữ vị trí món đầu của nhóm, nội dung món giảm sâu hơn).
export function lamSachDeals(items, {gop = true} = {}) {
 const dem = {ten: 0, loai: 0, ngan: 0, trung: 0, rac: 0};
 if (!Array.isArray(items)) return {items, dem};
 const truoc = items.length; items = items.filter(x => !laTenRac(x?.title ?? x?.name)); dem.rac = truoc - items.length;
 for (const x of items) {
  if (!x || typeof x !== 'object') continue;
  const key = typeof x.title === 'string' ? 'title' : typeof x.name === 'string' ? 'name' : null;
  if (key) {
   const sach = lamSachTen(x[key]);
   if (sach !== x[key]) { x[key] = sach; dem.ten++; }
   if (typeof x.title_short === 'string') {
    const ngan = lamSachTen(x.title_short);
    const tu = ngan.split(/\s+/).filter(Boolean).length;
    // "HBR ON": tên ngắn cụt còn <= 2 chữ trong khi tên đủ dài hơn -> dùng tên đủ.
    const moi = tu <= 2 && sach.split(/\s+/).length > tu ? sach : ngan;
    if (moi !== x.title_short) { x.title_short = moi; dem.ngan++; }
   }
   const luat = loaiTheoTen(sach);
   const loai = luat ?? (x.category ? null : classifyItemCategory(sach, x.category).category);
   if (loai && loai !== x.category) { x.category = loai; dem.loai++; }
  }
 }
 if (!gop) return {items, dem};
 const vi = new Map(), out = [];
 for (const x of items) {
  if (!x || typeof x !== 'object' || !(x.title || x.name)) { out.push(x); continue; }
  const k = khoaTrung(x);
  if (!vi.has(k)) { vi.set(k, out.length); out.push(x); continue; }
  dem.trung++;
  const i = vi.get(k);
  if (mucGiam(x) > mucGiam(out[i])) out[i] = x;
 }
 return {items: out, dem};
}
