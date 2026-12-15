// radar-ma.mjs (15/12 M2, S70, Chủ tịch qua TĐH): radar mã theo KHUNG GIỜ của các sàn từ kênh công khai (Telegram t.me/s, lịch săn sale).
// Mỗi DÒNG mã bóc riêng: số của mã nào gắn đúng mã đó (bộ cũ lẫn số giữa các mã). Chỉ lấy dữ kiện (%, tối đa, đơn từ, giờ mở, mã chữ),
// không chép câu chữ. Phạm vi nói thật: ShopeeVIP, Voucher Xtra, lọc tài khoản, shop mới, ngành hàng... KHÔNG bao giờ là "dùng mọi shop".
// Mã chỉ sống trong ngày của bài đăng; hết khung cuối thì hết hạn. Link của họ chỉ dùng để biết trang đích, rồi bọc link JayT.
import {createHash} from 'node:crypto';

const GIO_VN = 7 * 3600000;
const KHUNG = [0, 9, 12, 15, 18, 21, 24];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const AFF = {
 shopee: 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=',
 lazada: 'https://go.isclix.com/deep_link/7056405346456083290/5087153089503673507?url='
};
export const TRANG_MA = {shopee: 'https://shopee.vn/m/ma-giam-gia', lazada: 'https://www.lazada.vn/voucher/'};
const TEN_SAN = {shopee: 'Shopee', lazada: 'Lazada', tiktokshop: 'TikTok Shop', tiki: 'Tiki'};
const hash = (s, n = 12) => createHash('sha256').update(String(s)).digest('hex').slice(0, n);
const dd = n => Math.round(n).toLocaleString('de-DE') + 'đ';
const giaiMa = s => String(s || '').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
 .replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// ---- Telegram t.me/s/<kênh>: bài -> {id, at, dong[]} ; link giữ dạng \u0001href\u0002 ----
export function docTelegram(html) {
 return String(html || '').split('tgme_widget_message_wrap').slice(1).map(x => {
  const id = (x.match(/data-post="([^"]+)"/) || [])[1] || null;
  const at = (x.match(/<time[^>]*datetime="([^"]+)"/) || [])[1] || null;
  const raw = (x.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
  const txt = raw.replace(/<br\s*\/?>/gi, '\n').replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => `${t.replace(/<[^>]+>/g, '')} \u0001${h}\u0002`)
   .replace(/<[^>]+>/g, '');
  return {id, at, dong: giaiMa(txt).normalize('NFC').split('\n').map(s => s.replace(/[ \t]+/g, ' ').trim()).filter(Boolean)};
 }).filter(b => b.id && b.at);
}

// ---- tiền: "100k", "1,2tr", "12tr", "500" (trần không đơn vị < 1000 = nghìn), "0đ", "0" ----
const TIEN = String.raw`(\d+(?:[.,]\d+)?)\s*(triệu|tr|k|đ|vnđ)?(?![\d%])`;
export function tien(so, dv) {
 const n = parseFloat(String(so).replace(',', '.'));
 if (!Number.isFinite(n)) return null;
 const d = String(dv || '').toLowerCase();
 if (d === 'tr' || d === 'triệu') return Math.round(n * 1e6);
 if (d === 'k') return Math.round(n * 1000);
 if (n === 0) return 0;
 if (d === 'đ' || d === 'vnđ') return n >= 1000 ? Math.round(n) : (String(so).includes('.') ? Math.round(n * 1000) : null);
 return n < 1000 ? Math.round(n * 1000) : Math.round(n);
}
const NOI = String.raw`\s*(?:\/|(?:áp\s+)?(?:cho\s+)?(?:đơn\s+)?từ)\s*`;

// Một dòng -> các bộ số {kind, value, max, min}. "30% max 500/500, 150K/0đ" -> 3 bộ cùng 30%.
export function soCuaDong(s) {
 const t = s.normalize('NFC');
 const out = [];
 const pm = t.match(new RegExp(String.raw`(\d{1,2})\s*%\s*,?\s*(?:max|tối đa|toi da)\s*` + TIEN + NOI + TIEN, 'iu'));
 if (pm) {
  const pct = +pm[1], max = tien(pm[2], pm[3]), min = tien(pm[4], pm[5]);
  if (pct > 0 && pct <= 90 && max >= 10000 && min !== null) out.push({kind: 'PERCENT', value: pct, max, min});
  let rest = t.slice(pm.index + pm[0].length), m2;

  while ((m2 = rest.match(new RegExp(String.raw`^\s*,\s*` + TIEN + String.raw`\s*\/\s*` + TIEN, 'iu')))) {
   const mx = tien(m2[1], m2[2]), mn = tien(m2[3], m2[4]);
   if (mx >= 10000 && mn !== null && !out.some(o => o.max === mx && o.min === mn)) out.push({kind: 'PERCENT', value: pct, max: mx, min: mn});
   rest = rest.slice(m2[0].length);
  }
  return out;
 }
 const am = t.match(new RegExp(String.raw`giảm\s+` + TIEN + String.raw`\s*(?:áp\s+)?(?:cho\s+)?đơn\s+(?:hàng\s+)?từ\s*` + TIEN, 'iu'));
 if (am) {
  const bot = tien(am[1], am[2]), min = tien(am[3], am[4]);
  if (bot >= 10000 && min !== null && (min === 0 || bot < min)) out.push({kind: 'AMOUNT', value: bot, max: bot, min});
 }
 return out;
}

// ---- giờ mở ở đầu dòng: "9h, 12h, 15h: ..." / "15H: ..." ----
export function gioDauDong(s) {
 const m = s.match(/^((?:\d{1,2}\s*h\s*(?:,|và|&)?\s*)+)(?:-\s*\d{1,2}\s*h\s*)?:/iu);
 return m ? [...new Set([...m[1].matchAll(/(\d{1,2})\s*h/giu)].map(x => +x[1]).filter(h => h >= 0 && h <= 23))].sort((a, b) => a - b) : [];
}

const SAN_RE = [['lazada', /lazada|lazmall|tmall|#lazada/i], ['tiktokshop', /tiktok/i], ['tiki', /\btiki\b/i], ['shopee', /shopee|svip/i]];
const sanCua = s => (SAN_RE.find(([, re]) => re.test(s)) || [])[0] || null;
const MA_CHU_BO = /^(SHOPEE|LAZADA|TMALL|SVIP|VOUCHER|FREESHIP|XTRA|DEAL|MALL)$/;
export const maChu = s => (s.match(/\b([A-Z][A-Z0-9]{5,19})\b/g) || []).find(w => !MA_CHU_BO.test(w) && (/\d/.test(w) || /^AFF[A-Z]/.test(w))) || null;

// Phạm vi theo mục + dòng. Trả null = bỏ (kênh riêng: live, video, khách mới, hoàn xu).
export function phamViCua(muc, dong) {
 const s = `${muc} ${dong}`.toLowerCase();
 if (/hoàn\s*\d|cào xu|xu\b|deal\s|flash\s*sale/.test(dong.toLowerCase()) && !/giảm|mã/.test(dong.toLowerCase().replace(/deal.*$/, ''))) return null;
 if (/\blive\b|shopee video|video\b|khách mới|bạn mới|lần đầu|tài khoản mới|mxh/.test(s)) return null;
 const them = (dong.match(/\((?:[^)]*?)(chỉ áp[^)]*|không áp[^)]*|mall)\)/i) || [])[1] || (muc.match(/\((chỉ áp[^)]*|không áp[^)]*)\)/i) || [])[1] || '';
 const ghiChu = them ? them.trim().replace(/^mall$/i, 'chỉ shop Mall') : '';
 let loai, ghi;
 if (/shopee\s*vip|\bsvip\b|\bvip\b/.test(s)) { loai = 'vip'; ghi = 'chỉ cho tài khoản có gói ShopeeVIP'; }
 else if (/xtra/.test(s)) { loai = 'xtra'; ghi = 'chỉ món có nhãn Voucher Xtra'; }
 else if (/lọc\s*(tài khoản|acc|tk)/.test(s)) { loai = 'loc_tai_khoan'; ghi = 'áp toàn sàn nhưng có lọc tài khoản, không phải ai cũng lưu được'; }
 else if (/shop mới/.test(s)) { loai = 'shop_moi'; ghi = 'chỉ món của shop mới lên sàn'; }
 else if (/bách ho[áa]/.test(s)) { loai = 'nganh_hang'; ghi = 'chỉ món trong mục Bách hoá'; }
 else if (/hàng việt/.test(s)) { loai = 'nganh_hang'; ghi = 'chỉ món trong chương trình Hàng Việt'; }
 else if (/shopee home/.test(s)) { loai = 'nganh_hang'; ghi = 'chỉ món trong mục Shopee Home'; }
 else if (/thiết yếu/.test(s)) { loai = 'nganh_hang'; ghi = 'chỉ món hàng thiết yếu trong chương trình'; }
 else if (/\bkol\b/.test(s)) { loai = 'chuong_trinh'; ghi = 'lưu ở trang Ưu đãi KOL'; }
 else if (/tmall|lazmall|\bmall\b/.test(s)) { loai = 'mall'; ghi = 'chỉ shop Mall'; }
 else if (/xử lý bởi/.test(s)) { loai = 'chuong_trinh'; ghi = 'chỉ món do sàn xử lý đơn'; }
 else if (/một số sản phẩm|một số món|áp list|deal trợ giá/.test(s) && !/toàn sàn/.test(s)) { loai = 'chuong_trinh'; ghi = 'chỉ món trong danh sách áp dụng'; }
 else if (/toàn sàn/.test(s)) { loai = ghiChu ? 'nganh_hang' : 'toan_san'; ghi = ghiChu ? 'áp nhiều shop, ' + ghiChu : null; }
 else { loai = 'chuong_trinh'; ghi = 'chỉ một số món, xem món áp được trong app'; }
 if (ghiChu && ghi && !ghi.includes(ghiChu)) ghi += ', ' + ghiChu.charAt(0).toLowerCase() + ghiChu.slice(1);
 return {loai, ghi};
}

const ngayVN = ms => { const d = new Date(ms + GIO_VN); return {y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate()}; };
const khoaNgay = n => `${n.y}-${String(n.m).padStart(2, '0')}-${String(n.d).padStart(2, '0')}`;
const mocVN = (n, h, mi = 0, s = 0) => Date.UTC(n.y, n.m - 1, n.d, h, mi, s) - GIO_VN;
// hạn = khung chuẩn kế sau giờ mở cuối (21h -> hết ngày). Không có giờ -> hết ngày.
export function hanKhung(n, gio) {
 if (!gio.length) return mocVN(n, 23, 59, 59);
 const cuoi = Math.max(...gio);
 const ke = KHUNG.find(k => k > cuoi) ?? 24;
 return ke >= 24 ? mocVN(n, 23, 59, 59) : mocVN(n, ke);
}

// Ngày áp dụng của bài: "15/12", "15.12", "NGÀY 15.12" ở 2 dòng đầu; không có thì ngày đăng (giờ VN).
// Bài đăng sau 21h chỉ nói "0h" -> ngày hôm sau.
function ngayCuaBai(bai) {
 const dau = bai.dong.slice(0, 2).join(' ');
 const ms = Date.parse(bai.at);
 const n = ngayVN(ms);
 const m = dau.match(/(?:^|\D)(\d{1,2})[./](\d{1,2})(?:\D|$)/);
 if (m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) {
  const y = +m[2] < n.m - 6 ? n.y + 1 : n.y;
  return {y, m: +m[2], d: +m[1]};
 }
 const gioDang = new Date(ms + GIO_VN).getUTCHours();
 if (gioDang >= 21 && /\b0\s*h\b/i.test(bai.dong.join(' ')) && !/\b(9|12|15|18|21)\s*h\b/i.test(bai.dong.join(' '))) return ngayVN(ms + 6 * 3600000);
 return n;
}

// Bài -> các mã thô (chưa gộp). kenh: {id, label, san}
export function bocBai(bai, kenh = {}) {
 const out = [], bo = {};
 const boQua = k => { bo[k] = (bo[k] || 0) + 1; };
 const n = ngayCuaBai(bai);
 const gioBai = gioDauDong((bai.dong[0] || '').replace(/^[^\p{L}\d]+/u, '')) ;
 const tuDauBai = (bai.dong[0] || '').match(/(\d{1,2})\s*h\s*-\s*(\d{1,2})\s*h/i);
 let san = kenh.san || null, mucChinh = '', mucPhu = '', linkMuc = null, cho = [];
 const linkBai = (bai.dong.join(' ').match(/\u0001([^\u0002]+)\u0002/) || [])[1] || null;
 for (const raw of bai.dong) {
  const links = [...raw.matchAll(/\u0001([^\u0002]+)\u0002/g)].map(m => m[1]);
  const s0 = raw.replace(/\u0001[^\u0002]*\u0002/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  const s = s0.replace(/^[^\p{L}\d]+/u, '').trim();
  if (!s) continue;
  // tiêu đề sàn: "📌 1. MÃ SHOPEE", "📌 2. MÃ #LAZADA"
  if (/^(?:\d+\.\s*)?mã\s+[#\s]*(shopee|lazada|tiktok|tiki)\b/i.test(s) && !/\d\s*%/.test(s)) { san = sanCua(s); mucChinh = ''; mucPhu = ''; linkMuc = null; continue; }
  const so = soCuaDong(s);
  if (!so.length) {
   // 15/12 S70 (TĐH): dòng '» Áp list ...' ngay dưới mã -> mã đó chỉ cho món trong danh sách, không phải dùng mọi shop
   if (/^\s*»/u.test(s0) || /^áp\s+(chung\s+)?list/i.test(s)) {
    if (/áp\s+(chung\s+)?list/i.test(s)) for (const o of cho) if (o.pham_vi === 'toan_san' || o.pham_vi === 'chuong_trinh') { o.pham_vi = 'danh_sach'; o.pham_vi_ghi = 'chỉ món trong danh sách áp dụng'; }
    cho = [];
    continue;
   }
   if (/^\*/.test(s0) && !/^\d+\./.test(s)) { mucPhu = s; continue; }
   if (/^\d+\.\s*\S/.test(s) || /^[🔥📌💢🔴]/u.test(s0) || /:$/.test(s)) {
    mucChinh = s; mucPhu = ''; linkMuc = links[0] || null; cho = [];
    const sm = sanCua(s);
    if (sm && sm !== 'shopee') san = sm;
    else if (sm === 'shopee' && (!kenh.san || kenh.san === 'shopee')) san = 'shopee';
   }
   if (/\d\s*%/.test(s) && /mã|giảm/i.test(s)) boQua('THIEU_SO');
   continue;
  }
  const mucDong = /^[🔥]/u.test(s0) ? s : (mucChinh + ' ' + mucPhu).trim();
  const pv = phamViCua(mucDong, s);
  if (!pv) { boQua('KENH_RIENG'); continue; }
  const sanDong = sanCua(s) && sanCua(s) !== 'shopee' ? sanCua(s) : san || 'shopee';
  let gio = gioDauDong(s);
  let hetDong = null;
  if (!gio.length && tuDauBai) { gio = [+tuDauBai[1]]; hetDong = hanKhung(n, [Math.min(23, +tuDauBai[2])]); }
  if (!gio.length && gioBai.length) gio = gioBai;
  const code = maChu(s.replace(/\b(SVIP|VIP)\b/g, ''));
  const link = links[0] || linkMuc || (bai.dong.length <= 3 ? linkBai : null);
  for (const x of so) cho.push({san: sanDong, ngay: khoaNgay(n), n, gio, ...x, code: so.length === 1 ? code : null, pham_vi: pv.loai, pham_vi_ghi: pv.ghi,
   loc_tai_khoan: pv.loai === 'loc_tai_khoan', can_vip: pv.loai === 'vip', link, nguon: kenh.id || 'kenh', nguon_label: kenh.label || kenh.id || 'kenh', bai: bai.id, dang_luc: bai.at, het: hetDong ?? hanKhung(n, gio)});
  out.push(...cho.slice(-so.length));
 }
 return {ma: out, bo};
}

// ---- lịch săn sale bloggiamgia: JSON nhúng trong HTML (dạng RSC, ngoặc kép bị thoát) ----
export function docLich(html) {
 const t = String(html || '').replace(/\\"/g, '"').replace(/\\u0026/g, '&');
 const re = /"date":"(\d{4}-\d\d-\d\d)","platform":\{"id":\d+,"name":"([^"]+)"[^}]*\},"time":"([\d:]+)","startAt":"([^"]+)","endAt":"([^"]*)","title":"([^"]*)","subtitle":(?:"([^"]*)"|null)/g;
 const seen = new Set(), out = [];
 for (const m of t.matchAll(re)) {
  const k = m.slice(1, 7).join('|');
  if (seen.has(k)) continue;
  seen.add(k);
  out.push({date: m[1], platform: m[2], time: m[3], startAt: m[4], endAt: m[5], title: giaiMa(m[6]).normalize('NFC'), subtitle: m[7] ? giaiMa(m[7]).normalize('NFC') : ''});
 }
 return out;
}
export function bocLich(events, kenh = {}) {
 const out = [], bo = {};
 for (const e of events) {
  const san = sanCua(e.platform);
  if (!san) { bo.SAN_KHAC = (bo.SAN_KHAC || 0) + 1; continue; }
  const so = soCuaDong(e.title);
  if (!so.length) { bo.KHONG_PHAI_MA = (bo.KHONG_PHAI_MA || 0) + 1; continue; }
  const pv = phamViCua(e.subtitle || '', e.title);
  if (!pv) { bo.KENH_RIENG = (bo.KENH_RIENG || 0) + 1; continue; }
  const [y, m, d] = e.date.split('-').map(Number);
  const n = {y, m, d};
  const gio = [+e.time.slice(0, 2)];
  for (const x of so) out.push({san, ngay: e.date, n, gio, ...x, code: maChu(e.title.replace(/\b(SVIP|VIP)\b/g, '')), pham_vi: pv.loai, pham_vi_ghi: pv.ghi,
   loc_tai_khoan: false, can_vip: pv.loai === 'vip', link: null, nguon: kenh.id || 'lich', nguon_label: kenh.label || 'lịch săn sale', bai: null, dang_luc: null,
   het: Date.parse(e.endAt) || null});
 }
 return {ma: out, bo};
}

// Độ chặt phạm vi khi hai nguồn ghi khác nhau cho cùng bộ số: nguồn không nói phạm vi (chuong_trinh chung) yếu nhất;
// 'toàn sàn' đứng sau mọi giới hạn có ghi rõ (VIP, Xtra, lọc tài khoản...) -> không bao giờ nâng mã có giới hạn thành dùng mọi shop.
const DO_CHAT = {chuong_trinh: 0, toan_san: 1, danh_sach: 2, nganh_hang: 2, mall: 2, shop_moi: 3, xtra: 3, loc_tai_khoan: 4, vip: 5};
export const kyHieu = x => [x.san || x.platform, x.kind, x.value, x.max ?? x.max_discount ?? x.discount_vnd ?? x.value, x.min ?? x.min_spend].join('|');

// Gộp mã thô của mọi nguồn: cùng sàn + ngày + bộ số + loại phạm vi = một mã. Chỉ giữ mã của HÔM NAY còn hạn.
const nhac = x => ({het: x.het, co_gio: x.gio.length > 0, at: Date.parse(x.dang_luc) || 0});
// 15/12 (Chủ tịch chốt): bài nhắc lại KHÔNG ghi giờ theo hạn khung của bài có ghi giờ, không kéo mã tới 23:59.
// Bài nhắc đăng sau khi khung đó đã hết = mã còn mở lại -> hạn khung của giờ đăng. Không bài nào ghi giờ -> như cũ (hết ngày).
export function hanGop(n, ds) {
 const co = ds.filter(x => x.co_gio);
 if (!co.length) return Math.max(...ds.map(x => x.het));
 let het = Math.max(...co.map(x => x.het));
 for (const x of ds.filter(x => !x.co_gio && x.at).sort((a, b) => a.at - b.at)) if (x.at >= het) het = Math.min(x.het, hanKhung(n, [new Date(x.at + 7 * 3600e3).getUTCHours()]));
 return het;
}
export function gopMa(dsTho, {now = Date.now()} = {}) {
 const homNay = khoaNgay(ngayVN(now));
 const g = new Map();
 for (const x of dsTho) {
  if (x.ngay !== homNay) continue;
  const k = `${kyHieu(x)}|${x.ngay}`;
  const c = g.get(k);
  if (!c) { g.set(k, {...x, gio: [...x.gio], nguon_ds: new Set([x.nguon]), nhan_ds: new Set([x.nguon_label]), bai_ds: new Set([x.bai || x.nguon + '@' + x.gio.join('/')]), het_ds: x.het ? [nhac(x)] : [], links: x.link ? [x.link] : []}); continue; }
  if (DO_CHAT[x.pham_vi] > DO_CHAT[c.pham_vi] || (x.pham_vi === c.pham_vi && x.pham_vi !== 'toan_san' && String(x.pham_vi_ghi || '').length > String(c.pham_vi_ghi || '').length)) {
   c.pham_vi = x.pham_vi; c.pham_vi_ghi = x.pham_vi_ghi; c.loc_tai_khoan = x.loc_tai_khoan; c.can_vip = x.can_vip;
  }
  for (const h of x.gio) if (!c.gio.includes(h)) c.gio.push(h);
  c.nguon_ds.add(x.nguon); c.nhan_ds.add(x.nguon_label); c.bai_ds.add(x.bai || x.nguon + '@' + x.gio.join('/'));
  if (x.het) c.het_ds.push(nhac(x));
  if (x.link && !c.links.includes(x.link)) c.links.push(x.link);
  if (!c.code && x.code) c.code = x.code;
  if (x.dang_luc && (!c.dang_luc || x.dang_luc > c.dang_luc)) c.dang_luc = x.dang_luc;
 }
 const out = [];
 for (const c of g.values()) {
  c.gio.sort((a, b) => a - b);
  const het = c.het_ds.length ? hanGop(c.n, c.het_ds) : hanKhung(c.n, c.gio);
  if (het <= now) continue;
  out.push({...c, het, so_nguon: c.nguon_ds.size, nguon_ds: [...c.nguon_ds], nhan_ds: [...c.nhan_ds]});
 }
 // 15/12 S70 (TĐH): mã 'toàn sàn' chỉ 1 nguồn mà nguồn khác ghi cùng sàn, cùng %, cùng giờ mở nhưng khác trần/đơn -> nghi sai số, ẩn.
 // 'Toàn sàn' cần >= 2 nguồn, hoặc 1 nguồn nhắc lại ở >= 2 bài; và không có nguồn khác ghi cùng %, cùng giờ, khác trần/đơn (chỉ so mã phạm vi chung).
 const CHUNG = new Set(['toan_san', 'chuong_trinh', 'danh_sach']);
 return out.filter(c => !(c.pham_vi === 'toan_san' && c.so_nguon < 2 && (c.bai_ds.size < 2 || out.some(d => d !== c && CHUNG.has(d.pham_vi) && d.san === c.san && d.kind === c.kind && d.value === c.value
  && (d.max !== c.max || d.min !== c.min) && d.gio.some(h => c.gio.includes(h)) && d.nguon_ds.some(x => !c.nguon_ds.includes(x))))));
}

// ---- link: chỉ đọc chuyển hướng ĐẦU TIÊN để biết trang đích; không theo tiếp, không mở trang. ----
export function trangDich(href) {
 try {
  let u = new URL(giaiMa(href));
  if (u.hostname === 's.shopee.vn' && u.searchParams.get('origin_link')) u = new URL(u.searchParams.get('origin_link'));
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.port) return null;
  if (/(^|\.)shopee\.vn$/.test(u.hostname) && u.hostname !== 's.shopee.vn') {
   const giu = new URLSearchParams();
   for (const k of ['evcode', 'promotionId', 'signature', 'keyword']) if (u.searchParams.get(k)) giu.set(k, u.searchParams.get(k));
   const q = giu.toString();
   return {san: 'shopee', url: `https://shopee.vn${u.pathname}${q ? '?' + q : ''}`};
  }
  if (/(^|\.)lazada\.vn$/.test(u.hostname) && !/^(s|c)\.lazada\.vn$/.test(u.hostname)) return {san: 'lazada', url: `https://www.lazada.vn${u.pathname}`};
  return null;
 } catch { return null; }
}
export async function docChuyenHuong(href, {fetchImpl = globalThis.fetch} = {}) {
 const truoc = trangDich(href);
 if (truoc) return truoc;
 try {
  const r = await fetchImpl(href, {method: 'GET', redirect: 'manual', headers: {'User-Agent': UA}, signal: AbortSignal.timeout(10000)});
  try { await r.body?.cancel?.(); } catch {}
  const loc = r.headers?.get?.('location');
  return loc ? trangDich(new URL(loc, href).toString()) : null;
 } catch { return null; }
}

// mã gộp -> {item, route} đúng dạng kệ vouchers-<sàn>
export function thanhMa(c0, {dich = null, now = Date.now()} = {}) {
 const san = c0.san;
 // 'mã hiện trong ô tìm kiếm': trang đích là trang tìm kiếm có keyword = chính mã chữ
 let tuKhoa = '';
 try { tuKhoa = dich?.url ? new URL(dich.url).searchParams.get('keyword') || '' : ''; } catch {}
 const c = {...c0, code: c0.code || (dich?.san === san && /^[A-Z0-9]+$/.test(tuKhoa) ? maChu(tuKhoa) : null)};
 const dest = dich && dich.san === san ? dich.url : TRANG_MA[san] || TRANG_MA.shopee;
 const aff = (AFF[san] || AFF.shopee) + encodeURIComponent(dest);
 const goPath = '/go/snapshot-' + hash(aff, 24);
 const loi = c.kind === 'PERCENT' ? `giảm ${c.value}% tối đa ${dd(c.max)}` : `giảm ${dd(c.value)}`;
 const don = `đơn từ ${dd(c.min)}`;
 const toanSan = c.pham_vi === 'toan_san';
 const ten = TEN_SAN[san] || san;
 const cach = c.code ? `Chép mã, dán ở bước thanh toán trong app ${ten}` : `Mở app ${ten}, lưu mã trước khi thanh toán`;
 const gioTxt = c.gio.length ? `Mở lượt lúc ${c.gio.map(h => h + 'h').join(', ')}, số lượt có hạn` : 'Số lượt có hạn';
 const at = new Date(now).toISOString(), het = new Date(c.het).toISOString();
 const ghi = c.pham_vi_ghi;
 return {
  item: {
   id: `${san === 'tiktokshop' ? 'tiktokshop' : san}:radar-${hash(`${kyHieu(c)}|${c.pham_vi}|${c.ngay}`)}`,
   rank: 1, title: `${c.code ? `Mã ${ten} ${c.code}` : `Voucher ${ten}`} ${loi} ${don}`, platform: san, image: null,
   source: {label: c.nhan_ds.join(', '), url: null, checkedAt: at, goPath},
   expiresAt: het, expires_at: het, refresh_by: het, status: 'AVAILABLE', statusReason: 'PUBLIC_CHANNEL_READ', goPath, priceVnd: null,
   reason: `${loi}, ${don}`,
   terms: [toanSan ? 'Áp toàn sàn' : ghi.charAt(0).toUpperCase() + ghi.slice(1), gioTxt, `${c.so_nguon} nguồn cùng ghi`, cach].join('. ') + '.',
   code: c.code || null, scope: toanSan ? 'platform_wide' : 'chuong_trinh', shop_id: null, min_spend: c.min, min_known: true,
   kind: c.kind, value: c.value, ...(c.kind === 'PERCENT' ? {max_discount: c.max} : {discount_vnd: c.value}),
   freeshipHighlight: false, ma_ngay: true, radar: true, cach_dung: cach, ...(c.code ? {} : {needs_save: true}),
   ...(toanSan ? {} : {pham_vi_ghi: ghi}), loai_pham_vi: c.pham_vi,
   ...(c.loc_tai_khoan ? {loc_tai_khoan: true} : {}), ...(c.can_vip ? {can_vip: true} : {}),
   gio_mo: c.gio, ngay_ap_dung: c.ngay, so_nguon: c.so_nguon, nguon_ds: c.nguon_ds, doc_luc: at, ...(c.dang_luc ? {dang_luc: c.dang_luc} : {})
  },
  route: {goPath, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: dest, platform: san, nguon_link_hash: c.links[0] ? hash(c.links[0], 16) : null}
 };
}
