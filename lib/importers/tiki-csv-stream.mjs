import {createReadStream} from 'node:fs';
import {canonicalIdentity} from '../canonical-matcher.mjs';
import {isBook} from '../../scripts/price-feed-job.mjs';
import {plain} from '../fixture-http.mjs';

export const TIKI_COLUMNS = ['sku', 'name', 'url', 'price', 'discount', 'image', 'desc', 'category'];
const MAX_RECORD = 256 * 1024;
const money = value => /^\d+(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
export const normalizeIsbn = value => {
 const base = canonicalIdentity({isbn: value}).base;
 return base?.[0] === 'gtin' && /^0\d{13}$/.test(base[1]) ? base[1].slice(1) : base?.[0] === 'isbn' ? base[1] : null;
};
export const bookMoney = money;

export function tikiImage(value) {
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
   (url.hostname === 'tikicdn.com' || url.hostname.endsWith('.tikicdn.com')) ? url.href : null;
 } catch { return null; }
}

// Bounded physical lines also cap a broken feed with no newline. Preserve UTF-8
// across chunk boundaries; never hold the CSV or an unbounded description in RAM.
async function* lines(stream) {
 const decoder = new TextDecoder('utf-8', {fatal: true});
 let line = '', overflow = false;
 function* consume(text) {
  for (const c of text) {
   if (c === '\n') { yield {line: line.replace(/\r$/, ''), overflow}; line = ''; overflow = false; }
   else if (line.length < MAX_RECORD) line += c;
   else overflow = true;
  }
 }
 for await (const chunk of stream) yield* consume(typeof chunk === 'string' ? chunk : decoder.decode(chunk, {stream: true}));
 yield* consume(decoder.decode());
 if (line || overflow) yield {line: line.replace(/\r$/, ''), overflow};
}

function parseRecord(text) {
 const cells = [];
 let field = '', state = 'start';
 for (const c of text) {
  if (state === 'quoted') { if (c === '"') state = 'closed'; else field += c; }
  else if (state === 'closed' && c === '"') { field += '"'; state = 'quoted'; }
  else if (c === ',') { cells.push(field); field = ''; state = 'start'; }
  else if (c === '"' && state === 'start') state = 'quoted';
  else { if (state === 'closed' || c === '"') return {error: true}; field += c; state = 'plain'; }
  if (cells.length > 32) return {error: true};
 }
 return state === 'quoted' ? {incomplete: true} : {cells: [...cells, field]};
}

export async function* tikiCsvRows(stream) {
 let pending = '', first = true, count = 0;
 for await (const physical of lines(stream)) {
  let line = physical.line;
  if (first) { first = false; line = line.replace(/^\uFEFF/, ''); }
  if (!pending && !line && !physical.overflow) continue;
  // An unclosed quote must not swallow the following well-formed SKU records.
  if (pending && /^\d+,/.test(line) && parseRecord(line).cells?.length === TIKI_COLUMNS.length) {
   yield {error: 'CSV_UNCLOSED_QUOTE'}; pending = ''; count = 0;
  }
  if (physical.overflow || pending.length + line.length > MAX_RECORD || ++count > 64) {
   yield {error: 'CSV_RECORD_TOO_LARGE'}; pending = ''; count = 0; continue;
  }
  const text = pending ? pending + '\n' + line : line, parsed = parseRecord(text);
  if (parsed.incomplete) { pending = text; continue; }
  yield parsed.error ? {error: 'CSV_MALFORMED'} : {cells: parsed.cells};
  pending = ''; count = 0;
 }
 if (pending) yield {error: 'CSV_UNCLOSED_QUOTE'};
}

// Only explicit source attributes, never guesses from a title or a sales blurb.
export function descriptionBook(desc) {
 const attributes = {};
 for (const match of desc.matchAll(/<tr\b[^>]*>\s*<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>\s*<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>[\s\S]*?<\/tr>/gi)) {
  attributes[plain(match[1]).toLowerCase().replace(/:$/, '')] = plain(match[2]);
 }
 const isbn = attributes.isbn || attributes['isbn-13'] || attributes['isbn-10'] || attributes.isbn13 || attributes.isbn10 || null;
 return {isbn, author: attributes['tác giả'] || null, publisher: attributes['nhà xuất bản'] || null,
  pageCount: money(attributes['số trang']), coverType: attributes['loại bìa'] || null};
}

export async function importTikiCsvStream(stream, {limit = 5000, fixtureOnly = false} = {}) {
 if (!Number.isInteger(limit) || limit < 35 || limit > 5000) throw Error('BOOK_LIMIT_INVALID');
 const stats = {total_rows: 0, books: 0, discounted_20: 0, malformed: 0, invalid: 0, invalid_isbn: 0, duplicates: 0, over_limit: 0};
 const candidates = [], seen = new Set();
 let header = false;
 for await (const row of tikiCsvRows(stream)) {
  if (!header) {
   if (JSON.stringify(row.cells) !== JSON.stringify(TIKI_COLUMNS)) throw Error('TIKI_HEADER_INVALID');
   header = true; continue;
  }
  stats.total_rows++;
  if (row.error || row.cells.length !== TIKI_COLUMNS.length) { stats.malformed++; continue; }
  const [spid, title, source_url, listing, sale, image, desc, category] = row.cells;
  if (!isBook(category)) continue;
  stats.books++;
  const price_vnd = money(sale), listing_price_vnd = money(listing);
  if (!price_vnd || !listing_price_vnd || price_vnd > listing_price_vnd) { stats.invalid++; continue; }
  if (BigInt(price_vnd) * 100n > BigInt(listing_price_vnd) * 80n) continue;
  stats.discounted_20++;
  try {
   const source = new URL(source_url), product_id = source.pathname.match(/-p([1-9]\d{0,19})\.html$/)?.[1];
   if (!/^[1-9]\d{0,19}$/.test(spid) || source.origin !== 'https://tiki.vn' || source.username || source.password || source.hash || !product_id ||
    source.searchParams.getAll('spid').length > 1 || source.searchParams.has('spid') && source.searchParams.get('spid') !== spid || !plain(title) || !tikiImage(image)) throw Error('INVALID');
   const book = descriptionBook(desc);
   if (book.isbn && !normalizeIsbn(book.isbn)) { stats.invalid_isbn++; continue; }
   book.isbn = book.isbn ? normalizeIsbn(book.isbn) : null;
   const id = 'book-tiki-' + spid;
   if (seen.has(id)) { stats.duplicates++; continue; }
   // Keep only bounded candidate identities. Counters still scan the entire feed.
   if (candidates.length >= limit) { stats.over_limit++; continue; }
   seen.add(id);
   candidates.push({id, bucket: 'books', merchant: 'tiki', product_id, spid, title: plain(title), category: plain(category),
    source_url: source.href, image_url: tikiImage(image), price_vnd, listing_price_vnd, book,
    fixtureOnly, status: 'HELD', hold_reason: 'PRICE_NOT_CONFIRMED'});
  } catch { stats.invalid++; }
 }
 if (!header) throw Error('TIKI_HEADER_INVALID');
 return {stats, candidates, fixtureOnly};
}

export const importTikiCsvFile = (file, options) => importTikiCsvStream(createReadStream(file), options);
