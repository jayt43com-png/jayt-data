// 14/12 M1: giá sách Tiki đọc lại trên mây mỗi vòng. API chi tiết từng sách bị chặn từ GitHub (vòng 49303476068: 387/400 lần), không lách;
// API danh sách bán chạy đọc được, có giá bán, giá gốc, tình trạng hàng. Tác giả, nhà xuất bản, số trang lấy từ hồ sơ đã kiểm (config/books-ho-so.json).
// Chỉ nhận khi trùng mã món + mã người bán + tên; lệch tên là bản khác thì bỏ. Không đọc D1.
import {readFile, writeFile, rename} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {HOT_CATEGORIES, hotListingRow, listingUrl, orderByHot, tikiDeepLinkPrefix} from '../lib/books-hot.mjs';
import {BOOK_TTL, buildBooksCorner, inventoryRecords, inventoryStatus} from '../lib/books-inventory.mjs';
import {hostTikiHttp} from './books-price-refresh.mjs';

export const TOI_THIEU = 24, SO_TRANG = 6;
const gon = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

export function xacNhanTuDanhSach(hoSo, item, {prefix, category, api, observedAt}) {
 // API danh sách để inventory_status rỗng, còn hàng = availability 1. Thiếu cả hai thì coi như chưa rõ, không nhận.
 const conHang = item?.inventory_status ? item.inventory_status === 'available' : item?.availability === 1;
 if (!hoSo || !conHang) return null;
 if (String(item.id) !== String(hoSo.product_id) || String(item.seller_product_id) !== String(hoSo.spid) || gon(item.name) !== gon(hoSo.title)) return null;
 const row = hotListingRow(item, {prefix, category, now: Date.parse(observedAt)}); // bớt >= 20% từ hai giá Tiki niêm yết
 if (!row) return null;
 return {...hoSo, status: 'AVAILABLE', hold_reason: null, fixtureOnly: false, in_stock: true, price_vnd: row.price_vnd, listing_price_vnd: row.listing_price_vnd, popularity: row.popularity,
  last_attempt_at: observedAt, observed_at: observedAt, confirmed_at: observedAt, expires_at: new Date(Date.parse(observedAt) + BOOK_TTL).toISOString(),
  go_path: '/go/discovery?id=' + encodeURIComponent(hoSo.id), price_source: {provider: 'TIKI_LISTING', api, observed_at: observedAt}};
}

export async function chaySach({hoSo, cu = null, http = hostTikiHttp(), now = Date.now(), trang = SO_TRANG, nghi = 500, curated = {}, blurbs = {}} = {}) {
 const theoMa = new Map(hoSo.map(x => [x.product_id + ':' + x.spid, x])), prefix = tikiDeepLinkPrefix(hoSo.map(x => x.affiliate_url)), moi = new Map(), dem = {yeu_cau: 0, loi: 0, mon: 0};
 for (const cat of HOT_CATEGORIES) for (let p = 1; p <= trang; p++) {
  const api = listingUrl(cat.id, p); dem.yeu_cau++;
  try {
   const r = await http.get(api); if (!Array.isArray(r.body?.data)) throw Error('BODY');
   for (const it of r.body.data) { dem.mon++; const b = xacNhanTuDanhSach(theoMa.get(it?.id + ':' + it?.seller_product_id), it, {prefix, category: cat.label, api, observedAt: r.observed_at}); if (b && !moi.has(b.id)) moi.set(b.id, b); }
   if (!r.body.data.length) break;
  } catch { dem.loi++; if (dem.loi >= 3 && !dem.mon) break; }
  if (nghi) await new Promise(x => setTimeout(x, nghi));
 }
 const luc = Math.max(now, ...[...moi.values()].map(x => Date.parse(x.observed_at)));
 const giu = (cu?.fixtureOnly ? [] : cu?.candidates ?? []).filter(x => x?.id && !moi.has(x.id) && x.status === 'AVAILABLE' && Date.parse(x.expires_at) > luc);
 const kho = {stats: {probed: dem.mon, books: moi.size, giu_cu: giu.length, failed: dem.loi}, candidates: orderByHot([...moi.values(), ...giu]), fixtureOnly: false, allowNoIsbn: true, requests: dem.yeu_cau};
 const tuoi = inventoryRecords(kho, {now: luc, curated, blurbs}).length;
 kho.status = inventoryStatus(kho, {now: luc, curated, blurbs, witnesses: {}});
 return {kho, tuoi, dem};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const doc = (f, d) => readFile(f, 'utf8').then(t => JSON.parse(t.replace(/^\uFEFF/, ''))).catch(e => { if (d === undefined) throw e; return d; });
 const F = 'state/books.status.json';
 const r = await chaySach({hoSo: (await doc('config/books-ho-so.json')).candidates, cu: await doc(F, null), curated: await doc('state/editorial/books-curated.json', {}), blurbs: await doc('state/editorial/books-blurbs.json', {})});
 const dat = r.tuoi >= TOI_THIEU;
 if (dat) { await writeFile(F + '.tmp', JSON.stringify(r.kho, null, 1) + '\n'); await rename(F + '.tmp', F); }
 console.log('SACH_DANH_SACH ' + JSON.stringify({status: dat ? 'READY' : 'HELD', tuoi: r.tuoi, moi: r.kho.stats.books, giu_cu: r.kho.stats.giu_cu, ...r.dem}));
 // Góc sách dự kiến từ kho vừa đọc (chưa trừ cuốn chưa kiểm xong link mua), để thấy trước khi chạy cả vòng.
 const goc = buildBooksCorner(inventoryRecords(r.kho), {action: x => '/go/snapshot-' + String(x.id).replace(/[^A-Za-z0-9_-]/g, '')});
 console.log('GOC_SACH_DU_KIEN ' + JSON.stringify({cuon: goc.length, co_luot_ban: goc.filter(b => b.popularity).length, dau: goc.slice(0, 10).map(b => b.popularity?.sold + ' ' + b.title.slice(0, 50))}));
 if (!dat) process.exitCode = 2; // thiếu thì giữ nguyên tệp cũ
}
