import {mkdir, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

export const TIKI_CATEGORIES_API = 'https://tiki.vn/api/v2/categories?include=children&parent_id=2';
export const TIKI_PRODUCTS_API = 'https://tiki.vn/api/v2/products';
export const TIKI_LIMIT = 40;
export const TIKI_MIN_DEEP_PCT = 30;
export const TIKI_MAX_DEEP_PCT = 90;
export const TIKI_TARGET_MIN = 100;
export const TIKI_PAUSE_MS = 2000;
export const TIKI_AFFILIATE_BASE = 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268';
export const TIKI_OUT_FILE = 'state/at-scan/tiki-public.json';
const UA = 'JayT-data-job (+https://jayt43.com)';

const positiveInt = value => {
 const n = typeof value === 'string' && value.trim() ? Number(value) : value;
 return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function safeText(value) {
 return typeof value === 'string' ? value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

function listingUrl(row) {
 const raw = typeof row?.url_path === 'string' ? row.url_path : '';
 if (!raw || /[\r\n\t<>]/.test(raw)) return null;
 try {
  const url = new URL(raw.startsWith('/') ? raw : '/' + raw, 'https://tiki.vn');
  const id = positiveInt(row.id);
  if (url.protocol !== 'https:' || url.hostname !== 'tiki.vn' || url.username || url.password || !id ||
      url.pathname.match(/-p([1-9]\d*)\.html$/)?.[1] !== String(id)) return null;
  return url;
 } catch { return null; }
}

export function normalizeTikiListing(row, {observedAt, category = null} = {}) {
 const reject = reason => ({held: reason});
 if (!row || typeof row !== 'object' || Array.isArray(row)) return reject('ROW_INVALID');
 const productId = positiveInt(row.id), title = safeText(row.name);
 if (!productId) return reject('PRODUCT_ID_INVALID');
 if (!title || /[<>]/.test(title)) return reject('TITLE_INVALID');
 const price = positiveInt(row.price), listPrice = positiveInt(row.list_price) ?? positiveInt(row.original_price);
 if (!price || !listPrice) return reject('PRICE_MISSING');
 if (price >= listPrice) return reject('NO_REAL_DISCOUNT');
 const exactPct = (listPrice - price) * 100 / listPrice;
 if (exactPct < TIKI_MIN_DEEP_PCT) return reject('DISCOUNT_BELOW_THRESHOLD');
 if (exactPct > TIKI_MAX_DEEP_PCT) return reject('DISCOUNT_ABOVE_THRESHOLD');
 if (row.availability !== true && row.availability !== 1) return reject('AVAILABILITY_UNCONFIRMED');
 if (typeof row.inventory_status === 'string' && /^(?:out_of_stock|sold_out|unavailable)$/i.test(row.inventory_status.trim())) return reject('OUT_OF_STOCK');
 const url = listingUrl(row);
 if (!url) return reject('PRODUCT_URL_INVALID');
 if (row.seller_product_id != null) {
  const spid = positiveInt(row.seller_product_id);
  if (!spid) return reject('SELLER_PRODUCT_ID_INVALID');
  url.searchParams.set('spid', String(spid));
 }
 const image = typeof row.thumbnail_url === 'string' ? row.thumbnail_url : typeof row.image_url === 'string' ? row.image_url : '';
 let imageUrl;
 try { imageUrl = new URL(image); } catch { return reject('IMAGE_INVALID'); }
 if (imageUrl.protocol !== 'https:' || !/(?:^|\.)tikicdn\.com$/i.test(imageUrl.hostname)) return reject('IMAGE_INVALID');
 const observedMs = Date.parse(observedAt);
 if (!Number.isFinite(observedMs)) return reject('OBSERVED_AT_INVALID');
 const destination = url.href;
 const affiliate = new URL(TIKI_AFFILIATE_BASE);
 affiliate.searchParams.set('url', destination);
 const percent = Math.floor(exactPct);
 return {record: {
  domain: 'tiki.vn', product_id: String(productId), name: title, cate: safeText(category) || null,
  price: listPrice, discount: price, price_original: listPrice, price_vnd: price, sale_pct_declared: percent,
  image: imageUrl.href, url: destination, aff_link: affiliate.href,
  availability: row.availability, in_stock: true, update_time: new Date(observedMs).toISOString(),
  observed_at: new Date(observedMs).toISOString(),
  source: {provider: 'TIKI_PUBLIC_CATEGORY_API', source_url: TIKI_PRODUCTS_API, observed_at: new Date(observedMs).toISOString()}
 }};
}

async function readJson(url, {fetchImpl, wait, pauseMs}) {
 const response = await fetchImpl(url, {headers: {accept: 'application/json', 'user-agent': UA}, signal: AbortSignal.timeout(20000)});
 const type = response.headers?.get?.('content-type') ?? '';
 if ([403, 429].includes(response.status) || /text\/html/i.test(type)) throw Error(`TIKI_PUBLIC_BLOCKED_${response.status}`);
 if (response.status !== 200) throw Error(`TIKI_PUBLIC_HTTP_${response.status}`);
 let body;
 try { body = await response.json(); } catch { throw Error('TIKI_PUBLIC_BAD_JSON'); }
 if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('TIKI_PUBLIC_PAYLOAD_INVALID');
 await wait(pauseMs);
 return body;
}

function pageCount(body) {
 const paging = body?.paging;
 const rawLast = Number(paging?.last_page ?? paging?.lastPage);
 if (Number.isSafeInteger(rawLast) && rawLast >= 0) return rawLast;
 const totalRaw = Number(paging?.total ?? body?.total);
 const total = Number.isSafeInteger(totalRaw) && totalRaw >= 0 ? totalRaw : null;
 const perPage = positiveInt(paging?.per_page ?? body?.per_page) ?? TIKI_LIMIT;
 return total !== null ? Math.ceil(total / perPage) : null;
}

export async function scanTikiPublicDeals({fetchImpl = globalThis.fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
 pauseMs = TIKI_PAUSE_MS, now = Date.now(), clock = Date.now, categories = null, limit = TIKI_LIMIT} = {}) {
 if (typeof fetchImpl !== 'function' || typeof wait !== 'function' || typeof clock !== 'function' || !Number.isFinite(now) ||
     !Number.isSafeInteger(pauseMs) || pauseMs < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > TIKI_LIMIT) {
  throw Error('TIKI_PUBLIC_ARGUMENT_INVALID');
 }
 const root = await readJson(TIKI_CATEGORIES_API, {fetchImpl, wait, pauseMs});
 const categoryRows = categories ?? root.data;
 if (!Array.isArray(categoryRows)) throw Error('TIKI_PUBLIC_CATEGORIES_INVALID');
 const selected = categoryRows.filter(row => positiveInt(row?.id) && safeText(row?.url_key) &&
  (row.product_count == null || positiveInt(row.product_count)));
 if (!selected.length) throw Error('TIKI_PUBLIC_CATEGORIES_EMPTY');

 const bestById = new Map(), held = {}, categoryStats = [];
 let pages = 0, rows = 0, expectedPages = 0;
 const bump = key => { held[key] = (held[key] ?? 0) + 1; };
 for (const category of selected) {
  const id = positiveInt(category.id), key = safeText(category.url_key);
  let lastPage = null, categoryRowsRead = 0;
  for (let page = 1; lastPage === null || page <= lastPage; page++) {
   const url = new URL(TIKI_PRODUCTS_API);
   url.searchParams.set('limit', String(limit));
   url.searchParams.set('page', String(page));
   url.searchParams.set('category', String(id));
   url.searchParams.set('sort', 'top_seller');
   url.searchParams.set('urlKey', key);
   const body = await readJson(url, {fetchImpl, wait, pauseMs});
   if (!Array.isArray(body.data)) throw Error('TIKI_PUBLIC_PRODUCTS_INVALID');
   const reportedLastPage = pageCount(body);
   if (reportedLastPage === null || (lastPage !== null && reportedLastPage !== lastPage)) throw Error('TIKI_PUBLIC_PAGINATION_INVALID');
   lastPage = reportedLastPage;
   expectedPages += page === 1 ? Math.max(1, lastPage) : 0;
   if (Number(body.paging?.current_page) && Number(body.paging.current_page) !== page) throw Error('TIKI_PUBLIC_PAGE_MISMATCH');
   pages++;
   rows += body.data.length;
   categoryRowsRead += body.data.length;
   const observedAt = new Date(clock()).toISOString();
   for (const raw of body.data) {
    const result = normalizeTikiListing(raw, {observedAt, category: category.name});
    if (result.held) { bump(result.held); continue; }
    const previous = bestById.get(result.record.product_id);
    if (!previous || result.record.sale_pct_declared > previous.sale_pct_declared ||
        result.record.sale_pct_declared === previous.sale_pct_declared && result.record.price_vnd < previous.price_vnd) {
     bestById.set(result.record.product_id, result.record);
    }
   }
  }
  categoryStats.push({id, key, pages: lastPage, rows: categoryRowsRead, total: Number(category.product_count) || null});
 }

 const records = [...bestById.values()].sort((a, b) => b.sale_pct_declared - a.sale_pct_declared || a.price_vnd - b.price_vnd || a.product_id.localeCompare(b.product_id));
 const generatedAt = new Date(clock()).toISOString();
 return {schema: 'jayt-at-scan-v1', job: 'tiki-public-deals', domain: 'tiki.vn', at: generatedAt,
  from_page: 1, last_page: pages, pages, pages_expected: expectedPages, rows, total: rows,
  deep30: records.length, deep50: records.filter(row => row.sale_pct_declared >= 50).length,
  target_min: TIKI_TARGET_MIN, target_min_met: records.length >= TIKI_TARGET_MIN,
  clickable_links: records.filter(row => /^https:\/\/go\.isclix\.com\/deep_link\//.test(row.aff_link)).length,
  categories: categoryStats, held, items: records};
}

export async function runTikiPublicDealsJob({outFile = TIKI_OUT_FILE, dryRun = false, ...options} = {}) {
 const result = await scanTikiPublicDeals(options);
 if (result.pages !== result.pages_expected) throw Error('TIKI_PUBLIC_PAGES_INCOMPLETE');
 if (!dryRun && result.items.length > 0) {
  const temp = `${outFile}.tmp`;
  await mkdir(dirname(outFile), {recursive: true});
  await writeFile(temp, JSON.stringify(result, null, 1) + '\n', 'utf8');
  await rename(temp, outFile);
 }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runTikiPublicDealsJob();
  console.log('TIKI_PUBLIC_DEALS ' + JSON.stringify({at: result.at, categories: result.categories.length, pages: `${result.pages}/${result.pages_expected}`,
   rows: result.rows, deep30: result.deep30, deep50: result.deep50, clickable_links: result.clickable_links,
   target_min_met: result.target_min_met, held: result.held}));
  if (result.items.length === 0) process.exitCode = 2;
 } catch (error) {
  console.error('TIKI_PUBLIC_DEALS_FAILED ' + (error instanceof Error ? error.message : 'UNKNOWN'));
  process.exitCode = 2;
 }
}
