import {readFile, writeFile, rename, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {descriptionBook, normalizeIsbn, tikiImage} from '../lib/importers/tiki-csv-stream.mjs';
import {refreshBooks, hostTikiHttp, BOOK_REFRESH_LIMIT} from './books-price-refresh.mjs';
import {isBook, d1Client} from './price-feed-job.mjs';
import {selectorInput} from './deal-selector.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {fetchHotRows, tikiDeepLinkPrefix, orderByHot} from '../lib/books-hot.mjs';

// The AccessTrade Tiki CSV export is never staged, so books came out empty (SOURCE_CSV_NOT_STAGED).
// Same candidates, built from the official datafeed rows already in the catalog: the Tiki product API
// supplies the category (breadcrumb) and the ISBN table; refreshBooks then re-confirms price, stock, ISBN,
// author, publisher, pages and cover from the API before anything can publish. Nothing is guessed.
const plain = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const clean = value => String(value).replace(/^﻿/, '');
const json = async (file, fallback) => { try { return JSON.parse(clean(await readFile(file, 'utf8'))); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; } };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function extractSpecIsbn(specifications) {
 for (const group of Array.isArray(specifications) ? specifications : []) {
  const attrs = Array.isArray(group?.attributes) ? group.attributes : [group];
  for (const attr of attrs) {
   const code = String(attr?.code ?? '').trim().toLowerCase();
   const label = plain(attr?.name ?? attr?.label ?? '').toLowerCase().replace(/:$/, '');
   if (['isbn13', 'isbn', 'isbn-13', 'isbn-10', 'isbn10'].includes(code) || ['isbn', 'isbn-13', 'isbn-10', 'isbn13'].includes(label)) {
    const norm = normalizeIsbn(String(attr?.value ?? '').trim());
    if (norm) return norm;
   }
  }
 }
 return null;
}

export async function bookCandidates(catalog, {http, now = Date.now(), maxProbe = 400, paceMs = 200, retainedBooks, d1BookRows = [], hotRows = []} = {}) {
 // 03/12: sách bán chạy giảm sâu (lib/books-hot.mjs) đứng đầu hàng dò, để luôn nằm trong maxProbe.
 const hot = [];
 const seenSpids = new Set();
 for (const row of Array.isArray(hotRows) ? hotRows : []) {
  try {
   const dest = new URL(new URL(row.affiliate_url).searchParams.get('url')), sp = dest.searchParams.get('spid');
   if (!sp || seenSpids.has(sp) || guardRecord({merchant: 'tiki', product_id: row.product_id, spid: sp, source_url: dest.href, aff_link: row.affiliate_url}, {now}).status !== 'AVAILABLE') continue;
   seenSpids.add(sp); hot.push(row);
  } catch { /* skip */ }
 }
 const baseRows = selectorInput(catalog).records.filter(row => (row.platform ?? '') === 'tiki' && Number.isSafeInteger(row.price_vnd) && Number.isSafeInteger(row.listing_price_vnd) &&
  BigInt(row.price_vnd) * 100n <= BigInt(row.listing_price_vnd) * 80n).filter(row => {
  try { return !seenSpids.has(new URL(new URL(row.affiliate_url).searchParams.get('url')).searchParams.get('spid')); } catch { return true; }
 });
 for (const row of baseRows) {
  try {
   const sp = new URL(new URL(row.affiliate_url).searchParams.get('url')).searchParams.get('spid');
   if (sp) seenSpids.add(sp);
  } catch { /* ignore */ }
 }
 const retainedRows = [];
 if (retainedBooks && !retainedBooks.fixtureOnly && Array.isArray(retainedBooks.candidates)) {
  for (const old of retainedBooks.candidates) {
   if (!old || old.fixtureOnly === true || !old.spid || seenSpids.has(String(old.spid))) continue;
   const obsMs = sourceTime(old.observed_at ?? old.confirmed_at);
   const within72h = Number.isFinite(obsMs) && obsMs <= now && now - obsMs < 72 * 3600000;
   if (!(within72h || old.status === 'AVAILABLE')) continue;
   if (!Number.isSafeInteger(old.price_vnd) || !Number.isSafeInteger(old.listing_price_vnd) ||
    BigInt(old.price_vnd) * 100n > BigInt(old.listing_price_vnd) * 80n) continue;
   if (guardRecord({merchant: 'tiki', product_id: old.product_id, spid: old.spid, source_url: old.source_url, aff_link: old.affiliate_url}, {now}).status !== 'AVAILABLE') continue;
   seenSpids.add(String(old.spid));
   retainedRows.push({
    platform: 'tiki',
    product_id: old.product_id,
    price_vnd: old.price_vnd,
    listing_price_vnd: old.listing_price_vnd,
    affiliate_url: old.affiliate_url,
    image: old.image_url
   });
  }
 }
 const feedRows = [];
 for (const row of Array.isArray(d1BookRows) ? d1BookRows : []) {
  if (!row || !Number.isSafeInteger(row.price_vnd) || !Number.isSafeInteger(row.listing_price_vnd) ||
   BigInt(row.price_vnd) * 100n > BigInt(row.listing_price_vnd) * 80n) continue;
  let sourceUrl = null, spid = null;
  try {
   const dest = new URL(new URL(row.affiliate_url).searchParams.get('url'));
   sourceUrl = dest.href;
   spid = dest.searchParams.get('spid');
  } catch { continue; }
  if (!spid || seenSpids.has(String(spid))) continue;
  if (guardRecord({merchant: 'tiki', product_id: row.product_id, spid, source_url: sourceUrl, aff_link: row.affiliate_url}, {now}).status !== 'AVAILABLE') continue;
  seenSpids.add(String(spid));
  feedRows.push({
   platform: 'tiki',
   product_id: row.product_id,
   price_vnd: row.price_vnd,
   listing_price_vnd: row.listing_price_vnd,
   affiliate_url: row.affiliate_url,
   image: row.image
  });
 }
 const rows = [...hot, ...baseRows, ...retainedRows, ...feedRows];
 const candidates = [], affiliates = {}, stats = {probed: 0, books: 0, no_isbn: 0, failed: 0, total_rows: rows.length};
 for (const row of rows.slice(0, maxProbe)) {
  let source;
  try { source = new URL(new URL(row.affiliate_url).searchParams.get('url')); } catch { continue; }
  const spid = source.searchParams.get('spid'), product_id = source.pathname.match(/-p([1-9]\d{0,19})\.html$/)?.[1];
  if (!spid || !product_id || source.origin !== 'https://tiki.vn') continue;
  stats.probed++;
  try {
   const api = `https://tiki.vn/api/v2/products/${product_id}?spid=${spid}`;
   const response = await http.get(api);
   if (response.status !== 200) throw Error('HTTP');
   const product = response.body;
   const category = (product.breadcrumbs ?? product.breadcrumb ?? []).map(item => plain(item?.name)).filter(Boolean).join('>');
   if (!category || !isBook(category)) { await sleep(paceMs); continue; }
   stats.books++;
   const book = descriptionBook(String(product.description ?? ''));
   const isbn = (book.isbn ? normalizeIsbn(book.isbn) : null) ?? extractSpecIsbn(product.specifications);
   if (!isbn) stats.no_isbn++;
   const image = tikiImage(product.thumbnail_url) ?? tikiImage(row.image);
   if (!image) { await sleep(paceMs); continue; }
   candidates.push({id: 'book-tiki-' + spid, bucket: 'books', merchant: 'tiki', product_id, spid, title: plain(product.name), category,
    source_url: source.href, image_url: image, price_vnd: row.price_vnd, listing_price_vnd: row.listing_price_vnd,
    book: {...book, isbn}, fixtureOnly: false, status: 'HELD', hold_reason: 'PRICE_NOT_CONFIRMED', ...(row.popularity ? {popularity: row.popularity} : {})});
   affiliates[spid] = row.affiliate_url;
  } catch { stats.failed++; }
  await sleep(paceMs);
 }
 return {inventory: {stats, candidates, fixtureOnly: false, allowNoIsbn: true}, affiliates};
}

// 12/12 M2 (TĐH ngân sách D1): câu cũ đi chỉ mục khóa chính (domain) = quét mọi dòng tiki.vn (~17.600 dòng/lần) rồi sắp xếp.
// Đi chỉ mục idx_deal_feed_observed_at có sẵn (không đổi lược đồ), cửa sổ 24 giờ rồi 72 giờ; chưa đủ 400 sách mới đọc như cũ.
// Kết quả giống hệt câu cũ khi cửa sổ có >= 400 sách: cùng 400 dòng mới nhất (12/12 đo: 72 giờ có 849 sách).
export const BOOK_POOL = 400;
const BOOK_WHERE = "domain = 'tiki.vn' AND category = 'book' AND price_vnd * 100 <= listing_price_vnd * 80";
const BOOK_COLS = 'product_id, price_vnd, listing_price_vnd, affiliate_url, image, observed_at';
export async function readBookPool(q, now = Date.now()) {
 for (const h of [24, 72]) {
  const since = new Date(now - h * 3600000).toISOString();
  const res = await q(`SELECT ${BOOK_COLS} FROM deal_feed INDEXED BY idx_deal_feed_observed_at WHERE observed_at > ? AND ${BOOK_WHERE} ORDER BY observed_at DESC LIMIT ${BOOK_POOL}`, [since]);
  const rows = Array.isArray(res?.results) ? res.results : [];
  if (rows.length >= BOOK_POOL) return rows;
 }
 const res = await q(`SELECT ${BOOK_COLS} FROM deal_feed WHERE ${BOOK_WHERE} ORDER BY observed_at DESC LIMIT ${BOOK_POOL}`);
 return Array.isArray(res?.results) ? res.results : [];
}

export async function runBooksFeed({root = '.', now = Date.now(), http = hostTikiHttp(), env = process.env, query, hot = true} = {}) {
 const input = await json(root + '/state/cloud/snapshot-input.json');
 const previous = await json(root + '/state/books.status.json', undefined);
 let d1BookRows = [];
 // 28/11: always read the D1 book pool (400 rows). The old gate counted stale previous candidates
 // (dropped later by the 72h filter), skipped D1 and left 46-76 rows vs a 329 median.
 if ((query ||(env?.CLOUDFLARE_ACCOUNT_ID && env?.CLOUDFLARE_DATABASE_ID && env?.CLOUDFLARE_API_TOKEN_V3))) {
  try {
   const q = query ?? d1Client(env);
   d1BookRows = await readBookPool(q, now);
  } catch { /* fallback cleanly to local snapshot-input + retainedBooks */ }
 }
 let hotRows = [], hotStats = null;
 if (hot && http.fixtureOnly === false) {
  const prefix = tikiDeepLinkPrefix([...(previous?.candidates ?? []).map(row => row.affiliate_url), ...selectorInput(input.catalog).records.filter(row => row.platform === 'tiki').map(row => row.affiliate_url)]);
  ({rows: hotRows, stats: hotStats} = await fetchHotRows(http, {prefix, now}));
 }
 const {inventory, affiliates} = await bookCandidates(input.catalog, {http, now, retainedBooks: previous, d1BookRows, hotRows});
 if (!inventory.candidates.length) return {status: 'HELD', reason: 'NO_BOOK_CANDIDATE', stats: inventory.stats};
 if (previous && !previous.fixtureOnly) {
  const saved = new Map((previous.candidates ?? []).map(row => [row.id, row]));
  inventory.candidates = inventory.candidates.map(row => { const old = saved.get(row.id); return old?.source_url === row.source_url && old.title === row.title ? {...old, category: row.category, ...(row.popularity ? {popularity: row.popularity} : {})} : row; });
 }
 const curated = await json(root + '/state/editorial/books-curated.json', {}), blurbs = await json(root + '/state/editorial/books-blurbs.json', {});
 const witnesses = await json(root + '/state/inbox/books-redirects.json', {});
 const result = await refreshBooks({inventory, http, affiliates, curated, blurbs, witnesses, now, limit: BOOK_REFRESH_LIMIT});
 // Kệ sách lấy theo thứ tự tệp này: sách bán chạy giảm sâu lên trước.
 result.candidates = orderByHot(result.candidates);
 if (hotStats) result.hot = hotStats;
 const file = root + '/state/books.status.json';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(result, null, 1) + '\n');
 await rename(file + '.tmp', file);
 const held = {};
 for (const row of result.candidates) if (row.status !== 'AVAILABLE') held[row.hold_reason ?? row.status] = (held[row.hold_reason ?? row.status] ?? 0) + 1;
 return {status: result.status.fresh_count ? 'READY' : 'HELD', stats: inventory.stats, hot: hotStats, fresh: result.status.fresh_count, by_need: result.status.by_need, held, requests: result.requests};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const result = await runBooksFeed(); console.log(JSON.stringify(result)); if (result.status !== 'READY') process.exitCode = 2; }
 catch (error) { console.error('BOOKS_FEED_FAILED', error.message); process.exitCode = 1; }
}
