import {tracker,targets,readQueue,QUEUE} from './at-comparison.mjs';
import {urlCode} from './at-url-coverage.mjs';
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

function explicitOriginalPrice(row) {
 const value = Number(row?.price_original ?? row?.original_price ?? row?.price_before_discount ?? row?.list_price);
 return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function declaredShopeePct(row) {
 const value = Number(row?.discount);
 return Number.isInteger(value) && value > 0 && value < 90 ? value : 0;
}

export function pctOf(row, domain = row?.domain) {
 const price = Number(row?.price), sale = Number(row?.discount);
 if (isPercentFeed(domain)) {
  const original = explicitOriginalPrice(row);
  if (!original || price < 10000 || price > 1e8 || original <= price) return 0;
  const pct = Math.round((original - price) / original * 100);
  return pct >= DEEP_PCT && pct <= 90 ? pct : 0;
 }
 if (!(price >= 10000 && price <= 1e8 && sale > 0 && sale < price && sale * 10 >= price)) return 0;
 return Math.round((price - sale) / price * 100);
}

export function compact(row, domain) {
 const pct = pctOf(row, domain), percentFeed = isPercentFeed(domain);
 const original = percentFeed ? explicitOriginalPrice(row) : Number(row.price);
 return {domain, product_id: String(row.product_id ?? row.sku ?? ''), name: String(row.name ?? '').slice(0, 200),
  price_original: Number.isSafeInteger(original) && original > 0 ? original : null,
  price_vnd: percentFeed ? Number(row.price) : Number(row.discount), pct, declared_pct: percentFeed ? declaredShopeePct(row) : null,
  price_evidence_kind: percentFeed ? (Number.isSafeInteger(original) && original > Number(row.price) ? 'EXPLICIT_PRICE_PAIR' : null) : 'SOURCE_PRICE_PAIR',
  image: row.image ?? null, url: row.url ?? null, aff_link: row.aff_link ?? null,
  shop_type: row.shop_type ?? null, is_mall: row.is_mall === true,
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

export async function scanDomain({domain, compareTargets=new Set(), token, fromPage = 1, toPage = Infinity, fetchImpl = fetch, pauseMs = 1200, deadline = Infinity}) {
 const compare=tracker(compareTargets);
 const identity = new Map(), deep = new Map(), urlCodes = new Map(); let rows = 0, pages = 0, total = null, last = fromPage - 1, errors = 0, streak = 0;
 const missed = [];
 const take = (p, res) => {
  total ??= res.total; pages++; last = Math.max(last, p); rows += res.rows.length;
  const readAt=Date.now();
  for (const row of res.rows) {
   if(compareTargets.size)compare.add(domain,String(row.product_id ?? row.sku ?? "").trim(),row,readAt);
   // Compare even when the seller has not declared a discount. No prices or links in this supplemental index.
   if (pctOf(row, domain) < DEEP_PCT) {
    const id = String(row.product_id ?? row.sku ?? '').trim();
    if (/^[A-Za-z0-9_.:-]{1,80}$/.test(id) && typeof row.name === 'string' && row.name.trim() && !/https?:|@/i.test(row.name)) {
     identity.set(id, row.name.slice(0,200));
     urlCodes.set(id, urlCode(domain, id, row.url));
    }
    continue;
   }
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
  if (total ? p >= Math.ceil(total / LIMIT) : res.rows.length < LIMIT) break;
  await sleep(pauseMs);
 }
 const retried = [];
 for (const p of missed) {
  if (Date.now() >= deadline) break;
  await sleep(pauseMs * 5);
  try { take(p, await getPage({domain, page: p, token, fetchImpl, pauseMs})); retried.push(p); } catch { /* vẫn lỗi: giữ trong missed */ }
 }
 const items = [...deep.values()].sort((a, b) => b.pct - a.pct);
 const identities=[...identity].filter(([id])=>!deep.has(id));
 const identityUrlCodesV1 = identities.map(([id]) => urlCodes.get(id)).join('');
 return {domain, identities, identityUrlCodesV1, ...compare.finish(), from_page: fromPage, last_page: last, pages, rows, total, errors, missed_pages: missed.filter(p => !retried.includes(p)), deep30: items.length, deep50: items.filter(i => i.pct >= 50).length, items};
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

export async function scanCoupons({token, fetchImpl = fetch, pauseMs = 1200, deadline = Infinity, limit = 50, startApi = 0, startPage = 1, maxPages = Infinity}) {
 const byMerchant = {}; let pages = 0, rows = 0, errors = 0;
 const seen = new Set();
 // 09/12: quét nối tiếp nhiều lượt; next = chỗ lượt sau bắt đầu, null = đã hết vòng.
 let next = null;
 for (let a = startApi; a < COUPON_APIS.length && !next; a++) {
  const api = COUPON_APIS[a];
  let apiTotalPages = null;
  for (let p = a === startApi ? startPage : 1; p <= 400; p++) {
   if (Date.now() >= deadline || pages >= maxPages) { next = {api: a, page: p}; break; }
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
   const reportedTotal = Number(body.total);
   if (Number.isSafeInteger(reportedTotal) && reportedTotal >= 0) apiTotalPages = Math.ceil(reportedTotal / limit);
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
   if (apiTotalPages !== null ? p >= apiTotalPages : data.length < limit) break;
   await sleep(pauseMs);
  }
 }
 for (const m of Object.values(byMerchant)) m.items = m.items.sort((a, b) => (b.pct - a.pct) || (b.vnd - a.vnd)).slice(0, 300);
 return {pages, rows, errors, merchants: Object.keys(byMerchant).length, byMerchant, next};
}

// 09/12 Chủ tịch "Chia phần quét AccessTrade theo giờ rồi bật lại": gói miễn phí không đủ quét hết mỗi giờ
// (Lazada 5.279 trang, ~14 trang/phút). Chế độ xoay vòng: mỗi lượt có ngân sách phút cố định, quét nối tiếp từ con trỏ
// lượt trước (state/at-scan/cursor.json trên nhánh at-scan), theo khối BLOCK trang; làn nhanh (Shopee, Tiki, CellphoneS, mã)
// lấy 58% thời gian, làn Lazada phần còn lại. Khối bị cắt giữa chừng thì lượt sau quét lại từ đầu khối (không mất món). Mỗi khối ghi một tệp <domain>-b<k>.json nên khối cũ được thay đúng chỗ, phủ đủ vòng.
export const BLOCK = 20;
export const FAST = ['shopee.vn', 'tiki.vn', 'cellphones.com.vn', 'coupons'];
export function newCursor() { return {fast: {i: 0, page: 1, api: 0}, laz: {page: 1}, rounds: {fast: 0, laz: 0}}; }
export function stepCursor(cur, lane, {domain, nextPage, done}) {
 const c = structuredClone(cur ?? newCursor());
 if (lane === 'laz') { if (done) { c.laz.page = 1; c.rounds.laz++; } else c.laz.page = nextPage; return c; }
 if (done) { c.fast.i = (c.fast.i + 1) % FAST.length; c.fast.page = 1; c.fast.api = 0; if (c.fast.i === 0) c.rounds.fast++; }
 else if (domain === 'coupons') { c.fast.api = nextPage.api; c.fast.page = nextPage.page; }
 else c.fast.page = nextPage;
 return c;
}

export const REFRESH_FIRST = ['cellphones.com.vn', 'shopee.vn'];
export const REFRESH_HOURS = 4, REFRESH_MAX_BLOCKS = 4;
// Trả {blocks, ageHours} khi tệp khối của domain cũ hơn REFRESH_HOURS (hoặc chưa có), null khi còn tươi.
export async function staleBlocks({dir, domain, now = Date.now()}) {
 const {readdir, readFile} = await import('node:fs/promises');
 let files = [];
 try { files = (await readdir(dir)).filter(f => f.startsWith(`${domain}-b`) && f.endsWith('.json')); } catch {}
 if (!files.length) return {blocks: 2, ageHours: Infinity};
 let oldest = Infinity, totalPages = 0;
 for (const f of files) {
  try { const j = JSON.parse(await readFile(`${dir}/${f}`, 'utf8')); oldest = Math.min(oldest, Date.parse(j.at) || 0); totalPages = Math.max(totalPages, Number(j.total_pages) || 0); } catch { oldest = 0; }
 }
 const ageHours = (now - oldest) / 3600000;
 if (ageHours < REFRESH_HOURS) return null;
 return {blocks: Math.max(files.length, Math.ceil(totalPages / BLOCK) || 1), ageHours};
}
async function rotate({token, minutes, dir = 'state/at-scan'}) {
 const {readFile} = await import('node:fs/promises');
 await mkdir(dir, {recursive: true});
 const compareTargets=targets(readQueue(dir+"/"+QUEUE));
 let cur; try { cur = JSON.parse(await readFile(`${dir}/cursor.json`, 'utf8')); } catch { cur = newCursor(); }
 const t0 = Date.now(), fastEnd = t0 + minutes * 60000 * 0.58, end = t0 + minutes * 60000;
 const log = [];
 const save = async (name, body) => writeFile(`${dir}/${name}`, JSON.stringify({at: new Date().toISOString(), ...body}) + '\n');
 // 11/12 M1 (gốc lượt vòng 48726565959 mất 104 deal CellphoneS): Tiki giữ làn nhanh > 10 giờ nên tệp CellphoneS quá hạn
 // max_age 10 giờ của at-deep-deals → 0 món. Sàn nhỏ (≤ REFRESH_MAX_BLOCKS khối) cũ quá REFRESH_HOURS thì quét lại trọn trước khi xoay.
 for (const domain of REFRESH_FIRST) {
  const stale = await staleBlocks({dir, domain, now: t0});
  if (!stale || stale.blocks > REFRESH_MAX_BLOCKS) continue;
  for (let k = 0; k < stale.blocks && Date.now() < fastEnd - 20000; k++) {
   const r = await scanDomain({domain, compareTargets, token, fromPage: k * BLOCK + 1, toPage: (k + 1) * BLOCK, deadline: fastEnd});
   if (!r.pages) break;
   const totalPages = r.total ? Math.ceil(r.total / LIMIT) : null;
   await save(`${domain}-b${k}.json`, {schema: 'jayt-at-scan-v1', block: k, total_pages: totalPages, ...r});
   log.push(`lam-moi ${domain} b${k} tr${r.from_page}-${r.last_page}/${totalPages ?? '?'} sau30=${r.deep30}`);
   if (totalPages !== null && r.last_page >= totalPages) break;
  }
 }
 for (const lane of ['fast', 'laz']) {
  const laneEnd = lane === 'fast' ? fastEnd : end;
  while (Date.now() < laneEnd - 20000) {
   const domain = lane === 'laz' ? 'lazada.vn' : FAST[cur.fast.i];
   if (domain === 'coupons') {
    const {api, page} = cur.fast; const k = api * 100 + Math.floor((page - 1) / BLOCK);
    const res = await scanCoupons({token, deadline: laneEnd, startApi: api, startPage: page, maxPages: BLOCK});
    await save(`coupons-b${k}.json`, {schema: 'jayt-at-coupons-v1', from: {api, page}, ...res});
    log.push(`coupons b${k} ${res.pages}tr`);
    const cut = res.next && res.pages < BLOCK && (res.next.page - 1) % BLOCK !== 0;
    cur = stepCursor(cur, 'fast', {domain, nextPage: cut ? {api, page: (Math.floor((page - 1) / BLOCK)) * BLOCK + 1} : res.next, done: !res.next});
    if (!res.pages) break;
    continue;
   }
   const from = lane === 'laz' ? cur.laz.page : cur.fast.page, k = Math.floor((from - 1) / BLOCK);
   const to = (k + 1) * BLOCK;
   const r = await scanDomain({domain, compareTargets, token, fromPage: from, toPage: to, deadline: laneEnd});
   const totalPages = r.total ? Math.ceil(r.total / LIMIT) : null;
   const done = r.pages > 0 && totalPages !== null && r.last_page >= totalPages;
   await save(`${domain}-b${k}.json`, {schema: 'jayt-at-scan-v1', block: k, total_pages: totalPages, ...r});
   log.push(`${domain} b${k} tr${r.from_page}-${r.last_page}/${totalPages ?? '?'} sau30=${r.deep30}`);
   const cut = !done && r.last_page < to && r.pages > 0;
   cur = stepCursor(cur, lane, {domain, nextPage: cut ? k * BLOCK + 1 : r.last_page + 1, done});
   if (cut) break;
   if (!r.pages) break;
  }
 }
 cur.at = new Date().toISOString();
 await writeFile(`${dir}/cursor.json`, JSON.stringify(cur) + '\n');
 console.log('ROTATE', JSON.stringify({minutes, cursor: cur, log}));
 return log.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const token = process.env.ACCESSTRADE_API_TOKEN;
 if (!token) { console.log('AT_TOKEN_MISSING'); process.exit(1); }
 if (process.env.SCAN_MODE === 'rotate') { process.exit((await rotate({token, minutes: Number(process.env.SCAN_MINUTES || 6)})) > 0 ? 0 : 1); }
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
