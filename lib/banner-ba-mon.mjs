// lib/banner-ba-mon.mjs (12/12 M1, TĐH: Chủ tịch chọn banner mẫu 3): 1 món chính + 2 món phụ, ảnh thật nền trắng để tách nền.
// Giá cũ thật: món chính phải có giá JayT tự ghi là đã bán >= 3 ngày trong 30 ngày (deal_history). Món phụ được dùng giá sàn công bố
// khi lịch sử JayT chưa bác; gia_cu_can_cu nói rõ loại nào. Không có giá cũ thì không vào banner.
import {loaiHang} from './loai-hang.mjs';
import {isMassAppealItem, isChildrenBook} from './hero-pick.mjs';

export const NGUONG = Object.freeze({sang: 235, vien: .97, hangTu: .45, hangDen: .95, canh: 600, giamChinh: 15, giamPhu: 10, giaToiDa: 500000});
export const SO_DU_PHONG = 3;
const NGAY = 86400e3;

// raster: {width, height, originalWidth, originalHeight, data RGBA}. Viền = vòng ngoài dày 2% khung.
export function doAnh({width: w, height: h, originalWidth, originalHeight, data}) {
  if (!(w > 8) || !(h > 8) || data?.length !== w * h * 4) throw Error('ANH_HONG');
  const day = Math.max(1, Math.round(Math.min(w, h) * .02)), co = new Uint8Array(w * h);
  const mep = []; let vien = 0, vienSang = 0, x0 = w, x1 = -1, y0 = h, y1 = -1, tong = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, a = data[i + 3] / 255;
    const thap = Math.min(...[0, 1, 2].map((c) => data[i + c] * a + 255 * (1 - a))), sang = thap >= NGUONG.sang;
    if (x < day || y < day || x >= w - day || y >= h - day) { vien++; mep.push(thap); if (sang) vienSang++; }
    if (!sang) { co[y * w + x] = 1; tong++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  // Khối liền lớn nhất (nối trong 2 điểm): chữ quảng cáo in quanh món thành nhiều khối rời, kéo tỉ lệ này xuống.
  const tham = new Uint8Array(w * h); let lon = 0;
  for (let s = 0; s < co.length; s++) {
    if (!co[s] || tham[s]) continue;
    const hang = [s]; tham[s] = 1; let n = 0;
    while (hang.length) {
      const k = hang.pop(), kx = k % w, ky = (k - kx) / w; n++;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = kx + dx, ny = ky + dy, m = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && co[m] && !tham[m]) { tham[m] = 1; hang.push(m); }
      }
    }
    if (n > lon) lon = n;
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  // nen: độ sáng gần thấp nhất của viền (bỏ 0,5% điểm tối nhất cho khỏi nhiễu nén ảnh); chan: phần trắng dưới chân món / chiều cao ảnh.
  mep.sort((a, b) => a - b);
  const W = originalWidth ?? w, H = originalHeight ?? h;
  return {nen: Math.round(mep[Math.floor(mep.length * .005)]), chan: y1 < 0 ? 0 : r3((h - 1 - y1) / h), vuong: Math.min(W, H) / Math.max(W, H) >= .95, vien: r3(vienSang / vien), rong: x1 < 0 ? 0 : r3((x1 - x0 + 1) / w), cao: y1 < 0 ? 0 : r3((y1 - y0 + 1) / h),
    
    // cat: [trái, trên, rộng, cao] khung hàng sau khi cắt viền trắng, nới 1 điểm; kin: phần khung cắt có hình; cham: cạnh hàng chạm mép ảnh (T trái, L trên, P phải, D dưới).
    cat: x1 < 0 ? null : [Math.max(0, x0 - 1) / w, Math.max(0, y0 - 1) / h, (Math.min(w, x1 + 2) - Math.max(0, x0 - 1)) / w, (Math.min(h, y1 + 2) - Math.max(0, y0 - 1)) / h].map(r3),
    kin: tong ? r3(tong / ((x1 - x0 + 1) * (y1 - y0 + 1))) : 0, cham: (x0 === 0 ? 'T' : '') + (y0 === 0 ? 'L' : '') + (x1 === w - 1 ? 'P' : '') + (y1 === h - 1 ? 'D' : ''),
    khoi: tong ? r3(lon / tong) : 0, canh: Math.min(originalWidth ?? w, originalHeight ?? h)};
}

// Trả null khi đạt, ngược lại là lý do trượt đầu tiên.
export function lyDoAnh(d) {
  if (!d || d.loi) return 'khong-doc-duoc';
  if (d.canh < NGUONG.canh) return 'anh-nho';
  if (d.vien < NGUONG.vien) return 'nen-khong-trang';
  const c = Math.max(d.rong, d.cao);
  if (c < NGUONG.hangTu) return 'hang-nho';
  if (c > NGUONG.hangDen) return 'hang-sat-vien';
  if (d.khoi < .9) return 'nhieu-khoi-roi';
  return null;
}

// ds: điểm đổi giá [{price_vnd, observed_at}]. Giá cao hơn hiện tại được giữ lâu nhất trong 30 ngày, tối thiểu 3 ngày.
export function giaCuJayT(ds, gia, now = Date.now()) {
  const p = (ds || []).map((x) => [Date.parse(x.observed_at), Number(x.price_vnd)]).filter(([t, v]) => t <= now && v > 0).sort((a, b) => a[0] - b[0]);
  if (!p.length || now - p[0][0] < 7 * NGAY) return null;
  const giu = new Map();
  p.forEach(([t, v], i) => {
    const tu = Math.max(t, now - 30 * NGAY), den = p[i + 1]?.[0] ?? now;
    if (den > tu && v > gia) { const c = giu.get(v) || {ms: 0, den: 0}; c.ms += den - tu; c.den = den; giu.set(v, c); }
  });
  const [v, c] = [...giu].sort((a, b) => b[1].ms - a[1].ms || a[0] - b[0])[0] || [];
  return c && c.ms >= 3 * NGAY ? {gia: v, so_ngay: Math.floor(c.ms / NGAY), den_ngay: new Date(c.den + 7 * 3600e3).toISOString().slice(0, 10)} : null;
}

export function giaCu(x, ds, now = Date.now()) {
  const p = Number(x.priceVnd), j = giaCuJayT(ds, p, now);
  if (j) return {giaCu: j.gia, gia_cu_can_cu: 'jayt-ghi', gia_cu_so_ngay: j.so_ngay, gia_cu_den: j.den_ngay};
  const l = Number(x.listingPriceVnd), bac = ds?.length && now - Math.min(...ds.map((d) => Date.parse(d.observed_at))) >= 7 * NGAY;
  return !bac && Number.isSafeInteger(l) && l > p && x.gach_co_trong_lich_su !== false && x.unverifiedDiscount !== true ? {giaCu: l, gia_cu_can_cu: 'san-cong-bo'} : null;
}

// Tên gọn cho banner: bỏ ngoặc và đuôi sau dấu gạch, tối đa 40 ký tự, cắt ở ranh giới từ. Không thêm chữ.
export function tenGon(ten, toiDa = 40) {
  ten = String(ten || '').replace(/&amp;/g, '&').normalize('NFC');
  let s = ten.replace(/[[(【][^\])】]*[\])】]/gu, ' ').split(/\s+[-–|]\s+|\s*,\s|\s(?=(?:phù hợp|dành cho|chất liệu|thích hợp)(?![\p{L}]))/iu)[0].replace(/\s+/g, ' ').trim();
  if (s.length < 8) s = ten.replace(/\s+/g, ' ').trim();
  if (s.length <= toiDa) return s;
  const c = s.slice(0, toiDa + 1); return c.slice(0, Math.max(c.lastIndexOf(' '), 12)).replace(/\s+(?:&|và|cho|của|với|-)$/iu, '').trim();
}

// Món chính: nhóm sinh viên, văn phòng dùng hằng ngày. Sách chỉ làm chính khi không phải sách trẻ em; điểm thấp hơn nên đứng sau món khác.
export const CHINH = new Set(['tai', 'sac', 'tui', 'mac', 'bep', 'da', 'hoc', 'an', 'sach']);
// uv: món đã qua duDieuKien. doCua(x): kết quả đo ảnh. cam: id 5 món chọn sẵn, không được trùng.
export function chonBanner(uv, {hist, histKey, doCua, cam = new Set(), truoc = null, now = Date.now()} = {}) {
  const ly = {}, dat = [], theoSan = {};
  for (const x of uv) {
    const loai = x.loai || loaiHang(x.name, x.category, x.kind), g = giaCu(x, hist?.get(histKey(x.domain, x.id)), now);
    const s = theoSan[x.platform] ||= {xet: 0, gia_cu: 0, dat_anh: 0, lam_chinh: 0}; s.xet++;
    if (!g) continue; s.gia_cu++;
    const d = doCua(x), anh = x.imageKind === 'banner' ? 'banner' : lyDoAnh(d);
    if (anh) { ly[anh] = (ly[anh] || 0) + 1; continue; }
    s.dat_anh++;
    const p = Number(x.priceVnd), giam = Math.floor((g.giaCu - p) * 100 / g.giaCu);
    const chinh = g.gia_cu_can_cu === 'jayt-ghi' && giam >= NGUONG.giamChinh && CHINH.has(loai) && p <= NGUONG.giaToiDa && !isChildrenBook(x);
    if (chinh) s.lam_chinh++;
    if (cam.has(x.id) || giam < NGUONG.giamPhu) continue;
    dat.push({x, loai, g, d, giam, chinh, diem: Math.min(giam, 60) + (isMassAppealItem(x) ? 30 : 0) + (p <= 200000 ? 20 : 0) + (g.gia_cu_can_cu === 'jayt-ghi' ? 15 : 0) - (loai === 'sach' ? 40 : 0) - (d.vuong === false ? 20 : 0) - (loai === 'khac' ? 60 : 0)});
  }
  dat.sort((a, b) => b.diem - a.diem || a.x.priceVnd - b.x.priceVnd || String(a.x.id).localeCompare(String(b.x.id)));
  const mon = ({x, loai, g, d, giam}) => ({id: x.id, ten: tenGon(x.name), tenDay: x.name, loai, san: x.platform, gia: Number(x.priceVnd), ...g, bot: g.giaCu - Number(x.priceVnd), giam,
    go: x.goPath, anh: x.image, anhNenTrang: true, anhDo: d, docLuc: x.observed_at || x.observedAt});
  const dung = new Set(), bo = [];
  // Trong ngày giữ nguyên bộ đang hiện khi cả ba còn đạt và không tăng giá (luật 19b); hỏng một món thì dựng lại.
  const cu = truoc ? [truoc.chinh, ...(truoc.phu || [])].map((m) => dat.find((y) => y.x.id === m?.id && Number(y.x.priceVnd) <= m.gia)) : [];
  if (cu.length === 3 && cu.every(Boolean) && cu[0].chinh) { cu.forEach((m) => dung.add(m.x.id)); bo.push({chinh: mon(cu[0]), phu: cu.slice(1).map(mon)}); }
  while (bo.length <= SO_DU_PHONG) {
    const c = dat.find((m) => m.chinh && !dung.has(m.x.id)); if (!c) break;
    const ba = [c];
    while (ba.length < 3) {
      const con = dat.filter((m) => !dung.has(m.x.id) && !ba.some((b) => b.x.id === m.x.id || b.loai === m.loai));
      // Món đủ làm chính để dành cho bộ dự phòng; chỉ lấy làm phụ khi không còn món nào khác loại.
      const ranh = con.some((m) => !m.chinh) ? con.filter((m) => !m.chinh) : con;
      const n = ranh.find((m) => !ba.some((b) => b.x.platform === m.x.platform)) || ranh[0]; if (!n) break;
      ba.push(n);
    }
    if (ba.length < 3) break;
    // Bộ đang hiện không chia món với bộ nào; các bộ dự phòng được dùng chung món phụ (mỗi lúc chỉ hiện một bộ).
    (bo.length ? ba.slice(0, 1) : ba).forEach((m) => dung.add(m.x.id)); bo.push({chinh: mon(ba[0]), phu: ba.slice(1).map(mon)});
  }
  // banner_mon: cùng lượt chọn, theo tên trường giao diện đọc (M7, chonB1). Thứ tự: bộ đang hiện, bộ dự phòng, rồi món đạt còn lại.
  // listingPriceVnd ở đây là giá cũ có căn cứ (giaCu), KHÔNG phải giá sàn đã bị lịch sử bác. Không có món chính thật thì mảng rỗng.
  const thuTu = new Set(bo.flatMap((b) => [b.chinh.id, ...b.phu.map((m) => m.id)])), byId = new Map(dat.map((m) => [m.x.id, m]));
  const banner_mon = bo.length ? [...[...thuTu].map((id) => byId.get(id)), ...dat.filter((m) => !thuTu.has(m.x.id))].slice(0, 12).map(({x, loai, g, d, chinh}) => ({
    id: x.id, platform: x.platform, name: x.name, ten_gon: tenGon(x.name), image: x.image, priceVnd: Number(x.priceVnd), listingPriceVnd: g.giaCu, goPath: x.goPath,
    can_cu: {loai: g.gia_cu_can_cu, ...(g.gia_cu_so_ngay ? {so_ngay: g.gia_cu_so_ngay, den: g.gia_cu_den} : {})}, lam_chinh: chinh,
    anh_nen_trang: true, nen_sang: d.nen, chan_trong: Math.min(d.chan, .3), nhom: loai, observedAt: x.observed_at || x.observedAt})) : [];
  return {bo: bo[0] || null, du_phong: bo.slice(1), banner_mon, do: {theo_san: theoSan, truot_anh: ly, dat: dat.length, so_bo: bo.length}};
}