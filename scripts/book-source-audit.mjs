import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonicalIdentity} from '../lib/canonical-matcher.mjs';
import {validateRegistryEntry} from '../lib/image-registry.mjs';
export function auditBookSources(snapshot, input = {}) {
const text = value => typeof value === 'string' && value.trim().length > 0;
const dated = value => text(value) && Number.isFinite(Date.parse(value));
const money = value => Number.isSafeInteger(value) && value > 0;
const platform = row => row?.platform ?? row?.merchant ?? row?.partner;
const rows = value => Array.isArray(value) ? value : value?.records ?? value?.candidates ?? [];
const counts = () => ({total: 0, eligible: 0, missing_price: 0, missing_image: 0,
 missing_link: 0, duplicate_isbn: 0, duplicate_title: 0});
const titleKey = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '')
 .toLowerCase().replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
const isbnKey = value => typeof value === 'string' ? value.replace(/[\s-]/g, '').toUpperCase() : '';
function https(value) {
 if (!text(value) || /[\s<>"'\\]/.test(value)) return false;
 try { const url = new URL(value); return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password; }
 catch { return false; }
}

// Public snapshot items omit raw URLs and ISBN. Reconcile against the server input,
// never infer a sale price from price_original, a coupon, or another seller's row.
 if (!Array.isArray(snapshot?.shelves)) throw Error('BOOK_AUDIT_SNAPSHOT_INVALID');
 const shelves = snapshot.shelves.filter(shelf => shelf?.id === 'books');
 if (shelves.length !== 1 || !Array.isArray(shelves[0].items)) throw Error('BOOK_AUDIT_SHELF_INVALID');
 const sources = [...rows(input.books), ...rows(input.feeds).filter(row => row?.bucket === 'books'),
  ...(input.feeds?.partnerRecords ?? []).filter(row => row?.bucket === 'books')];
 const byId = new Map();
 for (const row of sources) {
  if (!row || !text(platform(row)) || row.id == null) continue;
  const key = `${platform(row)}:${row.id}`;
  const group = byId.get(key) ?? [];
  group.push(row); byId.set(key, group);
 }
 const books = shelves[0].items.map(item => {
  const matches = byId.get(item?.id) ?? [];
  const row = matches.length === 1 && platform(matches[0]) === item?.platform ? matches[0] : undefined;
  let origin = item?.platform ?? 'unknown';
  if (https(row?.source_url)) origin += ':' + new URL(row.source_url).hostname.replace(/^www\./, '');
  return {item, row, origin, isbn: isbnKey(row?.book?.isbn ?? row?.isbn), title: titleKey(item?.title)};
 });
 const isbns = new Map(), titles = new Map();
 for (const book of books) {
  if (book.isbn) isbns.set(book.isbn, (isbns.get(book.isbn) ?? 0) + 1);
  if (book.title) {
   const origins = titles.get(book.title) ?? new Set();
   origins.add(book.origin); titles.set(book.title, origins);
  }
 }
 const report = {status: 'READY', ...counts(), by_platform: Object.fromEntries(
  ['shopee', 'tiktokshop', 'lazada', 'tiki'].map(key => [key, counts()])), failures: []};
 for (const {item, row, isbn, title} of books) {
  const key = text(item?.platform) ? item.platform : 'unknown';
  if (!Object.hasOwn(report.by_platform, key)) Object.defineProperty(report.by_platform, key, {value: counts(), enumerable: true});
  const observed = dated(row?.observed_at);
  const sourced = text(row?.source) || https(row?.source_url) || text(row?.price_source?.provider);
  const price = money(row?.price_vnd) && row.price_vnd === item?.priceVnd && observed && sourced;
  const originalImage = row?.image_url ?? row?.imageUrl ?? row?.image;
  const registeredImage = input.imageRegistry?.images?.find(entry => entry?.url === item?.image &&
   https(entry.sourceUrl) && dated(entry.observedAt));
  const image = https(item?.image) && (item.image === originalImage && observed && sourced || !!registeredImage);
  const errors = [];
  if (!price) errors.push('missing_price');
  if (!image) errors.push('missing_image');
  if (!https(row?.source_url)) errors.push('missing_link');
  if (isbn && isbns.get(isbn) > 1) errors.push('duplicate_isbn');
  if (title && titles.get(title).size > 1) errors.push('duplicate_title');
  for (const target of [report, report.by_platform[key]]) {
   target.total++;
   if (!errors.length) target.eligible++;
   for (const error of errors) target[error]++;
  }
  if (errors.length) report.failures.push({id: item?.id ?? null, platform: key, errors});
 }
 return report;
}


const text = value => typeof value === 'string' ? value.trim() : '';
const titleKey = value => text(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd')
 .toLowerCase().replace(/\s+/gu, ' ');
const counts = () => ({total: 0, eligible: 0, missing_price: 0, missing_image: 0,
 missing_link: 0, duplicate_isbn: 0, duplicate_title: 0});
const rows = value => Array.isArray(value) ? value : value?.records ?? [];
function https(value) {
 if (!text(value) || /[\s<>"'\\]/u.test(value)) return null;
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
 } catch { return null; }
}
function isbnKey(value) {
 const raw = text(value).replace(/[\s-]/gu, '').toUpperCase();
 if (!raw) return '';
 // Match ISBN-10/13 aliases using the existing checksum-aware identity rule.
 const base = canonicalIdentity({isbn: raw}).base;
 return base ? JSON.stringify(base) : raw;
}

// Counts concern books actually displayed, never the size of the source inventory.
// Raw URLs remain server diagnostics; this audit creates no customer-facing links.
export function buildBookSourceAudit(snapshot, input = {}) {
 if (!Array.isArray(snapshot?.shelves)) throw Error('SNAPSHOT_SHELVES_INVALID');
 const shelves = snapshot.shelves.filter(shelf => shelf?.id === 'books');
 if (!shelves.length || shelves.some(shelf => !Array.isArray(shelf.items))) throw Error('BOOKS_SHELF_INVALID');
 const sourceRows = [...rows(input.books), ...(input.books?.candidates ?? []), ...rows(input.feeds),
  ...(input.feeds?.partnerRecords ?? []), ...rows(input.catalog)];
 const sources = new Map();
 for (const row of sourceRows) {
  if (row?.id == null) continue;
  const key = String(row.platform ?? row.merchant ?? row.partner ?? 'books') + ':' + row.id;
  if (!sources.has(key)) sources.set(key, []);
  sources.get(key).push(row);
 }
 const books = shelves.flatMap(shelf => shelf.items).map((item, index) => {
  const matches = sources.get(item?.id) ?? [], row = matches.length === 1 ? matches[0] : null;
  const link = row?.product_url ?? row?.destination_url ?? row?.source_url ?? row?.sourceUrl;
  const source = https(link)?.hostname.replace(/^www\./u, '') ?? '';
  const observed = text(row?.observed_at ?? row?.observedAt);
  const priceSource = row?.price_source;
  const proven = Boolean(observed && Number.isFinite(Date.parse(observed)) && (text(row?.source) ||
   text(priceSource?.provider) && https(priceSource?.api) && Date.parse(priceSource.observed_at) === Date.parse(observed)));
  const image = item?.image, rawImage = row?.image_url ?? row?.imageUrl ?? row?.image;
  const registered = input.imageRegistry?.images?.find(entry => entry?.url === image);
  const imageProven = proven && source && rawImage === image || validateRegistryEntry(registered,
   {now: Date.parse(snapshot.generatedAt)}).valid;
  return {index, id: item?.id ?? null, platform: text(item?.platform) || 'unknown', source,
   isbn: isbnKey(row?.book?.isbn ?? row?.isbn), title: titleKey(item?.title),
   missing_price: !(proven && Number.isSafeInteger(row?.price_vnd) && row.price_vnd > 0 && item?.priceVnd === row.price_vnd),
   missing_image: !(https(image) && imageProven), missing_link: !source,
   duplicate_isbn: false, duplicate_title: false};
 });
 const isbns = new Map(), titles = new Map();
 for (const book of books) {
  for (const [map, key] of [[isbns, book.isbn], [titles, book.title]]) {
   if (!key) continue;
   if (!map.has(key)) map.set(key, []);
   map.get(key).push(book);
  }
 }
 // Flag every participant, so counts do not depend on source order.
 for (const group of isbns.values()) if (group.length > 1) for (const book of group) book.duplicate_isbn = true;
 for (const group of titles.values()) if (new Set(group.map(book => book.source).filter(Boolean)).size > 1)
  for (const book of group) if (book.source) book.duplicate_title = true;
 const report = {total: counts(), by_platform: {}, books: []};
 for (const book of books) {
  const reasons = ['missing_price', 'missing_image', 'missing_link', 'duplicate_isbn', 'duplicate_title'].filter(key => book[key]);
  if (!Object.hasOwn(report.by_platform, book.platform)) Object.defineProperty(report.by_platform, book.platform,
   {value: counts(), enumerable: true});
  const platform = report.by_platform[book.platform];
  for (const count of [report.total, platform]) {
   count.total++;
   if (!reasons.length) count.eligible++;
   for (const reason of reasons) count[reason]++;
  }
  report.books.push({index: book.index, id: book.id, platform: book.platform, eligible: !reasons.length, reasons});
 }
 return report;
}

export async function runBookSourceAudit({snapshot, input, snapshotFile = 'src/site-snapshot.json',
 inputFile, outputFile = 'state/out/book-source-audit.json', dryRun = false} = {}) {
 if ([snapshotFile, inputFile].filter(Boolean).some(file => [outputFile, outputFile + '.tmp'].some(output => resolve(file) === resolve(output)))) throw Error('BOOK_AUDIT_OUTPUT_OVERWRITES_SOURCE');
 const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
 snapshot ??= await readJson(snapshotFile);
 input ??= inputFile ? await readJson(inputFile) : await import('./build-snapshot.mjs').then(({snapshotInputs}) => snapshotInputs());
 const report = buildBookSourceAudit(snapshot, input);
 if (!dryRun) {
  await mkdir(dirname(outputFile), {recursive: true});
  await writeFile(outputFile + '.tmp', JSON.stringify(report, null, 1) + '\n');
  await rename(outputFile + '.tmp', outputFile);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, seen = new Set();
  const flags = {'--snapshot': 'snapshotFile', '--input': 'inputFile', '--output': 'outputFile'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (seen.has(flag)) throw Error('BOOK_AUDIT_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   if (!Object.hasOwn(flags, flag) || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('BOOK_AUDIT_ARGUMENT_INVALID');
   options[flags[flag]] = args[++i];
  }
  const {books, ...summary} = await runBookSourceAudit(options);
  console.log(JSON.stringify(summary));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
