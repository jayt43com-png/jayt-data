// 16/12 M5 (luật 19i): vé rẻ ở rạp đọc trang chính thức của rạp, làm mới riêng với ngày rap_luc,
// không phụ thuộc vouchersan (chặn IP GitHub). Gói cũ quá hạn thì phần rạp vẫn mới; rạp không đọc được thì báo lỗi, không giả ngày.
// node dao-keo/rap-goi.mjs <goi.json>
import fs from 'node:fs';
const f = process.argv[2];
if (!f || !fs.existsSync(f)) { console.error('RAP_GOI_KHONG_CO_GOI'); process.exit(2); }
const goi = JSON.parse(fs.readFileSync(f, 'utf8'));
const { rap } = await import('./rap.mjs');
const HAN = 3 * 864e5;
if (Array.isArray(rap) && rap.length) {
  goi.rap = rap; goi.rap_luc = new Date().toISOString();
  fs.writeFileSync(f, JSON.stringify(goi));
  console.log('rap moi=' + rap.length + ' rap_luc=' + goi.rap_luc);
} else {
  console.log('rap moi=0, giu rap cu rap_luc=' + (goi.rap_luc || goi.luc));
}
const tuoi = Date.now() - Date.parse(goi.rap_luc || goi.luc || '');
if (!(tuoi < HAN)) { console.error('DN_KEO_RAP_QUA_HAN rap_luc=' + (goi.rap_luc || goi.luc)); process.exit(1); } /* bộ dò: rạp quá 3 ngày thì job đỏ */
