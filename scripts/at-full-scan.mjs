import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// 08/12 Chủ tịch: "Tổng cộng bao nhiêu trang mà lấy có 1 trang??? Lấy toàn bộ cho anh mà quét."
// Quét TOÀN BỘ AccessTrade datafeeds theo sàn từ GitHub Actions (chỉ đọc), giữ món giảm >= 30%.
// Shopee/Tiki/CellphoneS quét hết mỗi lượt; Lazada (>1 triệu món, ~5.300 trang) chia SHARDS phần, mỗi giờ một phần.
export const API = 'https://api.accesstrade.vn/v1/datafeeds';
export const LIMIT = 200;
export const DEEP_PCT = 30;
export const LAZADA_SHARDS = 8;

// 08/12: datafeed Shopee của AT khác các sàn khác: price = giá đang bán, discount = % sàn khai giảm
// (đối chiếu 306 món trùng lịch sử giá Shopee: 304 khớp price = giá đang bán). Đọc discount như giá làm mất ~1.400 deal >= 30%.
const isPercentFeed = domain => domain === 'shopee.vn';

export function pctOf(row, domain = row?.domain) {
 const price = Number(row?.price), sale = Number(row?.discount);
 if (isPercentFeed(domain)) return price >= 10000 && price <= 1e8 && Number.isInteger(sale) && sale > 0 && sale < 90 ? sale : 0;
 if (!(price >= 10000 && price <= 1e8 && sale > 0 && sale < price && sale * 10 >= price)) return 0;
 return Math.round((price - sale) / price * 100);
}

export function compact(row, domain) {
 const pct = pctOf(row, domain), percentFeed = isPercentFeed(domain);
 return {domain, product_id: String(row.product_id ?? row.sku ?? ''), name: String(row.name ?? '').slice(0, 200),
  // Giá gốc tính ngược từ % sàn khai, làm tròn nghìn (sàn làm tròn % nên số lẻ kiểu 620.690đ không có thật).
  price_original: percentFeed && pct ? Math.round(Number(row.price) * 100 / (100 - pct) / 1000) * 1000 : Number(row.price),
  price_vnd: percentFeed ? Number(row.price) : Number(row.discount), pct, image: row.image ?? null, url: row.url ?? null, aff_link: row.aff_link ?? null,
  cate: row.cate ?? null, shop_name: row.shop_name ?? null, update_time: row.update_time ?? null};
}

export function shardRange(totalPages, shard, shards) {
 const size = Math.ceil(totalPages / shards);
 return [shard * size + 1, Math.min(totalPages, (shard + 1) * size)];
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Giá trị NaN/Infinity trần (không trong chuỗi) -> null; chuỗi có chữ NaN giữ nguyên.
export function parseAtJson(text) {
 return JSON.parse(String(text).replace(/("(?:[^"\\]|\\.)*")|-?\b(?:NaN|Infinity)\b/g, (m, str) => str ?? 'null'));
}

export async function getPage({domain, page, token, fetchImpl = fetch, pauseMs = 1200}) {
 // 08/12: 4 lần thử với chờ ngắn làm quét Shopee dừng ở trang 24/63 (6 lỗi 429); nay 8 lần, chờ 429 tăng dần tới ~2 phút.
 for (let attempt = 0; attempt < 8; attempt++) {
  let r;
  try { r = await fetchImpl(`${API}?domain=${domain}&limit=${LIMIT}&page=${page}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)}); }
  catch { await sleep(pauseMs * (attempt + 2) * 2); continue; }
  if (r.status === 429) { await sleep(Math.min(120000, pauseMs * 8 * (attempt + 1) ** 2)); continue; }
  if (r.status >= 500) { await sleep(pauseMs * (attempt + 2) * 2); continue; }
  if (!r.ok) throw Error('HTTP_' + r.status);
  // 08/12: AT trả JSON hỏng `"desc": NaN` ở 10/63 trang Shopee (11,14,21,...) -> lỗi parse mỗi lượt, mất ~2.000 món.
  const body = typeof r.text === 'function' ? parseAtJson(await r.text()) : await r.json();
  return {rows: Array.isArray(body?.data) ? body.data : [], total: Number(body?.total) || null};
 }
 throw Error('RETRY_EXHAUSTED');
}

export async function scanDomain({domain, token, fromPage = 1, toPage = Infinity, fetchImpl = fetch, pauseMs = 1200, deadline = Infinity}) {
 const deep = new Map(); let rows = 0, pages = 0, total = null, last = fromPage - 1, errors = 0, streak = 0;
 const missed = [];
 const take = (p, res) => {
  total ??= res.total; pages++; last = Math.max(last, p); rows += res.rows.length;
  for (const row of res.rows) {
   if (pctOf(row, domain) < DEEP_PCT) continue;
   const item = compact(row, domain);
   if (item.product_id && !deep.has(item.product_id)) deep.set(item.product_id, item);
  }
 };
 for (let p = fromPage; p <= toPage && Date.now() < deadline; p++) {
  let res;
  // Trang lỗi không bỏ: ghi lại để quét bù cuối lượt; chỉ dừng khi 6 trang liền lỗi.
  try { res = await getPage({domain, page: p, token, fetchImpl, pauseMs}); streak = 0; }
  catch (e) { errors++; missed.push(p); if (++streak > 5) break; continue; }
  take(p, res);
  if (total && toPage === Infinity) toPage = Math.ceil(total / LIMIT);
  if (res.rows.length < LIMIT) break;
  await sleep(pauseMs);
 }
 const retried = [];
 for (const p of missed) {
  if (Date.now() >= deadline) break;
  await sleep(pauseMs * 5);
  try { take(p, await getPage({domain, page: p, token, fetchImpl, pauseMs})); retried.push(p); } catch { /* vẫn lỗi: giữ trong missed */ }
 }
 const items = [...deep.values()].sort((a, b) => b.pct - a.pct);
 return {domain, from_page: fromPage, last_page: last, pages, rows, total, errors, missed_pages: missed.filter(p => !retried.includes(p)), deep30: items.length, deep50: items.filter(i => i.pct >= 50).length, items};
}

// 08/12 Chủ tịch "Còn mã giảm giá sao em, đã ngon như deal chưa?": các job mã cũng chỉ lấy limit=50&page=1.
// Quét HẾT trang /v1/offers_informations/coupon và /v1/offers_informations, gom theo merchant, đánh dấu mã sâu
// (giảm >= 30% hoặc >= 50.000đ) và mã có code để chép.
export const COUPON_APIS = ['https://api.accesstrade.vn/v1/offers_informations/coupon', 'https://api.accesstrade.vn/v1/offers_informations'];

export function couponValue(row) {
 const text = [row?.name, row?.content, row?.title, row?.discount_text].filter(Boolean).join(' ');
 const pct = Math.max(0, ...[...text.matchAll(/(\d{1,2})\s*%/g)].map(m => Number(m[1])), Number(row?.discount_percentage ?? row?.percentage ?? 0) || 0);
 const amounts = [...text.matchAll(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|K|đ|₫|VNĐ|vnđ|000)/g)].map(m => {
  const n = Number(m[1].replace(/[.,]/g, '')); return /k/i.test(m[2]) ? n * 1000 : m[2] === '000' ? n * 1000 : n;
 }).filter(n => n >= 1000 && n <= 5e7);
 const vnd = Math.max(0, Number(row?.discount_value ?? row?.discount ?? 0) || 0, ...amounts.slice(0, 1));
 return {pct: pct < 100 ? pct : 0, vnd};
}

export async function scanCoupons({token, fetchImpl = fetch, pauseMs = 1200, deadline = Infinity, limit = 50}) {
 const byMerchant = {}; let pages = 0, rows = 0, errors = 0;
 const seen = new Set();
 for (const api of COUPON_APIS) {
  for (let p = 1; p <= 400 && Date.now() < deadline; p++) {
   let body = null;
   for (let attempt = 0; attempt < 4 && !body; attempt++) {
    const r = await fetchImpl(`${api}?limit=${limit}&page=${p}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)}).catch(() => null);
    if (!r || r.status === 429 || r.status >= 500) { await sleep(pauseMs * (attempt + 2) * 2); continue; }
    if (!r.ok) break;
    body = await r.json().catch(() => null);
   }
   const data = Array.isArray(body?.data) ? body.data : [];
   if (!body) { errors++; if (errors > 5) break; continue; }
   pages++; rows += data.length;
   for (const row of data) {
    const id = String(row.id ?? row.coupon_id ?? '') + '|' + (row.coupons?.[0]?.coupon_code ?? row.code ?? row.coupon_code ?? '');
    if (seen.has(id)) continue; seen.add(id);
    const merchant = String(row.merchant ?? row.domain ?? row.campaign ?? 'khac').toLowerCase();
    const m = byMerchant[merchant] ??= {n: 0, deep: 0, with_code: 0, items: []};
    const v = couponValue(row), code = row.coupons?.[0]?.coupon_code ?? row.code ?? row.coupon_code ?? null;
    const deep = v.pct >= 30 || v.vnd >= 50000;
    m.n++; if (deep) m.deep++; if (code) m.with_code++;
    if (deep || code) m.items.push({id: row.id ?? null, name: String(row.name ?? row.title ?? '').slice(0, 200), code, pct: v.pct, vnd: v.vnd,
     start: row.start_time ?? row.start_date ?? null, end: row.end_time ?? row.end_date ?? null, link: row.link ?? row.aff_link ?? null, merchant});
   }
   if (data.length < limit) break;
   await sleep(pauseMs);
  }
 }
 for (const m of Object.values(byMerchant)) m.items = m.items.sort((a, b) => (b.pct - a.pct) || (b.vnd - a.vnd)).slice(0, 300);
 return {pages, rows, errors, merchants: Object.keys(byMerchant).length, byMerchant};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const token = process.env.ACCESSTRADE_API_TOKEN;
 if (!token) { console.log('AT_TOKEN_MISSING'); process.exit(1); }
 const domain = process.env.SCAN_DOMAIN;
 if (domain === 'coupons') {
  const res = await scanCoupons({token, deadline: Date.now() + Number(process.env.SCAN_MINUTES || 50) * 60000});
  await mkdir('state/at-scan', {recursive: true});
  await writeFile('state/at-scan/coupons.json', JSON.stringify({schema: 'jayt-at-coupons-v1', at: new Date().toISOString(), ...res}) + '\n');
  const top = Object.entries(res.byMerchant).sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([k, v]) => `${k}:${v.n}/${v.deep}/${v.with_code}`).join(' ');
  console.log('SCAN coupons', JSON.stringify({pages: res.pages, rows: res.rows, merchants: res.merchants, errors: res.errors}), 'merchant:n/sau/co_ma', top);
  process.exit(res.pages > 0 ? 0 : 1);
 }
 const deadline = Date.now() + Number(process.env.SCAN_MINUTES || 50) * 60000;
 let from = 1, to = Infinity, tag = domain;
 if (domain === 'lazada.vn') {
  const first = await getPage({domain, page: 1, token});
  const totalPages = Math.ceil((first.total || 0) / LIMIT);
  const shard = Number(process.env.SCAN_SHARD ?? (new Date().getUTCHours() % LAZADA_SHARDS));
  [from, to] = shardRange(totalPages, shard, LAZADA_SHARDS);
  tag = `lazada.vn-${shard}`;
 }
 const result = await scanDomain({domain, token, fromPage: from, toPage: to, deadline});
 await mkdir('state/at-scan', {recursive: true});
 await writeFile(`state/at-scan/${tag}.json`, JSON.stringify({schema: 'jayt-at-scan-v1', at: new Date().toISOString(), ...result}) + '\n');
 console.log('SCAN', tag, JSON.stringify({pages: result.pages, from: result.from_page, last: result.last_page, rows: result.rows, total: result.total, deep30: result.deep30, deep50: result.deep50, errors: result.errors}));
 process.exitCode = result.pages > 0 ? 0 : 1;
}
