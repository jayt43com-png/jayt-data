#!/usr/bin/env node
// 11/12 M3 (TĐH, đặc tả M7_PDP_GON_1112): làm giàu trang chi tiết cho mọi deal lên kệ (ưu tiên kệ deal trang chủ + /mua).
// Trường: thông số (specs), sao + số đánh giá (rating), đã bán (sold), bảo hành, cờ chính hãng, model/GTIN.
// Nguồn hợp lệ, chỉ số thật kèm nguồn + giờ đọc:
//   Tiki: API công khai api.tiki.vn/product-detail/api/v1/products/<pid>?spid=  (Tiki trả trang chặn sau ~60 lượt -> dừng sàn đó lượt này)
//   CellphoneS: dữ liệu có cấu trúc công khai JSON-LD Product trên trang món (additionalProperty, aggregateRating, sku/mpn/gtin, brand)
//   Shopee/Lazada/TikTok: API món chặn IP máy chủ, datafeed AccessTrade không có các trường này -> để trống, không bịa.
// Gặp 403/429/trang chặn: dừng sàn đó, không vượt. Ghi D1 theo khóa riêng: bảng chung ĐỀ XUẤT jayt_kv (key = 'pdp:<id món>') -
// site_snapshot_current có CHECK id = 1, không đổi lược đồ khi chưa có Chủ tịch duyệt; tới lúc đó --write-d1 tự bỏ qua, kết quả ở artifact.
// Ảnh thứ 2-4: đã có deal-gallery-job (vong-du-lieu-cloud.yml), không làm lại ở đây.
// Usage: node scripts/pdp-enrich.mjs [--max-tiki 60] [--max-cps 80] [--write-d1] [--report]
import {writeFile, readFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {TRUONG_LICH_SU} from '../lib/lich-su-gia.mjs';
import {timBanProduction, sanChuan, SAN} from './khach-thay.mjs';

export const BANG = 'jayt_kv';
export const KHOA = id => 'pdp:' + id;
export const TUOI_GIU_GIO = 72;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const QUANG_CAO = /chính hãng|cao cấp|mẫu mới|hot|giá rẻ|siêu|sale|khuyến mãi|freeship|best ?seller/i;
const BO_TEN = /^(xuất xứ thương hiệu|sku|mã sản phẩm|tên sản phẩm|model name)$/i;

const so = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
const sach = v => String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

export function locThongSo(rows, title = '') {
  const out = [], seen = new Set(), t = sach(title).toLowerCase();
  for (const [ten0, gt0] of rows) {
    const ten = sach(ten0), gt = sach(gt0);
    if (!ten || !gt || ten.length > 40 || gt.length > 80 || BO_TEN.test(ten) || QUANG_CAO.test(gt) || seen.has(ten.toLowerCase())) continue;
    if (t && gt.toLowerCase() === t) continue;
    seen.add(ten.toLowerCase()); out.push([ten, gt]);
    if (out.length >= 8) break;
  }
  return out;
}

export function tikiFields(j, at) {
  if (!j || typeof j !== 'object') return null;
  const nguon = {source: 'api.tiki.vn', observed_at: at};
  const specs = locThongSo((j.specifications || []).flatMap(g => (g.attributes || []).map(a => [a.name, a.value])), j.name);
  const f = {nguon};
  if (specs.length >= 2) f.specs = specs;
  if (so(j.rating_average) && so(j.review_count)) f.rating = {star: Math.round(j.rating_average * 10) / 10, count: so(j.review_count)};
  if (so(j.quantity_sold?.value)) f.sold = so(j.quantity_sold.value);
  const bh = (j.warranty_info || []).find(w => /thời gian bảo hành/i.test(w?.name || ''));
  if (bh && sach(bh.value) && !/không/i.test(bh.value)) f.warranty = sach(bh.value);
  const ban = j.current_seller || {};
  if (/^tiki trading$/i.test(sach(ban.name)) || /^official_store$/i.test(sach(ban.store_level))) f.official = true;
  if (sach(j.brand?.name) && !/^oem$/i.test(sach(j.brand.name))) f.brand = sach(j.brand.name);
  return f;
}

export function jsonLdProduct(html) {
  for (const m of String(html).matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let v; try { v = JSON.parse(m[1]); } catch { continue; }
    for (const x of [v, ...(Array.isArray(v) ? v : []), ...(Array.isArray(v?.['@graph']) ? v['@graph'] : [])])
      if (x && (x['@type'] === 'Product' || (Array.isArray(x['@type']) && x['@type'].includes('Product')))) return x;
  }
  return null;
}

export function cpsFields(html, at) {
  const p = jsonLdProduct(html);
  if (!p) return null;
  const f = {nguon: {source: 'cellphones.com.vn JSON-LD', observed_at: at}};
  const specs = locThongSo((Array.isArray(p.additionalProperty) ? p.additionalProperty : []).map(a => [a?.name, a?.value]), p.name);
  if (specs.length >= 2) f.specs = specs;
  const ar = p.aggregateRating;
  if (ar && so(ar.ratingValue) && so(ar.reviewCount || ar.ratingCount)) f.rating = {star: Math.round(Number(ar.ratingValue) * 10) / 10, count: so(ar.reviewCount || ar.ratingCount)};
  const gtin = sach(p.gtin13 || p.gtin || p.gtin12 || p.gtin8);
  if (/^\d{8,14}$/.test(gtin)) f.gtin = gtin;
  if (sach(p.brand?.name || p.brand)) f.brand = sach(p.brand?.name || p.brand);
  return f;
}

// Link sàn gốc từ /go: Location là deep link AccessTrade (?url= hoặc v6 ?url_enc= base64url).
export function nguonTuGo(location) {
  try {
    const u = new URL(location);
    if (u.searchParams.get('url')) return u.searchParams.get('url');
    const e = u.searchParams.get('url_enc');
    if (e) return Buffer.from(e.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return /tiki\.vn|cellphones\.com\.vn|shopee\.vn|lazada\.vn|tiktok\.com/.test(u.hostname) ? location : null;
  } catch { return null; }
}

export function tikiIds(url) {
  try { const u = new URL(url), m = /-p(\d+)\.html$/.exec(u.pathname); return m ? {pid: m[1], spid: u.searchParams.get('spid')} : null; } catch { return null; }
}

// 12/12 M3 (TĐH, CHI_THI_1212 mục B1): đánh giá thật của sàn đã có sẵn trong datafeed của món /mua (Lazada đủ, một phần Tiki/CellphoneS).
// Món chưa có sao trong pdp:<id> thì lấy sao + số lượt từ chính dòng deal đó (không đọc thêm nguồn, không bịa): chỉ khi sao 1..5 và số lượt > 0.
// observed_at = giờ nguồn cập nhật dòng deal, nên dòng pdp chỉ ghi lại khi nguồn đổi.
// 12/12 TĐH: ghi pdp:<id> qua cổng không-tệ-hơn: lượt đọc mới thiếu trường (thông số, sao, đã bán...) thì giữ trường đó của bản cũ, không ghi đè trống.
const TRUONG_GIU = ['specs', 'rating', 'sold', 'warranty', 'chinh_hang', 'gtin', 'brand'];
const coGiaTri = x => x != null && x !== '' && !(Array.isArray(x) && !x.length) && !(typeof x === 'object' && !Array.isArray(x) && !Object.keys(x).length);
export function khongTeHon(cu, moi) {
  if (!cu || !moi) return moi || cu;
  const out = {...moi};
  for (const k of TRUONG_GIU) if (!coGiaTri(out[k]) && coGiaTri(cu[k])) out[k] = cu[k];
  return out;
}
export function napDanhGiaTuDeal(mua, items) {
  const ids = [];
  for (const d of mua || []) {
    if (!d?.id || items[d.id]?.rating) continue;
    const star = Number(d.ratingAvg ?? d.rating_value), count = Number(d.reviewCount ?? d.rating_count);
    if (!(star >= 1 && star <= 5) || !(Number.isInteger(count) && count > 0)) continue;
    const at = [d.sourceUpdatedAt, d.observedAt].find(x => Date.parse(x)) || null;
    if (!at) continue;
    const cu = items[d.id];
    items[d.id] = {...(cu || {}), rating: {star: Math.round(star * 10) / 10, count, nguon: 'datafeed'}, nguon: cu?.nguon || {source: 'datafeed sàn qua AccessTrade', observed_at: at}};
    ids.push(d.id);
  }
  return ids;
}
const du3 = d => !!(d?.specs?.length >= 2 && d?.rating && d?.sold);
const du2 = d => [d?.specs?.length >= 2, !!d?.rating, !!d?.sold].filter(Boolean).length >= 2;
export function tyLe(ke, items) {
  const by = {};
  for (const it of ke) {
    const s = sanChuan(it.platform) || 'khac'; by[s] = by[s] || {ke: 0, du3: 0, du2: 0, specs: 0, rating: 0, sold: 0};
    const d = items[it.id]; by[s].ke++;
    if (du3(d)) by[s].du3++; if (du2(d)) by[s].du2++;
    if (d?.specs?.length >= 2) by[s].specs++; if (d?.rating) by[s].rating++; if (d?.sold) by[s].sold++;
  }
  return by;
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const maxTiki = Number(arg('--max-tiki', 60)), maxCps = Number(arg('--max-cps', 80));
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client({...process.env, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const {base} = await timBanProduction();
  const get = (path, opt = {}) => fetch(base + path, {redirect: 'manual', ...opt, headers: {'user-agent': UA + ' jayt-pdp-enrich', ...(opt.headers || {})}, signal: AbortSignal.timeout(30000)});
  const snap = await (await get('/studio-api/snapshot', {headers: {accept: 'application/json'}})).json();
  const keDeal = (snap.shelves || []).find(s => s.id === 'deals')?.items || [];
  if (!keDeal.length) throw Error('kệ deal production rỗng');
  const mua = (await (await get('/studio-api/studio/commerce/shelf/deals', {headers: {accept: 'application/json'}})).json()).liveDeals || [];
  const nguonMua = new Map(mua.filter(d => d.sourceUrl).map(d => [d.id, d.sourceUrl]));
  // Thứ tự: kệ deal (trang chủ + /mua) trước, rồi các món còn lại của /mua.
  const ke = [...keDeal.map(i => ({id: i.id, platform: i.platform, goPath: i.goPath, title: i.title})),
    ...mua.filter(d => !keDeal.some(i => i.id === d.id)).map(d => ({id: d.id, platform: d.platform, goPath: d.goPath, title: d.name, sourceUrl: d.sourceUrl}))];

  let cu = {};
  let coBang = false;
  try { coBang = !!(await query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [BANG])).results?.length; } catch {}
  // Chưa có bảng: lấy lại kết quả lượt trước từ cache Actions (pdp-enrich-truoc.json) để không đọc lại nguồn trong 20 giờ.
  // Luôn lấy cache lượt trước làm nền (lượt đầu có bảng vẫn ghi đủ món đã đọc), rồi đè bằng dòng pdp: trong D1.
  try { cu = JSON.parse(await readFile('state/cloud-deploy/pdp-enrich-truoc.json', 'utf8')).items || {}; } catch {}
  const trongD1 = new Map();
  if (coBang) { try { const r = await query(`SELECT key, payload FROM ${BANG} WHERE key >= 'pdp:' AND key < 'pdp;'`, []); for (const x of r.results || []) { const v = JSON.parse(x.payload); cu[x.key.slice(4)] = v; trongD1.set(x.key.slice(4), v?.nguon?.observed_at); } } catch {} }
  const now = Date.now(), at = new Date(now).toISOString(), items = {};
  for (const [k, v] of Object.entries(cu)) if (now - Date.parse(v?.nguon?.observed_at) < TUOI_GIU_GIO * 3600e3) items[k] = v;
  const truoc = tyLe(keDeal, items);

  const stats = {tiki: {doc: 0, ok: 0, chan: false}, cps: {doc: 0, ok: 0, chan: false}, khongNguon: 0};
  const can = ke.filter(it => ['Tiki', 'CellphoneS'].includes(sanChuan(it.platform)))
    .sort((a, b) => (Date.parse(items[a.id]?.nguon?.observed_at) || 0) - (Date.parse(items[b.id]?.nguon?.observed_at) || 0));
  for (const it of can) {
    const san = sanChuan(it.platform), st = san === 'Tiki' ? stats.tiki : stats.cps;
    if (st.chan || st.doc >= (san === 'Tiki' ? maxTiki : maxCps)) continue;
    if (items[it.id] && now - Date.parse(items[it.id].nguon.observed_at) < 20 * 3600e3) continue;
    let url = it.sourceUrl || nguonMua.get(it.id);
    if (!url && it.goPath) { try { const r = await get(it.goPath, {method: 'HEAD'}); url = nguonTuGo(r.headers.get('location')); } catch {} }
    if (!url) { { stats.khongNguon++; (stats.khongNguonMau ??= []).length < 20 && stats.khongNguonMau.push({id: it.id, san, ten: String(it.title || '').slice(0, 80), url: url || null}); } continue; }
    st.doc++;
    try {
      if (san === 'Tiki') {
        const ids = tikiIds(url); if (!ids) { { stats.khongNguon++; (stats.khongNguonMau ??= []).length < 20 && stats.khongNguonMau.push({id: it.id, san, ten: String(it.title || '').slice(0, 80), url: url || null}); } continue; }
        const r = await fetch(`https://api.tiki.vn/product-detail/api/v1/products/${ids.pid}${ids.spid ? '?spid=' + ids.spid : ''}`, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
        if ([403, 429].includes(r.status) || !/json/i.test(r.headers.get('content-type') || '')) { st.chan = r.status || 'trang-chan'; continue; }
        if (r.status === 200) { const f = tikiFields(await r.json(), at); if (f) { items[it.id] = khongTeHon(cu[it.id], {...f, source_url: url}); st.ok++; } }
        await new Promise(x => setTimeout(x, 1200));
      } else {
        const r = await fetch(url, {headers: {'user-agent': UA, accept: 'text/html'}, signal: AbortSignal.timeout(25000)});
        if ([403, 429].includes(r.status)) { st.chan = r.status; continue; }
        if (r.status === 200) { const f = cpsFields(await r.text(), at); if (f) { items[it.id] = khongTeHon(cu[it.id], {...f, source_url: url}); st.ok++; } }
        await new Promise(x => setTimeout(x, 500));
      }
    } catch {}
  }
  const muaTruoc = tyLe(mua, items);
  const tuDeal = napDanhGiaTuDeal(mua, items);
  const sau = tyLe(keDeal, items), muaSau = tyLe(mua, items);
  const out = {schema: 'jayt-pdp-enrich-v1', generatedAt: at, base, stats, ke_deal: keDeal.length, truoc, sau, mua: mua.length, mua_truoc: muaTruoc, mua_sau: muaSau, danh_gia_tu_deal: tuDeal.length, items};
  await mkdir('state/cloud-deploy', {recursive: true});
  await writeFile('state/cloud-deploy/pdp-enrich.json', JSON.stringify({...out, so_mon: Object.keys(items).length}, null, 1));
  console.log('pdp-enrich', JSON.stringify({stats, mon: Object.keys(items).length}));
  for (const s of Object.keys(sau)) console.log(`  ${s}: kệ ${sau[s].ke} | đủ 3 trường ${truoc[s]?.du3 ?? 0} -> ${sau[s].du3} | đủ 2 ${truoc[s]?.du2 ?? 0} -> ${sau[s].du2} | thông số ${sau[s].specs}, sao ${sau[s].rating}, đã bán ${sau[s].sold}`);
  // Tỉ lệ món /mua có đánh giá thật theo sàn (đầu việc B1: >= 80% món khách thấy).
  const pct = (a, b) => b ? Math.round(a * 1000 / b) / 10 : 0;
  console.log('mua-danh-gia ' + JSON.stringify({tu_deal: tuDeal.length, tong: pct(Object.values(muaSau).reduce((s, x) => s + x.rating, 0), mua.length),
    theo_san: Object.fromEntries(Object.entries(muaSau).map(([s, x]) => [s, {mon: x.ke, truoc: muaTruoc[s]?.rating ?? 0, sau: x.rating, pct: pct(x.rating, x.ke)}]))}));
  if (stats.tiki.doc + stats.cps.doc > 0 && stats.tiki.ok + stats.cps.ok === 0 && !Object.keys(items).length) throw Error('đọc nguồn mà 0 món có trường (luật 3: 0 dòng = lỗi)');
  if (process.argv.includes('--write-d1')) {
    if (!coBang) { console.log('d1: CHƯA GHI - bảng ' + BANG + ' chưa có (đề xuất chờ duyệt); kết quả ở artifact pdp-enrich'); return; }
    // 12/12 M2 (TĐH: lịch sử giá cho pdp:<id>): chép trường lịch sử từ deals:<sàn> (publish-live-deals-multi tính từ deal_history), đọc 2 dòng.
    const ls = new Map();
    try { const r = await query(`SELECT payload FROM ${BANG} WHERE key IN ('deals:tiki', 'deals:cellphones')`, []); for (const x of r.results || []) for (const it of JSON.parse(x.payload).items || []) { const o = {}; for (const f of TRUONG_LICH_SU) if (it[f] != null) o[f] = it[f]; if (o.gia_min_30n != null) ls.set(it.id, o); } } catch {}
    let n = 0; const theoSan = {};
    const sanCuaId = new Map(ke.map(it => [it.id, sanChuan(it.platform)]));
    const moiDanhGia = new Set(tuDeal); // món vừa có sao từ datafeed: ghi kể cả khi giờ nguồn không đổi
    for (const [k, v] of Object.entries(items)) {
      const cuLs = JSON.stringify(v.lich_su_gia ?? null);
      if (ls.has(k)) v.lich_su_gia = ls.get(k); else delete v.lich_su_gia;
      if (!moiDanhGia.has(k) && trongD1.get(k) === v?.nguon?.observed_at && cuLs === JSON.stringify(v.lich_su_gia ?? null)) continue; // chỉ ghi dòng mới/đổi
      const payload = JSON.stringify(v);
      if (Buffer.byteLength(payload) >= 1e6) { console.log('d1: bỏ ' + k + ' payload >= 1 MB'); continue; }
      await query(`INSERT INTO ${BANG} (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at`, [KHOA(k), payload, v.nguon.observed_at, 'jayt-data/pdp-enrich ' + v.nguon.source]);
      n++; const s = sanCuaId.get(k) || 'khac'; theoSan[s] = (theoSan[s] || 0) + 1;
    }
    console.log('d1: ghi ' + n + ' dòng ' + BANG + ' ' + JSON.stringify(theoSan));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error('PDP_ENRICH_HONG', e.message); process.exit(1); });
