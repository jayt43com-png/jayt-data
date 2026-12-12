// Học bảng dấu tiếng Việt từ tên món thật trên nhánh at-scan (AccessTrade, 103 khối Tiki, Lazada, CellphoneS). Chạy tay khi muốn mở rộng bảng:
// node scripts/hoc-dau-tieng-viet.mjs  -> config/dau-tieng-viet.json. Tên bị rơi dấu không được dùng để học.
import {readdir, readFile, writeFile, rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {extractAtScanBranch} from '../lib/at-deep-deals-catalog.mjs';
import {boThanh, matDau} from '../lib/sua-dau.mjs';

export function hocDau(ten, {toiThieuDon = 20, toiThieuDoi = 40, tyLe = 0.98} = {}) {
 const don = new Map(), doi = new Map();
 const cong = (m, k, v) => { const o = m.get(k) ?? m.set(k, new Map()).get(k); o.set(v, (o.get(v) ?? 0) + 1); };
 for (const t of new Set(ten.map(x => x.normalize('NFC').toLocaleLowerCase('vi')))) {
  const tu = [...t.matchAll(/\p{L}+/gu)];
  // Cả tên không dấu thanh nào, hoặc có âm tiết rơi dấu: không học.
  if (tu.some(m => matDau(m[0])) || boThanh(t) === t) continue;
  tu.forEach((m, i) => {
   cong(don, boThanh(m[0]), m[0]);
   const n = tu[i + 1];
   if (n && /^\s+$/.test(t.slice(m.index + m[0].length, n.index))) cong(doi, boThanh(m[0]) + ' ' + boThanh(n[0]), m[0] + ' ' + n[0]);
  });
 }
 const loc = (m, min, dung, chacDon = false) => Object.fromEntries([...m].flatMap(([k, o]) => {
  const tong = [...o.values()].reduce((a, b) => a + b, 0), [v, n] = [...o].sort((a, b) => b[1] - a[1])[0];
  return (n >= min && n / tong >= tyLe || chacDon && n >= min / 4 && n === tong) && v !== k && dung(k) ? [[k, v]] : [];
 }).sort(([a], [b]) => a < b ? -1 : 1));
 return {don: loc(don, toiThieuDon, k => matDau(k) && k.length <= 7, true), doi: loc(doi, toiThieuDoi, k => /[ăâđêôơư]/.test(k))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const q = await extractAtScanBranch({match: /\/(?:tiki|lazada|cellphones)(?:\.com)?\.vn-b\d+\.json$/}), ten = [];
 for (const f of await readdir(q.dir)) for (const x of JSON.parse(await readFile(q.dir + '/' + f, 'utf8')).items ?? []) ten.push(String(x.name ?? ''));
 await rm(q.dir, {recursive: true, force: true});
 const b = hocDau(ten);
 await writeFile('config/dau-tieng-viet.json', JSON.stringify({schema: 'jayt-dau-tieng-viet-v1', so_ten: ten.length, ...b}, null, 0).replaceAll('","', '",\n"') + '\n');
 console.log('HOC_DAU', JSON.stringify({ten: ten.length, don: Object.keys(b.don).length, doi: Object.keys(b.doi).length}));
}