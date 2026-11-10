import {normalizeDestination} from './deeplink-factory.mjs';
import {collectTikiDealPrice} from '../src/tiki.js';

// Same Product/Offer contract as source-audit; these are private source reads,
// never new public actions or substitutes for affiliate redirect evidence.
export async function checkPeakPrice(record, {fetchImpl = globalThis.fetch, signal, now = Date.now} = {}) {
 const platform = record.platform ?? record.merchant;
 const result = {id: record.id, platform, source_url: null, observed_at: null, price_vnd: null, reason: null};
 if (platform === 'tiki') return {...result, ...await collectTikiDealPrice({...record,
  affiliate_url: record.affiliate_url ?? record.aff_link}, {fetchImpl: (url, options = {}) => fetchImpl(url,
   {...options, signal: signal && options.signal ? AbortSignal.any([signal, options.signal]) : signal ?? options.signal}), now})};
 let response;
 const need = (ok, code) => { if (!ok) throw Error(code); };
 try {
  need(['shopee', 'lazada', 'tiktokshop', 'cellphones'].includes(platform), 'PRODUCT_CONFIG_INVALID');
  const affiliate = new URL(record.affiliate_url ?? record.aff_link);
  const target = normalizeDestination(record.product_url ?? affiliate.searchParams.get('url'), platform);
  const url = new URL(target.url);
  need(normalizeDestination(affiliate.searchParams.get('url'), platform).url === target.url, 'PRODUCT_CONFIG_INVALID');
  need(url.pathname !== '/', 'PRODUCT_CONFIG_INVALID');
  result.source_url = target.url;
  response = await fetchImpl(target.url, {redirect: 'manual', credentials: 'omit', headers: {Accept: 'text/html'}, signal});
  need(response.status === 200, 'PRODUCT_HTTP');
  need(/text\/html/i.test(response.headers.get('content-type') ?? ''), 'PRODUCT_CONTENT_TYPE');
  const observed = now(), date = Date.parse(response.headers.get('date')), age = response.headers.get('age') ?? '0';
  need(Number.isFinite(date) && /^\d+$/.test(age) && Number.isSafeInteger(Number(age)) && date <= observed + 300000 &&
   observed - Math.min(date, observed - Number(age) * 1000) < 3600000, 'SOURCE_CLOCK_STALE_OR_INVALID');
  need(response.body && Number(response.headers.get('content-length') ?? 0) <= 2 * 1024 * 1024, 'PRODUCT_TOO_LARGE');
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  try {
   while (true) {
    signal?.throwIfAborted();
    const {value, done} = await reader.read(); if (done) break;
    bytes += value.byteLength; need(bytes <= 2 * 1024 * 1024, 'PRODUCT_TOO_LARGE'); chunks.push(value);
   }
  } finally { await reader.cancel().catch(() => {}); }
  const html = Buffer.concat(chunks).toString('utf8'), offers = [];
  const visit = value => {
   if (!value || typeof value !== 'object') return;
   if (Array.isArray(value)) { value.forEach(visit); return; }
   if (value['@graph']) visit(value['@graph']);
   if (value['@type'] !== 'Product' || typeof value.url !== 'string') return;
   let identity; try { identity = normalizeDestination(new URL(value.url, url).href, platform); } catch { return; }
   if (identity.url !== target.url) return;
   const offer = value.offers;
   // Aggregate/range prices and multiple sellers do not identify this SKU's price.
   if (!offer || Array.isArray(offer) || offer['@type'] === 'AggregateOffer') return;
   offers.push(offer);
  };
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
   try { visit(JSON.parse(match[1])); } catch { /* A malformed block cannot certify a price. */ }
  }
  need(offers.length === 1, 'PRODUCT_PRICE_UNCONFIRMED');
  const offer = offers[0];
  need(offer.priceCurrency === 'VND', 'PRODUCT_PRICE_UNCONFIRMED');
  need(/^(?:\d+)(?:\.0+)?$/.test(String(offer.price)) && Number.isSafeInteger(Number(offer.price)) && Number(offer.price) > 0,
   'PRICE_MISSING_OR_INVALID');
  result.observed_at = new Date(observed).toISOString();
  need(!/(?:OutOfStock|SoldOut|Discontinued)$/.test(offer.availability ?? ''), 'OUT_OF_STOCK');
  result.price_vnd = Number(offer.price);
 } catch (error) {
  result.reason = /^(?:PRODUCT_(?:CONFIG_INVALID|HTTP|CONTENT_TYPE|TOO_LARGE|PRICE_UNCONFIRMED)|SOURCE_CLOCK_STALE_OR_INVALID|PRICE_MISSING_OR_INVALID|OUT_OF_STOCK)$/.test(error.message)
   ? error.message : 'PRODUCT_FETCH_OR_PARSE_FAILED';
 } finally { if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {}); }
 return result;
}
