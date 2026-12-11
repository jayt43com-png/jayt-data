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

export function quanLenKe(q, shelfId) {
 const min = +q?.price_range?.min_vnd || 0;
 return {
  id: `${shelfId}:dnq:${q.id}`, venueId: String(q.id), dn_quan: true, platform: 'local',
  title: q.name_vi || q.name, name_vi: q.name_vi || q.name, title_short: ngan(q.name_vi || q.name),
  image: q.image, imageSource: q.imageSource, image_credit: q.image_credit,
  address: q.address, district: q.district, lat: q.lat, lng: q.lng,
  place_type: q.place_type, open_label: q.open_label, hours: q.hours,
  price_range: q.price_range, priceVnd: min || null,
  rating_avg: q.rating_avg, rating_scale: q.rating_scale, review_count: q.review_count,
  review_note: q.review_note, reason: q.reason, delivery_url: q.delivery_url,
  source: {label: 'foody.vn', url: q.source_url, checkedAt: q.observed_at},
  expires_at: q.expires_at, expiresAt: q.expires_at, verified: true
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
export function ganKe(snap, now = Date.now()) {
 if (!snap) return 0;
 let doi = 0;
 const quan = (snap.dnQuan?.items || []).filter(q => q && q.id && q.image && +q.price_range?.min_vnd > 0 && Date.parse(q.expires_at) > now);
 const uu = (snap.dnUuDaiChuoi?.items || []).map(o => [o, uuDaiChoQuan(o, now)]).filter(x => x[1]);
 if (!quan.length && !uu.length) return 0;
 for (const id of KE) {
  const ke = keCuaSnap(snap, id);
  if (!ke || !Array.isArray(ke.items)) continue;
  const cu = ke.items.filter(it => !it?.dn_quan);
  const truoc = JSON.stringify(ke.items);
  const coTen = new Set(cu.map(it => chu(ngan(it.name_vi || it.title))));
  const moi = quan.filter(q => q.shelf === id && !coTen.has(chu(ngan(q.name_vi || q.name))))
   .sort((a, b) => a.price_range.min_vnd - b.price_range.min_vnd).map(q => quanLenKe(q, id));
  for (const it of cu) {
   const ten = chu(it.name_vi || it.title);
   const khop = uu.filter(([o]) => ten && chu(o.name) && ten.startsWith(chu(o.name)));
   if (!khop.length) continue;
   const giu = (Array.isArray(it.venue_promos) ? it.venue_promos : []).filter(p => p?.ganTu !== 'dnUuDaiChuoi');
   it.venue_promos = giu.concat(khop.map(x => x[1]));
  }
  ke.items = moi.concat(cu).map((it, i) => ({...it, rank: i + 1}));
  if (JSON.stringify(ke.items) !== truoc) doi++;
 }
 return doi;
}
