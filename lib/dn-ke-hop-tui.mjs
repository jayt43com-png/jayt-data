// 11/12 M5 (P0 dnk production): giao dien jayt-go-live-1 chi doc shelves danang-places / danang-coffee
// va xep quan co gia hop tui (an <= 100K, ca phe <= 60K) len dau. Quan OSM trong shelves khong co gia,
// Highlands khong co venue_promos -> 6 quan dau khong hop tui, nut Zalo khong hien.
// Ham nay gan vao goi D1 moi vong may (dn-keo-d1.mjs):
//  (1) quan chon loc dnQuan (Foody, co gia, anh, gio, con han) vao dung ke, danh dau dn_quan de lan sau thay moi;
//  (2) uu dai chuoi con han (dnUuDaiChuoi: Highlands qua Zalo...) vao venue_promos cua quan cung chuoi tren ke.
// Khong bot quan nao dang co tren ke (so quan khong duoc roi).
const KE = ['danang-places', 'danang-coffee'];
const chu = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
const ngan = s => String(s ?? '').split(/\s+[-–—|]\s+/)[0].trim();

function keCuaSnap(snap, id) {
 const sh = snap?.shelves;
 if (Array.isArray(sh)) return sh.find(r => r && r.id === id) || null;
 return sh && sh[id] ? sh[id] : null;
}

// 12/12 M2: so diem (attachReviews) tra theo id quan cu, quan dnq moi len ke chi mang diem trong cau chu review_note -> khach thay 0 diem.
// Diem + so luot lay thang tu dong Foody da kiem; thieu diem, thieu luot hay link khong phai Foody thi khong gan.
export function diemFoody(q) {
 const score = +q?.rating_avg, count = +q?.review_count, url = String(q?.rating_source_url || '');
 if (!(score > 0 && score <= 10) || +q?.rating_scale !== 10 || !(Number.isInteger(count) && count > 0) || !/^https:\/\/www\.foody\.vn\/da-nang\//.test(url)) return {};
 return {review: {provider: 'FOODY', score, scale: 10, count, url, observedAt: q.rating_observed_at || q.observed_at}};
}

// 12/12 TĐH (M5 chuyển, ghi trong phan-cong): điểm Foody không vào gói production; giao diện tự ẩn dòng điểm khi thiếu.
// Bỏ điểm, số lượt, link điểm, câu "Foody x/10" và review provider FOODY; giữ ảnh, giá, giờ (nguồn Foody vẫn ghi ở source).
const DIEM_FOODY = ['rating_avg', 'rating_scale', 'review_count', 'rating_source_url', 'rating_observed_at'];
export function boDiemFoody(it) {
 if (!it || typeof it !== 'object') return it;
 const coNote = /^Foody\b/i.test(String(it.review_note || '')), coRv = String(it.review?.provider || '').toUpperCase() === 'FOODY';
 if (!coNote && !coRv && !DIEM_FOODY.some(k => k in it)) return it;
 const y = {...it};
 for (const k of DIEM_FOODY) delete y[k];
 if (coNote) delete y.review_note;
 if (coRv) delete y.review;
 return y;
}

// 18/12 M5 (P0): Foody chan may tu 10/12 (HTTP 403), ca 30 quan cung qua han 7 ngay mot luc -> ke roi 39 -> 24, goi khong ghi duoc.
// Qua han doc lai thi theo dung luat san co cua quan ca phe (lib/danang-menu.mjs, 09/12): con 30 ngay chi giu ten, dia chi, gio, anh;
// BO gia cu. observed_at giu nguyen gio doc that. Qua 30 ngay thi bo han.
export const GIU_QUA_HAN_NGAY = 30;
export function quanConGiu(q, now = Date.now()) {
 const han = Date.parse(q?.expires_at);
 if (!q || !Number.isFinite(han)) return null;
 if (han > now) return q;
 const het = han + GIU_QUA_HAN_NGAY * 86400000;
 if (het <= now) return null;
 const {price_range, priceVnd, ...con} = q;
 return {...con, gia_qua_han: true, expires_at: new Date(het).toISOString()};
}

// 18/12 M5 (P0): nguon gia thu hai cho ke quan an: khoi danangMenu (bao, trang du lich; may doc lai thu 2, thu 5). Chi nhan quan ma luot doc lai
// con THAY gia tren trang nguon (giaSoat: id -> gio soat, lib/danang-menu.mjs giaDaSoat), con han, khong phai nguon chi de tham khao.
export function menuLenKe(m, shelfId, now = Date.now(), giaSoat = new Map()) {
 const p = m?.price_range, luc = giaSoat.get(m?.id), doc = Date.parse(luc);
 if (!m?.id || !m.name || m.shelf !== shelfId || m.verified !== true || m.reference_only || !(+p?.min_vnd > 0) || !(doc <= now) || !(Date.parse(m.expires_at) > now)) return null;
 return {
  id: `${shelfId}:${m.id}`, ...(m.venueId ? {venueId: m.venueId} : {}), dn_menu: true,
  title: ngan(m.name), name_vi: m.name, address: m.address, place_type: m.place_type,
  ...(m.image ? {image: m.image} : {}), ...(m.open_label ? {open_label: m.open_label} : {}), ...(Array.isArray(m.dishes) && m.dishes.length ? {dishes: m.dishes.slice(0, 3)} : {}),
  price_range: {min_vnd: +p.min_vnd, max_vnd: +p.max_vnd || null, unit: p.unit, source_url: p.source_url, observedAt: luc},
  source: {label: new URL(m.source_url).hostname.replace(/^www\./, ''), url: m.source_url, checkedAt: luc},
  expires_at: m.expires_at, expiresAt: m.expires_at
 };
}

export function quanLenKe(q, shelfId) {
 const min = +q?.price_range?.min_vnd || 0;
 return {
  // goi D1 co tran 3,3 MiB: chi giu truong giao dien doc (ten, anh + nguon anh, dia chi, quan, gio, gia, nhan xet, nguon, han)
  id: `${shelfId}:dnq:${q.id}`, venueId: String(q.id), dn_quan: true,
  title: ngan(q.name_vi || q.name), name_vi: q.name_vi || q.name,
  image: q.image, imageSource: q.imageSource,
  address: q.address, district: q.district, open_label: q.open_label,
  ...(min ? {price_range: {min_vnd: min, max_vnd: +q.price_range?.max_vnd || min}} : {gia_qua_han: true}),
  // Worker (currentSnapshotForWeb) chi giu mon co source.checkedAt <= now va expiresAt > now
  ...(/^Foody\b/i.test(String(q.review_note || '')) ? {} : {review_note: q.review_note}), source: {label: 'foody.vn', url: q.source_url, checkedAt: q.observed_at || q.price_range?.observedAt},
  expires_at: q.expires_at, expiresAt: q.expires_at
 };
}

export function uuDaiChoQuan(o, now = Date.now()) {
 const han = Date.parse(String(o?.han || '') + 'T23:59:59+07:00');
 if (!o?.chain || !o?.badge || !(han > now)) return null;
 return {chain_id: o.chain, chain_name: o.name, promo_badge: o.badge, title: o.line,
  conditions: (Array.isArray(o.dk) ? o.dk.join(' ') : '') + (/zalo/.test(String(o.go)) ? ' Lấy mã qua Zalo mini app.' : ''),
  goPath: /^\/go\//.test(String(o.go || '')) ? o.go : '', expires_at: o.han, source_url: o.nguon, ganTu: 'dnUuDaiChuoi'};
}

// Tra ve so thay doi (0 = khong doi).
// giaChuoi: [{ten, min, max, url}] tu data/danang/cafe_28.json (Foody, da kiem) — gan cho quan chuoi co uu dai ma chua co gia,
// de giao dien khong day quan co uu dai ra sau 24 the dau.
export function giaTuCafe28(rows) {
 return (Array.isArray(rows) ? rows : []).filter(r => r?.verified && +r.price_per_cup_min_vnd > 0 && r.source_url)
  .map(r => ({ten: chu(r.name), min: +r.price_per_cup_min_vnd, max: +r.price_per_cup_max_vnd || +r.price_per_cup_min_vnd, url: r.source_url}));
}
// Gio mo cua MOI NGAY dang "06:30-23:30", "Mo-Su 07:00-23:30", "07:00-14:00,17:00-22:00" -> "06:30 - 23:30" (nhieu khung noi bang ", ").
// Co gioi han ngay (Mo-Fr, nghi thu...) thi tra null: khong doan.
export function khungMoiNgay(oh) {
 const s = String(oh || '').trim().replace(/^Mo-Su\s+/i, '');
 if (!s || /[A-Za-z]/.test(s)) return null;
 const parts = s.split(/\s*[,;]\s*/);
 const out = [];
 for (const p of parts) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-4]):([0-5]\d)$/.exec(p);
  if (!m) return null;
  out.push(`${m[1]}:${m[2]} - ${m[3] === '24' ? '00' : m[3]}:${m[4]}`);
 }
 return out.length ? out.join(', ') : null;
}

// 13/12 M2 (M5 báo): mục "Giá" của Foody là khoảng giá CẢ QUÁN (Highlands Điện Biên Phủ "Từ 9.000đ đến 65.000đ"), không phải giá một ly.
// Chuỗi có bảng giá đồ uống chính hãng thì dùng giá đó, cùng số bản xuất đang dùng cho menu:w6-highlands-* (29.000–59.000đ/ly).
export const GIA_CHINH_HANG = Object.freeze([{ten: 'highlands coffee', min: 29000, max: 59000, url: 'https://www.highlandscoffee.com.vn/'}]);
// 13/12 TĐH P0 (vòng 49064731977 giữ gói "quan co gia 31 < 32"): kệ OSM lấy 24 quán đang mở xếp theo mã, ban ngày 216 quán mở
// nên Highlands (giá chính hãng) rơi khỏi kệ quán ăn, đêm 67 quán mở thì lọt vào -> số quán có giá đổi theo giờ chạy vòng.
// Chọn 24 quán mỗi kệ: mỗi chuỗi có giá chính hãng giữ MỘT chỗ ở mỗi kệ trước (mở hay đóng, giao diện ghi giờ mở lại),
// còn lại như cũ: đang mở trước, rồi theo mã. Không thêm quán, không bịa giá.
// 18/12 M5 (P0): tranh = ten quan se duoc ganKe gan vao ke (Foody, quan co gia tu bao). Quan OSM trung ten nhuong cho cho quan ke tiep,
// de tong so quan va so quan co gia khong doi theo gio chay vong (trung ten thi ke hut 1 -> cong giu ca goi).
export const tenKe = name => chu(ngan(name));
export function chonQuanOsm(venues, keOf, cap = 24, tranh = new Set()) {
 const out = {'danang-coffee': [], 'danang-places': []}, giu = new Set();
 const chuoi = v => GIA_CHINH_HANG.find(r => chu(v?.name).startsWith(r.ten));
 const theoMa = (a, b) => String(a.id).localeCompare(String(b.id)), moTruoc = (a, b) => Number(Boolean(b.hours?.closesAt)) - Number(Boolean(a.hours?.closesAt)) || theoMa(a, b);
 for (const v of [...venues].filter(chuoi).sort(moTruoc)) {
  const k = keOf(v), r = chuoi(v);
  if (!out[k] || out[k].some(x => chuoi(x) === r) || out[k].length >= cap) continue;
  out[k].push(v); giu.add(v.id);
 }
 // 13/12 M5: hai điểm OSM cùng tên (Olivia Pizza 11906566169/11906566170) chiếm 2 chỗ, trang gộp thẻ trùng tên
 // nên khách thấy bớt 1 quán (94 -> 93); mỗi tên chỉ một chỗ mỗi kệ, chỗ thừa nhường quán kế tiếp
 const ten = v => chu(v?.name);
 for (const v of [...venues].sort(moTruoc)) {
  const k = keOf(v);
  if (giu.has(v.id) || !out[k] || out[k].length >= cap || tranh.has(tenKe(v?.name)) || (ten(v) && out[k].some(x => ten(x) === ten(v)))) continue;
  out[k].push(v);
 }
 // giữ thứ tự cũ trong kệ: đang mở trước, rồi theo mã
 for (const k of Object.keys(out)) out[k].sort(moTruoc);
 return out;
}
export function ganKe(snap, now = Date.now(), {giaChuoi = [], giaSoat = new Map()} = {}) {
 if (!snap) return 0;
 let doi = 0;
 // điểm Foody đã nằm trong gói từ các vòng trước (dnQuan và quán trên kệ) cũng gỡ ở đây
 if (Array.isArray(snap.dnQuan?.items)) { const t0 = JSON.stringify(snap.dnQuan.items); snap.dnQuan.items = snap.dnQuan.items.map(boDiemFoody); if (JSON.stringify(snap.dnQuan.items) !== t0) doi++; }
 for (const id of KE) { const ke = keCuaSnap(snap, id); if (!ke || !Array.isArray(ke.items)) continue; const t0 = JSON.stringify(ke.items); ke.items = ke.items.map(boDiemFoody); if (JSON.stringify(ke.items) !== t0) doi++; }
 const uu = (snap.dnUuDaiChuoi?.items || []).map(o => [o, uuDaiChoQuan(o, now)]).filter(x => x[1]);
 // A drink's regular chain price does not expire with a promotion.
 // Only the exact chain on an OSM shelf qualifies. Leave venue-specific prices alone.
 for (const id of KE) {
  const items = keCuaSnap(snap, id)?.items;
  if (!Array.isArray(items)) continue;
  for (const it of items) {
   if (!it || it.dn_quan || it.dn_menu) continue;
   const name = chu(it.name_vi || it.title);
   if (Array.isArray(it.venue_promos) && !uu.some(([o]) => chu(o.name) && name.startsWith(chu(o.name)))) {
    const keep = it.venue_promos.filter(p => p?.ganTu !== 'dnUuDaiChuoi');
    if (keep.length !== it.venue_promos.length) { it.venue_promos = keep; doi++; }
   }
   if (!String(it.id).startsWith(id + ':osm-') || +it.priceVnd > 0 || +it.price_range?.min_vnd > 0 || +it.dishes?.[0]?.price_vnd > 0) continue;
   const chain = GIA_CHINH_HANG.find(r => name === r.ten);
   if (!chain) continue;
   it.price_range = {min_vnd:chain.min,max_vnd:chain.max,unit:'cup',source_url:chain.url};
   it.gia_tu = 'chinh_hang';
   doi++;
  }
 }
 const quan = (snap.dnQuan?.items || []).map(q => quanConGiu(q, now)).filter(q => q && q.id && q.image && (+q.price_range?.min_vnd > 0 || q.gia_qua_han));
 const menu = Array.isArray(snap.danangMenu) ? snap.danangMenu : [];
 if (!quan.length && !uu.length && !menu.some(m => KE.some(id => menuLenKe(m, id, now, giaSoat)))) return doi;
 for (const id of KE) {
  const ke = keCuaSnap(snap, id);
  if (!ke || !Array.isArray(ke.items)) continue;
  const cu = ke.items.filter(it => !it?.dn_quan && !it?.dn_menu);
  const truoc = JSON.stringify(ke.items);
  const coTen = new Set(cu.map(it => chu(ngan(it.name_vi || it.title))));
  const moi = quan.filter(q => q.shelf === id && !coTen.has(chu(ngan(q.name_vi || q.name))))
   .sort((a, b) => (+a.price_range?.min_vnd || Infinity) - (+b.price_range?.min_vnd || Infinity) || 0).map(q => quanLenKe(q, id));
  // quan co gia tu danangMenu: khong trung ten voi quan dang tren ke hay quan Foody con gia
  const coTenMoi = new Set([...coTen, ...moi.filter(it => it.price_range).map(it => chu(it.title))]), tu = [];
  for (const m of menu) { const it = menuLenKe(m, id, now, giaSoat), t = it && chu(it.title); if (it && t && !coTenMoi.has(t)) { coTenMoi.add(t); tu.push(it); } }
  tu.sort((a, b) => Number(Boolean(b.image)) - Number(Boolean(a.image)) || a.price_range.min_vnd - b.price_range.min_vnd);
  const trungMenu = new Set(tu.map(it => chu(it.title))), coGiaDau = moi.filter(it => it.price_range), hetGia = moi.filter(it => !it.price_range && !trungMenu.has(chu(it.title)));
  for (const it of cu) {
   // 12/12 M5 (DN-02): open_label tinh san luc dung goi ("Mo den 23:30") bi dong bang qua gio -> ghi lai thanh khung "06:30 - 23:30" de giao dien tinh song
   const khung = khungMoiNgay(it.opening_hours);
   if (khung && it.open_label !== khung) { it.open_label = khung; delete it.open_now; delete it.open_until; }
   const ten = chu(it.name_vi || it.title);
   const khop = uu.filter(([o]) => ten && chu(o.name) && ten.startsWith(chu(o.name)));
   if (!khop.length) continue;
   const giu = (Array.isArray(it.venue_promos) ? it.venue_promos : []).filter(p => p?.ganTu !== 'dnUuDaiChuoi');
   it.venue_promos = giu.concat(khop.map(x => x[1]));
   // 13/12 M5: ảnh chuỗi dựng lại có mã tệp mới, jayt43.com trả 404 tới khi lên bản; cùng một ảnh gốc thì dùng tệp đã soát trong config/chuoi-go.json (đang có trên web)
   { const so = khop[0][0], goc = it.photo_credit?.source_url;
    if (/^\/img\/[a-f0-9]{10}\.webp$/.test(so.anh ?? '') && so.nguon_anh && goc === so.nguon_anh && it.image !== so.anh) { it.image = so.anh; if (it.media) it.media = {...it.media, src: so.anh}; } }
   // giá đã gán từ cafe_28 ở vòng trước được tính lại (trước đây Highlands kẹt "Món từ 9.000đ")
   const coGia = it.gia_tu !== 'cafe_28' && it.gia_tu !== 'chinh_hang' && (+it.priceVnd > 0 || +it.price_range?.min_vnd > 0 || +it.dishes?.[0]?.price_vnd > 0);
   const ten0 = chu(khop[0][0].name), ch = !coGia && GIA_CHINH_HANG.find(r => r.ten.startsWith(ten0) || ten0.startsWith(r.ten));
   const g = !coGia && !ch && giaChuoi.find(r => r.ten.startsWith(ten0));
   if (ch) { it.price_range = {min_vnd: ch.min, max_vnd: ch.max, unit: 'cup', source_url: ch.url}; it.gia_tu = 'chinh_hang'; }
   else if (g) { it.price_range = {min_vnd: g.min, max_vnd: g.max, unit: 'cup', source_url: g.url}; it.gia_tu = 'cafe_28'; }
  }
  // goi lite cua Worker chi lay 24 quan dau moi ke: quan co uu dai (Highlands Zalo...) dung truoc de khong roi khoi lite
  const coUu = it => Array.isArray(it.venue_promos) && it.venue_promos.length > 0;
  // 18/12 M5: quan co anh dung truoc (ban lite chi lay 24 quan dau; quan co gia tu bao chua co anh thi xep sau quan co anh)
  ke.items = cu.filter(coUu).concat(coGiaDau, tu.filter(it => it.image), hetGia, tu.filter(it => !it.image), cu.filter(it => !coUu(it))).map((it, i) => ({...it, rank: i + 1}));
  if (JSON.stringify(ke.items) !== truoc) doi++;
 }
 return doi;
}
