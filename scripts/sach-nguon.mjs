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

// 12/12 TĐH: combo Kim Đồng lên kệ Sách (thêm, không rớt Tiki) theo đường đối tác sẵn có (lib/partner-offer-filter.mjs: kimdong -> books, chỉ combo).
// Bản ghi chỉ mang trường nguồn thật: giá bán, giá niêm yết (khi lớn hơn giá bán), ảnh feed, link AccessTrade cấp; link /go chỉ có khi qua kiểm redirect.
export const KD_TTL = 24 * 3600000; // giá đọc lại mỗi vòng 2 giờ; quá 24 giờ không đọc lại thì món tự rời kệ
export function banGhiKimDong(sach, {at}) {
  const ms = Date.parse(at);
  return (sach || []).filter(s => s.combo && /^https:\/\//.test(s.url || '') && /^https:\/\//.test(s.aff_link || '') && Number.isSafeInteger(s.gia) && s.gia > 0)
    .map(s => ({
      id: 'kd-' + String(s.id).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 70), product_id: String(s.id), platform: 'kimdong', merchant: 'kimdong', domain: 'nxbkimdong.com.vn',
      title: s.ten, name: s.ten, brand: 'Kim Đồng', publisher: 'NXB Kim Đồng', category: 'Sách', price_vnd: s.gia,
      ...(Number.isSafeInteger(s.gia_niem_yet) && s.gia_niem_yet > s.gia ? {listing_price_vnd: s.gia_niem_yet, price_original: s.gia_niem_yet} : {}),
      ...(/^https:\/\//.test(s.anh || '') ? {image: s.anh, image_url: s.anh} : {}),
      product_url: s.url, source_url: s.url, destination_url: s.url, aff_link: s.aff_link, affiliate_url: s.aff_link,
      terms: 'Combo sách bán tại NXB Kim Đồng, giá theo datafeed của nhà xuất bản.',
      status: 'AVAILABLE', availability: 'IN_STOCK', observed_at: at, expires_at: new Date(ms + KD_TTL).toISOString(), fixtureOnly: false, source: 'sach-nguon',
      ...(s.tiki ? {so_noi_khac: {noi: 'Tiki', gia: s.tiki.gia, observed_at: s.tiki.observed_at}} : {})
    }));
}
// So 2 nơi: chỉ cặp khớp chắc; gắn vào món Tiki cùng cuốn (theo id Tiki) và món Kim Đồng.
export function capSoNoiKhac(sach) {
  return (sach || []).filter(s => s.tiki).map(s => ({tiki_id: String(s.tiki.id), kd_id: String(s.id), ten: s.ten, gia_kimdong: s.gia, gia_tiki: s.tiki.gia, observed_at: s.tiki.observed_at}));
}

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
  const feed = kd.filter(x => x?.name && x.aff_link && /^https:\/\/nxbkimdong\.com\.vn\/products\//.test(x.url || '')).map(x => ({
    id: String(x.product_id || x.sku), ten: x.name, url: String(x.url).split('?')[0], aff_link: x.aff_link, cap_nhat: x.update_time || null, combo: laCombo(x.name)}));
  // 2. 12/12: datafeed Kim Đồng ghi giá từ 2022 và 107/114 trang món đã 404. Giá, giá gốc, ảnh, còn hàng lấy từ chính trang món (<url>.js, đọc thẳng, không qua link theo dõi);
  //    trang 404 hoặc hết hàng thì bỏ. Không dùng giá datafeed.
  const UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36', Accept: 'application/json'};
  const sach = []; let trangDoc = 0, trangChet = 0, hetHang = 0;
  for (const s of feed) {
    try {
      const p = await get(s.url + '.js', UA); trangDoc++;
      const v = (p?.variants || []).find(x => x?.available) || null;
      const gia = Math.round(Number(v?.price ?? p?.price)), goc = Math.round(Number(v?.compare_at_price ?? p?.compare_at_price));
      if (!p?.available || !v || !(gia > 0)) { hetHang++; continue; }
      const anh = String(p.featured_image || '').replace(/^\/\//, 'https://');
      sach.push({...s, gia, gia_niem_yet: goc > gia ? goc : null, anh: /^https:\/\//.test(anh) ? anh : null, gia_luc: new Date().toISOString()});
    } catch (e) { trangChet++; }
    await new Promise(x => setTimeout(x, 300));
  }
  // 3. Mỗi cuốn còn bán tìm trên Tiki, chỉ nhận khớp chắc.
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
  const tk = {status: sach.length ? 'OK' : 'ERROR', at, datafeed_total: total, trang, feed: feed.length, trang_doc: trangDoc, trang_chet: trangChet, het_hang: hetHang, kim_dong: sach.length, combo: sach.filter(s => s.combo).length,
    tiki_doc: tikiDoc, tiki_loi: tikiLoi, tiki_chan: chan, cap_khop_chac: cap.length,
    re_hon: cap.reduce((a, s) => (a[s.re_hon] = (a[s.re_hon] || 0) + 1, a), {}),
    mau: cap.slice(0, 3).map(s => ({ten: s.ten, kimdong: s.gia, tiki: s.tiki.gia}))};
  mkdirSync('state/sach-nguon', {recursive: true});
  writeFileSync('state/sach-nguon/sach-so-gia.json', JSON.stringify({schema: 'jayt-sach-so-gia-v1', ...tk, sach}, null, 1) + '\n');
  // Kiểm redirect từng link Kim Đồng như mọi link đối tác (publicationGate); link trượt thì món không có /go, không lên kệ.
  const records = banGhiKimDong(sach, {at});
  let links = [], accepted = [];
  if (records.length && process.env.SACH_KHONG_KIEM_LINK !== '1') {
    const {publicationGate, redirectHttp} = await import('./cloud-feed-jobs.mjs');
    const g = await publicationGate({records, guard: {status: 'AVAILABLE'}, total_rows: records.length}, {http: redirectHttp((...a) => fetch(...a)), now: Date.parse(at), minimumRecords: 1, budgetMs: 4 * 60000}).catch(e => ({acceptedRecords: [], snapshotLinks: [], loi: e.message}));
    accepted = g.acceptedRecords || []; links = g.snapshotLinks || [];
    tk.link_loi = g.loi || null;
  }
  tk.ke_kim_dong = accepted.length; tk.link_kiem = links.length;
  mkdirSync('state/out', {recursive: true});
  writeFileSync('state/out/sach-kim-dong.json', JSON.stringify({schema: 'jayt-sach-kim-dong-v1', fixtureOnly: false, observed_at: at,
    status: accepted.length ? 'READY' : 'HELD_NO_VERIFIED_LINK', records: accepted, links, so_noi_khac: capSoNoiKhac(sach)}, null, 1) + '\n');
  console.log('SACH_NGUON ' + JSON.stringify(tk));
  // Nguồn trả 0 cuốn = lỗi (luật 3), không xanh giả.
  if (!sach.length || chan) process.exit(1);
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('sach-nguon.mjs')) await main();
