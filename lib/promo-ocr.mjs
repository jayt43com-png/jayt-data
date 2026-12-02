// 02/12 TDH: ảnh có ít chữ nhưng toàn chữ quảng cáo (FREESHIP, DEAL HOT, CHÍNH HÃNG...) vẫn là banner.
// OCR Windows trả chữ không dấu/sai dấu, nên so sau khi bỏ dấu và viết hoa.
const KEYS = ['FREESHIP', 'DEAL', 'SALE', 'HOT', 'CHINH HANG', 'DOI TRA', 'BAO HANH', 'GIAM', 'VOUCHER', 'MALL', 'OFFICIAL', 'OFFICAL', 'TOAN QUOC', 'MIEN PHI', 'QUA TANG', 'TANG', 'KHUYEN MAI', 'SIEU', 'GIA SOC', 'MUA 1'];
export function normalizeOcr(text) {
 return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase()
  .replace(/[ÄÅÃ]/g, 'A').replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
export function promoKeywordHits(text) {
 const t = ' ' + normalizeOcr(text) + ' ';
 return KEYS.filter(k => t.includes(' ' + k + ' ')).length;
}
export function isPromoOcr(words, text, {minWords = 5, minHits = 2} = {}) {
 return Number(words) >= minWords && promoKeywordHits(text) >= minHits;
}