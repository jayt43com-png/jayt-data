// 10/12 M5: ưu đãi chuỗi cà phê/đồ ăn còn hạn, có chi nhánh Đà Nẵng, khách lấy được qua đường JayT.
// Trước đây ưu đãi chuỗi chỉ hiện khi danh sách quán có một quán trùng tên chuỗi; danh sách quán chọn lọc (Foody) không có quán chuỗi nên ưu đãi Highlands qua Zalo mất khỏi trang.
// Chỉ nhận ưu đãi có hạn thật (expires_at), đã bắt đầu, có chi nhánh Đà Nẵng và có đường /go của JayT. Không đoán, không viết thêm chữ.
// anh = ảnh mặt tiền thật trong kho studio (/img), nguon_anh = trang gốc của ảnh.
export const GO_CHUOI = Object.freeze({highlands: {zalo: '/go/brand-highlands-zalo', anh: '/img/1d4e23ae9a.webp', nguon_anh: 'https://commons.wikimedia.org/wiki/File:Highlands_Coffee_storefront_DN.JPG', loai: 'danang-coffee'}});
const vnDate = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const clean = (s, n) => typeof s === 'string' && s.trim() && !/[<>]|javascript:/i.test(s) ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '';
export function goCuaUuDai(p) {
 const r = GO_CHUOI[p?.chain_id]; if (!r) return '';
 return r.zalo && /zalo\s*mini\s*app/i.test(String(p.conditions || '')) ? r.zalo : '';
}
export function dnUuDaiChuoi(file, now = Date.now()) {
 const items = Array.isArray(file?.items) ? file.items : [], today = vnDate(now), out = [];
 for (const p of items) {
  const han = String(p?.expires_at || '').slice(0, 10), bd = String(p?.starts_at || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(han) || han < today || (bd && bd > today)) continue;
  const go = goCuaUuDai(p), chi = Array.isArray(p.da_nang_branches) ? p.da_nang_branches.map(b => clean(b, 80)).filter(Boolean).slice(0, 4) : [];
  const badge = clean(p.promo_badge, 60), title = clean(p.title, 120);
  if (!go || !chi.length || !badge || !title || !clean(p.chain_name, 40)) continue;
  const val = (title.match(/giảm\s*\d+\s*[K%]|mua\s*\d+\s*tặng\s*\d+/i)?.[0] || badge.split('·')[0].trim()).replace(/^./, c => c.toUpperCase()).slice(0, 24);
  out.push({id: clean(p.id, 120), chain: p.chain_id, name: clean(p.chain_name, 40), val, line: title, badge,
   dk: clean(p.conditions, 400).split(/(?<=\.)\s+/).filter(Boolean).slice(0, 3), han, chi_nhanh: chi, go, nguon: clean(p.source_url, 200), anh: GO_CHUOI[p.chain_id].anh, nguon_anh: GO_CHUOI[p.chain_id].nguon_anh, loai: GO_CHUOI[p.chain_id].loai});
 }
 return out.slice(0, 12);
}
// Khối đặt vào snapshot: {luc, items}; luc = lúc tệp ưu đãi được dựng, để bước gắn lại (dn-keo-d1) chỉ thay khi mới hơn.
export function dnUuDaiChuoiKhoi(file, now = Date.now()) {
 const items = dnUuDaiChuoi(file, now), luc = Date.parse(file?.generated_at) ? new Date(file.generated_at).toISOString() : new Date(now).toISOString();
 return items.length ? {luc, items} : null;
}
