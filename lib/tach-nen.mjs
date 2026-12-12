// lib/tach-nen.mjs (13/12 M1, TĐH GIAO_BANNER_MUA_1312): tách món khỏi nền trắng thành ảnh trong suốt cho banner.
// Theo mẫu tach-mon.html: loang từ mép vào, bỏ mảnh vụn, gọt viền trắng. Ba kiểu: sach (bìa chữ nhật, chỉ cắt khung), tam (loang nền trắng), cat (loang cả bóng đổ).
// Tách hỏng thì trả lý do, không trả ảnh: bộ chọn sẽ lấy món khác.
export const NGUONG_TACH = Object.freeze({canh: 360, dai: 640, mat: .03, ho: .06, vien: .18, sang: .3, biaKin: .97, toiDa: 58000});

// r: {width, height, data RGBA} đã cắt sát hàng, có lề trắng >= 4 điểm. kieu: 'tam' | 'cat'.
export function matNa({width: A, height: B, data: d}, kieu, giuLai = null, lo = true) {
  const n = A * B, mi = new Uint8Array(n), sa = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) { const a = Math.min(d[i], d[i + 1], d[i + 2]), b = Math.max(d[i], d[i + 1], d[i + 2]); mi[p] = a; sa[p] = b - a; }
  const mep = [];
  for (let x = 1; x < A - 1; x++) mep.push(mi[A + x], mi[(B - 2) * A + x]);
  for (let y = 1; y < B - 1; y++) mep.push(mi[y * A + 1], mi[y * A + A - 2]);
  mep.sort((a, b) => a - b);
  const giuaMep = mep[mep.length >> 1], ng = Math.min(246, giuaMep - 9), trang = (p) => mi[p] > ng && sa[p] < 14;
  const ke = (p, f) => { const x = p % A; if (x) f(p - 1); if (x < A - 1) f(p + 1); if (p >= A) f(p - A); if (p < n - A) f(p + A); };
  const nen = new Uint8Array(n), hang = [];
  for (let x = 0; x < A; x++) hang.push(x, (B - 1) * A + x);
  for (let y = 0; y < B; y++) hang.push(y * A, y * A + A - 1);
  for (const p of hang) nen[p] = 1;
  while (hang.length) { const p = hang.pop(), v = mi[p]; ke(p, (q) => { if (!nen[q] && (trang(q) || (kieu === 'cat' && sa[q] < 22 && mi[q] > 120 && Math.abs(mi[q] - v) < 6))) { nen[q] = 1; hang.push(q); } }); }
  // Lỗ thủng thật (quai, tay cầm, vòng dây): mảng trắng kín mà phần lớn mép nằm sát nền ngoài. Nhãn trắng giữa thân hàng thì giữ.
  const xa = new Int32Array(n).fill(-1); let lop = []; for (let p = 0; p < n; p++) if (nen[p]) { xa[p] = 0; lop.push(p); }
  const gioi = Math.round(Math.max(A, B) * .075);
  for (let k = 1; k <= gioi && lop.length; k++) { const sau = []; for (const p of lop) ke(p, (q) => { if (xa[q] < 0) { xa[q] = k; sau.push(q); } }); lop = sau; }
  const xet = new Uint8Array(n);
  if (lo) for (let s = 0; s < n; s++) {
    if (nen[s] || xet[s] || !trang(s)) continue;
    const vung = [s], bien = []; xet[s] = 1;
    for (let i = 0; i < vung.length; i++) { let m = false; ke(vung[i], (q) => { if (trang(q) && !nen[q]) { if (!xet[q]) { xet[q] = 1; vung.push(q); } } else m = true; }); if (m) bien.push(vung[i]); }
    const gan = bien.filter((p) => xa[p] >= 0).length / Math.max(1, bien.length), tinh = vung.filter((p) => mi[p] >= giuaMep - 5).length / vung.length;
    // Mảng lớn trắng tinh như nền (lòng tai nghe, vòng quai túi) cũng là lỗ, dù thân hàng phía dưới dày.
    if (vung.length > n * .004 && (gan >= .5 || (vung.length > n * .02 && tinh >= .93))) for (const p of vung) nen[p] = 1;
  }
  if (giuLai) for (let p = 0; p < n; p++) if (giuLai[p]) nen[p] = 0;
  // Giữ mảng hàng lớn nhất và các mảng >= 4% của nó (bộ hai, ba món); mảnh vụn bỏ.
  const nhan = new Int32Array(n), co = [0];
  for (let s = 0; s < n; s++) { if (nen[s] || nhan[s]) continue; const id = co.length, h = [s]; nhan[s] = id; let c = 0; while (h.length) { const p = h.pop(); c++; ke(p, (q) => { if (!nen[q] && !nhan[q]) { nhan[q] = id; h.push(q); } }); } co.push(c); }
  const lon = Math.max(...co), giu = new Uint8Array(n); let dt = 0, chac = 0, mat = 0;
  for (let p = 0; p < n; p++) {
    if (!nen[p] && co[nhan[p]] >= lon * .04) { giu[p] = 1; dt++; }
    if (mi[p] < 110 || sa[p] > 45) { chac++; if (!giu[p]) mat++; } // điểm chắc chắn là hàng: tối hoặc có màu
  }
  return {giu, dt, mi, sa, ng, mat: chac ? mat / chac : 1};
}

// Ghép hai kiểu: phần 'cat' bỏ thêm so với 'tam' mà mép ngoài sắc là hàng trắng (củ sạc, camera), trả lại; mép mờ dần là bóng đổ, bỏ.
export function matNaGhep(r) {
  const A = r.width, B = r.height, n = A * B, t = matNa(r, 'tam'), c = matNa(r, 'cat'), xet = new Uint8Array(n), lai = new Uint8Array(n);
  const khac = (p) => t.giu[p] && !c.giu[p], cach = [3, -3, 3 * A, -3 * A]; let co = false;
  for (let s = 0; s < n; s++) {
    if (xet[s] || !khac(s)) continue;
    const v = [s]; xet[s] = 1; let bien = 0, sac = 0;
    for (let i = 0; i < v.length; i++) {
      const p = v[i], x = p % A; let ngoai = false;
      for (const q of [x ? p - 1 : -1, x < A - 1 ? p + 1 : -1, p - A, p + A]) { if (q < 0 || q >= n) continue; if (khac(q)) { if (!xet[q]) { xet[q] = 1; v.push(q); } } else if (!t.giu[q]) ngoai = true; }
      if (ngoai) { let g = 0, do2 = false; for (const k of cach) { const a = p + k, b = p - k; if (a >= 0 && a < n && b >= 0 && b < n && khac(a) && !t.giu[b]) { g = Math.max(g, t.mi[b] - t.mi[a]); do2 = true; } } if (do2) bien++; if (g >= 12) sac++; }
    }
    // Bóng tiếp đất có thể sắc mép: mảng nhỏ, dẹt ngang, nằm sát đáy hàng thì vẫn là bóng.
    let bx0 = A, bx1 = 0, by0 = B, by1 = 0; for (const p of v) { const x = p % A, y = (p - x) / A; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    const dat = v.length < n * .08 && v.length > n * .004 && by1 > B * .93 && (bx1 - bx0) > (by1 - by0) * 1.3 && (bx1 - bx0) > A * .4;
    if (!dat && (bien ? sac >= bien * .5 : v.length > n * .0005)) { co = true; for (const p of v) lai[p] = 1; }
  }
  return co ? matNa(r, 'cat', lai) : c;
}

const phinh = (g, A, B, r, v) => { // nở (v=1) hoặc co (v=0) theo ô vuông bán kính r, tách hai chiều
  const t = new Uint8Array(g.length), o = new Uint8Array(g.length);
  for (let y = 0; y < B; y++) { let c = -1e9; for (let x = 0; x < A; x++) { if (g[y * A + x] === v) c = x; if (x - c <= r) t[y * A + x] = 1; } c = 1e9; for (let x = A - 1; x >= 0; x--) { if (g[y * A + x] === v) c = x; if (c - x <= r) t[y * A + x] = 1; } }
  for (let x = 0; x < A; x++) { let c = -1e9; for (let y = 0; y < B; y++) { if (t[y * A + x]) c = y; if (y - c <= r) o[y * A + x] = 1; } c = 1e9; for (let y = B - 1; y >= 0; y--) { if (t[y * A + x]) c = y; if (c - y <= r) o[y * A + x] = 1; } }
  if (!v) for (let i = 0; i < o.length; i++) o[i] = 1 - o[i];
  return o;
};

// Số đo mặt nạ: ho = phần khuyết do loang ăn vào thân (đóng khe bán kính 1,5%); vien = phần viền còn trắng; bong = phần bóng xám còn sót sát viền dưới.
export function doMatNa(m, A, B) {
  const r = Math.max(2, Math.round(Math.max(A, B) * .015)), dong = phinh(phinh(m.giu, A, B, r, 1), A, B, r, 0); let khe = 0, vien = 0, sang = 0, xam = 0, trang = 0;
  for (let p = 0; p < m.giu.length; p++) {
    if (dong[p] && !m.giu[p]) khe++;
    if (!m.giu[p]) continue;
    if (m.mi[p] > 235 && m.sa[p] < 20) trang++;
    if (m.sa[p] < 14 && m.mi[p] > 150 && m.mi[p] <= m.ng && p >= A * B * .6) xam++;
    const x = p % A; if (x > 1 && x < A - 2 && p >= 2 * A && p < (B - 2) * A && m.giu[p - 2] && m.giu[p + 2] && m.giu[p - 2 * A] && m.giu[p + 2 * A]) continue;
    vien++; if (m.mi[p] > m.ng - 6 && m.sa[p] < 14) sang++;
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return {dt: r3(m.dt / (A * B)), mat: r3(m.mat), ho: r3(khe / Math.max(1, m.dt)), vien: r3(sang / Math.max(1, vien)), xam: r3(xam / Math.max(1, m.dt)), sang: r3(trang / Math.max(1, m.dt))};
}

// Trả {width, height, data RGBA, do} đã gọt viền và cắt sát hàng, hoặc {loi}. canhGoc: cạnh dài của hàng trong ảnh gốc (điểm ảnh).
export function tachNen(r, {sach = false, bia = false, canhGoc = 1e9} = {}) {
  const A = r.width, B = r.height;
  if (canhGoc < NGUONG_TACH.canh) return {loi: 'qua-nho'};
  let alpha, so = {kieu: 'sach'};
  if (sach) { // bìa chữ nhật kín: cắt khung, bỏ lề 5 điểm thêm vào và 2 điểm mép
    const tr = (p) => { const i = p * 4, a = Math.min(r.data[i], r.data[i + 1], r.data[i + 2]); return a > 236 && Math.max(r.data[i], r.data[i + 1], r.data[i + 2]) - a < 16; };
    const le = (f, dai) => { let k = 5; for (; k < 22; k++) { let c = 0; for (let j = 22; j < dai - 22; j++) if (tr(f(k, j))) c++; if (c < (dai - 44) * .6) break; } return k + 2; };
    const tg = le((k, j) => j * A + k, B), ph = le((k, j) => j * A + A - 1 - k, B), tn = le((k, j) => k * A + j, A), du = le((k, j) => (B - 1 - k) * A + j, A);
    alpha = new Uint8Array(A * B); for (let y = tn; y < B - du; y++) alpha.fill(255, y * A + tg, y * A + A - ph);
  } else if (bia) { // sách chưa chắc kín khung (bìa sáng, bộ nhiều cuốn): loang từ ngoài, phải ra đúng hình chữ nhật thì mới cắt theo khung
    const m = matNa(r, 'tam', null, false); let x0 = A, x1 = -1, y0 = B, y1 = -1; so = {kieu: 'bia'};
    for (let p = 0; p < A * B; p++) if (m.giu[p]) { const x = p % A, y = (p - x) / A; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const day = x1 < 0 ? 0 : m.dt / ((x1 - x0 + 1) * (y1 - y0 + 1)); so.day = Math.round(day * 1000) / 1000;
    if (day < NGUONG_TACH.biaKin) return {loi: 'bia-lan-nen', do: so};
    alpha = new Uint8Array(A * B); for (let y = y0 + 2; y < y1 - 1; y++) alpha.fill(255, y * A + x0 + 2, y * A + x1 - 1);
  } else {
    const m = matNaGhep(r); so = {kieu: 'mon', ...doMatNa(m, A, B)};
    const N = NGUONG_TACH, loi = so.mat > N.mat ? 'mat-mang' : so.ho > N.ho ? 'khuyet-mep' : so.vien > N.vien || so.sang > N.sang ? 'con-nen-trang' : so.dt < .12 ? 'qua-nho' : null;
    if (loi) return {loi, do: so};
    alpha = new Uint8Array(A * B);
    for (let y = 0; y < B; y++) for (let x = 0; x < A; x++) { // làm mềm mép và gọt khoảng 1 điểm viền trắng
      let c = 0, k = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const X = x + i, Y = y + j; if (X >= 0 && X < A && Y >= 0 && Y < B) { c += m.giu[Y * A + X]; k++; } }
      alpha[y * A + x] = Math.round(Math.max(0, Math.min(1, (c / k - .62) * 3)) * 255);
    }
  }
  let x0 = A, x1 = -1, y0 = B, y1 = -1;
  for (let y = 0; y < B; y++) for (let x = 0; x < A; x++) if (alpha[y * A + x] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  if (x1 < 0) return {loi: 'trong', do: so};
  const w = x1 - x0 + 1, h = y1 - y0 + 1, data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (y + y0) * A + x + x0, q = (y * w + x) * 4; if (alpha[p]) { data[q] = r.data[p * 4]; data[q + 1] = r.data[p * 4 + 1]; data[q + 2] = r.data[p * 4 + 2]; data[q + 3] = alpha[p]; } }
  return {width: w, height: h, data, do: so};
}