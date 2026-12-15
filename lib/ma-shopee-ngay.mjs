// ma-shopee-ngay.mjs (15/12 M2, S69, Chủ tịch qua TĐH): voucher Shopee giảm nhiều theo NGÀY, đọc mục "Mã Shopee Ngày d.m" của magiamgia.com (1 GET mỗi lượt).
// Chỉ lấy dòng có đủ mức giảm, trần (mã %), đơn tối thiểu; hạn = 23:59 đúng ngày nguồn ghi, mục của ngày khác thì bỏ cả trang.
// Phạm vi ghi đúng như nguồn: "gần toàn sàn" KHÔNG đổi thành "dùng mọi shop"; nhóm không nói phạm vi thì ghi "chỉ một số món". Mã chỉ cho ShopeeVIP thì bỏ.
// Link nguồn là link tiếp thị của họ: chỉ giữ trang Shopee đích rồi bọc lại bằng link JayT (không gọi link nào).
import {createHash} from 'node:crypto';

export const NGUON_MA_NGAY = 'https://magiamgia.com/shopee/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const AFF = 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=';
const DICH_MAC_DINH = 'https://shopee.vn/m/ma-giam-gia';
const GIO_VN = 7 * 3600000;

const giaiMa = s => String(s || '').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const dd = n => Math.round(n).toLocaleString('de-DE') + 'đ';

// "500K", "1tr2", "1,2 triệu", "0Đ", "12 triệu"
const TIEN = String.raw`(\d+(?:[.,]\d+)?)\s*(triệu|tr|k|đ)(\d)?`;
export function tien(a, b, c) {
 const n = parseFloat(String(a).replace(',', '.')), dv = String(b).toLowerCase();
 if (!Number.isFinite(n)) return null;
 if (dv === 'đ') return n === 0 ? 0 : null;
 return Math.round(dv === 'k' ? n * 1000 : (n + (c ? +c / 10 : 0)) * 1e6);
}
const tim = (s, re) => { const m = s.match(new RegExp(re + TIEN, 'iu')); return m ? tien(m[1], m[2], m[3]) : null; };

export function trangShopee(href) {
 try {
  let u = new URL(giaiMa(href));
  if (u.hostname === 's.shopee.vn') { const o = u.searchParams.get('origin_link'); if (!o) return null; u = new URL(o); }
  if (u.protocol !== 'https:' || u.hostname !== 'shopee.vn' || u.username || u.port) return null;
  const giu = new URLSearchParams();
  for (const k of ['evcode', 'promotionId', 'signature']) if (u.searchParams.get(k)) giu.set(k, u.searchParams.get(k));
  const q = giu.toString();
  return `https://shopee.vn${u.pathname}${q ? '?' + q : ''}`;
 } catch { return null; }
}

function phamViGhi(nhom, dong) {
 const s = `${nhom} ${dong}`;
 if (/xtra/i.test(s)) return 'chỉ món có nhãn Voucher Xtra' + (/làm đẹp/i.test(dong) ? ', ngành làm đẹp' : '');
 if (/gần toàn sàn/i.test(dong)) return 'gần toàn sàn Shopee, một số món không áp';
 if (/hàng việt/i.test(nhom)) return 'chỉ món trong chương trình Hàng Việt';
 if (/bách ho[áa]/i.test(nhom)) return 'chỉ món trong mục Bách hoá Shopee';
 if (/shop mới/i.test(nhom)) return 'chỉ món của shop mới lên sàn';
 if (/shopee home/i.test(nhom)) return 'chỉ món trong mục Shopee Home';
 if (/nhập tay/i.test(nhom)) return 'chỉ món trong danh sách áp dụng';
 return 'chỉ một số món, xem món áp được trong app';
}

export function docMaNgay(html, {now = Date.now()} = {}) {
 const dong = String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<a\b[^>]*href="([^"]+)"[^>]*>/gi, (_, h) => ` \u0001${h}\u0002 `).replace(/<(?!\/?(?:a|b|strong|span|em|i|u)\b)[^>]+>/gi, '\n').replace(/<[^>]+>/g, '')
  .split('\n').map(x => giaiMa(x).normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean);
 const dau = dong.findIndex(x => /Mã Shopee.{0,20}Ngày\s+\d{1,2}[./]\d{1,2}/iu.test(x));
 if (dau < 0) return {offers: [], ly_do: 'KHONG_THAY_MUC_NGAY'};
 const [, ng, th] = dong[dau].match(/Ngày\s+(\d{1,2})[./](\d{1,2})/iu);
 const vn = new Date(now + GIO_VN);
 if (+ng !== vn.getUTCDate() || +th !== vn.getUTCMonth() + 1) return {offers: [], ly_do: 'MUC_KHONG_PHAI_HOM_NAY', ngay: `${ng}/${th}`};
 const han = Date.UTC(vn.getUTCFullYear(), +th - 1, +ng, 16, 59, 59);
 const offers = [], bo = {}, co = new Set();
 const boQua = k => { bo[k] = (bo[k] || 0) + 1; };
 let nhom = '', trang = null;
 for (const raw of dong.slice(dau + 1)) {
  if (/^Danh mục$/i.test(raw) || /Mã Shopee.{0,30}Ngày\s+\d{1,2}[./]\d{1,2}/iu.test(raw)) break;
  const links = [...raw.matchAll(/\u0001([^\u0002]+)\u0002/g)].map(m => trangShopee(m[1])).filter(Boolean);
  const s = raw.replace(/\u0001[^\u0002]*\u0002/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s.startsWith('►')) {
   if (/^(🔴|🔥|🔔)/u.test(s)) { nhom = s; trang = links[0] || null; }
   else if (/^💢/u.test(s)) nhom = s;
   continue;
  }
  if (/shopee\s*vip/i.test(`${nhom} ${s}`)) { boQua('SHOPEE_VIP'); continue; }
  if (/khách mới|bạn mới|lần đầu|youtube|shopee live|shopee video/i.test(`${nhom} ${s}`)) { boQua('KENH_RIENG'); continue; }
  const code = (s.match(/^►\s*Mã\s+([A-Z][A-Z0-9]{4,20})\s+giảm/u) || [])[1] || null;
  const pct = +((s.match(/(\d{1,2})\s*%/) || [])[1] || 0);
  const toiDa = tim(s, String.raw`tối đa\s+`);
  const min = tim(s, String.raw`(?:đơn\s+từ|đơn|từ)\s+`) ?? tim(s, String.raw`\d\s*k?\s*/\s*`);
  const bot = pct ? null : tim(s, String.raw`giảm\s+`);
  if (min === null || (pct ? !(pct <= 90 && toiDa >= 10000) : !(bot >= 10000 && bot < min))) { boQua('THIEU_SO'); continue; }
  const khoa = code || `${pct || bot}-${toiDa || 0}-${min}-${phamViGhi(nhom, s)}`;
  if (co.has(khoa)) { boQua('TRUNG'); continue; }
  co.add(khoa);
  const dest = (code && links.find(x => /evcode|promotionId/.test(x))) || links[0] || trang || DICH_MAC_DINH;
  const aff = AFF + encodeURIComponent(dest);
  const goPath = '/go/snapshot-' + createHash('sha256').update(aff).digest('hex').slice(0, 24);
  const gio = (s.match(/^►\s*((?:\d{1,2}H\s*,?\s*)+):/iu) || [])[1];
  const toanSan = !/gần toàn sàn/i.test(s) && /toàn sàn|mọi shop/i.test(s) && !/xtra/i.test(`${nhom} ${s}`);
  const pham = toanSan ? null : phamViGhi(nhom, s);
  const loi = pct ? `giảm ${pct}% tối đa ${dd(toiDa)}` : `giảm ${dd(bot)}`;
  const don = min > 0 ? `đơn từ ${dd(min)}` : 'đơn từ 0đ';
  const khong = (s.match(/KHÔNG áp ([^(]+)/u) || [])[1]?.trim();
  const cach = code ? 'Chép mã, dán ở bước thanh toán trong app Shopee' : 'Mở app Shopee, lưu mã trước khi thanh toán';
  const at = new Date(now).toISOString(), hanIso = new Date(han).toISOString();
  offers.push({
   item: {
    id: code ? `shopee:program-${code.toLowerCase()}` : 'shopee:ngay-' + createHash('sha256').update(khoa).digest('hex').slice(0, 12),
    rank: 1, title: `${code ? 'Mã Shopee ' + code : 'Voucher Shopee'} ${loi} ${don}`, platform: 'shopee', image: null,
    source: {label: 'magiamgia.com (tổng hợp)', url: NGUON_MA_NGAY, checkedAt: at, goPath},
    expiresAt: hanIso, expires_at: hanIso, refresh_by: hanIso, status: 'AVAILABLE', statusReason: 'PUBLIC_OFFER_PAGE_READ', goPath, priceVnd: null,
    reason: `${loi}, ${don}`,
    terms: [pham ? pham[0].toUpperCase() + pham.slice(1) : 'Dùng mọi shop', khong ? `Không áp ${khong}` : '', gio ? `Mở lượt lúc ${[...gio.matchAll(/\d{1,2}/g)].map(m => m[0] + 'h').join(', ')}, số lượt có hạn` : 'Số lượt có hạn', cach].filter(Boolean).join('. ') + '.',
    code, scope: toanSan ? 'platform_wide' : 'chuong_trinh', shop_id: null, min_spend: min, min_known: true,
    kind: pct ? 'PERCENT' : 'AMOUNT', value: pct || bot, ...(pct ? {max_discount: toiDa} : {discount_vnd: bot}),
    freeshipHighlight: false, ma_ngay: true, cach_dung: cach, ...(code ? {} : {needs_save: true}),
    ...(pham ? {pham_vi_ghi: pham} : {}), ...(pham && pham.startsWith('gần toàn sàn') ? {gan_toan_san: true} : {})
   },
   route: {goPath, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: dest, platform: 'shopee'}
  });
 }
 return {offers, ngay: `${ng}/${th}`, bo, ly_do: offers.length ? 'OK' : 'KHONG_CO_DONG_DAT'};
}

export async function layMaNgay({now = Date.now(), fetchImpl = globalThis.fetch} = {}) {
 try {
  const r = await fetchImpl(NGUON_MA_NGAY, {headers: {'User-Agent': UA, 'Accept-Language': 'vi-VN,vi;q=0.9'}, signal: AbortSignal.timeout(20000)});
  if (!r.ok) return {offers: [], ly_do: 'HTTP_' + r.status, loi: true};
  return docMaNgay(await r.text(), {now});
 } catch (e) { return {offers: [], ly_do: String(e?.message || e).slice(0, 80), loi: true}; }
}