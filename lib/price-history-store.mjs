import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {appendFeedPriceHistory} from './feed-price-history.mjs';

const DEFAULT_DIR = new URL('../state/price-history/', import.meta.url);
const WINDOW = 30 * 86400000;
const validMerchant = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);

// Use the existing collector's locking, validation and daily retention rules.
export async function recordPriceObservations(records, options = {}) {
 return appendFeedPriceHistory(records, options);
}

async function pointsFor(merchant, productId, now, directory) {
 if (!validMerchant(merchant) || typeof productId !== 'string' || !productId.trim() ||
  !Number.isFinite(now) || directory === false) return [];
 const dir = directory instanceof URL ? fileURLToPath(directory) : directory;
 let content;
 try { content = await readFile(join(dir, `${merchant}.jsonl`), 'utf8'); }
 catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 return content.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(point => {
  const at = Date.parse(point.observed_at);
  let sourced = false;
  try { const url = new URL(point.source_url); sourced = url.protocol === 'https:' && !url.username && !url.password; } catch { /* invalid source */ }
  return point.platform === merchant && point.item_id === productId && !point.conflicted && !point.fixtureOnly &&
   !/(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id])) &&
   typeof point.source_kind === 'string' && point.source_kind.trim() &&
   sourced &&
   Number.isSafeInteger(point.price_vnd) && point.price_vnd > 0 &&
   Number.isFinite(at) && at > now - WINDOW && at <= now;
 }).sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
}

export async function getPriceHistory(merchant, productId, now = Date.now(), {directory = DEFAULT_DIR} = {}) {
 const points = await pointsFor(merchant, productId, Number(now), directory);
 if (!points.length) return null;
 return {price_min_30d: Math.min(...points.map(point => point.price_vnd)),
  price_max_30d: Math.max(...points.map(point => point.price_vnd)),
  last_observed_price: points.at(-1).price_vnd, observations_count: points.length};
}

export async function lookupHistoricalBaseline(merchant, productId, currentSalePrice, now = Date.now(), {directory = DEFAULT_DIR} = {}) {
 if (!Number.isSafeInteger(currentSalePrice) || currentSalePrice <= 0) return null;
 const points = await pointsFor(merchant, productId, Number(now), directory);
 const point = points.reverse().find(row => row.price_vnd > currentSalePrice);
 return point ? {price: point.price_vnd, observed_at: point.observed_at} : null;
}
