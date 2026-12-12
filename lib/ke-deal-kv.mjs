// 12/12 M2 (TĐH giao, bước A của PHUONG_AN_TACH_GOI_THEO_SAN.md): kệ deals từng sàn ghi vào bảng jayt_kv sẵn có, khóa ke-deal:<sàn>.
// Gốc: cổng ghi gói đòi cả 5 sàn cùng đủ, một sàn hụt 1 món là cả gói bị giữ, khách xem giá cũ của cả 5 sàn.
// Luật TĐH 12/12: mỗi sàn một cổng "không ít hơn", mốc giữ nguyên số cũ; hụt thì chỉ sàn đó giữ kệ cũ. Món hết hàng, hết bán, tăng giá ghi vào
// danh sách ke-deal:go để Worker ẩn ngay và bù bằng món vừa kiểm; một lượt gỡ quá 20% kệ một sàn là máy kiểm lỗi: không gỡ, giữ kệ cũ, báo động.
import {fillShortPlatforms} from './d1-enrich-from-bundle.mjs';

export const KE_DEAL_SCHEMA = 'jayt-ke-deal-v1', GO_SCHEMA = 'jayt-ke-deal-go-v1', GO_KEY = 'ke-deal:go';
export const KE_DEAL_KEYS = Object.freeze({shopee: 'ke-deal:shopee', lazada: 'ke-deal:lazada', tiktokshop: 'ke-deal:tiktok', tiki: 'ke-deal:tiki', cellphones: 'ke-deal:cellphones'});
// Trần ghi D1 (TĐH 12/12): kệ ghi TRƯỚC gói nên có trần riêng, không ăn hết 100.000 dòng/ngày của gói chính.
// Đếm rows_written thật theo ngày UTC ở khóa ke-deal:ghi. Một vòng ghi quá GHI_VONG thì khóa phần ghi kệ tới hết ngày UTC.
export const GHI_KEY = 'ke-deal:ghi', GHI_SCHEMA = 'jayt-ke-deal-ghi-v1', GHI_NGAY = 15000, GHI_VONG = 1500, GHI_DU_PHONG = 20;
export const KE_DEAL_MAX_BYTES = 1000 * 1000, GO_TOI_DA = 0.2, TANG_GIA = 1.05;
const HAN_MS = 24 * 3600000, GO_GIU_MS = 7 * 86400000;
const san = Object.keys(KE_DEAL_KEYS);
const SAN_LIVE = {Shopee: 'shopee', Lazada: 'lazada', TikTok: 'tiktokshop', Tiki: 'tiki', CellphoneS: 'cellphones'};
const ms = v => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : NaN; };
const so = v => Number(v) || 0;

// Giờ thật máy đọc giá: verifiedAt (đọc trang sàn hoặc nguồn đối tác) hoặc sourceUpdatedAt (giờ giá của nguồn).
// KHÔNG dùng observedAt: export ghi cùng một giờ xuất gói cho mọi món (đo 12/12: 142/142 món Lazada đều 15:27:35).
export const gioThat = x => { const t = [x?.source?.checkedAt, x?.verifiedAt, x?.sourceUpdatedAt].map(ms).filter(Number.isFinite); return t.length ? Math.max(...t) : NaN; };
export function chuanMon(x) {
 if (Number.isFinite(ms(x?.source?.checkedAt)) && Number.isFinite(ms(x?.expiresAt))) return x;
 const luc = gioThat(x);
 if (!Number.isFinite(luc)) return null;
 const url = x.sourceUrl || x.source_url || x.source?.url;
 return {...x, title: x.title || x.name, status: x.status || 'AVAILABLE',
  source: {label: x.domain || x.merchant || x.platform, ...(url ? {url} : {}), ...(x.source || {}), checkedAt: new Date(luc).toISOString(), goPath: x.goPath},
  expiresAt: new Date(luc + HAN_MS).toISOString()};
}
// Món đưa khách xem: có giá, có /go, còn trong hạn. Link affiliate thô không để trong kệ, đường mua tra ở resolver_links go:<goPath>.
function monSong(x0, now) {
 const x = x0?.id && KE_DEAL_KEYS[x0.platform] && /^\/go\//.test(String(x0.goPath || '')) && so(x0.priceVnd) > 0 ? chuanMon(x0) : null;
 if (!x || !(ms(x.source.checkedAt) <= now) || !(ms(x.expiresAt) > now)) return null;
 const {route, affiliateUrl, ...y} = x;
 return y;
}
const keGoi = snap => (Array.isArray(snap?.shelves) ? snap.shelves : []).find(s => s?.id === 'deals')?.items || [];
// Món trên kệ chưa có giờ thật trong 24 giờ: danh sách để kiểm lại trước khi lên kệ.
export const canKiemLai = (snap, live = [], now = Date.now()) => {
 const m = new Map(live.map(x => [x?.id, x]));
 return keGoi(snap).filter(x => x?.id && !monSong(x, now) && !(now - gioThat(m.get(x.id)) < HAN_MS));
};

// snap: gói đã bung nén, chỉ đọc. cu: {<sàn>: payload khóa đang có}. bo: {id: lý do} từ live-deal-verify.
export function dungKe(snap, {cu = {}, goiCu = {}, live = [], bo = {}, now = Date.now()} = {}) {
 const co = new Set(), items = [], liveMap = new Map((Array.isArray(live) ? live : []).map(x => [x?.id, x]));
 const them = ds => { for (const x0 of ds) {
  if (!x0?.id || bo[x0.id] || co.has(x0.id)) continue;
  // Cùng món, cùng giá, vừa được live-deal-verify đọc trang: lấy giờ kiểm thật của lượt đó.
  const l = liveMap.get(x0.id), x = monSong(!x0.source && l?.verifiedAt && so(l.priceVnd) === so(x0.priceVnd) ? {...x0, verifiedAt: l.verifiedAt} : x0, now);
  if (x) { co.add(x.id); items.push(x); }
 } };
 them(keGoi(snap));
 const can = Object.fromEntries(san.map(p => [p, Array.isArray(cu[p]?.items) ? cu[p].items.length : so(goiCu[p])]));
 const tam = {shelves: [{id: 'deals', items: [...items]}]};
 fillShortPlatforms(tam, can, (Array.isArray(live) ? live : []).filter(x => x?.id && !bo[x.id] && monSong({...x, platform: SAN_LIVE[x.platform] || x.platform}, now)));
 them(tam.shelves[0].items);
 return Object.fromEntries(san.map(p => [p, items.filter(x => x.platform === p)]));
}

// goiCu: số món sàn đó trong gói đang chạy, là mốc cho lần ghi đầu tiên (chưa có khóa). Mốc không bao giờ hạ.
export function quyetDinhKe(cu, moi, {goiCu = 0} = {}) {
 const moc = Array.isArray(cu?.items) ? cu.items.length : so(goiCu), dau = !Array.isArray(cu?.items);
 if (moi.length && moi.length >= moc) return {ghi: true, vi: dau ? 'LAN_DAU' : 'DU'};
 return {ghi: false, vi: dau ? 'LAN_DAU_HUT' : 'GIU_CU', hut: moc - moi.length};
}

// Danh sách món bị gỡ: {id: {san, lyDo, luc, gia?}}. gia: giá mới đọc được; món mang giá >= gia là giá đúng nên vẫn hiện.
export function tinhGo({goCu = {}, ke, moi = {}, bo = {}, boGia = {}, live = [], now = Date.now()} = {}) {
 const luc = new Date(now).toISOString(), go = {}, loi = {}, soGo = {}, coTren = new Set(), liveMap = new Map(live.map(x => [x?.id, x]));
 for (const p of san) {
  const them = {}, tren = ke[p] || [];
  for (const x of tren) {
   coTren.add(x.id);
   const l = liveMap.get(x.id), tang = l && gioThat(l) > gioThat(x) && so(l.priceVnd) > so(x.priceVnd) * TANG_GIA;
   if (bo[x.id]) them[x.id] = {san: p, lyDo: bo[x.id], luc, ...(so(boGia[x.id]) > so(x.priceVnd) ? {gia: so(boGia[x.id])} : {})};
   else if (tang) them[x.id] = {san: p, lyDo: 'gia-tang', luc, gia: so(l.priceVnd)};
  }
  const moiGo = Object.keys(them).filter(id => !goCu[id]).length;
  soGo[p] = moiGo;
  if (tren.length && moiGo > tren.length * GO_TOI_DA) { loi[p] = {go: moiGo, tren: tren.length}; continue; }
  Object.assign(go, them);
 }
 for (const [id, x] of Object.entries(goCu)) {
  if (go[id]) { go[id].luc = x.luc || go[id].luc; continue; }
  if (bo[id] || loi[x.san]) { go[id] = x; continue; }
  const m = (moi[x.san] || []).find(y => y.id === id);
  // Vừa đọc lại thấy bán: giá cũ thấp hơn giá mới thì chỉ ẩn bản mang giá cũ, còn lại cho hiện.
  if (m) { const c = (ke[x.san] || []).find(y => y.id === id); if (c && so(c.priceVnd) < so(m.priceVnd)) go[id] = {...x, gia: so(m.priceVnd)}; continue; }
  if (coTren.has(id) || now - ms(x.luc) < GO_GIU_MS) go[id] = x;
 }
 return {go, loi, soGo};
}

function dongGoi(platform, items, generatedAt) {
 const goi = it => JSON.stringify({schema: KE_DEAL_SCHEMA, shelf: 'deals', platform, generatedAt, count: it.length, items: it});
 let text = goi(items);
 // Quá 1 MB: không bỏ món; danh sách mã áp được đổi thành coupon_ids, chi tiết mã nằm ở khóa ma:<sàn>.
 if (Buffer.byteLength(text) > KE_DEAL_MAX_BYTES) text = goi(items.map(x => { if (!Array.isArray(x.coupons_applicable)) return x; const {coupons_applicable: c, ...y} = x; return {...y, coupon_ids: c.map(v => v?.voucher_id || v?.id || v?.code).filter(Boolean)}; }));
 return text;
}

// soGia(ds): chặn giá gạch treo theo lịch sử giá trước khi ghi. ghiLink(ds): ghi đường mua go:<goPath> TRƯỚC khi ghi kệ, trả tập goPath có đường mua.
export async function ghiKeDeal(snap, {query: q0, goiCu = {}, live = [], bo = {}, boGia = {}, now = Date.now(), soGia = null, ghiLink = null, daGhi = null, source = 'jayt-data/ke-deal-kv'} = {}) {
 live = Array.isArray(live) ? live : [];
 const khoa = [...san.map(p => KE_DEAL_KEYS[p]), GO_KEY, GHI_KEY], cu = {}, luc = new Date(now).toISOString(), ngay = luc.slice(0, 10);
 let goCu = {}, so0 = {ghi: 0, khoa: false}, tuDem = 0;
 const query = async (sql, p) => { const r = await q0(sql, p); tuDem += so(r?.meta?.rows_written); return r; }, vong = () => daGhi ? daGhi() : tuDem;
 for (const r of (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${khoa.map(() => '?').join(', ')})`, khoa)).results || []) {
  try {
   const p = JSON.parse(r.payload), s = san.find(k => KE_DEAL_KEYS[k] === r.key);
   if (s && p?.schema === KE_DEAL_SCHEMA && Array.isArray(p.items)) cu[s] = p;
   if (r.key === GO_KEY && p?.schema === GO_SCHEMA && p.items) goCu = p.items;
   if (r.key === GHI_KEY && p.ngay === ngay) so0 = {ghi: so(p.ghi), khoa: p.khoa === true};
  } catch { if (r.key === GHI_KEY) so0 = {ghi: GHI_NGAY, khoa: true}; } // sổ đếm hỏng: coi như hết trần, sang ngày mới đếm lại
 }
 const ghi = (key, text, gen) => query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at', [key, text, gen, source, luc]);
 const ke = dungKe(snap, {cu, goiCu, live, bo, now}), trong = keGoi(snap);
 const tren = Object.fromEntries(san.map(p => [p, cu[p]?.items || trong.filter(x => x?.platform === p)]));
 const g = tinhGo({goCu, ke: tren, moi: ke, bo, boGia, live, now});
 // Ẩn món hỏng trước, rồi mới ghi đường mua và kệ.
 const doi = JSON.stringify(g.go) !== JSON.stringify(goCu);
 if (doi) await ghi(GO_KEY, JSON.stringify({schema: GO_SCHEMA, generatedAt: luc, count: Object.keys(g.go).length, items: g.go}), luc);
 const dung = san.filter(p => !g.loi[p]), ds = dung.flatMap(p => ke[p]), ra = {};
 const con = () => so0.khoa ? 0 : GHI_NGAY - so0.ghi - vong() - GHI_DU_PHONG;
 let cham = con() <= 0, coLink = null;
 try {
 if (!cham) {
  if (soGia) await soGia(ds);
  // ghiLink trả null: số dòng cần ghi vượt phần còn lại của ngày, chưa ghi dòng nào.
  if (ghiLink) { coLink = await ghiLink(ds, con()); cham = !coLink; }
 }
 for (const p of san) {
  const truoc = cu[p] ? cu[p].items.length : null, tuoi = cu[p] ? Math.round((now - ms(cu[p].generatedAt)) / 360000) / 10 : undefined;
  if (g.loi[p]) { ra[p] = {vi: 'MAY_KIEM_LOI_GIU_CU', truoc, moi: ke[p].length, loiKiem: `${g.loi[p].go}/${g.loi[p].tren}`, tuoiGio: tuoi}; continue; }
  if (cham) { ra[p] = {vi: 'CHAM_TRAN_GIU_CU', truoc, moi: ke[p].length, tuoiGio: tuoi}; continue; }
  const moi = coLink ? ke[p].filter(x => coLink.has(x.goPath)) : ke[p], q = quyetDinhKe(cu[p], moi, {goiCu: so(goiCu[p])});
  ra[p] = {vi: q.vi, truoc, moi: moi.length, ...(q.hut > 0 ? {hut: q.hut} : {}), ...(g.soGo[p] ? {an: g.soGo[p]} : {}), ...(!q.ghi && cu[p] ? {tuoiGio: tuoi} : {})};
  if (!q.ghi) continue;
  const text = dongGoi(p, moi, luc); ra[p].bytes = Buffer.byteLength(text);
  if (ra[p].bytes > KE_DEAL_MAX_BYTES) { ra[p].vi = 'QUA_1MB_GIU_CU'; continue; }
  await ghi(KE_DEAL_KEYS[p], text, luc); ra[p].sau = moi.length;
 }
 } finally {
  // Lỗi giữa chừng vẫn ghi sổ số dòng đã tốn. +2 là chính dòng sổ này.
  if (vong() > 0) { const n = vong() + 2; so0 = {ghi: so0.ghi + n, khoa: so0.khoa || n > GHI_VONG}; await ghi(GHI_KEY, JSON.stringify({schema: GHI_SCHEMA, ngay, ghi: so0.ghi, vong: n, khoa: so0.khoa}), luc); }
 }
 Object.defineProperty(ra, 'soGhi', {value: {ngay, ...so0, cham}});
 return ra;
}
