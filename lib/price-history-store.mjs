import {mkdir, readFile, rename, rmdir, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout} from 'node:timers/promises';
import {observationVariantKey, observedPrice} from './list-price-evidence.mjs';

const DEFAULT_DIR = new URL('../state/price-history/', import.meta.url);
const WINDOW = 30 * 86400000;
const validMerchant = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const instant = value => value instanceof Date ? value.getTime() :
 typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
const directoryPath = directory => directory instanceof URL ? fileURLToPath(directory) : directory;
const fixturePoint = point => point.fixtureOnly === true ||
 /(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id]));
function productKey(value, merchant) {
 if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) value = String(value);
 if (!text(value)) return null;
 const domain = {tiki: 'tiki.vn', cellphones: 'cellphones.com.vn'}[merchant];
 for (const prefix of [merchant + ':', ...(domain ? [domain + ':'] : [])])
  if (value.startsWith(prefix)) return text(value.slice(prefix.length)) ? value.slice(prefix.length) : null;
 return value;
}
function identity(point) {
 if (!point || typeof point !== 'object') return null;
 const merchant = point.merchant ?? point.platform;
 if (!validMerchant(merchant) || point.platform != null && point.platform !== merchant) return null;
 let product = productKey(point.product_id, merchant);
 if (point.item_id != null) {
  if (!text(point.item_id)) return null;
  const itemProduct = productKey(point.item_id, merchant);
  if (point.product_id != null && product !== itemProduct) return null;
  product = itemProduct;
 }
 if (point.id != null) {
  const idProduct = productKey(point.id, merchant);
  if ((point.product_id != null || point.item_id != null) && product !== idProduct) return null;
  product = idProduct;
 }
 return product ? {merchant, product} : null;
}
function validPoint(point, now) {
 if (!identity(point) || !Number.isSafeInteger(point.price_vnd) || point.price_vnd <= 0 ||
  !text(point.source) || !text(point.source_kind) || !text(point.observed_at)) return false;
 const at = Date.parse(point.observed_at);
 if (!(at > now - WINDOW && at <= now)) return false;
 try { const url = new URL(point.source_url); return url.protocol === 'https:' && !url.username && !url.password; }
 catch { return false; }
}
async function readPoints(file) {
 try { return (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)); }
 catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
// Keep every real instant, deduplicate replays and withhold contradictory captures.
function mergePoints(points, merchant, now, fixtureOnly) {
 const instants = new Map();
 for (const point of points) {
  if (!validPoint(point, now) || identity(point).merchant !== merchant || fixturePoint(point) !== fixtureOnly) continue;
  const key = JSON.stringify([identity(point).product, Date.parse(point.observed_at)]), previous = instants.get(key);
  const conflicted = previous && (previous.conflicted || point.conflicted || previous.price_vnd !== point.price_vnd ||
   previous.source !== point.source || previous.source_kind !== point.source_kind || previous.source_url !== point.source_url ||
   previous.variant_key !== point.variant_key || previous.seller_key !== point.seller_key ||
   previous.listing_price_vnd !== point.listing_price_vnd);
  instants.set(key, conflicted ? {...previous, conflicted: true} : point);
 }
 return [...instants.values()].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
}

// Same JSONL files and lock protocol as the collector, without daily aggregation.
export async function appendPriceHistory(records, {directory = DEFAULT_DIR, now = Date.now(), fixtureOnly = false} = {}) {
 now = instant(now);
 if (directory === false || !Number.isFinite(now)) return 0;
 const groups = new Map();
 for (const record of records) {
  const key = identity(record);
  if (!key || record.conflicted) continue;
  const source_url = record.product_url ?? record.source_url ?? record.priceSource?.source_url;
  const point = {platform: key.merchant, item_id: record.item_id ?? record.id ?? key.product,
   price_vnd: observedPrice(record), observed_at: record.observed_at ?? record.observedAt,
   source: record.source ?? (record.id != null ? source_url : undefined), source_url,
   source_kind: record.source_kind ?? record.priceSource?.source_kind ?? record.priceSource?.provider,
   variant_key: observationVariantKey(record), seller_key: record.seller_key,
   listing_price_vnd: record.listingPrice ?? record.listing_price_vnd ?? null,
   source_updated_at: record.source_updated_at ?? record.priceSource?.source_updated_at,
   fixtureOnly: fixtureOnly || fixturePoint({...record, source_url})};
  if (!validPoint(point, now)) continue;
  const file = key.merchant + (point.fixtureOnly ? '.fixture' : '') + '.jsonl';
  if (!groups.has(file)) groups.set(file, {merchant: key.merchant, fixtureOnly: point.fixtureOnly, points: []});
  groups.get(file).points.push(point);
 }
 if (!groups.size) return 0;
 const dir = directoryPath(directory);
 await mkdir(dir, {recursive: true});
 for (const [file, group] of groups) {
  const lock = join(dir, file + '.lock'), deadline = Date.now() + 30000;
  while (true) {
   try { await mkdir(lock); break; }
   catch (error) {
    // Windows can return EPERM while another writer removes its lock directory.
    if (!['EEXIST', 'EPERM'].includes(error.code) || Date.now() >= deadline) throw error;
    try { if (Date.now() - (await stat(lock)).mtimeMs > 120000) await rmdir(lock); } catch { /* released meanwhile */ }
    await setTimeout(10);
   }
  }
  try {
   const points = mergePoints([...await readPoints(join(dir, file)), ...group.points], group.merchant, now, group.fixtureOnly);
   const temporary = join(dir, file + '.tmp');
   await writeFile(temporary, points.map(point => JSON.stringify(point)).join('\n') + (points.length ? '\n' : ''));
   await rename(temporary, join(dir, file));
  } finally { await rmdir(lock); }
 }
 return [...groups.values()].reduce((count, group) => count + group.points.length, 0);
}

export const recordPriceObservations = appendPriceHistory;

async function pointsFor(merchant, productId, now, directory) {
 const product = productKey(productId, merchant);
 if (!validMerchant(merchant) || !product ||
  !Number.isFinite(now) || directory === false) return [];
 const points = await readPoints(join(directoryPath(directory), `${merchant}.jsonl`));
 const rows = mergePoints(points, merchant, now, false).filter(point => !point.conflicted && identity(point).product === product);
 // A key whose source, variant or seller changed cannot prove one price series.
 const identities = new Set(rows.map(point => JSON.stringify([point.source_kind, point.source_url, point.variant_key, point.seller_key])));
 return identities.size > 1 ? [] : rows;
}

export async function getPriceHistory(merchant, productId, now = Date.now(), {directory = DEFAULT_DIR} = {}) {
 const points = await pointsFor(merchant, productId, instant(now), directory);
 if (!points.length) return null;
 let min = Infinity, max = -Infinity;
 for (const point of points) { min = Math.min(min, point.price_vnd); max = Math.max(max, point.price_vnd); }
 return {price_min_30d: min,
  price_max_30d: max,
  last_observed_price: points.at(-1).price_vnd, observations_count: points.length,
  source: points.at(-1).source, observed_at: points.at(-1).observed_at};
}

export async function lookupHistoricalBaseline(merchant, productId, currentSalePrice, now = Date.now(), {directory = DEFAULT_DIR} = {}) {
 if (!Number.isSafeInteger(currentSalePrice) || currentSalePrice <= 0) return null;
 const points = await pointsFor(merchant, productId, instant(now), directory);
 const point = points.reverse().find(row => row.price_vnd > currentSalePrice && Date.parse(row.observed_at) < instant(now));
 return point ? {price_vnd: point.price_vnd, observed_at: point.observed_at,
  source: point.source, source_kind: point.source_kind, source_url: point.source_url} : null;
}
