import {readFile, readdir, writeFile, mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join, dirname} from 'node:path';
import {shopeeHistoryDeals, shopeeDeclaredDeals, tiktokRows} from '../lib/shopee-history-deals.mjs';
import {tiktokWatchRecords} from '../lib/tiktok-watch.mjs';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {runUnknownPriceQueue} from './unknown-link-price-job.mjs';

// Own price history for marketplaces whose feeds carry no usable list price (Shopee: AT feed `discount` is 0; Lazada: AT feed rows date from 2021, Open API has only the sale price).
// A deal on these marketplaces can only be proven by comparing today's price with prices JayT itself saw before, so every run records today's observed price per product.
// Nothing here claims a discount; it only appends observations (one lowest point per product per Vietnam day, enforced by feed-price-history).
const PRICE_CEILING = 30_000_000;            // above this a "product" is a booking or a data error (a 58 billion hotel row was seen)
const BLOCKED_LAZADA_CATEGORY = new Set(['2959']);   // hotel / travel booking category in the Lazada Open API
const integer = value => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : null; };
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; } };

export function shopeeObservations(rows, {observedAt}) {
 const out = [], seen = new Set(), dropped = {};
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 for (const row of rows ?? []) {
  // AT Shopee rows: product_id is '<campaign>_<item>' (322_255489769); the item id (also in sku and in the product URL) is what identifies the product.
  const price = integer(row?.price), product = String(row?.sku ?? String(row?.product_id ?? '').split('_').pop() ?? '').trim();
  let source = null;
  try { source = https(new URL(row?.aff_link ?? row?.url).searchParams.get('url')) ?? https(row?.url); } catch { source = https(row?.url); }
  if (!/^\d{3,}$/.test(product)) { drop('PRODUCT_ID'); continue; }
  if (!price) { drop('PRICE_INVALID'); continue; }
  if (price > PRICE_CEILING) { drop('PRICE_ABOVE_CEILING'); continue; }
  if (!source || new URL(source).hostname !== 'shopee.vn') { drop('SOURCE_URL'); continue; }
  if (seen.has(product)) { drop('DUPLICATE'); continue; }
  seen.add(product);
  out.push({id: 'shopee:' + product, platform: 'shopee', price_vnd: price, observed_at: observedAt, source_url: source, source_kind: 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED'});
 }
 return {records: out, dropped};
}

export function lazadaObservations(offers, {observedAt}) {
 const out = [], seen = new Set(), dropped = {};
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 for (const offer of offers ?? []) {
  const price = integer(offer?.sale_price), product = String(offer?.product_id ?? '').trim(), source = https(offer?.product_url);
  if (!/^\d{3,}$/.test(product)) { drop('PRODUCT_ID'); continue; }
  if (!price) { drop('PRICE_INVALID'); continue; }
  if (price > PRICE_CEILING) { drop('PRICE_ABOVE_CEILING'); continue; }
  if (BLOCKED_LAZADA_CATEGORY.has(String(offer?.category_l1))) { drop('CATEGORY_BLOCKED'); continue; }
  if (offer?.out_of_stock === true) { drop('OUT_OF_STOCK'); continue; }
  if (!source || new URL(source).hostname !== 'www.lazada.vn') { drop('SOURCE_URL'); continue; }
  if (seen.has(product)) { drop('DUPLICATE'); continue; }
  seen.add(product);
  out.push({id: 'lazada:' + product, platform: 'lazada', price_vnd: price, observed_at: observedAt, source_url: source, source_kind: 'LAZADA_OPEN_API_PRICE_OBSERVED'});
 }
 return {records: out, dropped};
}

async function fetchShopeePages(token, {startPage, pages, fetchImpl = globalThis.fetch, pauseMs = 1300, wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
 const rows = [];
 for (let page = startPage; page < startPage + pages; page++) {
  let response;
  for (let attempt = 0; attempt < 6; attempt++) {
   response = await fetchImpl(`https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=${page}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
   // 23/11: inside the data loop the Shopee feed answered 403 on the first page of every pass (rows=0) while a manual run got 200: AccessTrade refuses a burst that follows the other feed jobs. 403 is therefore retried like 429, with a long back-off (45 s, 90 s, 135 s...), before the pass gives up.
   if (response.status !== 429 && response.status !== 403 && response.status < 500) break;
   if (response.status === 403) fetchShopeePages.lastBody = String(await response.text?.().catch(() => '')).slice(0, 120);
   await wait(response.status === 403 ? 45000 * (attempt + 1) : Math.min(20000, 4000 * (attempt + 1)));
  }
  if (response.status !== 200) { fetchShopeePages.lastStatus = response.status; break; }
  // AccessTrade writes NaN into some feed rows ("desc": NaN), which is not JSON: response.json() then throws and the whole pass dies (the 16/11 -> 23/11 gap). Read as text, null the NaNs, skip a page that still fails.
  let data;
  try { data = (typeof response.text === 'function' ? JSON.parse((await response.text()).replace(/:\s*NaN\b/g, ': null')) : await response.json()).data ?? []; } catch { fetchShopeePages.badPages = (fetchShopeePages.badPages ?? 0) + 1; await wait(pauseMs); continue; }
  if (!data.length) break;
  rows.push(...data);
  await wait(pauseMs);
 }
 return rows;
}

// TikTok Shop feed pages by offset token (base64 "offset=N"); 10,000 products, 20 per page: rotate a 600-product window every 4 hours.
async function fetchTiktokPages(token, {startOffset, pages, fetchImpl = globalThis.fetch, pauseMs = 1300, wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
 const rows = []; let cursor = startOffset ? Buffer.from('offset=' + startOffset).toString('base64') : '';
 for (let page = 0; page < pages; page++) {
  let response;
  for (let attempt = 0; attempt < 5; attempt++) {
   response = await fetchImpl('https://api.accesstrade.vn/v1/tiktokshop_product_feeds?limit=20' + (cursor ? '&page_token=' + encodeURIComponent(cursor) : ''), {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
   // Same burst refusal as the Shopee feed (V2-11170): 403 is retried with a long back-off instead of ending the pass on the first page.
   if (response.status !== 429 && response.status !== 403 && response.status < 500) break;
   await wait(response.status === 403 ? 45000 * (attempt + 1) : Math.min(20000, 4000 * (attempt + 1)));
  }
  if (response.status !== 200) { fetchTiktokPages.lastStatus = response.status; break; }
  const data = (await response.json()).data ?? {};
  if (!data.products?.length) break;
  rows.push(...data.products);
  cursor = data.next_page_token; if (!cursor) break;
  await wait(pauseMs);
 }
 return rows;
}

async function newestLazadaOffers(root, now) {
 const dir = join(root, 'state/inbox/lazada-affiliate');
 let files = [];
 try { files = (await readdir(dir)).filter(name => /^lazada-open-api-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort(); } catch { return null; }
 if (!files.length) return null;
 const data = JSON.parse((await readFile(join(dir, files.at(-1)), 'utf8')).replace(/^\uFEFF/, ''));
 const at = Date.parse(data.observed_at);
 return Number.isFinite(at) && now - at < 36 * 3600000 ? data : null;
}

// Lazada Open API prices are NOT recorded unless OBSERVE_LAZADA=1: the 500 offers seen on 15/11 are cross-border listings with median 160 million VND and a maximum of 58 billion,
// so the unit is unproven (V2-10497 audit). A history built on an unproven unit would make every later "cheaper than before" claim false.
// Token line of the collector env file (null when absent). Exported for the test.
export const fileAccessTradeToken = text => { const line = String(text ?? '').split(/\r?\n/).find(row => row.startsWith('ACCESSTRADE_API_TOKEN=')); const value = line ? line.slice(line.indexOf('=') + 1).trim() : ''; return value || null; };
export async function runObservePrices({root = '.', now = Date.now(), env = process.env, fetchImpl, historyDir, pages = 20, refreshLazada = false, query, candidatesFile, wait} = {}) {
 const observedAt = new Date(now).toISOString(), result = {observedAt, shopee: null, lazada: null};
 if (query) result.unknownLinks = await runUnknownPriceQueue({query, env, fetchImpl, now, historyDir});
 const token = env.ACCESSTRADE_API_TOKEN;
 if (token) {
  // 49-page cap per full pass of the Shopee feed: rotate the window every 4 hours so the whole feed is seen over a few days.
  const run = Math.floor(now / (4 * 3600000)), startPage = 1 + (run * pages) % 240;   // 17/11: the feed has ~12,700 rows = ~255 pages (earlier '49 page cap' was wrong): 12 windows of 20 pages cover it in 2 days
  let rows = await fetchShopeePages(token, {startPage, pages, fetchImpl, ...(wait ? {wait} : {})});
  if (!rows.length && startPage !== 1) rows = await fetchShopeePages(token, {startPage: 1, pages, fetchImpl, ...(wait ? {wait} : {})});
  const {records, dropped} = shopeeObservations(rows, {observedAt});
  // Deals are decided against history written BEFORE today's point, so read first and append after.
  let history = [];
  try { history = (await readFile(join(historyDir ?? join(root, 'state/price-history'), 'shopee.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); } catch {}
  const deals = shopeeHistoryDeals(rows, history, {now, observedAt});
  // V2-11110: platform-declared percent (feed discount) -> tier B candidates; a product already proven by history keeps its tier A record.
  const declared = shopeeDeclaredDeals(rows, {now, observedAt});
  const provenIds = new Set(deals.records.map(record => record.id));
  deals.records.push(...declared.records.filter(record => !provenIds.has(record.id)));
  const written = await appendFeedPriceHistory(records, {directory: historyDir, now});
  result.shopee = {startPage, rows: rows.length, ...(rows.length ? {} : {lastStatus: fetchShopeePages.lastStatus ?? 'EMPTY_PAGE'}), accepted: records.length, dropped, written, historyDeals: deals.records.length - declared.records.filter(record => !provenIds.has(record.id)).length, declaredDeals: declared.records.length, declaredHeld: declared.held, historyHeld: deals.held};
  if (candidatesFile) {
   const file = candidatesFile;
   let previous = [];
   try { previous = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, '')).records ?? []; } catch {}
   const seen = new Set((rows ?? []).map(row => 'shopee:' + String(row?.sku ?? String(row?.product_id ?? '').split('_').pop())));
   const kept = previous.filter(record => !seen.has(record.id) && now - Date.parse(record.observed_at) < 72 * 3600000);
   await mkdir(dirname(file), {recursive: true});
   await writeFile(file, JSON.stringify({schema: 'jayt-shopee-history-deals-v1', generatedAt: observedAt, records: [...deals.records, ...kept]}, null, 1) + '\n');
   result.shopee.candidates = deals.records.length + kept.length;
  }
  // TikTok Shop: price history + deals from drops (feed has no sale price).
  const tiktokStart = (Math.floor(now / (4 * 3600000)) * 600) % 9600;
  const products = await fetchTiktokPages(token, {startOffset: tiktokStart, pages: 30, fetchImpl, ...(wait ? {wait} : {})});
  const trows = tiktokRows(products);
  let thistory = [];
  try { thistory = (await readFile(join(historyDir ?? join(root, 'state/price-history'), 'tiktok.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); } catch {}
  const tdeals = shopeeHistoryDeals(trows, thistory, {now, observedAt, platform: 'tiktok', domain: 'shop.tiktok.com'});
  const twritten = await appendFeedPriceHistory(trows.map(row => ({id: 'tiktok:' + row.sku, platform: 'tiktok', price_vnd: row.price, observed_at: observedAt, source_url: row.url, source_kind: 'ACCESSTRADE_TIKTOK_FEED_ORIGINAL_PRICE_OBSERVED'})), {directory: historyDir, now});
  result.tiktok = {startOffset: tiktokStart, ...(products.length ? {} : {lastStatus: fetchTiktokPages.lastStatus ?? 'EMPTY_PAGE'}), fetched: products.length, accepted: trows.length, written: twritten, historyDeals: tdeals.records.length, historyHeld: tdeals.held};
  if (candidatesFile) {
   const file = candidatesFile.replace('shopee-history', 'tiktok-history');
   let previous = [];
   try { previous = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')).records ?? []; } catch {}
   const seenT = new Set(trows.map(row => 'tiktok:' + row.sku));
   const keptT = previous.filter(record => !seenT.has(record.id) && now - Date.parse(record.observed_at) < 72 * 3600000);
   await writeFile(file, JSON.stringify({schema: 'jayt-tiktok-history-deals-v1', generatedAt: observedAt, records: [...tdeals.records, ...keptT]}, null, 1) + '\n');
   result.tiktok.candidates = tdeals.records.length + keptT.length;
  }
  // V2-11190: tier C 'mon dang xem' (listing price, never a deal). Re-observed rows replace older ones; rows unseen for 72 h drop out (listing-offers TTL).
  if (candidatesFile && products.length) {
   const wfile = candidatesFile.replace(/shopee-history-candidates\.json$/, 'tiktok-watch.json');
   if (wfile !== candidatesFile) {
    const watch = tiktokWatchRecords(products, {now});
    let prevW = []; try { prevW = JSON.parse((await readFile(wfile, 'utf8')).replace(/^\uFEFF/, '')).records ?? []; } catch {}
    const seenW = new Set(watch.records.map(r => r.id));
    const keptW = prevW.filter(r => !seenW.has(r.id) && now - Date.parse(r.checked_at) < 72 * 3600000);
    await writeFile(wfile, JSON.stringify({schema: 'jayt-tiktok-watch-v1', generatedAt: observedAt, records: [...watch.records, ...keptW], held: watch.held}, null, 1) + '\n');
    result.tiktok.watch = watch.records.length + keptW.length;
   }
  }
 }
 let lazada = env.OBSERVE_LAZADA === '1' ? await newestLazadaOffers(root, now) : null;
 if (!lazada && refreshLazada && env.OBSERVE_LAZADA === '1') {
  const script = join(fileURLToPath(new URL('../../qa/lazada-open-api.mjs', import.meta.url)));
  spawnSync(process.execPath, [script, '--pages', '5'], {encoding: 'utf8', windowsHide: true, timeout: 240000});
  lazada = await newestLazadaOffers(root, now);
 }
 if (lazada) {
  const {records, dropped} = lazadaObservations(lazada.offers, {observedAt: lazada.observed_at});
  const written = await appendFeedPriceHistory(records, {directory: historyDir, now});
  result.lazada = {offers: lazada.offers.length, accepted: records.length, dropped, written};
 }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const envFile = process.env.ACCESSTRADE_ENV_FILE;
  // 24/11 (V2-11191): the collector env file is the canonical token. A stale user-level variable (a 23-char placeholder) made every pass 403 "Invalid token" while the file token returned 200.
  if (envFile) {
   const fileToken = fileAccessTradeToken(await readFile(envFile, 'utf8'));
   if (fileToken) process.env.ACCESSTRADE_API_TOKEN = fileToken;
  }

  const result = await runObservePrices({candidatesFile: 'state/out/shopee-history-candidates.json'});
  console.log(JSON.stringify(result));
  // Rule 4 (Chairman): a source job that exits 0 with 0 rows / a refused fetch is an ERROR, never a quiet success (Shopee sat at rows=0 from 16/11 with exit=0).
  if (process.env.ACCESSTRADE_API_TOKEN && !(result.shopee?.rows > 0)) { console.error('OBSERVE_PRICES_SOURCE_EMPTY shopee rows=' + (result.shopee?.rows ?? 0) + ' status=' + (result.shopee?.lastStatus ?? 'NONE') + ' badPages=' + (fetchShopeePages.badPages ?? 0)); process.exitCode = 2; }
 } catch (error) { console.error('OBSERVE_PRICES_FAILED', error.message); process.exitCode = 1; }
}
