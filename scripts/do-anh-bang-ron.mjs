// scripts/do-anh-bang-ron.mjs (13/12 M1, DS3): đo ảnh món của 5 khóa deals:<sàn>, ghi danh sách ảnh băng rôn vào jayt_kv 'anh:bang-ron'.
// publishKvDeals (kv-deals-refresh, vòng mây) đọc khóa này và gắn imageKind='banner'. Kết quả đo nhớ theo địa chỉ ảnh trong tệp đệm GitHub Actions.
// Đọc D1: 6 dòng jayt_kv. Ghi: 1 dòng, chỉ khi danh sách đổi hoặc bản cũ quá 6 giờ. --dry-run: chỉ in.
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {bamAnh, docTsv, KHOA_BANG_RON, laBangRon, laSach} from '../lib/anh-bang-ron.mjs';

const CDN = /^https:\/\/(?:salt\.tikicdn\.com|cdn2\.cellphones\.com\.vn|(?:[a-z0-9-]+\.)*slatic\.net|filebroker-cdn\.lazada\.vn|down-vn\.img\.susercontent\.com|p\d+-oec-[a-z]+\.ibyteimg\.com)\//;
const GIAI = process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'win32' ? 'magick' : 'convert');
const chay1 = (lenh, doi, buf = true) => new Promise((ok, loi) => execFile(lenh, doi, {env: {...process.env, OMP_THREAD_LIMIT: '1'}, encoding: buf ? 'buffer' : 'utf8', maxBuffer: 32 << 20, timeout: 40000, windowsHide: true}, (e, out) => e ? loi(Error(lenh + ' ' + String(e.code ?? e.signal))) : ok(out)));
const NHIP = 6 * 3600e3;
const OCR_LANG = process.env.JAYT_OCR_LANG || 'eng', OCR_PX = Number(process.env.JAYT_OCR_PX || 640), OCR_TIN = Number(process.env.JAYT_OCR_TIN || 60);

// Đọc một ảnh: raster 256x256 cho màu mép, chữ thẳng (psm 11) và chữ xoay 90 độ hai chiều (chữ dọc in trên ảnh).
export async function docAnh(url, {sach = false, fetchImpl = fetch, ocr = true, xoay = true} = {}) {
  const r = await fetchImpl(url.replace('/enlarge:1/', '/enlarge:0/'), {signal: AbortSignal.timeout(15000)});
  if (!r.ok) throw Error('HTTP_' + r.status);
  const dir = await mkdtemp(join(tmpdir(), 'bang-ron-'));
  try {
    const f = join(dir, 'a'); await writeFile(f, Buffer.from(await r.arrayBuffer()));
    const data = await chay1(GIAI, [f + '[0]', '-background', 'white', '-alpha', 'remove', '-resize', '256x256!', '-depth', '8', 'rgba:-']);
    let doc = null;
    if (ocr && !sach) {
      const doc1 = async (goc) => { const png = join(dir, 'b' + goc + '.png'); await chay1(GIAI, [f + '[0]', '-background', 'white', '-alpha', 'remove', '-resize', OCR_PX + 'x' + OCR_PX + (OCR_PX > 640 ? '' : '>'), ...(goc ? ['-rotate', String(goc)] : []), png]); return docTsv(await chay1('tesseract', [png, 'stdout', '-l', OCR_LANG, '--oem', '1', '--psm', '11', 'tsv'], false), {tin: OCR_TIN}); };
      doc = await doc1(0);
      if (xoay) for (const goc of [90, -90]) { const d = await doc1(goc); if (d.words > (doc.xoay?.words || 0)) doc.xoay = {...d, goc}; }
    }
    return {raster: {width: 256, height: 256, data}, ocr: doc};
  } finally { await rm(dir, {recursive: true, force: true}); }
}

export async function doMot(url, sach, {fetchImpl = fetch, ocr = true} = {}) {
  const r = await fetchImpl(url.replace('/enlarge:1/', '/enlarge:0/'), {signal: AbortSignal.timeout(15000)});
  if (!r.ok) throw Error('HTTP_' + r.status);
  const dir = await mkdtemp(join(tmpdir(), 'bang-ron-'));
  try {
    const f = join(dir, 'a'); await writeFile(f, Buffer.from(await r.arrayBuffer()));
    const data = await chay1(GIAI, [f + '[0]', '-background', 'white', '-alpha', 'remove', '-resize', '256x256!', '-depth', '8', 'rgba:-']);
    let doc = null;
    if (ocr && !sach) { const png = join(dir, 'b.png'); await chay1(GIAI, [f + '[0]', '-background', 'white', '-alpha', 'remove', '-resize', '640x640>', png]); doc = docTsv(await chay1('tesseract', [png, 'stdout', '-l', 'eng', '--oem', '1', '--psm', '11', 'tsv'], false)); }
    return {b: laBangRon({width: 256, height: 256, data}, doc, {sach}), w: doc?.words ?? null};
  } finally { await rm(dir, {recursive: true, force: true}); }
}

export async function chay(query, {dry = false, tep = null, toiDa = 400, song = 4, giay = 240, now = Date.now(), fetchImpl, ocr = true} = {}) {
  const rows = (await query("SELECT key, payload FROM jayt_kv WHERE (key >= 'deals:' AND key < 'deals;') OR key = ?", [KHOA_BANG_RON])).results || [];
  let truoc = null; const ke = [];
  for (const r of rows) { let p; try { p = JSON.parse(r.payload); } catch { continue; } if (r.key === KHOA_BANG_RON) truoc = p; else ke.push(p.items || []); }
  const mon = []; for (let i = 0; ke.some((k) => i < k.length); i++) for (const k of ke) if (k[i]) mon.push(k[i]);
  if (!mon.length) return {ok: false, ly_do: 'KHONG_CO_DEALS'};
  let kho = {}; if (tep) try { kho = JSON.parse(await readFile(tep, 'utf8')); } catch {}
  const anh = new Map(); for (const x of mon) if (CDN.test(String(x.image || '')) && !anh.has(x.image)) anh.set(x.image, laSach(x));
  const batDau = Date.now(), viec = [...anh].filter(([u]) => !kho[bamAnh(u)]).slice(0, toiDa); let moi = 0, loi = 0;
  await Promise.all(Array.from({length: song}, async () => { for (let v; Date.now() - batDau < giay * 1000 && (v = viec.shift());) try { kho[bamAnh(v[0])] = await doMot(v[0], v[1], {fetchImpl, ocr}); moi++; } catch { loi++; } }));
  const con = Object.fromEntries([...anh.keys()].map((u) => [bamAnh(u), kho[bamAnh(u)]]).filter(([, d]) => d));
  if (tep) { await mkdir(dirname(tep), {recursive: true}); await writeFile(tep, JSON.stringify(con)); }
  const bam = Object.entries(con).filter(([, d]) => d.b).map(([k]) => k).sort(), ly = {};
  for (const d of Object.values(con)) if (d.b) ly[d.b] = (ly[d.b] || 0) + 1;
  const theoSan = {}; for (const x of mon) { const s = x.platform || '?'; theoSan[s] ??= [0, 0]; theoSan[s][1]++; if (bam.includes(bamAnh(x.image))) theoSan[s][0]++; }
  const doi = JSON.stringify(bam) !== JSON.stringify(truoc?.bam || []), cu = !truoc || now - Date.parse(truoc.generatedAt) >= NHIP;
  const ghi = !dry && (doi || cu) && Object.keys(con).length >= anh.size * .5; // đo chưa tới nửa số ảnh thì chưa ghi, tránh gỡ nhãn vì thiếu số
  if (ghi) await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
    [KHOA_BANG_RON, JSON.stringify({v: 1, generatedAt: new Date(now).toISOString(), bam}), new Date(now).toISOString(), 'do-anh-bang-ron (M1)', new Date(now).toISOString()]);
  // In vài ảnh bị gắn nhãn để người soát xem bằng mắt (log công khai, chỉ địa chỉ ảnh CDN của sàn).
  const mau = [...anh.keys()].filter((u) => con[bamAnh(u)]?.b).slice(0, 60).map((u) => con[bamAnh(u)].b + ' ' + u);
  return {ok: true, anh: anh.size, mau, con_cho: viec.length, da_do: Object.keys(con).length, do_moi: moi, loi, bang_ron: bam.length, ly_do: ly, theo_san: Object.fromEntries(Object.entries(theoSan).map(([k, v]) => [k, v[0] + '/' + v[1]])), ghi};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: process.env.CLOUDFLARE_DATABASE_ID || 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f', CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const r = await chay(query, {dry: process.argv.includes('--dry-run'), tep: process.env.TEP_BANG_RON || null});
  console.log('ANH_BANG_RON ' + JSON.stringify(r));
  if (!r.ok) { console.log('::error::ANH_BANG_RON ' + r.ly_do); process.exit(2); }
  if (r.loi > r.anh * .2) console.log(`::warning::ANH_BANG_RON loi tai ${r.loi}/${r.anh}`);
}
