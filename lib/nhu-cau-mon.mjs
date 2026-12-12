// 12/12 M1 (TĐH): danh sách nhu cầu (config/nhu-cau-mon.json) -> món lấy thêm từ bản quét AccessTrade trên mây, có suất riêng trên kệ.
// Chỉ khớp tên và giá; không tự tạo giá, ảnh hay link.
export const TUOI_QUET_MS = 24 * 3600000;
export const SUAT_TOI_DA = 30; // bằng TIKI_PRICE_CHECK_LIMIT: mọi món đều được hỏi lại giá
const SAN = {'tiki.vn': 'tiki'}; // sàn đã có bước hỏi lại giá và còn hàng; thêm sàn khác phải thêm bước đó trước

const chuan = s => ' ' + String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const coTu = (ten, tu) => chuan(ten).includes(chuan(tu));

export function docNhuCau(doc) {
 if (doc?.schema !== 'jayt-nhu-cau-mon-v1' || !Array.isArray(doc.nhu_cau)) throw Error('NHU_CAU_SAI_LUOC_DO');
 const ids = new Set();
 return doc.nhu_cau.map(n => {
  const tu = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim());
  const hopLe = n && /^[a-z0-9-]{3,60}$/.test(n.id ?? '') && !ids.has(n.id) && SAN[n.san] && tu(n.mot_trong) && n.mot_trong.length > 0 &&
   tu(n.bat_buoc ?? []) && tu(n.loai_tru ?? []) && Number.isSafeInteger(n.gia_toi_da_vnd) && n.gia_toi_da_vnd > 0 &&
   Number.isSafeInteger(n.suat) && n.suat > 0 && n.suat <= SUAT_TOI_DA;
  if (!hopLe) throw Error('NHU_CAU_SAI:' + String(n?.id ?? '?').slice(0, 60));
  ids.add(n.id);
  return {...n, bat_buoc: n.bat_buoc ?? [], loai_tru: n.loai_tru ?? [], platform: SAN[n.san]};
 });
}

export function dungNhuCau(row, n) {
 const ten = row?.name ?? row?.title, gia = row?.price_vnd ?? row?.salePrice;
 return typeof ten === 'string' && Number.isSafeInteger(gia) && gia > 0 && gia <= n.gia_toi_da_vnd &&
  n.bat_buoc.every(t => coTu(ten, t)) && n.mot_trong.some(t => coTu(ten, t)) && !n.loai_tru.some(t => coTu(ten, t));
}

// Chỉ nhận khối do máy trên mây quét (<sàn>-b<k>.json). Tệp trọn sàn <sàn>.json do máy nhà ghi: không dùng (luật 21). Quá 24 giờ: bỏ cả khối.
export function chonTuQuet(khoi, n, {now = Date.now()} = {}) {
 const mon = new Map(), boKhoi = [];
 for (const {ten, doc} of khoi) {
  if (!new RegExp('^' + n.san.replaceAll('.', '\\.') + '-b\\d+\\.json$').test(ten)) continue;
  const at = Date.parse(doc?.at);
  if (doc?.domain !== n.san || !Array.isArray(doc.items) || !Number.isFinite(at) || at > now || now - at > TUOI_QUET_MS) { boKhoi.push(ten); continue; }
  for (const x of doc.items) {
   if (!x?.product_id || !dungNhuCau(x, n)) continue;
   const cu = mon.get(String(x.product_id));
   if (!cu || at > cu.at) mon.set(String(x.product_id), {at, x});
  }
 }
 return {mon: [...mon.values()].map(m => m.x).sort((a, b) => b.pct - a.pct || a.price_vnd - b.price_vnd), boKhoi};
}

// Bản quét -> đúng dạng dòng datafeed mà parseDealRow đang kiểm (price = giá gốc, discount = giá bán).
export const dongFeed = x => ({domain: x.domain, product_id: x.product_id, name: x.name, price: x.price_original, discount: x.price_vnd,
 discount_rate: null, image: x.image, url: x.url, aff_link: x.aff_link, cate: x.cate || null, update_time: x.update_time});