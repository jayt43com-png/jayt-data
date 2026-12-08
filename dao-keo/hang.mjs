// Ưu đãi đọc thẳng trang chính thức của hãng có quán ở Đà Nẵng. Câu nào trang không còn ghi thì kèo tự biến mất.
import fs from 'node:fs'; import path from 'node:path';
const FILE = path.join(import.meta.dirname, 'hang.json'), today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const H = { 'user-agent': 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)', 'accept-language': 'vi-VN' };
const read = async url => { const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return (await r.text()).replace(/<(script|style|svg|head)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' '); };
const iso = d => d.split('/').reverse().join('-'), K = s => +s.replace(/\./g, '') / 1000 + 'K';
const HANG = [
  { key: 'dominos', name: 'Domino’s', url: 'https://dominos.vn/khuyen-mai', kenh: 'dominos.vn', doc: t => {
    const ra = [], rieng = 'Không dùng chung ưu đãi khác';
    const doi = t.match(/Deal 2 Pizza size S ([\d.]+)VND \(Giá gốc: ([\d.]+)VND\)/), ngay = t.match(/vào mỗi Thứ Hai & Thứ Tư từ (\d\d\/\d\d\/\d{4}) đến (\d\d\/\d\d\/\d{4})/);
    if (doi && ngay && today >= iso(ngay[1]) && today <= iso(ngay[2])) ra.push({ id: 'doi', kind: 'gia-soc', val: K(doi[1]), line: `2 pizza nhỏ, giá thường ${K(doi[2])}, chỉ thứ 2 và thứ 4`, han: iso(ngay[2]), dk: ['Chọn trong 5 loại pizza của chương trình', rieng], r: 5 });
    if (/Mua 1 Pizza size M\/L kèm thức uống[^*]*giảm 70% cho Pizza thứ 2/.test(t)) ra.push({ id: 'bay', kind: 'ma', val: '−70%', line: 'Pizza cùng cỡ mua thêm, kèm nước', dk: ['Áp dụng mỗi ngày, cỡ M hoặc L', rieng], r: 10 });
    const dg = t.match(/Pizza đồng giá ([\d.]+)VND \(size M\)[^*]*khi mua từ 02 Pizza/); if (dg) ra.push({ id: 'dg', kind: 'gia-soc', val: K(dg[1]), line: 'Mỗi pizza cỡ vừa khi mua từ 2', dk: ['Áp dụng mỗi ngày, chọn trong 7 loại', rieng], r: 20 });
    return ra;
  } },
  { key: 'pizza-hut', name: 'Pizza Hut', url: 'https://pizzahut.vn/', kenh: 'pizzahut.vn', doc: t => {
    const ra = [];
    if (/MUA 1 TẶNG 1 PIZZA \(CỠ VỪA\) Mua 1 Pizza Cao Cấp Cỡ Vừa/i.test(t)) ra.push({ id: 'm1t1', kind: 'tang-ly', val: '1+1', line: 'Mua pizza cao cấp cỡ vừa kèm nước, tặng pizza cùng cỡ', dk: ['Pizza tặng thuộc dòng truyền thống'], r: 10 });
    if (/Thành viên được giảm 50% Pizza Size Nhỏ/i.test(t)) ra.push({ id: 'tv50', kind: 'ma', val: '−50%', line: 'Pizza cỡ nhỏ cho thành viên', dk: ['Đăng nhập thành viên Pizza Hut khi đặt'], r: 15 });
    return ra;
  } },
];
let cu = {}; try { cu = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { }
const kq = await Promise.all(HANG.map(async h => {
  try { const ra = h.doc(await read(h.url)); if (!ra.length) console.log(h.name, 'doc duoc trang nhung khong thay keo'); return [h.key, { luc: Date.now(), items: ra.map(o => ({ ...o, id: h.key + '-' + o.id, chain: h.key, name: h.name, drink: false, head: o.line, txt: '', ma: '', kenh: h.kenh, link: h.url, han: o.han || '' })) }]; }
  catch (e) { console.log(h.name, 'LOI', e.message); const c = cu[h.key]; return [h.key, c && Date.now() - c.luc < 36 * 36e5 ? c : { luc: 0, items: [] }]; }
}));
const out = Object.fromEntries(kq); fs.writeFileSync(FILE + '.tmp', JSON.stringify(out)); fs.renameSync(FILE + '.tmp', FILE);
export const items = Object.values(out).flatMap(x => x.items).filter(o => !o.han || o.han >= today); console.log('hang chinh thuc', items.map(o => o.name + ' ' + o.val).join(', '));