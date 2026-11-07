import {pathToFileURL} from 'node:url';
import {ORIGIN, rawGet, readToken} from './deal-feed-job.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';

export const MAX_PAGES = 20;
const need = (condition, code) => { if (!condition) throw Error(code); };
const integer = value => (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value))) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const clean = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';

export function parseTikTokRow(row) {
 if (!row || typeof row !== 'object') return {held: 'ROW_INVALID'};
 const title = clean(row.title);
 if (!title || /[<>]/.test(title)) return {held: 'TITLE_INVALID'};
 const words = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
 if (/(?:^| )(?:astro|data factory|test|testing|demo|dummy|sample|placeholder|sandbox|synthetic|du lieu thu|san pham thu nghiem)(?: |$)/.test(words)) return {held: 'TEST_DATA'};
 if (row.has_inventory !== true) return {held: 'NO_INVENTORY'};
 if (clean(row.sale_region).toUpperCase() !== 'VN') return {held: 'NOT_VN'};
 const units_sold = integer(row.units_sold);
 if (units_sold === null || units_sold < 50) return {held: 'SALES_BELOW_50_OR_INVALID'};
 const sales_price = integer(row.sales_price), original_price = integer(row.original_price);
 if (sales_price === null || sales_price <= 0) return {held: 'SALE_PRICE_INVALID'};
 const shop = clean(typeof row.shop === 'string' ? row.shop : row.shop?.name ?? row.shop?.shop_name);
 if (!shop || /[<>]/.test(shop)) return {held: 'SHOP_REQUIRED'};
 // Source listing prices are not historical price evidence. No commission or
 // unverified destination link is emitted, even in this operator-only sample.
 return {record: {title, sales_price, original_price: original_price > 0 ? original_price : null,
  units_sold, shop, has_inventory: true, sale_region: 'VN',
  source_price_lower: original_price > sales_price}};
}

export function parsePage(body) {
 need(body && body.success !== false, 'TIKTOK_ENVELOPE_INVALID');
 const envelope = Array.isArray(body.data) ? body : body.data ?? body;
 const rows = Array.isArray(envelope.data) ? envelope.data : envelope.products ?? envelope.items;
 need(Array.isArray(rows), 'TIKTOK_ENVELOPE_INVALID');
 const token = envelope.next_page_token ?? body.next_page_token ?? null;
 need(token === null || typeof token === 'string', 'TIKTOK_PAGE_TOKEN_INVALID');
 const total = envelope.total_count ?? body.total_count ?? null;
 need(total === null || (integer(total) !== null && integer(total) >= 0), 'TIKTOK_TOTAL_INVALID');
 return {rows, next: token || null, total: total === null ? null : integer(total)};
}

export async function runTikTokJob(options = {}, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now} = {}) {
 try {
  need(options.dryRun === true && !options.execute, 'ARGUMENTS_INVALID');
  const maxPages = options.maxPages ?? MAX_PAGES;
  need(Number.isSafeInteger(maxPages) && maxPages >= 1 && maxPages <= MAX_PAGES, 'ARGUMENTS_INVALID');
  const token = await readToken(options.envFile);
  const reasons = {}, sample = [], seen = new Set();
  let next = null, pages = 0, scanned = 0, accepted = 0, comparable = 0, lower = 0, total = null, observed_at;
  do {
   const url = new URL('/v1/tiktokshop_product_feeds', ORIGIN);
   url.searchParams.set('limit', '50');
   if (next !== null) url.searchParams.set('page_token', next);
   const response = await rawGet(url.href, token, fetchImpl, now);
   let body;
   try { body = JSON.parse(response.text); } catch { throw Error('TIKTOK_JSON_INVALID'); }
   const page = parsePage(body);
   pages++; observed_at = response.observed_at;
   if (total === null) total = page.total;
   for (const row of page.rows) {
    scanned++;
    const result = parseTikTokRow(row);
    if (result.held) { reasons[result.held] = (reasons[result.held] ?? 0) + 1; continue; }
    const fieldEvidence = Object.fromEntries(['units_sold', 'has_inventory'].map(key => [key,
     {value: result.record[key], source_url: url.href, product_url: row.product_url, observed_at: response.observed_at}]));
    const guard = guardRecord({...result.record, merchant: 'tiktokshop', product_url: row.product_url, aff_link: row.aff_link, fieldEvidence}, {now: now()});
    if (guard.status === 'HELD') {
     for (const reason of guard.reasons) reasons[reason] = (reasons[reason] ?? 0) + 1;
     continue;
    }
    accepted++;
    if (result.record.original_price !== null) comparable++;
    if (result.record.source_price_lower) lower++;
    if (sample.length < 10) sample.push(result.record);
   }
   next = page.next;
   if (next !== null) {
    need(!seen.has(next), 'TIKTOK_REPEATED_PAGE_TOKEN');
    seen.add(next);
   }
  } while (next !== null && pages < maxPages);
  return {status: 'DRY_RUN', source: '/v1/tiktokshop_product_feeds', observed_at, writes: 0,
   pages, stop: next === null ? 'END_OF_FEED' : 'PAGE_CAP_REACHED', provider_total_count: total,
   scanned, accepted, rejected: scanned - accepted, reasons, sample,
   price_comparison: {eligible: accepted, comparable, lower, lower_ratio: accepted ? lower / accepted : null}};
 } catch (error) {
  const reason = /^(?:TIKTOK_[A-Z_]+|ARGUMENTS_INVALID|ACCESSTRADE_(?:ENV_FILE_REQUIRED|API_TOKEN_MISSING)|DEAL_SOURCE_[A-Z0-9_]+)$/.test(error?.message ?? '') ? error.message : 'TIKTOK_JOB_FAILED';
  return {status: 'HELD', reason, writes: 0};
 }
}

export function argumentsFor(args) {
 const options = {};
 for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dry-run') { need(!options.dryRun, 'ARGUMENTS_INVALID'); options.dryRun = true; }
  else if (args[i] === '--max-pages') {
   need(options.maxPages === undefined && /^[1-9]\d*$/.test(args[i + 1] ?? ''), 'ARGUMENTS_INVALID');
   options.maxPages = Number(args[++i]);
   need(options.maxPages <= MAX_PAGES, 'ARGUMENTS_INVALID');
  } else throw Error('ARGUMENTS_INVALID');
 }
 need(options.dryRun, 'ARGUMENTS_INVALID');
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try { result = await runTikTokJob({...argumentsFor(process.argv.slice(2)), envFile: process.env.ACCESSTRADE_ENV_FILE}); }
 catch { result = {status: 'HELD', reason: 'ARGUMENTS_INVALID', writes: 0}; }
 console.log(JSON.stringify(result));
 if (result.status === 'HELD') process.exitCode = 1;
}
