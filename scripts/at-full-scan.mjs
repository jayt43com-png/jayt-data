import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// 08/12 Chủ tịch: "Tổng cộng bao nhiêu trang mà lấy có 1 trang??? Lấy toàn bộ cho anh mà quét."
// Quét TOÀN BỘ AccessTrade datafeeds theo sàn từ GitHub Actions (chỉ đọc), giữ món giảm >= 30%.
// Shopee/Tiki/CellphoneS quét hết mỗi lượt; Lazada (>1 triệu món, ~5.300 trang) chia SHARDS phần, mỗi giờ một phần.
export const API = 'https://api.accesstrade.vn/v1/datafeeds';
export const LIMIT = 200;
export const DEEP_PCT = 30;
export const LAZADA_SHARDS = 8;

export function pctOf(row) {
 const price = Number(row?.price), sale = Number(row?.discount);
 if (!(price >= 10000 && price <= 1e8 && sale > 0 && sale < price && sale * 10 >= price)) return 0;
 return Math.round((price - sale) / price * 100);
}

export function compact(row, domain) {
 return {domain, product_id: String(row.product_id ?? row.sku ?? ''), name: String(row.name ?? '').slice(0, 200), price_original: Number(row.price),
  price_vnd: Number(row.discount), pct: pctOf(row), image: row.image ?? null, url: row.url ?? null, aff_link: row.aff_link ?? null,
  cate: row.cate ?? null, shop_name: row.shop_name ?? null, update_time: row.update_time ?? null};
}

export function shardRange(totalPages, shard, shards) {
 const size = Math.ceil(totalPages / shards);
 return [shard * size + 1, Math.min(totalPages, (shard + 1) * size)];
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function getPage({domain, page, token, fetchImpl = fetch, pauseMs = 1200}) {
 for (let attempt = 0; attempt < 4; attempt++) {
  const r = await fetchImpl(`${API}?domain=${domain}&limit=${LIMIT}&page=${page}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
  if (r.status === 429 || r.status >= 500) { await sleep(pauseMs * (attempt + 2) * 2); continue; }
  if (!r.ok) throw Error('HTTP_' + r.status);
  const body = await r.json();
  return {rows: Array.isArray(body?.data) ? body.data : [], total: Number(body?.total) || null};
 }
 throw Error('RETRY_EXHAUSTED');
}

export async function scanDomain({domain, token, fromPage = 1, toPage = Infinity, fetchImpl = fetch, pauseMs = 1200, deadline = Infinity}) {
 const deep = new Map(); let rows = 0, pages = 0, total = null, last = fromPage - 1, errors = 0;
 for (let p = fromPage; p <= toPage && Date.now() < deadline; p++) {
  let res;
  try { res = await getPage({domain, page: p, token, fetchImpl, pauseMs}); }
  catch (e) { errors++; if (errors > 5) break; continue; }
  total ??= res.total; pages++; last = p; rows += res.rows.length;
  if (total && toPage === Infinity) toPage = Math.ceil(total / LIMIT);
  for (const row of res.rows) {
   if (pctOf(row) < DEEP_PCT) continue;
   const item = compact(row, domain);
   if (item.product_id && !deep.has(item.product_id)) deep.set(item.product_id, item);
  }
  if (res.rows.length < LIMIT) break;
  await sleep(pauseMs);
 }
 const items = [...deep.values()].sort((a, b) => b.pct - a.pct);
 return {domain, from_page: fromPage, last_page: last, pages, rows, total, errors, deep30: items.length, deep50: items.filter(i => i.pct >= 50).length, items};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const token = process.env.ACCESSTRADE_API_TOKEN;
 if (!token) { console.log('AT_TOKEN_MISSING'); process.exit(1); }
 const domain = process.env.SCAN_DOMAIN;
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
