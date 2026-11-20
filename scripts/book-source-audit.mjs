import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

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
export function auditBookSources(snapshot, input = {}) {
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

const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
export async function runBookSourceAudit({snapshotFile = 'src/site-snapshot.json',
 inputFile, outputFile = 'state/out/book-source-audit.json'} = {}) {
 if ([snapshotFile, inputFile].filter(Boolean).some(file => [outputFile, outputFile + '.tmp'].some(output => resolve(file) === resolve(output)))) throw Error('BOOK_AUDIT_OUTPUT_OVERWRITES_SOURCE');
 const [snapshot, input] = await Promise.all([readJson(snapshotFile), inputFile ? readJson(inputFile) :
  import('./build-snapshot.mjs').then(({snapshotInputs}) => snapshotInputs())]);
 const report = auditBookSources(snapshot, input);
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile + '.tmp', JSON.stringify(report, null, 1) + '\n');
 await rename(outputFile + '.tmp', outputFile);
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--snapshot': 'snapshotFile', '--input': 'inputFile', '--output': 'outputFile'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!Object.hasOwn(keys, flag) || Object.hasOwn(options, keys[flag]) || !value || value.startsWith('--')) throw Error('BOOK_AUDIT_ARGUMENT_INVALID');
   options[keys[flag]] = value;
  }
  console.log(JSON.stringify(await runBookSourceAudit(options)));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
