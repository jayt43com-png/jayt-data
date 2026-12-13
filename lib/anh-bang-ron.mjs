// lib/anh-bang-ron.mjs (13/12 M1, DS3 HOC_TGDD): ảnh băng rôn (người bán phủ chữ quảng cáo, mảng đỏ/vàng ở mép) gắn imageKind='banner'
// để /mua đặt ảnh một món lên trước. Không ẩn món nào. Luật như export-studio-bundle (máy nhà): đo màu mép, hoặc >= 12 chữ, hoặc ít chữ mà toàn chữ quảng cáo.
// Trên mây đọc chữ bằng tesseract (tsv, chỉ tính chữ độ tin >= 60). Bìa sách có chữ là đúng nên sách chỉ xét màu mép.
import {createHash} from 'node:crypto';
import {analyzeBannerRaster} from '../scripts/image-banner-overlay-audit.mjs';
import {isPromoOcr, normalizeOcr, promoKeywordHits} from './promo-ocr.mjs';

export const KHOA_BANG_RON = 'anh:bang-ron';
export const NGUONG_CHU = 12;
export const bamAnh = (url) => createHash('sha1').update(String(url)).digest('hex').slice(0, 12);

// tsv của tesseract -> {words, text}
// 13/12: thêm dt = tổng diện tích khung chữ / diện tích ảnh, cao = chữ cao nhất / chiều cao ảnh (logo nhỏ: dt, cao nhỏ).
export function docTsv(tsv, {tin = 60} = {}) {
  const chu = []; let W = 0, H = 0, dt = 0, cao = 0;
  for (const dong of String(tsv || '').split(/\r?\n/).slice(1)) {
    const c = dong.split('\t'); if (c.length < 12) continue;
    if (c[0] === '1') { W = Number(c[8]) || W; H = Number(c[9]) || H; continue; }
    if (c[0] !== '5') continue;
    const t = c[11].trim(); if (!(Number(c[10]) >= tin && /\p{L}/u.test(t) && [...t].length >= 2)) continue;
    chu.push(t); dt += Number(c[8]) * Number(c[9]); cao = Math.max(cao, Number(c[9]));
  }
  const S = W * H || 1;
  return {words: chu.length, text: chu.join(' '), dt: Math.round(dt / S * 1000) / 1000, cao: H ? Math.round(cao / H * 1000) / 1000 : 0};
}

// 13/12 (TĐH: lau kính chữ dọc, cáp 20W bảng chữ đỏ, bìa sách TikTok '12.12 MEGA SALE' bị sót): đọc thêm chữ xoay 90 độ,
// tính diện tích chữ (dt) để tách chữ phủ ảnh khỏi logo hãng nhỏ (2-3 chữ, dt < 0,005). Ngưỡng chỉnh theo mẫu thật đo bằng
// scripts/anh-bang-ron-thu.mjs (run 49050520916): dương dt 0,023-0,047; logo nhỏ 0,004; bìa sách 0,018-0,025.
export const DT_PHU = 0.03, DT_QC = 0.015;
const KHOA_THEM = ['ORIGINAL', 'FAST', 'MEGA', 'FLASH', 'XTRA', 'COMBO'];
export function soChuQc(text) { const t = ' ' + normalizeOcr(text) + ' '; return promoKeywordHits(text) + KHOA_THEM.filter((k) => t.includes(' ' + k + ' ')).length; }
export function laBangRon(raster, ocr, {sach = false} = {}) {
  if (analyzeBannerRaster(raster).bannerOverlay) return 'mau-mep';
  if (!ocr) return null;
  const xoay = ocr.xoay && ocr.xoay.words > ocr.words ? ocr.xoay : null, tot = xoay || ocr;
  const qc = soChuQc(ocr.text + ' ' + (ocr.xoay?.text || ''));
  // Bìa sách có chữ là đúng: chỉ gắn khi có >= 2 chữ quảng cáo (SALE, VOUCHER, MEGA...).
  if (sach) return qc >= 2 ? 'chu-quang-cao' : null;
  if (ocr.words >= NGUONG_CHU) return 'nhieu-chu';
  if (tot.words >= 4 && Number(tot.dt) >= DT_PHU) return xoay ? 'chu-doc' : 'chu-phu-anh';
  if (tot.words >= 3 && qc >= 1 && Number(tot.dt) >= DT_QC) return 'chu-quang-cao';
  return isPromoOcr(ocr.words, ocr.text) ? 'chu-quang-cao' : null;
}

export const laSach = (x) => x?.loai === 'sach' || !!x?.isbn || /(?:^|[^\p{L}])(?:sách|truyện|books?)(?:$|[^\p{L}])/iu.test(String(x?.category ?? x?.cat ?? '').normalize('NFC'));

// Gắn nhãn theo danh sách băm ảnh. Không gỡ nhãn sẵn có, không bỏ món.
export function ganBangRon(items, bam) {
  let n = 0;
  for (const x of items) if (x?.image && bam.has(bamAnh(x.image)) && x.imageKind !== 'banner') { x.imageKind = 'banner'; n++; }
  return n;
}

// Món đã xếp theo % giảm: trong mỗi bậc 5% chia đều theo shop (lần lượt từng shop), để một shop không chiếm cả hàng đầu. Không đổi số món.
export function chiaShop(items) {
  const ra = [];
  for (let i = 0; i < items.length;) {
    const bac = Math.floor((Number(items[i].discountRate) || 0) / 5); let j = i;
    while (j < items.length && Math.floor((Number(items[j].discountRate) || 0) / 5) === bac) j++;
    const nhom = new Map();
    for (const x of items.slice(i, j)) { const s = String(x.shop_id ?? x.shopId ?? x.id); if (!nhom.has(s)) nhom.set(s, []); nhom.get(s).push(x); }
    const ds = [...nhom.values()];
    for (let k = 0; ra.length < j; k++) for (const g of ds) if (g[k]) ra.push(g[k]);
    i = j;
  }
  return ra;
}
