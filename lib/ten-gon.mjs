// lib/ten-gon.mjs (12/12 M1, M7 nhờ): tên gọn cho banner, dừng ở chỗ trọn nghĩa. Chỉ bỏ bớt chữ của tên gốc, không thêm ý.
// vua: cỡ vừa một dòng ở 375; toiDa: trần. tron = false khi không tìm được chỗ dừng trọn nghĩa và phải cắt giữa câu.
import {loaiHang} from './loai-hang.mjs';

const CO_DAU = /[^\x00-\x7F]/;
const KHONG_DAU = /^(?:nam|da|hai|ba|cao|cho|trong|tai|tay|xanh|kem|kim|an|sinh|canh|than|cung|bao|lau|hoa|sau|con)$/i; // chữ Việt không dấu hay gặp trong tên hàng
const HOA = (w) => w === w.toUpperCase() && w !== w.toLowerCase() && !/\d/.test(w);
// Chữ mở đầu phần quảng cáo, mô tả: tên dừng ngay trước nó.
const MO_TA = /\s(?=(?:tất tần tật|thời trang|chất liệu|cao cấp|chính hãng|phù hợp|thích hợp|dành cho|tích hợp|phong cách|chống nước|chống cận|chiết xuất|công suất|tiện dụng|tiện lợi|sang trọng|siêu|kiểu|vải|đi kèm|kèm|có lỗ|không bám|không gỉ|giúp|nguyên khối|đường kính|ngăn ngừa|in hình|ở bậc|tay ngắn|bìa cứng|bộ \d+ cuốn|giữ nhiệt \d+h|tái bản|bản thường|khổ lớn)(?!\p{L}))/iu;
const THONG_SO = /\s(?=\d+(?:[.,]\d+)?\s?(?:mah|w|ml|mp|gb|tb|lít|cm|mm|kg|g|m|inch)(?![\p{L}\d])|\d+c\d*[a+]?\d*a?(?![\p{L}\d])|inox \d+)/iu;

export function rutTen(ten, {vua = 25, toiDa = 40} = {}) {
  const goc = String(ten || '').replace(/&amp;/g, '&').normalize('NFC').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const sach = /^(?:combo\s+)?sách\s+(?=\p{Lu})/iu.test(goc) || /^combo\s/iu.test(goc);
  let s = goc.replace(/[[(【][^\])】]*[\])】]/gu, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:hàng )?(?:chính hãng|cao cấp|rẻ vô địch|siêu rẻ|giá rẻ|hot|sale|freeship)[\s:,!-]+/iu, '');
  if (s.length < 8) s = goc;
  if (/^sách\s+\p{Lu}/iu.test(s) && s.length > 12) s = s.replace(/^sách\s+/iu, '');
  // Vế ngắn nối bằng gạch ngang là một nhan đề ("Tôi Ổn - Bạn Ổn"); vế dài là phụ đề, bỏ.
  const ve = s.split(/\s+[-–|_/]\s+|\s*,\s*(?=\S)|\s*\/\s+/u).map((x) => x.trim()).filter(Boolean);
  s = ve[0] || s;
  if (sach && s.length <= 12 && ve[1] && (s + ve[1]).length <= vua - 2) s += ', ' + ve[1];
  const dung = (re) => { const m = re.exec(s); if (m && m.index >= 8 && s.slice(0, m.index).split(' ').length >= 2) s = s.slice(0, m.index); };
  // Cụm hai chữ đầu lặp lại là bắt đầu kể tên khác của cùng món.
  const dau = s.split(' ').slice(0, 2).join(' ').toLowerCase(), lap = s.toLowerCase().indexOf(' ' + dau, 8);
  if (dau.includes(' ') && lap > 0) s = s.slice(0, lap);
  dung(MO_TA);
  if (s.length > vua) dung(THONG_SO);
  if (s.length > vua && sach) dung(/\s(?=&)/u);
  let tron = true;
  if (s.length > toiDa) { const c = s.slice(0, toiDa + 1); s = c.slice(0, Math.max(c.lastIndexOf(' '), 12)); tron = false; }
  s = s.replace(/(?:\s+(?:&|và|cho|của|với|có|từ|về|-))+$/iu, '').replace(/[\s.,;:]+$/u, '').trim();
  // Hàng hóa: bỏ kiểu VIẾT HOA và Viết Hoa Từng Chữ của người bán; tên hãng (chữ không dấu) giữ nguyên. Nhan đề sách giữ nguyên.
  if (!sach && !['sach', 'hoc', 'khac'].includes(loaiHang(goc))) {
    const w = s.split(' '), het = w.filter(HOA).length >= w.length * .7, tieuDe = w.filter((x) => /^\p{Lu}/u.test(x)).length >= w.length * .8;
    s = w.map((x, i) => i && (CO_DAU.test(x) || KHONG_DAU.test(x)) && (HOA(x) || tieuDe) ? x.toLowerCase() : het && HOA(x) && x.length > 1 ? x[0] + x.slice(1).toLowerCase() : x).join(' ');
  }
  return {ten: s ? s[0].toUpperCase() + s.slice(1) : s, tron};
}
export const tenGon = (ten, toiDa = 40) => rutTen(ten, {toiDa}).ten;