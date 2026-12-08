// Chấm độ hời: khách trả bao nhiêu, bớt bao nhiêu, có rào gì. Không bịa giá gốc.
import fs from 'node:fs'; import path from 'node:path'; const DIR = import.meta.dirname;
const { raw, luc } = JSON.parse(fs.readFileSync(path.join(DIR, 'tho.json'), 'utf8')); const today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const BR = { 'voucher-katinat': ['katinat', 'Katinat', 1], 'voucher-highlands-coffee': ['highlands', 'Highlands Coffee', 1], 'voucher-ma-giam-gia-phuc-long': ['phuc-long', 'Phúc Long', 1], 'voucher-the-coffee-house': ['the-coffee-house', 'The Coffee House', 1], 'voucher-mixue': ['mixue', 'Mixue', 1], 'voucher-kfc': ['kfc', 'KFC', 0], 'voucher-ding-tea': ['ding-tea', 'Ding Tea', 1], 'voucher-mcdonalds': ['mcdonalds', "McDonald's", 0], 'voucher-shopee-food-hom-nay': ['shopeefood', 'ShopeeFood', 0] };
const vnd = s => +s.replace(/\./g, ''), bo = {}, drop = k => { bo[k] = (bo[k] || 0) + 1; }, out = [], seen = new Set();
for (const x of raw) {
  const b = BR[x.page], all = [x.title, x.big, x.small, x.label, ...x.detail].join(' · ');
  if (!b) { drop('khong phai quan'); continue; }
  if (x.hsd && x.hsd < today) { drop('het han'); continue; }
  const dk = k => x.detail.find(d => k.test(d)) || '';
  if (/hạng |tích điểm|đổi điểm|thăng hạng|sinh nhật/i.test(x.title)) { drop('hang thanh vien'); continue; }
  if (/(chỉ|duy nhất|riêng)[^·]{0,30}(hà nội|tp\.? ?hcm|hồ chí minh|sài gòn)/i.test(all) && !/đà nẵng/i.test(all)) { drop('khong o Da Nang'); continue; }
  if (/(ghi nhận tại|áp dụng tại|quán)[^·]*\((hà nội|tp\.? ?hcm|hồ chí minh)\)/iu.test(all)) { drop('gia ghi o thanh pho khac'); continue; }
  if (b[0] === 'mcdonalds' || b[0] === 'ding-tea') { drop('chua chac co quan Da Nang'); continue; }
  const old = (x.title.match(/giá (?:gốc|niêm yết)\s*([\d.]+)đ/i) || [])[1], pr = (x.title.match(/(?:chỉ|còn|:|giá)\s*([\d.]{5,})đ/i) || x.title.match(/([\d.]{5,})đ\s*\(giá gốc/i) || [])[1];
  const min = +(x.title.match(/đơn (?:từ|tối thiểu)(?: từ)?\s*([\d.]+)đ/i) || [0, '0'])[1].replace(/\./g, ''), off = (x.title.match(/giảm\s*([\d.]{5,})đ/i) || [])[1], pct = +(x.title.match(/giảm\s*(\d+)%/i) || [])[1] || 0, cap = (x.title.match(/tối đa\s*([\d.]+)đ/i) || [])[1];
  let kind = '', save = 0, head = '';
  if (/(^|[^\d.])[01](đ| đồng)(?![\p{L}\d])/iu.test(x.title + ' ' + x.big)) { kind = 'khong-dong'; save = 60; }
  else if (/mua 1[^·]*tặng 1|^1\+1$|mua 2[^·]*tặng 1|^2\+1$/i.test(x.title + '') || /^\d\+\d$/.test(x.big)) { kind = 'tang-ly'; save = /mua 2|2\+1/i.test(x.title + x.big) ? 33 : 48; }
  else if (/phí (ship|vận chuyển)|freeship|miễn phí vận chuyển/i.test(all.slice(0, 160))) { kind = 'ship'; save = 0; }
  else if (/combo trưa/i.test(x.title) && /\b\d{2}\.000đ/.test(x.title)) { kind = 'gia-soc'; save = 25; }
  else if (old && pr) { kind = 'gia-soc'; save = Math.round(100 - 100 * vnd(pr) / vnd(old)); }
  else if (off && min) { kind = 'ma'; save = Math.round(100 * vnd(off) / min); }
  else if (pct) { kind = 'ma'; save = min && cap ? Math.min(pct, Math.round(100 * vnd(cap) / min)) : pct; }
  else { drop('khong tinh duoc'); continue; }
  const rao = []; if (/khách (hàng )?mới|bạn mới|lần đầu/i.test(all)) rao.push('khách mới'); if (/thẻ (tín dụng|ngân hàng)|\b(vietcombank|hsbc|vib|jcb|visa|hdbank|bidv|vpbank|techcombank|sacombank|mastercard)\b/i.test(all)) rao.push('cần thẻ ngân hàng'); if (/ví trả sau/i.test(all)) rao.push('trả qua MoMo'); if (/đặt đơn nhóm|đơn nhóm|datnhom/i.test(x.title + x.code)) rao.push('đặt nhóm');
  const k = b[0] + '|' + (x.code || x.title); if (seen.has(k)) { drop('trung'); continue; } seen.add(k);
  out.push({ chain: b[0], name: b[1], drink: b[2], kind, save, head: x.title, big: x.big, kenh: x.channel, ma: x.code || '', tu: min || 0, gia: pr ? vnd(pr) : 0, goc: old ? vnd(old) : 0, han: x.hsd, rao, dieu_kien: x.detail, nguon: x.url, diem: save + (b[2] ? 6 : 0) - 18 * rao.length - (min > 150000 ? 12 : 0) - (x.hsd ? 0 : 5) });
}
const keo = out.filter(o => o.kind !== 'ship' && o.save >= 25).sort((a, b) => b.diem - a.diem), ship = out.filter(o => o.kind === 'ship');
fs.writeFileSync(path.join(DIR, 'keo.json'), JSON.stringify({ luc, cham_luc: new Date().toISOString(), tong_tho: raw.length, bo, keo, ship }, null, 1));
console.log('tho', raw.length, 'giu', out.length, 'KEO HOI', keo.length, 'ship', ship.length, bo);
keo.forEach(o => console.log(o.diem, o.save + '%', o.name, '|', o.kenh, '|', o.head.slice(0, 95), '|', o.ma, '| han', o.han || '-', '|', o.rao.join(',')));
console.log('--- dieu kien mau'); keo.slice(0, 8).forEach(o => console.log(o.name, o.head.slice(0, 40), '=>', o.dieu_kien.join(' / ').slice(0, 330)));
// Gói cho trang: chỉ kèo trong app hoặc kèo snapshot chưa có
const R = n => n.toLocaleString('vi-VN') + 'đ', hash = s => { let h = 5381; for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
const ui = [...keo.filter(o => !o.rao.length && o.diem >= 22 && !(o.chain === 'highlands' && o.kenh === 'Tại cửa hàng')), ...ship.filter(o => /1212FREESHIP50|FSTRUMDEALSPIKE/.test(o.ma)).filter((o, i, a) => a.findIndex(z => z.ma === o.ma) === i)].map(o => {
  let head = '', txt = ''; const off = +(o.head.match(/giảm\s*([\d.]{5,})đ/i)?.[1] || '0').replace(/\./g, ''), noi = o.kenh === 'Tại cửa hàng' ? 'tại quán' : 'trên ' + o.kenh;
  if (o.kind === 'ship') { head = o.ma === 'FSTRUMDEALSPIKE' ? 'Bớt 15.000đ ship' : 'Bớt tới 20.000đ ship'; txt = o.ma === 'FSTRUMDEALSPIKE' ? 'Đơn nhỏ vẫn dùng được, cho món trong chương trình' : 'Đơn từ 40.000đ trên ShopeeFood'; }
  else if (o.kind === 'khong-dong') { head = o.chain === 'kfc' ? 'Bánh trứng 0đ' : 'Món 1đ'; txt = o.head.replace(/^Khao món 1đ cho đơn/, 'Đơn').replace(/: tặng 1 bánh trứng 0đ cho/, ',') + (o.kenh === 'ShopeeFood' ? ' trên ShopeeFood' : ''); }
  else if (o.kind === 'ma' && off) { head = o.tu <= 50000 ? 'Đơn ' + R(o.tu) + ' còn ' + R(o.tu - off) : 'Bớt ' + R(off); txt = (o.tu <= 50000 ? 'Chưa tính ship' : 'Đơn từ ' + R(o.tu)) + ', đặt ' + noi; }
  else if (/trưa/i.test(o.head)) { head = 'Bữa trưa ' + (o.head.match(/\d{2}\.000đ/) || [''])[0]; txt = o.head.replace(/^Combo trưa\s*/, '').replace(/\s*chỉ [\d.]+đ|^[\d.]+đ: /, ''); }
  else { head = o.head.split(/ \(giá gốc/)[0].replace(/ chỉ /, ' '); txt = (o.goc ? 'Giá thường ' + R(o.goc) + ', đặt ' : 'Đặt ') + noi; }
  return { id: hash(o.chain + '|' + (o.ma || o.head)), chain: o.kind === 'ship' ? 'ship-' + o.ma : o.chain, name: o.kind === 'ship' ? 'ShopeeFood' : o.name, kind: o.kind, drink: !!o.drink, head, txt, ma: o.ma, kenh: o.kenh, han: o.han, dk: o.dieu_kien.filter(d => !/^(Mã nhập|Kênh áp dụng|Mức giảm|Đơn tối thiểu):/.test(d)).slice(0, 4), r: 100 - o.diem };
});
fs.writeFileSync(path.join(DIR, 'ui.json'), JSON.stringify({ luc: new Date().toISOString(), items: ui })); console.log('UI', ui.length); ui.forEach(u => console.log(u.r, u.kind, '|', u.name, '|', u.head, '|', u.txt, '|', u.ma, '|', u.han, '|', u.dk.join(' / ').slice(0, 260)));
