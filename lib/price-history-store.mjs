import {appendFile, mkdir, readFile, rmdir, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout} from 'node:timers/promises';

const DEFAULT_DIR = new URL('../state/price-history/', import.meta.url);
const WINDOW = 30 * 86400000;
const merchantKey = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
const productKey = value => typeof value === 'string' && value.trim() ? value :
 Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
const money = value => Number.isSafeInteger(value) && value > 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const instant = value => value instanceof Date ? value.getTime() :
 typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
const https = value => {
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
 catch { return false; }
};
const directoryPath = directory => directory instanceof URL ? fileURLToPath(directory) : directory;

// Read the collector's existing platform/item_id rows as well as explicit keys.
// Only known prefixes are removed; an unrelated product ID is never guessed.
function identity(point) {
 const merchant = point?.merchant ?? point?.platform;
 if (!merchantKey(merchant) || point.platform != null && point.platform !== merchant) return null;
 let product = productKey(point.product_id);
 if (point.item_id != null) {
  if (!text(point.item_id)) return null;
  const domain = {tiki: 'tiki.vn', cellphones: 'cellphones.com.vn'}[merchant];
  const prefix = [merchant + ':', ...(domain ? [domain + ':'] : [])].find(value => point.item_id.startsWith(value));
  const itemProduct = prefix ? productKey(point.item_id.slice(prefix.length)) : point.item_id;
  if (point.product_id != null && product !== itemProduct) return null;
  product = itemProduct;
 }
 return product === null ? null : {merchant, product};
}

function validPoint(point) {
 return identity(point) && money(point.price_vnd) && text(point.source) && text(point.source_kind) &&
  https(point.source_url) && text(point.observed_at) && Number.isFinite(Date.parse(point.observed_at));
}

// Same files and lock names as feed-price-history. Keep source instants rather
// than synthesizing daily prices, and never change publication/approval flags.
export async function appendPriceHistory(records, {directory = DEFAULT_DIR, now = Date.now()} = {}) {
 if (directory === false || !Number.isFinite(instant(now))) return 0;
 const groups = new Map();
 for (const record of records) {
  if (!validPoint(record) || record.conflicted || Date.parse(record.observed_at) > instant(now)) continue;
  const {merchant, product} = identity(record);
  const fixtureOnly = record.fixtureOnly === true || /(?:offline-fixture|fixture-only|TESTONLY)/i.test(record.source_url);
  const point = {item_id: merchant + ':' + product, platform: merchant, product_id: product,
   price_vnd: record.price_vnd, source: record.source, source_kind: record.source_kind,
   source_url: record.source_url, observed_at: record.observed_at, fixtureOnly,
   ...(record.variant_key != null ? {variant_key: record.variant_key} : {}),
   ...(record.seller_key != null ? {seller_key: record.seller_key} : {})};
  const file = merchant + (fixtureOnly ? '.fixture' : '') + '.jsonl';
  if (!groups.has(file)) groups.set(file, []);
  groups.get(file).push(point);
 }
 if (!groups.size) return 0;
 const dir = directoryPath(directory);
 await mkdir(dir, {recursive: true});
 for (const [file, points] of groups) {
  const lock = join(dir, file + '.lock'), deadline = Date.now() + 30000;
  while (true) {
   try { await mkdir(lock); break; }
   catch (error) {
    if (error.code !== 'EEXIST' || Date.now() >= deadline) throw error;
    try { if (Date.now() - (await stat(lock)).mtimeMs > 120000) await rmdir(lock); } catch { /* released meanwhile */ }
    await setTimeout(10);
   }
  }
  try {
   let previous = '';
   try { previous = await readFile(join(dir, file), 'utf8'); }
   catch (error) { if (error.code !== 'ENOENT') throw error; }
   const separator = previous && !previous.endsWith('\n') ? '\n' : '';
   await appendFile(join(dir, file), separator + points.map(point => JSON.stringify(point)).join('\n') + '\n');
  }
  finally { await rmdir(lock); }
 }
 return [...groups.values()].reduce((count, points) => count + points.length, 0);
}

async function observations(merchant, productId, now, directory) {
 const product = productKey(productId), time = instant(now);
 if (directory === false || !merchantKey(merchant) || product === null || !Number.isFinite(time)) return [];
 let content;
 try { content = await readFile(join(directoryPath(directory), merchant + '.jsonl'), 'utf8'); }
 catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 const points = new Map();
 for (const line of content.split('\n').filter(line => line.trim())) {
  const point = JSON.parse(line), key = identity(point), at = instant(point?.observed_at);
  if (!validPoint(point) || key.merchant !== merchant || key.product !== product || point.fixtureOnly ||
      point.conflicted || /(?:offline-fixture|fixture-only|TESTONLY)/i.test(point.source_url) ||
      at <= time - WINDOW || at > time) continue;
  const previous = points.get(at);
  if (previous === null) continue;
  const fingerprint = row => JSON.stringify([row.price_vnd, row.source_kind, row.source_url, row.variant_key, row.seller_key]);
  points.set(at, previous && fingerprint(previous) !== fingerprint(point) ? null : point);
 }
 const rows = [...points.values()].filter(Boolean).sort((a, b) => instant(a.observed_at) - instant(b.observed_at));
 // A key whose source, variant or seller changed cannot prove one price series.
 const identities = new Set(rows.map(point => JSON.stringify([point.source_kind, point.source_url, point.variant_key, point.seller_key])));
 return identities.size > 1 ? [] : rows;
}

// Raw observed statistics, not an approval or a seven-day min30 display claim.
export async function getPriceHistory(merchant, productId, now = Date.now(), {directory = DEFAULT_DIR} = {}) {
 const rows = await observations(merchant, productId, now, directory);
 if (!rows.length) return null;
 const last = rows.at(-1);
 let minimum = last.price_vnd, maximum = last.price_vnd;
 for (const row of rows) { minimum = Math.min(minimum, row.price_vnd); maximum = Math.max(maximum, row.price_vnd); }
 return {price_min_30d: minimum, price_max_30d: maximum, last_observed_price: last.price_vnd,
  observations_count: rows.length, source: last.source, observed_at: last.observed_at};
}

export async function lookupHistoricalBaseline(merchant, productId, currentSalePrice, now = Date.now(), {directory = DEFAULT_DIR} = {}) {
 if (!money(currentSalePrice)) return null;
 const rows = await observations(merchant, productId, now, directory);
 const point = rows.findLast(row => row.price_vnd > currentSalePrice && instant(row.observed_at) < instant(now));
 return point ? {price_vnd: point.price_vnd, observed_at: point.observed_at, source: point.source,
  source_kind: point.source_kind, source_url: point.source_url} : null;
}
