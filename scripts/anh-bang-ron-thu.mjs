// 13/12 M1 (TĐH: DS3 bỏ sót ảnh in chữ quảng cáo): đo từng ảnh như máy DS3 (màu mép + tesseract, thẳng và xoay 90 độ),
// in số chữ, chữ đọc được và kết luận, để chỉnh quy tắc theo mẫu thật. Chỉ GET ảnh CDN công khai, không ghi D1.
// Dùng: node scripts/anh-bang-ron-thu.mjs <nhãn>=<url> ...
import {docAnh} from './do-anh-bang-ron.mjs';
import {laBangRon} from '../lib/anh-bang-ron.mjs';

for (const a of process.argv.slice(2)) {
  const i = a.indexOf('='), nhan = a.slice(0, i), url = a.slice(i + 1);
  try {
    const d = await docAnh(url, {sach: nhan.startsWith('sach')});
    console.log('THU ' + JSON.stringify({nhan, ket: laBangRon(d.raster, d.ocr, {sach: nhan.startsWith('sach')}), chu: d.ocr?.words, xoay: d.ocr?.xoay, text: String(d.ocr?.text || '').slice(0, 160), mep: d.mep}));
  } catch (e) { console.log('THU ' + JSON.stringify({nhan, loi: String(e?.message || e).slice(0, 120)})); }
}
