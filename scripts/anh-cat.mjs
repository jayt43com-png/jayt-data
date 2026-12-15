// scripts/anh-cat.mjs (14/12 M2, TĐH F-3): mỗi giờ sau lượt dựng deal, tách nền sẵn ảnh món banner trang chủ rồi ghi D1 jayt_kv.
// Đọc: 5 dòng deals:<sàn> + 1 dòng anh-cat:bang. Ghi: tối đa 300 ảnh mới + 1 dòng bảng + xóa ảnh rời kho > 48 giờ, trong trần ghi 85.000 dòng/ngày cả tài khoản.
// Sàn trả 403/429 thì ngừng tải ảnh của máy chủ đó trong lượt này, không vượt. Lỗi mạng: không ghi vào bảng, lượt sau thử lại.
// Dòng tóm tắt: ANH_CAT {...}. Kho 0 ảnh hoặc không đọc được deals = lỗi (exit 1, luật 3).
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BYTE_TRAN, CANH, KHOA_BANG, TRAN_GHI_NGAY, bangGon, cat, coKhach, docBang, dongAnh, ghiKetQua, keHoach, keUuTien, khoBanner, khoaAnh, nho, sha1, xoaKhoi} from '../lib/anh-cat.mjs';

const GHI_KV = 'INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at';
const NGUON = 'anh-cat (M2)', ANH_TOI_DA = 4 << 20;
const goi = (lenh, doi) => new Promise((ok, loi) => execFile(lenh, doi, {encoding: 'buffer', maxBuffer: 64 << 20, timeout: 30000, windowsHide: true}, (e, out) => e ? loi(Error('GIAI_ANH ' + String(e.code ?? e.signal))) : ok(out)));

// Số dòng D1 đã GHI hôm nay (ngày UTC, cả tài khoản). Không đọc được -> null (không ghi).
export async function docSoGhi({fetchImpl = fetch, token, accountId, now = new Date()}) {
  if (!token || !accountId) return null;
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    const r = await fetchImpl('https://api.cloudflare.com/client/v4/graphql', {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: JSON.stringify({query: 'query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:200,filter:{date_geq:$s,date_leq:$e}){sum{rowsWritten}}}}}', variables: {a: accountId, s: day, e: day}})});
    if (!r.ok) return null;
    const g = (await r.json())?.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
    return Array.isArray(g) ? g.reduce((s, x) => s + Number(x?.sum?.rowsWritten ?? 0), 0) : null;
  } catch { return null; }
}

// Một ảnh: {ok, buf, w, h, sang, byte, bia, nho} | {ok:false, ly} (ảnh không đạt, nhớ vào bảng) | ném lỗi (mạng/máy, không nhớ).
export async function lamAnh(url, {bia = false, fetchImpl = fetch, giai = 'convert'} = {}) {
  const u = nho(url, CANH), r = await fetchImpl(u, {signal: AbortSignal.timeout(15000)});
  if (r.status === 403 || r.status === 429) { const e = Error('CHAN_' + r.status); e.chan = true; throw e; }
  if (r.status === 404 || r.status === 410) return {ok: false, ly: 'tai-' + r.status};
  if (!r.ok) throw Error('HTTP_' + r.status);
  const goc = Buffer.from(await r.arrayBuffer()); if (goc.length > ANH_TOI_DA) return {ok: false, ly: 'qua-lon'};
  const dir = await mkdtemp(join(tmpdir(), 'anh-cat-'));
  try {
    const vao = join(dir, 'goc'); await writeFile(vao, goc);
    const [W, H] = (await goi(giai, [vao + '[0]', '-format', '%w %h', 'info:'])).toString().trim().split(' ').map(Number);
    if (!(W > 0 && H > 0)) return {ok: false, ly: 'doc'};
    const {w, h} = coKhach(W, H);
    const data = await goi(giai, [vao + '[0]', '-resize', `${w}x${h}!`, '-colorspace', 'sRGB', '-depth', '8', 'rgba:-']);
    if (data.length !== w * h * 4) return {ok: false, ly: 'doc'};
    let k = cat(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w, h, {});
    if (!k.ok && k.ly === 'nen' && bia) k = cat(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w, h, {bia: true});
    if (!k.ok) return {ok: false, ly: k.ly};
    const tho = join(dir, 'mon.rgba'); await writeFile(tho, Buffer.from(k.px.buffer, k.px.byteOffset, k.px.length));
    for (const [q, co] of [[86, 100], [76, 100], [70, 84], [62, 70]]) {
      const buf = await goi(giai, ['-size', `${k.w}x${k.h}`, '-depth', '8', 'rgba:' + tho, '-resize', co + '%', '-quality', String(q), '-define', 'webp:alpha-quality=90', '-define', 'webp:method=6', 'webp:-']);
      if (!(buf.length > 100 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP')) throw Error('KHONG_NEN_DUOC_WEBP');
      if (buf.length <= BYTE_TRAN) return {ok: true, buf, byte: buf.length, w: Math.max(1, Math.round(k.w * co / 100)), h: Math.max(1, Math.round(k.h * co / 100)), sang: k.sang, bia: k.ly === 'bia', nho: u};
    }
    return {ok: false, ly: 'qua-nang'};
  } finally { await rm(dir, {recursive: true, force: true}); }
}

// Đọc kệ deals bản lite trang chủ; nguồn lỗi thì bỏ qua (vẫn làm kho D1), ghi lý do vào tóm tắt.
export async function docUuTien(urls, {fetchImpl = fetch} = {}) {
  const items = [], nguon = [];
  for (const u of urls) {
    try {
      const r = await fetchImpl(u, {headers: {'user-agent': 'jayt-anh-cat'}, signal: AbortSignal.timeout(20000)});
      if (!r.ok) { nguon.push({u, loi: 'HTTP_' + r.status}); continue; }
      // 15/12 M4 (TĐH: lượt 04:20 ra sach.mon=0 mà không ai biết vì sao): ghi số bìa kệ books và giờ gói của nguồn để bộ dò đọc thẳng
      const j = await r.json(), l = keUuTien(j), g = j?.snapshot?.generatedAt || j?.generatedAt;
      nguon.push({u, mon: l.length, sach: l.filter((x) => x.__bia).length, ...(g ? {goi: String(g)} : {})}); items.push(...l);
    } catch (e) { nguon.push({u, loi: String(e?.name || e).slice(0, 40)}); }
  }
  return {items, nguon};
}

export async function chay(query, {dry = false, now = Date.now(), daGhi = null, fetchImpl = fetch, giai = 'convert', song = 6, lam = lamAnh, uuTien = []} = {}) {
  const doc = await query("SELECT key, payload FROM jayt_kv WHERE (key >= 'deals:' AND key < 'deals;') OR key = ?", [KHOA_BANG]), rows = doc.results || [];
  const ut = await docUuTien(uuTien, {fetchImpl});
  const items = [...ut.items], san = {}; let bangCu = null;
  for (const r of rows) {
    let p; try { p = JSON.parse(r.payload); } catch { continue; }
    if (r.key === KHOA_BANG) { bangCu = p; continue; }
    const l = Array.isArray(p?.items) ? p.items : []; san[r.key.slice(6)] = l.length; for (const x of l) items.push({...x, __san: r.key.slice(6)});
  }
  const kho = khoBanner(items);
  if (!kho.length) return {ok: false, ly: items.length ? 'KHO_RONG' : 'KHONG_CO_DEALS', san};
  const kh = keHoach(kho, docBang(bangCu, now), now, {daGhi: dry ? 0 : daGhi});
  const bang = kh.bang, dem = {dat: 0, loai: 0, loi: 0, chan: 0}, theoSan = {}, loaiLy = {}, chan = new Set(), dong = []; let byte = 0;
  const viec = [...kh.moi];
  await Promise.all(Array.from({length: song}, async () => {
    for (let k; (k = viec.shift());) {
      const host = new URL(k.url).host; if (chan.has(host)) { dem.chan++; continue; }
      try {
        const r = await lam(k.url, {bia: k.bia, fetchImpl, giai});
        ghiKetQua(bang, k.url, r, now);
        const ts = theoSan[k.san] || (theoSan[k.san] = {dat: 0, loai: 0}); ts[r.ok ? 'dat' : 'loai']++;
        if (r.ok) { dem.dat++; byte += r.byte; dong.push([khoaAnh(k.url), dongAnh(k.url, r, now)]); } else { dem.loai++; loaiLy[r.ly] = (loaiLy[r.ly] || 0) + 1; }
      } catch (e) { if (e.chan) { chan.add(host); dem.chan++; } else dem.loi++; }
    }
  }));
  let ghi = 0;
  const dem1 = (res) => { const w = Number(res?.meta?.rows_written); ghi += Number.isFinite(w) ? w : 1; };
  if (!dry && kh.ly !== 'KHONG_DOC_DUOC_SO_GHI' && kh.ly !== 'HET_TRAN_GHI') {
    const iso = new Date(now).toISOString();
    for (const [key, p] of dong) dem1(await query(GHI_KV, [key, JSON.stringify(p), iso, NGUON, iso]));
    for (const x of kh.xoa) if (x.dong) dem1(await query('DELETE FROM jayt_kv WHERE key = ?', ['anh-cat:' + x.h]));
    xoaKhoi(bang, kh.xoa);
    dem1(await query(GHI_KV, [KHOA_BANG, JSON.stringify(bangGon(bang, now)), iso, NGUON, iso]));
  } else xoaKhoi(bang, kh.xoa);
  const so = bangGon(bang, now).so, uk = khoBanner(ut.items), uDat = uk.filter((k) => bang.anh[sha1(k.url)]?.t === 'dat').length;
  const sk = khoBanner(ut.items.filter((x) => x.__bia)); // 15/12 M4 S54: bìa kệ books trang chủ
  const uu_tien = {nguon: ut.nguon, mon: uk.length, dat: uDat, loai: uk.filter((k) => bang.anh[sha1(k.url)]?.t === 'loai').length,
    sach: {mon: sk.length, dat: sk.filter((k) => bang.anh[sha1(k.url)]?.t === 'dat').length, loai: sk.filter((k) => bang.anh[sha1(k.url)]?.t === 'loai').length}};
  // luật 3: nguồn đọc được mà không có cuốn nào trong kệ books = lỗi nguồn, không phải "0 việc" (tấm "Sách bán chạy" mất bìa tách nền)
  if (ut.nguon.some((n) => n.mon >= 0 && !n.loi) && !ut.nguon.some((n) => n.sach > 0)) uu_tien.sach.canh_bao = 'NGUON_KHONG_CO_KE_BOOKS';
  return {ok: true, ly: kh.ly, san, kho: kho.length, ngoai_cdn: kh.ngoai, cho: kh.cho, lam: kh.moi.length, ...dem, theo_san: theoSan, loai_ly: loaiLy, doc_d1: Number(doc?.meta?.rows_read) || null, chan_host: [...chan],
    kb_tb: dem.dat ? Math.round(byte / dem.dat / 102.4) / 10 : 0, xoa: kh.xoa.length, ghi_d1: ghi, da_ghi_hom_nay: daGhi, tran_ghi: TRAN_GHI_NGAY, bang: so, uu_tien, dry};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dry = process.argv.includes('--dry-run');
  const {d1Client} = await import('./price-feed-job.mjs');
  const env = {...process.env, CLOUDFLARE_DATABASE_ID: process.env.CLOUDFLARE_DATABASE_ID || 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f', CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN};
  const daGhi = dry ? 0 : await docSoGhi({token: env.CLOUDFLARE_API_TOKEN_V3, accountId: env.CLOUDFLARE_ACCOUNT_ID});
  const {readFileSync} = await import('node:fs');
  const cfg = JSON.parse(readFileSync(new URL('../config/anh-cat.json', import.meta.url), 'utf8'));
  const uuTien = [...new Set([...String(process.env.ANH_CAT_UU_TIEN || '').split(/[\s,]+/).filter((u) => /^https:\/\//.test(u)), ...(cfg.uu_tien || [])])];
  const r = await chay(d1Client(env), {dry, daGhi, uuTien, giai: process.env.JAYT_IMAGE_DECODER || (process.platform === 'win32' ? 'magick' : 'convert')});
  console.log('ANH_CAT ' + JSON.stringify(r));
  if (r.uu_tien?.sach?.canh_bao) console.log(`::warning title=anh-cat::${r.uu_tien.sach.canh_bao}: ban lite trang chu khong co ke books (${JSON.stringify(r.uu_tien.nguon)}); tam Sach ban chay se thieu bia tach nen`);
  if (r.ok && r.ly === 'KHONG_DOC_DUOC_SO_GHI') console.log('bo qua ghi: khong doc duoc so dong D1 da ghi hom nay (khong co so = khong ghi)');
  if (r.ok && r.ly === 'HET_TRAN_GHI') console.log(`bo qua ghi: D1 hom nay da ghi ${daGhi}/${TRAN_GHI_NGAY} dong`);
  process.exitCode = r.ok ? 0 : 1;
}
