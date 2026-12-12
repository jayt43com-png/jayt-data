// lib/anh-bang-ron.mjs (13/12 M1, DS3 HOC_TGDD): ảnh băng rôn (người bán phủ chữ quảng cáo, mảng đỏ/vàng ở mép) gắn imageKind='banner'
// để /mua đặt ảnh một món lên trước. Không ẩn món nào. Luật như export-studio-bundle (máy nhà): đo màu mép, hoặc >= 12 chữ, hoặc ít chữ mà toàn chữ quảng cáo.
// Trên mây đọc chữ bằng tesseract (tsv, chỉ tính chữ độ tin >= 60). Bìa sách có chữ là đúng nên sách chỉ xét màu mép.
import {createHash} from 'node:crypto';
import {analyzeBannerRaster} from '../scripts/image-banner-overlay-audit.mjs';
import {isPromoOcr} from './promo-ocr.mjs';

export const KHOA_BANG_RON = 'anh:bang-ron';
export const NGUONG_CHU = 12;
export const bamAnh = (url) => createHash('sha1').update(String(url)).digest('hex').slice(0, 12);

// tsv của tesseract -> {words, text}
export function docTsv(tsv) {
  const chu = [];
  for (const dong of String(tsv || '').split(/\r?\n/).slice(1)) {
    const c = dong.split('\t'); if (c.length < 12 || c[0] !== '5') continue;
    const t = c[11].trim(); if (Number(c[10]) >= 60 && /\p{L}/u.test(t) && [...t].length >= 2) chu.push(t);
  }
  return {words: chu.length, text: chu.join(' ')};
}

export function laBangRon(raster, ocr, {sach = false} = {}) {
  if (analyzeBannerRaster(raster).bannerOverlay) return 'mau-mep';
  if (sach || !ocr) return null;
  if (ocr.words >= NGUONG_CHU) return 'nhieu-chu';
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
