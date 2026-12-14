// lib/banner-tam.mjs (12/12 M1, TĐH: banner nhiều tấm, món và chương trình tự đổi): dựng khóa 'banner:trang-chu' gồm 3–6 tấm.
// Tấm 1 theo config/chuong-trinh.json (ngày VN), các tấm sau theo nhóm hàng. Không tự đặt giá cũ: dùng giaCu của banner-ba-mon.
import {giaCu, lyDoAnh, NGUONG, CHINH} from './banner-ba-mon.mjs';
import {rutTen} from './ten-gon.mjs';
import {loaiHang} from './loai-hang.mjs';
import {isMassAppealItem} from './hero-pick.mjs';

export const KHOA_BANNER = 'banner:trang-chu';
export const SO_TAM = Object.freeze({tu: 3, den: 6, mon: 3});
export const NHIP_MS = 3600e3; // lịch GitHub thật cách 75–85 phút một lượt (đo 12/12); nội dung không đổi vẫn ghi lại sau 1 giờ, để bộ dò "khóa cũ quá 3 giờ" phân biệt được máy chết
const KHONG_HOP = /(?<!\p{L})(?:làm đĩ|semantic error|đam mỹ|boys? ?love|18\+|người lớn|thiếu nhi|cho bé|cho trẻ|bé gái|bé trai|của con|con không|cha mẹ|toán \d+|lớp \d+)(?!\p{L})/iu;

// Quạt và đồ điện nhỏ được loai-hang xếp chung 'bep' (nhà bếp, gia dụng); trên banner chữ ĐỒ BẾP thì phải đúng đồ bếp.
const KHONG_PHAI_BEP = /(?<!\p{L})(?:quạt|đèn|máy hút|bàn ủi|bàn là|ổ cắm)(?!\p{L})/iu;
export const loaiTam = (x) => { const l = x.loai || loaiHang(x.name, x.category, x.kind, x.platform ?? x.domain); return l === 'bep' && KHONG_PHAI_BEP.test(String(x.name).normalize('NFC')) ? 'may' : l; };
export const ngayVN = (now) => new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
const conHan = (t, ngay) => (!t.tu || t.tu <= ngay) && (!t.den || t.den >= ngay);
export const chuongTrinh = (ds, ngay) => ds.find((c) => !c.tu || (ngay >= c.tu && ngay <= c.den)) || null;

// Các chương trình khách sẽ gặp trong `truoc` ngày tới, nối liền không chồng ngày: Worker bỏ tấm chưa tới hoặc hết hạn nên chữ đổi đúng nửa đêm.
const congNgay = (ngay, n) => new Date(Date.parse(ngay) + n * 86400e3).toISOString().slice(0, 10);
export function lichChuongTrinh(ds, ngay, truoc = 3) {
  const ra = []; let n = ngay;
  while (n <= congNgay(ngay, truoc)) {
    const c = chuongTrinh(ds, n); if (!c) { n = congNgay(n, 1); continue; }
    const sau = ds.filter((x) => x.tu > n).map((x) => congNgay(x.tu, -1)).sort()[0], den = [c.den, sau].filter(Boolean).sort()[0] || null;
    ra.push({...c, tu: c.tu || n, den}); if (!den) break; n = congNgay(den, 1);
  }
  return ra;
}

// Ảnh cho tấm có cắt viền: như lyDoAnh, riêng bìa sách (khối chữ nhật kín) được chạm hai cạnh đối diện vì cắt theo khung bìa vẫn trọn cuốn.
export function lyDoAnhTam(d, loai) {
  if (!d || d.loi || !d.cat) return 'khong-doc-duoc';
  if (d.vuong === false) return 'khong-vuong';
  const ly = lyDoAnh(d);
  if (!ly) return null;
  if (!['nen-khong-trang', 'hang-sat-vien'].includes(ly)) return ly;
  return loai === 'sach' && ['', 'LD', 'TP', 'L', 'D', 'T', 'P'].includes(d.cham) && d.kin >= .85 && d.khoi >= .9 && Math.min(d.cat[2], d.cat[3]) < .9 ? null : ly;
}

// Hai tấm liền nhau (kể cả tấm cuối về tấm đầu) không trùng màu, đúng với mọi chương trình đã ghi sẵn. Đổi chỗ ít nhất có thể;
// đổi chỗ không đủ (vd ba tấm cùng màu) thì đổi màu tấm nhóm hàng. Tấm chương trình giữ nguyên chỗ và màu.
const trung = (ct, g) => ct.reduce((n, c) => n + [c, ...g.map((t) => t.mau)].filter((m, i, a) => a.length > 1 && m === a[(i + 1) % a.length]).length, 0);
export function xepMau(tam) {
  const k = tam.findIndex((t) => t.loai !== 'chuong-trinh'); if (k < 0) return tam;
  const ct = k ? tam.slice(0, k).map((t) => t.mau) : [null], g = tam.slice(k);
  let tot = g, it = trung(ct, g);
  const hoan = (da, con) => { if (!it) return; if (!con.length) { const n = trung(ct, da); if (n < it) { it = n; tot = da; } return; } con.forEach((t, i) => hoan([...da, t], con.filter((_, j) => j !== i))); };
  hoan([g[0]], g.slice(1)); // nhóm đầu là nhóm ưu tiên nhất: giữ chỗ, cần thì đổi màu
  tot = tot.map((t) => ({...t}));
  for (let i = 0; i < tot.length && trung(ct, tot); i++) {
    const cu = tot[i].mau, n = trung(ct, tot);
    const m = ['lam', 'cam', 'xanh'].map((x) => { tot[i].mau = x; return [trung(ct, tot), x]; }).sort((a, b) => a[0] - b[0])[0];
    tot[i].mau = m[0] < n ? m[1] : cu;
  }
  tam.splice(k, g.length, ...tot); return tam;
}

// Món đang đứng ở món lớn và 5 món chọn sẵn của trang chủ: banner không lặp lại (TĐH 12/12). Gồm cả id và link /go.
const goGoc = (g) => String(g || '').split('?')[0];
export const monTrangChu = (chon) => new Set([...Object.values(chon?.mon_lon || {}), ...(chon?.nam_mon || [])].filter(Boolean).flatMap((m) => [m.id, goGoc(m.goPath)]).filter(Boolean));

// Dựng tấm không trùng món với trang chủ. Chỉ khi tấm chương trình hết món chính mới lấy món chính từ món lớn, và món lớn phải còn món khác thay.
// dung(cam): dựng tấm khi tránh tập cam; chonLai(tranh): chọn lại trang chủ khi nhường các id đó.
export function khopHaiKhoa(chon, dung, chonLai) {
  const coCt = (t) => t.tam.some((x) => x.loai === 'chuong-trinh');
  const t = dung(monTrangChu(chon)); if (coCt(t)) return {chon, t, nhuong: null};
  const id = dung(new Set(chon.nam_mon.flatMap((m) => [m.id, goGoc(m.goPath)]))).tam.find((x) => x.loai === 'chuong-trinh')?.mon.find((m) => m.chinh).id;
  if (!id) return {chon, t, nhuong: null};
  const lai = chonLai(new Set([id])); if (lai.thieu.length > chon.thieu.length) return {chon, t, nhuong: null};
  const t2 = dung(monTrangChu(lai)); return coCt(t2) ? {chon: lai, t: t2, nhuong: id} : {chon, t, nhuong: null};
}

// bam: Map loại hàng -> lượt bấm thật 14 ngày. Dưới 20 lượt thì coi như chưa đủ số, giữ thứ tự trong bảng.
export function dungTam(uv, {hist, histKey, doCua, bang, bam = new Map(), cam = new Set(), hong = new Set(), truoc = null, now = Date.now()} = {}) {
  const ngay = ngayVN(now), ly = {}, dat = [];
  for (const x of uv) {
    if (cam.has(x.id) || cam.has(goGoc(x.goPath)) || KHONG_HOP.test(String(x.name).normalize('NFC'))) continue;
    const loai = loaiTam(x), g = giaCu(x, hist?.get(histKey(x.domain, x.id)), now), p = Number(x.priceVnd);
    if (!g || p > NGUONG.giaToiDa) continue;
    const giam = Math.floor((g.giaCu - p) * 100 / g.giaCu); if (giam < NGUONG.giamPhu) continue;
    const d = doCua(x), anh = x.imageKind === 'banner' ? 'banner' : lyDoAnhTam(d, loai);
    if (anh) { ly[anh] = (ly[anh] || 0) + 1; continue; }
    const that = g.gia_cu_can_cu === 'jayt-ghi';
    dat.push({x, loai, g, d, giam, that, diem: Math.min(giam, 60) + (that ? 25 : 0) + (isMassAppealItem(x) ? 30 : 0) + (p <= 200000 ? 20 : 0) - (rutTen(x.name).tron ? 0 : 40)});
  }
  dat.sort((a, b) => b.diem - a.diem || a.x.priceVnd - b.x.priceVnd || String(a.x.id).localeCompare(String(b.x.id)));
  const dung = new Set(), cu = new Map((truoc?.ngay === ngay ? [...truoc.tam, ...(truoc.du_phong || [])] : []).map((t) => [t.id, t.mon.map((m) => m.id)])), chinhCu = new Set((truoc?.ngay === ngay ? [...truoc.tam, ...(truoc.du_phong || [])] : []).map((t) => t.id + '|' + t.mon.find((m) => m.chinh)?.id));
  const mon = ({x, g, d, giam, loai}, chinh) => ({id: x.id, ten: rutTen(x.name).ten, gia: Number(x.priceVnd), cu: g.giaCu, bot: g.giaCu - Number(x.priceVnd), giam, san: x.platform, loai, go: x.goPath, anh: x.image, cat: d.cat, kin: d.kin, nen_sang: d.nen, chinh, het_hang: false, expires_at: x.expires_at || x.expiresAt || null, gia_cu_can_cu: g.gia_cu_can_cu,
    can_cu: {loai: g.gia_cu_can_cu, ...(g.gia_cu_so_ngay ? {so_ngay: g.gia_cu_so_ngay, den: g.gia_cu_den} : {})}});
  // Món chính: giảm từ 15%, ưu tiên món JayT tự ghi được giá cũ. Trong ngày giữ món đang hiện nếu còn đạt.
  // Tấm chương trình: không lấy món duy nhất của một nhóm hàng (để nhóm đó còn tấm riêng), món chính ưu tiên không phải sách.
  const nhomCua = (m) => bang.nhom.find((n) => n.loai.includes(m.loai)), duyNhat = (m) => { const n = nhomCua(m); return !!n && !n.du_phong && dat.filter((y) => n.loai.includes(y.loai)).length < 2; };
  const chon = (id, loc, khacLoai) => {
    const co = dat.filter((m) => !dung.has(m.x.id) && loc(m)).sort((a, b) => khacLoai ? duyNhat(a) - duyNhat(b) || (a.loai === 'sach') - (b.loai === 'sach') : 0), giu = cu.get(id) || [], ra = [];
    const uu = [...co].sort((a, b) => giu.includes(b.x.id) - giu.includes(a.x.id));
    // Món phụ cũ không tự thành món chính: chỉ món chính cũ được giữ chỗ chính, còn lại xếp theo điểm.
    const xc = [...co].sort((a, b) => chinhCu.has(id + '|' + b.x.id) - chinhCu.has(id + '|' + a.x.id));
    // Món tách nền hỏng (hong) vẫn được làm món phụ, không làm món chính.
    const lam = (m) => m.giam >= NGUONG.giamChinh && !hong.has(m.x.id), c = xc.find((m) => m.that && lam(m)) || (khacLoai ? null : xc.find(lam));
    if (!c) return null; ra.push(c);
    for (const m of uu) if (ra.length < SO_TAM.mon && !ra.includes(m) && !(khacLoai && (ra.some((r) => r.loai === m.loai) || (ra.length > 1 && duyNhat(m))))) ra.push(m);
    ra.forEach((m) => dung.add(m.x.id));
    // Vị trí món chính như mẫu: giữa khi có 3 món, cuối khi có 1–2.
    return (ra.length > 2 ? [ra[1], ra[0], ra[2]] : [...ra.slice(1), c]).map((m) => mon(m, m === c));
  };
  const tam = [], lich = lichChuongTrinh(bang.chuong_trinh, ngay);
  const m1 = lich.length ? chon(lich[0].id, (m) => CHINH.has(m.loai), true) : null;
  // Mỗi lúc chỉ một chương trình hiện, nên các chương trình nối nhau dùng chung món.
  if (m1) for (const ct of lich) tam.push({id: ct.id, loai: 'chuong-trinh', chu: ct.chu, mau: ct.mau, tu: ct.tu, den: ct.den, mon: m1, nut: 'Mua'});
  const hien = () => tam.filter((t) => conHan(t, ngay)).length, du_phong = [];
  const tong = [...bam.values()].reduce((a, b) => a + b, 0), luot = (n) => n.loai.reduce((a, l) => a + (bam.get(l) || 0), 0);
  const nhom = bang.nhom.map((n, i) => ({n, i})).sort((a, b) => !!a.n.du_phong - !!b.n.du_phong || (tong >= 20 ? luot(b.n) - luot(a.n) : 0) || a.i - b.i).map(({n}) => n);
  const nhomDu = [];
  for (const n of nhom) {
    const m = chon(n.id, (y) => n.loai.includes(y.loai), false), du = hien() >= SO_TAM.den || (n.du_phong && hien() >= SO_TAM.tu + 1);
    if (m) (du ? du_phong : tam).push({id: n.id, loai: n.id === 'sach' ? 'sach' : 'nhom-hang', chu: n.chu, mau: n.mau, tu: null, den: null, mon: m, nut: 'Mua'}); else nhomDu.push(n.id);
  }
  xepMau(tam);
  // Thêm tấm dự phòng cùng nhóm từ món còn lại (đủ 3 tấm dự phòng khi kho có).
  for (const n of nhom) { if (du_phong.length >= 3) break; const m = chon(n.id + '-2', (y) => n.loai.includes(y.loai), false); if (m) du_phong.push({id: n.id + '-2', loai: n.id === 'sach' ? 'sach' : 'nhom-hang', chu: n.chu, mau: n.mau, tu: null, den: null, mon: m, nut: 'Mua'}); }
  return {tam, du_phong, do: {so_tam: hien(), so_du_phong: du_phong.length, dat: dat.length, truot_anh: ly, nhom_trong: nhomDu, bam: tong >= 20 ? 'so-bam' : 'bang-co-dinh', loai: dat.reduce((o, m) => ((o[m.loai] = (o[m.loai] || 0) + 1), o), {})}};
}

// Ghi khi nội dung đổi, hoặc bản cũ đã quá NHIP_MS. Ít tấm hơn vẫn ghi: thà ít tấm còn hơn giữ món hết hàng, sai giá; bộ dò báo khi dưới 3.
export function nenGhi(moi, truoc, now, du = []) {
  if (!moi.length) return 'giu-ban-cu';
  if (!truoc?.tam) return 'ban-dau';
  if (JSON.stringify([truoc.tam, truoc.du_phong || []]) !== JSON.stringify([moi, du])) return 'doi-noi-dung';
  return now - Date.parse(truoc.generatedAt) >= NHIP_MS ? 'nhip-1-gio' : null;
}

// Bộ dò (chạy ở job khác): khóa cũ > 3 giờ, dưới 3 tấm, giá hoặc link lệch kệ deals:<sàn>, chương trình hết hạn còn hiện.
export function xetBanner(p, keMon, now = Date.now(), chon = null) {
  if (!p) return ['chưa có khóa ' + KHOA_BANNER];
  const loi = [], gio = (now - Date.parse(p.generatedAt)) / 3600e3, ngay = ngayVN(now);
  if (!(gio <= 3)) loi.push(`khóa cũ ${Number.isFinite(gio) ? gio.toFixed(1) : '?'} giờ (quá 3 giờ)`);
  const tam = p.tam || [], song = tam.filter((t) => conHan(t, ngay));
  if (song.length < SO_TAM.tu) loi.push(`chỉ ${song.length} tấm còn hạn (cần ${SO_TAM.tu})`);
  const ke = new Map(keMon.map((x) => [x.id, x])), nha = monTrangChu(chon);
  for (const t of [...tam, ...(p.du_phong || [])]) { const m = t.mon.find((x) => x.chinh); if (!/^\/anh-mon\/[0-9a-f]{10}\.webp$/.test(m?.anh_tach || '')) loi.push(`món chính thiếu ảnh tách nền: ${t.chu} ${m?.ten || ''}`); }
  if (!song.some((t) => t.loai === 'chuong-trinh')) loi.push('thiếu tấm chương trình còn hạn');
  for (const m of new Map([...tam, ...(p.du_phong || [])].flatMap((t) => t.mon).map((m) => [m.id, m])).values()) {
    const x = ke.get(m.id);
    if (nha.has(m.id) || nha.has(goGoc(m.go))) loi.push(`trùng món với trang chủ: ${m.san} ${m.ten}`);
    if (!x) loi.push(`món không còn trên kệ: ${m.san} ${m.ten}`);
    else if (Number(x.priceVnd) !== m.gia) loi.push(`giá lệch kệ: ${m.san} ${m.ten} banner ${m.gia}, kệ ${x.priceVnd}`);
  }
  return loi;
}