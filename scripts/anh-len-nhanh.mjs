// 12/12 M5: dua anh vong du lieu da dung (state/cloud/images/danang) len nhanh anh-phim, va do /img nao goi khach dang doc ma chua co tep.
//  --tu <thu muc> --vao <thu muc>: chep tep <10 hex>.webp hop le (RIFF/WEBP, <= 60 KB), khong xoa tep da co
//  --do <thu muc>: doc goi dang chay, in anh thieu theo khoi; thieu thi canh bao, khong lam do
import {copyFile, mkdir, readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const TRAN_ANH = 60 * 1024, TEN = /^[0-9a-f]{10}\.webp$/;
export const laWebp = b => b.length > 12 && b.length <= TRAN_ANH && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';

export async function gomAnh(tu, vao) {
 const kq = {thay: 0, moi: 0, loai: 0};
 await mkdir(vao, {recursive: true});
 const co = new Set(await readdir(vao));
 for (const f of (await readdir(tu).catch(() => [])).filter(x => TEN.test(x))) {
  kq.thay++;
  if (!laWebp(await readFile(join(tu, f)))) { kq.loai++; continue; }
  if (!co.has(f)) { await copyFile(join(tu, f), join(vao, f)); kq.moi++; }
 }
 return kq;
}

export function anhTrongGoi(goi) {
 const ra = new Map();
 (function di(o, khoi) {
  if (typeof o === 'string') { const m = o.match(/^\/img\/([0-9a-f]{10}\.webp)$/); if (m && !ra.has(m[1])) ra.set(m[1], khoi); }
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) di(v, khoi || k);
 })(goi?.snapshot || goi, '');
 return ra;
}

export async function anhThieu(goi, co, tra) {
 const thieu = [];
 for (const [f, khoi] of anhTrongGoi(goi)) if (!co.has(f) && !(await tra(f))) thieu.push({f, khoi});
 return thieu;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const a = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
 if (a('--tu')) { const k = await gomAnh(a('--tu'), a('--vao')); console.log('ANH_QUAN thay=' + k.thay + ' moi=' + k.moi + ' loai=' + k.loai); }
 if (a('--do')) {
  const site = 'https://jayt43.com', r = await fetch(site + '/studio-api/snapshot').catch(() => null);
  if (!r?.ok) { console.log('::warning::ANH_KHACH khong doc duoc goi: ' + (r?.status || 'loi mang')); process.exit(0); }
  const goi = await r.json(), co = new Set(await readdir(a('--do')));
  const thieu = await anhThieu(goi, co, async f => { const x = await fetch(site + '/img/' + f, {method: 'HEAD'}).catch(() => null); return !!x?.ok && /image/.test(x.headers.get('content-type') || ''); });
  console.log('ANH_KHACH tong=' + anhTrongGoi(goi).size + ' thieu=' + thieu.length);
  for (const t of thieu) console.log('::warning::ANH_KHACH thieu ' + t.khoi + ' /img/' + t.f);
 }
}
