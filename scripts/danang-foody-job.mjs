// 10/12 M5: đọc quán Đà Nẵng từ Foody (danh sách JSON + trang quán), chọn <= 30 quán qua cổng chất lượng, ghi data/danang/foody_quan.json.
// Chạy trên mây: .github/workflows/danang-quan-doc-lai.yml (thứ 2, thứ 5) + vong-du-lieu-cloud gắn gói vào snapshot D1 (snapshot.dnQuan).
// Dùng: node scripts/danang-foody-job.mjs [--out data/danang/foody_quan.json]
import {writeFile} from 'node:fs/promises';
import {FOODY, foodyRow, chonQuan, districtOf, MIN_REVIEWS, MIN_RATING_10} from '../lib/danang-foody.mjs';
import {selectVenueQuality} from '../lib/venue-quality-gate.mjs';

const H = {'User-Agent': 'Mozilla/5.0 (compatible; JayT-DaNang/1.0)', 'Accept-Language': 'vi-VN,vi;q=0.9'};
const XH = {...H, 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*'};
const LISTS = [['cafe', ''], ['cafe', '&st=5'], ['quan-an', ''], ['quan-an', '&st=5'], ['an-vat-via-he', '']];
const PAGES = 5, MAX_DETAIL = 140;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 18/12 M5 (P0): tu 10/12 toi 17/12 Foody hong 25/25 trang ma job van xanh, khong ai biet vi sao -> dem ma HTTP;
// 403 / 429 / trang doi xac minh la nguon chan: DUNG ca luot, khong thu lai, khong vuot.
export const biChan = (status, than = '') => status === 403 || status === 429 || /captcha|cf-challenge|just a moment/i.test(String(than).slice(0, 4000));
async function get(url, headers, json, so) {
 const dem = k => { so.ma[k] = (so.ma[k] ?? 0) + 1; };
 for (let k = 0; k < 3; k++) {
  if (so.chan) return null;
  try {
   const r = await fetch(url, {headers, signal: AbortSignal.timeout(12000)}), t = await r.text(); dem(r.status);
   if (biChan(r.status, r.ok && !json ? '' : t)) { so.chan = r.status; return null; }
   if (r.ok) { if (!json) return t; try { return JSON.parse(t); } catch { dem('khong_phai_json'); return null; } }
   if (r.status < 500) return null;
  } catch (e) { dem(e?.name === 'TimeoutError' ? 'qua_gio' : 'loi_mang'); }
  await sleep(1500 * (k + 1));
 }
 return null;
}

export async function run({now = new Date().toISOString()} = {}) {
 const seen = new Map(), loi = {}, so = {ma: {}, chan: 0};
 let pages = 0, pageFail = 0;
 for (const [cat, sort] of LISTS) for (let p = 1; p <= PAGES; p++) {
  const j = await get(`${FOODY}/da-nang/${cat}?ajax=true&page=${p}${sort}`, XH, true, so); pages++;
  const items = Array.isArray(j?.searchItems) ? j.searchItems : null;
  if (!items) { pageFail++; if (so.chan) break; await sleep(2000); continue; }
  for (const it of items) if (it?.Id && !seen.has(it.Id)) seen.set(it.Id, it);
  await sleep(2000);
 }
 // lọc ở mức danh sách trước khi mở trang quán (bớt lượt gọi)
 const pre = [...seen.values()].filter(it => districtOf(it.District) && Number(it.TotalReview) >= MIN_REVIEWS && Number(it.AvgRatingOriginal ?? it.AvgRating) >= MIN_RATING_10)
  .sort((a, b) => Number(b.TotalReview) - Number(a.TotalReview)).slice(0, MAX_DETAIL);
 const rows = [], hetGio = Date.now() + 6 * 60000; // 10/12: Foody chậm (555 giây) làm job quá 10 phút, mất cả lượt ghi; hết 6 phút thì chọn từ những quán đã đọc
 let catGio = 0;
 for (const it of pre) {
  if (so.chan || Date.now() > hetGio) { catGio++; continue; }
  const html = await get(FOODY + it.DetailUrl, H, false, so);
  const r = html ? foodyRow(it, html, now) : {loi: 'trang_quan'};
  if (r.row) rows.push(r.row); else loi[r.loi] = (loi[r.loi] ?? 0) + 1;
  await sleep(2000);
 }
 const chon = chonQuan(rows, {perKind: 15});
 const gate = selectVenueQuality(chon, {now: Date.parse(now), maxTotal: 30, maxPerKind: 15});
 const keep = new Set(gate.venues.map(v => v.id));
 const items = chon.filter(r => keep.has(r.id));
 const report = {luc: now, nguon: FOODY, trang_danh_sach: pages, trang_loi: pageFail, ma_http: so.ma, bi_chan: so.chan, quan_doc: seen.size, mo_trang_quan: pre.length, dat_du_lieu: rows.length, cat_vi_het_gio: catGio, loai: loi,
  chon: items.length, an_uong: items.filter(r => r.shelf === 'danang-places').length, ca_phe: items.filter(r => r.shelf === 'danang-coffee').length, cong: gate.report.rejectedByReason};
 return {luc: now, nguon: 'Foody', items, report};
}

if (process.argv[1]?.endsWith('danang-foody-job.mjs')) {
 const outAt = process.argv.indexOf('--out'), out = outAt > 0 ? process.argv[outAt + 1] : 'data/danang/foody_quan.json';
 const g = await run();
 console.log(JSON.stringify(g.report));
 // nguồn lỗi thì giữ bản tốt cũ (luật 20a): dưới 12 quán đạt là coi như nguồn hỏng, không ghi đè
 if (g.items.length < 12) { console.error('FOODY_IT_QUAN ' + g.items.length); process.exit(2); }
 await writeFile(out, JSON.stringify(g, null, 1) + '\n');
}
