// sach-nguon.mjs (12/12 M3, TĐH mục F: GS-01 so giá sách nhiều nơi, YN-05 combo Kim Đồng có nguồn thật).
// Nguồn: datafeed AccessTrade chiến dịch nxbkimdong (đã duyệt, lật hết trang) + tìm kiếm công khai tiki.vn/api/v2/products.
// Khớp CHẮC (QD-05): tên chuẩn hóa (bỏ "sách", ngoặc tái bản/năm, dấu câu) TRÙNG HẲN và cùng bộ số (tập, số trang trong tên).
// Không khớp chắc thì không so. Chỉ đọc; không ghi D1, không bấm link. Kết quả: state/sach-nguon/sach-so-gia.json + dòng SACH_NGUON.
import {mkdirSync, writeFileSync} from 'node:fs';

export const chuan = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/[([{][^)\]}]*(tai ban|tb|nam|20\d\d|19\d\d)[^)\]}]*[)\]}]/g, ' ')
  .replace(/\b(sach|truyen tranh|nxb kim dong|kim dong)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
export const boSo = s => (chuan(s).match(/\d+/g) || []).join(',');
export function khopChac(a, b) {
  const x = chuan(a), y = chuan(b);
  return x.length >= 6 && x === y && boSo(a) === boSo(b);
}
export const laCombo = s => /combo|trọn bộ|bộ\s*\d+\s*(cuốn|tập|quyển|sách)|box\s*set|hộp\s*\d+/iu.test(String(s ?? ''));

async function main() {
  const token = String(process.env.ACCESSTRADE_API_TOKEN || '').trim();
  if (!token) { console.log('SACH_NGUON ' + JSON.stringify({status: 'ERROR', why: 'TOKEN_MISSING'})); process.exit(1); }
  const H = {Authorization: 'token ' + token, Accept: 'application/json'};
  const get = async (u, h = H) => { const r = await fetch(u, {headers: h, signal: AbortSignal.timeout(30000)}); if (r.status !== 200) throw Error('HTTP_' + r.status); let j = await r.json(); if (typeof j === 'string') try { j = JSON.parse(j); } catch {} return j; };
  const at = new Date().toISOString();
  // 1. Lật hết datafeed Kim Đồng (limit tối đa 50).
  const kd = []; let total = null, trang = 0;
  for (let page = 1; page <= 20; page++) {
    // AccessTrade dùng chung khóa với job khác: 429 thì chờ 30/60/90 giây rồi đọc lại, tối đa 3 lần.
    let f;
    for (let thu = 0; ; thu++) {
      try { f = await get(`https://api.accesstrade.vn/v1/datafeeds?campaign=nxbkimdong&limit=50&page=${page}`); break; }
      catch (e) { if (!/HTTP_429/.test(e.message) || thu >= 3) throw e; await new Promise(x => setTimeout(x, 30000 * (thu + 1))); }
    }
    await new Promise(x => setTimeout(x, 2000));
    const d = Array.isArray(f) ? f : Array.isArray(f?.data) ? f.data : [];
    total ??= f?.total ?? null; trang = page; kd.push(...d);
    if (d.length < 50) break;
  }
  const sach = kd.filter(x => x?.name && Number(x.discount || x.price) > 0 && x.aff_link).map(x => ({
    id: String(x.product_id || x.sku), ten: x.name, gia: Number(x.discount || x.price), gia_niem_yet: Number(x.price) || null,
    anh: x.image || null, url: x.url, aff_link: x.aff_link, cap_nhat: x.update_time || null, combo: laCombo(x.name)}));
  // 2. Mỗi cuốn tìm trên Tiki, chỉ nhận khớp chắc.
  const UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537.36', Accept: 'application/json'};
  let tikiDoc = 0, tikiLoi = 0, chan = false;
  for (const s of sach) {
    if (chan) break;
    try {
      const r = await get(`https://tiki.vn/api/v2/products?limit=10&q=${encodeURIComponent(s.ten)}`, UA); tikiDoc++;
      const m = (r?.data || []).find(p => khopChac(s.ten, p.name) && Number(p.price) > 0);
      if (m) s.tiki = {id: m.id, ten: m.name, gia: Number(m.price), url: 'https://tiki.vn/' + m.url_path, observed_at: new Date().toISOString()};
    } catch (e) { tikiLoi++; if (/HTTP_(403|429)/.test(e.message)) chan = true; }
    await new Promise(x => setTimeout(x, 700));
  }
  const cap = sach.filter(s => s.tiki);
  for (const s of cap) { s.re_hon = s.gia < s.tiki.gia ? 'kimdong' : s.gia > s.tiki.gia ? 'tiki' : 'bang'; s.chenh = Math.abs(s.gia - s.tiki.gia); }
  const tk = {status: kd.length ? 'OK' : 'ERROR', at, datafeed_total: total, trang, kim_dong: sach.length, combo: sach.filter(s => s.combo).length,
    tiki_doc: tikiDoc, tiki_loi: tikiLoi, tiki_chan: chan, cap_khop_chac: cap.length,
    re_hon: cap.reduce((a, s) => (a[s.re_hon] = (a[s.re_hon] || 0) + 1, a), {}),
    mau: cap.slice(0, 3).map(s => ({ten: s.ten, kimdong: s.gia, tiki: s.tiki.gia}))};
  mkdirSync('state/sach-nguon', {recursive: true});
  writeFileSync('state/sach-nguon/sach-so-gia.json', JSON.stringify({schema: 'jayt-sach-so-gia-v1', ...tk, sach}, null, 1) + '\n');
  console.log('SACH_NGUON ' + JSON.stringify(tk));
  // Nguồn trả 0 cuốn = lỗi (luật 3), không xanh giả.
  if (!sach.length || chan) process.exit(1);
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('sach-nguon.mjs')) await main();
