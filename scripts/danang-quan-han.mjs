// 18/12 M5 (P0): chuông báo sớm cho kệ quán Đà Nẵng. Foody hỏng từ 10/12 nhưng job vẫn xanh, tới 17/12 cả 30 quán quá hạn một lúc
// thì gói D1 bị giữ. Job đọc lại (thứ 2, thứ 5) chạy tệp này SAU khi lưu dữ liệu: còn dưới 7 ngày là đỏ, còn kịp đổi nguồn.
import {readFileSync} from 'node:fs';
import {GIU_QUA_HAN_NGAY} from '../lib/dn-ke-hop-tui.mjs';
import {menuShelfRows, giaDaSoat} from '../lib/danang-menu.mjs';

export const CAN_GIA = 30; // số quán có giá soát được cần có (kệ đang cần 32, cộng 2 quán chuỗi giá chính hãng)
export function soatHan({foody, quanAn}, now = Date.now()) {
 const ngay = t => Math.floor((t - now) / 864e5), loi = [], nhac = [];
 const han = (foody?.items ?? []).map(q => Date.parse(q.expires_at)).filter(Number.isFinite);
 const het = han.length ? ngay(Math.min(...han) + GIU_QUA_HAN_NGAY * 864e5) : -1;
 if (het < 7) loi.push(`quán Foody chỉ còn ${het} ngày trên kệ`);
 if (!han.length || Math.min(...han) <= now) nhac.push('quán Foody đã quá hạn đọc lại, đang lên kệ không kèm giá');
 const soat = giaDaSoat(quanAn), coGia = menuShelfRows({food: quanAn ?? []}, [], now).filter(x => x.row.price_range && soat.has(x.row.id) && Date.parse(x.options.expiresAt) > now);
 const con = coGia.filter(x => Date.parse(x.options.expiresAt) > now + 7 * 864e5).length;
 if (con < CAN_GIA) loi.push(`còn ${con} quán có giá soát được quá 7 ngày, cần ${CAN_GIA}`);
 return {loi, nhac, foody_con_ngay: het, quan_co_gia: coGia.length};
}

if (process.argv[1]?.endsWith('danang-quan-han.mjs')) {
 const doc = f => JSON.parse(readFileSync(f, 'utf8'));
 const k = soatHan({foody: doc('data/danang/foody_quan.json'), quanAn: doc('data/danang/quan_an_60.json')});
 console.log('DANANG_QUAN_HAN ' + JSON.stringify(k));
 for (const s of k.nhac) console.log('::warning::' + s);
 for (const s of k.loi) console.log('::error::' + s);
 if (k.loi.length) process.exitCode = 1;
}
