import {savePriceSnapshot} from './fuse.js';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';

export const TIKI_BATCH_SIZE = 3;
export const PRICE_TTL_MS = 12 * 3600000;
// Source-layer fuse, independent of rotating page density and first-run floors.
export function tikiSourceOutput(count, {failed = false, median = 282} = {}) {
 const valid = Number.isSafeInteger(count) && count >= 0;
 const validMedian = Number.isSafeInteger(median) && median > 0;
 return {layer: 'nguon-hang', status: !failed && valid && count > 0 && validMedian && count * 2 >= median ? 'PASS' : 'HELD',
  median_records: validMedian ? median : null, minimum_records: validMedian ? Math.ceil(median / 2) : null,
  observed_records: valid ? count : null};
}
const MAX_BYTES = 256 * 1024;
const iso = now => new Date(now()).toISOString();
const positive = value => Number.isSafeInteger(value) && value > 0;
const identifier = value => /^(?:[1-9]\d{0,19})$/.test(String(value ?? ''));

function requireSource(condition, code) {
 if (!condition) throw Error(code);
}

function identity(row) {
 const b = JSON.parse(row.baseline);
 requireSource(identifier(row.product_id) && identifier(row.spid), 'PRODUCT_CONFIG_INVALID');
 requireSource(b.id === 'tiki:' + row.product_id && b.seller?.seller_product_id === row.spid, 'PRODUCT_CONFIG_INVALID');
 requireSource(identifier(b.seller.id) && b.seller.name && b.seller.sku && b.title && b.image?.source_url, 'PRODUCT_CONFIG_INVALID');
 const source = new URL(b.source_url);
 const route = new URL(b.affiliate_url);
 const api = new URL(b.product_api);
 requireSource(source.origin === 'https://tiki.vn' && !source.username && !source.password, 'PRODUCT_CONFIG_INVALID');
 requireSource(route.origin === 'https://go.isclix.com' && !route.username && !route.password && route.pathname === '/deep_link/7056405346456083290/4348614231480407268' && route.searchParams.get('url') === b.source_url, 'PRODUCT_CONFIG_INVALID');
 requireSource(api.href === 'https://tiki.vn/api/v2/products/' + row.product_id + '?spid=' + row.spid, 'PRODUCT_CONFIG_INVALID');
 return b;
}

// Same product, seller, SKU, title, image and optional variant as the supplied
// collector. No coercion of source prices and no inferred original price.
export function deriveTikiPrice(base, product) {
 requireSource(String(product?.id) === base.id.slice(5), 'PRODUCT_ID_MISMATCH');
 const seller = product.current_seller;
 requireSource(seller && String(seller.product_id) === base.seller.seller_product_id && String(seller.id) === String(base.seller.id) && seller.name === base.seller.name && seller.sku === base.seller.sku, 'SELLER_MISMATCH');
 requireSource(product.name === base.title, 'TITLE_MISMATCH');
 const variant = product.configurable_products?.find(x => String(x.id) === base.seller.seller_product_id);
 const media = [...(product.images || []).flatMap(x => [x.base_url, x.large_url]), ...(variant?.images || []).flatMap(x => [x.base_url, x.large_url])];
 requireSource(media.includes(base.image.source_url), 'IMAGE_MISMATCH');
 if (base.selected_variant) requireSource(variant && variant.price === product.price && [variant.option1, variant.option2].filter(Boolean).join(' · ') === base.selected_variant, 'VARIANT_MISMATCH');
 requireSource(product.inventory_status === 'available' && Number.isFinite(product.stock_item?.qty) && product.stock_item.qty > 0, 'OUT_OF_STOCK');
 requireSource(positive(product.price), 'PRICE_MISSING_OR_INVALID');
 requireSource(seller.price === product.price, 'SELLER_PRICE_MISMATCH');
 requireSource(positive(product.original_price) && product.original_price >= product.price, 'LISTING_PRICE_MISSING_OR_INVALID');
 requireSource(Number.isFinite(product.rating_average) && product.rating_average >= 0 && product.rating_average <= 5 && Number.isSafeInteger(product.review_count) && product.review_count >= 0, 'PRODUCT_EVIDENCE_INVALID');
 const sold = product.quantity_sold?.value ?? null;
 requireSource(sold === null || Number.isSafeInteger(sold) && sold >= 0, 'PRODUCT_EVIDENCE_INVALID');
 return {price_vnd:product.price, listing_price_vnd:product.original_price, seller:JSON.stringify(seller)};
}

async function readBody(response, signal) {
 requireSource(Number(response.headers.get('content-length')) <= MAX_BYTES, 'PRODUCT_TOO_LARGE');
 const reader = response.body?.getReader();
 requireSource(reader, 'PRODUCT_BODY_MISSING');
 const abort = () => { void reader.cancel().catch(() => {}); };
 signal.addEventListener('abort', abort, {once:true});
 const decoder = new TextDecoder('utf-8', {fatal:true});
 let size = 0, text = '';
 try {
  while (true) {
   const {value, done} = await reader.read();
   signal.throwIfAborted();
   if (done) break;
   size += value.byteLength;
   requireSource(size <= MAX_BYTES, 'PRODUCT_TOO_LARGE');
   text += decoder.decode(value, {stream:true});
  }
  return text + decoder.decode();
 } finally {
  signal.removeEventListener('abort', abort);
  await reader.cancel().catch(() => {});
  reader.releaseLock();
 }
}

export async function collectTikiPrice(row, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now} = {}) {
 const candidate = {product_id:row.product_id, spid:row.spid, baseline:row.baseline, requested_at:iso(now), received_at:null, observed_at:null, source_url:null, source_date:null, source_age_seconds:null, expires_at:null, seller:null, price_vnd:null, listing_price_vnd:null, reason:null};
 let response;
 const controller = new AbortController();
 let rejectTimeout;
 const timeout = new Promise((_resolve, reject) => { rejectTimeout = reject; });
 const timer = setTimeout(() => { controller.abort(); rejectTimeout(Error('PRODUCT_TIMEOUT')); }, 10000);
 try {
  const base = identity(row);
  candidate.source_url = base.product_api;
  candidate.seller = JSON.stringify(base.seller);
  const work = async () => {
   response = await fetchImpl(base.product_api, {method:'GET', headers:{Accept:'application/json'}, redirect:'manual', cache:'no-store', signal:controller.signal});
   if (controller.signal.aborted) {
    await response.body?.cancel().catch(() => {});
    controller.signal.throwIfAborted();
   }
   candidate.received_at = iso(now);
   requireSource(response.status === 200, 'PRODUCT_HTTP');
   requireSource(/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || ''), 'PRODUCT_CONTENT_TYPE');
   const text = await readBody(response, controller.signal);
   candidate.observed_at = iso(now);
   const sourceDate = Date.parse(response.headers.get('date'));
   const rawAge = response.headers.get('age');
   const age = rawAge === null ? 0 : /^\d+$/.test(rawAge) ? Number(rawAge) : NaN;
   requireSource(Number.isFinite(sourceDate) && Number.isSafeInteger(age) && age >= 0, 'SOURCE_CLOCK_MISSING_OR_INVALID');
   candidate.source_date = new Date(sourceDate).toISOString();
   candidate.source_age_seconds = age;
   const received = Date.parse(candidate.received_at), observed = Date.parse(candidate.observed_at);
   const sourceAt = Math.min(sourceDate, received - age * 1000);
   requireSource(received >= Date.parse(candidate.requested_at) && observed >= received && sourceDate <= received + 300000 && observed - sourceAt < PRICE_TTL_MS, 'SOURCE_CLOCK_STALE_OR_INVALID');
   candidate.expires_at = new Date(sourceAt + PRICE_TTL_MS).toISOString();
   Object.assign(candidate, deriveTikiPrice(base, JSON.parse(text)));
  };
  await Promise.race([work(), timeout]);
 } catch (error) {
  // Never persist provider text, URLs from errors, credentials or response bodies.
  const codes = /^(?:PRODUCT_(?:CONFIG_INVALID|ID_MISMATCH|EVIDENCE_INVALID|TOO_LARGE|BODY_MISSING|TIMEOUT|HTTP|CONTENT_TYPE)|SELLER_(?:MISMATCH|PRICE_MISMATCH)|TITLE_MISMATCH|IMAGE_MISMATCH|VARIANT_MISMATCH|OUT_OF_STOCK|PRICE_MISSING_OR_INVALID|LISTING_PRICE_MISSING_OR_INVALID|SOURCE_CLOCK_(?:MISSING_OR_INVALID|STALE_OR_INVALID))$/;
  candidate.reason = codes.test(error?.message || '') ? error.message : 'PRODUCT_FETCH_OR_PARSE_FAILED';
 } finally {
  clearTimeout(timer);
  controller.abort();
  if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
 }
 return candidate;
}

// Datafeed rows do not carry the full baseline required by collectTikiPrice.
// Use only the product/optional seller identity in the validated affiliate target.
export function tikiDealProductApi(record) {
 const route = new URL(record.affiliate_url);
 requireSource(route.protocol === 'https:' && route.hostname === 'go.isclix.com' && !route.username && !route.password && !route.port, 'PRODUCT_CONFIG_INVALID');
 const target = new URL(route.searchParams.get('url'));
 requireSource(target.protocol === 'https:' && ['tiki.vn', 'www.tiki.vn'].includes(target.hostname) && !target.username && !target.password && !target.port, 'PRODUCT_CONFIG_INVALID');
 const id = target.pathname.match(/-p([1-9]\d{0,19})\.html$/)?.[1];
 const spids = target.searchParams.getAll('spid');
 requireSource(id && spids.length <= 1 && (!spids.length || identifier(spids[0])), 'PRODUCT_CONFIG_INVALID');
 return {id, spid: spids[0], url: 'https://tiki.vn/api/v2/products/' + id + (spids.length ? '?spid=' + spids[0] : '')};
}

export async function collectTikiDealPrice(record, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now} = {}) {
 const result = {source_url: null, observed_at: null, price_vnd: null, reason: null};
 const controller = new AbortController();
 let response, rejectTimeout;
 const timeout = new Promise((_resolve, reject) => { rejectTimeout = reject; });
 const timer = setTimeout(() => { controller.abort(); rejectTimeout(Error('PRODUCT_TIMEOUT')); }, 10000);
 try {
  const identity = tikiDealProductApi(record);
  result.source_url = identity.url;
  const work = async () => {
   response = await fetchImpl(identity.url, {method:'GET', headers:{Accept:'application/json'}, redirect:'manual', cache:'no-store', signal:controller.signal});
   controller.signal.throwIfAborted();
   requireSource(response.status === 200, 'PRODUCT_HTTP');
   requireSource(/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || ''), 'PRODUCT_CONTENT_TYPE');
   const product = JSON.parse(await readBody(response, controller.signal));
   result.observed_at = iso(now);
   const sourceDate = Date.parse(response.headers.get('date'));
   const age = response.headers.get('age') ?? '0';
   const observed = Date.parse(result.observed_at);
   requireSource(Number.isFinite(sourceDate) && /^\d+$/.test(age) && Number.isSafeInteger(Number(age)) && sourceDate <= observed + 300000 && observed - Math.min(sourceDate, observed - Number(age) * 1000) < PRICE_TTL_MS, 'SOURCE_CLOCK_STALE_OR_INVALID');
   requireSource(String(product?.id) === identity.id, 'PRODUCT_ID_MISMATCH');
   if (identity.spid) requireSource(String(product.current_seller?.product_id) === identity.spid, 'SELLER_MISMATCH');
   requireSource(product.inventory_status === 'available', 'OUT_OF_STOCK');
   requireSource(positive(product.price), 'PRICE_MISSING_OR_INVALID');
   requireSource(product.current_seller?.price === product.price, 'SELLER_PRICE_MISMATCH');
   result.price_vnd = product.price;
   // The automatic price job already fetched this API response. Reuse the PDP
   // enrichment parser without a second request or the fixture-only CLI.
   const productUrl = new URL(record.affiliate_url).searchParams.get('url');
   // API v2 supplies these literal product metrics. Do not fall back to feed
   // aliases or the abbreviated quantity_sold.text when a field is absent.
   const metrics = {rating_average: product.rating_average, review_count: product.review_count,
    quantity_sold: {value: product.quantity_sold?.value}, freeship: product.freeship,
    is_freeship: product.is_freeship, free_shipping: product.free_shipping};
   result.meta = ratingFields(metrics, 'tiki', {sourceUrl: productUrl, productUrl,
    observedAt: new Date(Math.min(sourceDate, observed - Number(age) * 1000)).toISOString(), provider: 'TIKI_API_V2'});
  };
  await Promise.race([work(), timeout]);
 } catch (error) {
  const codes = /^(?:PRODUCT_(?:CONFIG_INVALID|ID_MISMATCH|TOO_LARGE|BODY_MISSING|TIMEOUT|HTTP|CONTENT_TYPE)|SELLER_(?:MISMATCH|PRICE_MISMATCH)|OUT_OF_STOCK|PRICE_MISSING_OR_INVALID|SOURCE_CLOCK_STALE_OR_INVALID)$/;
  result.reason = codes.test(error?.message || '') ? error.message : 'PRODUCT_FETCH_OR_PARSE_FAILED';
 } finally {
  clearTimeout(timer);
  controller.abort();
  if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
 }
 return result;
}

export async function runTikiPrices(env, options = {}) {
 const db = env.JAYT_DATA_DB;
 // A failed/held product also moves to the back, preventing queue starvation.
 const {results:products} = await db.prepare('SELECT product_id, spid, baseline FROM tiki_products WHERE enabled = 1 ORDER BY last_attempt_at IS NOT NULL, last_attempt_at, product_id, spid LIMIT ?').bind(TIKI_BATCH_SIZE).all();
 const results = [];
 for (const row of products || []) {
  const candidate = await collectTikiPrice(row, options);
  if (!candidate.reason) {
   const guard = guardRecord({...candidate, merchant: 'tiki', aff_link: identity(row).affiliate_url}, {now: (options.now || Date.now)()});
   if (guard.status === 'HELD') {
    // Record the failed attempt through the existing fuse so queue rotation survives.
    candidate.reason = 'AFFILIATE_AND_TRUTH_GUARD:' + guard.reasons.join(',');
    results.push({...await savePriceSnapshot(db, candidate), guard});
    continue;
   }
  }
  results.push(await savePriceSnapshot(db, candidate));
 }
 return {status:results.length ? 'COMPLETE' : 'HELD', reason:results.length ? null : 'TIKI_PRODUCTS_MISSING', records:results.length, results};
}
