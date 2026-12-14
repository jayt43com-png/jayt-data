// 14/12 M5 (Chủ tịch: voucher thương hiệu lớn có cửa hàng ĐN): gắn ưu đãi thương hiệu đã kiểm trang thật (fnb-offers-cloud -> at-scan)
// vào gói dn-keo. Chạy cả khi nguồn đào bị chặn (giữ gói cũ): bỏ thẻ thương hiệu cũ, thêm thẻ đúng hôm nay. Link qua /go/chuoi-<id> của JayT.
import fs from 'node:fs'; import path from 'node:path'; import { homNay } from '../lib/dn-thuong-hieu-uu-dai.mjs';
const ROOT = path.join(import.meta.dirname, '..');
const hash = s => { let h = 5381; for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
const doc = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
export function theThuongHieu(kq, goc, ms = Date.now()) {
 const today = new Date(ms + 7 * 36e5).toISOString().slice(0, 10), ra = [];
 for (const x of (kq && kq.items) || []) {
  const g = goc.find(o => o.id === x.id);
  if (!g || x.trang_thai !== 'hien' || !homNay(g, ms) || !/^\/go\/chuoi-[a-z0-9-]+$/.test(x.go || '') || (g.den_ngay && g.den_ngay < today)) continue;
  const p = (g.loi.match(/bớt (\d+)%/i) || [])[1], gia = (g.loi.match(/(\d{2,3})\.000đ/) || [])[1], bot = (g.loi.match(/bớt (\d{2,3})\.000đ/i) || [])[1], bogo = /mua 1\b.*?tặng 1\b/i.test(g.loi);
  ra.push({ id: 'th-' + hash(g.id), chain: g.chuoi, name: g.thuong_hieu, kind: p || bot ? 'ma' : bogo ? 'tang-ly' : 'gia-soc', drink: /phúc long|coffee|cà phê|trà/i.test(g.thuong_hieu), val: p ? '−' + p + '%' : bot ? '−' + bot + 'K' : bogo ? '1+1' : gia ? gia + 'K' : '', line: bot ? g.loi.replace(/, bớt \d{2,3}\.000đ$/i, '') : g.loi, head: g.loi, txt: '', ma: '', kenh: 'Trang ' + g.thuong_hieu, han: g.den_ngay || '', kiem: /^người kiểm/.test(x.ly_do || '') ? g.kiem_tay : kq.checked_at ? new Date(Date.parse(kq.checked_at) + 7 * 36e5).toISOString().slice(0, 10) : '', dk: [g.dieu_kien], go: x.go, r: 8 });
 }
 return ra.filter(o => o.val);
}
export function ganVaoGoi(goi, the) { return { ...goi, items: (goi.items || []).filter(o => !String(o.id).startsWith('th-')).concat(the), thuong_hieu_luc: new Date().toISOString() }; }
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
 const f = process.argv[2];
 try {
  const the = theThuongHieu(doc(path.join(ROOT, 'state/out/thuong-hieu-uu-dai.json')), doc(path.join(ROOT, 'data/danang/thuong-hieu-uu-dai.json')).items);
  fs.writeFileSync(f, JSON.stringify(ganVaoGoi(doc(f), the)));
  console.log('the thuong hieu: ' + the.length + ' (' + the.map(o => o.name + ' ' + o.val).join(', ') + ')');
 } catch (e) { console.log('the thuong hieu: bo qua (' + String(e.message).slice(0, 80) + ')'); }
}
