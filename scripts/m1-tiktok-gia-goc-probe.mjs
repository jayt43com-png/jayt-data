// 12/12 M1 (TĐH P0 luật 15): đếm dòng AccessTrade v2 có sales_price khác original_price. Chỉ đọc, chỉ in số đếm; 403/429 thì dừng hẳn.
import {DEFAULT_KEYWORDS} from './tiktok-deep-deals-cloud.mjs';
const token = process.env.ACCESSTRADE_API_TOKEN || '';
if (!token) { console.log('M1_TT khong co token'); process.exit(1); }
const n = v => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : null; };
const dem = {goi: 0, dong: 0, trung: 0, het_hang: 0, bang_nhau: 0, sales_trong: 0, don_giam: 0, don_giam30: 0, khoang_giam: 0, khoang_giam30_ca_hai_dau: 0, khoang_lech_khac: 0, sales_cao_hon: 0, truong_khac: {}};
const mau = [], thay = new Set(); let dung = null;
for (const q of ['', ...DEFAULT_KEYWORDS]) {
 let pt = '';
 for (let p = 0; p < 5 && !dung; p++) {
  const u = new URL('https://api.accesstrade.vn/v2/tiktokshop_product_feeds');
  u.searchParams.set('sort_field', 'BEST_SELLERS'); u.searchParams.set('limit', '20');
  if (q) u.searchParams.set('title_keywords', q); if (pt) u.searchParams.set('page_token', pt);
  const r = await fetch(u, {headers: {Authorization: 'Token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(25000)});
  dem.goi++;
  if (!r.ok) { dung = 'http_' + r.status; break; }
  const d = (await r.json())?.data, list = Array.isArray(d?.products) ? d.products : [];
  for (const x of list) {
   dem.dong++;
   if (thay.has(x.id)) { dem.trung++; continue; } thay.add(x.id);
   for (const k of Object.keys(x)) if (/price|discount|promo|sale|campaign|flash/i.test(k)) dem.truong_khac[k] = (dem.truong_khac[k] || 0) + 1;
   if (x.has_inventory !== true) dem.het_hang++;
   const o = x.original_price || {}, s = x.sales_price || {}, o1 = n(o.minimum_amount), o2 = n(o.maximum_amount), s1 = n(s.minimum_amount), s2 = n(s.maximum_amount);
   if (!s1 || !s2 || !o1 || !o2) { dem.sales_trong++; continue; }
   if (s1 === o1 && s2 === o2) { dem.bang_nhau++; continue; }
   const a = 1 - s1 / o1, b = 1 - s2 / o2;
   if (s1 === s2 && o1 === o2) { if (a > 0) { dem.don_giam++; if (a >= .3) dem.don_giam30++; } else dem.sales_cao_hon++; }
   else if (a > 0 && b > 0) { dem.khoang_giam++; if (a >= .3 && b >= .3) dem.khoang_giam30_ca_hai_dau++; }
   else if (a < 0 && b < 0) dem.sales_cao_hon++; else dem.khoang_lech_khac++;
   if (mau.length < 12) mau.push([o1, o2, s1, s2, x.has_inventory === true]);
  }
  pt = String(d?.next_page_token || '').trim(); if (!pt || !list.length) break;
  await new Promise(k => setTimeout(k, 1500));
 }
 if (dung) break;
}
console.log('M1_TT ' + JSON.stringify({dung, mon: thay.size, ...dem}));
console.log('M1_TT_MAU [goc_min,goc_max,ban_min,ban_max,con_hang] ' + JSON.stringify(mau));