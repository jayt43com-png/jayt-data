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
const nonNegativeInteger = value => { const n = Number(value); return Number.isSafeInteger(n) && n >= 0 ? n : null; };
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; } };
const offsetFromToken = token => {
 if (typeof token !== 'string' || !token) return null;
 try {
  const match = /^offset=(\d+)$/.exec(Buffer.from(token, 'base64').toString('utf8'));
  return match ? nonNegativeInteger(match[1]) : null;
 } catch {
  return null;
 }
};
const cursorPathFor = ({root, candidatesFile, cursorFile}) =>
 cursorFile ?? (candidatesFile ? join(dirname(candidatesFile), 'observe-prices-cursor.json') : join(root, 'state/out/observe-prices-cursor.json'));
async function readPaginationCursor(file) {
 try {
  const data = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  return {
   shopeeNextPage: integer(data?.shopeeNextPage) ?? 1,
   tiktokNextOffset: nonNegativeInteger(data?.tiktokNextOffset) ?? 0
  };
 } catch {
  return {shopeeNextPage: 1, tiktokNextOffset: 0};
 }
}
async function writePaginationCursor(file, {shopeeNextPage, tiktokNextOffset, updatedAt}) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file, JSON.stringify({schema: 'jayt-observe-prices-cursor-v1', updatedAt, shopeeNextPage, tiktokNextOffset}, null, 1) + '\n');
}
export const observePricesExitCode = (result, token) => token && !(result?.shopee?.rows > 0) ? 2 : 0;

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

// 05/12 TĐH (Chủ tịch: quét deal giảm sâu): the Lazada portal offers (qa/lazada-portal-offers.mjs, read-only LazAffiliate session) are the source of every Lazada deal
// on the site and carry the price read on www.lazada.vn (search listing or product page) with the instant it was read, yet none was recorded: there was no
// lazada.jsonl, so no Lazada deal could ever be proven by JayT's own history (226 deals, 0 with a saving). The unit concern of the Open API (cross-border rows) does not
// apply: portal prices are shelf prices in VND. id and name are built exactly like loadLazadaPortalCandidates so the history key (item, variant from the name) is the shelf record's.
const LAZADA_PORTAL_READS = [[/^PAGE_PRICE_READ/, 'LAZADA_PAGE_PRICE_OBSERVED'], [/^LAZADA_SEARCH_LISTING_READ$/, 'LAZADA_SEARCH_LISTING_PRICE_OBSERVED']];
export function lazadaPortalObservations(files, {now = Date.now()} = {}) {
 const out = [], seen = new Set(), dropped = {};
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 for (const file of files ?? []) {
  const offers = Array.isArray(file?.offers) ? file.offers : Array.isArray(file?.records) ? file.records : [];
  for (const offer of offers) {
   if (file.fixtureOnly === true || offer?.fixtureOnly === true) { drop('FIXTURE'); continue; }
   const product = String(offer?.product_id ?? '').trim(), price = integer(offer?.price_vnd);
   if (!/^\d{3,}$/.test(product)) { drop('PRODUCT_ID'); continue; }
   if (!price) { drop('PRICE_INVALID'); continue; }
   if (price > PRICE_CEILING) { drop('PRICE_ABOVE_CEILING'); continue; }
   const read = String(offer.price_verification ?? file.price_verification ?? ''), kind = LAZADA_PORTAL_READS.find(([re]) => re.test(read))?.[1];
   if (!kind) { drop('PRICE_UNVERIFIED'); continue; }
   const source = https(offer.product_url), url = source ? new URL(source) : null;
   if (!url || !['www.lazada.vn', 'lazada.vn'].includes(url.hostname) || url.pathname.length < 2) { drop('SOURCE_URL'); continue; }
   const at = Date.parse(offer.verified_at ?? offer.observed_at ?? file.observed_at);
   if (!Number.isFinite(at) || at > now) { drop('OBSERVED_AT'); continue; }
   const name = typeof (offer.name_vi ?? offer.name) === 'string' ? String(offer.name_vi ?? offer.name).trim() : '';
   if (!name) { drop('NAME_MISSING'); continue; }
   if (seen.has(product + '|' + at)) { drop('DUPLICATE'); continue; }
   seen.add(product + '|' + at);
   const listing = integer(offer.listing_price_vnd);
   out.push({id: 'lazada:' + product, platform: 'lazada', merchant: 'lazada', product_id: product, name, price_vnd: price, listing_price_vnd: listing && listing > price ? listing : null,
    observed_at: new Date(at).toISOString(), product_url: source, source_url: source, source_kind: kind});
  }
 }
 return {records: out, dropped};
}

// Every portal file, every run: feed-price-history keeps one lowest point per product and Vietnam day, so replaying a file adds nothing.
async function lazadaPortalFiles(root) {
 const dir = join(root, 'state/inbox/lazada-affiliate');
 let names = [];
 try { names = (await readdir(dir)).filter(name => /^lazada-portal-offers.*\.json$/i.test(name)).sort(); } catch { return []; }
 const files = [];
 for (const name of names) {
  try { files.push(JSON.parse((await readFile(join(dir, name), 'utf8')).replace(/^﻿/, ''))); } catch { /* a file still being written is read on the next run */ }
 }
 return files;
}

async function fetchShopeePages(token, {startPage, pages, fetchImpl = globalThis.fetch, pauseMs = 1300, wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
 fetchShopeePages.lastStatus = null;
 fetchShopeePages.lastBody = null;
 fetchShopeePages.badPages = 0;
 const rows = [];
 let page = startPage, fetchedPages = 0, wrapped = false, lastStatus = null, badPages = 0, nextPage = startPage;
 while (fetchedPages < pages) {
  if (wrapped && page >= startPage) break;
  let response;
  const maxAttempts = 6;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
   response = await fetchImpl(`https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn&limit=50&page=${page}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
   // 23/11: inside the data loop the Shopee feed answered 403 on the first page of every pass (rows=0) while a manual run got 200: AccessTrade refuses a burst that follows the other feed jobs. 403 is therefore retried like 429, with a long back-off (45 s, 90 s, 135 s...), before the pass gives up.
   if (response.status !== 429 && response.status !== 403 && response.status < 500) break;
   if (response.status === 403) fetchShopeePages.lastBody = String(await response.text?.().catch(() => '')).slice(0, 120);
   // V2-11365: on page > 1, 403 can indicate the pagination ceiling (e.g. page 121); retry briefly at most once instead of sleeping 945s, then wrap to page 1.
   if (response.status === 403 && page > 1) {
    if (attempt >= 1) break;
    await wait(pauseMs);
    continue;
   }
   if (attempt + 1 < maxAttempts) await wait(response.status === 403 ? 45000 * (attempt + 1) : Math.min(20000, 4000 * (attempt + 1)));
  }
  if (response.status !== 200) {
   if (response.status === 403 && page > 1) {
    nextPage = 1;
    if (startPage > 1 && !wrapped) { wrapped = true; page = 1; lastStatus = null; continue; }
    if (!rows.length) lastStatus = response.status;
    break;
   }
   lastStatus = response.status;
   nextPage = page;
   break;
  }
  // AccessTrade writes NaN into some feed rows ("desc": NaN), which is not JSON: response.json() then throws and the whole pass dies (the 16/11 -> 23/11 gap). Read as text, null the NaNs, skip a page that still fails.
  let data;
  try { data = (typeof response.text === 'function' ? JSON.parse((await response.text()).replace(/:\s*NaN\b/g, ': null')) : await response.json()).data ?? []; } catch { badPages++; fetchShopeePages.badPages = badPages; fetchedPages++; page++; nextPage = page; if (fetchedPages < pages) await wait(pauseMs); continue; }
  if (!data.length) {
   if (page > 1) {
    nextPage = 1;
    if (startPage > 1 && !wrapped) { wrapped = true; page = 1; continue; }
    break;
   }
   nextPage = 1;
   break;
  }
  rows.push(...data);
  fetchedPages++;
  page++;
  nextPage = page;
  if (fetchedPages < pages) await wait(pauseMs);
 }
 fetchShopeePages.lastStatus = lastStatus;
 fetchShopeePages.badPages = badPages;
 return {rows, nextPage, wrapped, lastStatus, badPages};
}

// TikTok Shop feed pages by offset token (base64 "offset=N"); 20 per page: rotate window via saved cursor and wrap to offset 0 on ceiling/end.
async function fetchTiktokPages(token, {startOffset, pages, fetchImpl = globalThis.fetch, pauseMs = 1300, wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
 fetchTiktokPages.lastStatus = null;
 const rows = [];
 let currentOffset = startOffset, cursor = startOffset ? Buffer.from('offset=' + startOffset).toString('base64') : '';
 let fetchedPages = 0, wrapped = false, lastStatus = null, nextOffset = startOffset;
 while (fetchedPages < pages) {
  if (wrapped && currentOffset >= startOffset) break;
  let response;
  const maxAttempts = 5;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
   response = await fetchImpl('https://api.accesstrade.vn/v1/tiktokshop_product_feeds?limit=20' + (cursor ? '&page_token=' + encodeURIComponent(cursor) : ''), {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
   // Same burst refusal as the Shopee feed (V2-11170): 403 on offset 0 is retried with a long back-off; on offset > 0, retry briefly at most once (V2-11365).
   if (response.status !== 429 && response.status !== 403 && response.status < 500) break;
   if (response.status === 403 && currentOffset > 0) {
    if (attempt >= 1) break;
    await wait(pauseMs);
    continue;
   }
   if (attempt + 1 < maxAttempts) await wait(response.status === 403 ? 45000 * (attempt + 1) : Math.min(20000, 4000 * (attempt + 1)));
  }
  if (response.status !== 200) {
   if (response.status === 403 && currentOffset > 0) {
    nextOffset = 0;
    if (startOffset > 0 && !wrapped) { wrapped = true; currentOffset = 0; cursor = ''; lastStatus = null; continue; }
    if (!rows.length) lastStatus = response.status;
    break;
   }
   lastStatus = response.status;
   nextOffset = currentOffset;
   break;
  }
  let body;
  try { body = typeof response.json === 'function' ? await response.json() : JSON.parse(await response.text()); } catch { body = {}; }
  const data = body?.data ?? {};
  if (!data.products?.length) {
   if (currentOffset > 0) {
    nextOffset = 0;
    if (startOffset > 0 && !wrapped) { wrapped = true; currentOffset = 0; cursor = ''; continue; }
    break;
   }
   nextOffset = 0;
   break;
  }
  rows.push(...data.products);
  fetchedPages++;
  const nextToken = typeof data.next_page_token === 'string' && data.next_page_token.trim() ? data.next_page_token.trim() : '';
  if (!nextToken) {
   nextOffset = 0;
   if (fetchedPages < pages && startOffset > 0 && !wrapped) {
    wrapped = true;
    currentOffset = 0;
    cursor = '';
    await wait(pauseMs);
    continue;
   }
   break;
  }
  cursor = nextToken;
  currentOffset = offsetFromToken(nextToken) ?? (currentOffset + data.products.length);
  nextOffset = currentOffset;
  if (fetchedPages < pages) await wait(pauseMs);
 }
 fetchTiktokPages.lastStatus = lastStatus;
 return {rows, nextOffset, wrapped, lastStatus};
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
export async function runObservePrices({root = '.', now = Date.now(), env = process.env, fetchImpl, historyDir, pages = 20, tiktokPages = 30, refreshLazada = false, query, candidatesFile, cursorFile, startPage: explicitStartPage, tiktokStartOffset: explicitTiktokStart, wait} = {}) {
 const observedAt = new Date(now).toISOString(), result = {observedAt, shopee: null, lazada: null};
 if (query) result.unknownLinks = await runUnknownPriceQueue({query, env, fetchImpl, now, historyDir});
 const token = env.ACCESSTRADE_API_TOKEN;
 if (token) {
  const cursorPath = cursorPathFor({root, candidatesFile, cursorFile});
  const savedCursor = await readPaginationCursor(cursorPath);
  const startPage = integer(explicitStartPage) ?? savedCursor.shopeeNextPage;
  const shopeeFetch = await fetchShopeePages(token, {startPage, pages, fetchImpl, ...(wait ? {wait} : {})});
  const rows = shopeeFetch.rows;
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
  result.shopee = {startPage, nextPage: shopeeFetch.nextPage, ...(shopeeFetch.wrapped ? {wrapped: true} : {}), rows: rows.length, ...(rows.length ? {} : {lastStatus: shopeeFetch.lastStatus ?? 'EMPTY_PAGE'}), accepted: records.length, dropped, written, historyDeals: deals.records.length - declared.records.filter(record => !provenIds.has(record.id)).length, declaredDeals: declared.records.length, declaredHeld: declared.held, historyHeld: deals.held};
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
  const tiktokStart = nonNegativeInteger(explicitTiktokStart) ?? savedCursor.tiktokNextOffset;
  const tiktokFetch = await fetchTiktokPages(token, {startOffset: tiktokStart, pages: tiktokPages, fetchImpl, ...(wait ? {wait} : {})});
  const products = tiktokFetch.rows;
  const trows = tiktokRows(products);
  let thistory = [];
  try { thistory = (await readFile(join(historyDir ?? join(root, 'state/price-history'), 'tiktok.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); } catch {}
  const tdeals = shopeeHistoryDeals(trows, thistory, {now, observedAt, platform: 'tiktok', domain: 'shop.tiktok.com'});
  const twritten = await appendFeedPriceHistory(trows.map(row => ({id: 'tiktok:' + row.sku, platform: 'tiktok', price_vnd: row.price, observed_at: observedAt, source_url: row.url, source_kind: 'ACCESSTRADE_TIKTOK_FEED_ORIGINAL_PRICE_OBSERVED'})), {directory: historyDir, now});
  result.tiktok = {startOffset: tiktokStart, nextOffset: tiktokFetch.nextOffset, ...(tiktokFetch.wrapped ? {wrapped: true} : {}), ...(products.length ? {} : {lastStatus: tiktokFetch.lastStatus ?? 'EMPTY_PAGE'}), fetched: products.length, accepted: trows.length, written: twritten, historyDeals: tdeals.records.length, historyHeld: tdeals.held};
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
  await writePaginationCursor(cursorPath, {shopeeNextPage: shopeeFetch.nextPage, tiktokNextOffset: tiktokFetch.nextOffset, updatedAt: observedAt});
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
 const portalFiles = await lazadaPortalFiles(root);
 if (portalFiles.length) {
  const {records, dropped} = lazadaPortalObservations(portalFiles, {now});
  const written = await appendFeedPriceHistory(records, {directory: historyDir, now});
  result.lazadaPortal = {files: portalFiles.length, accepted: records.length, dropped, written};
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
  const exitCode = observePricesExitCode(result, process.env.ACCESSTRADE_API_TOKEN);
  if (exitCode !== 0) { console.error('OBSERVE_PRICES_SOURCE_EMPTY shopee rows=' + (result.shopee?.rows ?? 0) + ' status=' + (result.shopee?.lastStatus ?? 'NONE') + ' badPages=' + (fetchShopeePages.badPages ?? 0)); process.exitCode = exitCode; }
 } catch (error) { console.error('OBSERVE_PRICES_FAILED', error.message); process.exitCode = 1; }
}
