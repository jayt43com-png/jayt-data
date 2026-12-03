import {readFile, writeFile, rename} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {importTikiCsvFile} from '../lib/importers/tiki-csv-stream.mjs';
import {confirmBook, inventoryStatus, bookEditorial, BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';
import {sourceTime} from '../lib/data-window.mjs';

export const BOOK_REFRESH_LIMIT = 50;
const iso = time => new Date(time).toISOString();
const safeReasons = new Set(['PRODUCT_ID_MISMATCH', 'SELLER_MISMATCH', 'PRICE_OR_STOCK_INVALID', 'DISCOUNT_BELOW_20',
 'ISBN_INVALID', 'BOOK_METADATA_REQUIRED', 'TIKI_IMAGE_REQUIRED', 'PRICE_STALE', 'BOOK_GUARD_FAILED', 'BOOK_CATEGORY_EXCLUDED',
 'AFFILIATE_INVALID', 'SOURCE_HTTP_INVALID', 'SOURCE_CONTENT_TYPE_INVALID', 'SOURCE_BODY_INVALID', 'FIXTURE_RESPONSE_MISSING']);

// Live requests exist only in the explicitly selected HOST adapter. Tests inject
// fixtureHttp; importing this module cannot issue a request or write state.
export function hostTikiHttp() {
 return {fixtureOnly: false, async get(url) {
  const response = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(15000), headers: {Accept: 'application/json'}});
  if (response.status !== 200) throw Error('SOURCE_HTTP_INVALID');
  const contentType = response.headers.get('content-type');
  if (!/^application\/json(?:\s*;|$)/i.test(contentType || '')) throw Error('SOURCE_CONTENT_TYPE_INVALID');
  let size = 0, chunks = [];
  try {
   for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw Error('SOURCE_BODY_INVALID');
    chunks.push(chunk);
   }
   return {status: 200, headers: {'content-type': contentType}, observed_at: iso(Date.now()), body: JSON.parse(Buffer.concat(chunks).toString('utf8'))};
  } finally { chunks = []; }
 }};
}

export async function refreshBooks({inventory, http, affiliates = {}, curated = {}, blurbs = {}, witnesses = {}, now = Date.now(), limit = BOOK_REFRESH_LIMIT} = {}) {
 if (!inventory || !Array.isArray(inventory.candidates) || !Number.isFinite(now) || !Number.isInteger(limit) || limit < 1 || limit > BOOK_REFRESH_LIMIT ||
  !http || typeof http.get !== 'function' || typeof http.fixtureOnly !== 'boolean') throw Error('BOOK_REFRESH_ARGUMENT_INVALID');
 if (http.fixtureOnly === false && (inventory.fixtureOnly || inventory.candidates.some(row => row.fixtureOnly))) throw Error('FIXTURE_HOST_FORBIDDEN');
 const result = structuredClone(inventory);
 result.fixtureOnly = inventory.fixtureOnly === true || http.fixtureOnly;
 const groups = BOOK_NEEDS.map(need => result.candidates.filter(row => bookEditorial(row, curated)?.need === need)
  .sort((a, b) => (sourceTime(a.last_attempt_at) || 0) - (sourceTime(b.last_attempt_at) || 0)));
 // 03/12: sách bán chạy (popularity từ top_seller Tiki) ngoài 5 nhu cầu (văn học, manga) vẫn được kiểm giá, thành nhóm riêng.
 groups.push(result.candidates.filter(row => row.popularity?.sold > 0 && !bookEditorial(row, curated))
  .sort((a, b) => (sourceTime(a.last_attempt_at) || 0) - (sourceTime(b.last_attempt_at) || 0)));
 const queue = [];
 // Spread each cycle across the five reader needs even if the CSV is grouped
 // by category. Oldest attempts lead within each group.
 for (let index = 0; groups.some(group => index < group.length); index++) {
  for (const group of groups) if (group[index]) queue.push(group[index]);
 }
 let requests = 0;
 for (const record of queue) {
  if (requests >= limit) break;
  const affiliate_url = affiliates[record.spid] || record.affiliate_url;
  if (guardRecord({merchant: 'tiki', product_id: record.product_id, spid: record.spid, source_url: record.source_url,
   aff_link: affiliate_url, publicLinks: {source: affiliate_url}}, {now}).status !== 'AVAILABLE') {
   Object.assign(record, {status: 'HELD', hold_reason: 'AFFILIATE_INVALID', in_stock: false}); continue;
  }
  record.last_attempt_at = iso(now);
  const api = 'https://tiki.vn/api/v2/products/' + record.product_id + '?spid=' + record.spid;
  try {
   requests++;
   const response = await http.get(api);
   if (response?.status !== 200) throw Error('SOURCE_HTTP_INVALID');
   if (!/^application\/json(?:\s*;|$)/i.test(response.headers?.['content-type'] || '')) throw Error('SOURCE_CONTENT_TYPE_INVALID');
   const text = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
   if (typeof text !== 'string' || Buffer.byteLength(text) > 4 * 1024 * 1024) throw Error('SOURCE_BODY_INVALID');
   Object.assign(record, confirmBook(record, JSON.parse(text), {observed_at: response.observed_at, api, affiliate_url, now: http.fixtureOnly ? now : Date.now(), allowNoIsbn: inventory.allowNoIsbn === true}),
    {fixtureOnly: result.fixtureOnly});
  } catch (error) {
   Object.assign(record, {status: 'HELD', hold_reason: safeReasons.has(error.message) ? error.message : 'TIKI_REFRESH_FAILED', in_stock: false});
  }
 }
 result.requests = requests;
 result.status = inventoryStatus(result, {now: http.fixtureOnly ? now : Date.now(), curated, blurbs, witnesses});
 return result;
}

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
async function save(file, value) {
 await writeFile(file + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(file + '.tmp', file);
}

export async function runBooksPriceRefresh({csvFile, stateFile, fixtureFile, host = false, now = Date.now()} = {}) {
 if (Boolean(fixtureFile) === host) throw Error('CHOOSE_FIXTURE_OR_HOST');
 stateFile ??= fixtureFile ? resolve(dirname(fixtureFile), 'books.status.json') : 'state/books.status.json';
 const bundle = fixtureFile ? await optional(fixtureFile) : null;
 if (fixtureFile && (bundle?.fixtureOnly !== true || !Number.isFinite(sourceTime(bundle.now)))) throw Error('FIXTURE_BUNDLE_INVALID');
 if (bundle) { now = sourceTime(bundle.now); csvFile = resolve(dirname(fixtureFile), bundle.csvFile); }
 const previous = await optional(stateFile);
 if (host && previous?.fixtureOnly) throw Error('FIXTURE_HOST_FORBIDDEN');
 const inventory = csvFile ? await importTikiCsvFile(csvFile, {fixtureOnly: Boolean(bundle)}) : previous;
 if (!inventory) throw Error('BOOK_CSV_OR_STATE_REQUIRED');
 if (csvFile && previous && !previous.fixtureOnly && !bundle) {
  const saved = new Map(previous.candidates.map(row => [row.id, row]));
  inventory.candidates = inventory.candidates.map(row => {
   const old = saved.get(row.id);
   return old?.source_url === row.source_url && old.title === row.title && (!row.book.isbn || row.book.isbn === old.book?.isbn) ?
    {...old, category: row.category, last_attempt_at: old.last_attempt_at} : row;
  });
 }
 const curated = bundle?.curated ?? await optional('state/editorial/books-curated.json') ?? {};
 const blurbs = bundle?.blurbs ?? await optional('state/editorial/books-blurbs.json') ?? {};
 const affiliates = bundle?.affiliates ?? await optional('state/inbox/books-affiliates.json') ?? {};
 const witnesses = bundle?.witnesses ?? await optional('state/inbox/books-redirects.json') ?? {};
 const result = await refreshBooks({inventory, http: bundle ? fixtureHttp(bundle.responses) : hostTikiHttp(), affiliates, curated, blurbs, witnesses, now});
 await save(stateFile, result);
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, flags = {'--csv': 'csvFile', '--state-file': 'stateFile', '--fixture': 'fixtureFile'};
  for (let i = 2; i < process.argv.length; i++) {
   if (process.argv[i] === '--host' && !options.host) { options.host = true; continue; }
   const key = flags[process.argv[i]], value = process.argv[++i];
   if (!key || options[key] || !value || value.startsWith('--')) throw Error('ARGUMENT_INVALID');
   options[key] = value;
  }
  const result = await runBooksPriceRefresh(options);
  process.stdout.write(JSON.stringify({...result.status, requests: result.requests}) + '\n');
 } catch { process.stderr.write('BOOKS_PRICE_REFRESH_FAILED\n'); process.exitCode = 1; }
}
