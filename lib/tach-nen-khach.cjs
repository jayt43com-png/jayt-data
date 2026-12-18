/* lib/tach-nen-khach.cjs (14/12 M2, TĐH F-3): BẢN CHÉP NGUYÊN ui/tach-nen.js của jayt-studio (commit 7507f9a1, nhánh m6-f3) để Actions tách nền đúng như máy khách.
   Đổi luật ở studio thì chép lại tệp này và tăng LUAT trong lib/anh-cat.mjs. Không sửa riêng ở đây.
   18/12 TĐH P0: luật "nhieu" (LUAT 2) và "dai" 3 lần (LUAT 3) sửa ở ĐÂY trước; studio chép hai dòng đó sang ui/tach-nen.js sau khi go-live-3 lên. */
/* 13/12 M4 (Chủ tịch: banner phẳng, món thật tách nền có bóng): tách nền trắng của ảnh món ngay trên máy khách, không cần job ảnh riêng.
   Ảnh 5 sàn đều cho đọc điểm ảnh (ACAO *). Chỉ nhận ảnh chụp sạch: nền sáng đều, món nguyên vẹn; ảnh có chữ quảng cáo, nền rối, món bị cắt mép thì loại để banner lấy món kế tiếp.
   cat(px, w, h, o) là hàm thuần trên mảng RGBA: trả { ok, ly, px, x, y, w, h, sang }. sang = độ sáng trung bình phần món (0-1) để chọn màu nền.
   anh(img, o) vẽ ảnh đã tải vào canvas rồi gọi cat, trả thêm canvas đã cắt sát món. */
(function (root) {
  'use strict';
  var J = root.JTUI = root.JTUI || {};
  function loai(ly) { return { ok: false, ly: ly }; }
  function cat(px, w, h, o) {
    o = o || {};
    var n = w * h, i, x, y, p, nen = new Uint8Array(n), sR = 0, sG = 0, sB = 0, dem = 0, vien = [];
    for (x = 0; x < w; x++) vien.push(x, (h - 1) * w + x);
    for (y = 1; y < h - 1; y++) vien.push(y * w, y * w + w - 1);
    function sang(q) { var a = px[q * 4], b = px[q * 4 + 1], c = px[q * 4 + 2], t = px[q * 4 + 3]; return t < 20 || (Math.min(a, b, c) >= 226 && Math.max(a, b, c) - Math.min(a, b, c) <= 20); }
    vien.forEach(function (q) { if (sang(q)) { dem++; var t = px[q * 4 + 3] < 20; sR += t ? 255 : px[q * 4]; sG += t ? 255 : px[q * 4 + 1]; sB += t ? 255 : px[q * 4 + 2]; } });
    if (dem / vien.length < 0.94) {
      /* bìa sách cao hết ảnh vuông: hai cột mép trắng là đủ; không thì cả tấm là bìa */
      var cot = 0; for (y = 0; y < h; y++) cot += (sang(y * w) ? 1 : 0) + (sang(y * w + w - 1) ? 1 : 0);
      if (!o.bia) return loai('nen'); if (cot / (2 * h) < 0.94) return bia(px, w, h);
    }
    var R = sR / dem, G = sG / dem, B = sB / dem;
    function xa(q) { return px[q * 4 + 3] < 20 ? 0 : Math.max(Math.abs(px[q * 4] - R), Math.abs(px[q * 4 + 1] - G), Math.abs(px[q * 4 + 2] - B)); }
    /* loang từ mép: điểm sát màu nền, hoặc bóng đổ xám nhạt đổi màu từ từ */
    var hang = new Int32Array(n), dau = 0, cuoi = 0;
    vien.forEach(function (q) { if (!nen[q] && xa(q) <= 16) { nen[q] = 1; hang[cuoi++] = q; } });
    while (dau < cuoi) {
      p = hang[dau++]; x = p % w;
      for (i = 0; i < 4; i++) {
        var q = i === 0 ? (x ? p - 1 : -1) : i === 1 ? (x < w - 1 ? p + 1 : -1) : i === 2 ? p - w : p + w;
        if (q < 0 || q >= n || nen[q]) continue;
        var d = xa(q), a = px[q * 4], b = px[q * 4 + 1], c = px[q * 4 + 2];
        if (d <= 12 || (Math.min(a, b, c) >= 200 && Math.max(a, b, c) - Math.min(a, b, c) <= 12 && Math.abs(a - px[p * 4]) <= 3 && Math.abs(c - px[p * 4 + 2]) <= 3)) { nen[q] = 1; hang[cuoi++] = q; }
      }
    }
    /* các mảng không phải nền: mảng lớn là món, nhiều mảng nhỏ là chữ in trên ảnh */
    var nhan = new Int32Array(n), co = [0], so = 0, tong = 0;
    for (var s = 0; s < n; s++) {
      if (nen[s] || nhan[s]) continue;
      so++; co[so] = 0; dau = 0; cuoi = 0; hang[cuoi++] = s; nhan[s] = so;
      while (dau < cuoi) {
        p = hang[dau++]; x = p % w; co[so]++;
        if (x && !nen[p - 1] && !nhan[p - 1]) { nhan[p - 1] = so; hang[cuoi++] = p - 1; }
        if (x < w - 1 && !nen[p + 1] && !nhan[p + 1]) { nhan[p + 1] = so; hang[cuoi++] = p + 1; }
        if (p >= w && !nen[p - w] && !nhan[p - w]) { nhan[p - w] = so; hang[cuoi++] = p - w; }
        if (p < n - w && !nen[p + w] && !nhan[p + w]) { nhan[p + w] = so; hang[cuoi++] = p + w; }
      }
      tong += co[so];
    }
    var lon = Math.max.apply(null, co);
    if (lon < n * 0.08) return loai('nho');
    var vun = 0, giu = co.map(function (c, j) { if (!j) return false; if (c >= lon * 0.12) return true; if (c > n * 0.0004) vun++; return false; });
    var soMon = giu.filter(Boolean).length; if (vun > 5 || soMon > 3) return loai('chu');
    /* 18/12 TĐH: từ 2 mảng lớn là ảnh ghép nhiều món (túi + mũ, hộp + chuột), tách ra bẩn; bìa sách giữ như cũ */
    if (soMon > 1 && !o.bia) return loai('nhieu');
    var x0 = w, y0 = h, x1 = -1, y1 = -1, mon = 0, mep = 0;
    for (p = 0; p < n; p++) if (giu[nhan[p]]) { x = p % w; y = (p - x) / w; mon++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    vien.forEach(function (q) { if (giu[nhan[q]]) mep++; });
    if (!o.bia && mep / vien.length > 0.05) return loai('mep');
    var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (mon / (bw * bh) < 0.36) return loai('rong');
    /* 18/12 TĐH (LUAT 3): 2,4 -> 3 để bàn phím (2,5-2,6) được nhận */
    if (bw / bh > 3 || bh / bw > 3.2) return loai('dai');
    if (mon / (bw * bh) > 0.93 && bh / bw < 1.15) return loai('khung');
    /* bìa sách: giữ nguyên khung chữ nhật, không khuyết góc trắng */
    if (o.bia && mon / (bw * bh) > 0.82 && bw / bh < 0.95) { var bi = new Uint8ClampedArray(bw * bh * 4); for (y = 0; y < bh; y++) bi.set(px.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + bw) * 4), y * bw * 4); var kb = bia(bi, bw, bh); if (kb.ok) return kb; }
    /* món màu trắng trên nền trắng: mép món lẫn vào nền, tách ra bị khuyết; bìa sách gần kín khung chữ nhật thì vẫn nhận */
    var tr = 0; for (p = 0; p < n; p++) if (giu[nhan[p]] && Math.min(px[p * 4], px[p * 4 + 1], px[p * 4 + 2]) >= 218) tr++;
    if (tr / mon > 0.2 && mon / (bw * bh) < 0.93) return loai('trang');
    /* mép món: tách phần màu nền lẫn vào để không viền trắng trên nền tối */
    var ra = new Uint8ClampedArray(bw * bh * 4), tS = 0, tN = 0;
    for (y = 0; y < bh; y++) for (x = 0; x < bw; x++) {
      p = (y + y0) * w + x + x0; var r = (y * bw + x) * 4;
      if (!giu[nhan[p]]) continue;
      var gan = false;
      for (var dy = -2; dy <= 2 && !gan; dy++) for (var dx = -2; dx <= 2; dx++) { var xx = x + x0 + dx, yy = y + y0 + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && nen[yy * w + xx]) { gan = true; break; } }
      var al = gan ? Math.min(1, xa(p) / 64) : 1;
      if (al < 0.08) continue;
      ra[r] = (px[p * 4] - R * (1 - al)) / al; ra[r + 1] = (px[p * 4 + 1] - G * (1 - al)) / al; ra[r + 2] = (px[p * 4 + 2] - B * (1 - al)) / al; ra[r + 3] = al * 255;
      if (al > 0.5) { tS += (ra[r] * 0.299 + ra[r + 1] * 0.587 + ra[r + 2] * 0.114) / 255; tN++; }
    }
    return { ok: true, ly: '', px: ra, x: x0, y: y0, w: bw, h: bh, sang: tN ? tS / tN : 0.5 };
  }
  /* bìa sách chụp kín khung: cả tấm là món */
  function bia(px, w, h) {
    if (w / h > 0.95 || h / w > 1.9) return loai('nen');
    var t = 0; for (var i = 0; i < w * h; i++) t += (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
    return { ok: true, ly: 'bia', px: new Uint8ClampedArray(px), x: 0, y: 0, w: w, h: h, sang: t / (w * h) };
  }
  function anh(img, o) {
    o = o || {};
    var W = img.naturalWidth, H = img.naturalHeight, doc = root.document, t = Math.min(1, (o.canh || 380) / Math.max(W, H));
    if (!W || !H) return loai('tai');
    var c = doc.createElement('canvas'), w = c.width = Math.max(1, Math.round(W * t)), h = c.height = Math.max(1, Math.round(H * t)), g = c.getContext('2d', { willReadFrequently: true });
    try { g.drawImage(img, 0, 0, w, h); var k = cat(g.getImageData(0, 0, w, h).data, w, h, o); } catch (e) { return loai('doc'); }
    if (!k.ok) return k;
    c.width = k.w; c.height = k.h; g.putImageData(new root.ImageData(k.px, k.w, k.h), 0, 0);
    k.canvas = c; k.px = null; return k;
  }
  /* bản thu nhỏ của chính ảnh sàn (nhẹ hơn 10 lần); dạng lạ thì giữ nguyên */
  /* w: bề rộng cần (13/12 M3 F-3: điện thoại dùng ≤ 320px); mặc định 450 như cũ */
  function nho(u, w) {
    u = String(u || ''); w = w === 240 || w === 320 ? w : 450;
    if (/^https:\/\/down-vn\.img\.susercontent\.com\/file\/[\w-]+$/.test(u)) return u + '@resize_w' + w + '_nl.webp';
    if (/^https:\/\/salt\.tikicdn\.com\/ts\//.test(u)) return u.replace('.com/ts/', '.com/cache/' + (w < 450 ? '280x280' : '550x550') + '/ts/');
    if (/^https:\/\/(?:lzd-img-global|vn-live-01)\.slatic\.net\/.+\.(jpg|jpeg|png)$/i.test(u)) return u.replace(/_\d+x\d+q\d+\.jpg$/i, '') + (w < 450 ? '_300x300q80.jpg_.webp' : '_400x400q80.jpg_.webp'); /* 14/12 M6 F-3: bỏ cỡ có sẵn trước khi gắn (từng ra _400x400q80.jpg_300x300q80.jpg); thêm host vn-live-01 (PNG gốc 1.097 KB); bản webp của CDN: PNG 74 -> 6 KB, JPG 28 -> 20 KB, CORS * như cũ */ if (/^https:\/\/cdn2\.cellphones\.com\.vn\/insecure\/rs:fill:\d+:\d+\/(?:enlarge:\d\/)?(?:q:\d+\/)?(?:f:\w+\/)?plain\//.test(u)) return u.replace(/^(https:\/\/cdn2\.cellphones\.com\.vn\/insecure\/rs:fill:)\d+:\d+\/(?:enlarge:\d\/)?(?:q:\d+\/)?(?:f:\w+\/)?/, '$1' + (w < 450 ? '300:300' : '400:400') + '/q:80/f:webp/'); /* 14/12 M6 F-3: bản 1028px q100 PNG 173 KB, giải mã + đọc điểm ảnh ~150 ms luồng chính; webp 300px 2 KB, CORS * */
    return u;
  }
  /* 13/12 M6 F-3: tách nền đọc từng điểm ảnh (330 ms máy chậm), để sau lần vẽ đầu của trang */
  function sauVe(f) { if (typeof root.requestAnimationFrame !== 'function' || (root.document && root.document.hidden)) return Promise.resolve().then(f); root.requestAnimationFrame(function () { root.setTimeout(f, 0); }); }
  /* chạy f lúc máy rảnh (tối đa 3 s), cho tấm banner khách chưa thấy */
  function ranh(f) { if (typeof root.requestIdleCallback === 'function') root.requestIdleCallback(f, { timeout: 3000 }); else if (typeof root.setTimeout === 'function') root.setTimeout(f, 300); else Promise.resolve().then(f); }
  J.tachNen = { cat: cat, anh: anh, nho: nho, sauVe: sauVe, ranh: ranh };
  if (typeof module === 'object' && module.exports) module.exports = J.tachNen;
})(typeof window !== 'undefined' ? window : globalThis);
