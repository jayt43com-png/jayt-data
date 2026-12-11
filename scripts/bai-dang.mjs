// 11/12 M3 - MÁY ĐĂNG TELEGRAM (Chủ tịch duyệt "dựng máy đăng"; mẫu M7 NGHIEN_CUU_MAU_BAI_1112.md mục 3; chữ data/copy/bai-dang.json).
// Khung giờ VN: 0800 deal (+1 mã), 1030 đồ ăn, 1145 mã, 1430 đồ uống, 1945 ca sale 20h.
// Dữ liệu: D1 jayt_kv deals:<sàn>, ma:<sàn>; ưu đãi Đà Nẵng state/out/fnb-offers-cloud.json (nhánh at-scan); ca sale state/out/shopee-flash-deals.json.
// Chỉ món giảm thật (bỏ gia_dung_yen_ngay >= 7, gach_co_trong_lich_su = false, giảm chưa kiểm). Chỗ {..} không có số thật -> BỎ BÀI.
// Mỗi dòng qua copy-gate. Đích mặc định: chat riêng (TELEGRAM_CHAT_ID); chỉ gửi kênh khi BAI_DANG_DICH=kenh (TĐH bật sau khi soát).
// Không bao giờ in token hay id đích.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {copyGate, viGate} from '../lib/copy-gate.mjs';

export const KHUNG = ['0800', '1030', '1145', '1430', '1945'];
const SAN = {shopee: 'Shopee', lazada: 'Lazada', tiki: 'Tiki', tiktok: 'TikTok', cellphones: 'CellphoneS', tiktokshop: 'TikTok'};
const VN = 7 * 3600e3;

export const vnd = n => Math.round(n).toLocaleString('de-DE') + 'đ';
export const gioVN = (t = Date.now()) => new Date(t + VN).toISOString().slice(11, 16);
export const ngayVN = t => { const d = new Date(Date.parse(t) + VN); return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function khungLuc(now = Date.now()) {
  const d = new Date(now + VN), phut = d.getUTCHours() * 60 + d.getUTCMinutes();
  let best = null;
  for (const k of KHUNG) { const m = +k.slice(0, 2) * 60 + +k.slice(2); const lech = phut - m; if (lech >= -20 && lech <= 75 && (!best || Math.abs(lech) < best.l)) best = {k, l: Math.abs(lech)}; }
  return best?.k || null;
}

export function dien(mau, vals) {
  const s = mau.replace(/\{(\w+)\}/g, (m, k) => (vals[k] === undefined || vals[k] === null || vals[k] === '' ? m : String(vals[k])));
  return /\{\w+\}/.test(s) ? null : s;
}

export function tenNgan(name, max = 6) {
  const s = String(name || '').replace(/[\[【(].*?[\]】)]/g, ' ').replace(/[|,;].*$/, '').replace(/\s+/g, ' ').trim();
  const w = s.split(' ');
  let out = w.slice(0, max).join(' ');
  const chu = out.replace(/[^\p{L}]/gu, ''), hoa = chu.replace(/[^\p{Lu}]/gu, '');
  // Luật không IN HOA: tên gần như toàn chữ hoa -> chữ thường; tên thường mà chen từ hoa có dấu -> hạ từ đó, giữ mã ngắn kiểu LG/ASUS.
  if (chu && hoa.length / chu.length > 0.6) out = out.toLowerCase();
  else out = out.split(' ').map(x => /^\p{Lu}{2,}$/u.test(x.normalize('NFC')) && !/^[A-Z0-9]{2,4}$/.test(x) ? x.toLowerCase() : x).join(' ');
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function giamThat(x) {
  return x && x.priceVnd > 0 && x.listingPriceVnd > x.priceVnd && x.discountRate >= 30 && x.unverifiedDiscount !== true &&
    !(Number(x.gia_dung_yen_ngay) >= 7) && x.gach_co_trong_lich_su !== false && typeof x.goPath === 'string' && x.goPath.startsWith('/go/');
}

export function chonDeal(all, k = 2) {
  const real = all.filter(giamThat).map(x => ({...x, pct: Math.round((x.listingPriceVnd - x.priceVnd) / x.listingPriceVnd * 100), tk: x.listingPriceVnd - x.priceVnd}));
  real.sort((a, b) => (a.priceVnd <= 1e6 ? 0 : 1) - (b.priceVnd <= 1e6 ? 0 : 1) || b.pct - a.pct || b.tk - a.tk);
  const out = [], san = new Set();
  for (const x of real) { if (out.length >= k) break; if (san.has(x.platform) && real.some(y => !san.has(y.platform) && !out.includes(y))) continue; if (!x.image) continue; out.push(x); san.add(x.platform); }
  return {mon: out, n: real.length};
}

export function maDung(x, now) {
  return x && x.status === 'AVAILABLE' && x.code && Number(x.discount_vnd) > 0 && x.min_known === true && Number.isFinite(Number(x.min_spend)) &&
    Number(x.min_spend) <= 1e6 && Date.parse(x.expiresAt || x.expires_at) > now + 3600e3 && typeof x.goPath === 'string';
}

export function chonMa(all, now, k = 3) {
  const ok = all.filter(x => maDung(x, now)).sort((a, b) => b.discount_vnd - a.discount_vnd || a.min_spend - b.min_spend);
  const out = [], san = new Set();
  for (const x of ok) { if (out.length >= k) break; if (san.has(x.platform) && ok.some(y => !san.has(y.platform) && !out.includes(y))) continue; out.push(x); san.add(x.platform); }
  return out;
}

export const sanMa = x => (SAN[x.platform] || x.platform) + (x.scope === 'shop' && x.shop_name ? ' (shop ' + tenNgan(x.shop_name, 4) + ')' : '');
// 11/12: Worker production trả 404 cho /go/<id>?query (link trơn 302) -> /go để trơn tới khi M6 cho /go nhận from/b/p. Đặt BAI_DANG_GO_QUERY=1 để bật lại.
const link = (goPath, khung, p) => `https://jayt43.com${goPath}` + (process.env.BAI_DANG_GO_QUERY === '1' ? `?from=telegram&b=${khung}&p=${p}` : '');
const linkTrang = (path, khung) => `https://jayt43.com${path}?from=telegram&b=${khung}`;

// Trả {dong:[{text, href?}], anh?} hoặc {bo: lý do}.
export function dungBai(khung, d, mau, now = Date.now()) {
  const gio = gioVN(now), dong = [];
  const them = (text, href) => { if (text === null) throw Object.assign(Error('thiếu số'), {bo: true}); dong.push(href ? {text, href} : {text}); };
  try {
    if (khung === '0800') {
      const {mon, n} = chonDeal(d.deals || []);
      if (mon.length < 1) return {bo: 'không có món giảm thật đủ số'};
      them(dien(mau.deal.dau, {tiet_kiem: vnd(mon[0].tk), pct: mon[0].pct}));
      mon.forEach((x, i) => them(dien(mau.deal.mon, {ten: tenNgan(x.name), gia: vnd(x.priceVnd), pct: x.pct, san: SAN[String(x.platform).toLowerCase()] || x.platform}), link(x.goPath, khung, i + 1)));
      const ma = chonMa(d.ma || [], now, 1)[0];
      if (ma) them(dien(mau.ma.dong, {code: ma.code, san: sanMa(ma), giam: vnd(ma.discount_vnd), don: vnd(ma.min_spend), han: ngayVN(ma.expiresAt || ma.expires_at)}), link(ma.goPath, khung, mon.length + 1));
      them(dien(mau.deal.moi, {n}), linkTrang('/mua', khung));
      them(dien(mau.cuoi, {gio}));
      return {dong, anh: mon[0].image};
    }
    if (khung === '1145') {
      const ma = chonMa(d.ma || [], now, 3);
      if (!ma.length) return {bo: 'không có mã còn dùng được đủ số (mức bớt, đơn tối thiểu, hạn)'};
      them(mau.ma.dau);
      ma.forEach((x, i) => them(dien(mau.ma.dong, {code: x.code, san: sanMa(x), giam: vnd(x.discount_vnd), don: vnd(x.min_spend), han: ngayVN(x.expiresAt || x.expires_at)}), link(x.goPath, khung, i + 1)));
      them(mau.ma.cach, linkTrang('/ma', khung));
      them(dien(mau.cuoi, {gio}));
      return {dong};
    }
    if (khung === '1945') {
      const ca = Date.parse(new Date(now + VN).toISOString().slice(0, 10) + 'T20:00:00+07:00');
      const goBy = new Map((d.dealsShopee || []).map(x => [String(x.id).split(/[:_]/).pop(), x]));
      const mon = (d.flash || []).filter(r => Date.parse(r.flash_sale?.starts_at) === ca && r.price_vnd > 0 && r.listing_price_vnd > r.price_vnd)
        .map(r => ({r, deal: goBy.get(String(r.product_id))})).filter(x => x.deal && giamThat(x.deal))
        .map(({r, deal}) => ({name: r.name, gia: r.price_vnd, pct: Math.round((r.listing_price_vnd - r.price_vnd) / r.listing_price_vnd * 100), goPath: deal.goPath, image: r.image || deal.image}))
        .sort((a, b) => b.pct - a.pct).slice(0, 3);
      if (!mon.length) return {bo: 'chưa có món ca 20:00 đã xem giá (dữ liệu flash sale chưa có ca 20:00 hoặc món chưa có link JayT)'};
      them(dien(mau.ca_sale.dau, {gio: '20:00', san: 'Shopee', n: mon.length}));
      mon.forEach((x, i) => them(dien(mau.ca_sale.mon, {ten: tenNgan(x.name), gia: vnd(x.gia), pct: x.pct}), link(x.goPath, khung, i + 1)));
      them(mau.ca_sale.luu_y);
      them(dien(mau.cuoi, {gio}));
      return {dong, anh: mon[0].image};
    }
    if (khung === '1030' || khung === '1430') {
      const m = khung === '1030' ? mau.do_an : mau.do_uong;
      const loai = khung === '1030' ? /^(an_uong|buffet)$/ : /^(cafe|tra_sua|do_uong)$/;
      const gen = Date.parse(d.fnb?.generated_at);
      if (!(now - gen < 36 * 3600e3)) return {bo: 'dữ liệu ưu đãi Đà Nẵng cũ hơn 36 giờ hoặc không đọc được'};
      const seen = new Set();
      const ud = (d.fnb?.offers || []).filter(o => loai.test(o.category) && o.applies_da_nang && (o.discount_amount_vnd > 0 || o.discount_percent > 0) && o.discount_text &&
        !/pasgo|vnpay|momo|zalopay|shopeepay|viettel ?money|ngân hàng|bank/i.test(o.brand || '') && (!o.valid_until || Date.parse(o.valid_until) > now))
        .filter(o => !seen.has(o.brand) && seen.add(o.brand)).slice(0, 3);
      if (!ud.length) return {bo: 'không có ưu đãi ' + (khung === '1030' ? 'đồ ăn' : 'đồ uống') + ' Đà Nẵng có số thật'};
      them(m.dau);
      for (const o of ud) them(dien(m.dong, {quan: o.brand, uu_dai: o.discount_text, dieu_kien: o.condition && o.condition.length <= 50 ? ', ' + o.condition.toLowerCase() : ' ', han: o.valid_until ? ', tới ' + ngayVN(o.valid_until) : ' '}).replace(/\s+([.,])/g, '$1'));
      them(m.moi, linkTrang('/da-nang', khung));
      them(dien(mau.cuoi, {gio}));
      return {dong};
    }
    return {bo: 'không phải khung đăng: ' + khung};
  } catch (e) { if (e.bo) return {bo: 'thiếu số thật cho mẫu'}; throw e; }
}

// copy-gate cho từng dòng (bỏ link jayt43.com ra trước, link nằm ở href).
export function soatChu(dong) {
  const loi = [];
  for (const {text} of dong) {
    const t = text.replace(/\s*jayt43\.com\/[a-z-]+/g, ' JayT').trim();
    if (!copyGate(t) || !viGate(t) || /[!]|\p{Extended_Pictographic}/u.test(t) || /hoa hồng|sắp hết|duy nhất|nhanh tay/i.test(t) || /[A-ZĐ]{6,}/u.test(t.replace(/Mã \S+/g, ''))) loi.push(text);
  }
  if (dong.length > 7) loi.push('quá 7 dòng');
  return loi;
}

export function htmlBai(dong) {
  return dong.map(({text, href}) => {
    if (!href) return esc(text);
    const m = /^(.*?)( còn | bớt )(.*)$/.exec(text);
    if (/jayt43\.com\//.test(text)) return esc(text).replace(/jayt43\.com\/[a-z-]+/, s => `<a href="${esc(href)}">${s}</a>`);
    if (m) return `<a href="${esc(href)}">${esc(m[1])}</a>${esc(m[2] + m[3])}`;
    return `<a href="${esc(href)}">${esc(text)}</a>`;
  }).join('\n');
}

async function gui({token, chatId, html, anh}) {
  const api = (method, body) => fetch(`https://api.telegram.org/bot${token}/${method}`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(30000)}).then(r => r.json());
  let r = anh ? await api('sendPhoto', {chat_id: chatId, photo: anh, caption: html, parse_mode: 'HTML'}) : null;
  if (!r || !r.ok) r = await api('sendMessage', {chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: {is_disabled: true}});
  return {ok: !!r.ok, message_id: r.result?.message_id, loi: r.ok ? null : `${r.error_code} ${r.description}`, co_anh: !!(anh && r.result?.photo)};
}

async function main() {
  const arg = (k, def) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : def; };
  const now = Date.now();
  const khung = arg('--khung', process.env.BAI_DANG_KHUNG || '') || khungLuc(now);
  const out = {schema: 'jayt-bai-dang-v1', at: new Date(now).toISOString(), khung, dich: process.env.BAI_DANG_DICH === 'kenh' ? 'kenh' : 'chat-rieng'};
  const ghi = async o => { await mkdir('state/cloud-deploy', {recursive: true}); await writeFile('state/cloud-deploy/bai-dang.json', JSON.stringify({...out, ...o}, null, 1)); console.log('BAI_DANG', JSON.stringify({khung, verdict: o.verdict, ly_do: o.ly_do || null, dich: out.dich})); };
  if (!khung) return ghi({verdict: 'BO_BAI', ly_do: 'giờ hiện tại không thuộc khung đăng nào'});
  // Lịch GitHub chạy sớm ~10 phút (bù trễ hàng đợi): chờ tới đúng phút đăng, tối đa 20 phút.
  if (!process.argv.includes('--chi-dung') && !process.argv.includes('--khong-cho')) {
    const vn = new Date(now + VN), dich = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), +khung.slice(0, 2), +khung.slice(2)) - VN;
    if (dich > now && dich - now <= 20 * 60e3) await new Promise(x => setTimeout(x, dich - now));
  }
  const mau = JSON.parse(await readFile('data/copy/bai-dang.json', 'utf8'));
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client(process.env);
  const kv = async prefix => { const r = await query(`SELECT key, payload FROM jayt_kv WHERE key >= ? AND key < ?`, [prefix + ':', prefix + ';']); return (r.results || []).flatMap(x => JSON.parse(x.payload).items || []); };
  const d = {};
  if (khung === '0800') { d.deals = await kv('deals'); d.ma = await kv('ma'); }
  if (khung === '1145') d.ma = await kv('ma');
  if (khung === '1945') {
    const r = await query(`SELECT payload FROM jayt_kv WHERE key = ?`, ['deals:shopee']); d.dealsShopee = r.results?.[0] ? JSON.parse(r.results[0].payload).items : [];
    try { d.flash = JSON.parse(await readFile('state/out/shopee-flash-deals.json', 'utf8')).records || []; } catch { d.flash = []; }
  }
  if (khung === '1030' || khung === '1430') { try { d.fnb = JSON.parse((await readFile(arg('--fnb', 'fnb-offers-cloud.json'), 'utf8')).replace(/^\uFEFF/, '')); } catch { d.fnb = null; } }
  const bai = dungBai(khung, d, mau, Date.now());
  if (bai.bo) return ghi({verdict: 'BO_BAI', ly_do: bai.bo});
  const loi = soatChu(bai.dong);
  const html = htmlBai(bai.dong);
  if (loi.length) return ghi({verdict: 'BO_BAI', ly_do: 'copy-gate chặn: ' + loi.join(' | '), noi_dung: bai.dong});
  if (process.argv.includes('--chi-dung')) return ghi({verdict: 'CHI_DUNG', noi_dung: bai.dong, html, anh: bai.anh || null});
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = out.dich === 'kenh' ? process.env.TELEGRAM_CHANNEL_ID : process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return ghi({verdict: 'LOI', ly_do: 'thiếu secret Telegram cho đích ' + out.dich, noi_dung: bai.dong});
  const r = await gui({token, chatId, html, anh: bai.anh});
  return ghi({verdict: r.ok ? 'DA_GUI' : 'LOI', ly_do: r.loi ? String(r.loi).split(token).join('***') : null, message_id: r.message_id || null, co_anh: r.co_anh, noi_dung: bai.dong, anh: bai.anh || null});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error('BAI_DANG_HONG', String(e.message).replace(process.env.TELEGRAM_BOT_TOKEN || '\0', '***')); process.exit(1); });
