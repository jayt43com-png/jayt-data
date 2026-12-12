// lib/chinh-ta-viet.mjs (12/12 M1, TĐH F2): bắt tên món sai chính tả tiếng Việt bằng luật âm tiết chắc chắn, không đoán.
// Chỉ xét chữ có dấu tiếng Việt (chữ không dấu có thể là tiếng Anh, tên hãng).
// Luật 1: âm tiết tận cùng p, t, c, ch phải mang dấu sắc hoặc nặng ("Thơt" sai, "Thớt" đúng).
// Luật 2: một âm tiết chỉ có một dấu thanh.
const THANH = /[̣̀́̃̉]/g, SAC_NANG = /[̣́]/;
const CO_DAU_VIET = /[̀-̛̣̉]|đ/i;

export function chuSaiChinhTa(ten) {
  const sai = [];
  for (const chu of String(ten || '').normalize('NFC').split(/[^\p{L}]+/u)) {
    if (!chu || (chu.length <= 5 && chu === chu.toUpperCase())) continue; // chữ viết tắt (ĐHT, CĐ) không phải âm tiết
    const d = chu.normalize('NFD').toLowerCase();
    if (!CO_DAU_VIET.test(d)) continue;
    const thanh = d.match(THANH) || [];
    const goc = d.replace(/[̀-ͯ]/g, '');
    if (thanh.length > 1 || (/(?:p|t|c|ch)$/.test(goc) && !SAC_NANG.test(d))) sai.push(chu);
  }
  return sai;
}

export const tenSaiChinhTa = (ten) => chuSaiChinhTa(ten).length > 0;
