'use strict';
// 14/12 M3 (TĐH): luật chấm KC-04 và GC-06 của qa/kiem-toan-y-tuong.cjs.
// Gốc (M2 truy, TĐH xác nhận home-v3.js:958-967): "Còn 17 ngày" trên trang là HẠN VÉ MÃ do J.hanVe in từ expires_at thật, không phải đếm ngày sale.
//  KC-04: mỗi vé có chữ hạn phải khớp expires_at của chính mã đó, lệch tối đa 1 ngày. Vé có chữ hạn mà không tìm được expires_at -> FAIL.
//  GC-06: chỉ xét huy hiệu sale "Còn N ngày · <sàn>" và lịch 14 ngày. Có huy hiệu mà không có mốc có nguồn -> FAIL. Không có huy hiệu -> không áp dụng (ghi PASS).
const NGAY = 864e5, GMT7 = 7 * 36e5;
const SAN = /(Shopee|Lazada|TikTok|Tiki|CellphoneS)/i;

// Đọc chữ hạn thành ngày hạn dự kiến (ms, giờ VN) để so với expires_at. Trả null khi không phải chữ hạn.
function docChuHan(chu, nowMs) {
  const s = String(chu || '').replace(/\s+/g, ' ').trim();
  let m = s.match(/Còn (\d+) ngày/i);
  if (m) return { kieu: 'ngay', ms: nowMs + Number(m[1]) * NGAY, rong: NGAY, chu: m[0] }; // hanVe lam tron xuong: 'Con N ngay' = con tu N toi duoi N+1 ngay
  m = s.match(/Còn (\d+) giờ/i);
  if (m) return { kieu: 'gio', ms: nowMs + Number(m[1]) * 36e5, chu: m[0] };
  m = s.match(/Còn (\d+) phút/i);
  if (m) return { kieu: 'phut', ms: nowMs + Number(m[1]) * 6e4, chu: m[0] };
  const n = new Date(nowMs + GMT7);
  m = s.match(/Hết (\d{1,2}):(\d{2})/i);
  if (m) return { kieu: 'homnay', ms: Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), +m[1], +m[2]) - GMT7, chu: m[0] };
  m = s.match(/Hạn (\d{1,2}):(\d{2}) mai/i);
  if (m) return { kieu: 'mai', ms: Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1, +m[1], +m[2]) - GMT7, chu: m[0] };
  m = s.match(/Hạn (\d{1,2})\/(\d{1,2})/i);
  if (m) { let y = n.getUTCFullYear(); if (+m[2] < n.getUTCMonth() + 1 - 6) y++; return { kieu: 'ddmm', ms: Date.UTC(y, +m[2] - 1, +m[1], 23, 59) - GMT7, chu: m[0] }; }
  return null;
}

const so = s => Number(String(s || '').replace(/[^\d]/g, '')) || 0;
const sanCua = p => String(p || '').toLowerCase().replace(/shop$/, '').slice(0, 4);
// Đọc vé: sàn (data-plat hoặc chữ đầu vé), "Bớt X đ", "Đơn từ Y đ", "N%", "tối đa Z đ"; trả các mã cùng sàn khớp mọi số vé có in.
function khopTheoNoiDung(v, ma) {
  const t = String(v.the || ''), san = sanCua(v.san || (t.match(/^(Shopee|Lazada|TikTok|Tiki|CellphoneS)/i) || [])[1]);
  const bot = (t.match(/Bớt ([\d.]+)đ/i) || [])[1], don = (t.match(/Đơn từ ([\d.]+)đ/i) || [])[1], pct = (t.match(/(\d+)%/) || [])[1], toiDa = (t.match(/tối đa ([\d.]+)đ/i) || [])[1];
  if (!(bot || don || pct)) {
    // Ưu đãi không in số (vd "Thẻ VPBank · Còn 17 ngày"): khớp theo tên riêng trên vé có trong tiêu đề mã cùng sàn.
    const ten = (t.match(/\b[A-Z][A-Za-z0-9]{3,}\b/g) || []).filter(w => !/^(Shopee|Lazada|TikTok|Tiki|CellphoneS|Còn|Hạn|Hết|Lưu|Xem|Lấy)$/i.test(w));
    if (!ten.length) return [];
    return (ma || []).filter(x => (!san || sanCua(x.platform) === san) && ten.some(w => String(x.title || '').toUpperCase().includes(w.toUpperCase())));
  }
  return (ma || []).filter(x => {
    if (san && sanCua(x.platform) !== san) return false;
    const xDon = x.min_spend ?? x.don_tu, xToiDa = x.giam_toi_da, xBot = x.discount_vnd;
    if (don && (xDon == null || so(don) !== Number(xDon))) return false;
    if (toiDa && xToiDa != null && so(toiDa) !== Number(xToiDa)) return false;
    if (pct && x.value != null && Number(x.value) !== Number(pct)) return false;
    if (!pct && bot && xBot != null && so(bot) !== Number(xBot)) return false;
    return true;
  });
}

// ves: [{chu: 'Còn 17 ngày', the: 'chữ cả vé', san: 'lazada'}]; ma: [{code, platform, expires_at, ...}] từ snapshot.
function chamKC04(ves, ma, nowMs) {
  const theoMa = new Map();
  for (const x of ma || []) { const c = String(x?.code || x?.ma_chep || '').trim().toUpperCase(); if (c.length >= 4 && !theoMa.has(c)) theoMa.set(c, x); }
  const maDai = [...theoMa.keys()].sort((a, b) => b.length - a.length);
  let khop = 0; const loi = [];
  for (const v of ves || []) {
    const h = docChuHan(v.chu, nowMs); if (!h) continue;
    const the = String(v.the || '').toUpperCase();
    // Vé trên trang không in mã: khớp theo mã in trên vé, không có thì theo sàn + mức bớt + đơn tối thiểu + tối đa (chữ vé in từ chính dữ liệu mã).
    const code = maDai.find(c => the.includes(c));
    const ung = code ? [theoMa.get(code)] : khopTheoNoiDung(v, ma);
    const nhan = code || String(ung[0]?.code || ung[0]?.title || '').slice(0, 30);
    if (!ung.length) { loi.push(`"${h.chu}" khong tim duoc ma khop ve`); continue; }
    const coHan = ung.map(x => Date.parse(x.expires_at || x.expiresAt || '')).filter(Number.isFinite);
    if (!coHan.length) { loi.push(`"${h.chu}" ma ${nhan} khong co expires_at`); continue; }
    const cuoi = h.ms + (h.rong || 0), lechCua = exp => (exp < h.ms ? h.ms - exp : exp > cuoi ? exp - cuoi : 0) / NGAY;
    const lech = Math.min(...coHan.map(lechCua));
    if (lech > 1) loi.push(`"${h.chu}" ma ${nhan} lech expires_at ${lech.toFixed(1)} ngay`); else khop++;
  }
  const tong = khop + loi.length;
  if (!tong) return { s: 'PASS', ev: 'khong co ve nao ghi han (khong ap dung)' };
  return loi.length ? { s: 'FAIL', ev: `${loi.length}/${tong} ve sai han: ${loi.slice(0, 3).join('; ')}` } : { s: 'PASS', ev: `${khop}/${tong} ve ghi han khop expires_at cua chinh ma (lech <= 1 ngay)` };
}

// Huy hiệu sale trên trang: "Còn N ngày · Shopee" hoặc "Còn N ngày · Shopee (16/12)".
function timHuyHieuSale(text) {
  const out = []; const re = /Còn (\d+) ngày\s*·\s*(Shopee|Lazada|TikTok|Tiki|CellphoneS)/gi; let m;
  while ((m = re.exec(String(text || '')))) out.push({ chu: m[0], ngay: +m[1], san: m[2] });
  return out;
}

// moc: các mốc sale có nguồn (rolling14DayJourney, nextSaleWindow, sự kiện). coLich14: trang có lịch 14 ngày.
function chamGC06(text, coLich14, moc, nowMs) {
  const hh = timHuyHieuSale(text);
  const coNguon = (moc || []).filter(x => { const dt = Date.parse(x?.date || x?.startAt || x?.starts_at || x?.endAt || x?.ends_at || ''); return Number.isFinite(dt) && dt >= nowMs - NGAY && Boolean(x?.source || x?.source_type || x?.observed_at || x?.sourceUrl); });
  if (!hh.length && !coLich14) return { s: 'PASS', ev: 'khong co huy hieu sale "Con N ngay · san" hay lich 14 ngay (khong ap dung)' };
  if (!coNguon.length) return { s: 'FAIL', ev: `co ${hh.length ? 'huy hieu "' + hh[0].chu + '"' : 'lich 14 ngay'} nhung 0 moc sale co nguon` };
  const lech = hh.filter(h => !coNguon.some(x => { const dt = Date.parse(x.date || x.startAt || x.starts_at || x.endAt || x.ends_at); return Math.abs(dt - (nowMs + h.ngay * NGAY)) <= 1.5 * NGAY && (!x.platform || SAN.test(String(x.platform)) && String(x.platform).toLowerCase().startsWith(h.san.toLowerCase().slice(0, 4))); }));
  return lech.length ? { s: 'FAIL', ev: `${lech.length}/${hh.length} huy hieu khong khop moc co nguon: ${lech.slice(0, 2).map(h => h.chu).join('; ')}` } : { s: 'PASS', ev: `${hh.length} huy hieu sale + lich ${coLich14 ? 'co' : 'khong'}; ${coNguon.length} moc co nguon` };
}

module.exports = { docChuHan, khopTheoNoiDung, chamKC04, timHuyHieuSale, chamGC06 };
